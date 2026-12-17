import { Matrix, type Texture } from 'pixi.js';
import type { MapGeometry, Shape } from '../../../map/build';
import { shapeBox } from '../../../map/build';
import { clipRect, pointInPoly } from '../../../map/geom';
import type { Vec } from '../../../map/types';

/**
 * Ground wear (city overhaul Phase 5): painted stains, cracks, patches and worn spots (cut from
 * the Flow sheets in assets/raw/wear by tools/wear-cut.ts) scattered over the ground as it is
 * baked: a few everywhere, more where wear belongs (junctions, shop doors, car parks, alleys).
 * Placement is a pure function of world position, so chunks agree at their edges.
 */

/** Which sheet of patches each ground material draws from. */
export const WEAR_SET: Record<string, string> = {
  asphalt: 'asphalt',
  alley: 'asphalt',
  parking: 'asphalt',
  asphalt_old: 'asphalt',
  sidewalk: 'sidewalk',
  plaza: 'sidewalk',
  pavers: 'sidewalk',
  travertine: 'sidewalk',
  concrete: 'concrete',
  slab: 'concrete',
  paver_drive: 'concrete',
  grass: 'grass',
  lawn: 'grass',
  lawn_dry: 'grass',
  pasture: 'grass',
  dirt: 'dirt',
  gravel: 'dirt',
  fallow: 'dirt',
};

/** Chance of a patch per CELL, by material (before the hot spots). */
const BASE: Record<string, number> = {
  asphalt: 0.03,
  alley: 0.14,
  parking: 0.09,
  asphalt_old: 0.12,
  sidewalk: 0.045,
  plaza: 0.035,
  pavers: 0.025,
  travertine: 0.015,
  concrete: 0.06,
  slab: 0.05,
  paver_drive: 0.04,
  grass: 0.03,
  lawn: 0.02,
  lawn_dry: 0.05,
  pasture: 0.025,
  dirt: 0.08,
  gravel: 0.05,
  fallow: 0.03,
};

/** Grid the patches are dealt on, m. */
const CELL = 5;
/** The biggest patch's half-diagonal, m (cells this far outside a chunk can still reach it). */
const REACH = 4;

export interface WearPatch {
  tex: Texture;
  /** Size, m. */
  w: number;
  h: number;
}

/** Hot spots: junctions (asphalt) and shop doors (sidewalk and concrete). */
export class WearField {
  private cells = new Map<string, [number, number, number, string][]>();

  constructor(geo: MapGeometry) {
    for (const n of geo.nodes.values())
      if (n.ends.length >= 3 && !n.node.level) this.add(n.node.x, n.node.y, 16, 'asphalt');
    for (const b of geo.data.buildings) {
      if (b.type === 'house') continue;
      for (const e of b.entrances) {
        if (e.kind !== 'front' && e.kind !== 'service') continue;
        const a = b.poly[e.edge], c = b.poly[(e.edge + 1) % b.poly.length];
        if (!a || !c) continue;
        const x = a[0] + (c[0] - a[0]) * e.t, y = a[1] + (c[1] - a[1]) * e.t;
        this.add(x, y, 7, 'sidewalk');
        this.add(x, y, 7, 'concrete');
      }
    }
  }

  private add(x: number, y: number, r: number, set: string): void {
    const k = `${Math.floor(x / 32)},${Math.floor(y / 32)}`;
    let l = this.cells.get(k);
    if (!l) this.cells.set(k, (l = []));
    l.push([x, y, r, set]);
  }

  /** 1 away from hot spots, up to 4 at their centre (2.2 at junctions). */
  boost(x: number, y: number, set: string): number {
    let b = 1;
    const cx = Math.floor(x / 32), cy = Math.floor(y / 32);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const [hx, hy, r, s] of this.cells.get(`${cx + i},${cy + j}`) ?? []) {
          if (s !== set) continue;
          const d = Math.hypot(x - hx, y - hy);
          if (d < r) b = Math.max(b, 1 + (set === 'asphalt' ? 1.2 : 3) * (1 - d / r));
        }
    return b;
  }
}

/** One patch to draw once its layer is done (so the next road piece over a junction does not cover it). */
export interface WearDraw {
  shape: Shape;
  c: Vec;
  poly: Vec[];
  tex: Texture;
  alpha: number;
  matrix: Matrix;
}

