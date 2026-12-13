/**
 * World-detail rules (docs/world-detail-plan.md): counts the places that still look unfinished.
 *   npx tsx tools/check-detail.ts [map.json] [--list]
 * Rules (Session 1): pools without a deck, car parks with no way to a street, houses with no lot
 * line, bare open ground in home districts, dead ends without a turnaround. Later sessions add more.
 * Each rule prints a count (and with --list a few places to look at).
 */
import { readFileSync } from 'node:fs';
import type { MapData, Vec } from '../src/map/types.ts';
import { capRadius } from '../src/map/build.ts';
import { centroid, dist, pointInPoly, polyArea } from '../src/map/geom.ts';
import { districtAt } from '../src/map/gen/city/geo.ts';

const args = process.argv.slice(2);
const list = args.includes('--list');
const file = args.find((a) => !a.startsWith('--')) ?? 'public/maps/city.json';
const data = JSON.parse(readFileSync(file, 'utf8')) as MapData;
const at = (p: Vec) => `(${Math.round(p[0])},${Math.round(p[1])})`;
const HOMES = new Set(['suburb', 'westside', 'northside', 'tilted', 'uptown', 'grove', 'gables', 'villas', 'island']);
const zone = (p: Vec) => districtAt(p)?.zone ?? '';

/** A coarse grid of things by cell, for "anything near here?" questions. */
class Grid<T> {
  private m = new Map<string, T[]>();
  constructor(private c: number) {}
  add(p: Vec, v: T) {
    const k = `${Math.floor(p[0] / this.c)},${Math.floor(p[1] / this.c)}`;
    (this.m.get(k) ?? this.m.set(k, []).get(k)!).push(v);
  }
  near(p: Vec, r: number): T[] {
    const out: T[] = [];
    const n = Math.ceil(r / this.c);
    const cx = Math.floor(p[0] / this.c), cy = Math.floor(p[1] / this.c);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) out.push(...(this.m.get(`${cx + i},${cy + j}`) ?? []));
    return out;
  }
}

const breaks: Record<string, Vec[]> = {};
const flag = (rule: string, p: Vec) => (breaks[rule] ??= []).push(p);

// --- pools need a deck --------------------------------------------------------------------------------
const paved = new Grid<Vec[]>(32);
for (const l of data.lots) if (l.surface === 'travertine' || l.surface === 'deck' || l.surface === 'plaza' || l.surface === 'pavers') paved.add(centroid(l.poly), l.poly);
let pools = 0;
for (const l of data.lots) {
  if (l.kind !== 'water' || Math.abs(polyArea(l.poly)) >= 400) continue;
  pools++;
  const c = centroid(l.poly);
  // every corner of the pool, pushed 0.6 m out, should stand on paving
  const ok = l.poly.every((p) => {
    const d = dist(p, c) || 1;
    const q: Vec = [p[0] + ((p[0] - c[0]) / d) * 0.6, p[1] + ((p[1] - c[1]) / d) * 0.6];
    return paved.near(q, 40).some((poly) => pointInPoly(q, poly));
  });
  if (!ok) flag('pool without a deck', c);
}

// --- car parks reach a street ------------------------------------------------------------------------
const byId = new Map(data.nodes.map((n) => [n.id, n]));
const roadPts = new Grid<{ p: Vec; half: number }>(32);
for (const r of data.roads) {
  const a = byId.get(r.a)!, b = byId.get(r.b)!;
  const pts: Vec[] = [[a.x, a.y], ...(r.points ?? []), [b.x, b.y]];
  // (a highway's verge and embankment count as part of it)
  const half = ((r.lanesF + r.lanesB) * r.laneWidth + (r.median ?? 0)) / 2 + r.sidewalk + (r.kind === 'highway' ? 25 : 0);
  for (let i = 1; i < pts.length; i++) {
    const n = Math.ceil(dist(pts[i - 1], pts[i]) / 3);
    for (let k = 0; k <= n; k++) {
      const p: Vec = [pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * k) / n, pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * k) / n];
      roadPts.add(p, { p, half });
    }
  }
}
const drives = new Grid<Vec[]>(32);
for (const l of data.lots) if (l.kind === 'apron' || (l.kind === 'generic' && (l.surface === 'asphalt' || l.surface === 'concrete'))) drives.add(centroid(l.poly), l.poly);
const nearRoad = (q: Vec, pad: number) => roadPts.near(q, 30).some((s) => dist(s.p, q) < s.half + pad);
for (const l of data.lots) {
  if (l.kind !== 'parking') continue;
  const c = centroid(l.poly);
  const touches = l.poly.some((p) => nearRoad(p, 3)) || drives.near(c, 80).some((d) => d.some((p) => l.poly.some((q) => dist(p, q) < 3)) || d.some((p) => pointInPoly(p, l.poly)));
  if (!touches) flag('car park with no way to a street', c);
}

