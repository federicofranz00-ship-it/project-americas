/**
 * Things placed on top of each other or in the wrong ground (the screenshot review, Dec 2026):
 * hedges and fences standing in water, trees and palms in water, trampolines on pools, boats on roads
 * or bridges, a volleyball court on a pier, polygons with a stray corner far off (hairline slivers).
 *   npx tsx tools/check-overlaps.ts [map.json] [--list]
 */
import { readFileSync } from 'node:fs';
import type { MapData, Vec } from '../src/map/types.ts';
import { centroid, dist, pointInPoly } from '../src/map/geom.ts';
import { waterTest } from '../src/map/water.ts';
import { allowed, propKey, zoneMap } from '../src/map/gen/city/zones.ts';

const args = process.argv.slice(2);
const list = args.includes('--list');
const file = args.find((a) => !a.startsWith('--')) ?? 'public/maps/city.json';
const data = JSON.parse(readFileSync(file, 'utf8')) as MapData;
const wet = waterTest(data);
const out: Record<string, Vec[]> = {};
const flag = (k: string, p: Vec) => (out[k] ??= []).push(p);

// walls in water: a piece whose midpoint is wet
for (const w of data.walls ?? [])
  for (let i = 0; i + 1 < w.pts.length; i++) {
    const m: Vec = [(w.pts[i][0] + w.pts[i + 1][0]) / 2, (w.pts[i][1] + w.pts[i + 1][1]) / 2];
    if (wet(m) && wet([m[0] + 0.8, m[1]]) && wet([m[0] - 0.8, m[1]])) {
      flag(`${w.kind} in water`, m);
      break;
    }
  }
// trees in water
for (const p of data.props) if ((p.type === 'palm' || p.type === 'tree') && wet([p.x, p.y])) flag('tree or palm in water', [p.x, p.y]);
// trampolines (and other yard things) on pools
const pools = data.lots.filter((l) => l.kind === 'water' && Math.abs(area(l.poly)) < 200).map((l) => l.poly);
for (const p of data.props)
  if (p.type === 'trampoline' || (p.type === 'extra' && p.sp && /playset|hot_tub|fire_pit|sandbox/.test(p.sp)))
    for (const P of pools) if (dist(centroid(P), [p.x, p.y]) < 12 && (pointInPoly([p.x, p.y], P) || P.some((q) => dist(q, [p.x, p.y]) < 1.6))) flag(`${p.type === 'trampoline' ? 'trampoline' : p.sp} on a pool`, [p.x, p.y]);
// boats on roads: a boat within its half-length of a road line
const nodes = new Map(data.nodes.map((n) => [n.id, [n.x, n.y] as Vec]));
const segs: [Vec, Vec, number][] = [];
for (const r of data.roads) {
  const c = [nodes.get(r.a)!, ...(r.points ?? []), nodes.get(r.b)!];
  const half = (r.lanesF + r.lanesB) * r.laneWidth / 2 + (r.median ?? 0) / 2 + r.sidewalk;
  for (let i = 0; i + 1 < c.length; i++) segs.push([c[i], c[i + 1], half]);
}
const segDist = (p: Vec, a: Vec, b: Vec) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
const BOATLEN: Record<string, number> = { boat_cruiser: 5.5, boat_sail: 4.5, boat_console: 3.5, boat_pontoon: 3.5, yacht: 9, cargo: 40, ferry: 16, tug: 5.5, fishing: 6, speedboat: 3.6, jetski: 1.6 };
const yards = data.lots.filter((l) => l.kind === 'generic' && l.surface === 'concrete');
for (const p of data.props)
  if (p.type === 'boat' || (p.type === 'extra' && p.sp && /^boat_/.test(p.sp))) {
    const L = BOATLEN[p.type === 'boat' ? p.variant ?? 'speedboat' : p.sp!] ?? 4;
    {
      const fwd: Vec = [Math.cos(p.rot ?? 0), Math.sin(p.rot ?? 0)];
      const dry = [-0.8, 0, 0.8].filter((k) => !wet([p.x + fwd[0] * L * k, p.y + fwd[1] * L * k])).length;
      // (boats up on stands in the boatyard are meant to be dry)
      if (dry >= 2 && !yards.some((l) => Math.abs(l.poly[0][0] - p.x) < 150 && pointInPoly([p.x, p.y], l.poly))) flag(`${p.type === 'boat' ? p.variant : p.sp} on dry ground`, [p.x, p.y]);
    }
    // (the hull's half-length round its centre: no road or bridge deck inside that)
    if (segs.some(([a, b, h]) => Math.abs(a[0] - p.x) < 400 && segDist([p.x, p.y], a, b) < h + L * 0.5)) flag(`${p.type === 'boat' ? p.variant : p.sp} on a road or bridge`, [p.x, p.y]);
  }
// a volleyball court on a pier or boardwalk
const walks = data.lots.filter((l) => l.surface === 'boardwalk').map((l) => l.poly);
for (const p of data.props) if (p.type === 'extra' && p.sp === 'volleyball' && walks.some((P) => Math.abs(P[0][1] - p.y) < 30 && (pointInPoly([p.x, p.y], P) || P.some((q) => dist(q, [p.x, p.y]) < 9)))) flag('volleyball court on a pier', [p.x, p.y]);
// slivers: a lot with a corner more than 1.5 km from its centre
for (const l of data.lots) {
  if (l.kind === 'sea' && l.surface === 'deep') continue;
  const c = centroid(l.poly);
  const xs = l.poly.map((q) => q[0]);
  const span = Math.max(...xs) - Math.min(...xs);
  if (l.poly.length < 60 && span > 1500 && l.kind !== 'land') flag('lot with a stray far corner', c);
}

// the zone rules (Phase 4, zones.ts): the generator's last pass removes what breaks them, so this should be empty
const zoneAt = zoneMap(data);
for (const p of data.props) if (!allowed(p, zoneAt)) flag(`${propKey(p)} outside its zones`, [p.x, p.y]);

function area(P: Vec[]) {
  let s = 0;
  for (let i = 0; i < P.length; i++) s += P[i][0] * P[(i + 1) % P.length][1] - P[(i + 1) % P.length][0] * P[i][1];
  return s / 2;
}

const at = (p: Vec) => `(${Math.round(p[0])},${Math.round(p[1])})`;
const keys = Object.keys(out).sort();
if (!keys.length) console.log('OK: nothing on top of anything else');
for (const k of keys) {
  console.log(`${String(out[k].length).padStart(6)}  ${k}`);
  if (list) console.log('          ' + out[k].slice(0, 25).map(at).join(' '));
}
