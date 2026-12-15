import type { Building, Control, Edge, MapData, MapNode, Prop, Road, Vec, Wall } from './types';
import { type Panel, wallPanels } from './panels';
import { worldParts } from './shape';
import { EMBANK_AT, LevelIndex, RAIL_AT, SegHash, type Elevation } from './levels';
import { waterEdges, waterTest, type Shoreline } from './water';
import {
  Polyline,
  add,
  angleOf,
  bbox,
  catmullRom,
  circle,
  clipRect,
  cubicBezier,
  dist,
  hashStr,
  lineX,
  mul,
  norm,
  quadBezier,
  right,
  sub,
  wrapAngle,
  polyArea,
} from './geom';

/**
 * Turns MapData into everything the game draws and simulates:
 *  - `shapes`: filled polygons in draw order (ground, lots, sidewalks, curbs, asphalt, medians,
 *    markings, crosswalks, building shadows), baked into chunk textures by the renderer;
 *  - road/junction geometry, the lane graph (lanes + junction connectors) and junction control
 *    (traffic-light groups, stop signs, priority), used by traffic AI in Step 7;
 *  - `decor`: props generated from the roads (traffic lights, stop signs, street lights, hydrants).
 */

export const LAYER = {
  GROUND: 0,
  LOT: 1,
  SIDEWALK: 2,
  CURB: 3,
  ROAD: 4,
  ISLAND: 5,
  LINES: 6,
  PAINT: 7,
  SHADOW: 8,
} as const;

export interface Shape {
  layer: number;
  mat: string;
  pts: Vec[];
  /** Drawn on the elevated deck plane (above ground-level cars and people). */
  deck?: boolean;
  /** Turns a tiled texture (crop rows), radians. */
  rot?: number;
  /** Part of a breakable panel (fence, chain-link, hedge): not drawn once that panel is knocked down. */
  brk?: string;
  /** A painted lot template filling the shape (see Lot.tpl). */
  img?: { name: string; size: [number, number]; m: [number, number, number, number, number, number] };
  /**
   * A strip texture laid along a line: [origin x, origin y, tangent x, tangent y, width m, distance
   * along the line at the origin m]. The texture's height spans the width; it repeats along.
   */
  uv?: [number, number, number, number, number, number];
}

export interface RoadGeom {
  road: Road;
  line: Polyline;
  /** Half the asphalt width. */
  hw: number;
  sw: number;
  width: number;
  /** Lateral offset (right of a->b) of the centre divider. */
  divider: number;
  trimA: number;
  trimB: number;
  crossA: boolean;
  crossB: boolean;
}

export interface RoadEnd {
  key: string; // `${roadId}:a` | `${roadId}:b`
  rg: RoadGeom;
  atA: boolean;
  node: string;
  /** Unit direction leaving the node along the road. */
  dir: Vec;
  angle: number;
  trim: number;
}

export interface NodeGeom {
  node: MapNode;
  ends: RoadEnd[];
  control: Control;
  /** Traffic-light phase groups (road end keys) for signal junctions. */
  signalGroups?: string[][];
  /** Road ends that must stop or yield (stop / yield / allstop control). */
  mustStop: Set<string>;
  mustYield: Set<string>;
}

export interface Lane {
  id: string;
  road: string;
  dir: 1 | -1;
  /** 0 = innermost (next to the divider). */
  index: number;
  count: number;
  from: string;
  to: string;
  /** Road end key at the `to` node (where the lane enters a junction). */
  endKey: string;
  line: Polyline;
  /** Speed limit, m/s. */
  speed: number;
  /** Distance before the lane end where vehicles stop (stop line), if controlled. */
  stopBeforeEnd?: number;
  /** Elevation at the start and end (0 ground, 1 deck); absent on ground lanes. */
  elev?: [number, number];
}

export type Turn = 'left' | 'straight' | 'right' | 'uturn' | 'ring' | 'enter' | 'exit';

export interface Connector {
  id: string;
  from: string;
  to: string;
  node: string;
  turn: Turn;
  line: Polyline;
  /** Signal group index at signal junctions. */
  group?: number;
}

export interface LaneGraph {
  lanes: Map<string, Lane>;
  connectors: Connector[];
  /** Connectors leaving each lane. */
  next: Map<string, Connector[]>;
}

export interface DecorProp extends Prop {
  node?: string;
  end?: string;
  group?: number;
}

/** A bus stop at the kerb of a lane: buses pull up with their front at `s`. */
export interface BusStop {
  id: string;
  lane: string;
  s: number;
  p: Vec;
}

export interface MapGeometry {
  data: MapData;
  shapes: Shape[];
  roads: Map<string, RoadGeom>;
  nodes: Map<string, NodeGeom>;
  lanes: LaneGraph;
  decor: DecorProp[];
  busStops: BusStop[];
  /** Elevated decks, ramps and their walls. */
  elev: Elevation;
  levels: LevelIndex;
  /** Solid water edges and bridge railings. */
  shore: Shoreline;
  /** Breakable stretches of fences, chain-link and hedges, by id. */
  panels: Map<string, Panel>;
}

const CROSSWALK = 3.4; // zebra length along the road
const STOP_GAP = 0.6;

export function roadWidth(r: Road): number {
  return (r.lanesF + r.lanesB) * r.laneWidth + (r.median ?? 0);
}

/** Radius of the round turnaround at a dead end of this street (0: none, e.g. alleys, highways, very wide roads). */
export function capRadius(r: Road): number {
  const hw = roadWidth(r) / 2;
  return r.kind === 'highway' || r.kind === 'alley' || hw > 9.5 ? 0 : hw + 2.5;
}

function disc(c: Vec, r: number): Vec[] {
  const n = Math.max(16, Math.round(r * 3));
  return Array.from({ length: n }, (_, i) => [c[0] + Math.cos((i / n) * Math.PI * 2) * r, c[1] + Math.sin((i / n) * Math.PI * 2) * r] as Vec);
}

