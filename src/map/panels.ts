import type { Vec, Wall } from './types';

/**
 * Fences, chain-link and hedges come in short panels a car can knock down (Dec 2026): each panel is
 * its own collider and its own drawn piece, so ramming one at speed flattens just that stretch.
 * Masonry walls and road barriers stay whole and solid.
 */

/** Closing speed (m/s) a car needs to flatten a panel of each kind, and the share of speed it keeps. */
export const PANEL_BREAK: Partial<Record<Wall['kind'], { speed: number; keep: number; len: number }>> = {
  fence: { speed: 3.5, keep: 0.88, len: 2.4 },
  chainlink: { speed: 4.5, keep: 0.85, len: 3 },
  hedge: { speed: 5, keep: 0.8, len: 3 },
};

export interface Panel {
  id: string;
  wall: Wall;
  /** The panel's stretch of the wall's line. */
  pts: Vec[];
  /** Distance along the wall where it starts (keeps strip textures continuous). */
  s0: number;
}

/** Panels knocked down so far this session: id -> the direction it fell (world angle). */
export const broken = new Map<string, number>();

/** Splits a breakable wall into panels about `len` long (the last ones share out the remainder). */
export function wallPanels(w: Wall): Panel[] {
  const spec = PANEL_BREAK[w.kind];
  if (!spec || w.pts.length < 2) return [];
  const seg: number[] = [];
  let total = 0;
  for (let i = 0; i + 1 < w.pts.length; i++) {
    const d = Math.hypot(w.pts[i + 1][0] - w.pts[i][0], w.pts[i + 1][1] - w.pts[i][1]);
    seg.push(d);
    total += d;
  }
  if (total < 0.05) return [];
  const n = Math.max(1, Math.round(total / spec.len));
  const step = total / n;
  const at = (s: number): { p: Vec; i: number } => {
    let acc = 0;
    for (let i = 0; i < seg.length; i++) {
      if (s <= acc + seg[i] || i === seg.length - 1) {
        const t = seg[i] > 0 ? Math.min(1, (s - acc) / seg[i]) : 0;
        const a = w.pts[i], b = w.pts[i + 1];
        return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], i };
      }
      acc += seg[i];
    }
    return { p: w.pts[w.pts.length - 1], i: seg.length - 1 };
  };
  const out: Panel[] = [];
  for (let k = 0; k < n; k++) {
    const s0 = k * step, s1 = (k + 1) * step;
    const A = at(s0), B = at(s1);
    // corners inside the panel are kept so it follows the line
    const pts: Vec[] = [A.p];
    for (let i = A.i + 1; i <= B.i; i++) pts.push(w.pts[i]);
    pts.push(B.p);
    const clean = pts.filter((p, j) => j === 0 || Math.hypot(p[0] - pts[j - 1][0], p[1] - pts[j - 1][1]) > 0.01);
    if (clean.length >= 2) out.push({ id: `${w.id}:${k}`, wall: w, pts: clean, s0 });
  }
  return out;
}
