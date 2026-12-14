/**
 * The plots-first layout (city overhaul Phase 2, docs/city-overhaul-plan.md):
 * - buildings overlapping each other (anywhere on the map);
 * - plot buildings not squared to the nearest street (long or short wall more than 3° off the road);
 * - how many buildings stand on plots, by district.
 *   npx tsx tools/check-plots.ts [map.json] [--list]
 */
import { readFileSync } from 'node:fs';
import type { MapData, Vec } from '../src/map/types.ts';
import { catmullRom, centroid, dist, pointInPoly } from '../src/map/geom.ts';
import { districtAt } from '../src/map/gen/city/geo.ts';

const args = process.argv.slice(2);
const list = args.includes('--list');
const file = args.find((a) => !a.startsWith('--')) ?? 'public/maps/city.json';
const data = JSON.parse(readFileSync(file, 'utf8')) as MapData;
const out: Record<string, Vec[]> = {};
const flag = (k: string, p: Vec) => (out[k] ??= []).push(p);

// a coarse grid of buildings
const CELL = 64;
const grid = new Map<string, number[]>();
const box = data.buildings.map((b) => {
  const xs = b.poly.map((p) => p[0]), ys = b.poly.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
});
box.forEach(([x0, y0, x1, y1], i) => {
  for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++)
    for (let gy = Math.floor(y0 / CELL); gy <= Math.floor(y1 / CELL); gy++) (grid.get(`${gx},${gy}`) ?? grid.set(`${gx},${gy}`, []).get(`${gx},${gy}`)!).push(i);
});
/** Does polygon a reach into b (a vertex or edge midpoint of a well inside b)? */
const inside = (a: Vec[], b: Vec[]) => {
  const c = centroid(b);
  for (let i = 0; i < a.length; i++) {
    const p = a[i], q = a[(i + 1) % a.length];
    for (const s of [p, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] as Vec]) {
      // pulled 0.3 m toward b's middle so walls that only touch don't count
      const d = dist(s, c) || 1;
      const t: Vec = [s[0] + ((c[0] - s[0]) / d) * 0.3, s[1] + ((c[1] - s[1]) / d) * 0.3];
      if (pointInPoly(s, b) && pointInPoly(t, b)) return true;
    }
  }
  return false;
};
const seen = new Set<string>();
for (const cell of grid.values())
  for (let x = 0; x < cell.length; x++)
    for (let y = x + 1; y < cell.length; y++) {
      const i = cell[x], j = cell[y];
      const key = i < j ? `${i},${j}` : `${j},${i}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const A = box[i], B = box[j];
      if (A[2] < B[0] || B[2] < A[0] || A[3] < B[1] || B[3] < A[1]) continue;
      const a = data.buildings[i].poly, b = data.buildings[j].poly;
      if (inside(a, b) || inside(b, a)) flag('buildings overlapping', centroid(a));
    }

// road directions, sampled
const nodes = new Map(data.nodes.map((n) => [n.id, [n.x, n.y] as Vec]));
const RC = 48;
const rgrid = new Map<string, [Vec, Vec][]>();
for (const r of data.roads) {
  if (r.kind === 'highway') continue;
  const pts = catmullRom([nodes.get(r.a)!, ...(r.points ?? []), nodes.get(r.b)!], 3);
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    const m: Vec = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const key = `${Math.floor(m[0] / RC)},${Math.floor(m[1] / RC)}`;
    (rgrid.get(key) ?? rgrid.set(key, []).get(key)!).push([a, b]);
  }
}
const segDist = (p: Vec, a: Vec, b: Vec) => {
  const ab: Vec = [b[0] - a[0], b[1] - a[1]];
  const l2 = ab[0] * ab[0] + ab[1] * ab[1] || 1e-9;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / l2));
  return dist(p, [a[0] + ab[0] * t, a[1] + ab[1] * t]);
};
const byZone: Record<string, [number, number]> = {};
for (const b of data.buildings) {
  const z = districtAt(centroid(b.poly))?.zone ?? '-';
  const e = (byZone[z] ??= [0, 0]);
  e[1]++;
  if (!b.plot) continue;
  e[0]++;
  // the nearest street, and the angle between it and the building's longest wall
  const c = centroid(b.poly);
  let best: [Vec, Vec] | null = null, bd = Infinity;
  const gx = Math.floor(c[0] / RC), gy = Math.floor(c[1] / RC);
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++)
      for (const s of rgrid.get(`${gx + i},${gy + j}`) ?? []) {
        const d = segDist(c, s[0], s[1]);
        if (d < bd) (bd = d), (best = s);
      }
  if (!best) continue;
  let wl = 0, wa = 0;
  for (let i = 0; i < b.poly.length; i++) {
    const p = b.poly[i], q = b.poly[(i + 1) % b.poly.length];
    const l = dist(p, q);
    if (l > wl) (wl = l), (wa = Math.atan2(q[1] - p[1], q[0] - p[0]));
  }
  const ra = Math.atan2(best[1][1] - best[0][1], best[1][0] - best[0][0]);
  let d = Math.abs(((wa - ra) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
  d = Math.min(d, Math.PI / 2 - d);
  if ((d * 180) / Math.PI > 3) flag('plot building not squared to its street (>3°)', c);
}

console.log(`checked ${data.buildings.length} buildings`);
for (const [z, [p, n]] of Object.entries(byZone).sort()) if (p) console.log(`  ${z.padEnd(10)} ${p} of ${n} on plots`);
for (const k of ['buildings overlapping', 'plot building not squared to its street (>3°)']) {
  const v = out[k] ?? [];
  console.log(`${String(v.length).padStart(6)}  ${k}`);
  if (list) for (const p of v.slice(0, 15)) console.log(`          ${p[0].toFixed(0)},${p[1].toFixed(0)}`);
}