export function buildMap(data: MapData): MapGeometry {
  const nodeById = new Map(data.nodes.map((n) => [n.id, n]));
  const roads = new Map<string, RoadGeom>();
  const shapes: Shape[] = [];
  const decor: DecorProp[] = [];

  // --- road centre lines -----------------------------------------------------------------
  for (const r of data.roads) {
    const a = nodeById.get(r.a), b = nodeById.get(r.b);
    if (!a || !b) continue;
    const pts = catmullRom([[a.x, a.y], ...(r.points ?? []), [b.x, b.y]], 2);
    const line = new Polyline(pts);
    const width = roadWidth(r);
    const med = r.median ?? 0;
    roads.set(r.id, {
      road: r,
      line,
      hw: width / 2,
      sw: r.sidewalk,
      width,
      divider: -width / 2 + r.lanesB * r.laneWidth + med / 2,
      trimA: 0,
      trimB: 0,
      crossA: false,
      crossB: false,
    });
  }

  // --- junctions: ends sorted by angle, trims, control -------------------------------------
  const nodes = new Map<string, NodeGeom>();
  for (const n of data.nodes) nodes.set(n.id, { node: n, ends: [], control: 'none', mustStop: new Set(), mustYield: new Set() });
  for (const rg of roads.values()) {
    for (const atA of [true, false]) {
      const nid = atA ? rg.road.a : rg.road.b;
      const ng = nodes.get(nid)!;
      const s = atA ? 0.01 : rg.line.length - 0.01;
      const t = rg.line.at(atA ? Math.min(2, rg.line.length * 0.3) : rg.line.length - Math.min(2, rg.line.length * 0.3)).t;
      void s;
      const dir: Vec = atA ? t : mul(t, -1);
      ng.ends.push({ key: `${rg.road.id}:${atA ? 'a' : 'b'}`, rg, atA, node: nid, dir, angle: angleOf(dir), trim: 0 });
    }
  }
  for (const ng of nodes.values()) {
    ng.ends.sort((p, q) => p.angle - q.angle);
    ng.control = resolveControl(ng);
    computeTrims(ng);
    for (const e of ng.ends) {
      if (e.atA) e.rg.trimA = e.trim;
      else e.rg.trimB = e.trim;
    }
  }
  // crosswalks at controlled urban junctions
  for (const ng of nodes.values()) {
    if (ng.ends.length < 3 || ng.control === 'roundabout') continue;
    for (const e of ng.ends) {
      const r = e.rg.road;
      if (r.kind === 'alley' || r.sidewalk <= 0 || r.markings === false) continue;
      if (e.atA) e.rg.crossA = true;
      else e.rg.crossB = true;
    }
  }

  // --- shapes ---------------------------------------------------------------------------
  const B = data.bounds;
  // big areas are cut into tiles so no shape spans much of the map (chunk index, baking)
  for (let x = B.x0; x < B.x1; x += TILE)
    for (let y = B.y0; y < B.y1; y += TILE) {
      const x1 = Math.min(B.x1, x + TILE), y1 = Math.min(B.y1, y + TILE);
      shapes.push({ layer: LAYER.GROUND, mat: data.ground, pts: [[x, y], [x1, y], [x1, y1], [x, y1]] });
    }
  for (const lot of data.lots) {
    // small water lots are swimming pools
    // small water lots are swimming pools; the rest of the inland water is darker than the sea
    const mat = lot.kind === 'water' ? (Math.abs(polyArea(lot.poly)) < 400 ? 'pool' : 'lake') : lot.surface;
    // curb cuts: a drive or a car park's mouth paved across the sidewalk, over the kerb
    for (const pts of tiled(lot.poly)) shapes.push({ layer: lot.kind === 'apron' ? LAYER.CURB : LAYER.LOT, mat, pts, ...(lot.rot ? { rot: lot.rot } : {}), ...(lot.tpl ? { img: lot.tpl } : {}) });
    // stone coping round a pool, straddling its edge
    if (mat === 'pool') stripShapes([...lot.poly, lot.poly[0]], 'e_coping', 0.5, LAYER.LOT, shapes);
  }
  for (const lot of data.lots) if (lot.kind === 'parking') shapes.push(...parkingStalls(lot.poly));
  for (const lot of data.lots) if (lot.kind === 'runway') shapes.push(...runwayPaint(lot.poly));
  for (const e of data.edges ?? []) edgeShapes(e, shapes);
  const panels = new Map<string, Panel>();
  for (const w of data.walls ?? []) {
    const ps = wallPanels(w);
    if (!ps.length) {
      wallShapes(w.pts, w.kind, shapes, w.style);
      continue;
    }
    for (const p of ps) {
      panels.set(p.id, p);
      wallShapes(p.pts, w.kind, { push: (...l: Shape[]) => shapes.push(...l.map((x) => ({ ...x, brk: p.id }))) }, w.style, p.s0);
    }
  }

  const lvl = (id: string) => nodeById.get(id)?.level ?? 0;
  const deckSink = (s: Shape) => shapes.push({ ...s, deck: true });
  const groundSink = (s: Shape) => shapes.push(s);
  const wet = waterTest(data);
  for (const rg of roads.values()) {
    const ea = lvl(rg.road.a), eb = lvl(rg.road.b), L = rg.line.length;
    if (!ea && !eb) roadShapes(rg, nodes, groundSink, undefined, wet);
    else if (ea && eb) {
      roadShapes(rg, nodes, deckSink);
      deckEdges(rg, 0, L, shapes);
    } else {
      // ramp: the low third is drawn on the ground, the rest on the deck plane
      const mid = eb ? L * RAMP_DRAW : L * (1 - RAMP_DRAW);
      roadShapes(rg, nodes, groundSink, eb ? [0, mid] : [mid, L]);
      roadShapes(rg, nodes, deckSink, eb ? [mid, L] : [0, mid]);
      deckEdges(rg, eb ? mid : 0, eb ? L : mid, shapes);
    }
  }
  for (const ng of nodes.values()) {
    if (ng.node.level) {
      const tmp: Shape[] = [];
      junctionShapes(ng, tmp);
      for (const s of tmp) {
        shapes.push({ ...s, deck: true });
        if (s.layer === LAYER.ROAD) shapes.push({ layer: LAYER.SHADOW, mat: 'shadow', pts: s.pts.map(([x, y]) => [x + DECK_SHADOW, y + DECK_SHADOW] as Vec) });
      }
    } else junctionShapes(ng, shapes);
  }
  for (const b of data.buildings) shapes.push(...buildingShadow(b));

  shapes.forEach((s, i) => ((s as Shape & { i: number }).i = i));
  shapes.sort((a, b) => a.layer - b.layer || (a as Shape & { i: number }).i - (b as Shape & { i: number }).i);

  // --- lane graph + decor ---------------------------------------------------------------
  const lanes = buildLanes(roads, nodes, lvl);
  const elev = elevation(roads, nodes, lvl);
  const levels = new LevelIndex(elev);
  for (const ng of nodes.values()) junctionDecor(ng, decor);
  // nothing generated stands under a deck (poles would draw over it)
  // nor on top of a placed prop (cafe tables, bike racks, street trees, power poles)
  const solid = new SegHash(16);
  for (const p of data.props) if (p.type !== 'parked_car' && p.type !== 'boat') solid.add([p.x, p.y], [p.x, p.y], 1.4);
  const onProp = (d: DecorProp) => (d.type === 'streetlight' || d.type === 'hydrant') && solid.hit([d.x, d.y]);
  const clear = decor.filter((d) => !levels.covered([d.x, d.y], 1.5) && !onProp(d));
  decor.length = 0;
  decor.push(...clear);
  const busStops = placeBusStops(roads, lanes, decor, data.props).filter((b) => !levels.covered(b.p, 3));
  const shore = waterEdges(data, roads);

  return { data, shapes, roads, nodes, lanes, decor, busStops, elev, levels, shore, panels };
}

/** Ramps are drawn on the ground up to this share of their length from the low end. */
const RAMP_DRAW = 0.3;
const DECK_SHADOW = 3.5;
const TILE = 128;

/** A polygon cut into TILE-sized pieces when it is large; small ones pass through. */
function tiled(poly: Vec[]): Vec[][] {
  const b = bbox(poly);
  if (b.x1 - b.x0 <= TILE * 1.25 && b.y1 - b.y0 <= TILE * 1.25) return [poly];
  const out: Vec[][] = [];
  for (let x = Math.floor(b.x0 / TILE) * TILE; x < b.x1; x += TILE)
    for (let y = Math.floor(b.y0 / TILE) * TILE; y < b.y1; y += TILE) {
      const p = clipRect(poly, x, y, x + TILE, y + TILE);
      if (p.length >= 3) out.push(p);
    }
  return out;
}

/** Concrete barriers along both edges of a deck stretch, and its shadow on the ground. */
function deckEdges(rg: RoadGeom, sa: number, sb: number, shapes: Shape[]): void {
  const s0 = Math.max(sa, rg.trimA - 1), s1 = Math.min(sb, rg.line.length - rg.trimB + 1);
  if (s1 - s0 < 0.5) return;
  const { line, hw } = rg;
  shapes.push({ layer: LAYER.ISLAND, mat: 'barrier', pts: line.strip(hw - 0.05, hw + 0.5, s0, s1, 3), deck: true });
  shapes.push({ layer: LAYER.ISLAND, mat: 'barrier', pts: line.strip(-hw - 0.5, -hw + 0.05, s0, s1, 3), deck: true });
  shapes.push({ layer: LAYER.SHADOW, mat: 'shadow', pts: line.strip(-hw - 0.5, hw + 0.5, s0, s1, 3).map(([x, y]) => [x + DECK_SHADOW, y + DECK_SHADOW] as Vec) });
}

