/**
 * Phase 4 zones (docs/city-overhaul-plan.md, section 8): the strips of a sidewalk, and which ground
 * each kind of prop may stand on.
 *
 * A sidewalk, from the road out: the kerb (0.5 m, nothing on it), the furniture strip (lamps, trees,
 * hydrants, benches, bins, news boxes, in one line), the walk (always clear) and, where the sidewalk is
 * wide enough to leave the walk 1.6 m, a frontage strip by the buildings (café tables, planters).
 */
import type { MapData, Prop, Vec } from '../../types';
import { catmullRom, pointInPoly } from '../../geom';
import { waterTest } from '../../water';

export const KERB = 0.5;
export const WALK_MIN = 1.6;
/** The furniture strip's width on a sidewalk `sw` wide. */
export const furnitureWidth = (sw: number) => (sw < 2.5 ? 0.8 : sw < 3.5 ? 1 : sw < 4 ? 1.2 : 1.5);

export type Zone = 'water' | 'building' | 'road' | 'median' | 'kerb' | 'furniture' | 'walk' | 'frontage' | 'drive' | 'lot';

/** Which strip of a sidewalk `sw` wide lies `v` metres in from the road's edge. */
export function strip(v: number, sw: number): Zone {
  // (a hair of slack at the strip lines: a footprint sitting exactly on one is in)
  if (v < KERB - 0.05) return 'kerb';
  const f = KERB + furnitureWidth(sw);
  if (v <= f + 0.05) return 'furniture';
  return v > f + WALK_MIN ? 'frontage' : 'walk';
}

const segD = (p: Vec, a: Vec, b: Vec) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};

/** A grid of polygons or segments by 32 m cell. */
class Grid<T> {
  private m = new Map<number, T[]>();
  private k = (x: number, y: number) => (Math.floor(x / 32) + 4096) * 8192 + Math.floor(y / 32) + 4096;
  add(v: T, x0: number, y0: number, x1: number, y1: number) {
    for (let x = Math.floor(x0 / 32); x <= Math.floor(x1 / 32); x++)
      for (let y = Math.floor(y0 / 32); y <= Math.floor(y1 / 32); y++) {
        const key = (x + 4096) * 8192 + y + 4096;
        const l = this.m.get(key);
        if (l) l.push(v);
        else this.m.set(key, [v]);
      }
  }
  at(p: Vec): T[] {
    return this.m.get(this.k(p[0], p[1])) ?? [];
  }
}

/** Tells the zone under any point of the map. */
export function zoneMap(data: MapData): (p: Vec) => Zone {
  const wet = waterTest(data);
  const lvl = new Map(data.nodes.map((n) => [n.id, n.level ?? 0]));
  const pos = new Map(data.nodes.map((n) => [n.id, [n.x, n.y] as Vec]));
  const segs = new Grid<{ a: Vec; b: Vec; cw: number; sw: number; med: number }>();
  // decks and ramps: the ground under them is free, but over water they're bridges (no boat under them)
  const decks = new Grid<{ a: Vec; b: Vec; reach: number }>();
  for (const r of data.roads) {
    if (lvl.get(r.a) || lvl.get(r.b)) {
      // (smoothed as the generator and the renderer smooth them)
    const pts = catmullRom([pos.get(r.a)!, ...(r.points ?? []), pos.get(r.b)!], 3);
      const reach = (r.lanesF + r.lanesB) * r.laneWidth / 2 + (r.median ?? 0) / 2 + r.sidewalk;
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1];
        decks.add({ a, b, reach }, Math.min(a[0], b[0]) - reach, Math.min(a[1], b[1]) - reach, Math.max(a[0], b[0]) + reach, Math.max(a[1], b[1]) + reach);
      }
      continue;
    }
    // (smoothed as the generator and the renderer smooth them)
    const pts = catmullRom([pos.get(r.a)!, ...(r.points ?? []), pos.get(r.b)!], 3);
    const cw = (r.lanesF + r.lanesB) * r.laneWidth / 2 + (r.median ?? 0) / 2;
    const reach = cw + r.sidewalk;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      segs.add({ a, b, cw, sw: r.sidewalk, med: (r.median ?? 0) / 2 }, Math.min(a[0], b[0]) - reach, Math.min(a[1], b[1]) - reach, Math.max(a[0], b[0]) + reach, Math.max(a[1], b[1]) + reach);
    }
  }
  const box = (P: Vec[]) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of P) {
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    return [x0, y0, x1, y1] as const;
  };
  const blds = new Grid<Vec[]>();
  for (const b of data.buildings) blds.add(b.poly, ...box(b.poly));
  const aprons = new Grid<Vec[]>();
  for (const l of data.lots) if (l.kind === 'apron') aprons.add(l.poly, ...box(l.poly));
  return (p: Vec): Zone => {
    if (blds.at(p).some((P) => pointInPoly(p, P))) return 'building';
    // (over water, any road's width with its sidewalks is a bridge: road)
    if (wet(p)) return segs.at(p).some((s) => segD(p, s.a, s.b) < s.cw + s.sw) || decks.at(p).some((s) => segD(p, s.a, s.b) < s.reach) ? 'road' : 'water';
    // (the nearest piece decides road or median: a neighbouring piece of the same curve can be nearer the lanes)
    let best: Zone | null = null, bestV = Infinity, near = Infinity, nearS: { cw: number; med: number } | null = null;
    for (const s of segs.at(p)) {
      const d = segD(p, s.a, s.b);
      if (d < near) {
        near = d;
        nearS = s;
      }
      const v = d - s.cw;
      if (v < s.sw && v < bestV) {
        bestV = v;
        best = strip(v, s.sw);
      }
    }
    if (nearS && near < nearS.cw) return near < nearS.med ? 'median' : 'road';
    if (aprons.at(p).some((P) => pointInPoly(p, P))) return 'drive';
    return best ?? 'lot';
  };
}

