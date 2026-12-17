import type { Drawable, Pen } from '../render/api';
import type { Game } from '../game/Game';
import type { Building, Vec } from '../map/types';
import { bbox, dist, pointInPoly } from '../map/geom';
import { InteriorInstance, type InteriorState } from './instance';
import { Z_CHARACTER } from '../game/player';
import { Z_VEHICLE } from '../vehicles/vehicle';
import { uiStore } from '../ui/store';
import { storeName } from '../crime/stores';
import { inventory } from '../inventory/inventory';
import { robbable } from '../crime/stores';
import { LANDING, RAILED_W, stairAt, stairGeo, stairPoint } from './stairs';
import { toWorld } from './plan';

/**
 * Walk-in interiors for every building, in place: buildings near the player get an
 * InteriorInstance (walls, doors, furniture with physics; their solid footprint is switched off),
 * far ones are torn down again. Stepping inside fades the roof, dims the street and lights the
 * interior. Stairs and elevators move between floors (only the current floor is built).
 */

const BUILD_R = 26;
const DROP_R = 40;
const CELL = 32;

const Z_INTERIOR_PLAYER = 37;
const Z_DOOR_INSIDE = 36;
// under the roofs (Z.BUILDING = 10): from outside only the part of a leaf that swings out past the wall shows
const Z_DOOR_OUTSIDE = 9;

const TYPE_LABEL: Record<Building['type'], string> = {
  store: 'Store', minimarket: 'Mini-market', gunshop: 'Gun shop', gas_store: 'Gas station store', restaurant: 'Restaurant', bar: 'Bar',
  house: 'House', apartment: 'Apartments', hotel: 'Hotel', office: 'Offices', clinic: 'Clinic', police: 'Police station', motel: 'Motel',
  warehouse: 'Warehouse', garage: 'Garage', workshop: 'Workshop',
  jewelry: 'Jewellery store', mall: 'Mall', fastfood: 'Fast food', bank: 'Bank', pharmacy: 'Pharmacy', nightclub: 'Nightclub', gym: 'Gym',
  electronics: 'Electronics store', laundromat: 'Laundromat', barber: 'Barber',
};

export class InteriorManager {
  private grid = new Map<string, Building[]>();
  private boxes = new Map<string, { x0: number; y0: number; x1: number; y1: number }>();
  private live = new Map<string, InteriorInstance>();
  private states = new Map<string, InteriorState>();
  /** Building the player is in (any floor), or null outdoors. */
  current: InteriorInstance | null = null;
  /** The instance still drawn while fading out after leaving. */
  private shown: InteriorInstance | null = null;
  private k = 0;
  private dim: Pen;
  private faded: string | null = null;
  private flash = 0;
  private flashG: Pen;
  private lastLocation = '';

  constructor(private game: Game) {
    const data = game.map!.geo.data;
    for (const b of data.buildings) {
      this.byId.set(b.id, b);
      const bb = bbox(b.poly);
      this.boxes.set(b.id, bb);
      for (let cx = Math.floor(bb.x0 / CELL); cx <= Math.floor(bb.x1 / CELL); cx++)
        for (let cy = Math.floor(bb.y0 / CELL); cy <= Math.floor(bb.y1 / CELL); cy++) {
          const k = `${cx},${cy}`;
          let l = this.grid.get(k);
          if (!l) this.grid.set(k, (l = []));
          l.push(b);
        }
    }
    const { x0, y0, x1, y1 } = data.bounds;
    this.dim = game.gfx.pen('object');
    this.dim.rect(x0 - 200, y0 - 200, x1 - x0 + 400, y1 - y0 + 400).fill(0x05070c);
    this.dim.zIndex = 34;
    this.dim.alpha = 0;
    this.dim.visible = false;
    this.flashG = game.gfx.pen('object');
    this.flashG.rect(x0 - 200, y0 - 200, x1 - x0 + 400, y1 - y0 + 400).fill(0x000000);
    this.flashG.zIndex = 60;
    this.flashG.visible = false;
  }

  get liveCount(): number {
    return this.live.size;
  }

  /** Interiors currently built (near the player). */
  instances(): InteriorInstance[] {
    return [...this.live.values()];
  }

  building(id: string): Building | undefined {
    return this.byId.get(id);
  }
  private byId = new Map<string, Building>();

  private state(id: string): InteriorState {
    let s = this.states.get(id);
    if (!s) this.states.set(id, (s = { unlocked: new Set(), garageOpen: new Set() }));
    return s;
  }

  private boxDist(id: string, x: number, y: number): number {
    const b = this.boxes.get(id)!;
    const dx = Math.max(b.x0 - x, 0, x - b.x1), dy = Math.max(b.y0 - y, 0, y - b.y1);
    return Math.hypot(dx, dy);
  }