/**
 * A strip texture along a polyline: one quad per segment, each carrying its texture frame so the
 * pattern runs on round corners without a jump. Segments overlap by half the width at the joints.
 */
export function stripShapes(pts: Vec[], mat: string, w: number, layer: number, shapes: { push: (...l: Shape[]) => void }, s0 = 0): void {
  let s = s0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const len = dist(a, b);
    if (len < 0.01) continue;
    const t: Vec = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const n = right(t);
    const e0 = i > 0 ? w / 2 : 0, e1 = i + 2 < pts.length ? w / 2 : 0;
    const a2 = add(a, mul(t, -e0)), b2 = add(b, mul(t, e1));
    shapes.push({
      layer,
      mat,
      pts: [add(a2, mul(n, -w / 2)), add(b2, mul(n, -w / 2)), add(b2, mul(n, w / 2)), add(a2, mul(n, w / 2))],
      uv: [a[0], a[1], t[0], t[1], w, s],
    });
    s += len;
  }
}

const EDGE: Record<Edge['kind'], [string, number]> = {
  coping: ['e_coping', 0.5], bed: ['e_bed', 1], edging: ['e_edging', 0.14], curb: ['e_curb', 0.6],
  seawall: ['e_seawall', 0.8], riprap: ['e_riprap', 3], wrack: ['e_wrack', 0.9], parapet: ['e_parapet', 0.5],
  dune_fence: ['e_dune_fence', 0.3], dock: ['e_dock', 2], beach_mat: ['e_beach_mat', 1.5],
  bumpers: ['e_bumpers', 0.6], lights: ['e_lights', 0.25], canopy: ['e_canopy', 5], pipes: ['e_pipes', 2],
  track: ['e_track', 3], ditch: ['e_ditch', 2], hedgerow: ['e_hedgerow', 3], boardwalk: ['e_boardwalk', 1.5],
};

function edgeShapes(e: Edge, shapes: Shape[]): void {
  const [mat, w] = EDGE[e.kind];
  stripShapes(e.closed ? [...e.pts, e.pts[0]] : e.pts, mat, e.w ?? w, LAYER.CURB, shapes);
}

/** Wall looks: [strip material, drawn width m]. */
const WALL_LOOK: Record<string, [string, number]> = {
  hedge: ['s_hedge_box', 1.1],
  'hedge:box': ['s_hedge_box', 1.1],
  'hedge:ficus': ['s_hedge_ficus', 1.4],
  'hedge:flower': ['s_hedge_flower', 1.3],
  wall: ['s_wall_stucco', 0.4],
  'wall:stucco': ['s_wall_stucco', 0.4],
  'wall:peach': ['s_wall_peach', 0.4],
  'wall:mint': ['s_wall_mint', 0.4],
  'wall:sky': ['s_wall_sky', 0.4],
  'wall:coral': ['s_wall_coral', 0.5],
  // (drawn wider than life so they read at play zoom, Dec 2026 review)
  fence: ['s_fence_wood', 0.38],
  'fence:wood': ['s_fence_wood', 0.38],
  'fence:pool': ['s_fence_pool', 0.26],
  chainlink: ['s_chainlink', 0.22],
};

export function wallShapes(pts: Vec[], kind: Wall['kind'], shapes: { push: (...l: Shape[]) => void }, style?: string, s0 = 0): void {
  if (pts.length < 2) return;
  const look = WALL_LOOK[style ? `${kind}:${style}` : kind] ?? WALL_LOOK[kind];
  // a fence or wall casts a thin shadow on the ground, so it reads as standing up
  if (kind === 'fence' || kind === 'chainlink' || kind === 'wall') {
    const sw = kind === 'wall' ? 0.7 : kind === 'chainlink' ? 0.35 : 0.5;
    stripShapes(pts.map(([x, y]) => [x + sw * 0.6, y + sw * 0.6] as Vec), 'shadow', sw, LAYER.SHADOW, shapes, s0);
  }
  if (look) {
    stripShapes(pts, look[0], look[1], LAYER.PAINT, shapes, s0);
    return;
  }
  const line = new Polyline(pts);
  const w = kind === 'fence' ? 0.22 : kind === 'wall' ? 0.4 : kind === 'hedge' ? 1.1 : kind === 'chainlink' ? 0.12 : 0.6;
  if (kind === 'hedge') {
    // a clipped hedge: dark base, lighter top
    shapes.push({ layer: LAYER.PAINT, mat: 'hedge_base', pts: line.strip(-w / 2, w / 2, 0, line.length, 2) });
    shapes.push({ layer: LAYER.PAINT, mat: 'hedge', pts: line.strip(-w / 2 + 0.18, w / 2 - 0.12, 0, line.length, 2) });
    return;
  }
  shapes.push({ layer: LAYER.PAINT, mat: kind === 'barrier' ? 'barrier' : kind, pts: line.strip(-w / 2, w / 2, 0, line.length, 2) });
  if (kind === 'fence')
    // posts
    for (let s = 0; s <= line.length; s += 2.4) {
      const { p, t } = line.at(s);
      shapes.push({ layer: LAYER.PAINT, mat: 'fence_post', pts: [add(p, mul(t, -0.12)), add(add(p, mul(t, -0.12)), mul(right(t), 0.2)), add(add(p, mul(t, 0.12)), mul(right(t), 0.2)), add(p, mul(t, 0.12))].map((q) => add(q, mul(right(t), -0.1))) });
    }
}

/**
 * What is left of a flattened panel: fence boards or chain-link lying in two or three pieces where
 * the car pushed them, or a hedge crushed to a low ragged strip with torn clumps thrown ahead.
 */
export function wreckShapes(p: Panel, fall: number): Shape[] {
  const w = p.wall;
  const look = WALL_LOOK[w.style ? `${w.kind}:${w.style}` : w.kind] ?? WALL_LOOK[w.kind];
  if (!look) return [];
  const out: Shape[] = [];
  let h = 0x2545f491;
  for (let i = 0; i < p.id.length; i++) h = Math.imul(h ^ p.id.charCodeAt(i), 0x5bd1e995);
  const rnd = () => {
    h = (Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    return ((h >>> 8) & 0xffffff) / 0x1000000;
  };
  const line = new Polyline(p.pts);
  const L = line.length;
  const f: Vec = [Math.cos(fall), Math.sin(fall)];
  const piece = (c: Vec, ang: number, len: number, width: number) => {
    const t: Vec = [Math.cos(ang), Math.sin(ang)];
    stripShapes([add(c, mul(t, -len / 2)), add(c, mul(t, len / 2))], look[0], width, LAYER.PAINT, out, rnd() * 10);
  };
  if (w.kind === 'hedge') {
    stripShapes(p.pts, look[0], look[1] * 0.45, LAYER.PAINT, out, p.s0);
    for (let k = 0; k < 5; k++) piece(add(line.at(L * (0.1 + 0.2 * k)).p, mul(f, 0.6 + rnd() * 1.8)), rnd() * Math.PI, 0.3 + rnd() * 0.3, look[1] * (0.3 + rnd() * 0.2));
    return out;
  }
  const n = L > 2 ? 3 : 2;
  for (let k = 0; k < n; k++) {
    const a = line.at((L * k) / n).p, b = line.at((L * (k + 1)) / n).p;
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]) + (rnd() - 0.5) * 1.1;
    // lying flat it shows its face, so it reads wider than the standing strip
    piece(add(mul(add(a, b), 0.5), mul(f, 0.4 + rnd() * 1.3)), ang, dist(a, b) * 0.9, look[1] * 2.2);
  }
  return out;
}

