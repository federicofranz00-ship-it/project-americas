import { Graphics } from 'pixi.js';
import type { Body } from 'planck';
import type { Game } from './Game';
import { buildMap, type MapGeometry } from '../map/build';
import { MapArt } from '../map/art';
import { MapRenderer } from '../map/render';
import { rectPoly, segDist } from '../map/geom';
import { CAT, type Physics } from '../engine/physics';
import type { MapData, Prop } from '../map/types';
import { BREAKABLE, knocked } from '../map/knocked';
import { broken, type Panel } from '../map/panels';

/** The loaded map: data + generated geometry + art + renderer. */
export class MapWorld {
  readonly laneDebug = new Graphics();
  /** Solid footprint body per building (while its cell is loaded). */
  readonly footprints = new Map<string, Body>();
  /** Buildings whose footprint is off (their interior is built). */
  private openBuildings = new Set<string>();
  /** Static colliders by streaming cell: what to build, and what is built. */
  private cells = new Map<number, (() => Body | null)[]>();
  private loaded = new Map<number, Body[]>();
  private centre = '';
  showLanes = false;
  /** Breakable fence and hedge colliders: group id -> its panels, how to build it, its cell. */
  private groups = new Map<string, { panels: Panel[]; make: () => Body | null; cell: number }>();
  private physics: Physics | null = null;
  /** Street furniture a car can knock over, by prop id. */
  readonly breakable = new Map<string, Prop>();

  private constructor(
    readonly geo: MapGeometry,
    readonly art: MapArt,
    readonly renderer: MapRenderer,
  ) {}

  static async load(game: Game, name = new URLSearchParams(location.search).get('map') ?? 'city'): Promise<MapWorld> {
    const base = import.meta.env.BASE_URL;
    const [data, art] = await Promise.all([
      fetch(`${base}maps/${name}.json`).then((r) => r.json() as Promise<MapData>),
      MapArt.load(base),
    ]);
    const geo = buildMap(data);
    const renderer = new MapRenderer(game.app.renderer, geo, art, game.objectLayer);
    game.groundLayer.addChild(renderer.ground);
    const world = new MapWorld(geo, art, renderer);
    world.addColliders(game);
    world.stream(game, [data.spawn.x, data.spawn.y]);
    world.laneDebug.visible = false;
    game.debugLayer.addChild(world.laneDebug);
    return world;
  }

  /** Switches a building's footprint off while its interior stands in for it. */
  setFootprint(id: string, solid: boolean): void {
    if (solid) this.openBuildings.delete(id);
    else this.openBuildings.add(id);
    this.footprints.get(id)?.setActive(solid);
  }