  /** Door springs, before each physics step. */
  fixed(): void {
    for (const inst of this.live.values()) inst.fixed();
  }

  update(dt: number): void {
    const game = this.game;
    const player = game.ecs.query('player', 'transform', 'character')[0];
    if (player === undefined) return;
    const t = game.ecs.req(player, 'transform');
    const ch = game.ecs.req(player, 'character');
    const view = game.ecs.get(player, 'view');
    const { x, y } = t;

    // --- stream instances around the player -------------------------------------------------
    let built = 0;
    for (let cx = Math.floor((x - BUILD_R) / CELL); cx <= Math.floor((x + BUILD_R) / CELL); cx++)
      for (let cy = Math.floor((y - BUILD_R) / CELL); cy <= Math.floor((y + BUILD_R) / CELL); cy++)
        for (const b of this.grid.get(`${cx},${cy}`) ?? []) {
          if (this.live.has(b.id) || built >= 2 || this.boxDist(b.id, x, y) > BUILD_R) continue;
          this.spawn(b);
          built++;
        }
    for (const [id, inst] of this.live) {
      if (inst === this.current || this.boxDist(id, x, y) < DROP_R) continue;
      this.despawn(id, inst);
    }

    // --- which building is the player in ---------------------------------------------------
    // out of the footprint (walked out, or put somewhere else: arrest, hospital, teleport)
    if (this.current && !pointInPoly([x, y], this.current.b.poly)) this.leave();
    if (!this.current) {
      for (const inst of this.live.values())
        if (pointInPoly([x, y], inst.b.poly)) {
          this.enter(inst);
          break;
        }
    }
    if (this.current && !this.current.onRoof) this.walkStairs(this.current, x, y);
    const cur = this.current;
    ch.level = cur ? cur.level : 0;
    // other people inside the building you are in: drawn over its floor, and only on your floor
    for (const e of game.ecs.query('npc', 'transform', 'character', 'view')) {
      if (e === player) continue;
      const pd = game.peds?.peds.get(e);
      if (pd?.inside) continue; // occupants are handled by the people code
      const pt = game.ecs.req(e, 'transform');
      const pc = game.ecs.req(e, 'character');
      const v2 = game.ecs.req(e, 'view');
      const In = !!cur && !cur.onRoof && pointInPoly([pt.x, pt.y], cur.b.poly);
      if (!In) {
        // outdoors again (or in another building): back on the ground
        if (pc.level && !this.inAnyLive(pt.x, pt.y)) pc.level = 0;
        if (v2.zIndex === Z_INTERIOR_PLAYER) v2.zIndex = Z_CHARACTER;
        if (this.floorHidden.delete(e)) v2.visible = true;
        continue;
      }
      v2.zIndex = Z_INTERIOR_PLAYER;
      const here = (pc.level ?? 0) === cur!.level;
      if (!here && v2.visible) (v2.visible = false), this.floorHidden.add(e);
      else if (here && this.floorHidden.delete(e)) v2.visible = true;
    }
    for (const e of this.floorHidden) if (!game.ecs.alive.has(e)) this.floorHidden.delete(e);

    // --- fades ----------------------------------------------------------------------------------
    const goal = cur && !cur.onRoof ? 1 : 0;
    this.k += (goal - this.k) * (1 - Math.exp(-dt * 9));
    if (Math.abs(goal - this.k) < 0.003) this.k = goal;
    if (cur) this.shown = cur;
    const shown = this.shown;
    for (const inst of this.live.values()) {
      inst.show(inst === shown ? (inst.onRoof ? 1 : this.k) : 0);
      inst.sync(inst === cur && !cur.onRoof ? Z_DOOR_INSIDE : Z_DOOR_OUTSIDE);
    }
    if (shown && !cur && this.k === 0) this.shown = null;
    // roof of the building we're in fades out
    const fadeId = shown && !shown.onRoof ? shown.b.id : null;
    if (this.faded && this.faded !== fadeId) {
      const v = game.map!.renderer.buildingView(this.faded);
      if (v) fadeRoof(v, 1);
    }
    this.faded = fadeId;
    if (fadeId) {
      const v = game.map!.renderer.buildingView(fadeId);
      if (v) fadeRoof(v, 1 - this.k);
    }
    this.dim.visible = this.k > 0.005;
    this.dim.alpha = 0.62 * this.k;
    if (view) view.zIndex = cur ? Z_INTERIOR_PLAYER : Z_CHARACTER;
    // cars standing inside the building you are in (a garage) are drawn above its floor
    for (const e of game.ecs.query('vehicle', 'transform')) {
      const t = game.ecs.req(e, 'transform');
      const root = game.ecs.get(e, 'view');
      if (!root) continue;
      const z = cur && pointInPoly([t.x, t.y], cur.b.poly) ? Z_INTERIOR_PLAYER - 1 : Z_VEHICLE;
      if (root.zIndex !== z) root.zIndex = z;
    }
    // level-change blink
    this.flash = Math.max(0, this.flash - dt * 4);
    this.flashG.visible = this.flash > 0;
    this.flashG.alpha = Math.min(1, this.flash);

    // --- interactions -----------------------------------------------------------------------------
    for (const inst of this.live.values()) this.offerActions(inst, x, y);

    const loc = cur ? `${storeName(cur.b) ?? TYPE_LABEL[cur.b.type]} · ${floorName(cur.level, cur.levels)}` : '';
    if (loc !== this.lastLocation) {
      this.lastLocation = loc;
      uiStore.set({ location: loc });
    }
  }