/** The key a prop is ruled by: its type, or 'extra:<sprite>'. */
export const propKey = (p: Prop) => (p.type === 'extra' || p.type === 'decal' ? `${p.type}:${p.sp ?? ''}` : p.type);

// --- where each kind of prop may stand ------------------------------------------------------------

type Rule = { z: Zone[]; r?: number };
const LOT: Zone[] = ['lot'];
const YARD: Zone[] = ['lot', 'drive'];
const STREET: Zone[] = ['furniture', 'lot'];
const FRONT: Zone[] = ['frontage', 'lot'];
const FLAT: Zone[] = ['lot', 'drive', 'walk', 'frontage', 'furniture'];
/** Overhead or hung on a wall: anywhere but the road and open water. */
const OVER: Zone[] = ['lot', 'drive', 'walk', 'frontage', 'furniture', 'kerb', 'building'];
const WET: Zone[] = ['water'];
/**
 * One line per kind (its type, or 'extra:<sprite>' / 'decal:<sprite>'): the zones it may stand in and
 * the reach of its footprint round its centre (the centre alone when left out). Kinds not listed stand
 * on lots and drives, centre only. Decals are flat and never checked.
 */
export const RULES: Record<string, Rule> = {
  // street furniture: one line in the furniture strip (or in a lot: parks, plazas, car parks)
  streetlight: { z: [...STREET, 'median'] },
  hydrant: { z: STREET, r: 0.3 },
  bin: { z: STREET, r: 0.3 },
  bench: { z: [...STREET, 'frontage'], r: 0.35 },
  'extra:newsbox': { z: STREET, r: 0.3 },
  'extra:tree_grate': { z: STREET, r: 0.4 },
  'extra:mailbox_kiosk': { z: STREET },
  mailbox: { z: STREET },
  power_pole: { z: STREET },
  parking_light: { z: STREET },
  // trees by the trunk: lots, the furniture strip, medians
  tree: { z: [...STREET, 'median'] },
  palm: { z: [...STREET, 'median'] },
  bush: { z: [...STREET, 'median'] },
  mangrove: { z: LOT },
  // the frontage: café tables, planters, racks, valets (or a forecourt in the lot)
  cafe_set: { z: FRONT, r: 0.6 },
  planter: { z: FRONT, r: 0.5 },
  bike_rack: { z: [...FRONT, 'furniture'], r: 0.4 },
  'extra:planter': { z: FRONT, r: 0.5 },
  'extra:potted_palm': { z: FRONT },
  'extra:valet_stand': { z: [...FRONT, 'drive'] },
  'extra:dining_terrace': { z: FRONT, r: 1.8 },
  // overhead and wall-hung
  'extra:awning_red': { z: OVER },
  'extra:awning_green': { z: OVER },
  'extra:awning_blue': { z: OVER },
  'extra:awning_coral': { z: OVER },
  'extra:drive_canopy': { z: OVER },
  'extra:jet_bridge': { z: OVER },
  'extra:crane': { z: [...OVER, 'water'] },
  // flat things you walk over
  'extra:stepping_stone': { z: FLAT },
  'extra:stepping_stone_b': { z: FLAT },
  'extra:gate_walk': { z: FLAT },
  'extra:gate_drive': { z: FLAT },
  'extra:bollard': { z: [...FLAT, 'kerb', 'water'] },
  // cars on lots and drives (the road is for driving)
  parked_car: { z: YARD },
  // yard things clear of pools and buildings, by their reach
  trampoline: { z: LOT, r: 1.8 },
  shed: { z: LOT, r: 1.2 },
  'extra:playset': { z: LOT, r: 2.4 },
  'extra:volleyball': { z: LOT, r: 4 },
  'extra:dog_run': { z: LOT, r: 2.4 },
  'extra:bbq_pavilion': { z: LOT, r: 1.8 },
  'extra:dumpster_enclosure': { z: YARD, r: 1.2 },
  'extra:lounger_pair': { z: LOT, r: 0.5 },
  umbrella: { z: LOT, r: 0.5 },
  ...Object.fromEntries(['sandbox', 'hot_tub', 'fire_pit', 'hammock', 'raised_beds', 'birdbath', 'koi_pond', 'outdoor_kitchen', 'golf_cart', 'outdoor_sofa', 'pergola', 'shade_sail', 'cabana'].map((k) => [`extra:${k}`, { z: LOT, r: 0.8 }])),
  // the water's own
  'extra:buoy': { z: WET },
  'extra:channel_marker': { z: WET },
  'extra:boat_lift': { z: WET },
  'extra:boat_pontoon': { z: WET },
  'extra:stilt_cabin': { z: WET },
  'extra:pier_end': { z: WET },
  'extra:cruise_ship': { z: WET },
  // (boats up on stands in a boatyard are dry)
  'extra:boat_console': { z: [...WET, 'lot'] },
  'extra:boat_sail': { z: [...WET, 'lot'] },
  'extra:boat_cruiser': { z: [...WET, 'lot'] },
  'extra:kayak_single': { z: [...WET, 'lot'] },
  'extra:piling': { z: [...WET, 'lot'] },
  'extra:pier_stucco': { z: [...WET, 'lot'] },
  'extra:pier_coral': { z: [...WET, 'lot'] },
  road_closed: { z: [...YARD, 'road'] },
};
const DEFAULT: Rule = { z: YARD };
/** Moored boats: the hull's half-length (the hull must lie in open water, clear of roads and bridges). */
const HULL: Record<string, number> = { speedboat: 3.6, jetski: 1.6, fishing: 6, yacht: 9, tug: 5.5, ferry: 16, cargo: 40 };

