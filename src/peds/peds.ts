import { Container, Graphics } from 'pixi.js';
import type { Game } from '../game/Game';
import type { Entity } from '../engine/ecs';
import type { Vec, Building } from '../map/types';
import { dist, hashStr, norm, pointInPoly, right, sub } from '../map/geom';
import { CASUAL_LOOKS, seatNpc, spawnNpc, unseatNpc } from '../game/npc';
import type { Pose } from '../game/rig';
import { Z_CHARACTER } from '../game/player';
import { spawnVehicle, toWorld } from '../vehicles/vehicle';
import { inventory } from '../inventory/inventory';
import { uiStore } from '../ui/store';
import { PedGraph, type Crossing, type Door, type StopSpot } from './navgraph';
import { Clock } from './clock';
import { InteriorLife } from './interiorLife';
import { Focus } from './focus';
import type { Persona } from './persona';
import { modal } from '../crime/minigames';
import type { HitInfo } from '../combat/combat';
import type { WeaponId } from '../combat/weapons';
import { fightStep as gunStep, makeFighter, type Fighter } from '../combat/ai';
import { clearRun } from '../game/nav';

/**
 * Pedestrians: people walking the sidewalks between buildings on a daily schedule, waiting at
 * crossings and bus stops, hailing taxis, getting into and out of cars, and working (deliveries,
 * gardening, road works, shops and offices inside). They react to the player: flee, fight back,
 * film, or phone the police (a witness call the player can stop), and panic spreads through crowds.
 * Aiming at someone makes them put their hands up and hand over their wallet.
 */

export type Act =
  | 'walk' | 'wait' | 'idle' | 'work' | 'hail' | 'board' | 'seated' | 'enter'
  | 'hands' | 'fight' | 'flee' | 'film' | 'call' | 'cower' | 'down' | 'dead' | 'chat';

type Job = 'walker' | 'jogger' | 'rider' | 'hailer' | 'owner' | 'delivery' | 'gardener' | 'worker' | 'passenger' | 'occupant';

export interface Anchor {
  p: Vec;
  face: number;
  pose?: Pose;
  /** Sitting or lying: the body is switched off and the person placed exactly. */
  sit?: boolean;
  lie?: boolean;
  crouch?: boolean;
  /** The anchored activity: 'work' or 'idle'. */
  act: 'work' | 'idle';
}

interface Board {
  car: Entity;
  door: number;
  phase: 'walk' | 'open' | 'in' | 'close' | 'out' | 'step' | 'shut';
  t: number;
  driver: boolean;
  done: () => void;
}

export interface Ped {
  e: Entity;
  job: Job;
  act: Act;
  t: number;
  brave: number;
  nosy: number;
  dutiful: number;
  pace: number;
  lat: number;
  path: Vec[];
  cross: (Crossing | undefined)[];
  pi: number;
  arrive?: () => void;
  waitT: number;
  /** Timed idle: run `next` at `until`. */
  until: number;
  next?: () => void;
  anchor?: Anchor;
  /** Building the person lives/works in (occupants). */
  inside?: string;
  /** Building whose doorway a street person is stepping through (drawn under its roof meanwhile). */
  doorway?: Building;
  hp: number;
  threat: Vec;
  reactAt: number;
  callT: number;
  callTotal: number;
  callAfter: boolean;
  handsT: number;
  robbed: boolean;
  threatened: boolean;
  board?: Board;
  /** Own car (walking to it) or the taxi / bus they ride. */
  car?: Entity;
  site?: string;
  street: boolean;
  lastP: Vec;
  progT: number;
  stuck: number;
  sideT: number;
  sideDir: number;
  fadeIn: number;
  /** Walking out through a doorway from inside (physics off until clear of the walls). */
  exiting?: { a: Vec; b: Vec; t: number; then: () => void };
  panic: boolean;
  fightT: number;
  punchCool: number;
  dur: number;
  heading: number;
  /** Where a fleeing person is running to, and when it was chosen. */
  fleeTo?: Vec;
  fleeAt?: number;
  /** Where they are heading (for the debug overlay / tests). */
  goal: string;
  /** Carrying a box while walking (deliveries). */
  carry: boolean;
  /** Who they are (persona.ts), drawn from `seed` and their `look` when the player focuses on them. */
  seed?: number;
  look?: string;
  persona?: Persona;
  /** The conversation with the player so far (focus.ts). */
  talk?: { step: number; taunts: number; done: boolean; log: { who: 'you' | 'them'; text: string }[] };
  /** What they were doing before stopping to talk. */
  chatPrev?: Act;
  icon?: Graphics;
  /** Carries a handgun and will shoot back. */
  gun?: WeaponId;
  fighter?: Fighter;
  /** What they saw (the crime their police call reports). */
  saw?: string;
  /** Their body has been searched. */
  looted?: boolean;
}

/** A place where people gather (Session 8): a towel on the sand, a café terrace, a pier end, a field, a club door. */
interface Scene {
  id: string;
  kind: 'beach' | 'lounge' | 'terrace' | 'pier' | 'rail' | 'field' | 'club';
  p: Vec;
  face: number;
}

interface Site {
  id: string;
  kind: 'delivery' | 'garden' | 'roadwork' | 'busstop' | 'scene';
  p: Vec;
  peds: Set<Entity>;
  props?: Container;
  van?: Entity;
  done?: boolean;
}

const BASE_PEDS = 36;
const SPAWN_MIN = 26;
const SPAWN_MAX = 78;
const DESPAWN_R = 105;
const SITE_R = 75;
const SITE_DROP_R = 125;
const WEAPONS = ['pistol', 'smg', 'shotgun', 'rifle', 'knife', 'bat'];