/** Runway paint on a runway lot (a long rectangle): centre dashes, edge lines, threshold bars. */
function runwayPaint(poly: Vec[]): Shape[] {
  if (poly.length !== 4) return [];
  const out: Shape[] = [];
  const e0 = dist(poly[0], poly[1]), e1 = dist(poly[1], poly[2]);
  const [a, b, c, d] = e0 >= e1 ? poly : [poly[1], poly[2], poly[3], poly[0]];
  const mid0 = mul(add(a, d), 0.5), mid1 = mul(add(b, c), 0.5);
  const line = new Polyline([mid0, mid1]);
  const W = dist(a, d) / 2, L = line.length;
  const push = (lo: number, hi: number, s0: number, s1: number) => out.push({ layer: LAYER.LINES, mat: 'mark_white', pts: line.strip(lo, hi, s0, s1, Math.max(1, s1 - s0)) });
  for (let s = 60; s < L - 60; s += 50) push(-0.45, 0.45, s, s + 30);
  push(W - 2, W - 1.1, 5, L - 5);
  push(-W + 1.1, -W + 2, 5, L - 5);
  for (const [s0, s1] of [[8, 38], [L - 38, L - 8]])
    for (let w = -W + 4; w < W - 4; w += 3.2) if (Math.abs(w) > 2.5) push(w, w + 1.8, s0, s1);
  return out;
}

// ---------------------------------------------------------------------------------------
// junction control

const CLASS: Record<string, number> = { highway: 5, avenue: 4, coastal: 3, street: 2, alley: 1 };

function resolveControl(ng: NodeGeom): Control {
  const n = ng.ends.length;
  let c = ng.node.control ?? 'auto';
  if (c === 'auto') {
    if (n <= 2) c = 'none';
    else if (n >= 4) c = 'signal';
    else c = ng.ends.some((e) => e.rg.road.kind === 'avenue') && !ng.ends.some((e) => e.rg.road.kind === 'alley') ? 'signal' : 'stop';
  }
  if (c === 'signal') {
    // Two phases split by axis: ends roughly parallel to the first end share a phase.
    const g0: string[] = [], g1: string[] = [];
    const a0 = ng.ends[0].angle;
    for (const e of ng.ends) {
      let d = Math.abs(wrapAngle(e.angle - a0));
      if (d > Math.PI / 2) d = Math.PI - d;
      (d < Math.PI / 4 ? g0 : g1).push(e.key);
    }
    ng.signalGroups = g1.length ? [g0, g1] : [g0];
  } else if (c === 'stop' || c === 'yield') {
    // The two ends that line up best (and rank highest) keep priority; the others stop/yield.
    let best: [RoadEnd, RoadEnd] | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const p = ng.ends[i], q = ng.ends[j];
        const straight = Math.abs(wrapAngle(p.angle - q.angle)); // pi = perfectly straight
        const score = straight + (CLASS[p.rg.road.kind] + CLASS[q.rg.road.kind]) * 0.4;
        if (score > bestScore) {
          bestScore = score;
          best = [p, q];
        }
      }
    for (const e of ng.ends) if (!best || !best.includes(e)) (c === 'stop' ? ng.mustStop : ng.mustYield).add(e.key);
  } else if (c === 'allstop') {
    for (const e of ng.ends) ng.mustStop.add(e.key);
  } else if (c === 'roundabout') {
    for (const e of ng.ends) ng.mustYield.add(e.key);
  }
  return c;
}

function computeTrims(ng: NodeGeom): void {
  const n = ng.ends.length;
  const P: Vec = [ng.node.x, ng.node.y];
  if (ng.control === 'roundabout') {
    const R = ng.node.radius ?? 16;
    for (const e of ng.ends) e.trim = Math.sqrt(Math.max(0, R * R - e.rg.hw * e.rg.hw)) - 0.4;
  } else if (n >= 2) {
    const r = n >= 3 ? 3.5 : 0.6;
    for (let i = 0; i < n; i++) {
      const e = ng.ends[i], f = ng.ends[(i + 1) % n];
      const He = e.rg.hw + e.rg.sw, Hf = f.rg.hw + f.rg.sw;
      const x = lineX(add(P, mul(right(e.dir), He)), e.dir, add(P, mul(right(f.dir), -Hf)), f.dir);
      if (!x || x.t < -0.5 || x.u < -0.5 || x.t > 80 || x.u > 80) continue;
      e.trim = Math.max(e.trim, x.t + r);
      f.trim = Math.max(f.trim, x.u + r);
    }
  }
  for (const e of ng.ends) e.trim = Math.max(0, Math.min(e.trim, e.rg.line.length * 0.45));
}

// ---------------------------------------------------------------------------------------
// shapes

/** Point on a road end at distance u from the node and lateral offset w (right of `dir`). */
function endPoint(e: RoadEnd, u: number, w: number): { p: Vec; back: Vec } {
  const s = e.atA ? u : e.rg.line.length - u;
  const { p, t } = e.rg.line.at(s);
  const dir = e.atA ? t : mul(t, -1);
  return { p: add(p, mul(right(dir), w)), back: mul(dir, -1) };
}

function junctionPoly(ng: NodeGeom, ext: (e: RoadEnd) => number): Vec[] {
  const out: Vec[] = [];
  const n = ng.ends.length;
  for (let i = 0; i < n; i++) {
    const e = ng.ends[i], f = ng.ends[(i + 1) % n];
    const He = e.rg.hw + ext(e), Hf = f.rg.hw + ext(f);
    const R = endPoint(e, e.trim, -He), L = endPoint(e, e.trim, He);
    const Rn = endPoint(f, f.trim, -Hf);
    out.push(R.p, L.p);
    const x = lineX(L.p, L.back, Rn.p, Rn.back);
    if (x && x.t > 0 && x.u > 0 && x.t < 60 && x.u < 60) out.push(...quadBezier(L.p, add(L.p, mul(L.back, x.t)), Rn.p, 10).slice(1, -1));
  }
  return out;
}

function junctionShapes(ng: NodeGeom, shapes: Shape[]): void {
  const n = ng.ends.length;
  const c: Vec = [ng.node.x, ng.node.y];
  if (ng.control === 'roundabout') {
    const R = ng.node.radius ?? 16;
    const lanes = Math.max(1, ...ng.ends.map((e) => Math.max(e.rg.road.lanesF, e.rg.road.lanesB)));
    const ring = lanes * 4.5;
    const island = Math.max(3, R - ring);
    const sw = Math.max(...ng.ends.map((e) => e.rg.sw), 0);
    if (sw > 0) {
      shapes.push({ layer: LAYER.SIDEWALK, mat: 'sidewalk', pts: circle(c, R + sw, 64) });
      shapes.push({ layer: LAYER.CURB, mat: 'curb', pts: circle(c, R + 0.2, 64) });
    }
    shapes.push({ layer: LAYER.ROAD, mat: 'asphalt', pts: circle(c, R, 64) });
    shapes.push({ layer: LAYER.ISLAND, mat: 'curb', pts: circle(c, island, 48) });
    shapes.push({ layer: LAYER.ISLAND, mat: 'grass', pts: circle(c, island - 0.35, 48) });
    // dashed lane edge around the island
    dashedArc(c, island + 0.5, 0.12, 'mark_white', shapes);
    return;
  }
  if (n < 2) return;
  const sw = (e: RoadEnd) => e.rg.sw;
  if (ng.ends.some((e) => e.rg.sw > 0)) {
    shapes.push({ layer: LAYER.SIDEWALK, mat: 'sidewalk', pts: junctionPoly(ng, sw) });
    shapes.push({ layer: LAYER.CURB, mat: 'curb', pts: junctionPoly(ng, (e) => (e.rg.sw > 0 ? 0.2 : 0)) });
  }
  shapes.push({ layer: LAYER.ROAD, mat: ng.ends.every((e) => e.rg.road.kind === 'alley') ? 'alley' : 'asphalt', pts: junctionPoly(ng, () => 0) });
}