  /**
   * Static colliders are streamed: the city has well over 100k of them, and a physics world that
   * size is slow to step. Each goes in the cell of its centre and is built while that cell is
   * within STREAM_R of the player (traffic lives within ~160 m of the player, so it never meets
   * an unbuilt wall).
   */
  private addColliders(game: Game): void {
    const { data } = this.geo;
    const P = game.physics;
    const put = (x: number, y: number, make: () => Body | null) => {
      const k = cellKey(Math.floor(x / STREAM_CELL), Math.floor(y / STREAM_CELL));
      const l = this.cells.get(k);
      if (l) l.push(make);
      else this.cells.set(k, [make]);
    };
    const putLine = (pts: [number, number][], make: (piece: [number, number][]) => Body | null) => {
      for (const piece of splitLine(pts, STREAM_CELL / 2)) {
        const m = piece[Math.floor(piece.length / 2)];
        put(m[0], m[1], () => make(piece));
      }
    };
    for (const b of data.buildings) {
      const [cx, cy] = mid(b.poly);
      put(cx, cy, () => {
        const body = P.staticPolygon(b.poly, { kind: 'building', id: b.id });
        if (this.openBuildings.has(b.id)) body.setActive(false);
        this.footprints.set(b.id, body);
        return body;
      });
    }
    // water: solid shore lines (bridges get railings instead), walls and fences
    for (const e of this.geo.shore.edges) putLine(e, (p) => P.staticChain(p, false, CAT.STATIC, 0xffff, { kind: 'water' }));
    for (const r of this.geo.shore.rails) putLine(r, (p) => P.staticChain(p, false, CAT.STATIC, 0xffff, { kind: 'rail' }));
    for (const l of data.lots) for (const s of l.solid ?? []) put(mid(s)[0], mid(s)[1], () => P.staticPolygon(s, { kind: 'solid' }));
    // fences, chain-link and hedges: a collider per group of a few panels (one chain per unbroken run),
    // rebuilt without a panel when a car flattens it (a body per panel would be ~10x the colliders)
    this.physics = P;
    let group: Panel[] = [];
    const flush = () => {
      if (!group.length) return;
      const gid = `g${this.groups.size}`, panels = group;
      const [mx, my] = panels[Math.floor(panels.length / 2)].pts[0];
      const cell = cellKey(Math.floor(mx / STREAM_CELL), Math.floor(my / STREAM_CELL));
      const make = () => {
        const runs: [number, number][][] = [];
        let cur: [number, number][] | null = null;
        for (const p of panels) {
          if (broken.has(p.id)) cur = null;
          else if (!cur) runs.push((cur = [...p.pts]));
          else cur.push(...p.pts.slice(1));
        }
        return P.staticChains(runs, CAT.STATIC, 0xffff, { kind: 'panel', id: gid });
      };
      this.groups.set(gid, { panels, make, cell });
      put(mx, my, make);
      group = [];
    };
    for (const p of this.geo.panels.values()) {
      if (group.length && (group[0].wall !== p.wall || group.length >= 8)) flush();
      group.push(p);
    }
    flush();
    for (const w of data.walls ?? []) if (!this.geo.panels.has(`${w.id}:0`)) putLine(w.pts, (p) => P.staticChain(p, false, CAT.STATIC, 0xffff, { kind: 'wall', id: w.id }));
    // elevated roads: deck railings (upper level only), ramp embankments and pillars (ground)
    const { elev } = this.geo;
    for (const r of elev.rails) putLine(r, (p) => P.staticChain(p, false, CAT.RAIL, CAT.UP, { kind: 'rail' }));
    for (const e of elev.embank) put(mid(e)[0], mid(e)[1], () => P.staticPolygon(e, { kind: 'ramp' }));
    for (const p of elev.pillars) put(p[0], p[1], () => P.staticCircle(p[0], p[1], 0.9, { kind: 'pillar' }));
    for (const p of [...data.props, ...this.geo.decor]) {
      if (BREAKABLE.has(p.type)) this.breakable.set(p.id, p);
      if (hasCollider(p)) put(p.x, p.y, () => (knocked.has(p.id) ? null : addPropCollider(game, p)));
    }
    const { x0, y0, x1, y1 } = data.bounds;
    const t = 4;
    P.staticBox((x0 + x1) / 2, y0 - t / 2, x1 - x0 + 2 * t, t);
    P.staticBox((x0 + x1) / 2, y1 + t / 2, x1 - x0 + 2 * t, t);
    P.staticBox(x0 - t / 2, (y0 + y1) / 2, t, y1 - y0);
    P.staticBox(x1 + t / 2, (y0 + y1) / 2, t, y1 - y0);
  }

  /** The unbroken panel of a fence group nearest a point (where a car hit it). */
  panelAt(gid: string, x: number, y: number): Panel | undefined {
    let best: Panel | undefined, bd = Infinity;
    for (const p of this.groups.get(gid)?.panels ?? []) {
      if (broken.has(p.id)) continue;
      for (let i = 0; i + 1 < p.pts.length; i++) {
        const d = segDist([x, y], p.pts[i], p.pts[i + 1]);
        if (d < bd) (bd = d), (best = p);
      }
    }
    return best;
  }

  /** A car flattened a stretch of fence or hedge: its group's collider is rebuilt without it, it is drawn knocked down. */
  breakPanel(gid: string, p: Panel, fall: number, body: Body): void {
    if (broken.has(p.id)) return;
    broken.set(p.id, fall);
    const g = this.groups.get(gid);
    const list = g && this.loaded.get(g.cell);
    const i = list ? list.indexOf(body) : -1;
    if (g && list && i >= 0 && this.physics) {
      this.physics.remove(body);
      const nb = g.make();
      if (nb) list[i] = nb;
      else list.splice(i, 1);
    } else body.setActive(false);
    this.renderer.breakPanel(p, fall);
  }

  /** A car knocked a pole (hydrant, bin...) over: its collider goes, it is drawn lying down. */
  knock(p: Prop, fall: number, body: Body): void {
    if (knocked.has(p.id)) return;
    knocked.set(p.id, fall);
    body.setActive(false);
    this.renderer.redrawProp(p);
  }