const WORK_TYPES: Building['type'][] = ['office', 'store', 'minimarket', 'clinic', 'police', 'warehouse', 'workshop', 'garage', 'gunshop', 'restaurant', 'bar', 'hotel', 'gas_store', 'mall', 'bank', 'fastfood', 'pharmacy', 'gym', 'electronics', 'jewelry'];
const ERRAND_TYPES: Building['type'][] = ['store', 'minimarket', 'gas_store', 'clinic', 'gunshop', 'store'];
const EAT_TYPES: Building['type'][] = ['restaurant', 'bar', 'restaurant', 'fastfood', 'fastfood', 'mall'];
const HOME_TYPES: Building['type'][] = ['house', 'apartment', 'apartment', 'hotel', 'motel'];
const DELIVERY_TYPES = new Set<Building['type']>(['store', 'minimarket', 'restaurant', 'bar', 'gas_store', 'fastfood', 'mall', 'pharmacy', 'electronics', 'nightclub']);

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export class Peds {
  readonly graph: PedGraph;
  readonly clock = new Clock();
  readonly peds = new Map<Entity, Ped>();
  readonly life: InteriorLife;
  readonly focus: Focus;
  /** Witness calls that got through (Step 10 turns these into police response). */
  readonly reports: { p: Vec; t: number; kind: string }[] = [];
  onPoliceCalled: ((p: Vec, kind: string) => void) | null = null;
  /** Buildings taped off by the police: nobody walks in, nobody comes out of the street door. */
  readonly cordoned = new Set<string>();
  /** Every crime the player commits (the police check whether an officer or a camera saw it). */
  onCrime: ((kind: string, p: Vec, sev: number) => void) | null = null;
  /** The player aims at someone: the robbery module takes over clerks (returns true). */
  onHoldUp: ((pd: Ped, from: Vec, armed: boolean) => boolean) | null = null;
  time = 0;
  private spawnT = 0;
  private siteT = 0;
  private dropT = 8;
  private sites = new Map<string, Site>();
  private doorGrid = new Map<string, Door[]>();
  private icons = new Container();
  private playerHits = 0;
  private playerHitT = 0;
  private lastPhase = 'none';
  private lastCrime = '';
  private positions: { e: Entity; p: Vec }[] = [];
  private lastClock = '';

  constructor(private game: Game) {
    this.graph = new PedGraph(game.map!.geo);
    for (const d of this.graph.doors) {
      const k = `${Math.floor(d.out[0] / 40)},${Math.floor(d.out[1] / 40)}`;
      let l = this.doorGrid.get(k);
      if (!l) this.doorGrid.set(k, (l = []));
      l.push(d);
    }
    this.icons.zIndex = 80;
    game.objectLayer.addChild(this.icons);
    this.life = new InteriorLife(game, this);
    this.focus = new Focus(game, this);
    game.traffic!.onBusStop = (stop, bus) => this.busArrived(stop.id, bus);
    game.combat?.hurt.push((v, info, died) => this.hurtBy(v, info, died));
  }

  get count(): number {
    return this.peds.size;
  }

  // --- helpers ------------------------------------------------------------------------------------

  posOf(e: Entity): Vec {
    return this.pos(e);
  }

  /** A clerk reaches under the counter and fights back. */
  fightBack(pd: Ped, gun: WeaponId): void {
    pd.gun = gun;
    pd.threatened = true;
    const b = this.game.ecs.get(pd.e, 'body');
    if (b && !b.isActive()) b.setActive(true);
    this.startFight(pd);
  }

  /** Where someone is (null once they are gone). */
  where(pd: Ped): Vec | null {
    const t = this.game.ecs.get(pd.e, 'transform');
    return t ? [t.x, t.y] : null;
  }

  /** Taunted too far: they square up to the player. */
  provoke(pd: Ped, from: Vec): void {
    pd.threat = from;
    pd.reactAt = this.time;
    this.startFight(pd);
  }

  /** Had enough of the player: back to their day, away from here. */
  walkOff(pd: Ped): void {
    if (pd.inside && pd.anchor) return this.calm(pd);
    this.calm(pd);
  }

  /** Staff who have had enough: on the phone to the police. */
  callCops(pd: Ped, from: Vec): void {
    pd.threat = from;
    pd.saw = 'threat';
    this.startCall(pd);
  }

  private pos(e: Entity): Vec {
    const t = this.game.ecs.get(e, 'transform');
    return t ? [t.x, t.y] : [0, 0];
  }

  private player(): { e: Entity; p: Vec; facing: number; driving: boolean } | null {
    const { ecs } = this.game;
    const e = ecs.query('player', 'transform', 'character')[0];
    if (e === undefined) return null;
    const t = ecs.req(e, 'transform');
    const bd = this.game.vehicles?.boarding;
    return { e, p: [t.x, t.y], facing: ecs.req(e, 'character').facing, driving: !!bd?.busy };
  }

  private seen(p: Vec, margin = 2): boolean {
    const v = this.game.camera.viewRect(margin);
    return p[0] > v.x0 && p[0] < v.x1 && p[1] > v.y0 && p[1] < v.y1;
  }

  /** Nothing static (walls, buildings, props) between a and b. */
  rayClear(a: Vec, b: Vec): boolean {
    if (dist(a, b) < 0.3) return true;
    let clear = true;
    this.game.physics.world.rayCast({ x: a[0], y: a[1] }, { x: b[0], y: b[1] }, (fix, _p, _n, frac) => {
      if (fix.isSensor() || fix.getBody().isDynamic()) return -1;
      clear = false;
      return frac;
    });
    return clear;
  }

  doorsNear(p: Vec, r: number, filter?: (d: Door) => boolean): Door[] {
    const out: Door[] = [];
    const n = Math.ceil(r / 40);
    const cx = Math.floor(p[0] / 40), cy = Math.floor(p[1] / 40);
    for (let i = -n; i <= n; i++)
      for (let j = -n; j <= n; j++)
        for (const d of this.doorGrid.get(`${cx + i},${cy + j}`) ?? []) if (dist(d.out, p) < r && !this.cordoned.has(d.b.id) && (!filter || filter(d))) out.push(d);
    return out;
  }

  private setGoal(pd: Ped, vx: number, vy: number, face?: number): void {
    const n = this.game.ecs.get(pd.e, 'npc');
    if (!n) return;
    n.gx = vx;
    n.gy = vy;
    n.face = face;
  }

  // --- spawning -------------------------------------------------------------------------------------

  /** Creates a pedestrian (the brain only; the caller gives it something to do). */
  make(x: number, y: number, job: Job, look?: string, street = true): Ped {
    const seed = Math.random();
    look ??= CASUAL_LOOKS[Math.floor(Math.random() * CASUAL_LOOKS.length)];
    const e = spawnNpc(this.game, x, y, seed, look);
    const n = this.game.ecs.req(e, 'npc');
    n.mode = 'ped';
    const pd: Ped = {
      e, job, act: 'idle', t: 0,
      brave: Math.random(), nosy: Math.random(), dutiful: Math.random(),
      pace: rnd(1.15, 1.5), lat: rnd(-0.45, 0.45),
      path: [], cross: [], pi: 0, waitT: 0, until: 0,
      hp: 3, threat: [x, y], reactAt: -99, callT: 0, callTotal: 0, callAfter: false,
      handsT: 0, robbed: false, threatened: false, street,
      lastP: [x, y], progT: 0, stuck: 0, sideT: 0, sideDir: 1, fadeIn: 1, panic: false,
      fightT: 0, punchCool: 0, dur: 0, heading: 0, goal: '', carry: false, seed, look,
    };
    // a few tough people carry a handgun
    if (pd.brave > 0.6 && Math.random() < 0.07) pd.gun = 'pistol';
    this.peds.set(e, pd);
    return pd;
  }

  /** Out of a chair (or bed) onto their feet beside it, ready to walk. */
  rise(pd: Ped): void {
    const body = this.game.ecs.get(pd.e, 'body');
    const a = pd.anchor;
    if (!body || body.isActive()) return;
    if (a && (a.sit || a.lie)) {
      const k = a.lie ? 1.2 : 0.5;
      const q: Vec = [a.p[0] - Math.cos(a.face) * k, a.p[1] - Math.sin(a.face) * k];
      body.setPosition({ x: q[0], y: q[1] });
      const tr = this.game.ecs.req(pd.e, 'transform');
      tr.x = tr.px = q[0];
      tr.y = tr.py = q[1];
    }
    body.setActive(true);
  }

  remove(pd: Ped): void {
    if (this.focus.target === pd) this.focus.end();
    pd.icon?.destroy();
    this.game.walker.forget(pd.e);
    this.peds.delete(pd.e);
    if (this.game.ecs.alive.has(pd.e)) this.game.ecs.destroy(pd.e);
    if (pd.site) this.sites.get(pd.site)?.peds.delete(pd.e);
  }

  private hourFactor(): number {
    const h = this.clock.hour;
    if (h < 5) return 0.25;
    if (h < 6.5) return 0.45;
    if (h < 9.5) return 1.05;
    if (h < 17) return 0.9;
    if (h < 20.5) return 1;
    return 0.6;
  }

  /** Where people head at this time of day. */
  private purpose(): Building['type'][] {
    const h = this.clock.hour, r = Math.random();
    if (h < 5) return r < 0.8 ? HOME_TYPES : ['bar'];
    if (h < 9.5) return r < 0.7 ? WORK_TYPES : ERRAND_TYPES;
    if (h < 12) return r < 0.6 ? ERRAND_TYPES : WORK_TYPES;
    if (h < 14) return r < 0.5 ? EAT_TYPES : ERRAND_TYPES;
    if (h < 17) return r < 0.5 ? ERRAND_TYPES : WORK_TYPES;
    if (h < 20.5) return r < 0.5 ? HOME_TYPES : r < 0.8 ? EAT_TYPES : ERRAND_TYPES;
    return r < 0.55 ? HOME_TYPES : ['bar', 'restaurant', 'nightclub', 'fastfood'];
  }

  private pickDoor(from: Vec, types: Building['type'][], minD = 35, maxD = 170): Door | undefined {
    const set = new Set(types);
    const list = this.doorsNear(from, maxD, (d) => d.kind === 'front' && set.has(d.b.type) && dist(d.out, from) > minD);
    if (list.length) return list[Math.floor(Math.random() * list.length)];
    const any = this.doorsNear(from, maxD, (d) => d.kind === 'front' && dist(d.out, from) > minD);
    return any[Math.floor(Math.random() * any.length)];
  }

  private spawnStreet(pp: Vec): void {
    const view = this.game.camera.viewRect(3);
    const outOfView = (p: Vec) => !(p[0] > view.x0 && p[0] < view.x1 && p[1] > view.y0 && p[1] < view.y1);
    // a third come out of a building door (also in view); the rest appear on a sidewalk out of view
    if (Math.random() < 0.35) {
      const doors = this.doorsNear(pp, SPAWN_MAX, (d) => d.kind === 'front' && dist(d.out, pp) > 12);
      const d = doors[Math.floor(Math.random() * doors.length)];
      if (!d) return;
      // they start a little way inside, hidden under the roof, and walk out through the door
      const at: Vec = [d.at[0] - d.n[0] * 1.1, d.at[1] - d.n[1] * 1.1];
      const pd = this.make(at[0], at[1], 'walker');
      pd.doorway = d.b;
      pd.goal = `out of ${d.b.type}`;
      this.game.ecs.req(pd.e, 'body').setActive(false);
      pd.exiting = { a: at, b: [d.at[0] + d.n[0] * 0.5, d.at[1] + d.n[1] * 0.5], t: 0, then: () => this.goTo(pd, d.out, () => this.headSomewhere(pd), true) };
      return;
    }
    const ids = this.graph.around(pp, SPAWN_MAX);
    for (let k = 0; k < 6; k++) {
      const id = ids[Math.floor(Math.random() * ids.length)];
      const nd = id !== undefined ? this.graph.nodes[id] : undefined;
      if (!nd?.road) continue;
      const d = dist(nd.p, pp);
      if (d < SPAWN_MIN || d > SPAWN_MAX || !outOfView(nd.p)) continue;
      this.spawnOnSidewalk(nd.p);
      return;
    }
  }

  private beachCells?: Set<string>;

  /** Within about 150 m of a beach (a 100 m grid built once from the beach lots). */
  private nearBeach(p: Vec): boolean {
    if (!this.beachCells) {
      this.beachCells = new Set();
      for (const l of this.game.map?.geo.data.lots ?? []) {
        if (l.kind !== 'beach') continue;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const q of l.poly) (x0 = Math.min(x0, q[0])), (y0 = Math.min(y0, q[1])), (x1 = Math.max(x1, q[0])), (y1 = Math.max(y1, q[1]));
        // (sampled every 25 m, so thin strips of sand count too)
        for (let x = x0; x <= x1; x += 25)
          for (let y = y0; y <= y1; y += 25) {
            if (!pointInPoly([x, y], l.poly)) continue;
            const cx = Math.floor(x / 100), cy = Math.floor(y / 100);
            for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) this.beachCells.add(`${cx + dx},${cy + dy}`);
          }
      }
    }
    return this.beachCells.has(`${Math.floor(p[0] / 100)},${Math.floor(p[1] / 100)}`);
  }

  private spawnOnSidewalk(p: Vec): void {
    const h = this.clock.hour;
    const r = Math.random();
    const rush = (h > 6 && h < 9.5) || (h > 17 && h < 20.5);
    // (Session 8 leftovers) the beachfront is where people run: about three times as many there
    const beach = this.nearBeach(p);
    const joggy = (rush ? 0.14 : 0.05) * (beach ? 3 : 1);
    if (r < joggy) {
      const pd = this.make(p[0], p[1], 'jogger', beach && Math.random() < 0.35 ? (Math.random() < 0.5 ? 'beach_m' : 'beach_f') : Math.random() < 0.6 ? 'jogger' : 'hoodie');
      pd.pace = rnd(2.7, 3.3);
      this.jog(pd);
      return;
    }
    if (r < joggy + 0.07 && h > 7 && h < 23.5 && this.tryHailer(p)) return;
    if (r < joggy + 0.15 && this.tryOwner(p)) return;
    const pd = this.make(p[0], p[1], 'walker');
    this.headSomewhere(pd);
  }

  // --- routing --------------------------------------------------------------------------------------

  /** Walks to `target` along the sidewalks (via crossings), then calls `then`. */
  goTo(pd: Ped, target: Vec, then?: () => void, direct = false): void {
    const P = this.pos(pd.e);
    pd.path = [];
    pd.cross = [];
    pd.pi = 0;
    pd.arrive = then;
    pd.act = 'walk';
    pd.t = 0;
    pd.stuck = 0;
    const n0 = direct ? -1 : this.graph.nearest(P, 25);
    const n1 = direct ? -1 : this.graph.nearest(target, 25);
    if (n0 >= 0 && n1 >= 0 && n0 !== n1 && dist(P, target) > 6) {
      const ids = this.graph.route(n0, n1);
      if (ids) {
        // skip the first node when it lies behind us
        let start = 0;
        if (ids.length > 1 && dist(P, this.graph.nodes[ids[1]].p) < dist(this.graph.nodes[ids[0]].p, this.graph.nodes[ids[1]].p) && !this.graph.edge(ids[0], ids[1])?.cross) start = 1;
        for (let i = start; i < ids.length; i++) {
          pd.path.push(this.graph.nodes[ids[i]].p);
          pd.cross.push(i > 0 ? this.graph.edge(ids[i - 1], ids[i])?.cross : undefined);
        }
      }
    }
    pd.path.push(target);
    pd.cross.push(undefined);
  }

  /** Off to a building of the kind the time of day suggests (and in through its door). */
  headSomewhere(pd: Ped): void {
    const P = this.pos(pd.e);
    const d = this.pickDoor(P, this.purpose());
    if (!d) {
      pd.act = 'idle';
      pd.until = this.time + 5;
      pd.next = () => this.headSomewhere(pd);
      return;
    }
    pd.goal = `to ${d.b.type}`;
    this.goTo(pd, d.out, () => this.enterDoor(pd, d));
  }

  private enterDoor(pd: Ped, d: Door): void {
    pd.doorway = d.b;
    const inside: Vec = [d.at[0] - d.n[0] * 0.45, d.at[1] - d.n[1] * 0.45];
    pd.path = [inside];
    pd.cross = [undefined];
    pd.pi = 0;
    pd.act = 'walk';
    pd.arrive = () => {
      pd.act = 'enter';
      pd.t = 0;
    };
  }

  private jog(pd: Ped): void {
    const P = this.pos(pd.e);
    const ids = this.graph.around(P, 160).filter((id) => this.graph.nodes[id].road && dist(this.graph.nodes[id].p, P) > 70);
    const id = ids[Math.floor(Math.random() * ids.length)];
    pd.goal = 'jogging';
    if (id === undefined) return this.headSomewhere(pd);
    this.goTo(pd, this.graph.nodes[id].p, () => this.jog(pd));
  }

  /** Stand (or do `act`) for `secs`, then run `next`. */
  private hold(pd: Ped, secs: number, next: () => void, pose?: Pose): void {
    pd.act = 'idle';
    pd.anchor = undefined;
    pd.until = this.time + secs;
    pd.next = next;
    const c = this.game.ecs.get(pd.e, 'character');
    if (c) c.pose = pose;
  }

  // --- the per-step brain ---------------------------------------------------------------------------

  fixed(dt: number): void {
    const { ecs } = this.game;
    this.time += dt;
    const pl = this.player();
    if (!pl) return;
    this.positions.length = 0;
    for (const pd of this.peds.values()) if (ecs.alive.has(pd.e)) this.positions.push({ e: pd.e, p: this.pos(pd.e) });
    if (!pl.driving) this.positions.push({ e: pl.e, p: pl.p });
    this.playerHitT -= dt;
    if (this.playerHitT <= 0) this.playerHits = 0;

    for (const pd of [...this.peds.values()]) {
      if (!ecs.alive.has(pd.e) || !ecs.has(pd.e, 'body')) {
        this.remove(pd);
        continue;
      }
      const n = ecs.req(pd.e, 'npc');
      if (n.mode === 'seated' && pd.act !== 'board') {
        // carried in a car (taxi / bus / own car)
        if (pd.act !== 'seated') pd.act = 'seated';
        continue;
      }
      if (n.mode !== 'ped' && n.mode !== 'seated') n.mode = 'ped';
      pd.t += dt;
      this.think(pd, dt, pl);
    }
    // panic spreads
    for (const pd of this.peds.values()) {
      if (!pd.panic || pd.act !== 'flee') continue;
      const P = this.pos(pd.e);
      for (const o of this.peds.values()) {
        if (o === pd || o.panic || !this.calmAct(o) || o.inside) continue;
        if (dist(this.pos(o.e), P) < 6 && Math.random() < dt * 0.8) this.flee(o, pd.threat, true, 0.3);
      }
    }
  }

  private calmAct(pd: Ped): boolean {
    return pd.act === 'walk' || pd.act === 'wait' || pd.act === 'idle' || pd.act === 'work' || pd.act === 'hail' || pd.act === 'chat';
  }

  private think(pd: Ped, dt: number, pl: { e: Entity; p: Vec; facing: number; driving: boolean }): void {
    const { ecs } = this.game;
    const P = this.pos(pd.e);
    const c = ecs.req(pd.e, 'character');
    const rig = ecs.get(pd.e, 'rig');
    const view = ecs.get(pd.e, 'view');
    if (view && pd.fadeIn < 1) view.alpha = pd.fadeIn = Math.min(1, pd.fadeIn + dt * 2.5);
    if (pd.exiting) {
      const x = pd.exiting;
      x.t = Math.min(1, x.t + dt / 1.2);
      const b = ecs.req(pd.e, 'body');
      b.setPosition({ x: x.a[0] + (x.b[0] - x.a[0]) * x.t, y: x.a[1] + (x.b[1] - x.a[1]) * x.t });
      c.facing = c.prevFacing = Math.atan2(x.b[1] - x.a[1], x.b[0] - x.a[0]);
      b.setLinearVelocity({ x: (x.b[0] - x.a[0]) / 1.2, y: (x.b[1] - x.a[1]) / 1.2 });
      if (x.t >= 1) {
        pd.exiting = undefined;
        b.setActive(true);
        x.then();
      }
      return;
    }
    if (pd.act === 'dead') {
      // lies where they fell; cleared after a while (sooner out of view)
      this.setGoal(pd, 0, 0);
      c.pose = undefined;
      c.aim = false;
      const b = ecs.req(pd.e, 'body');
      if (b.isActive() && pd.t > 0.8) b.setActive(false);
      if (pd.t > 150 || (pd.t > 30 && !this.seen(P, 4))) this.remove(pd);
      return;
    }

    if (rig?.fallen && pd.act !== 'down' && pd.act !== 'board') {
      this.endCall(pd);
      pd.act = 'down';
      pd.t = 0;
    }
    // progress check (stuck on a prop, a parked car, another person)
    pd.progT += dt;
    if (pd.progT > 1) {
      const moved = dist(P, pd.lastP);
      pd.lastP = P;
      pd.progT = 0;
      if (pd.act === 'walk' && moved < 0.3) {
        pd.stuck++;
        if (pd.stuck >= 2) (pd.sideT = 1), (pd.sideDir = Math.random() < 0.5 ? -1 : 1);
        if (pd.stuck >= 7 && pd.pi < pd.path.length && !this.seen(P)) {
          const q = pd.path[pd.pi];
          const b = ecs.req(pd.e, 'body');
          b.setPosition({ x: q[0], y: q[1] });
          pd.stuck = 0;
        } else if (pd.stuck >= 16 && !this.seen(P)) return this.remove(pd);
      } else pd.stuck = Math.max(0, pd.stuck - 1);
    }
    pd.sideT -= dt;
    c.handsUp = pd.act === 'hands' || pd.act === 'cower';
    if (pd.act === 'walk' || pd.act === 'wait') c.pose = pd.carry ? 'carry' : undefined;
    else if (pd.act !== 'idle' && pd.act !== 'work' && pd.act !== 'hail' && pd.act !== 'call' && pd.act !== 'film' && pd.act !== 'enter' && pd.act !== 'board') c.pose = undefined;
    if (pd.act !== 'idle' && pd.act !== 'work' && pd.act !== 'cower') c.crouch = false;
    const body = ecs.req(pd.e, 'body');
    const seated = !!(pd.anchor && (pd.anchor.sit || pd.anchor.lie));
    if (!body.isActive() && pd.act !== 'work' && pd.act !== 'idle' && pd.act !== 'board' && !(pd.act === 'cower' && seated)) {
      // sat or lay down and now has to get up: step out of the chair (or off the bed) first
      if (seated && pd.anchor) {
        const f = pd.anchor.face;
        const k = pd.anchor.lie ? 1.2 : 0.5;
        const q: Vec = [pd.anchor.p[0] - Math.cos(f) * k, pd.anchor.p[1] - Math.sin(f) * k];
        body.setPosition({ x: q[0], y: q[1] });
        const tr = ecs.req(pd.e, 'transform');
        tr.x = tr.px = q[0];
        tr.y = tr.py = q[1];
      }
      body.setActive(true);
    }

    switch (pd.act) {
      case 'walk':
        return this.walk(pd, dt, P);
      case 'wait': {
        const cr = pd.cross[pd.pi];
        pd.waitT += dt;
        const to = pd.path[pd.pi];
        this.setGoal(pd, 0, 0, to ? Math.atan2(to[1] - P[1], to[0] - P[0]) : undefined);
        if (!cr || this.canCross(cr, pd)) (pd.act = 'walk'), (pd.waitT = 0);
        return;
      }
      case 'idle':
      case 'work':
        this.anchored(pd, P, c, dt);
        if (pd.next && this.time >= pd.until) {
          const f = pd.next;
          pd.next = undefined;
          f();
        }
        return;
      case 'hail':
        return this.hailStep(pd, P, c);
      case 'board':
        return this.boardStep(pd, dt, P);
      case 'enter': {
        this.setGoal(pd, 0, 0);
        if (view) view.alpha = Math.max(0, 1 - pd.t / 0.5);
        if (pd.t > 0.5) this.remove(pd);
        return;
      }
      case 'hands': {
        this.setGoal(pd, 0, 0, Math.atan2(pl.p[1] - P[1], pl.p[0] - P[0]));
        pd.handsT -= dt;
        if (pd.handsT <= 0) {
          pd.threatened = false;
          this.flee(pd, pl.p, false, pd.robbed ? 0.7 : 0.4);
        }
        return;
      }
      case 'cower': {
        c.crouch = true;
        if (seated && !body.isActive()) {
          // ducking in their seat
          c.pose = undefined;
          c.handsUp = true;
          this.setGoal(pd, 0, 0, pd.anchor!.face);
          if (pd.t > pd.dur) pd.callAfter ? this.startCall(pd) : this.calm(pd);
          return;
        }
        this.setGoal(pd, 0, 0, Math.atan2(pd.threat[1] - P[1], pd.threat[0] - P[0]));
        if (pd.t > pd.dur) {
          if (pd.callAfter) this.startCall(pd);
          else this.calm(pd);
        }
        return;
      }
      case 'flee': {
        const goal = this.fleeGoal(pd, P);
        const dir = this.game.walker.toward(pd.e, P, goal, dt, 0.6);
        const sp = c.sprintSpeed * 0.85;
        if (dir) this.setGoal(pd, dir[0] * sp, dir[1] * sp);
        else pd.fleeAt = -99; // got there: pick the next spot
        this.leftBuilding(pd, P);
        // callers get a few seconds' distance, then phone it in
        if ((pd.callAfter && (pd.t > 3.5 || dist(P, pd.threat) > 20)) || pd.t > pd.dur || dist(P, pd.threat) > 45) {
          if (pd.callAfter) this.startCall(pd);
          else this.calm(pd);
        }
        return;
      }
      case 'chat': {
        // stopped to talk to the player: stand and look at them
        c.pose = undefined;
        this.setGoal(pd, 0, 0, Math.atan2(pl.p[1] - P[1], pl.p[0] - P[0]));
        if (this.focus.target !== pd || pd.t > 30) pd.act = pd.chatPrev ?? 'walk';
        return;
      }
      case 'call': {
        c.pose = 'phone';
        const away = norm(sub(P, pd.threat));
        const slow = pd.callT < 1.5 ? 1.1 : 0.35;
        const ok = clearRun(this.game, P, away[0], away[1], 1.5) > 1.2;
        this.setGoal(pd, ok ? away[0] * slow : 0, ok ? away[1] * slow : 0, Math.atan2(away[1], away[0]));
        pd.callT += dt;
        if (pd.callT >= pd.callTotal) {
          this.endCall(pd);
          // (they tell the police where it happened, not where they are standing)
          this.policeCalled(pd.threat ?? P, pd.saw ?? 'witness');
          this.calm(pd);
        }
        return;
      }
      case 'film': {
        c.pose = 'film';
        const d = dist(P, pl.p);
        const to = norm(sub(pl.p, P));
        const sp = d < 6 ? -0.9 : d > 13 ? 1.3 : 0;
        this.setGoal(pd, to[0] * sp, to[1] * sp, Math.atan2(to[1], to[0]));
        if (pd.t > pd.dur || d > 40) this.calm(pd);
        return;
      }
      case 'fight':
        return this.fightStep(pd, dt, P, pl);
      case 'down': {
        this.setGoal(pd, 0, 0);
        if (!rig?.fallen && pd.t > 0.6) {
          pd.hp = Math.max(1, pd.hp);
          this.flee(pd, pd.threat, true, pd.dutiful * 0.8);
        }
        return;
      }
      case 'seated':
        return;
    }
  }

  private walk(pd: Ped, _dt: number, P: Vec): void {
    if (pd.pi >= pd.path.length) {
      const f = pd.arrive;
      pd.arrive = undefined;
      pd.path = [];
      this.setGoal(pd, 0, 0);
      if (f) f();
      else this.hold(pd, 2, () => this.headSomewhere(pd));
      return;
    }
    const tgt = pd.path[pd.pi];
    const last = pd.pi === pd.path.length - 1;
    const d = dist(P, tgt);
    if (d < (last ? 0.3 : 0.75)) {
      pd.pi++;
      if (pd.cross[pd.pi] && pd.pi < pd.path.length) (pd.act = 'wait'), (pd.waitT = 0);
      return;
    }
    const prev = pd.pi > 0 ? pd.path[pd.pi - 1] : P;
    const crossing = !!pd.cross[pd.pi];
    let tx = tgt[0], ty = tgt[1];
    if (!last && !crossing && dist(prev, tgt) > 0.5) {
      const sd = norm(sub(tgt, prev));
      tx += -sd[1] * pd.lat;
      ty += sd[0] * pd.lat;
    }
    const dir = norm([tx - P[0], ty - P[1]]);
    let sp = pd.pace * (crossing ? 1.25 : 1);
    if (last) sp *= Math.min(1, d / 0.8 + 0.35);
    let vx = dir[0] * sp, vy = dir[1] * sp;
    // keep out of each other's way: step aside for whoever is just ahead
    for (const o of this.positions) {
      if (o.e === pd.e) continue;
      const rx = o.p[0] - P[0], ry = o.p[1] - P[1];
      const dd = Math.hypot(rx, ry);
      if (dd > 1.4 || dd < 1e-3) continue;
      const ahead = (rx * dir[0] + ry * dir[1]) / dd;
      if (ahead < 0.2) continue;
      const side = dir[0] * ry - dir[1] * rx > 0 ? -1 : 1;
      const k = (1.4 - dd) * 1.1 * ahead;
      vx += -dir[1] * side * k;
      vy += dir[0] * side * k;
    }
    if (pd.sideT > 0) {
      vx += -dir[1] * pd.sideDir * 1.2;
      vy += dir[0] * pd.sideDir * 1.2;
    }
    this.setGoal(pd, vx, vy);
  }

  /** Signals: walk phase. Elsewhere: no car close or coming fast. Impatient people jaywalk on a gap. */
  private canCross(cr: Crossing, pd: Ped): boolean {
    if (cr.signal) {
      if (this.game.traffic!.signals.pedWalk(cr.node, cr.key)) return true;
      return pd.brave > 0.88 && pd.waitT > 12 && this.gapClear(cr, 7);
    }
    return this.gapClear(cr, 5);
  }

  private gapClear(cr: Crossing, ttc: number): boolean {
    const mid: Vec = [(cr.a[0] + cr.b[0]) / 2, (cr.a[1] + cr.b[1]) / 2];
    for (const e of this.game.vehicles!.vehicleNear(mid[0], mid[1], 45)) {
      const t = this.game.ecs.req(e, 'transform');
      const v = this.game.ecs.req(e, 'body').getLinearVelocity();
      const r: Vec = [mid[0] - t.x, mid[1] - t.y];
      const d = Math.hypot(r[0], r[1]);
      if (d < 6) return false;
      const s = Math.hypot(v.x, v.y);
      if (s < 1.2) continue;
      const along = (r[0] * v.x + r[1] * v.y) / s;
      const lateral = Math.abs(r[0] * v.y - r[1] * v.x) / s;
      if (along > 0 && lateral < 9 && along / s < ttc) return false;
    }
    return true;
  }

  private anchored(pd: Ped, P: Vec, c: { pose?: Pose; crouch: boolean }, dt = 1 / 60): void {
    const a = pd.anchor;
    if (!a) {
      this.setGoal(pd, 0, 0);
      return;
    }
    c.pose = a.pose;
    c.crouch = !!a.crouch;
    const body = this.game.ecs.req(pd.e, 'body');
    if ((a.sit || a.lie) && body.isActive()) {
      // walking over to a chair (or a bed): up to the spot beside it first, then sit down
      const k = a.lie ? 1.2 : 0.55;
      const q: Vec = [a.p[0] - Math.cos(a.face) * k, a.p[1] - Math.sin(a.face) * k];
      const dq = dist(P, q), dp = dist(P, a.p);
      if (dq > 0.35 && dp > 0.5) {
        c.pose = undefined;
        c.crouch = false;
        const sp = Math.min(pd.pace, dq * 3);
        const dir = dq > 0.8 ? this.game.walker.toward(pd.e, P, q, dt, 0.15) : ([(q[0] - P[0]) / dq, (q[1] - P[1]) / dq] as Vec);
        if (dir) this.setGoal(pd, dir[0] * sp, dir[1] * sp);
        else this.setGoal(pd, 0, 0, a.face);
        return;
      }
    }
    if (a.sit || a.lie) {
      if (body.isActive()) body.setActive(false);
      body.setPosition({ x: a.p[0], y: a.p[1] });
      const t = this.game.ecs.req(pd.e, 'transform');
      t.x = a.p[0];
      t.y = a.p[1];
      this.game.ecs.req(pd.e, 'character').facing = a.face;
      this.setGoal(pd, 0, 0, a.face);
      return;
    }
    if (!body.isActive()) body.setActive(true);
    const d = dist(P, a.p);
    if (d > 0.15) {
      const sp = Math.min(pd.pace, d * 3);
      // back to their spot round the furniture and through the doorways
      const dir = d > 0.8 ? this.game.walker.toward(pd.e, P, a.p, dt, 0.15) : ([(a.p[0] - P[0]) / d, (a.p[1] - P[1]) / d] as Vec);
      if (dir) this.setGoal(pd, dir[0] * sp, dir[1] * sp, d < 0.6 ? a.face : undefined);
      else this.setGoal(pd, 0, 0, a.face);
    } else this.setGoal(pd, 0, 0, a.face);
  }

  /**
   * Where a fleeing person runs: out of the building by the door farthest from the threat, or
   * outdoors the most open way that leads away from it (re-chosen now and then).
   */
  private fleeGoal(pd: Ped, P: Vec): Vec {
    if (pd.fleeTo && pd.fleeAt !== undefined && this.time - pd.fleeAt < 1.6) return pd.fleeTo;
    pd.fleeAt = this.time;
    const away = norm(sub(P, pd.threat));
    if (pd.inside) {
      const b = this.game.interiors?.building(pd.inside);
      if (b && pointInPoly(P, b.poly)) {
        let best: Vec | null = null;
        let bs = -Infinity;
        for (const d of this.graph.doors) {
          if (d.b.id !== pd.inside || d.kind === 'garage') continue;
          const s = dist(d.out, pd.threat) - dist(d.out, P) * 0.5;
          if (s > bs) (bs = s), (best = [d.out[0] + d.n[0] * 3, d.out[1] + d.n[1] * 3]);
        }
        if (best) return (pd.fleeTo = best);
      }
    }
    let bestDir: Vec = away;
    let bestScore = -Infinity;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const dx = Math.cos(a), dy = Math.sin(a);
      const along = dx * away[0] + dy * away[1];
      if (along < -0.1) continue;
      const run = clearRun(this.game, P, dx, dy, 16);
      const keep = pd.fleeTo ? Math.max(0, dx * (pd.fleeTo[0] - P[0]) + dy * (pd.fleeTo[1] - P[1])) / (dist(pd.fleeTo, P) || 1) : 0;
      const score = along * 1.2 + (run / 16) * 1.4 + keep * 0.3;
      if (score > bestScore) (bestScore = score), (bestDir = [dx, dy]);
    }
    return (pd.fleeTo = [P[0] + bestDir[0] * 18, P[1] + bestDir[1] * 18]);
  }

  /** An occupant who ran out of their building is now just someone in the street. */
  leftBuilding(pd: Ped, P: Vec): void {
    if (!pd.inside) return;
    const b = this.game.interiors?.building(pd.inside);
    if (b && pointInPoly(P, b.poly)) return;
    pd.inside = undefined;
    pd.anchor = undefined;
    pd.job = 'walker';
    pd.street = true;
    const view = this.game.ecs.get(pd.e, 'view');
    if (view) {
      view.visible = true;
      view.zIndex = Z_CHARACTER;
    }
    const c = this.game.ecs.get(pd.e, 'character');
    if (c) c.level = 0;
  }

  // --- reactions ----------------------------------------------------------------------------------

  /** Back to normal life after a scare. */
  calm(pd: Ped): void {
    const c = this.game.ecs.get(pd.e, 'character');
    if (c) (c.pose = undefined), (c.handsUp = false), (c.crouch = false);
    pd.panic = false;
    pd.callAfter = false;
    pd.threatened = false;
    pd.carry = false;
    if (pd.inside && pd.anchor) {
      pd.act = pd.anchor.act;
      return;
    }
    pd.anchor = undefined;
    if (pd.job === 'delivery' || pd.job === 'gardener' || pd.job === 'worker' || pd.job === 'rider') {
      // the scare ends the job: they leave
      if (pd.site) this.sites.get(pd.site)?.peds.delete(pd.e);
      pd.site = undefined;
      pd.job = 'walker';
    }
    pd.street = true;
    this.headSomewhere(pd);
  }

  flee(pd: Ped, from: Vec, panic: boolean, callChance: number): void {
    this.endCall(pd);
    pd.carry = false;
    pd.act = 'flee';
    pd.t = 0;
    pd.dur = rnd(6, 10);
    pd.threat = from;
    pd.panic = panic;
    pd.callAfter = Math.random() < callChance;
    pd.anchor = pd.inside ? pd.anchor : undefined;
  }

  private startCall(pd: Ped): void {
    pd.act = 'call';
    pd.t = 0;
    pd.callT = 0;
    pd.callTotal = rnd(3, 5);
    pd.callAfter = false;
    if (!pd.icon) {
      pd.icon = new Graphics();
      this.icons.addChild(pd.icon);
    }
  }

  private endCall(pd: Ped): void {
    if (pd.icon) {
      pd.icon.destroy();
      pd.icon = undefined;
    }
    if (pd.act === 'call') pd.act = 'idle';
  }

  private policeCalled(p: Vec, kind: string): void {
    this.reports.push({ p, t: this.time, kind });
    if (this.reports.length > 30) this.reports.shift();
    this.game.interactions.toast('A witness called the police');
    this.onPoliceCalled?.(p, kind);
  }

  /** How one bystander reacts to a crime they saw. */
  private witness(pd: Ped, p: Vec, sev: number, d: number, kind = 'crime'): void {
    pd.reactAt = this.time;
    pd.saw = kind;
    const armed = this.armed();
    if (pd.gun && sev >= 1 && d < 30 && pd.brave > 0.7 && !pd.inside) return this.startFight(pd);
    if (pd.inside && pd.anchor) {
      // people at work or at home: duck and call
      pd.act = 'cower';
      pd.t = 0;
      pd.dur = rnd(6, 12);
      pd.threat = p;
      pd.callAfter = Math.random() < 0.3 + pd.dutiful * 0.5;
      return;
    }
    const r = Math.random();
    if (sev >= 2 && d < 16) return this.flee(pd, p, true, pd.dutiful * 0.7);
    if (r < 0.2 + pd.dutiful * 0.3) {
      pd.threat = p;
      return this.startCall(pd);
    }
    if (r < 0.45 + pd.nosy * 0.3 && sev < 3) {
      pd.act = 'film';
      pd.t = 0;
      pd.dur = rnd(8, 14);
      return;
    }
    if (!armed && sev <= 1.5 && d < 9 && pd.brave > 0.86) return this.startFight(pd);
    this.flee(pd, p, sev >= 2, pd.dutiful * 0.5);
  }

  /** A crime happened at p: everyone who can see it reacts. sev: 0.5 threat, 1 assault, 2 carjack / hit, 3 gunfire. */
  crime(kind: string, p: Vec, sev: number, victim?: Entity): void {
    const key = `${kind}@${Math.round(p[0] / 4)},${Math.round(p[1] / 4)}`;
    if (key === this.lastCrime) return;
    this.lastCrime = key;
    this.onCrime?.(kind, p, sev);
    const R = sev >= 3 ? 60 : sev >= 2 ? 32 : sev >= 1 ? 22 : 12;
    for (const pd of this.peds.values()) {
      if (pd.e === victim || !this.calmAct(pd) || this.time - pd.reactAt < 6) continue;
      const P = this.pos(pd.e);
      const d = dist(P, p);
      if (d > R) continue;
      // indoors a gunshot is heard by everyone in the building, seen or not
      const heard = !!pd.inside && (sev >= 2.5 || (d < 14 && sev >= 1));
      if (!heard && !this.rayClear(P, p)) continue;
      this.witness(pd, p, sev, d, kind);
    }
  }

  /** The player has a weapon in hand. */
  private armed(): boolean {
    return this.game.combat?.playerArmed() ?? WEAPONS.some((id) => inventory.count(id) > 0);
  }

  /** Shot, stabbed or clubbed (combat.ts): die, go down, run, or shoot back. */
  private hurtBy(victim: Entity, info: HitInfo, died: boolean): void {
    const pd = this.peds.get(victim);
    const fromPlayer = info.from !== undefined && this.game.ecs.has(info.from, 'player');
    const P = this.pos(victim);
    if (pd && info.kind !== 'punch' && (info.kind !== 'car' || died)) {
      this.endCall(pd);
      pd.threat = info.from !== undefined ? this.pos(info.from) : P;
      if (died) {
        if (pd.site) this.sites.get(pd.site)?.peds.delete(pd.e);
        pd.site = undefined;
        pd.act = 'dead';
        pd.t = 0;
        pd.anchor = undefined;
        pd.callAfter = false;
        pd.carry = false;
        pd.board = undefined;
        pd.fighter = undefined;
      } else if (pd.act === 'fight' && pd.gun) {
        // already shooting back
      } else if (pd.gun && fromPlayer && pd.brave > 0.5 && !pd.inside) this.startFight(pd);
      else if (info.amount >= 25 && Math.random() < 0.5 && pd.act !== 'seated') {
        this.game.ecs.get(victim, 'rig')?.fall(rnd(1.2, 2.4));
        pd.act = 'down';
        pd.t = 0;
      } else if (pd.inside && pd.anchor) {
        pd.act = 'cower';
        pd.t = 0;
        pd.dur = rnd(8, 14);
        pd.callAfter = Math.random() < pd.dutiful;
      } else if (pd.act !== 'seated') this.flee(pd, pd.threat, true, 0.3 + pd.dutiful * 0.5);
    }
    if (fromPlayer && info.kind !== 'punch') this.crime(died ? 'murder' : info.kind === 'bullet' ? 'shooting' : 'assault', P, info.kind === 'bullet' || died ? 3 : 1, victim);
  }

  private startFight(pd: Ped): void {
    this.endCall(pd);
    if (pd.gun) {
      const pl = this.player();
      pd.fighter = makeFighter(pd.e, 0.35 + pd.brave * 0.25, [5, 14]);
      pd.fighter.target = pl?.e ?? null;
      this.game.combat?.arm(pd.e, pd.gun);
    }
    pd.act = 'fight';
    pd.t = 0;
    pd.fightT = 0;
    pd.punchCool = 0.4;
    pd.anchor = pd.inside ? pd.anchor : undefined;
  }

  private fightStep(pd: Ped, dt: number, P: Vec, pl: { e: Entity; p: Vec; driving: boolean }): void {
    const rig = this.game.ecs.req(pd.e, 'rig');
    const c = this.game.ecs.req(pd.e, 'character');
    const d = dist(P, pl.p);
    const to = norm(sub(pl.p, P));
    pd.fightT += dt;
    if (pd.fighter) {
      const h = this.game.ecs.get(pd.e, 'health');
      const ph = this.game.ecs.get(pl.e, 'health');
      if (d > 60 || pd.fightT > 45 || (h && h.hp < 30) || ph?.dead) {
        c.aim = false;
        c.crouch = false;
        this.game.combat?.equip(pd.e, 'fists');
        pd.fighter = undefined;
        this.flee(pd, pl.p, true, pd.dutiful * 0.8);
        return;
      }
      const r = gunStep(this.game, pd.fighter, dt, c.runSpeed, c.walkSpeed);
      this.setGoal(pd, r.vx, r.vy, r.face);
      return;
    }
    if (pl.driving || d > 20 || pd.fightT > 16 || pd.hp <= 1) {
      this.flee(pd, pl.p, false, pd.dutiful * 0.8);
      return;
    }
    const sp = d > 2.5 ? c.runSpeed : d > 0.85 ? c.walkSpeed : 0;
    this.setGoal(pd, to[0] * sp, to[1] * sp, Math.atan2(to[1], to[0]));
    pd.punchCool -= dt;
    if (d < 1 && pd.punchCool <= 0) {
      rig.punch();
      pd.punchCool = rnd(0.8, 1.3);
    }
  }

  /** Someone's punch landed (systems.ts): on a pedestrian, or by one on the player. */
  punched(attacker: Entity, victim: Entity): void {
    const { ecs } = this.game;
    if (ecs.has(victim, 'player')) {
      if (!this.peds.has(attacker)) return;
      this.playerHits++;
      this.playerHitT = 6;
      const b = ecs.get(victim, 'body');
      const at = this.pos(attacker), vp = this.pos(victim);
      const dir = norm(sub(vp, at));
      b?.applyLinearImpulse({ x: dir[0] * 110, y: dir[1] * 110 }, b.getPosition(), true);
      this.game.camera.shake(0.12);
      if (this.playerHits >= 3) {
        ecs.get(victim, 'rig')?.fall(1.6);
        this.playerHits = 0;
      }
      return;
    }
    const pd = this.peds.get(victim);
    if (!pd || !ecs.has(attacker, 'player')) return;
    const P = this.pos(victim);
    const rig = ecs.get(victim, 'rig');
    pd.hp -= 1;
    pd.threat = this.pos(attacker);
    this.endCall(pd);
    if (pd.hp <= 0) {
      rig?.fall(rnd(8, 12));
      pd.act = 'down';
      pd.t = 0;
      pd.callAfter = false;
    } else if (pd.act !== 'fight') {
      if (pd.brave > 0.7 && !this.armed() && pd.hp >= 2) this.startFight(pd);
      else if (pd.inside && pd.anchor) {
        pd.act = 'cower';
        pd.t = 0;
        pd.dur = rnd(6, 10);
        pd.callAfter = Math.random() < pd.dutiful;
      } else this.flee(pd, pd.threat, true, 0.2 + pd.dutiful * 0.6);
    }
    this.crime('assault', P, 1, victim);
  }

  /** A car knocked someone down (vehicles/manager.ts). */
  hitByCar(e: Entity, car: Entity | undefined, impulse: number): void {
    const pd = this.peds.get(e);
    if (!pd) return;
    const rig = this.game.ecs.get(e, 'rig');
    pd.hp -= impulse > 700 ? 3 : 1.5;
    rig?.fall(pd.hp <= 0 ? rnd(10, 14) : rnd(2.5, 4));
    this.endCall(pd);
    pd.act = 'down';
    pd.t = 0;
    const P = this.pos(e);
    pd.threat = car !== undefined ? this.pos(car) : P;
    const bd = this.game.vehicles!.boarding;
    if (car !== undefined && bd.driving && bd.vehicle === car) this.crime('hit_ped', P, 2, e);
  }

  // --- the player: threats and mugging ---------------------------------------------------------------

  private mugging(pl: { e: Entity; p: Vec; facing: number; driving: boolean }): void {
    const { ecs, input } = this.game;
    if (pl.driving || this.game.paused || inventory.visible || modal.open) return;
    const prig = ecs.get(pl.e, 'rig');
    const aiming = input.held('aim') && !prig?.fallen;
    if (aiming) {
      let best: Ped | undefined;
      let bestScore = Infinity;
      for (const pd of this.peds.values()) {
        if (pd.act === 'down' || pd.act === 'dead' || pd.act === 'seated' || pd.act === 'board' || pd.act === 'enter') continue;
        if (pd.inside && !this.occupantVisible(pd)) continue;
        const P = this.pos(pd.e);
        const d = dist(P, pl.p);
        if (d > 8) continue;
        const a = Math.atan2(P[1] - pl.p[1], P[0] - pl.p[0]);
        const da = Math.abs(Math.atan2(Math.sin(a - pl.facing), Math.cos(a - pl.facing)));
        if (da > 0.32) continue;
        const score = d + da * 10;
        if (score < bestScore && this.rayClear(pl.p, P)) (bestScore = score), (best = pd);
      }
      if (best) this.threaten(best, pl.p);
    }
    // search a body: wallet, and their gun if they had one
    for (const pd of this.peds.values()) {
      if (pd.act !== 'dead' || pd.looted) continue;
      const d = dist(this.pos(pd.e), pl.p);
      if (d > 1.6) continue;
      this.game.interactions.offer({
        id: `loot${pd.e}`,
        label: 'Search the body',
        button: 'interact',
        dist: d,
        run: () => {
          pd.looted = true;
          const got: string[] = [];
          if (!pd.robbed && Math.random() < 0.75 && !inventory.give('wallet', 1)) got.push('a wallet');
          if (pd.gun && !inventory.give(pd.gun, 1)) {
            got.push('a pistol');
            inventory.give('ammo_9mm', 8 + Math.floor(Math.random() * 10));
          }
          this.game.interactions.toast(got.length ? `Found ${got.join(' and ')}` : 'Nothing worth taking');
        },
      });
    }
    // hand over the wallet
    for (const pd of this.peds.values()) {
      if (pd.act !== 'hands' || pd.robbed) continue;
      const d = dist(this.pos(pd.e), pl.p);
      if (d > 1.9) continue;
      this.game.interactions.offer({
        id: `mug${pd.e}`,
        label: 'Take their wallet',
        button: 'interact',
        dist: d,
        run: () => {
          pd.robbed = true;
          pd.handsT = 1.4;
          const left = inventory.give('wallet', 1);
          this.game.interactions.toast(left ? 'No room for the wallet' : 'Took a wallet');
        },
      });
    }
  }

  private threaten(pd: Ped, from: Vec): void {
    if (this.onHoldUp?.(pd, from, this.armed())) return;
    if (pd.act === 'hands') {
      pd.handsT = Math.max(pd.handsT, 4);
      return;
    }
    if (pd.threatened || pd.act === 'flee' || pd.act === 'fight') return;
    pd.threatened = true;
    this.endCall(pd);
    pd.threat = from;
    const armed = this.armed();
    const comply = armed ? 0.93 : 0.35 + (1 - pd.brave) * 0.5;
    const r = Math.random();
    const P = this.pos(pd.e);
    if (r < comply) {
      pd.act = 'hands';
      pd.t = 0;
      pd.handsT = 4;
      if (pd.inside) {
        const b = this.game.ecs.req(pd.e, 'body');
        if (!b.isActive()) b.setActive(true);
      }
    } else if (!armed && pd.brave > 0.6) this.startFight(pd);
    else this.flee(pd, from, true, 0.3 + pd.dutiful * 0.5);
    this.crime('threat', P, 0.6, pd.e);
  }

  // --- cars: getting in and out (same door animation as the player) ------------------------------------

  private doorPoints(car: Entity, door: number): { out: Vec; seat: Vec; angle: number } {
    const { ecs } = this.game;
    const v = ecs.req(car, 'vehicle');
    const t = ecs.req(car, 'transform');
    const d = v.model.doors[door];
    const xs = d.poly.map((p) => p[0]);
    const mid = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : d.hinge[0] - 0.15;
    const out = toWorld(t.x, t.y, t.angle, [mid + 0.15, d.side * (v.model.width / 2 + 0.5)]);
    const drv = v.model.doors[0].seat ?? [0.1, -0.38];
    const seat = toWorld(t.x, t.y, t.angle, [d.seat?.[0] ?? mid, d.side * Math.abs(drv[1])]);
    return { out, seat, angle: t.angle };
  }

  /** The kerb-side rear door (taxi fares), else the kerb-side front door, else the driver's. */
  private passengerDoor(car: Entity): number {
    const doors = this.game.ecs.req(car, 'vehicle').model.doors;
    let best = 0;
    doors.forEach((d, i) => {
      if (d.side === 1 && (doors[best].side !== 1 || d.hinge[0] < doors[best].hinge[0])) best = i;
    });
    return best;
  }

  /** Walk to a car door, open it, climb in, close it. */
  board(pd: Ped, car: Entity, door: number, driver: boolean, done: () => void): void {
    pd.board = { car, door, phase: 'walk', t: 0, driver, done };
    pd.act = 'board';
    pd.t = 0;
  }

  /** Open the door, step out, close it (the person must be seated in the car). */
  alight(pd: Ped, car: Entity, door: number, done: () => void): void {
    const v = this.game.ecs.get(car, 'vehicle');
    if (!v) return;
    pd.board = { car, door, phase: 'out', t: 0, driver: v.driver === pd.e, done };
    pd.act = 'board';
    pd.t = 0;
    v.doorGoal[door] = 1;
    v.doorFree[door] = false;
    const { out } = this.doorPoints(car, door);
    this.game.vehicles!.audio.hit('door', 0.5, out[0], out[1]);
  }

  private boardStep(pd: Ped, dt: number, P: Vec): void {
    const B = pd.board!;
    const { ecs } = this.game;
    const v = ecs.get(B.car, 'vehicle');
    const view = ecs.req(pd.e, 'view');
    const body = ecs.req(pd.e, 'body');
    const npc = ecs.req(pd.e, 'npc');
    if (!v || v.burnt || (B.phase === 'walk' && (v.driver !== null && B.driver))) {
      // the car is gone or someone else took it
      pd.board = undefined;
      view.alpha = 1;
      if (npc.mode === 'seated') unseatNpc(this.game, pd.e, P[0], P[1], 0);
      npc.mode = 'ped';
      if (B.driver && v && v.driver !== null && v.driver !== pd.e) return this.ownerOutraged(pd, B.car);
      return this.calm(pd);
    }
    B.t += dt;
    const { out, seat, angle } = this.doorPoints(B.car, B.door);
    const side = v.model.doors[B.door].side;
    const lerp = (a: Vec, b: Vec, k: number): Vec => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    const audio = this.game.vehicles!.audio;
    switch (B.phase) {
      case 'walk': {
        const d = dist(P, out);
        const to = norm(sub(out, P));
        const sp = Math.min(pd.pace, d * 4);
        this.setGoal(pd, to[0] * sp, to[1] * sp, d < 0.5 ? angle - (side * Math.PI) / 2 : undefined);
        if (d < 0.3 || (B.t > 0.8 && d < 0.55)) {
          B.phase = 'open';
          B.t = 0;
          v.locked = false;
          v.doorGoal[B.door] = 1;
          v.doorFree[B.door] = false;
          audio.hit('door', 0.6, out[0], out[1]);
        } else if (B.t > 25) this.calm(pd);
        return;
      }
      case 'open':
        this.setGoal(pd, 0, 0, angle - (side * Math.PI) / 2);
        if (v.rig.doors[B.door] > 0.85 || B.t > 1.2) (B.phase = 'in'), (B.t = 0), body.setActive(false);
        return;
      case 'in': {
        const k = Math.min(1, B.t / 0.45);
        const at = lerp(out, seat, k);
        body.setPosition({ x: at[0], y: at[1] });
        view.alpha = 1 - k;
        if (k >= 1) {
          seatNpc(this.game, pd.e);
          view.alpha = 1;
          v.occupants.add(pd.e);
          if (B.driver) v.driver = pd.e;
          v.doorGoal[B.door] = 0;
          B.phase = 'close';
          B.t = 0;
        }
        return;
      }
      case 'close':
        if (v.rig.doors[B.door] < 0.05 || B.t > 1) {
          audio.hit('door', 0.8, out[0], out[1]);
          pd.board = undefined;
          pd.act = 'seated';
          B.done();
        }
        return;
      case 'out':
        if (v.rig.doors[B.door] > 0.85 || B.t > 1.2) {
          v.occupants.delete(pd.e);
          if (v.driver === pd.e) v.driver = null;
          unseatNpc(this.game, pd.e, seat[0], seat[1], angle + (side * Math.PI) / 2);
          npc.mode = 'ped';
          body.setActive(false);
          view.alpha = 0;
          B.phase = 'step';
          B.t = 0;
        }
        return;
      case 'step': {
        const k = Math.min(1, B.t / 0.4);
        const at = lerp(seat, out, k);
        body.setPosition({ x: at[0], y: at[1] });
        const tr = ecs.req(pd.e, 'transform');
        tr.x = at[0];
        tr.y = at[1];
        view.alpha = k;
        if (k >= 1) {
          body.setActive(true);
          v.doorGoal[B.door] = 0;
          B.phase = 'shut';
          B.t = 0;
        }
        return;
      }
      case 'shut':
        this.setGoal(pd, 0, 0);
        if (v.rig.doors[B.door] < 0.05 || B.t > 1) {
          audio.hit('door', 0.8, out[0], out[1]);
          pd.board = undefined;
          pd.act = 'idle';
          B.done();
        }
        return;
    }
  }

  /** Someone is taking their car. */
  private ownerOutraged(pd: Ped, car: Entity): void {
    const P = this.pos(pd.e);
    const cp = this.pos(car);
    if (pd.brave > 0.65 && !this.armed()) this.startFight(pd);
    else this.flee(pd, cp, false, 0.85);
    this.crime('car_theft', P, 1.5, pd.e);
  }

  /** A pedestrian walks to a kerb-parked car and drives it away. */
  private tryOwner(p: Vec): boolean {
    const { ecs } = this.game;
    const bd = this.game.vehicles!.boarding;
    const cars = this.game.vehicles!.vehicleNear(p[0], p[1], 55).filter((e) => {
      const v = ecs.req(e, 'vehicle');
      return v.slot?.startsWith('kerb:') && v.driver === null && !v.ai && !v.burnt && bd.vehicle !== e && v.engine > 0.5 && ![...this.peds.values()].some((o) => o.car === e);
    });
    const car = cars[Math.floor(Math.random() * cars.length)];
    if (car === undefined) return false;
    const pd = this.make(p[0], p[1], 'owner');
    pd.car = car;
    pd.goal = 'to own car';
    const { out } = this.doorPoints(car, 0);
    this.goTo(pd, out, () =>
      this.board(pd, car, 0, true, () => {
        const v = ecs.get(car, 'vehicle');
        if (v) v.sim.engineOn = true;
        // a moment to settle in, then pull out into traffic
        pd.act = 'seated';
        setTimeout(() => {
          if (!ecs.alive.has(pd.e) || !ecs.has(car, 'vehicle')) return;
          if (this.game.traffic!.adopt(car, pd.e)) {
            this.peds.delete(pd.e);
          } else this.alight(pd, car, 0, () => this.calm(pd));
        }, 1200);
      }),
    );
    return true;
  }

  // --- taxis --------------------------------------------------------------------------------------

  private kerbSpot(p: Vec): { spot: Vec; face: number } | null {
    const g = this.game.traffic!.graph;
    let best: { spot: Vec; face: number } | null = null;
    let bd = 9;
    for (const l of g.lanesNear(p, 12)) {
      if (l.index !== l.count - 1) continue;
      const pr = l.line.project(p);
      if (pr.d > bd || pr.s < 10 || pr.s > l.line.length - (l.stopBeforeEnd ?? 0) - 10) continue;
      const rg = this.game.map!.geo.roads.get(l.road);
      if (!rg || rg.sw < 1.2) continue;
      const { p: q, t } = l.line.at(pr.s);
      const r = right(t);
      const w = rg.road.laneWidth / 2 + 0.45;
      bd = pr.d;
      best = { spot: [q[0] + r[0] * w, q[1] + r[1] * w], face: Math.atan2(-r[1], -r[0]) };
    }
    return best;
  }

  private tryHailer(p: Vec): boolean {
    const k = this.kerbSpot(p);
    if (!k) return false;
    const pd = this.make(p[0], p[1], 'hailer');
    pd.goal = 'hailing a taxi';
    this.goTo(pd, k.spot, () => {
      pd.act = 'hail';
      pd.t = 0;
      pd.anchor = { p: k.spot, face: k.face, pose: 'wave', act: 'idle' };
    });
    return true;
  }

  private hailStep(pd: Ped, P: Vec, c: { pose?: Pose; crouch: boolean }): void {
    this.anchored(pd, P, c);
    const tr = this.game.traffic!;
    if (pd.car === undefined && Math.floor(pd.t * 2) !== Math.floor((pd.t - 1 / 60) * 2)) {
      for (const taxi of tr.near(P, 90, 'taxi')) {
        const v = this.game.ecs.req(taxi, 'vehicle');
        if (v.occupants.size > 1) continue;
        const ok = tr.requestStop(taxi, P, (st) => {
          if (st === 'missed') {
            if (pd.act === 'hail') pd.car = undefined;
            return;
          }
          if (pd.act !== 'hail' || !this.game.ecs.has(taxi, 'vehicle')) return tr.resume(taxi);
          const door = this.passengerDoor(taxi);
          pd.anchor = undefined;
          this.board(pd, taxi, door, false, () => {
            pd.job = 'passenger';
            pd.street = false;
            pd.until = this.time + rnd(25, 60);
            tr.resume(taxi);
          });
        });
        if (ok) {
          pd.car = taxi;
          break;
        }
      }
    }
    if (pd.t > 70 && pd.act === 'hail') {
      pd.anchor = undefined;
      pd.car = undefined;
      this.headSomewhere(pd);
    }
  }

  /** Every few seconds: a taxi drops its fare, or a driver parks and gets out. */
  private dropOffs(pp: Vec): void {
    const { ecs } = this.game;
    const tr = this.game.traffic!;
    for (const pd of this.peds.values()) {
      if (pd.job !== 'passenger' || pd.act !== 'seated' || pd.car === undefined || this.time < pd.until) continue;
      const taxi = pd.car;
      if (!tr.driving(taxi)) continue;
      const k = tr.kerbAhead(taxi, rnd(20, 30));
      if (!k) continue;
      pd.until = this.time + 30;
      tr.requestStop(taxi, k, (st) => {
        if (st !== 'stopped' || !ecs.alive.has(pd.e)) return;
        this.alight(pd, taxi, this.passengerDoor(taxi), () => {
          tr.resume(taxi);
          pd.job = 'walker';
          pd.car = undefined;
          pd.street = true;
          this.headSomewhere(pd);
        });
      });
      return;
    }
    // a private car turns into a car park or a driveway (or parks by the kerb) and its driver
    // walks off: home, into the shop, or just away
    if (Math.random() > 0.6) return;
    const cars = tr.near(pp, 70).filter((e) => {
      const v = ecs.req(e, 'vehicle');
      return !v.model.bike && v.model.id !== 'bus' && v.model.id !== 'taxi' && v.model.id !== 'boxtruck' && v.occupants.size === 1;
    });
    const car = cars[Math.floor(Math.random() * cars.length)];
    if (car === undefined) return;
    const parked = (c: Entity) => {
      const v = ecs.get(c, 'vehicle');
      const drv = v?.driver;
      if (!v || drv === null || drv === undefined || !ecs.get(drv, 'npc')) return;
      const pd = this.adoptNpc(drv, 'walker');
      pd.act = 'seated';
      this.alight(pd, c, 0, () => {
        tr.park(c);
        const t = ecs.get(c, 'transform');
        const door = t ? tr.parking.doorNear([t.x, t.y]) : null;
        if (!door) return this.headSomewhere(pd);
        pd.goal = 'going inside';
        this.goTo(pd, door, () => {
          pd.act = 'enter';
          pd.t = 0;
        });
      });
    };
    if (Math.random() < 0.75 && tr.parking.offer(car, (p, cb) => tr.requestStop(car, p, cb, 10), () => tr.handOff(car), () => tr.resume(car), parked)) return;
    if (Math.random() > 0.5) return;
    const k = tr.kerbAhead(car, rnd(22, 34));
    if (!k) return;
    tr.requestStop(car, k, (st) => {
      const v = ecs.get(car, 'vehicle');
      if (st !== 'stopped' || !v || v.driver === null) return;
      const drv = v.driver;
      const npc = ecs.get(drv, 'npc');
      if (!npc) return tr.resume(car);
      const pd = this.adoptNpc(drv, 'walker');
      pd.act = 'seated';
      this.alight(pd, car, 0, () => {
        tr.park(car);
        this.headSomewhere(pd);
      });
    });
  }

  /** Takes over an NPC made elsewhere (traffic drivers who got out). */
  private adoptNpc(e: Entity, job: Job): Ped {
    const t = this.game.ecs.req(e, 'transform');
    const pd: Ped = {
      e, job, act: 'idle', t: 0, brave: Math.random(), nosy: Math.random(), dutiful: Math.random(),
      pace: rnd(1.15, 1.5), lat: rnd(-0.45, 0.45), path: [], cross: [], pi: 0, waitT: 0, until: 0,
      hp: 3, threat: [t.x, t.y], reactAt: -99, callT: 0, callTotal: 0, callAfter: false, handsT: 0,
      robbed: false, threatened: false, street: true, lastP: [t.x, t.y], progT: 0, stuck: 0, sideT: 0,
      sideDir: 1, fadeIn: 1, panic: false, fightT: 0, punchCool: 0, dur: 0, heading: 0, goal: '', carry: false,
    };
    this.peds.set(e, pd);
    return pd;
  }

  // --- buses --------------------------------------------------------------------------------------

  private busArrived(stopId: string, bus: Entity): void {
    const site = this.sites.get(`bs:${stopId}`);
    const { ecs } = this.game;
    const v = ecs.get(bus, 'vehicle');
    const t = ecs.get(bus, 'transform');
    if (!v || !t) return;
    const door = toWorld(t.x, t.y, t.angle, [v.model.length / 2 - 1.6, v.model.width / 2 + 0.55]);
    if (site)
      for (const e of [...site.peds]) {
        const pd = this.peds.get(e);
        if (!pd || pd.act !== 'idle') continue;
        site.peds.delete(e);
        pd.site = undefined;
        pd.anchor = undefined;
        pd.goal = 'boarding the bus';
        this.goTo(pd, door, () => {
          pd.act = 'enter';
          pd.t = 0;
        }, true);
      }
    // a few get off
    const pl = this.player();
    if (!pl || dist(pl.p, door) > 90) return;
    const n = Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const pd = this.make(door[0] + rnd(-0.3, 0.3), door[1] + rnd(-0.3, 0.3), 'walker');
      pd.fadeIn = 0;
      this.game.ecs.req(pd.e, 'view').alpha = 0;
      pd.goal = 'off the bus';
      this.hold(pd, 0.4 + i * 0.6, () => this.headSomewhere(pd));
    }
  }

  // --- scenes: people where the places are (Session 8) ----------------------------------------------

  private sceneGrid?: Map<string, Scene[]>;

  private scenes(): Map<string, Scene[]> {
    if (this.sceneGrid) return this.sceneGrid;
    const grid = new Map<string, Scene[]>();
    const add = (s: Scene) => {
      const k = `${Math.floor(s.p[0] / 100)},${Math.floor(s.p[1] / 100)}`;
      let a = grid.get(k);
      if (!a) grid.set(k, (a = []));
      a.push(s);
    };
    const data = this.game.map?.geo.data;
    if (data) {
      for (const p of data.props) {
        const at: Vec = [p.x, p.y], rot = p.rot ?? 0;
        if (p.type === 'extra' && p.sp === 'towel') add({ id: p.id, kind: 'beach', p: at, face: rot });
        else if (p.type === 'extra' && (p.sp === 'beach_chairs' || p.sp === 'beach_cabana' || p.sp === 'lounger_pair')) add({ id: p.id, kind: 'lounge', p: at, face: rot });
        else if (p.type === 'extra' && p.sp === 'dining_terrace') add({ id: p.id, kind: 'terrace', p: at, face: rot });
        else if (p.type === 'extra' && (p.sp === 'pier_end' || p.sp === 'stilt_cabin')) add({ id: p.id, kind: 'pier', p: at, face: rot });
      }
      // anglers along the rails of piers and long docks, one spot every 14 m, alternating sides
      for (const e of data.edges ?? []) {
        if (e.kind !== 'dock') continue;
        for (let i = 0; i + 1 < e.pts.length; i++) {
          const a = e.pts[i], b = e.pts[i + 1];
          const L = dist(a, b);
          if (L < 40) continue;
          const u: Vec = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
          for (let s = 20, k = 0; s < L - 6; s += 14, k++) {
            const side = k % 2 ? 1 : -1, off = (e.w ?? 3) / 2 - 0.45;
            const q: Vec = [a[0] + u[0] * s - u[1] * side * off, a[1] + u[1] * s + u[0] * side * off];
            add({ id: `dk${i}_${Math.round(a[0])}_${Math.round(a[1])}_${k}`, kind: 'rail', p: q, face: Math.atan2(u[0] * side, -u[1] * side) });
          }
        }
      }
      // one work spot in about one field in four
      for (const l of data.lots) {
        if (l.kind !== 'field' || !['crops', 'sugarcane', 'citrus', 'tomato'].includes(l.surface) || hashStr(l.id) % 4) continue;
        const c: Vec = [l.poly.reduce((s, q) => s + q[0], 0) / l.poly.length, l.poly.reduce((s, q) => s + q[1], 0) / l.poly.length];
        if (pointInPoly(c, l.poly)) add({ id: l.id, kind: 'field', p: c, face: l.rot ?? 0 });
      }
    }
    return (this.sceneGrid = grid);
  }

  /** Fill the scenes near the player with people who fit them, by the hour. */
  private updateScenes(pp: Vec, h: number): void {
    const grid = this.scenes();
    const cx = Math.floor(pp[0] / 100), cy = Math.floor(pp[1] / 100);
    const bucket = Math.floor(h / 3);
    for (let x = cx - 1; x <= cx + 1; x++)
      for (let y = cy - 1; y <= cy + 1; y++)
        for (const s of grid.get(`${x},${y}`) ?? []) {
          if (dist(s.p, pp) > SITE_R) continue;
          const id = `sc:${s.id}:${bucket}`;
          if (this.sites.has(id)) continue;
          const roll = hashStr(id) % 100;
          const open =
            s.kind === 'beach' ? h >= 8.5 && h < 18.5 && roll < 55
            : s.kind === 'lounge' ? h >= 9 && h < 18.5 && roll < 25
            : s.kind === 'terrace' ? ((h >= 11.5 && h < 14.5) || (h >= 18 && h < 23)) && roll < 70
            : s.kind === 'pier' ? h >= 5.5 && h < 20 && roll < 60
            : s.kind === 'rail' ? h >= 5.5 && h < 20 && roll < 22
            : s.kind === 'field' ? h >= 7 && h < 17.5 && roll < 50
            : false;
          if (!open || this.seen(s.p, 4)) continue;
          this.startScene(id, s);
        }
    // the clubs: a queue at the door from late evening into the small hours
    if (h >= 21.5 || h < 3)
      for (const d of this.doorsNear(pp, SITE_R, (x) => x.kind === 'front' && x.b.type === 'nightclub')) {
        const id = `cl:${d.b.id}:${bucket}`;
        if (this.sites.has(id) || hashStr(id) % 100 >= 75 || this.seen(d.out, 4)) continue;
        this.startScene(id, { id: d.b.id, kind: 'club', p: d.out, face: Math.atan2(-d.n[1], -d.n[0]) });
      }
  }

  private startScene(id: string, s: Scene): void {
    const site: Site = { id, kind: 'scene', p: s.p, peds: new Set() };
    this.sites.set(id, site);
    const fwd: Vec = [Math.cos(s.face), Math.sin(s.face)], side: Vec = [-fwd[1], fwd[0]];
    const P = (a: number, b: number): Vec => [s.p[0] + fwd[0] * a + side[0] * b, s.p[1] + fwd[1] * a + side[1] * b];
    const BEACH = ['beach_m', 'beach_f', 'beach_f', 'tourist'];
    const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
    const put = (p: Vec, look: string, anchor: Anchor, goal: string, stay: [number, number]) => {
      const pd = this.make(p[0], p[1], 'rider', look, false);
      pd.site = id;
      pd.goal = goal;
      pd.act = anchor.act;
      pd.anchor = anchor;
      pd.until = this.time + rnd(stay[0], stay[1]);
      site.peds.add(pd.e);
      pd.next = () => {
        site.peds.delete(pd.e);
        pd.site = undefined;
        pd.anchor = undefined;
        this.rise(pd);
        this.headSomewhere(pd);
      };
    };
    switch (s.kind) {
      case 'beach':
        // (the towel's umbrella stands about 1.6 m to its +side: lie out in the sun on the other side)
        put(P(0, -1.3), pick(BEACH), { p: P(0, -1.3), face: s.face, lie: true, pose: 'sleep', act: 'idle' }, 'sunbathing', [200, 500]);
        if (Math.random() < 0.45) put(P(0.6, -2.7), pick(BEACH), { p: P(0.6, -2.7), face: s.face + Math.PI / 2, sit: true, pose: Math.random() < 0.3 ? 'phone' : 'sit', act: 'idle' }, 'at the beach', [120, 400]);
        break;
      case 'lounge':
        put(P(0, -0.6), pick(BEACH), { p: P(0, -0.6), face: s.face, lie: true, pose: 'sleep', act: 'idle' }, 'sunbathing', [200, 500]);
        if (Math.random() < 0.5) put(P(0, 0.6), pick(BEACH), { p: P(0, 0.6), face: s.face, sit: true, pose: Math.random() < 0.4 ? 'phone' : 'sit', act: 'idle' }, 'reading', [150, 450]);
        break;
      case 'terrace': {
        const n = 2 + Math.floor(Math.random() * 3);
        const seats: [number, number][] = [[-1.2, -1.2], [1.2, -1.2], [-1.2, 1.2], [1.2, 1.2]];
        for (let i = 0; i < n; i++) {
          const [a, b] = seats[i];
          const q = P(a, b);
          put(q, pick(CASUAL_LOOKS), { p: q, face: Math.atan2(s.p[1] - q[1], s.p[0] - q[0]), sit: true, pose: 'sit', act: 'idle' }, 'eating out', [180, 420]);
        }
        break;
      }
      case 'rail':
        put(s.p, 'angler', { p: s.p, face: s.face, pose: 'work', act: 'work' }, 'fishing', [240, 600]);
        break;
      case 'pier': {
        const q = P(1.5, (Math.random() - 0.5) * 2);
        put(q, 'angler', { p: q, face: s.face, pose: 'work', act: 'work' }, 'fishing', [240, 600]);
        break;
      }
      case 'field': {
        for (let i = 0; i < 1 + Math.floor(Math.random() * 2); i++) {
          const q = P((Math.random() - 0.5) * 20, (Math.random() - 0.5) * 20);
          put(q, 'farmhand', { p: q, face: s.face + (Math.random() < 0.5 ? 0 : Math.PI), pose: Math.random() < 0.5 ? 'dig' : 'work', crouch: true, act: 'work' }, 'working the field', [200, 500]);
        }
        break;
      }
      case 'club': {
        // a line along the wall beside the door
        const n = 3 + Math.floor(Math.random() * 4);
        for (let i = 0; i < n; i++) {
          const q = P(-1.2 - (Math.random() - 0.5) * 0.3, 2 + i * 0.85);
          put(q, pick(['party', 'party', 'suit', 'hoodie', 'tourist']), { p: q, face: s.face - Math.PI / 2 + (Math.random() - 0.5) * 0.8, pose: Math.random() < 0.35 ? 'phone' : undefined, act: 'idle' }, 'waiting to get in', [120, 360]);
        }
        break;
      }
    }
  }

  // --- job sites near the player --------------------------------------------------------------------

  private updateSites(pp: Vec): void {
    const h = this.clock.hour;
    const bucket = Math.floor(h / 2);
    // drop far sites
    for (const [id, s] of this.sites) {
      if (dist(s.p, pp) < SITE_DROP_R) continue;
      for (const e of s.peds) {
        const pd = this.peds.get(e);
        if (pd && pd.act !== 'seated' && pd.act !== 'board') this.remove(pd);
      }
      s.props?.destroy({ children: true });
      this.sites.delete(id);
    }
    // deliveries and gardeners at doors
    for (const d of this.doorsNear(pp, SITE_R, (x) => x.kind === 'front')) {
      const b = d.b;
      if (DELIVERY_TYPES.has(b.type) && h >= 7 && h < 18.5) {
        const id = `dl:${b.id}:${bucket}`;
        if (!this.sites.has(id) && hashStr(id) % 100 < 22) this.startDelivery(id, d);
      }
      if (b.type === 'house' && h >= 8 && h < 17) {
        const id = `gd:${b.id}:${bucket}`;
        if (!this.sites.has(id) && hashStr(id) % 100 < 28) this.startGarden(id, d);
      }
    }
    // road works on the sidewalk
    if (h >= 7 && h < 17.5)
      for (const nid of this.graph.around(pp, SITE_R)) {
        const nd = this.graph.nodes[nid];
        if (!nd.road || nd.edges.length !== 2 || nd.edges.some((e) => e.cross)) continue;
        if (hashStr(`rw${nid}`) % 1000 >= 9) continue;
        const id = `rw:${nid}`;
        if (!this.sites.has(id) && dist(nd.p, pp) < SITE_R) this.startRoadwork(id, nid);
      }
    this.updateScenes(pp, h);
    // people waiting at bus stops
    for (const st of this.graph.stops.values()) {
      if (dist(st.spot, pp) > SITE_R) continue;
      const id = `bs:${st.id}`;
      let s = this.sites.get(id);
      if (!s) this.sites.set(id, (s = { id, kind: 'busstop', p: st.spot, peds: new Set() }));
      const want = h < 5.5 ? 0 : h < 7 || h > 22 ? 1 : 1 + (hashStr(id + bucket) % 3);
      if (s.peds.size < want && !this.seen(st.spot, 4)) this.addRider(s, st);
    }
  }

  private addRider(s: Site, st: StopSpot): void {
    const k = s.peds.size;
    const off = (k - 1) * 0.95 + rnd(-0.2, 0.2);
    const p: Vec = [st.spot[0] + st.t[0] * off, st.spot[1] + st.t[1] * off];
    const pd = this.make(p[0], p[1], 'rider');
    pd.site = s.id;
    pd.goal = 'waiting for the bus';
    s.peds.add(pd.e);
    pd.act = 'idle';
    pd.anchor = { p, face: st.face + rnd(-0.4, 0.4), pose: Math.random() < 0.35 ? 'phone' : undefined, act: 'idle' };
    // give up after a long wait
    pd.until = this.time + rnd(120, 240);
    pd.next = () => {
      s.peds.delete(pd.e);
      pd.site = undefined;
      pd.anchor = undefined;
      this.headSomewhere(pd);
    };
  }

  private startDelivery(id: string, d: Door): void {
    const site: Site = { id, kind: 'delivery', p: d.out, peds: new Set() };
    this.sites.set(id, site);
    const vm = this.game.vehicles!;
    const g = this.game.traffic!.graph;
    let best: { p: Vec; ang: number } | null = null;
    let bd = 14;
    for (const l of g.lanesNear(d.out, 18)) {
      if (l.index !== l.count - 1) continue;
      const pr = l.line.project(d.out);
      const s = Math.max(10, Math.min(l.line.length - (l.stopBeforeEnd ?? 0) - 14, pr.s));
      if (s < 10) continue;
      const { p, t } = l.line.at(s);
      const dd = dist(p, d.out);
      if (dd > bd) continue;
      bd = dd;
      best = { p: [p[0] - t[1] * 0.4, p[1] + t[0] * 0.4], ang: Math.atan2(t[1], t[0]) };
    }
    const model = vm.models.has('van') ? 'van' : vm.models.has('boxtruck') ? 'boxtruck' : null;
    if (!best || !model || vm.vehicleNear(best.p[0], best.p[1], 7).length || this.seen(best.p, 6)) {
      site.done = true;
      return;
    }
    const van = spawnVehicle(this.game, vm.model(model), best.p[0], best.p[1], best.ang, { engineOn: false });
    const v = this.game.ecs.req(van, 'vehicle');
    v.indicator = 'hazard';
    site.van = van;
    const rear = toWorld(best.p[0], best.p[1], best.ang, [-v.model.length / 2 - 0.8, 0.3]);
    const pd = this.make(rear[0], rear[1], 'delivery', 'delivery', false);
    pd.site = id;
    pd.car = van;
    pd.pace = rnd(1.3, 1.6);
    site.peds.add(pd.e);
    let boxes = 2 + Math.floor(Math.random() * 3);
    const c = this.game.ecs.req(pd.e, 'character');
    const fetch = () => {
      const t = this.game.ecs.get(van, 'transform');
      if (!t) return this.calm(pd);
      const r = toWorld(t.x, t.y, t.angle, [-v.model.length / 2 - 0.8, 0.3]);
      pd.goal = 'unloading the van';
      this.goTo(pd, r, () =>
        this.hold(pd, 1.2, () => {
          pd.carry = true;
          pd.goal = 'carrying a box in';
          this.goTo(pd, d.out, () =>
            this.hold(pd, 1.4, () => {
              boxes--;
              pd.carry = false;
              c.pose = undefined;
              if (boxes > 0) return fetch();
              // done: drive off
              pd.goal = 'driving off';
              this.board(pd, van, 0, true, () => {
                setTimeout(() => {
                  if (!this.game.ecs.alive.has(pd.e) || !this.game.ecs.has(van, 'vehicle')) return;
                  v.indicator = 'off';
                  if (this.game.traffic!.adopt(van, pd.e)) {
                    this.peds.delete(pd.e);
                    site.peds.delete(pd.e);
                  }
                  site.done = true;
                }, 1000);
              });
            }),
          );
        }, 'carry'),
      );
    };
    fetch();
  }

  private startGarden(id: string, d: Door): void {
    const site: Site = { id, kind: 'garden', p: d.out, peds: new Set() };
    this.sites.set(id, site);
    const along = right(d.n);
    const spots: Vec[] = [];
    for (const k of [-3.2, -1.2, 2.2, 3.6]) {
      const p: Vec = [d.at[0] + d.n[0] * rnd(1.6, 2.6) + along[0] * k, d.at[1] + d.n[1] * rnd(1.6, 2.6) + along[1] * k];
      if (pointInPoly(p, d.b.poly) || !this.rayClear(d.out, p)) continue;
      const nn = this.graph.nearest(p, 3);
      if (nn >= 0 && this.graph.nodes[nn].road) continue; // not on the sidewalk
      spots.push(p);
    }
    if (spots.length < 2 || this.seen(spots[0], 3)) {
      site.done = true;
      return;
    }
    const pd = this.make(spots[0][0], spots[0][1], 'gardener', 'gardener', false);
    pd.site = id;
    pd.pace = 1;
    site.peds.add(pd.e);
    let i = 0;
    const next = () => {
      const p = spots[i++ % spots.length];
      pd.goal = 'gardening';
      this.goTo(pd, p, () => {
        pd.act = 'work';
        pd.anchor = { p, face: Math.atan2(-d.n[1], -d.n[0]) + rnd(-1, 1), pose: 'work', crouch: true, act: 'work' };
        pd.until = this.time + rnd(6, 11);
        pd.next = () => {
          pd.anchor = undefined;
          next();
        };
      }, true);
    };
    next();
  }

  private startRoadwork(id: string, nid: number): void {
    const nd = this.graph.nodes[nid];
    const site: Site = { id, kind: 'roadwork', p: nd.p, peds: new Set() };
    this.sites.set(id, site);
    if (this.seen(nd.p, 3)) {
      site.done = true;
      this.sites.set(id, site);
      return;
    }
    const a = this.graph.nodes[nd.edges[0].to].p, b = this.graph.nodes[nd.edges[1].to].p;
    const t = norm(sub(b, a));
    const r = right(t);
    // cones and a barrier around a dug-up patch
    const g = new Graphics();
    g.scale.set(0.01);
    const P = (x: number, y: number): [number, number] => [(nd.p[0] + t[0] * x + r[0] * y) * 100, (nd.p[1] + t[1] * x + r[1] * y) * 100];
    const patch = [P(-1.1, -0.7), P(1.1, -0.7), P(1.1, 0.7), P(-1.1, 0.7)].flat();
    g.poly(patch).fill(0x5a4a3c);
    g.poly([P(-0.8, -0.4), P(0.6, -0.5), P(0.8, 0.3), P(-0.5, 0.45)].flat()).fill(0x3e342c);
    for (const [x, y] of [[-1.5, -0.9], [1.5, -0.9], [1.5, 0.9], [-1.5, 0.9], [0, -1.05]] as const) {
      const [cx, cy] = P(x, y);
      g.circle(cx, cy, 17).fill(0xff7a1a);
      g.circle(cx, cy, 10).fill(0xffffff);
      g.circle(cx, cy, 5).fill(0xff7a1a);
    }
    const [bx0, by0] = P(-1.4, 1.05), [bx1, by1] = P(1.4, 1.05);
    g.moveTo(bx0, by0).lineTo(bx1, by1).stroke({ color: 0xf2f2f2, width: 12 });
    g.moveTo(bx0, by0).lineTo(bx1, by1).stroke({ color: 0xd8262a, width: 12, alpha: 0.9 });
    const box = new Container();
    box.addChild(g);
    box.zIndex = Z_CHARACTER - 1;
    this.game.objectLayer.addChild(box);
    site.props = box;
    const digger = this.make(nd.p[0], nd.p[1], 'worker', 'worker', false);
    digger.site = id;
    digger.act = 'work';
    digger.anchor = { p: nd.p, face: Math.atan2(t[1], t[0]), pose: 'dig', act: 'work' };
    site.peds.add(digger.e);
    const wp: Vec = [nd.p[0] + t[0] * 2.4 + r[0] * 0.6, nd.p[1] + t[1] * 2.4 + r[1] * 0.6];
    const boss = this.make(wp[0], wp[1], 'worker', 'worker', false);
    boss.site = id;
    boss.act = 'idle';
    boss.anchor = { p: wp, face: Math.atan2(-t[1], -t[0]), pose: Math.random() < 0.5 ? 'phone' : undefined, act: 'idle' };
    site.peds.add(boss.e);
  }

  // --- per frame --------------------------------------------------------------------------------------

  update(dt: number): void {
    const { ecs } = this.game;
    this.clock.update(dt);
    const pl = this.player();
    if (!pl) return;
    this.life.update(dt);
    this.mugging(pl);
    this.focus.update(dt, pl);

    // carjacking and break-ins seen by others
    const bd = this.game.vehicles!.boarding;
    if (bd.phase !== this.lastPhase) {
      if (bd.phase === 'jack' && bd.vehicle !== null) this.crime('carjack', this.pos(bd.vehicle), 2);
      if (bd.phase === 'approach' && bd.vehicle !== null) {
        for (const pd of this.peds.values())
          if (pd.car === bd.vehicle && pd.job === 'owner' && (pd.act === 'walk' || pd.act === 'board') && dist(this.pos(pd.e), pl.p) < 40) {
            pd.board = undefined;
            this.ownerOutraged(pd, bd.vehicle);
          }
      }
      this.lastPhase = bd.phase;
    }

    // someone stepping through a doorway is under the roof while inside the walls
    for (const pd of this.peds.values()) {
      if (!pd.doorway || pd.inside) continue;
      const view = ecs.get(pd.e, 'view');
      const P = this.pos(pd.e);
      const under = pointInPoly(P, pd.doorway.poly);
      if (view) view.zIndex = under ? 9 : Z_CHARACTER;
      if (!under && pd.act !== 'enter' && this.awayFrom(P, pd.doorway.poly, 1.5)) pd.doorway = undefined;
    }

    // occupants are seen only from inside their building
    for (const pd of this.peds.values()) {
      if (!pd.inside) continue;
      const view = ecs.get(pd.e, 'view');
      if (!view) continue;
      view.visible = this.occupantVisible(pd) && pd.act !== 'seated';
      view.zIndex = 37;
    }

    // witness call icons
    for (const pd of this.peds.values()) {
      if (!pd.icon) continue;
      const P = this.pos(pd.e);
      const g = pd.icon;
      const k = Math.min(1, pd.callT / Math.max(0.1, pd.callTotal));
      g.clear();
      g.scale.set(0.01);
      g.position.set(P[0], P[1] - 0.85);
      g.circle(0, 0, 30).fill({ color: 0x111418, alpha: 0.85 });
      g.arc(0, 0, 25, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2).stroke({ color: 0xffc42e, width: 7 });
      g.roundRect(-7, -12, 14, 24, 3).fill(0xf2f2f2);
      g.rect(-5, -9, 10, 15).fill(0x3d7fff);
      g.visible = !pd.inside || this.occupantVisible(pd);
    }

    // spawning / despawning street people
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      this.spawnT = 0.35;
      const density = Math.max(0.35, this.game.traffic?.density ?? 1);
      const target = Math.round(BASE_PEDS * this.hourFactor() * density);
      let street = 0;
      for (const pd of [...this.peds.values()]) {
        if (!pd.street) continue;
        const P = this.pos(pd.e);
        if (dist(P, pl.p) > DESPAWN_R && !this.seen(P, 4) && pd.act !== 'seated' && pd.act !== 'board') {
          this.remove(pd);
          continue;
        }
        if (pd.act !== 'seated') street++;
      }
      if (street < target) this.spawnStreet(pl.p);
      // traffic drivers who got out and calmed down join the pedestrians
      for (const e of ecs.query('npc', 'transform')) {
        if (this.peds.has(e)) continue;
        const n = ecs.req(e, 'npc');
        if (n.mode === 'wander' && n.t <= 0.5) {
          const pd = this.adoptNpc(e, 'walker');
          n.mode = 'ped';
          this.headSomewhere(pd);
        }
      }
    }
    this.siteT -= dt;
    if (this.siteT <= 0) {
      this.siteT = 1;
      this.updateSites(pl.p);
    }
    this.dropT -= dt;
    if (this.dropT <= 0) {
      this.dropT = rnd(5, 9);
      this.dropOffs(pl.p);
    }
    const label = this.clock.label();
    if (label !== this.lastClock) {
      this.lastClock = label;
      uiStore.set({ clock: label });
    }
  }

  /** Is P at least `m` metres outside the polygon's edges? */
  private awayFrom(P: Vec, poly: Vec[], m: number): boolean {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j], b = poly[i];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((P[0] - a[0]) * dx + (P[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(a[0] + t * dx - P[0], a[1] + t * dy - P[1]) < m) return false;
    }
    return true;
  }

  occupantVisible(pd: Ped): boolean {
    const cur = this.game.interiors?.current;
    if (!pd.inside) return true;
    if (!cur || cur.b.id !== pd.inside || cur.onRoof) {
      // someone who ran out of the building is just a person on the street
      const P = this.pos(pd.e);
      const b = this.game.interiors?.building(pd.inside);
      return !!b && !pointInPoly(P, b.poly);
    }
    return true;
  }

  /** Debug: what everyone is doing. */
  describe(): { act: string; job: string; goal: string; x: number; y: number }[] {
    return [...this.peds.values()].map((pd) => {
      const P = this.pos(pd.e);
      return { act: pd.act, job: pd.job, goal: pd.goal, x: Math.round(P[0]), y: Math.round(P[1]) };
    });
  }
}
