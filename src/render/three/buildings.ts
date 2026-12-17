/**
 * Buildings from their footprints (phase 4 of docs/lowpoly-plan.md): walls split into floors and
 * bays with recessed windows and doors, shopfronts, awnings, sign boards, balconies, hip and gable
 * roofs on houses, parapets and roof clutter on flat roofs, glass bands and setbacks on towers.
 * Runs in a worker (bworker.ts); no three.js here.
 *
 * Windows go into a separate `glass` soup whose vertex colour is the window's colour at night
 * (lit or dark); by day the glass shader paints them all glass blue.
 */
import type { Building, Entrance } from '../../map/types';
import { Geo, shade, type Arrays, type RGB } from './geo';
import { hasPal, pal } from './palette';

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

/** The polygon moved inward by d (mitred corners); null if it folds over. */
function inset(poly: P[], d: number): P[] | null {
  const n = poly.length, A = area(poly), sg = A > 0 ? 1 : -1;
  const out: P[] = [];
  for (let i = 0; i < n; i++) {
    const a = poly[(i + n - 1) % n], p = poly[i], b = poly[(i + 1) % n];
    const u1 = norm(p[0] - a[0], p[1] - a[1]), u2 = norm(b[0] - p[0], b[1] - p[1]);
    // inward normals (outward is (u.y, -u.x) for positive area)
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

function norm(x: number, y: number): P {
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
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
}

class B {
  readonly solid: Geo;
  readonly glass: Geo;
  readonly r: () => number;
  readonly kind: Kind;
  readonly wall: RGB;
  readonly frame: RGB;
  readonly poly: P[];
  readonly floors: number;
  /** Ground floor height. */
  readonly g0: number;
  /** Other floors. */
  readonly fh: number;
  /** Share of lit panes at night. */
  lit = 0.5;

  constructor(
    readonly b: Building,
    solid: Geo,
    glass: Geo,
    readonly signs: SignQuad[],
  ) {
    this.solid = solid;
    this.glass = glass;
    this.r = rng(hash(b.id));
    this.floors = Math.max(1, b.floors || 1);
    this.kind = b.type === 'house' ? 'house' : this.floors >= 10 ? 'tower' : b.type === 'apartment' || b.type === 'motel' ? 'apt' : SHOP.has(b.type) ? 'shop' : FOOD.has(b.type) ? 'food' : WORK.has(b.type) ? 'work' : 'office';
    const set = WALLS[this.kind];
    this.wall = pal(set[hash(b.id + 'w') % set.length]);
    this.frame = this.kind === 'house' || this.kind === 'apt' ? pal('trim_white') : pal('frame_dark');
    this.poly = b.poly.map((p) => [p[0], p[1]] as P);
    this.fh = this.kind === 'house' ? 3 : FH;
    this.g0 = this.kind === 'house' ? 3 : this.kind === 'shop' || this.kind === 'food' || this.kind === 'office' || this.kind === 'tower' ? 4.2 : this.kind === 'work' ? (this.floors === 1 ? 5.5 : 4.5) : FH;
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

  // --- walls -------------------------------------------------------------------------------------

  /** One floor of one edge, with its openings cut out and recessed. */
  face(e: Edge, h0: number, h1: number, ops: Opening[], col = this.wall): void {
    const g = this.solid;
    const strip = (s0: number, s1: number, z0: number, z1: number) => {
      if (s1 - s0 < 1e-3 || z1 - z0 < 1e-3) return;
      g.quad(at(e, s0, z0), at(e, s1, z0), at(e, s1, z1), at(e, s0, z1), col);
    };
    ops.sort((a, b) => a.s0 - b.s0);
    let cur = 0;
    for (const o of ops) {
      strip(cur, o.s0, h0, h1);
      strip(o.s0, o.s1, h0, o.b0);
      strip(o.s0, o.s1, o.b1, h1);
      cur = o.s1;
      // reveals
      const d = -o.depth;
      const rv = this.frame;
      g.quad(at(e, o.s0, o.b0), at(e, o.s0, o.b0, d), at(e, o.s0, o.b1, d), at(e, o.s0, o.b1), rv);
      g.quad(at(e, o.s1, o.b0, d), at(e, o.s1, o.b0), at(e, o.s1, o.b1), at(e, o.s1, o.b1, d), rv);
      g.quad(at(e, o.s0, o.b0, d), at(e, o.s0, o.b0), at(e, o.s1, o.b0), at(e, o.s1, o.b0, d), rv);
      g.quad(at(e, o.s0, o.b1), at(e, o.s0, o.b1, d), at(e, o.s1, o.b1, d), at(e, o.s1, o.b1), rv);
      const q = [at(e, o.s0, o.b0, d), at(e, o.s1, o.b0, d), at(e, o.s1, o.b1, d), at(e, o.s0, o.b1, d)] as const;
      if (o.fill) g.quad(q[0], q[1], q[2], q[3], o.fill);
      else if (o.panes && o.panes > 1) {
        const w = (o.s1 - o.s0) / o.panes;
        for (let k = 0; k < o.panes; k++) {
          const a = o.s0 + k * w, b = a + w;
          this.glass.quad(at(e, a, o.b0, d), at(e, b, o.b0, d), at(e, b, o.b1, d), at(e, a, o.b1, d), this.night(o.panes > 0 ? this.lit : 0));
          if (k) g.quad(at(e, a - 0.06, o.b0, d + 0.05), at(e, a + 0.06, o.b0, d + 0.05), at(e, a + 0.06, o.b1, d + 0.05), at(e, a - 0.06, o.b1, d + 0.05), this.frame);
        }
      } else this.glass.quad(q[0], q[1], q[2], q[3], o.night ?? DARK);
    }
    strip(cur, e.L, h0, h1);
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
      out.push({ s0, s1, b0: h0 + sill, b1: h0 + sill + wh, depth: 0.14, night: this.night(lit) });
    }
    return out;
  }

  doors(e: Edge): { ops: Opening[]; spans: [number, number][]; front: boolean } {
    const ops: Opening[] = [];
    const spans: [number, number][] = [];
    let front = false;
    for (const en of this.b.entrances as Entrance[]) {
      if (en.edge !== e.i) continue;
      if (en.kind === 'front') front = true;
      const garage = en.kind === 'garage';
      const work = this.kind === 'work';
      const shopish = this.kind === 'shop' || this.kind === 'food' || this.kind === 'office' || this.kind === 'tower';
      const w = en.width ?? (garage ? (work ? 4 : 2.7) : work && en.kind === 'service' ? 3.6 : shopish && en.kind === 'front' ? 1.8 : 1);
      const h = garage || (work && en.kind === 'service') ? (work ? 3.8 : 2.4) : shopish ? 2.6 : 2.15;
      const c = Math.min(Math.max(en.t * e.L, w / 2 + 0.15), e.L - w / 2 - 0.15);
      if (e.L < w + 0.3) continue;
      const fill = garage || (work && en.kind === 'service') ? pal(work ? 'roller_door' : 'garage_door') : shopish ? undefined : pal(['door_wood', 'door_teal', 'door_red', 'door_wood'][hash(this.b.id + 'd') % 4]);
      ops.push({ s0: c - w / 2, s1: c + w / 2, b0: 0, b1: h, depth: 0.35, fill, night: shopish ? pal('shop_lit') : undefined });
      spans.push([c - w / 2, c + w / 2]);
    }
    return { ops, spans, front };
  }

  // --- whole buildings -------------------------------------------------------------------------

  build(): void {
    const k = this.kind;
    const es = edges(this.poly);
    const H = this.height;
    const flat = k !== 'house' && !(k === 'work' && this.poly.length === 4 && this.r() < 0.6);
    const top = flat ? H + 0.5 : H;
    // the edge facing the street: the front door's, else the longest
    const frontEdge = (this.b.entrances.find((en) => en.kind === 'front') ?? null)?.edge ?? es.reduce((a, e) => (e.L > a.L ? e : a), es[0]).i;
    const setback = k === 'tower' && this.floors >= 14 ? Math.floor(this.floors * 0.78) : this.floors;
    const upper = setback < this.floors ? inset(this.poly, 2.5) : null;
    const last = upper ? setback : this.floors;

    for (const e of es) {
      for (let f = 0; f < last; f++) {
        const h0 = f === 0 ? 0 : this.top(f - 1), h1 = this.top(f);
        const ops: Opening[] = [];
        if (f === 0) {
          const d = this.doors(e);
          ops.push(...d.ops);
          ops.push(...this.groundFloor(e, d.spans, e.i === frontEdge));
        } else ops.push(...this.upperFloor(e, h0, e.i === frontEdge || e.L > 12));
        this.face(e, h0, h1, ops);
      }
      // parapet band (flat roofs)
      const hTop = this.top(last - 1);
      if (flat) this.face(e, hTop, hTop + 0.5, []);
    }
    if (upper) {
      const hs = this.top(setback - 1);
      this.solid.flat(this.poly.flat(), hs, pal('roof_gravel'));
      const ue = edges(upper);
      for (const e of ue) {
        for (let f = setback; f < this.floors; f++) this.face(e, this.top(f - 1), this.top(f), this.band(e, this.top(f - 1)));
        this.face(e, H, H + 0.5, []);
      }
      this.flatRoof(upper, H);
      const crown = inset(upper, Math.min(6, Math.sqrt(Math.abs(area(upper))) * 0.25));
      if (crown) this.solid.prism(crown.flat(), H, H + 4, pal(this.b.roof === 'glass' ? 'glass_dark' : 'concrete'), pal('concrete_dark'));
    } else if (flat) this.flatRoof(this.poly, this.top(last - 1));
    else if (k === 'house') this.houseRoof(es, H);
    else this.gable(this.poly, H, pal('metal'), 0.12);
    void top;
  }

  groundFloor(e: Edge, taken: [number, number][], front: boolean): Opening[] {
    const k = this.kind;
    if ((k === 'shop' || k === 'food' || k === 'office' || k === 'tower') && front) return this.shopfront(e, taken);
    if (k === 'house') return this.windows(e, 0, 2.6, 0.55, 1.3, 0.9, 1.25, 0.3, 0.35, taken);
    if (k === 'work') return this.windows(e, 0, 4, 0.6, 2.4, this.g0 - 1.6, 0.7, 0.5, 0.2, taken);
    if (k === 'apt') return this.windows(e, 0, 3, 0.5, 1.4, 0.9, 1.4, 0.15, 0.45, taken);
    return this.windows(e, 0, 3.4, 0.5, 1.6, 1, 1.6, 0.45, 0.4, taken);
  }

  upperFloor(e: Edge, h0: number, balconies: boolean): Opening[] {
    const k = this.kind;
    if (k === 'tower' || k === 'office') return this.band(e, h0);
    if (k === 'house') return this.windows(e, h0, 2.6, 0.55, 1.3, 0.9, 1.25, 0.25, 0.3);
    if (k === 'work') return this.windows(e, h0, 3.5, 0.6, 2, 1, 1.2, 0.3, 0.2);
    const w = this.windows(e, h0, 3, 0.5, 1.4, 0.9, 1.4, 0.1, 0.45);
    if (k === 'apt' && balconies) for (const o of w) if (this.r() < 0.55) this.balcony(e, o, h0);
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
      // awning over the glass
      const c = pal(AWNINGS[hash(this.b.id + 'a') % AWNINGS.length]);
      const s0 = 0.3, s1 = e.L - 0.3;
      this.solid.quad(at(e, s0, 3.05), at(e, s1, 3.05), at(e, s1, 2.55, 1.3), at(e, s0, 2.55, 1.3), c);
      this.solid.quad(at(e, s0, 2.55, 1.3), at(e, s1, 2.55, 1.3), at(e, s1, 2.3, 1.3), at(e, s0, 2.3, 1.3), shade(c, 0.85));
      // the sign board above it
      const w = Math.min(e.L - 0.8, 7, Math.max(2.4, e.L * 0.6));
      const sc = e.L / 2;
      const right: P = [e.n[1], -e.n[0]];
      const p = (s: number, h: number) => at(e, s, h, 0.14);
      const dir = right[0] * e.u[0] + right[1] * e.u[1] > 0 ? 1 : -1;
      const L = sc - (dir * w) / 2, R = sc + (dir * w) / 2;
      this.signs.push({ pts: [...p(L, 3.2), ...p(R, 3.2), ...p(R, 4), ...p(L, 4)], text: this.b.name ?? SIGN[this.b.type] ?? 'Shop', bg: BOARDS[hash(this.b.id + 's') % BOARDS.length] });
      this.solid.quad(at(e, sc - w / 2 - 0.05, 3.15, 0.12), at(e, sc + w / 2 + 0.05, 3.15, 0.12), at(e, sc + w / 2 + 0.05, 4.05, 0.12), at(e, sc - w / 2 - 0.05, 4.05, 0.12), pal('black'));
    }
    return out;
  }

  /** A glass band along a floor (offices, towers). */
  band(e: Edge, h0: number): Opening[] {
    if (e.L < 1.2) return [];
    this.lit = this.kind === 'office' ? 0.45 : 0.35;
    return [{ s0: 0.3, s1: e.L - 0.3, b0: h0 + 0.8, b1: h0 + this.fh - 0.25, depth: 0.12, panes: Math.max(1, Math.round((e.L - 0.6) / 3)) }];
  }

  balcony(e: Edge, o: Opening, h0: number): void {
    const g = this.solid, s0 = o.s0 - 0.3, s1 = o.s1 + 0.3, D = 1.1;
    const slab = [at(e, s0, 0, 0), at(e, s1, 0, 0), at(e, s1, 0, D), at(e, s0, 0, D)].flatMap((p) => [p[0], p[2]]);
    g.prism(slab, h0 - 0.05, h0 + 0.12, pal('concrete'), pal('concrete'));
    const rail = pal(this.r() < 0.5 ? 'glass_light' : 'metal');
    g.quad(at(e, s0, h0 + 0.12, D), at(e, s1, h0 + 0.12, D), at(e, s1, h0 + 1.1, D), at(e, s0, h0 + 1.1, D), rail);
    g.quad(at(e, s0, h0 + 0.12, 0), at(e, s0, h0 + 0.12, D), at(e, s0, h0 + 1.1, D), at(e, s0, h0 + 1.1, 0), rail);
    g.quad(at(e, s1, h0 + 0.12, D), at(e, s1, h0 + 0.12, 0), at(e, s1, h0 + 1.1, 0), at(e, s1, h0 + 1.1, D), rail);
    // a balcony door instead of a window
    o.b0 = h0 + 0.12;
    o.b1 = Math.max(o.b1, h0 + 2.3);
  }

  // --- roofs -------------------------------------------------------------------------------------

  flatRoof(poly: P[], H: number): void {
    const g = this.solid;
    const roofName = this.b.roof === 'membrane' ? 'membrane' : this.b.roof === 'glass' ? 'roof_gravel' : this.b.roof === 'pastel' ? 'roof_light' : ['roof_gravel', 'membrane', 'roof_tar', 'roof_mid'][hash(this.b.id + 'r') % 4];
    const roof = pal(roofName);
    const inner = inset(poly, 0.25);
    const P2 = inner ?? poly;
    g.flat(P2.flat(), H, roof);
    if (inner) {
      // the parapet's inside and its coping
      const cap = pal('parapet');
      for (let i = 0; i < poly.length; i++) {
        const j = (i + 1) % poly.length;
        const a = inner[i], b = inner[j], A = poly[i], Bp = poly[j];
        g.wall(a[0], a[1], b[0], b[1], H, H + 0.5, shade(this.wall, 0.92));
        g.quad([A[0], H + 0.5, A[1]], [Bp[0], H + 0.5, Bp[1]], [b[0], H + 0.5, b[1]], [a[0], H + 0.5, a[1]], cap);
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
      // stair and lift housing
      const c = this.spot(poly, x0, y0, x1, y1, 2.5);
      if (c) g.box(c[0], c[1], 3, 3.4, H, 2.8, ang, pal('concrete'), pal('stucco_grey'));
    }
    for (let i = 0; i < n; i++) {
      const c = this.spot(poly, x0, y0, x1, y1, 1);
      if (!c) continue;
      const t = this.r();
      if (t < 0.45) g.box(c[0], c[1], 1.3, 1, H, 0.9, ang, pal('metal'), pal('metal_dark'));
      else if (t < 0.6) g.column(c[0], c[1], 0.8, H, 1.8, pal('tank'), 8);
      else if (t < 0.8) g.column(c[0], c[1], 0.22, H, 0.7, pal('duct'), 6);
      else g.box(c[0], c[1], 2, 1.1, H + 0.3, 0.12, ang, pal('solar'), pal('metal_dark'));
    }
  }

  private spot(poly: P[], x0: number, y0: number, x1: number, y1: number, m: number): P | null {
    for (let k = 0; k < 8; k++) {
      const x = x0 + m + this.r() * Math.max(0, x1 - x0 - 2 * m), y = y0 + m + this.r() * Math.max(0, y1 - y0 - 2 * m);
      if (inside(poly, x, y) && inside(poly, x + m, y) && inside(poly, x - m, y) && inside(poly, x, y + m) && inside(poly, x, y - m)) return [x, y];
    }
    return null;
  }

  houseRoof(es: Edge[], H: number): void {
    const name = this.b.roof === 'terracotta' ? ['terracotta', 'terracotta_dark'][hash(this.b.id + 'r') % 2] : this.b.roof === 'pastel' ? '' : ['shingle', 'shingle_dark', 'terracotta'][hash(this.b.id + 'r') % 3];
    const col = name ? pal(name) : shade(pal(WALLS.house[hash(this.b.id + 'p') % WALLS.house.length]), 0.8);
    const gable = this.r() < 0.3;
    for (const r of rects(this.poly, es[0])) this.hip(r, H, col, gable);
  }

  /** Hip (or gable) roof over a rectangle in a local frame. */
  hip(r: Rect, H: number, col: RGB, gable: boolean): void {
    const g = this.solid, o = 0.35, slope = 0.5;
    let { s0, s1, t0, t1 } = r;
    s0 -= o;
    s1 += o;
    t0 -= o;
    t1 += o;
    const He = H - o * slope;
    const W = (p: [number, number], h: number) => [r.o[0] + r.u[0] * p[0] + r.v[0] * p[1], h, r.o[1] + r.u[1] * p[0] + r.v[1] * p[1]];
    const along = s1 - s0 >= t1 - t0;
    // work in (a, b): a along the ridge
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
  }

  /** A low gable roof (sheds, warehouses) over the footprint's box. */
  gable(poly: P[], H: number, col: RGB, slope: number): void {
    const e = edges(poly)[0];
    const r = rects(poly, e);
    for (const q of r) this.hipLow(q, H, col, slope);
  }

  hipLow(r: Rect, H: number, col: RGB, slope: number): void {
    const g = this.solid;
    const W = (s: number, t: number, h: number) => [r.o[0] + r.u[0] * s + r.v[0] * t, h, r.o[1] + r.u[1] * s + r.v[1] * t];
    const tm = (r.t0 + r.t1) / 2, rise = ((r.t1 - r.t0) / 2) * slope;
    g.quad(W(r.s0, r.t0, H), W(r.s1, r.t0, H), W(r.s1, tm, H + rise), W(r.s0, tm, H + rise), col);
    g.quad(W(r.s1, r.t1, H), W(r.s0, r.t1, H), W(r.s0, tm, H + rise), W(r.s1, tm, H + rise), shade(col, 0.88));
    g.tri(...(W(r.s0, r.t1, H) as [number, number, number]), ...(W(r.s0, r.t0, H) as [number, number, number]), ...(W(r.s0, tm, H + rise) as [number, number, number]), this.wall);
    g.tri(...(W(r.s1, r.t0, H) as [number, number, number]), ...(W(r.s1, r.t1, H) as [number, number, number]), ...(W(r.s1, tm, H + rise) as [number, number, number]), this.wall);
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
  if (S.length < 2 || T.length < 2) return [];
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

/** All the buildings of one chunk. */
export function buildChunk(list: Building[]): ChunkBuildings {
  const solid = new Geo(), glass = new Geo();
  const signs: SignQuad[] = [];
  const ranges: ChunkBuildings['ranges'] = [];
  for (const b of list) {
    const s0 = solid.count, g0 = glass.count;
    try {
      new B(b, solid, glass, signs).build();
    } catch (err) {
      console.warn('[3d] building failed', b.id, err);
    }
    ranges.push([b.id, s0, solid.count - s0, g0, glass.count - g0]);
  }
  return { solid: solid.arrays(true), glass: glass.arrays(true), ranges, signs };
}

export { hasPal };
