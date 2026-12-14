/**
 * City overhaul Phase 2: blocks split into plots (docs/city-overhaul-plan.md, step 2.1).
 *
 * A block (its edges on road centre lines, the shore, corridors) is cut in two again and again,
 * each cut straight across the piece at a random point, until the pieces are plot sized. A cut is
 * kept only if both halves still touch a street, so every plot has a frontage. Deep pieces are cut
 * lengthwise first (a back line shared by the plots on either side). Every block is cut on its own
 * lines, so neighbouring blocks never line up into a grid.
 */
import type { Vec } from '../../types';
import { add, centroid, dist, dot, mul, norm, sub } from '../../geom';
import { type Block, type EdgeTag, blockArea, cut, extent, obbAngle, rayCrossings } from './split';

export interface PlotOpts {
  /** Gross plot area (m², road halves included) to aim for; drawn per cut. */
  area: () => number;
  /** Deeper than this (m, short side of the piece) and the piece gets a back line first. */
  depth: number;
  /** Least street frontage a plot must keep (m). */
  minFront: number;
  /** Least plot area (m²). */
  minArea: number;
}

export interface Frontage {
  /** The run of block edges along one road, as a chord from a to b. */
  a: Vec;
  b: Vec;
  /** the road line id (EdgeTag road) */
  road: number;
  /** the run's own points, a first, b last */
  pts: Vec[];
  len: number;
}

export interface Plot extends Block {
  fronts: Frontage[];
}

const LOT: EdgeTag = { k: 'edge' };

/** Runs of consecutive road edges with the same road, longest first. */
export function frontages(b: Block): Frontage[] {
  const n = b.pts.length;
  const runs: Frontage[] = [];
  const isRoad = (i: number) => b.tags[i].k === 'road';
  const roadOf = (i: number) => (b.tags[i] as { road: number }).road;
  // start at an edge whose predecessor is not the same road (or anywhere, if the whole ring is one road)
  let start = 0;
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n;
    if (!(isRoad(i) && isRoad(p) && roadOf(i) === roadOf(p))) {
      start = i;
      break;
    }
  }
  for (let k = 0; k < n; ) {
    const i = (start + k) % n;
    if (!isRoad(i)) {
      k++;
      continue;
    }
    const road = roadOf(i);
    const pts: Vec[] = [b.pts[i]];
    let len = 0;
    while (k < n) {
      const j = (start + k) % n;
      if (!isRoad(j) || roadOf(j) !== road) break;
      const q = b.pts[(j + 1) % n];
      len += dist(pts[pts.length - 1], q);
      pts.push(q);
      k++;
    }
    runs.push({ a: pts[0], b: pts[pts.length - 1], road, pts, len });
  }
  return runs.sort((x, y) => y.len - x.len);
}

const frontLen = (b: Block) => frontages(b).reduce((s, f) => Math.max(s, f.len), 0);

/** Cuts the piece straight across `axis` at coordinate c; null if the line misses it. */
function cutAcross(b: Block, axis: Vec, c: number): [Block, Block] | null {
  const dir: Vec = [-axis[1], axis[0]];
  const m = centroid(b.pts);
  const p0 = add(m, mul(axis, c - dot(m, axis)));
  const xs = rayCrossings(b, p0, dir);
  if (xs.length < 2) return null;
  // the pair of crossings round p0 (a concave piece can have more than two)
  let A = -1;
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i].u <= 0 && xs[i + 1].u >= 0) A = i;
  if (A < 0) {
    // p0 outside the piece: the longest pair
    let best = 0;
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const l = xs[i + 1].u - xs[i].u;
      if (l > best) (best = l), (A = i);
    }
  }
  if (A < 0 || xs[A + 1].u - xs[A].u < 1) return null;
  try {
    return cut(b, xs[A], xs[A + 1], [], LOT);
  } catch {
    return null;
  }
}

export function splitPlots(block: Block, o: PlotOpts, rand: () => number): Plot[] {
  const out: Plot[] = [];
  const go = (b: Block, target: number, level: number) => {
    const A = blockArea(b);
    if (A <= target * 1.2 || level > 14) {
      out.push({ ...b, fronts: frontages(b) });
      return;
    }
    const ang = obbAngle(b.pts);
    const long: Vec = [Math.cos(ang), Math.sin(ang)], short: Vec = [-long[1], long[0]];
    const [s0, s1] = extent(b.pts, short);
    // deep pieces: a back line first; otherwise cut across the long side
    const order = s1 - s0 > o.depth * 1.5 ? [short, long] : [long, short];
    for (const axis of order) {
      const [lo, hi] = extent(b.pts, axis);
      for (const f of [0.38 + rand() * 0.24, 0.5, 0.3, 0.7]) {
        const halves = cutAcross(b, axis, lo + (hi - lo) * f);
        if (!halves) continue;
        const [h1, h2] = halves;
        if (blockArea(h1) < o.minArea || blockArea(h2) < o.minArea) continue;
        if (frontLen(h1) < o.minFront || frontLen(h2) < o.minFront) continue;
        // each half aims at its own size: plots along one street are never all alike
        go(h1, o.area(), level + 1);
        go(h2, o.area(), level + 1);
        return;
      }
    }
    out.push({ ...b, fronts: frontages(b) });
  };
  if (frontLen(block) >= o.minFront) go(block, o.area(), 0);
  return out;
}

/** The chord's frame: t along the street (a to b), n into the plot. */
export function frontFrame(f: Frontage, plot: Vec[]): { o: Vec; t: Vec; n: Vec; bulge: number } {
  const t = norm(sub(f.b, f.a));
  let n: Vec = [-t[1], t[0]];
  const c = centroid(plot);
  if (dot(sub(c, f.a), n) < 0) n = mul(n, -1);
  // how far the run bows into the plot past its chord
  let bulge = 0;
  for (const p of f.pts) bulge = Math.max(bulge, dot(sub(p, f.a), n));
  return { o: f.a, t, n, bulge };
}

/** The stretch [u0, u1] along t of the plot at distance v from the frame's origin line. */
export function spanAt(plot: Block, o: Vec, t: Vec, n: Vec, v: number, near: number): [number, number] | null {
  const xs = rayCrossings(plot, add(o, mul(n, v)), t);
  let best: [number, number] | null = null, bd = Infinity;
  for (let i = 0; i + 1 < xs.length; i += 2) {
    const a = xs[i].u, b = xs[i + 1].u;
    const d = near < a ? a - near : near > b ? near - b : 0;
    if (d < bd) (bd = d), (best = [a, b]);
  }
  return best;
}
