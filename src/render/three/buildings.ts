/**
 * Buildings from their footprints (phases 4 and 4b of docs/lowpoly-plan.md): walls split into
 * floors and bays with recessed windows and doors, shopfronts, awnings, sign boards, balconies,
 * hip and gable roofs on houses, parapets and roof clutter on flat roofs, glass bands and setbacks
 * on towers; then trim (sills, ledges, cornices, plinths, steps), wall clutter (AC units, pipes,
 * lamps, porches), a recipe per district and soft shading in corners. Runs in a worker
 * (bworker.ts); no three.js here.
 *
 * Windows go into a separate `glass` soup whose vertex colour is the window's colour at night
 * (lit or dark); by day the glass shader paints them all glass blue.
 */
import type { Building } from '../../map/types';
import { Geo, shade, type Arrays, type RGB } from './geo';
import { pal } from './palette';

const FH = 3.2;

export interface SignQuad {
  /** Four corners [x, height, y] ×4: bottom-left, bottom-right, top-right, top-left seen from the street. */
  pts: number[];
  text: string;
  /** Board colour (sRGB hex). */
  bg: number;
}

export interface ChunkBuildings {
  solid: Arrays;
  glass: Arrays;
  /** Per building: id, first vertex and count in solid, then in glass. */
  ranges: [string, number, number, number, number][];
  signs: SignQuad[];
}

/** A district's building recipe (from the nearest map label). */
export type Style = 'base' | 'deco' | 'colonial' | 'downtown' | 'industrial' | 'suburb' | 'resort';

const DISTRICT: Record<string, Style> = {
  'Deco Beach': 'deco',
  'Calle Vieja': 'colonial',
  Downtown: 'downtown',
  'Financial District': 'downtown',
  Midtown: 'downtown',
  'Warehouse Row': 'industrial',
  'Rail Yards': 'industrial',
  'South Works': 'industrial',
  'Coral Gardens': 'suburb',
  'Mango Grove': 'suburb',
  'Bayside Estates': 'suburb',
  Sawgrass: 'suburb',
  Sunridge: 'suburb',
  'Willow Park': 'suburb',
  'Cypress Hills': 'suburb',
  Westside: 'suburb',
  Northside: 'suburb',
  Uptown: 'suburb',
  'Resort Strip': 'resort',
  'Condo Row': 'resort',
};

/** The style of the district a point is in (nearest label within 900 m). */
function kindOf(b: Building, floors: number) {
  return b.type === 'house' ? 'house' : floors >= 10 ? 'tower' : b.type === 'apartment' || b.type === 'motel' ? 'apt' : SHOP.has(b.type) ? 'shop' : FOOD.has(b.type) ? 'food' : WORK.has(b.type) ? 'work' : 'office';
}

/** Ground floor height and the height of the other floors. */
function storeys(k: ReturnType<typeof kindOf>, floors: number): [number, number] {
  const fh = k === 'house' ? 3 : FH;
  const g0 = k === 'house' ? 3 : k === 'shop' || k === 'food' || k === 'office' || k === 'tower' ? 4.2 : k === 'work' ? (floors === 1 ? 5.5 : 4.5) : FH;
  return [g0, fh];
}

/** Height of a building's floor `level` (0 = ground; its floor count = the roof), as the 3D building is drawn. */
export function levelHeight(b: Building, level: number): number {
  const floors = Math.max(1, b.floors || 1);
  if (level <= 0) return 0;
  const [g0, fh] = storeys(kindOf(b, floors), floors);
  return g0 + (Math.min(level, floors) - 1) * fh;
}

export function styleAt(labels: { name: string; x: number; y: number }[], x: number, y: number): Style {
  let best: Style = 'base', bd = 900 * 900;
  for (const l of labels) {
    const d = (l.x - x) ** 2 + (l.y - y) ** 2;
    if (d < bd) (bd = d), (best = DISTRICT[l.name] ?? 'base');
  }
  return best;
}

type Kind = 'house' | 'apt' | 'shop' | 'food' | 'work' | 'office' | 'tower';

const SHOP = new Set(['store', 'minimarket', 'gunshop', 'gas_store', 'pharmacy', 'laundromat', 'barber', 'jewelry', 'electronics', 'bank', 'clinic', 'gym', 'police', 'mall']);
const FOOD = new Set(['restaurant', 'fastfood', 'bar', 'nightclub']);
const WORK = new Set(['workshop', 'garage', 'warehouse']);
const SIGN: Record<string, string> = {
  store: 'Store', minimarket: 'Mini Mart', gunshop: 'Guns', gas_store: 'Gas & Go', pharmacy: 'Pharmacy', laundromat: 'Laundromat',
  barber: 'Barber', jewelry: 'Jewelry', electronics: 'Electronics', bank: 'Bank', clinic: 'Clinic', gym: 'Gym', police: 'Police',
  mall: 'Mall', restaurant: 'Restaurant', fastfood: 'Burgers', bar: 'Bar', nightclub: 'Club', hotel: 'Hotel', motel: 'Motel',
};