function dashedArc(c: Vec, r: number, w: number, mat: string, shapes: Shape[]): void {
  const n = Math.max(8, Math.round((Math.PI * 2 * r) / 4));
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = a0 + ((Math.PI * 2) / n) * 0.5;
    const pts: Vec[] = [];
    for (let k = 0; k <= 4; k++) {
      const a = a0 + ((a1 - a0) * k) / 4;
      pts.push([c[0] + Math.cos(a) * (r + w / 2), c[1] + Math.sin(a) * (r + w / 2)]);
    }
    for (let k = 4; k >= 0; k--) {
      const a = a0 + ((a1 - a0) * k) / 4;
      pts.push([c[0] + Math.cos(a) * (r - w / 2), c[1] + Math.sin(a) * (r - w / 2)]);
    }
    shapes.push({ layer: LAYER.LINES, mat, pts });
  }
}

/** Runs of [s0, s1] along a road whose centre is over water (wet) or land. */
function wetRuns(line: Polyline, s0: number, s1: number, wet: (q: Vec) => boolean): { a: number; b: number; wet: boolean }[] {
  const out: { a: number; b: number; wet: boolean }[] = [];
  const step = 3;
  for (let s = s0; s < s1; s += step) {
    const e = Math.min(s1, s + step);
    const w = wet(line.at((s + e) / 2).p);
    const last = out[out.length - 1];
    if (last && last.wet === w) last.b = e;
    else out.push({ a: s, b: e, wet: w });
  }
  return out;
}

function roadShapes(rg: RoadGeom, nodes: Map<string, NodeGeom>, sink: (s: Shape) => void, range: [number, number] = [-Infinity, Infinity], wet?: (q: Vec) => boolean): void {
  const shapes = { push: (...l: Shape[]) => l.forEach(sink) };
  const { line, hw, sw, road: r } = rg;
  const L = line.length;
  const hasA = range[0] <= rg.trimA, hasB = range[1] >= L - rg.trimB;
  const degA = hasA ? nodes.get(r.a)!.ends.length : 2, degB = hasB ? nodes.get(r.b)!.ends.length : 2;
  const s0 = Math.max(rg.trimA, range[0]), s1 = Math.min(L - rg.trimB, range[1]);
  if (s1 - s0 < 0.05) return;
  if (sw > 0) {
    // dead ends: the sidewalk wraps around the end of the road
    const e0 = degA === 1 ? -sw : 0, e1 = degB === 1 ? sw : 0;
    shapes.push({ layer: LAYER.SIDEWALK, mat: 'sidewalk', pts: line.strip(-hw - sw, hw + sw, s0 + e0, s1 + e1) });
    shapes.push({ layer: LAYER.CURB, mat: 'curb', pts: line.strip(-hw - 0.2, hw + 0.2, s0 + (degA === 1 ? -0.2 : 0), s1 + (degB === 1 ? 0.2 : 0)) });
  }
  // a ground street's dead end gets a round turnaround (not where it would reach the water)
  const R = wet ? capRadius(r) : 0;
  if (R > 0)
    for (const [deg, s] of [[degA, 0], [degB, L]] as const) {
      if (deg !== 1 || s < s0 - 0.5 || s > s1 + 0.5) continue;
      // by the water the bulb slides back up the street until it sits on land (the stub stays inside it)
      const kMax = Math.sqrt(Math.max(0, R * R - hw * hw)) - 0.3;
      let c: Vec | null = null;
      for (let k = 0; k <= kMax; k += 0.75) {
        const q = line.at(s === 0 ? Math.min(L, k) : Math.max(0, L - k)).p;
        if (!disc(q, R + sw + 1).some((p) => wet!(p))) {
          c = q;
          break;
        }
      }
      if (!c) continue;
      if (sw > 0) shapes.push({ layer: LAYER.SIDEWALK, mat: 'sidewalk', pts: disc(c, R + sw) });
      shapes.push({ layer: LAYER.CURB, mat: 'curb', pts: disc(c, R + 0.2) });
      shapes.push({ layer: LAYER.ROAD, mat: 'asphalt', pts: disc(c, R) });
    }
  shapes.push({ layer: LAYER.ROAD, mat: r.kind === 'alley' ? 'alley' : 'asphalt', pts: line.strip(-hw, hw, s0, s1) });

  const med = r.median ?? 0;
  const dv = rg.divider;
  const runs = wet ? wetRuns(line, s0, s1, wet) : [{ a: s0, b: s1, wet: false }];
  // over water the road is a bridge: its shadow falls on the water (light from the top-left)
  for (const u of runs) {
    if (!u.wet || u.b - u.a < 2) continue;
    shapes.push({ layer: LAYER.LOT, mat: 'shadow', pts: line.strip(-hw - sw, hw + sw, u.a, u.b).map((p) => [p[0] + 1.8, p[1] + 1.8] as Vec) });
    // the deck's edges: a concrete parapet along each side
    if (r.kind !== 'alley')
      for (const side of [-1, 1]) {
        const pts: Vec[] = [];
        for (let s = u.a; s < u.b; s += 4) {
          const q = line.at(s);
          pts.push(add(q.p, mul(right(q.t), side * (hw + sw - 0.25))));
        }
        const q = line.at(u.b);
        pts.push(add(q.p, mul(right(q.t), side * (hw + sw - 0.25))));
        stripShapes(pts, 'e_parapet', 0.5, LAYER.CURB, shapes);
      }
  }
  if (med > 0 && s1 - s0 > 10) {
    for (const u of runs) {
      const a = Math.max(u.a, s0 + 4), b = Math.min(u.b, s1 - 4);
      if (b - a < 1) continue;
      if (u.wet) {
        // on the bridge deck: a concrete barrier, no planted median
        shapes.push({ layer: LAYER.ISLAND, mat: 'barrier', pts: line.strip(dv - 0.35, dv + 0.35, a, b) });
        continue;
      }
      shapes.push({ layer: LAYER.ISLAND, mat: 'curb', pts: line.strip(dv - med / 2, dv + med / 2, a, b) });
      if (b - a > 1) shapes.push({ layer: LAYER.ISLAND, mat: 'grass', pts: line.strip(dv - med / 2 + 0.3, dv + med / 2 - 0.3, a + 0.3, b - 0.3) });
    }
  }

  if (r.markings === false || r.kind === 'alley') return;
  const m0 = s0 + (rg.crossA && hasA ? CROSSWALK + 1.4 : hasA ? 0.5 : 0);
  const m1 = s1 - (rg.crossB && hasB ? CROSSWALK + 1.4 : hasB ? 0.5 : 0);
  const lw = r.laneWidth;
  if (m1 > m0) {
    // centre line
    if (r.lanesF > 0 && r.lanesB > 0 && med === 0) {
      if (r.lanesF + r.lanesB >= 4 || r.kind === 'avenue') {
        solid(line, dv - 0.14, 0.12, m0, m1, 'mark_yellow', shapes);
        solid(line, dv + 0.14, 0.12, m0, m1, 'mark_yellow', shapes);
      } else dashed(line, dv, 0.13, m0, m1, 3, 4, 'mark_yellow', shapes);
    }
    if (r.lanesB === 0) solid(line, -hw + 0.35, 0.12, m0, m1, 'mark_yellow', shapes);
    // lane dividers
    for (let k = 1; k < r.lanesF; k++) dashed(line, dv + med / 2 + k * lw, 0.12, m0, m1, 3, 6, 'mark_white', shapes);
    for (let k = 1; k < r.lanesB; k++) dashed(line, dv - med / 2 - k * lw, 0.12, m0, m1, 3, 6, 'mark_white', shapes);
    // edge lines on wide roads
    if (r.kind === 'avenue' || r.kind === 'highway' || r.kind === 'coastal') {
      solid(line, hw - 0.35, 0.12, m0, m1, 'mark_white', shapes);
      if (r.lanesB > 0) solid(line, -hw + 0.35, 0.12, m0, m1, 'mark_white', shapes);
    }
  }
  // crosswalks and stop lines at both ends
  for (const atA of [true, false]) {
    if (!(atA ? hasA : hasB)) continue;
    const ng = nodes.get(atA ? r.a : r.b)!;
    const cross = atA ? rg.crossA : rg.crossB;
    const trim = atA ? rg.trimA : rg.trimB;
    const sAt = (u: number) => (atA ? u : L - u);
    if (cross) {
      const ua = trim + 0.5, ub = trim + 0.5 + CROSSWALK;
      for (let w = -hw + 0.6; w <= hw - 0.4; w += 1.1) {
        if (med > 0 && Math.abs(w - dv) < med / 2) continue;
        shapes.push({ layer: LAYER.PAINT, mat: 'mark_white', pts: line.strip(w - 0.28, w + 0.28, Math.min(sAt(ua), sAt(ub)), Math.max(sAt(ua), sAt(ub)), 4) });
      }
    }
    const key = `${r.id}:${atA ? 'a' : 'b'}`;
    const stops = ng.control === 'signal' || ng.mustStop.has(key);
    const yields = ng.mustYield.has(key);
    if (!stops && !yields) continue;
    const u = trim + (cross ? CROSSWALK + 0.5 + STOP_GAP : 0.8);
    // incoming lanes: at end a they are the b->a lanes (left of a->b), at end b the a->b lanes
    const lo = atA ? -hw + 0.2 : dv + med / 2 + 0.05;
    const hi = atA ? dv - med / 2 - 0.05 : hw - 0.2;
    if (hi <= lo) continue;
    const sa = sAt(u), sb = sAt(u + (stops ? 0.5 : 0.35));
    if (stops) shapes.push({ layer: LAYER.PAINT, mat: 'mark_white', pts: line.strip(lo, hi, Math.min(sa, sb), Math.max(sa, sb), 4) });
    else for (let w = lo; w < hi - 0.3; w += 0.9) shapes.push({ layer: LAYER.PAINT, mat: 'mark_white', pts: line.strip(w, Math.min(w + 0.5, hi), Math.min(sa, sb), Math.max(sa, sb), 4) });
  }
}