  private spawn(b: Building): void {
    const game = this.game;
    const inst = new InteriorInstance(b, game.physics, game.gfx.interior(b), this.state(b.id), 0, false);
    game.map!.setFootprint(b.id, false);
    this.live.set(b.id, inst);
  }

  private despawn(id: string, inst: InteriorInstance): void {
    if (this.shown === inst) this.shown = null;
    inst.destroy();
    this.game.map!.setFootprint(id, true);
    this.live.delete(id);
  }

  private inAnyLive(x: number, y: number): boolean {
    for (const inst of this.live.values()) if (pointInPoly([x, y], inst.b.poly)) return true;
    return false;
  }

  private enter(inst: InteriorInstance): void {
    this.current = inst;
    inst.setInteriorDoors(true);
  }

  /** Out of whatever building the player is in, whichever floor (for a teleport). */
  exit(): void {
    if (this.current) this.leave();
  }

  private leave(): void {
    const inst = this.current!;
    this.current = null;
    if (inst.level !== 0) inst.build(0, false);
    else inst.setInteriorDoors(false);
  }

  private setLevel(inst: InteriorInstance, level: number, blink = true): void {
    inst.build(level, true);
    if (blink) this.flash = 1;
    this.k = inst.onRoof ? 0 : this.k;
  }

  /** Stairs: walking a lane onto the landing takes you up (lane 0) or down (lane 1) a floor. */
  private stairLane: -1 | 0 | 1 = -1;
  /** Just changed floor at a landing: the floor we came from and the lane we came up (or down). */
  private stairBack: { from: number; lane: 0 | 1 } | null = null;
  /** People hidden because they are on another floor of the building you are in. */
  private floorHidden = new Set<number>();
  private walkStairs(inst: InteriorInstance, x: number, y: number): void {
    if (inst.onRoof) return;
    const [u, v] = inst.local(x, y);
    for (const s of inst.plan.stairs) {
      if (s.kind !== 'stairs') continue;
      const at = stairAt(s.r, u, v);
      if (!at.inside) continue;
      const railed = stairGeo(s.r).wid >= RAILED_W;
      if (at.t < LANDING) {
        // left the landing: back down (or up) the same flight we came by returns to that floor
        if (this.stairBack && at.t < LANDING - 0.05) {
          if (railed && at.lane === this.stairBack.lane) this.setLevel(inst, this.stairBack.from, false);
          this.stairBack = null;
        }
        if (!this.stairBack) this.stairLane = at.lane;
        return;
      }
      // on the landing: arrived up a lane?
      const lane = this.stairLane;
      this.stairLane = -1;
      if (lane === -1) return;
      // a narrow stair (no handrail) runs between real floors only (the roof is a hatch on the top
      // landing), going wherever it can, by lane only when it can go both ways
      const canUp = railed ? inst.level < inst.levels : inst.level + 1 < inst.levels, canDown = inst.level > 0;
      const up = railed ? lane === 0 : !canDown ? true : !canUp ? false : lane === 0;
      const from = inst.level;
      if (up && canUp) this.setLevel(inst, from + 1, from + 1 >= inst.levels);
      else if (!up && canDown) this.setLevel(inst, from - 1, false);
      else return;
      this.stairBack = { from, lane };
      return;
    }
    this.stairLane = -1;
    this.stairBack = null;
  }