const WALLS: Record<Kind, string[]> = {
  house: ['stucco_white', 'stucco_cream', 'stucco_sand', 'stucco_peach', 'stucco_salmon', 'stucco_pink', 'stucco_mint', 'stucco_sky', 'stucco_butter', 'stucco_lilac'],
  apt: ['stucco_white', 'stucco_cream', 'stucco_coral', 'stucco_seafoam', 'stucco_teal', 'stucco_sky', 'stucco_peach', 'stucco_sand', 'concrete'],
  shop: ['stucco_white', 'stucco_cream', 'stucco_sand', 'stucco_sky', 'stucco_mint', 'stucco_grey', 'stucco_butter'],
  food: ['stucco_coral', 'stucco_teal', 'stucco_butter', 'stucco_pink', 'stucco_mint', 'stucco_lime', 'stucco_salmon'],
  work: ['cladding_blue', 'cladding_green', 'cladding_cream', 'cladding_red', 'concrete', 'metal'],
  office: ['concrete', 'stucco_grey', 'stucco_white', 'cladding_cream'],
  tower: ['concrete', 'stucco_grey', 'cladding_blue', 'stucco_white', 'concrete_dark'],
};
const DECO_WALLS = ['stucco_pink', 'stucco_mint', 'stucco_sky', 'stucco_butter', 'stucco_lilac', 'stucco_peach', 'stucco_seafoam', 'stucco_white'];
const COLONIAL_WALLS = ['stucco_butter', 'stucco_coral', 'stucco_sky', 'stucco_seafoam', 'stucco_peach', 'stucco_salmon', 'stucco_teal', 'stucco_cream', 'stucco_lime'];
const BRICK_WALLS = ['brick', 'brick_dark', 'brick', 'cladding_blue', 'cladding_cream', 'concrete'];
const SHUTTERS = ['door_teal', 'door_wood', 'door_red', 'cladding_green', 'trim_white'];
const AWNINGS = ['canvas_coral', 'canvas_blue', 'canvas_green', 'canvas_red', 'canvas_white'];
const BOARDS = [0x2e3d5c, 0xb8383a, 0x3a6ab0, 0x2a2a2e, 0x4a8a5a, 0xe8c040, 0x7a5aa8, 0xf0eee8];
const DARK: RGB = { r: 0.012, g: 0.014, b: 0.018 };
const LIT = ['window_warm', 'window_warm', 'window_cool', 'window_tv'];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function rng(seed: number): () => number {
  let a = seed || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mix(a: RGB, b: RGB, k: number): RGB {
  return { r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k };
}

type P = [number, number];

function area(poly: P[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

function inside(poly: P[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

function norm(x: number, y: number): P {
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
}

/** The polygon moved inward by d (mitred corners); null if it folds over. */
function inset(poly: P[], d: number): P[] | null {
  const n = poly.length, A = area(poly), sg = A > 0 ? 1 : -1;
  const out: P[] = [];
  for (let i = 0; i < n; i++) {
    const a = poly[(i + n - 1) % n], p = poly[i], b = poly[(i + 1) % n];
    const u1 = norm(p[0] - a[0], p[1] - a[1]), u2 = norm(b[0] - p[0], b[1] - p[1]);
    const n1: P = [-u1[1] * sg, u1[0] * sg], n2: P = [-u2[1] * sg, u2[0] * sg];
    const m: P = [n1[0] + n2[0], n1[1] + n2[1]];
    const ml = Math.hypot(m[0], m[1]);
    if (ml < 1e-6) return null;
    const k = d / Math.max(0.25, (m[0] / ml) * n2[0] + (m[1] / ml) * n2[1]);
    out.push([p[0] + (m[0] / ml) * k, p[1] + (m[1] / ml) * k]);
  }
  const B = area(out);
  return Math.sign(B) === Math.sign(A) && Math.abs(B) > Math.abs(A) * 0.15 ? out : null;
}

interface Edge {
  i: number;
  a: P;
  u: P;
  /** Outward normal. */
  n: P;
  L: number;
}

function edges(poly: P[]): Edge[] {
  const sg = area(poly) > 0 ? 1 : -1;
  return poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const u = norm(b[0] - a[0], b[1] - a[1]);
    return { i, a, u, n: [u[1] * sg, -u[0] * sg] as P, L };
  });
}

/** A point on an edge's face: s along it, h up, d out from the wall. */
function at(e: Edge, s: number, h: number, d = 0): number[] {
  return [e.a[0] + e.u[0] * s + e.n[0] * d, h, e.a[1] + e.u[1] * s + e.n[1] * d];
}

/** Whether the corner at vertex i bulges out. */
function convex(poly: P[], i: number): boolean {
  const n = poly.length, a = poly[(i + n - 1) % n], p = poly[i], b = poly[(i + 1) % n];
  const c = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
  return c * Math.sign(area(poly)) > 0;
}

interface Ent {
  edge: number;
  t: number;
  kind: 'front' | 'back' | 'service' | 'garage';
  width?: number;
}

/** Rounds the chosen corners (Art Deco), moving the entrances onto the new edges. */
function roundCorners(poly: P[], ents: Ent[], corners: Set<number>, r: number): { poly: P[]; ents: Ent[] } {
  const n = poly.length;
  const out: P[] = [], last: number[] = [];
  for (let k = 0; k < n; k++) {
    const v = poly[k];
    if (corners.has(k)) {
      const a = poly[(k + n - 1) % n], b = poly[(k + 1) % n];
      const up = norm(v[0] - a[0], v[1] - a[1]), un = norm(b[0] - v[0], b[1] - v[1]);
      const pa: P = [v[0] - up[0] * r, v[1] - up[1] * r], pb: P = [v[0] + un[0] * r, v[1] + un[1] * r];
      out.push(pa);
      for (const t of [0.25, 0.5, 0.75]) {
        const w0 = (1 - t) * (1 - t), w1 = 2 * t * (1 - t), w2 = t * t;
        out.push([pa[0] * w0 + v[0] * w1 + pb[0] * w2, pa[1] * w0 + v[1] * w1 + pb[1] * w2]);
      }
      out.push(pb);
    } else out.push(v);
    last[k] = out.length - 1;
  }
  const moved = ents.map((en) => {
    const j = en.edge, a = poly[j], b = poly[(j + 1) % n];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const s0 = corners.has(j) ? r : 0, s1 = corners.has((j + 1) % n) ? r : 0;
    const t = Math.min(0.92, Math.max(0.08, (en.t * L - s0) / Math.max(0.1, L - s0 - s1)));
    return { ...en, edge: last[j], t };
  });
  return { poly: out, ents: moved };
}

interface Opening {
  s0: number;
  s1: number;
  b0: number;
  b1: number;
  depth: number;
  /** Fill: a solid colour (doors), or glass with this night colour. */
  fill?: RGB;
  night?: RGB;
  /** Glass split into this many panes, each lit on its own, with mullions between. */
  panes?: number;
  /** An ordinary window (gets a sill, shutters, an AC unit…). */
  win?: boolean;
  door?: 'front' | 'back' | 'service' | 'garage';
}

interface Section {
  poly: P[];
  f0: number;
  f1: number;
}

class B {
  readonly r: () => number;
  readonly kind: Kind;
  readonly style: Style;
  readonly wall: RGB;
  readonly trim: RGB;
  readonly frame: RGB;
  poly: P[];
  ents: Ent[];
  readonly floors: number;
  /** Ground floor height. */
  readonly g0: number;
  /** Other floors. */
  readonly fh: number;
  /** Share of lit panes at night. */
  lit = 0.5;
  private ribbed = false;
  private shutter?: RGB;
  private modern = false;
  /** Front edge index (after rounding). */
  private frontEdge = 0;
  private arcade = false;
  private solidStart = 0;

  constructor(
    readonly b: Building,
    readonly solid: Geo,
    readonly glass: Geo,
    readonly signs: SignQuad[],
    style: Style,
    readonly detail: boolean,
  ) {
    this.r = rng(hash(b.id));
    this.floors = Math.max(1, b.floors || 1);
    this.kind = kindOf(b, this.floors);
    this.style = detail ? style : 'base';
    const k = this.kind, st = this.style;
    let set = WALLS[k];
    if (st === 'deco' && k !== 'work' && k !== 'tower') set = DECO_WALLS;
    else if (st === 'colonial' && k !== 'work' && k !== 'tower') set = COLONIAL_WALLS;
    else if (detail && k === 'work' && (st === 'industrial' || hash(b.id + 'i') % 3 === 0)) set = BRICK_WALLS;
    const wname = set[hash(b.id + 'w') % set.length];
    let wall = pal(wname);
    if (st === 'colonial') wall = mix(wall, pal('stucco_sand'), 0.22);
    if (detail) {
      // a little colour shift per building, so a street of one type is never copy-pasted
      const j = () => 1 + (this.r() - 0.5) * 0.09;
      wall = { r: wall.r * j(), g: wall.g * j(), b: wall.b * j() };
    }
    this.wall = wall;
    this.ribbed = detail && k === 'work' && /cladding|metal/.test(wname);
    this.trim = st === 'deco' || k === 'house' || k === 'apt' || st === 'colonial' ? pal(st === 'colonial' ? 'stucco_cream' : 'trim_white') : shade(wall, 0.82);
    this.frame = k === 'house' || k === 'apt' || st === 'colonial' || st === 'deco' ? pal('trim_white') : pal('frame_dark');
    this.poly = b.poly.map((p) => [p[0], p[1]] as P);
    this.ents = b.entrances.map((e) => ({ ...e }));
    [this.g0, this.fh] = storeys(k, this.floors);
    if (detail) {
      const sh = st === 'colonial' ? 0.75 : k === 'house' ? (st === 'suburb' ? 0.3 : 0.18) : 0;
      if (this.r() < sh) this.shutter = pal(SHUTTERS[hash(b.id + 'sh') % SHUTTERS.length]);
      this.modern = k === 'house' && (st === 'suburb' || st === 'base' || st === 'resort') && this.r() < 0.13;
    }
    const longest = (p: P[]) => edges(p).reduce((a, e) => (e.L > a.L ? e : a)).i;
    this.frontEdge = this.ents.find((en) => en.kind === 'front')?.edge ?? longest(this.poly);
    // Art Deco: round the corners at the ends of the street front
    if (detail && st === 'deco' && k !== 'house' && k !== 'work') {
      const es = edges(this.poly);
      const n = this.poly.length, fe = this.frontEdge;
      const cs = new Set<number>();
      for (const c of [fe, (fe + 1) % n]) if (convex(this.poly, c) && Math.min(es[(c + n - 1) % n].L, es[c].L) > 7) cs.add(c);
      if (cs.size) {
        const rad = Math.min(4, ...[...cs].map((c) => Math.min(es[(c + n - 1) % n].L, es[c].L) / 3.2));
        const out = roundCorners(this.poly, this.ents, cs, rad);
        this.poly = out.poly;
        this.ents = out.ents;
        this.frontEdge = this.ents.find((en) => en.kind === 'front')?.edge ?? longest(this.poly);
      }
    }
    this.arcade = detail && st === 'colonial' && (k === 'shop' || k === 'food' || k === 'apt' || k === 'office') && this.floors >= 2 && edges(this.poly)[this.frontEdge].L >= 8;
  }

  /** Height of the top of floor f (0 = ground floor). */
  top(f: number): number {
    return this.g0 + f * this.fh;
  }

  get height(): number {
    return this.top(this.floors - 1);
  }

  night(p: number): RGB {
    return this.r() < p ? pal(LIT[Math.floor(this.r() * LIT.length)]) : DARK;
  }

  begin(): this {
    this.solidStart = this.solid.count;
    return this;
  }

  // --- small pieces ------------------------------------------------------------------------------

  /** A box in an edge's frame: s along it, d out from the wall, z up. */
  slab(e: Edge, s0: number, s1: number, d0: number, d1: number, z0: number, z1: number, col: RGB, side = shade(col, 0.88)): void {
    const pts = [at(e, s0, 0, d0), at(e, s1, 0, d0), at(e, s1, 0, d1), at(e, s0, 0, d1)].flatMap((p) => [p[0], p[2]]);
    this.solid.prism(pts, z0, z1, col, side);
  }

  /** A post at a point in an edge's frame. */
  post(e: Edge, s: number, d: number, z0: number, z1: number, rad: number, col: RGB): void {
    const p = at(e, s, 0, d);
    this.solid.column(p[0], p[2], rad, z0, z1 - z0, col, 4);
  }

  // --- walls -------------------------------------------------------------------------------------

  /** One floor of one edge, with its openings cut out and recessed; `off` moves the wall out (+) or in (−). */
  face(e: Edge, h0: number, h1: number, ops: Opening[], col = this.wall, off = 0): void {
    const g = this.solid;
    const ribbed = this.ribbed && col === this.wall;
    const dark = shade(col, 0.9);
    const strip = (s0: number, s1: number, z0: number, z1: number) => {
      if (s1 - s0 < 1e-3 || z1 - z0 < 1e-3) return;
      if (!ribbed) {
        g.quad(at(e, s0, z0, off), at(e, s1, z0, off), at(e, s1, z1, off), at(e, s0, z1, off), col);
        return;
      }
      // ribbed cladding: stripes 0.9 m wide in two shades
      const W = 0.9;
      for (let s = s0; s < s1 - 1e-3; ) {
        const k = Math.floor(s / W + 1e-6);
        const nx = Math.min(s1, (k + 1) * W);
        g.quad(at(e, s, z0, off), at(e, nx, z0, off), at(e, nx, z1, off), at(e, s, z1, off), k % 2 ? dark : col);
        s = nx;
      }
    };
    ops.sort((a, b) => a.s0 - b.s0);
    let cur = 0;
    for (const o of ops) {
      strip(cur, o.s0, h0, h1);
      strip(o.s0, o.s1, h0, o.b0);
      strip(o.s0, o.s1, o.b1, h1);
      cur = o.s1;
      const d = off - o.depth;
      const rv = this.frame;
      g.quad(at(e, o.s0, o.b0, off), at(e, o.s0, o.b0, d), at(e, o.s0, o.b1, d), at(e, o.s0, o.b1, off), rv);
      g.quad(at(e, o.s1, o.b0, d), at(e, o.s1, o.b0, off), at(e, o.s1, o.b1, off), at(e, o.s1, o.b1, d), rv);
      g.quad(at(e, o.s0, o.b0, d), at(e, o.s0, o.b0, off), at(e, o.s1, o.b0, off), at(e, o.s1, o.b0, d), rv);
      g.quad(at(e, o.s0, o.b1, off), at(e, o.s0, o.b1, d), at(e, o.s1, o.b1, d), at(e, o.s1, o.b1, off), rv);
      const q = [at(e, o.s0, o.b0, d), at(e, o.s1, o.b0, d), at(e, o.s1, o.b1, d), at(e, o.s0, o.b1, d)] as const;
      if (o.fill) g.quad(q[0], q[1], q[2], q[3], o.fill);
      else if (o.panes && o.panes > 1) {
        const w = (o.s1 - o.s0) / o.panes;
        for (let k = 0; k < o.panes; k++) {
          const a = o.s0 + k * w, b = a + w;
          this.glass.quad(at(e, a, o.b0, d), at(e, b, o.b0, d), at(e, b, o.b1, d), at(e, a, o.b1, d), this.night(this.lit));
          if (k) g.quad(at(e, a - 0.06, o.b0, d + 0.05), at(e, a + 0.06, o.b0, d + 0.05), at(e, a + 0.06, o.b1, d + 0.05), at(e, a - 0.06, o.b1, d + 0.05), this.frame);
        }
      } else this.glass.quad(q[0], q[1], q[2], q[3], o.night ?? DARK);
      if (o.win) this.dressWindow(e, o, off);
    }
    strip(cur, e.L, h0, h1);
  }

  /** Sill, shutters, an eyebrow, sometimes an AC unit or an iron balcony. */
  dressWindow(e: Edge, o: Opening, off: number): void {
    if (!this.detail) return;
    const st = this.style, k = this.kind;
    const w = o.s1 - o.s0;
    this.slab(e, o.s0 - 0.1, o.s1 + 0.1, off, off + 0.13, o.b0 - 0.09, o.b0, this.trim);
    if (st === 'deco') this.slab(e, o.s0 - 0.18, o.s1 + 0.18, off, off + 0.38, o.b1 + 0.08, o.b1 + 0.17, this.trim);
    else if (st === 'colonial' || (k === 'apt' && hash(this.b.id + 'h') % 2 === 0)) this.slab(e, o.s0 - 0.12, o.s1 + 0.12, off, off + 0.1, o.b1 + 0.05, o.b1 + 0.2, this.trim);
    if (this.shutter && o.b1 - o.b0 > 0.9) {
      const sw = Math.min(0.55, w / 2);
      this.slab(e, o.s0 - sw - 0.04, o.s0 - 0.04, off, off + 0.05, o.b0, o.b1, this.shutter);
      this.slab(e, o.s1 + 0.04, o.s1 + sw + 0.04, off, off + 0.05, o.b0, o.b1, this.shutter);
    }
    const upper = o.b0 > this.g0;
    if (upper && st === 'colonial' && this.r() < 0.45) {
      // a small iron balcony under the window
      const h = o.b0 - 0.1;
      this.slab(e, o.s0 - 0.25, o.s1 + 0.25, off, off + 0.65, h - 0.12, h, this.trim);
      const rail = pal('metal_dark');
      this.solid.quad(at(e, o.s0 - 0.25, h, off + 0.65), at(e, o.s1 + 0.25, h, off + 0.65), at(e, o.s1 + 0.25, h + 0.9, off + 0.65), at(e, o.s0 - 0.25, h + 0.9, off + 0.65), rail);
      return;
    }
    if (upper && (k === 'apt' || k === 'office' || k === 'shop' || k === 'food' || st === 'colonial') && this.r() < 0.13) {
      const c = (o.s0 + o.s1) / 2;
      this.slab(e, c - 0.38, c + 0.38, off, off + 0.45, o.b0 - 0.65, o.b0 - 0.15, pal('metal'), pal('metal_dark'));
    }
  }

  /** Evenly spaced windows on a floor, skipping spans already taken. */
  windows(e: Edge, h0: number, bay: number, wFrac: number, wMax: number, sill: number, wh: number, skip: number, lit: number, taken: [number, number][] = []): Opening[] {
    const out: Opening[] = [];
    if (e.L < 1.4) return out;
    const nb = Math.max(1, Math.floor(e.L / bay));
    const bw = e.L / nb;
    for (let k = 0; k < nb; k++) {
      const c = (k + 0.5) * bw, w = Math.min(bw * wFrac, wMax);
      const s0 = c - w / 2, s1 = c + w / 2;
      if (taken.some(([a, b]) => s1 > a - 0.3 && s0 < b + 0.3)) continue;
      if (this.r() < skip) continue;
      out.push({ s0, s1, b0: h0 + sill, b1: h0 + sill + wh, depth: 0.14, night: this.night(lit), win: true });
    }
    return out;
  }

  doors(e: Edge): { ops: Opening[]; spans: [number, number][] } {
    const ops: Opening[] = [];
    const spans: [number, number][] = [];
    for (const en of this.ents) {
      if (en.edge !== e.i) continue;
      const garage = en.kind === 'garage';
      const work = this.kind === 'work';
      const shopish = this.kind === 'shop' || this.kind === 'food' || this.kind === 'office' || this.kind === 'tower';
      const w = en.width ?? (garage ? (work ? 4 : 2.7) : work && en.kind === 'service' ? 3.6 : shopish && en.kind === 'front' ? 1.8 : 1);
      const h = garage || (work && en.kind === 'service') ? (work ? 3.8 : 2.4) : shopish ? 2.6 : 2.15;
      const c = Math.min(Math.max(en.t * e.L, w / 2 + 0.15), e.L - w / 2 - 0.15);
      if (e.L < w + 0.3) continue;
      const fill = garage || (work && en.kind === 'service') ? pal(work ? 'roller_door' : 'garage_door') : shopish ? undefined : pal(['door_wood', 'door_teal', 'door_red', 'door_wood'][hash(this.b.id + 'd') % 4]);
      ops.push({ s0: c - w / 2, s1: c + w / 2, b0: 0, b1: h, depth: 0.35, fill, night: shopish ? pal('shop_lit') : undefined, door: en.kind });
      spans.push([c - w / 2, c + w / 2]);
    }
    return { ops, spans };
  }

  /** Steps, a canopy, lamps, a porch, a loading dock or bins in front of each door. */
  dressDoors(e: Edge, ops: Opening[], off: number): void {
    if (!this.detail) return;
    const k = this.kind, st = this.style;
    for (const o of ops) {
      if (!o.door || o.door === 'garage') continue;
      const c = (o.s0 + o.s1) / 2, w = o.s1 - o.s0;
      if (k === 'work' && o.door === 'service') {
        if (st === 'industrial' || this.r() < 0.4) {
          this.slab(e, o.s0 - 1.4, o.s1 + 1.4, off, off + 2.4, 0, 1.15, pal('concrete'), pal('concrete_dark'));
          for (const s of [o.s0 - 0.2, o.s1 + 0.2]) this.slab(e, s - 0.15, s + 0.15, off + 2.4, off + 2.55, 0.5, 1.1, pal('rubber'));
        }
        continue;
      }
      if (o.door === 'service' || o.door === 'back') {
        if ((k === 'shop' || k === 'food') && o.s1 + 2.2 < e.L) {
          this.slab(e, o.s1 + 0.4, o.s1 + 1.2, off, off + 0.7, 0, 1.1, pal(this.r() < 0.5 ? 'prop_green' : 'prop_dark'));
          if (this.r() < 0.6) this.slab(e, o.s1 + 1.4, o.s1 + 2.1, off, off + 0.7, 0, 0.7, pal('wood'));
        }
        continue;
      }
      // front door
      if (k === 'house' && !this.modern && (st === 'suburb' || this.r() < 0.45) && e.L > w + 3.4) {
        // a porch: deck, two posts and a little roof
        const s0 = Math.max(0.2, c - w / 2 - 1.3), s1 = Math.min(e.L - 0.2, c + w / 2 + 1.3);
        this.slab(e, s0, s1, off, off + 2, 0, 0.32, pal('wood'), pal('wood_dark'));
        for (const s of [s0 + 0.2, s1 - 0.2]) this.post(e, s, off + 1.8, 0.32, 2.75, 0.09, this.trim);
        this.slab(e, s0 - 0.15, s1 + 0.15, off, off + 2.2, 2.75, 2.9, this.trim);
      } else this.slab(e, o.s0 - 0.3, o.s1 + 0.3, off, off + 0.85, 0, 0.17, pal('concrete'), pal('concrete_dark'));
      if ((k === 'apt' || k === 'office' || k === 'tower') && !this.arcade) this.slab(e, o.s0 - 0.6, o.s1 + 0.6, off, off + 1.5, o.b1 + 0.25, o.b1 + 0.4, k === 'apt' ? this.trim : pal('metal'));
      if (k === 'house' || k === 'apt' || st === 'colonial') for (const s of [o.s0 - 0.3, o.s1 + 0.3]) this.slab(e, s - 0.08, s + 0.08, off, off + 0.16, o.b1 - 0.35, o.b1 - 0.1, pal('lamp_warm'));
    }
  }

  /** Plinth, ledges between floors, corner pilasters and a drainpipe along one edge. */
  dressEdge(e: Edge, sec: Section, doors: [number, number][]): void {
    if (!this.detail || e.L < 1) return;
    const k = this.kind, st = this.style;
    const ground = sec.f0 === 0;
    const arc = this.arcade && ground && e.i === this.frontEdge;
    if (ground && k !== 'work' && !arc) {
      let cur = 0;
      const pl = shade(this.wall, 0.72);
      for (const [a, b] of [...doors].sort((x, y) => x[0] - y[0])) {
        if (a - cur > 0.2) this.slab(e, cur, a, 0, 0.05, 0, 0.5, pl);
        cur = b;
      }
      if (e.L - cur > 0.2) this.slab(e, cur, e.L, 0, 0.05, 0, 0.5, pl);
    }
    const ledges = st === 'colonial' || st === 'deco' || k === 'apt' || k === 'office' || (k === 'shop' && this.floors > 1);
    if (ledges && k !== 'tower') for (let f = sec.f0; f < sec.f1; f++) this.slab(e, 0, e.L, 0, 0.12, this.top(f) - 0.08, this.top(f) + 0.08, this.trim);
    if (st === 'deco' && k !== 'tower' && k !== 'work') {
      const H = this.top(sec.f1);
      for (const z of [H - 0.55, H - 0.95]) this.slab(e, 0, e.L, 0, 0.1, z, z + 0.12, this.trim);
    }
    if ((st === 'colonial' || (k === 'apt' && hash(this.b.id + 'q') % 10 < 3)) && e.L > 3) this.slab(e, 0, 0.45, 0, 0.09, 0, this.top(sec.f1), this.trim);
    if (ground && !arc && k !== 'tower' && e.L > 5 && this.r() < 0.35) this.post(e, 0.3, 0.12, 0, this.top(sec.f1) - 0.1, 0.06, pal('metal_dark'));
  }

  // --- whole buildings -------------------------------------------------------------------------

  sections(): Section[] {
    const k = this.kind, st = this.style;
    const out: Section[] = [];
    let poly = this.poly, f0 = 0;
    if (k === 'tower' && this.detail && st !== 'resort') {
      const p1 = inset(poly, 1.4);
      if (p1) {
        out.push({ poly, f0: 0, f1: 1 });
        poly = p1;
        f0 = 2;
      }
    }
    if (k === 'tower' && this.floors >= 14) {
      const sb = Math.floor(this.floors * 0.78);
      const p2 = inset(poly, 2.5);
      if (p2 && sb > f0) {
        out.push({ poly, f0, f1: sb - 1 });
        out.push({ poly: p2, f0: sb, f1: this.floors - 1 });
        return out;
      }
    }
    out.push({ poly, f0, f1: this.floors - 1 });
    return out;
  }

  build(): void {
    const k = this.kind, st = this.style, d = this.detail;
    const H = this.height;
    // roof shape
    const rect1 = this.poly.length === 4 && Math.abs(area(this.poly)) > 250;
    let roof: 'flat' | 'hip' | 'gable' | 'saw' | 'barrel' = 'flat';
    if (k === 'house') roof = this.modern ? 'flat' : 'hip';
    else if (k === 'work') {
      const t = this.r();
      if (d && rect1 && (st === 'industrial' || t < 0.35)) roof = t < 0.45 ? 'saw' : t < 0.7 ? 'barrel' : 'flat';
      else if (this.poly.length === 4 && t < 0.6) roof = 'gable';
    } else if (d && (k === 'shop' || k === 'food') && this.floors === 1 && st !== 'downtown' && st !== 'industrial' && st !== 'deco' && this.r() < 0.25) roof = 'hip';
    const flat = roof === 'flat';
    const par = flat ? (st === 'colonial' ? 1 : this.modern ? 0.3 : 0.5) : 0;

    const secs = this.sections();
    secs.forEach((sec, si) => {
      const es = edges(sec.poly);
      const lastSec = si === secs.length - 1;
      for (const e of es) {
        let doorSpans: [number, number][] = [];
        for (let f = sec.f0; f <= sec.f1; f++) {
          const h0 = f === 0 ? 0 : this.top(f - 1), h1 = this.top(f);
          if (f === 0) {
            const dd = this.doors(e);
            doorSpans = dd.spans;
            const arc = this.arcade && e.i === this.frontEdge;
            const ops = [...dd.ops, ...this.groundFloor(e, dd.spans, e.i === this.frontEdge && !arc)];
            if (arc) this.arcadeFront(e, ops);
            else {
              this.face(e, h0, h1, ops);
              this.dressDoors(e, ops, 0);
            }
          } else this.face(e, h0, h1, this.upperFloor(e, h0, e.i === this.frontEdge || e.L > 12));
        }
        this.dressEdge(e, sec, doorSpans);
        const hTop = this.top(sec.f1);
        const ph = lastSec ? par : 0.5;
        if (ph > 0) {
          this.face(e, hTop, hTop + ph, []);
          if (d) this.slab(e, -0.05, e.L + 0.05, -0.05, st === 'deco' || st === 'colonial' ? 0.32 : 0.2, hTop + ph - 0.18, hTop + ph + 0.06, st === 'colonial' ? pal('terracotta') : this.trim);
        }
        if (k === 'tower' && d && st !== 'resort') this.fins(e, sec);
      }
      const top = this.top(sec.f1);
      if (!lastSec) {
        this.solid.flat(sec.poly.flat(), top + 0.02, pal('roof_gravel'));
        return;
      }
      if (roof === 'flat') this.flatRoof(sec.poly, top, par);
      else if (roof === 'hip') this.houseRoof(top);
      else if (roof === 'gable') this.gable(sec.poly, top, pal('metal'), 0.12);
      else if (roof === 'saw') this.sawtooth(top);
      else this.barrel(top);
      if (k === 'tower') {
        const crown = inset(sec.poly, Math.min(6, Math.sqrt(Math.abs(area(sec.poly))) * 0.25));
        if (crown) {
          this.solid.prism(crown.flat(), top, top + 4, pal(this.b.roof === 'glass' ? 'glass_dark' : 'concrete'), pal('concrete_dark'));
          if (d && st === 'downtown' && this.floors >= 35) {
            let cx = 0, cy = 0;
            for (const p of crown) (cx += p[0]), (cy += p[1]);
            this.solid.column(cx / crown.length, cy / crown.length, 0.45, top + 4, Math.min(40, this.floors * 0.6), pal('steel'), 6);
          }
        }
      }
    });
    if (d && (st === 'deco' || st === 'colonial' || (k === 'apt' && hash(this.b.id + 't') % 4 === 0)) && flat && k !== 'tower' && this.floors >= 2) this.cornerTower(H, par);
    if (d) this.shadeCorners();
  }

  groundFloor(e: Edge, taken: [number, number][], front: boolean): Opening[] {
    const k = this.kind;
    if ((k === 'shop' || k === 'food' || k === 'office' || k === 'tower') && front) return this.shopfront(e, taken);
    if (k === 'house') return this.modern ? this.windows(e, 0, 3.4, 0.7, 2.4, 0.5, 1.9, 0.25, 0.4, taken) : this.windows(e, 0, 2.6, 0.55, 1.3, 0.9, 1.25, 0.3, 0.35, taken);
    if (k === 'work') return this.windows(e, 0, 4, 0.6, 2.4, this.g0 - 1.6, 0.7, 0.5, 0.2, taken);
    if (this.style === 'colonial') return this.windows(e, 0, 3, 0.45, 1.2, 0.5, 2.1, 0.1, 0.45, taken);
    if (k === 'apt') return this.windows(e, 0, 3, 0.5, 1.4, 0.9, 1.4, 0.15, 0.45, taken);
    return this.windows(e, 0, 3.4, 0.5, 1.6, 1, 1.6, 0.45, 0.4, taken);
  }

  upperFloor(e: Edge, h0: number, balconies: boolean): Opening[] {
    const k = this.kind, st = this.style;
    if (k === 'tower' && st === 'resort') return this.condoFloor(e, h0);
    if (k === 'tower' || k === 'office') return this.band(e, h0);
    if (k === 'house') return this.modern ? this.windows(e, h0, 3.4, 0.7, 2.4, 0.5, 1.9, 0.2, 0.35) : this.windows(e, h0, 2.6, 0.55, 1.3, 0.9, 1.25, 0.25, 0.3);
    if (k === 'work') return this.windows(e, h0, 3.5, 0.6, 2, 1, 1.2, 0.3, 0.2);
    if (st === 'colonial') return this.windows(e, h0, 3, 0.45, 1.2, 0.5, 2.1, 0.05, 0.45);
    const w = this.windows(e, h0, 3, 0.5, 1.4, 0.9, 1.4, 0.1, 0.45);
    const rate = st === 'resort' ? 1 : 0.55;
    if (k === 'apt' && (balconies || st === 'resort')) for (const o of w) if (this.r() < rate) this.balcony(e, o, h0);
    return w;
  }

  /** Full-width glazing between doors, under an awning and a sign board. */
  shopfront(e: Edge, doors: [number, number][]): Opening[] {
    const out: Opening[] = [];
    if (e.L < 2) return out;
    let cur = 0.5;
    const spans = [...doors].sort((a, b) => a[0] - b[0]);
    for (const [a, b] of [...spans, [e.L - 0.5, e.L] as [number, number]]) {
      if (a - 0.25 - cur > 0.6) out.push({ s0: cur, s1: a - 0.25, b0: 0.45, b1: 2.9, depth: 0.12, night: pal(this.kind === 'tower' || this.kind === 'office' ? 'lobby' : 'shop_lit') });
      cur = b + 0.25;
    }
    if (this.kind === 'shop' || this.kind === 'food') {
      const c = pal(AWNINGS[hash(this.b.id + 'a') % AWNINGS.length]);
      const s0 = 0.3, s1 = e.L - 0.3;
      // striped canvas (plain in the phase 4 look)
      const n = this.detail ? Math.max(2, Math.round((s1 - s0) / 0.55)) : 1;
      const white = pal('canvas_white');
      for (let k = 0; k < n; k++) {
        const a = s0 + ((s1 - s0) * k) / n, b = s0 + ((s1 - s0) * (k + 1)) / n, ck = k % 2 ? white : c;
        this.solid.quad(at(e, a, 3.05), at(e, b, 3.05), at(e, b, 2.55, 1.3), at(e, a, 2.55, 1.3), ck);
        this.solid.quad(at(e, a, 2.55, 1.3), at(e, b, 2.55, 1.3), at(e, b, 2.3, 1.3), at(e, a, 2.3, 1.3), shade(ck, 0.85));
      }
      this.sign(e, 3.2, 4);
    }
    return out;
  }

  /** The name board on a wall, between heights z0 and z1. */
  sign(e: Edge, z0: number, z1: number, d = 0.14): void {
    const w = Math.min(e.L - 0.8, 7, Math.max(2.4, e.L * 0.6));
    const sc = e.L / 2;
    const right: P = [e.n[1], -e.n[0]];
    const p = (s: number, h: number) => at(e, s, h, d);
    const dir = right[0] * e.u[0] + right[1] * e.u[1] > 0 ? 1 : -1;
    const L = sc - (dir * w) / 2, R = sc + (dir * w) / 2;
    this.signs.push({ pts: [...p(L, z0), ...p(R, z0), ...p(R, z1), ...p(L, z1)], text: this.b.name ?? SIGN[this.b.type] ?? 'Shop', bg: BOARDS[hash(this.b.id + 's') % BOARDS.length] });
    this.solid.quad(at(e, sc - w / 2 - 0.05, z0 - 0.05, d - 0.02), at(e, sc + w / 2 + 0.05, z0 - 0.05, d - 0.02), at(e, sc + w / 2 + 0.05, z1 + 0.05, d - 0.02), at(e, sc - w / 2 - 0.05, z1 + 0.05, d - 0.02), pal('black'));
  }

  /** Calle Vieja: the ground floor set back behind a row of pillars under the floor above. */
  arcadeFront(e: Edge, ops: Opening[]): void {
    const D = 2.4, g0 = this.g0, lint = g0 - 0.9;
    for (const o of ops) if (o.b1 > lint - 0.3) o.b1 = Math.max(o.b0 + 0.5, lint - 0.3);
    this.face(e, 0, g0, ops, shade(this.wall, 0.85), -D);
    this.dressDoors(e, ops, -D);
    // the beam over the pillars, the ceiling, and the two ends
    this.solid.quad(at(e, 0, lint), at(e, e.L, lint), at(e, e.L, g0), at(e, 0, g0), this.wall);
    this.solid.quad(at(e, 0, lint), at(e, e.L, lint), at(e, e.L, lint, -D), at(e, 0, lint, -D), shade(this.wall, 0.7));
    this.solid.quad(at(e, 0, 0), at(e, 0, 0, -D), at(e, 0, g0, -D), at(e, 0, g0), this.wall);
    this.solid.quad(at(e, e.L, 0, -D), at(e, e.L, 0), at(e, e.L, g0), at(e, e.L, g0, -D), this.wall);
    const n = Math.max(2, Math.round(e.L / 3.3) + 1);
    for (let i = 0; i < n; i++) {
      const s = 0.3 + ((e.L - 0.6) * i) / (n - 1);
      this.slab(e, s - 0.25, s + 0.25, -0.5, 0, 0, lint, this.trim, shade(this.trim, 0.9));
    }
    if (this.kind === 'shop' || this.kind === 'food') this.sign(e, lint + 0.12, g0 - 0.12);
  }

  /** A glass band along a floor (offices, towers). */
  band(e: Edge, h0: number): Opening[] {
    if (e.L < 1.2) return [];
    this.lit = this.kind === 'office' ? 0.45 : 0.35;
    return [{ s0: 0.3, s1: e.L - 0.3, b0: h0 + 0.8, b1: h0 + this.fh - 0.25, depth: 0.12, panes: Math.max(1, Math.round((e.L - 0.6) / 3)) }];
  }

  /** Resort condos: a continuous balcony with a glass railing on every floor. */
  condoFloor(e: Edge, h0: number): Opening[] {
    const ops = this.band(e, h0);
    if (this.detail && e.L > 3) {
      this.slab(e, 0.2, e.L - 0.2, 0, 1.5, h0 - 0.06, h0 + 0.12, pal('trim_white'), pal('concrete'));
      this.solid.quad(at(e, 0.2, h0 + 0.12, 1.5), at(e, e.L - 0.2, h0 + 0.12, 1.5), at(e, e.L - 0.2, h0 + 1.05, 1.5), at(e, 0.2, h0 + 1.05, 1.5), pal('glass_light'));
    }
    return ops;
  }

  /** Vertical fins on tower faces, every two panes. */
  fins(e: Edge, sec: Section): void {
    if (e.L < 6) return;
    const z0 = sec.f0 === 0 ? this.g0 : this.top(sec.f0 - 1), z1 = this.top(sec.f1) + 0.4;
    const n = Math.max(1, Math.round((e.L - 0.6) / 3));
    const w = (e.L - 0.6) / n;
    for (let k = 2; k < n; k += 2) {
      const s = 0.3 + k * w;
      this.slab(e, s - 0.09, s + 0.09, 0, 0.38, z0, z1, this.trim, shade(this.trim, 0.85));
    }
  }

  balcony(e: Edge, o: Opening, h0: number): void {
    const g = this.solid, s0 = o.s0 - 0.3, s1 = o.s1 + 0.3, D = 1.1;
    this.slab(e, s0, s1, 0, D, h0 - 0.05, h0 + 0.12, pal('concrete'), pal('concrete'));
    const rail = pal(this.style === 'resort' || this.r() < 0.5 ? 'glass_light' : 'metal');
    g.quad(at(e, s0, h0 + 0.12, D), at(e, s1, h0 + 0.12, D), at(e, s1, h0 + 1.1, D), at(e, s0, h0 + 1.1, D), rail);
    g.quad(at(e, s0, h0 + 0.12, 0), at(e, s0, h0 + 0.12, D), at(e, s0, h0 + 1.1, D), at(e, s0, h0 + 1.1, 0), rail);
    g.quad(at(e, s1, h0 + 0.12, D), at(e, s1, h0 + 0.12, 0), at(e, s1, h0 + 1.1, 0), at(e, s1, h0 + 1.1, D), rail);
    // a balcony door instead of a window
    o.b0 = h0 + 0.12;
    o.b1 = Math.max(o.b1, h0 + 2.3);
    o.win = false;
  }

  /** A one-floor lookout on a corner of the roof (Deco, Calle Vieja, some apartments). */
  cornerTower(H: number, par: number): void {
    const es = edges(this.poly);
    const e = es[this.frontEdge];
    if (!e || e.L < 9 || !convex(this.poly, e.i)) return;
    const prev = es[(e.i + es.length - 1) % es.length];
    if (prev.L < 9) return;
    const S = 3.6, z0 = H + par, z1 = H + 3.4;
    const pts = [at(e, 0.2, 0, -0.2), at(e, 0.2 + S, 0, -0.2), at(e, 0.2 + S, 0, -0.2 - S), at(e, 0.2, 0, -0.2 - S)].flatMap((p) => [p[0], p[2]]);
    this.solid.prism(pts, H, z1, pal(this.style === 'colonial' ? 'terracotta' : 'roof_light'), this.wall);
    this.slab(e, 0.1, 0.3 + S, -0.1, 0.05, z1 - 0.1, z1 + 0.2, this.trim);
    const c = 0.2 + S / 2;
    this.glass.quad(at(e, c - 0.6, z0 + 0.4, -0.15), at(e, c + 0.6, z0 + 0.4, -0.15), at(e, c + 0.6, z1 - 0.6, -0.15), at(e, c - 0.6, z1 - 0.6, -0.15), this.night(0.5));
  }

  // --- roofs -------------------------------------------------------------------------------------

  flatRoof(poly: P[], H: number, par: number): void {
    const g = this.solid;
    const roofName = this.b.roof === 'membrane' ? 'membrane' : this.b.roof === 'glass' ? 'roof_gravel' : this.b.roof === 'pastel' ? 'roof_light' : ['roof_gravel', 'membrane', 'roof_tar', 'roof_mid'][hash(this.b.id + 'r') % 4];
    const roof = pal(roofName);
    const inner = inset(poly, 0.25);
    const P2 = inner ?? poly;
    g.flat(P2.flat(), H, roof);
    if (inner) {
      const cap = this.style === 'colonial' ? pal('terracotta') : pal('parapet');
      for (let i = 0; i < poly.length; i++) {
        const j = (i + 1) % poly.length;
        const a = inner[i], b = inner[j], A = poly[i], Bp = poly[j];
        g.wall(a[0], a[1], b[0], b[1], H, H + par, shade(this.wall, 0.85));
        g.quad([A[0], H + par, A[1]], [Bp[0], H + par, Bp[1]], [b[0], H + par, b[1]], [a[0], H + par, a[1]], cap);
      }
    }
    // Calle Vieja: a raised, stepped piece in the middle of the street parapet
    if (this.detail && this.style === 'colonial') {
      const e = edges(poly)[this.frontEdge];
      if (e && e.L > 6) {
        const c = e.L / 2;
        this.slab(e, c - 2, c + 2, -0.25, 0.02, H + par, H + par + 0.5, this.wall);
        this.slab(e, c - 1, c + 1, -0.25, 0.02, H + par + 0.5, H + par + 0.95, this.wall);
        this.slab(e, c - 1.1, c + 1.1, -0.3, 0.1, H + par + 0.95, H + par + 1.05, pal('terracotta'));
      }
    }
    this.roofClutter(P2, H);
  }

  roofClutter(poly: P[], H: number): void {
    const g = this.solid;
    const A = Math.abs(area(poly));
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const n = Math.min(14, Math.floor(A / 70) + (this.r() < 0.5 ? 1 : 0));
    const ang = Math.atan2(poly[1][1] - poly[0][1], poly[1][0] - poly[0][0]);
    const big = this.kind === 'apt' || this.kind === 'office' || this.kind === 'tower' || this.kind === 'shop';
    if (big && A > 120) {
      const c = this.spot(poly, x0, y0, x1, y1, 2.5);
      if (c) g.box(c[0], c[1], 3, 3.4, H, 2.8, ang, pal('concrete'), pal('stucco_grey'));
    }
    // a roof terrace: deck, loungers and a parasol
    if (this.detail && (this.kind === 'apt' || this.style === 'resort' || this.style === 'deco') && A > 90 && this.r() < 0.4) {
      const c = this.spot(poly, x0, y0, x1, y1, 3);
      if (c) {
        g.box(c[0], c[1], 5, 3.6, H, 0.12, ang, pal('wood'), pal('wood_dark'));
        const cs = Math.cos(ang), sn = Math.sin(ang);
        for (const o of [-1.2, 0.2]) g.box(c[0] + cs * o, c[1] + sn * o, 0.7, 1.9, H + 0.12, 0.35, ang, pal('cushion'));
        g.column(c[0] + cs * 1.6, c[1] + sn * 1.6, 0.05, H + 0.12, 2.1, pal('metal'), 4);
        g.blob(c[0] + cs * 1.6, c[1] + sn * 1.6, 1.3, H + 1.9, 0.5, pal('umbrella_teal'));
      }
    }
    for (let i = 0; i < n; i++) {
      const c = this.spot(poly, x0, y0, x1, y1, 1);
      if (!c) continue;
      const t = this.r();
      if (t < 0.4) g.box(c[0], c[1], 1.3, 1, H, 0.9, ang, pal('metal'), pal('metal_dark'));
      else if (t < 0.55) g.column(c[0], c[1], 0.8, H, 1.8, pal('tank'), 8);
      else if (t < 0.72) g.column(c[0], c[1], 0.22, H, 0.7, pal('duct'), 6);
      else if (t < 0.85 || !this.detail) g.box(c[0], c[1], 2, 1.1, H + 0.3, 0.12, ang, pal('solar'), pal('metal_dark'));
      else {
        // a satellite dish
        g.column(c[0], c[1], 0.05, H, 0.7, pal('metal_dark'), 4);
        g.blob(c[0], c[1], 0.45, H + 0.55, 0.3, pal('prop_white'));
      }
    }
  }

  private spot(poly: P[], x0: number, y0: number, x1: number, y1: number, m: number): P | null {
    for (let k = 0; k < 8; k++) {
      const x = x0 + m + this.r() * Math.max(0, x1 - x0 - 2 * m), y = y0 + m + this.r() * Math.max(0, y1 - y0 - 2 * m);
      if (inside(poly, x, y) && inside(poly, x + m, y) && inside(poly, x - m, y) && inside(poly, x, y + m) && inside(poly, x, y - m)) return [x, y];
    }
    return null;
  }

  houseRoof(H: number): void {
    const name = this.b.roof === 'terracotta' || this.style === 'colonial' || this.kind !== 'house' ? ['terracotta', 'terracotta_dark'][hash(this.b.id + 'r') % 2] : this.b.roof === 'pastel' ? '' : ['shingle', 'shingle_dark', 'terracotta'][hash(this.b.id + 'r') % 3];
    const col = name ? pal(name) : shade(pal(WALLS.house[hash(this.b.id + 'p') % WALLS.house.length]), 0.8);
    const gable = this.r() < 0.3;
    const chimney = this.detail && this.kind === 'house' && this.r() < 0.35;
    rects(this.poly, edges(this.poly)[0]).forEach((r, i) => this.hip(r, H, col, gable, chimney && i === 0));
  }

  /** Hip (or gable) roof over a rectangle in a local frame; gutters and maybe a chimney. */
  hip(r: Rect, H: number, col: RGB, gable: boolean, chimney: boolean): void {
    const g = this.solid, o = 0.35, slope = 0.5;
    let { s0, s1, t0, t1 } = r;
    s0 -= o;
    s1 += o;
    t0 -= o;
    t1 += o;
    const He = H - o * slope;
    const W = (p: [number, number], h: number) => [r.o[0] + r.u[0] * p[0] + r.v[0] * p[1], h, r.o[1] + r.u[1] * p[0] + r.v[1] * p[1]];
    const along = s1 - s0 >= t1 - t0;
    const A0 = along ? s0 : t0, A1 = along ? s1 : t1, B0 = along ? t0 : s0, B1 = along ? t1 : s1;
    const half = (B1 - B0) / 2, rise = half * slope, Bm = (B0 + B1) / 2;
    const ins = gable ? 0 : Math.min(half, (A1 - A0) / 2);
    const P = (a: number, b: number): [number, number] => (along ? [a, b] : [b, a]);
    const ra = W(P(A0 + ins, Bm), He + rise), rb = W(P(A1 - ins, Bm), He + rise);
    const c00 = W(P(A0, B0), He), c10 = W(P(A1, B0), He), c11 = W(P(A1, B1), He), c01 = W(P(A0, B1), He);
    const dark = shade(col, 0.85);
    g.quad(c00, c10, rb, ra, col);
    g.quad(c11, c01, ra, rb, dark);
    if (gable) {
      g.tri(c01[0], c01[1], c01[2], c00[0], c00[1], c00[2], ra[0], ra[1], ra[2], this.wall);
      g.tri(c10[0], c10[1], c10[2], c11[0], c11[1], c11[2], rb[0], rb[1], rb[2], this.wall);
    } else {
      g.tri(c01[0], c01[1], c01[2], c00[0], c00[1], c00[2], ra[0], ra[1], ra[2], shade(col, 0.92));
      g.tri(c10[0], c10[1], c10[2], c11[0], c11[1], c11[2], rb[0], rb[1], rb[2], shade(col, 0.92));
    }
    if (this.detail) {
      // gutters along the two long eaves
      const gut = pal('trim_white');
      for (const [a, b] of [[c00, c10], [c01, c11]]) {
        const nx = b[2] - a[2], ny = -(b[0] - a[0]);
        const k = 0.09 / (Math.hypot(nx, ny) || 1);
        g.prism([a[0] - nx * k, a[2] - ny * k, b[0] - nx * k, b[2] - ny * k, b[0] + nx * k, b[2] + ny * k, a[0] + nx * k, a[2] + ny * k], He - 0.14, He, gut);
      }
    }
    if (chimney) {
      const cp = W(P(A0 + (A1 - A0) * 0.28, Bm + half * 0.35), 0);
      g.box(cp[0], cp[2], 0.75, 0.75, He, rise + 1.1, Math.atan2(r.u[1], r.u[0]), pal('brick'), pal('brick_dark'));
    }
  }

  /** A low gable roof (sheds, warehouses) over the footprint's box. */
  gable(poly: P[], H: number, col: RGB, slope: number): void {
    for (const q of rects(poly, edges(poly)[0])) this.hipLow(q, H, col, slope);
  }

  hipLow(r: Rect, H: number, col: RGB, slope: number): void {
    const g = this.solid;
    const W = (s: number, t: number, h: number) => [r.o[0] + r.u[0] * s + r.v[0] * t, h, r.o[1] + r.u[1] * s + r.v[1] * t] as [number, number, number];
    const tm = (r.t0 + r.t1) / 2, rise = ((r.t1 - r.t0) / 2) * slope;
    g.quad(W(r.s0, r.t0, H), W(r.s1, r.t0, H), W(r.s1, tm, H + rise), W(r.s0, tm, H + rise), col);
    g.quad(W(r.s1, r.t1, H), W(r.s0, r.t1, H), W(r.s0, tm, H + rise), W(r.s1, tm, H + rise), shade(col, 0.88));
    g.tri(...W(r.s0, r.t1, H), ...W(r.s0, r.t0, H), ...W(r.s0, tm, H + rise), this.wall);
    g.tri(...W(r.s1, r.t0, H), ...W(r.s1, r.t1, H), ...W(r.s1, tm, H + rise), this.wall);
  }

  /** The footprint's rectangle as (a along the long side, b along the short side). */
  private longFrame(): { X: (a: number, b: number, h: number) => [number, number, number]; A0: number; A1: number; B0: number; B1: number } | null {
    const r = rects(this.poly, edges(this.poly)[0])[0];
    if (!r) return null;
    const W = (s: number, t: number, h: number) => [r.o[0] + r.u[0] * s + r.v[0] * t, h, r.o[1] + r.u[1] * s + r.v[1] * t] as [number, number, number];
    const longS = r.s1 - r.s0 >= r.t1 - r.t0;
    return {
      X: (a, b, h) => (longS ? W(a, b, h) : W(b, a, h)),
      A0: longS ? r.s0 : r.t0,
      A1: longS ? r.s1 : r.t1,
      B0: longS ? r.t0 : r.s0,
      B1: longS ? r.t1 : r.s1,
    };
  }

  /** Factory roof: teeth along the long side, each with a glazed upright face. */
  sawtooth(H: number): void {
    const f = this.longFrame();
    if (!f) return;
    const { X, A0, A1, B0, B1 } = f;
    const n = Math.max(2, Math.round((A1 - A0) / 6.5));
    const p = (A1 - A0) / n, rise = 2.3;
    const col = pal('metal');
    for (let i = 0; i < n; i++) {
      const a = A0 + i * p, b = a + p;
      this.solid.quad(X(a, B0, H), X(b, B0, H + rise), X(b, B1, H + rise), X(a, B1, H), i % 2 ? col : shade(col, 0.94));
      this.glass.quad(X(b, B0, H), X(b, B1, H), X(b, B1, H + rise), X(b, B0, H + rise), this.night(0.15));
      this.solid.tri(...X(a, B0, H), ...X(b, B0, H), ...X(b, B0, H + rise), this.wall);
      this.solid.tri(...X(a, B1, H), ...X(b, B1, H + rise), ...X(b, B1, H), this.wall);
    }
  }

  /** A curved roof across the short side. */
  barrel(H: number): void {
    const f = this.longFrame();
    if (!f) return;
    const { X, A0, A1, B0, B1 } = f;
    const rise = Math.min(4.5, (B1 - B0) * 0.18), N = 6;
    const col = pal(this.r() < 0.5 ? 'metal' : 'roof_green');
    const hAt = (k: number) => H + rise * Math.sin((Math.PI * k) / N);
    const bAt = (k: number) => B0 + ((B1 - B0) * k) / N;
    for (let k = 0; k < N; k++) {
      this.solid.quad(X(A0, bAt(k), hAt(k)), X(A1, bAt(k), hAt(k)), X(A1, bAt(k + 1), hAt(k + 1)), X(A0, bAt(k + 1), hAt(k + 1)), k < N / 2 ? col : shade(col, 0.88));
      this.solid.tri(...X(A0, bAt(k), hAt(k)), ...X(A0, bAt(k + 1), hAt(k + 1)), ...X(A0, (B0 + B1) / 2, H), this.wall);
      this.solid.tri(...X(A1, bAt(k + 1), hAt(k + 1)), ...X(A1, bAt(k), hAt(k)), ...X(A1, (B0 + B1) / 2, H), this.wall);
    }
  }

  // --- shading -----------------------------------------------------------------------------------

  /** Baked soft shading: walls darken towards the ground and in inside corners. */
  shadeCorners(): void {
    const pos = this.solid.pos, col = this.solid.col;
    const reflex: P[] = [];
    for (let i = 0; i < this.poly.length; i++) if (!convex(this.poly, i)) reflex.push(this.poly[i]);
    for (let t = this.solidStart * 3; t < pos.length; t += 9) {
      const y0 = pos[t + 1], y1 = pos[t + 4], y2 = pos[t + 7];
      if (Math.min(y0, y1, y2) > 0.3) continue;
      // only upright faces
      const ux = pos[t + 3] - pos[t], uy = y1 - y0, uz = pos[t + 5] - pos[t + 2];
      const vx = pos[t + 6] - pos[t], vy = y2 - y0, vz = pos[t + 8] - pos[t + 2];
      const ny = uz * vx - ux * vz, nl = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx) || 1;
      if (Math.abs(ny / nl) > 0.3) continue;
      for (let k = 0; k < 3; k++) {
        const i = t + k * 3, y = pos[i + 1];
        let f = 0.7 + 0.3 * Math.min(1, Math.max(0, y / 2.4));
        for (const p of reflex) if (Math.abs(pos[i] - p[0]) + Math.abs(pos[i + 2] - p[1]) < 0.08) f *= 0.82;
        col[i] *= f;
        col[i + 1] *= f;
        col[i + 2] *= f;
      }
    }
  }
}

interface Rect {
  o: P;
  u: P;
  v: P;
  s0: number;
  s1: number;
  t0: number;
  t1: number;
}

/** Covers a right-angled footprint with as few (overlapping) rectangles as it takes. */
function rects(poly: P[], e: Edge): Rect[] {
  const o = e.a, u = e.u, v: P = [-u[1], u[0]];
  const loc = poly.map((p) => [(p[0] - o[0]) * u[0] + (p[1] - o[1]) * u[1], (p[0] - o[0]) * v[0] + (p[1] - o[1]) * v[1]] as P);
  const uniq = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    const out: number[] = [];
    for (const x of s) if (!out.length || x - out[out.length - 1] > 0.05) out.push(x);
    return out;
  };
  const S = uniq(loc.map((p) => p[0])), T = uniq(loc.map((p) => p[1]));
  if (S.length < 2 || T.length < 2 || S.length > 12 || T.length > 12) return [];
  const I = S.length - 1, J = T.length - 1;
  const cell: boolean[][] = [];
  for (let i = 0; i < I; i++) {
    cell.push([]);
    for (let j = 0; j < J; j++) cell[i].push(inside(loc, (S[i] + S[i + 1]) / 2, (T[j] + T[j + 1]) / 2));
  }
  const cands: [number, number, number, number][] = [];
  for (let i0 = 0; i0 < I; i0++)
    for (let i1 = i0 + 1; i1 <= I; i1++)
      for (let j0 = 0; j0 < J; j0++)
        for (let j1 = j0 + 1; j1 <= J; j1++) {
          let ok = true;
          for (let i = i0; i < i1 && ok; i++) for (let j = j0; j < j1 && ok; j++) ok = cell[i][j];
          if (ok) cands.push([i0, i1, j0, j1]);
        }
  const maximal = cands.filter((c) => !cands.some((d) => d !== c && d[0] <= c[0] && d[1] >= c[1] && d[2] <= c[2] && d[3] >= c[3]));
  const covered = cell.map((r) => r.map(() => false));
  const out: Rect[] = [];
  for (;;) {
    let best: [number, number, number, number] | null = null, bestA = 0;
    for (const c of maximal) {
      let a = 0;
      for (let i = c[0]; i < c[1]; i++) for (let j = c[2]; j < c[3]; j++) if (!covered[i][j]) a += (S[i + 1] - S[i]) * (T[j + 1] - T[j]);
      if (a > bestA) (bestA = a), (best = c);
    }
    if (!best || bestA < 0.5) break;
    for (let i = best[0]; i < best[1]; i++) for (let j = best[2]; j < best[3]; j++) covered[i][j] = true;
    out.push({ o, u, v, s0: S[best[0]], s1: S[best[1]], t0: T[best[2]], t1: T[best[3]] });
  }
  return out;
}

/** All the buildings of one chunk; `detail` false gives the phase 4 look (for comparison). */
export function buildChunk(list: Building[], styles?: Style[], detail = true): ChunkBuildings {
  const solid = new Geo(), glass = new Geo();
  const signs: SignQuad[] = [];
  const ranges: ChunkBuildings['ranges'] = [];
  list.forEach((b, i) => {
    const s0 = solid.count, g0 = glass.count, n0 = signs.length;
    try {
      new B(b, solid, glass, signs, styles?.[i] ?? 'base', detail).begin().build();
    } catch (err) {
      console.warn('[3d] building failed', b.id, err);
      solid.pos.length = solid.col.length = s0 * 3;
      glass.pos.length = glass.col.length = g0 * 3;
      signs.length = n0;
    }
    ranges.push([b.id, s0, solid.count - s0, g0, glass.count - g0]);
  });
  return { solid: solid.arrays(true), glass: glass.arrays(true), ranges, signs };
}