  /** Builds the cells around `at` and drops the ones left far behind. */
  stream(game: Game, at: [number, number]): void {
    const cx = Math.floor(at[0] / STREAM_CELL), cy = Math.floor(at[1] / STREAM_CELL);
    const key = `${cx},${cy}`;
    if (key === this.centre) return;
    this.centre = key;
    const R = STREAM_R;
    for (let i = -R; i <= R; i++)
      for (let j = -R; j <= R; j++) {
        const k = cellKey(cx + i, cy + j);
        if (this.loaded.has(k)) continue;
        const bodies: Body[] = [];
        for (const make of this.cells.get(k) ?? []) {
          const b = make();
          if (b) bodies.push(b);
        }
        this.loaded.set(k, bodies);
      }
    for (const [k, bodies] of this.loaded) {
      const x = Math.floor(k / 65536) - 32768, y = (k % 65536) - 32768;
      if (Math.abs(x - cx) <= R + 1 && Math.abs(y - cy) <= R + 1) continue;
      for (const b of bodies) {
        const u = b.getUserData() as { kind?: string; id?: string } | null;
        if (u?.kind === 'building' && u.id && this.footprints.get(u.id) === b) this.footprints.delete(u.id);
        game.physics.remove(b);
      }
      this.loaded.delete(k);
    }
  }

  update(game: Game): void {
    const pl = game.ecs.query('player', 'transform')[0];
    if (pl !== undefined) {
      const t = game.ecs.req(pl, 'transform');
      this.stream(game, [t.x, t.y]);
    }
    // see through the deck when the player is on the ground under it
    if (pl !== undefined && this.geo.levels.any) {
      const t = game.ecs.req(pl, 'transform');
      const under = game.levels.of(pl) === 0 && this.geo.levels.covered([t.x, t.y], 2.5);
      const deck = this.renderer.deck;
      deck.alpha += ((under ? 0.4 : 1) - deck.alpha) * 0.15;
    }
    const view = game.camera.viewRect();
    this.renderer.update(view, game.camera.scale * game.app.renderer.resolution);
    if (this.showLanes) this.drawLanes(view, game.camera.scale);
  }

  toggleLanes(): void {
    this.showLanes = !this.showLanes;
    this.laneDebug.visible = this.showLanes;
    this.laneDebug.clear();
  }

  /** F4: lanes (cyan), turn connectors (left pink, right green, straight yellow), stop lines. */
  private drawLanes(v: { x0: number; y0: number; x1: number; y1: number }, ppm: number): void {
    const g = this.laneDebug;
    g.clear();
    const w = 1.6 / ppm;
    const near = (pts: [number, number][]) => pts.some(([x, y]) => x > v.x0 - 5 && x < v.x1 + 5 && y > v.y0 - 5 && y < v.y1 + 5);
    for (const l of this.geo.lanes.lanes.values()) {
      if (!near(l.line.pts)) continue;
      g.poly(l.line.pts.flat(), false).stroke({ width: w, color: 0x00e5ff, alpha: 0.85 });
      // direction chevrons
      for (let s = 4; s < l.line.length; s += 8) {
        const { p, t } = l.line.at(s);
        const a = 0.6;
        g.moveTo(p[0] - t[0] * a - t[1] * a * 0.6, p[1] - t[1] * a + t[0] * a * 0.6)
          .lineTo(p[0], p[1])
          .lineTo(p[0] - t[0] * a + t[1] * a * 0.6, p[1] - t[1] * a - t[0] * a * 0.6)
          .stroke({ width: w, color: 0x00e5ff });
      }
      if (l.stopBeforeEnd !== undefined) {
        const { p, t } = l.line.at(l.line.length - l.stopBeforeEnd);
        g.circle(p[0], p[1], 0.35).fill(0xff3b3b);
        void t;
      }
    }
    for (const c of this.geo.lanes.connectors) {
      if (!near(c.line.pts)) continue;
      const color = c.turn === 'left' ? 0xff4fa3 : c.turn === 'right' ? 0x7dff4f : c.turn === 'straight' ? 0xffd166 : 0xffffff;
      g.poly(c.line.pts.flat(), false).stroke({ width: w * 0.8, color, alpha: 0.75 });
    }
  }
}

const RADIUS: Partial<Record<Prop['type'], number>> = {
  palm: 0.35,
  tree: 0.4,
  mangrove: 0.45,
  streetlight: 0.16,
  traffic_light: 0.2,
  stop_sign: 0.08,
  hydrant: 0.22,
  bin: 0.32,
  tank: 5,
  fountain: 3,
  hay_bale: 0.8,
  barrels: 0.95,
  planter: 0.9,
  wheelie_bins: 0.55,
  power_pole: 0.15,
  mailbox: 0.12,
  parking_light: 0.15,
  trampoline: 1.8,
  cafe_set: 0.45,
  patio_set: 0.95,
};