  /** Where someone on another floor of this building should go to change floors (world point), and the floor it leads to. */
  stairsToward(inst: InteriorInstance, from: Vec, level: number): { p: Vec; landing: Vec; to: number } | null {
    const want = inst.level;
    if (level === want) return null;
    const lane = level < want ? 0 : 1;
    let best: { p: Vec; landing: Vec; to: number } | null = null;
    let bd = Infinity;
    for (const s of inst.plan.stairs) {
      if (s.kind !== 'stairs') continue;
      const p = toWorld(inst.plan.frame, stairPoint(s.r, 0.15, lane));
      const landing = toWorld(inst.plan.frame, stairPoint(s.r, 0.88, -1));
      const d = dist(p, from);
      if (d < bd) (bd = d), (best = { p, landing, to: level + (lane === 0 ? 1 : -1) });
    }
    return best;
  }

  private offerActions(inst: InteriorInstance, x: number, y: number): void {
    const I = this.game.interactions;
    const inside = inst === this.current;
    // lockpicking: any locked leaf within reach (street doors from outside too)
    for (const leaf of inst.leaves) {
      if (!leaf.locked) continue;
      const p = leaf.body.getPosition();
      const d = Math.hypot(p.x - x, p.y - y);
      if (d > 1.25) continue;
      // a lockpick (the minigame), or a crowbar (quick and loud)
      const picks = inventory.count('lockpick');
      const hard = robbable(inst.b) ? 0.7 : inst.b.type === 'house' || inst.b.type === 'apartment' ? 0.3 : 0.5;
      if (picks > 0)
        I.offer({ id: leaf.door.id, label: `Pick the lock (${picks} pick${picks > 1 ? 's' : ''})`, button: 'interact', dist: d, run: () => this.game.crime?.pickLock(hard > 0.6 ? 3 : 2, hard, 'Pick the lock', () => inst.unlock(leaf)) });
      if (inventory.count('crowbar') > 0)
        I.offer({
          id: `pry-${leaf.door.id}`, label: 'Pry the door open (crowbar)', button: picks > 0 ? 'interact2' : 'interact', dist: d, hold: 2,
          run: () => {
            inst.unlock(leaf);
            this.game.vehicles?.audio.hit('door', 0.8, p.x, p.y);
            this.game.peds?.crime('break_in', [p.x, p.y], 1.5);
          },
        });
      if (picks <= 0 && inventory.count('crowbar') <= 0)
        I.offer({ id: leaf.door.id, label: 'Locked', button: 'interact', dist: d, run: () => I.toast('Locked. A lockpick or a crowbar would open it.') });
    }
    for (const g of inst.garages) {
      const d = dist(g.c, [x, y]);
      if (d > 2.6) continue;
      const open = !g.body.isActive();
      I.offer({ id: g.door.id, label: open ? 'Close the garage door' : 'Open the garage door', button: 'interact', dist: d, run: () => inst.setGarage(g, !open) });
    }
    if (!inside) return;
    // elevators (and the roof hatch) under the player; stairs are walked (walkStairs)
    const [u, v] = inst.local(x, y);
    for (const s of inst.plan.stairs) {
      const r = s.r;
      if (s.kind === 'stairs' && !inst.onRoof) {
        // the top landing of a narrow stair: a hatch up to the roof
        const at = stairAt(r, u, v);
        if (inside && at.inside && at.t >= LANDING && stairGeo(r).wid < RAILED_W && inst.level === inst.levels - 1)
          I.offer({ id: 'stairs-roof', label: 'Climb up to the roof', button: 'interact', dist: 0.5, run: () => this.setLevel(inst, inst.levels, true) });
        continue;
      }
      if (u < r[0] - 0.1 || u > r[2] + 0.1 || v < r[1] - 0.1 || v > r[3] + 0.1) continue;
      const top = s.kind === 'elevator' ? inst.levels - 1 : inst.levels;
      const c: Vec = [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
      const d = Math.hypot(u - c[0], v - c[1]);
      if (inst.level < top) {
        const to = inst.level + 1;
        I.offer({ id: `${s.kind}-up`, label: `${s.kind === 'elevator' ? 'Elevator' : 'Stairs'} up to ${floorName(to, inst.levels).toLowerCase()}`, button: 'interact', dist: d, run: () => this.setLevel(inst, to) });
      }
      if (inst.level > 0) {
        const to = inst.level - 1;
        I.offer({ id: `${s.kind}-down`, label: `${s.kind === 'elevator' ? 'Elevator' : 'Stairs'} down to ${floorName(to, inst.levels).toLowerCase()}`, button: 'interact2', dist: d, run: () => this.setLevel(inst, to) });
      }
    }
  }
}

/** Fades a building view's roof. */
function fadeRoof(v: Drawable, alpha: number): void {
  v.alpha = alpha;
}

function floorName(level: number, levels: number): string {
  if (level >= levels) return 'Roof';
  if (level === 0) return 'Ground floor';
  const n = level;
  const suf = n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th';
  return `${n}${suf} floor`;
}