/** `subject` (any simple polygon) cut to the convex polygon `clip` (Sutherland-Hodgman). */
function clipConvex(subject: Vec[], clip: Vec[]): Vec[] {
  let area = 0;
  for (let i = 0; i < clip.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sg = area >= 0 ? 1 : -1;
  let out = subject;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    const side = (p: Vec) => sg * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
    const inp = out;
    out = [];
    for (let k = 0; k < inp.length; k++) {
      const p = inp[k], q = inp[(k + 1) % inp.length];
      const sp = side(p), sq = side(q);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) {
        const t = sp / (sp - sq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
  }
  return out;
}

/** A small integer hash, 0..1. */
function hash(i: number, j: number, k: number): number {
  // (each input folded in and mixed in turn, then a full avalanche: a weaker mix showed the same stain
  // repeating on a regular grid)
  let h = 0x9e3779b9 ^ k;
  for (const v of [i, j]) {
    h = Math.imul(h ^ v, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
  }
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise on a 45 m grid, 0..1: wear gathers in some stretches and leaves others clean. */
function patchiness(x: number, y: number): number {
  const G = 45;
  const fx = x / G, fy = y / G, i = Math.floor(fx), j = Math.floor(fy);
  const sm = (t: number) => t * t * (3 - 2 * t);
  const tx = sm(fx - i), ty = sm(fy - j);
  const a = hash(i, j, 99) + (hash(i + 1, j, 99) - hash(i, j, 99)) * tx;
  const b = hash(i, j + 1, 99) + (hash(i + 1, j + 1, 99) - hash(i, j + 1, 99)) * tx;
  return a + (b - a) * ty;
}

const SET_SALT: Record<string, number> = { asphalt: 11, sidewalk: 23, concrete: 37, grass: 41, dirt: 53 };

/**
 * The wear patches whose centres fall in this shape, for a chunk spanning (x0, y0)-(x1, y1).
 * `pts` is the shape already clipped to the chunk.
 */
export function wearPatches(
  out: WearDraw[],
  s: Shape,
  pts: Vec[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  patches: (set: string) => WearPatch[],
  field: WearField | undefined,
): void {
  const set = WEAR_SET[s.mat];
  if (!set) return;
  const list = patches(set);
  if (!list.length) return;
  const sb = shapeBox(s);
  const ax = Math.max(sb.x0, x0 - REACH), bx = Math.min(sb.x1, x1 + REACH);
  const ay = Math.max(sb.y0, y0 - REACH), by = Math.min(sb.y1, y1 + REACH);
  if (ax >= bx || ay >= by) return;
  const salt = SET_SALT[set] ?? 1;
  const base = BASE[s.mat] ?? 0.05;
  for (let i = Math.floor(ax / CELL); i <= Math.floor(bx / CELL); i++)
    for (let j = Math.floor(ay / CELL); j <= Math.floor(by / CELL); j++) {
      const cx = (i + hash(i, j, salt + 1)) * CELL, cy = (j + hash(i, j, salt + 2)) * CELL;
      const p = Math.min(0.6, base * (field ? field.boost(cx, cy, set) : 1) * (0.15 + 1.7 * patchiness(cx, cy) ** 2));
      if (hash(i, j, salt) >= p) continue;
      const c: Vec = [cx, cy];
      if (!pointInPoly(c, s.pts)) continue;
      const pt = list[Math.floor(hash(i, j, salt + 3) * list.length)];
      const k = 0.75 + hash(i, j, salt + 4) * 0.5;
      const w = pt.w * k, h = pt.h * k;
      const rot = hash(i, j, salt + 5) * Math.PI * 2;
      // the patch's own box, cut to the shape where it crosses the shape's edge (drawing the whole shape
      // with the patch's texture instead tiled the stain across it: grids of cracks over junctions and lawns)
      const co = Math.cos(rot), si = Math.sin(rot);
      const corner = (u: number, v: number): Vec => [cx + u * co - v * si, cy + u * si + v * co];
      const box = [corner(-w / 2, -h / 2), corner(w / 2, -h / 2), corner(w / 2, h / 2), corner(-w / 2, h / 2)];
      // (quick reject: a patch wholly outside the chunk)
      if (Math.max(...box.map((q) => q[0])) < x0 || Math.min(...box.map((q) => q[0])) > x1) continue;
      if (Math.max(...box.map((q) => q[1])) < y0 || Math.min(...box.map((q) => q[1])) > y1) continue;
      const inside = box.every((q) => pointInPoly(q, s.pts));
      const poly = inside ? clipRect(box, x0, y0, x1, y1) : clipConvex(pts, box);
      if (poly.length < 3) continue;
      const t = pt.tex;
      const m = new Matrix()
        .translate(-t.width / 2, -t.height / 2)
        .scale(w / t.width, h / t.height)
        .rotate(rot)
        .translate(cx, cy);
      out.push({ shape: s, c, poly, tex: t, alpha: 0.45 + hash(i, j, salt + 6) * 0.35, matrix: m });
    }
}