function solid(line: Polyline, off: number, w: number, s0: number, s1: number, mat: string, shapes: { push: (...s: Shape[]) => void }): void {
  shapes.push({ layer: LAYER.LINES, mat, pts: line.strip(off - w / 2, off + w / 2, s0, s1, 2) });
}

function dashed(line: Polyline, off: number, w: number, s0: number, s1: number, dash: number, gap: number, mat: string, shapes: { push: (...s: Shape[]) => void }): void {
  for (let s = s0; s < s1; s += dash + gap) shapes.push({ layer: LAYER.LINES, mat, pts: line.strip(off - w / 2, off + w / 2, s, Math.min(s + dash, s1), 1) });
}

/** One stall of a car park: its centre, the way a car faces into it, and whether a tree island takes it. */
export interface Stall {
  p: Vec;
  /** from the aisle into the stall */
  inward: Vec;
  island: boolean;
}

/**
 * The rows of a car park (a 4-sided lot): 2.6 m stalls 5 m deep along both long edges and, in deep lots,
 * double rows back to back across the middle, with 6.5 m aisles between. Every 10th stall in a row
 * long enough is a planted tree island. Shared by the stall lines, the parked cars and the islands.
 */
export function parkingLayout(poly: Vec[]): { stalls: Stall[]; lines: [Vec, Vec][] } {
  const stalls: Stall[] = [], lines: [Vec, Vec][] = [];
  if (poly.length !== 4) return { stalls, lines };
  const e0 = dist(poly[0], poly[1]), e1 = dist(poly[1], poly[2]);
  const [a, b, , d] = e0 >= e1 ? poly : [poly[1], poly[2], poly[3], poly[0]];
  const along = norm(sub(b, a)), across = norm(sub(d, a));
  const L = dist(a, b), D = dist(a, d);
  if (D < 11) return { stalls, lines };
  // rows: [offset of the row's back line across the lot, direction its stalls run (+1 / -1)]
  const rows: [number, 1 | -1][] = [[0, 1]];
  let c = 11.5;
  while (D - c >= 5 + 5 + 6.5 + 5) {
    rows.push([c + 5, -1], [c + 5, 1]);
    c += 10 + 6.5;
  }
  rows.push([D, -1]);
  const n = Math.floor((L - 3) / 2.6);
  const islands = n >= 12;
  for (const [o, dir] of rows) {
    const base = add(a, mul(across, o));
    const inward = mul(across, -dir);
    for (let i = 0; i < n; i++) {
      const s = 1.5 + i * 2.6;
      const island = islands && i % 10 === 9 && i < n - 2;
      stalls.push({ p: add(add(base, mul(along, s + 1.3)), mul(across, dir * 2.5)), inward, island });
      // the line on this stall's near side (and the far side of the last one)
      for (const ss of i === n - 1 ? [s, s + 2.6] : [s]) lines.push([add(base, mul(along, ss)), add(add(base, mul(along, ss)), mul(across, dir * 5))]);
    }
  }
  return { stalls, lines };
}

function parkingStalls(poly: Vec[]): Shape[] {
  const out: Shape[] = [];
  for (const [p, q] of parkingLayout(poly).lines) {
    const ab = norm(sub(q, p));
    const n: Vec = [-ab[1] * 0.06, ab[0] * 0.06];
    out.push({ layer: LAYER.LINES, mat: 'mark_white', pts: [add(p, n), add(q, n), sub(q, n), sub(p, n)] });
  }
  return out;
}

function buildingShadow(b: Building): Shape[] {
  const k = Math.min(7, 0.8 + b.floors * 1.1);
  // per rectangle of an L / T / U footprint, so courtyards stay lit
  return worldParts(b.poly).parts.map((part) => {
    const moved = part.map(([x, y]) => [x + k, y + k] as Vec);
    return { layer: LAYER.SHADOW, mat: 'shadow', pts: convexHull([...part, ...moved]) };
  });
}