const BOXED = new Set<Prop['type']>(['bench', 'gas_pump', 'bus_stop', 'container', 'lifeguard_tower', 'road_closed', 'dumpster', 'food_truck', 'tractor', 'forklift', 'crates', 'pallets', 'shed', 'bike_rack']);
/** Extras that stand in the way: [w, h] box, or a radius. */
const EXTRA_SOLID: Record<string, [number, number] | number> = {
  trailer: [13.6, 2.6], newsbox: [0.6, 0.45], bollard: 0.2, tree_grate: 0.25, beach_kiosk: 2.1, beach_shower: 0.15,
  // yard pieces: boxes are [image width, image height] before the prop's rotation
  outdoor_kitchen: [2.8, 1.6], fire_pit: 0.7, playset: [3.6, 2.6], raised_beds: [2.8, 2.2], kayak_rack: [3.4, 0.9], cabana: [2.8, 2.8],
  potted_palm: 0.45, pot_cluster: 0.6, birdbath: 0.3, ac_pair: [1.6, 0.8], golf_cart: [1.2, 2.4], pier_stucco: 0.32, pier_coral: 0.32, pool_equip: [1.4, 0.9],
  // shops, apartments and industry (Session 3)
  dumpster_enclosure: [3.8, 3], grease_bin: 0.5, delivery_van: [6, 2.2], box_truck: [8, 2.5], cart_corral: [3, 1.4], ev_charger: 0.4,
  mailbox_kiosk: 0.9, propane_cage: [1.7, 0.9], generator: [3, 1.3], transformer: [1.6, 1.6], guard_booth: [2.2, 2.2], bbq_pavilion: 0.35,
  fuel_tank: 9.8, tanker_truck: [14, 2.6], armored_van: [6.5, 2.3],
  cruise_ship: [196, 26], airliner: [36, 4], regional_jet: [25, 3], baggage_train: [13, 1.6], airport_fuel_truck: [10.5, 2.5], valet_stand: 0.6,
  silos: [8.4, 4], chicken_coop: [2.4, 2.4], airboat: [5.5, 2.4], rv: [10, 2.6], junk_pile: [10, 5], swamp_shack: [5, 5], stilt_cabin: [4.6, 4.6], greenhouse: [15, 5.4],
};
const hasCollider = (p: Prop) => !!RADIUS[p.type] || BOXED.has(p.type) || (p.type === 'extra' && !!EXTRA_SOLID[p.sp ?? '']);

function addPropCollider(game: Game, p: Prop): Body | null {
  const r = RADIUS[p.type];
  if (r) return game.physics.staticCircle(p.x, p.y, r, { kind: 'prop', id: p.id });
  const box = (w: number, h: number) => game.physics.staticPolygon(rectPoly([p.x, p.y], w, h, p.rot ?? 0), { kind: 'prop', id: p.id });
  if (p.type === 'extra') {
    const e = EXTRA_SOLID[p.sp ?? ''];
    if (typeof e === 'number') return game.physics.staticCircle(p.x, p.y, e, { kind: 'prop', id: p.id });
    return e ? box(...e) : null;
  }
  if (p.type === 'bench') return box(1.7, 0.5);
  if (p.type === 'gas_pump') return box(2.4, 0.9);
  if (p.type === 'bus_stop') return box(4.2, 1.5);
  if (p.type === 'container') return box(p.w ?? 12.2, p.h ?? 2.44);
  if (p.type === 'lifeguard_tower') return box(3.2, 3.2);
  if (p.type === 'road_closed') return box(p.w ?? 8, 0.7);
  const SIZE: Partial<Record<Prop['type'], [number, number]>> = { dumpster: [2, 1.15], food_truck: [6.5, 2.4], tractor: [4.2, 2.3], forklift: [3.2, 1.3], crates: [2.4, 2.4], pallets: [1.4, 1.4], shed: [3, 3], bike_rack: [2.8, 0.7] };
  const sz = SIZE[p.type];
  if (sz) return box(...sz);
  // parked cars are real vehicles, spawned by the vehicle manager
  return null;
}

/** Streaming cells (m) and how many cells out from the player's cell are built. */
const STREAM_CELL = 128;
const STREAM_R = 3;
const cellKey = (x: number, y: number) => (x + 32768) * 65536 + (y + 32768);

function mid(poly: [number, number][]): [number, number] {
  let x = 0, y = 0;
  for (const p of poly) (x += p[0]), (y += p[1]);
  return [x / poly.length, y / poly.length];
}

/** Splits a polyline into pieces no longer than `max` (sharing their end points). */
function splitLine(src: [number, number][], max: number): [number, number][][] {
  // long straight segments get points in between first
  const pts: [number, number][] = [src[0]];
  for (let i = 1; i < src.length; i++) {
    const a = src[i - 1], b = src[i];
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / max);
    for (let k = 1; k <= n; k++) pts.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  const out: [number, number][][] = [];
  let cur: [number, number][] = [pts[0]];
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    cur.push(pts[i]);
    if (len >= max && i < pts.length - 1) {
      out.push(cur);
      cur = [pts[i]];
      len = 0;
    }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}