// --- houses have lot lines ----------------------------------------------------------------------------
const wallPts = new Grid<Vec>(32);
for (const w of data.walls ?? []) for (const p of w.pts) wallPts.add(p, p);
let houses = 0;
for (const b of data.buildings) {
  if (b.type !== 'house') continue;
  const c = centroid(b.poly);
  if (!HOMES.has(zone(c))) continue;
  houses++;
  if (!wallPts.near(c, 30).some((p) => dist(p, c) < 26)) flag('house with no hedge, wall or fence', c);
}

// --- bare open ground in the home districts ---------------------------------------------------------------
// (an 8 m grid; a point is bare if nothing at all stands or lies within 11 m of it)
const things = new Grid<Vec>(24);
for (const b of data.buildings) for (const p of [...b.poly, centroid(b.poly)]) things.add(p, p);
for (const p of data.props) things.add([p.x, p.y], [p.x, p.y]);
for (const w of data.walls ?? []) for (const p of w.pts) things.add(p, p);
for (const l of data.lots) if (l.kind !== 'land' && l.kind !== 'sea' && l.kind !== 'water' && Math.abs(polyArea(l.poly)) < 20000) for (const p of l.poly) things.add(p, p);
const B = data.bounds;
const bare: Vec[] = [];
for (let x = B.x0; x < B.x1; x += 8)
  for (let y = B.y0; y < B.y1; y += 8) {
    const q: Vec = [x, y];
    // (well inside a home district: the town's edge against farmland and wild land is fine)
    if (![q, [x + 40, y], [x - 40, y], [x, y + 40], [x, y - 40]].every((p) => HOMES.has(zone(p as Vec)))) continue;
    if (things.near(q, 11).some((p) => dist(p, q) < 11)) continue;
    if (nearRoad(q, 4)) continue;
    // on land? (inside a land lot and not in water)
    bare.push(q);
  }
// clusters of bare points over ~600 m² (10+ points of 64 m²)
const seen = new Set<string>();
const key = (p: Vec) => `${p[0]},${p[1]}`;
const bareSet = new Set(bare.map(key));
for (const p of bare) {
  if (seen.has(key(p))) continue;
  const stack = [p];
  const cl: Vec[] = [];
  seen.add(key(p));
  while (stack.length) {
    const q = stack.pop()!;
    cl.push(q);
    for (const [dx, dy] of [[8, 0], [-8, 0], [0, 8], [0, -8]]) {
      const r: Vec = [q[0] + dx, q[1] + dy];
      if (bareSet.has(key(r)) && !seen.has(key(r))) (seen.add(key(r)), stack.push(r));
    }
  }
  if (cl.length >= 10) flag('bare ground over 600 m² (home districts)', cl[Math.floor(cl.length / 2)]);
}

// --- dead ends have a turnaround -----------------------------------------------------------------------
const deg = new Map<string, number>();
for (const r of data.roads) for (const id of [r.a, r.b]) deg.set(id, (deg.get(id) ?? 0) + 1);
for (const r of data.roads) {
  for (const id of [r.a, r.b]) {
    const n = byId.get(id)!;
    if (deg.get(id) !== 1 || (n.level ?? 0) || r.kind === 'highway' || r.kind === 'alley') continue;
    if (!capRadius(r)) flag('dead end without a turnaround', [n.x, n.y]);
  }
}

console.log(`checked ${pools} pools, ${houses} houses in the home districts, ${data.lots.filter((l) => l.kind === 'parking').length} car parks`);
const rules = ['pool without a deck', 'car park with no way to a street', 'house with no hedge, wall or fence', 'bare ground over 600 m² (home districts)', 'dead end without a turnaround'];
for (const r of rules) {
  const l = breaks[r] ?? [];
  console.log(`${String(l.length).padStart(6)}  ${r}`);
  if (list && l.length) console.log('          ' + l.slice(0, 8).map(at).join(' '));
}