function convexHull(pts: Vec[]): Vec[] {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: Vec, a: Vec, b: Vec) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Vec[] = [], upper: Vec[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cr(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  for (const q of p.reverse()) {
    while (upper.length >= 2 && cr(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

// ---------------------------------------------------------------------------------------
// lane graph

function buildLanes(roads: Map<string, RoadGeom>, nodes: Map<string, NodeGeom>, lvl: (id: string) => number): LaneGraph {
  const lanes = new Map<string, Lane>();
  const byEnd = new Map<string, { inc: Lane[]; out: Lane[] }>(); // per road end key
  const slot = (k: string) => {
    let v = byEnd.get(k);
    if (!v) byEnd.set(k, (v = { inc: [], out: [] }));
    return v;
  };
  for (const rg of roads.values()) {
    const r = rg.road;
    const med = r.median ?? 0;
    const s0 = rg.trimA, s1 = rg.line.length - rg.trimB;
    if (s1 - s0 < 0.5) continue;
    const speed = r.speed / 3.6;
    for (let k = 0; k < r.lanesF; k++) {
      const off = rg.divider + med / 2 + (k + 0.5) * r.laneWidth;
      const lane: Lane = {
        id: `${r.id}>f${k}`, road: r.id, dir: 1, index: k, count: r.lanesF, from: r.a, to: r.b, endKey: `${r.id}:b`,
        line: new Polyline(rg.line.offset(off, s0, s1, 2)), speed,
      };
      if (lvl(r.a) || lvl(r.b)) lane.elev = [lvl(r.a), lvl(r.b)];
      lanes.set(lane.id, lane);
      slot(`${r.id}:b`).inc.push(lane);
      slot(`${r.id}:a`).out.push(lane);
    }
    for (let k = 0; k < r.lanesB; k++) {
      const off = rg.divider - med / 2 - (k + 0.5) * r.laneWidth;
      const lane: Lane = {
        id: `${r.id}>b${k}`, road: r.id, dir: -1, index: k, count: r.lanesB, from: r.b, to: r.a, endKey: `${r.id}:a`,
        line: new Polyline(rg.line.offset(off, s0, s1, 2).reverse()), speed,
      };
      if (lvl(r.a) || lvl(r.b)) lane.elev = [lvl(r.b), lvl(r.a)];
      lanes.set(lane.id, lane);
      slot(`${r.id}:a`).inc.push(lane);
      slot(`${r.id}:b`).out.push(lane);
    }
  }
  for (const v of byEnd.values()) {
    v.inc.sort((a, b) => a.index - b.index);
    v.out.sort((a, b) => a.index - b.index);
  }

  const connectors: Connector[] = [];
  const connect = (from: Lane, to: Lane, node: string, turn: Turn, group?: number) => {
    const p0 = from.line.pts[from.line.pts.length - 1];
    const t0 = from.line.at(from.line.length).t;
    const p1 = to.line.pts[0];
    const t1 = to.line.at(0).t;
    const d = dist(p0, p1) * 0.42;
    const pts = cubicBezier(p0, add(p0, mul(t0, d)), sub(p1, mul(t1, d)), p1, Math.max(4, Math.ceil(dist(p0, p1) / 2)));
    connectors.push({ id: `${from.id}~${to.id}`, from: from.id, to: to.id, node, turn, line: new Polyline(pts), group });
  };

  for (const ng of nodes.values()) {
    const nid = ng.node.id;
    // stop line distances for controlled approaches
    for (const e of ng.ends) {
      const stops = ng.control === 'signal' || ng.mustStop.has(e.key) || ng.mustYield.has(e.key);
      if (!stops) continue;
      const cross = e.atA ? e.rg.crossA : e.rg.crossB;
      for (const lane of slot(e.key).inc) lane.stopBeforeEnd = cross ? CROSSWALK + 0.5 + STOP_GAP : 0.8;
    }
    if (ng.control === 'roundabout') {
      roundaboutLanes(ng, slot, lanes, connectors, connect);
      continue;
    }
    const groupOf = (key: string) => ng.signalGroups?.findIndex((g) => g.includes(key));
    for (const ei of ng.ends) {
      const inc = slot(ei.key).inc;
      if (!inc.length) continue;
      const inDir = mul(ei.dir, -1);
      for (const ej of ng.ends) {
        const out = slot(ej.key).out;
        if (!out.length) continue;
        const delta = wrapAngle(angleOf(ej.dir) - angleOf(inDir));
        let turn: Turn = Math.abs(delta) < 0.6 ? 'straight' : delta > 0 ? 'right' : 'left';
        if (ei === ej) {
          if (ng.ends.length > 1) continue;
          turn = 'uturn';
        } else if (Math.abs(delta) > 2.75) continue;
        const group = ng.control === 'signal' ? groupOf(ei.key) : undefined;
        if (turn === 'straight' || turn === 'uturn') {
          for (let k = 0; k < inc.length; k++) connect(inc[k], out[Math.min(k, out.length - 1)], nid, turn, group);
          for (let k = inc.length; k < out.length; k++) connect(inc[inc.length - 1], out[k], nid, turn, group);
        } else if (turn === 'right') connect(inc[inc.length - 1], out[out.length - 1], nid, turn, group);
        else connect(inc[0], out[0], nid, turn, group);
      }
    }
  }
  const next = new Map<string, Connector[]>();
  for (const c of connectors) {
    let l = next.get(c.from);
    if (!l) next.set(c.from, (l = []));
    l.push(c);
  }
  return { lanes, connectors, next };
}

/** Roundabout: a ring of lane segments (anticlockwise on screen) between the road attachments. */
function roundaboutLanes(
  ng: NodeGeom,
  slot: (k: string) => { inc: Lane[]; out: Lane[] },
  lanes: Map<string, Lane>,
  connectors: Connector[],
  connect: (from: Lane, to: Lane, node: string, turn: Turn) => void,
): void {
  const c: Vec = [ng.node.x, ng.node.y];
  const R = ng.node.radius ?? 16;
  const lanesN = Math.max(1, ...ng.ends.map((e) => Math.max(e.rg.road.lanesF, e.rg.road.lanesB)));
  const island = Math.max(3, R - lanesN * 4.5);
  const rr = (island + R) / 2;
  // attachment angles, sorted descending (screen anticlockwise = decreasing atan2 with y down)
  const att = ng.ends.map((e) => ({ e, a: e.angle })).sort((p, q) => q.a - p.a);
  const ring: Lane[] = [];
  for (let i = 0; i < att.length; i++) {
    const a0 = att[i].a, a1 = att[(i + 1) % att.length].a;
    let span = a0 - a1;
    if (span <= 0) span += Math.PI * 2;
    const n = Math.max(4, Math.ceil((span * rr) / 2));
    const pts: Vec[] = [];
    for (let k = 0; k <= n; k++) {
      const a = a0 - (span * k) / n;
      pts.push([c[0] + Math.cos(a) * rr, c[1] + Math.sin(a) * rr]);
    }
    const lane: Lane = {
      id: `ring:${ng.node.id}:${i}`, road: `ring:${ng.node.id}`, dir: 1, index: 0, count: 1,
      from: ng.node.id, to: ng.node.id, endKey: att[(i + 1) % att.length].e.key, line: new Polyline(pts), speed: 25 / 3.6,
    };
    if (ng.node.level) lane.elev = [1, 1];
    lanes.set(lane.id, lane);
    ring.push(lane);
  }
  for (let i = 0; i < att.length; i++) {
    const here = att[i].e;
    const enterSeg = ring[i]; // starts at this attachment
    const leaveSeg = ring[(i - 1 + ring.length) % ring.length]; // ends at this attachment
    for (const inc of slot(here.key).inc) connect(inc, enterSeg, ng.node.id, 'enter');
    for (const out of slot(here.key).out) connect(leaveSeg, out, ng.node.id, 'exit');
    connect(leaveSeg, enterSeg, ng.node.id, 'ring');
  }
  void connectors;
}

// ---------------------------------------------------------------------------------------
// decor props generated from the roads

function junctionDecor(ng: NodeGeom, decor: DecorProp[]): void {
  if (ng.control === 'roundabout' || ng.ends.length < 3) return;
  for (const e of ng.ends) {
    const r = e.rg.road;
    if (r.kind === 'alley') continue;
    const cross = e.atA ? e.rg.crossA : e.rg.crossB;
    const signal = ng.control === 'signal';
    const stop = ng.mustStop.has(e.key);
    if (!signal && !stop) continue;
    if (!(e.atA ? r.lanesB : r.lanesF)) continue; // no incoming lanes at this end
    const u = e.trim + (cross ? CROSSWALK + 0.9 : 1.2);
    const w = -(e.rg.hw + Math.min(0.9, e.rg.sw * 0.4 + 0.3));
    const { p } = endPoint(e, u, w);
    const into = right(e.dir); // from the curb toward the road centre
    if (signal) {
      decor.push({
        id: `tl:${e.key}`, type: 'traffic_light', x: p[0], y: p[1], rot: angleOf(into),
        node: ng.node.id, end: e.key, group: ng.signalGroups?.findIndex((g) => g.includes(e.key)),
      });
    } else {
      decor.push({ id: `stop:${e.key}`, type: 'stop_sign', x: p[0], y: p[1], rot: angleOf(e.dir), node: ng.node.id, end: e.key });
    }
  }
}

// (street lamps and hydrants: the generator's street furniture, blocks.ts)

/** Bounding box of a shape, cached on the object. */
export function shapeBox(s: Shape): { x0: number; y0: number; x1: number; y1: number } {
  const c = s as Shape & { _bb?: ReturnType<typeof bbox> };
  return (c._bb ??= bbox(s.pts));
}

/** Bus stops on the outer lane of longer streets (deterministic per road), shelters on the sidewalk. */
function placeBusStops(roads: Map<string, RoadGeom>, graph: LaneGraph, decor: DecorProp[], props: Prop[]): BusStop[] {
  const out: BusStop[] = [];
  // street lights and hydrants by 8 m cell, to keep stops clear of them
  const posts = new Map<number, Vec[]>();
  const cell = (x: number, y: number) => (Math.floor(x / 8) + 4096) * 8192 + Math.floor(y / 8) + 4096;
  // (and the street furniture: lamps, hydrants, trees, benches, bins in the furniture strip)
  const POSTS = new Set<Prop['type']>(['streetlight', 'hydrant', 'tree', 'palm', 'bench', 'bin', 'extra']);
  for (const d of [...decor, ...props.filter((p) => POSTS.has(p.type) && (p.type !== 'extra' || p.sp === 'newsbox' || p.sp === 'tree_grate'))])
    if (d.type !== 'traffic_light' && d.type !== 'stop_sign' && d.type !== 'bus_stop') {
      const k = cell(d.x, d.y);
      const l = posts.get(k);
      if (l) l.push([d.x, d.y]);
      else posts.set(k, [[d.x, d.y]]);
    }
  const nearPost = (q: Vec) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of posts.get(cell(q[0] + i * 8, q[1] + j * 8)) ?? []) if (dist(p, q) < 2.2) return true;
    return false;
  };
  for (const lane of graph.lanes.values()) {
    if (lane.index !== lane.count - 1 || lane.line.length < 70) continue;
    const rg = roads.get(lane.road);
    if (!rg || rg.sw < 2.5 || rg.road.kind === 'alley' || rg.road.kind === 'highway') continue;
    if ((hashStr(lane.id + 'bus') % 100) / 100 > 0.2) continue;
    // the middle of the lane's run, or a little either side where the furniture leaves a gap
    const side = rg.road.laneWidth / 2 + Math.min(rg.sw * 0.55, 2.2);
    let s = 0, p: Vec = [0, 0], t: Vec = [1, 0], q: Vec = [0, 0], found = false;
    for (const k of [0.55, 0.5, 0.6, 0.45, 0.65, 0.4, 0.7]) {
      s = lane.line.length * k;
      ({ p, t } = lane.line.at(s));
      q = add(p, mul(right(t), side));
      // (the shelter is ~4 m long)
      if (!nearPost(q) && !nearPost(add(q, mul(t, 1.6))) && !nearPost(add(q, mul(t, -1.6)))) {
        found = true;
        break;
      }
    }
    if (!found) continue;
    const id = `bus:${lane.id}`;
    decor.push({ id, type: 'bus_stop', x: q[0] - t[0] * 1.5, y: q[1] - t[1] * 1.5, rot: angleOf(t) });
    out.push({ id, lane: lane.id, s, p: q });
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// elevated roads: deck corridors, ramps, railings, embankments, pillars

function elevation(roads: Map<string, RoadGeom>, nodes: Map<string, NodeGeom>, lvl: (id: string) => number): Elevation {
  const elev: Elevation = { decks: [], discs: [], ramps: [], rails: [], embank: [], pillars: [] };
  const ground = new SegHash(48);
  const decked: RoadGeom[] = [];
  for (const rg of roads.values()) {
    const ea = lvl(rg.road.a), eb = lvl(rg.road.b);
    const { line, hw } = rg;
    const L = line.length;
    if (!ea && !eb) {
      for (let k = 1; k < line.pts.length; k++) ground.add(line.pts[k - 1], line.pts[k], hw + rg.sw + 1.5);
      continue;
    }
    if (ea && eb) {
      for (let k = 1; k < line.pts.length; k++) elev.decks.push({ a: line.pts[k - 1], b: line.pts[k], hw: hw + 0.6 });
      const s0 = rg.trimA, s1 = L - rg.trimB;
      if (s1 - s0 > 1) elev.rails.push(line.offset(hw + 0.3, s0, s1, 3), line.offset(-hw - 0.3, s0, s1, 3));
      decked.push(rg);
      continue;
    }
    // a ramp, oriented from its ground end to its deck end
    const up = eb ? line : line.reversed();
    const trimHigh = eb ? rg.trimB : rg.trimA;
    elev.ramps.push({ line: up, hw: hw + 0.6 });
    const sTop = L - trimHigh;
    if (sTop > L * RAIL_AT + 1) elev.rails.push(up.offset(hw + 0.3, L * RAIL_AT, sTop, 3), up.offset(-hw - 0.3, L * RAIL_AT, sTop, 3));
    if (sTop > L * EMBANK_AT + 1) elev.embank.push(up.strip(-hw - 0.3, hw + 0.3, L * EMBANK_AT, sTop, 4));
  }
  for (const ng of nodes.values()) {
    if (!ng.node.level || !ng.ends.length) continue;
    const c: Vec = [ng.node.x, ng.node.y];
    if (ng.control === 'roundabout') {
      const R = ng.node.radius ?? 16;
      elev.discs.push({ c, r: R + 0.8 });
      const lanes = Math.max(1, ...ng.ends.map((e) => Math.max(e.rg.road.lanesF, e.rg.road.lanesB)));
      const island = Math.max(3, R - lanes * 4.5);
      elev.rails.push([...circle(c, island, 32), circle(c, island, 32)[0]]);
      // outer railing, open where the roads join
      const gaps = ng.ends.map((e) => ({ a: e.angle, h: Math.asin(Math.min(1, (e.rg.hw + 0.8) / R)) }));
      let cur: Vec[] = [];
      const N = Math.ceil((Math.PI * 2 * R) / 3);
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        if (gaps.some((g) => Math.abs(wrapAngle(a - g.a)) < g.h)) {
          if (cur.length > 1) elev.rails.push(cur);
          cur = [];
          continue;
        }
        cur.push([c[0] + Math.cos(a) * (R + 0.3), c[1] + Math.sin(a) * (R + 0.3)]);
      }
      if (cur.length > 1) elev.rails.push(cur);
      continue;
    }
    // (capped: a shallow merge trims its roads far back, but the deck itself is only road-wide)
    const widest = Math.max(...ng.ends.map((e) => e.rg.hw));
    elev.discs.push({ c, r: Math.min(Math.max(...ng.ends.map((e) => e.trim + e.rg.hw * 0.5), 4), widest * 1.6 + 3) });
    // railings along the curb fillets between neighbouring ends
    const n = ng.ends.length;
    if (n < 2) continue;
    for (let i = 0; i < n; i++) {
      const e = ng.ends[i], f = ng.ends[(i + 1) % n];
      const Lp = endPoint(e, e.trim, e.rg.hw + 0.3), Rn = endPoint(f, f.trim, -(f.rg.hw + 0.3));
      const x = lineX(Lp.p, Lp.back, Rn.p, Rn.back);
      if (x && x.t > 0 && x.u > 0 && x.t < 60 && x.u < 60) elev.rails.push(quadBezier(Lp.p, add(Lp.p, mul(Lp.back, x.t)), Rn.p, 10));
      else elev.rails.push([Lp.p, Rn.p]);
    }
  }
  // pillars down the middle of the decks, clear of the roads underneath
  for (const rg of decked) {
    const L = rg.line.length;
    for (let s = rg.trimA + 12; s < L - rg.trimB - 12; s += 38) {
      const { p, t } = rg.line.at(s);
      const q = add(p, mul(right(t), rg.divider));
      if (!ground.hit(q, 1)) elev.pillars.push(q);
    }
  }
  return elev;
}