/** Where the prop stands that it may not (its centre, or the first point of its footprint that is wrong), or null where all is well. */
export function misplaced(p: Prop, zoneAt: (q: Vec) => Zone): Zone | null {
  if (p.type === 'decal') return null;
  const c = zoneAt([p.x, p.y]);
  if (p.type === 'boat') {
    // (open water all round, half the hull's length out: clear of quays, roads and bridges)
    if (c !== 'water') return c;
    const R = (HULL[p.variant ?? 'speedboat'] ?? 4) * 0.5;
    for (let k = 0; k < 8; k++) {
      const z = zoneAt([p.x + Math.cos(k * 0.785) * R, p.y + Math.sin(k * 0.785) * R]);
      if (z !== 'water' && z !== 'lot' && z !== 'building' && z !== 'drive') return z;
    }
    return null;
  }
  const rule = RULES[propKey(p)] ?? DEFAULT;
  if (!rule.z.includes(c)) return c;
  const r = rule.r;
  if (!r) return null;
  for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
    const z = zoneAt([p.x + dx, p.y + dy]);
    if (!rule.z.includes(z)) return z;
  }
  return null;
}
export const allowed = (p: Prop, zoneAt: (q: Vec) => Zone) => misplaced(p, zoneAt) === null;

/**
 * The last pass (Phase 4.4): every prop not standing where its rule allows is removed. Returns what was
 * removed, by kind, with up to 25 places each (the report: a high count means a rule upstream needs fixing).
 */
export function zonePass(data: MapData): Record<string, Vec[]> {
  const zoneAt = zoneMap(data);
  const out: Record<string, Vec[]> = {};
  data.props = data.props.filter((p) => {
    const z = misplaced(p, zoneAt);
    if (!z) return true;
    const l = (out[`${propKey(p)} in ${z}`] ??= []);
    l.push([Math.round(p.x), Math.round(p.y)]);
    return false;
  });
  return out;
}
