/**
 * Exports one block of the city for the low-poly style test (docs/lowpoly-plan.md, phase 1):
 * the ground shapes buildMap makes (cut to a square), the buildings, props, decor, walls and edges
 * inside it, re-centred on the square's middle.
 *
 *   npx tsx tools/export-block.ts --find            list good test squares (junctions downtown)
 *   npx tsx tools/export-block.ts x y [size] [out]  export the square centred on (x, y)
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { MapData, Vec } from '../src/map/types.ts';
import { buildMap } from '../src/map/build.ts';
import { clipRect, centroid } from '../src/map/geom.ts';

const args = process.argv.slice(2);
const data = JSON.parse(readFileSync('public/maps/city.json', 'utf8')) as MapData;
const geo = buildMap(data);

const inBox = (x: number, y: number, cx: number, cy: number, h: number) => Math.abs(x - cx) <= h && Math.abs(y - cy) <= h;

if (args[0] === '--find') {
  const h = 90;
  const out: [number, string][] = [];
  for (const n of geo.nodes.values()) {
    if (n.ends.length < 4 || n.node.level) continue;
    const { x, y } = n.node;
    const B = data.buildings.filter((b) => {
      const c = centroid(b.poly);
      return inBox(c[0], c[1], x, y, h);
    });
    const t = (k: string) => B.filter((b) => b.type === k).length;
    const shops = B.filter((b) => ['store', 'restaurant', 'fastfood', 'bar', 'pharmacy', 'laundromat', 'barber', 'office', 'hotel'].includes(b.type)).length;
    const P = data.props.filter((p) => inBox(p.x, p.y, x, y, h));
    const c = (k: string) => P.filter((p) => p.type === k).length;
    const tpl = data.lots.filter((l) => l.tpl && l.poly && inBox(centroid(l.poly)[0], centroid(l.poly)[1], x, y, h)).length;
    const water = data.lots.filter((l) => l.use === 'water' && l.poly && inBox(centroid(l.poly)[0], centroid(l.poly)[1], x, y, h)).length;
    if (tpl || water) continue;
    const tall = B.filter((b) => b.floors >= 4).length;
    const score = Math.min(shops, 6) * 3 + Math.min(t('apartment'), 3) * 3 + Math.min(t('house'), 4) * 2 + Math.min(tall, 3) * 2 + Math.min(c('palm'), 8) + Math.min(c('parked_car'), 6) + Math.min(c('streetlight'), 4) + Math.min(c('tree'), 4);
    out.push([score, `${x.toFixed(0)} ${y.toFixed(0)}  shops ${shops} apt ${t('apartment')} house ${t('house')} tall ${tall} palm ${c('palm')} car ${c('parked_car')} light ${c('streetlight')} tree ${c('tree')} bldg ${B.length}`]);
  }
  out.sort((a, b) => b[0] - a[0]);
  for (const [s, l] of out.slice(0, 15)) console.log(s, l);
  process.exit(0);
}

const cx = Number(args[0]), cy = Number(args[1]);
const size = Number(args[2] ?? 180);
const file = args[3] ?? 'assets/lowpoly/test-block.json';
const h = size / 2;
const x0 = cx - h, y0 = cy - h, x1 = cx + h, y1 = cy + h;
const loc = (p: Vec): Vec => [Math.round((p[0] - cx) * 100) / 100, Math.round((p[1] - cy) * 100) / 100];

const shapes = [];
for (const s of geo.shapes) {
  if (s.deck || s.img) continue;
  const pts = clipRect(s.pts, x0, y0, x1, y1);
  if (pts.length < 3) continue;
  shapes.push({ layer: s.layer, mat: s.mat, pts: pts.map(loc) });
}
const buildings = data.buildings
  .filter((b) => {
    const c = centroid(b.poly);
    return inBox(c[0], c[1], cx, cy, h - 4);
  })
  .map((b) => ({ id: b.id, type: b.type, floors: b.floors, name: b.name, poly: b.poly.map(loc), entrances: b.entrances }));
const props = [...data.props, ...geo.decor]
  .filter((p) => inBox(p.x, p.y, cx, cy, h))
  .map((p) => ({ ...p, ...{ x: Math.round((p.x - cx) * 100) / 100, y: Math.round((p.y - cy) * 100) / 100 } }));
// cut a line to the square (Liang-Barsky per segment); a wall that leaves and comes back becomes several walls
function clipLine(pts: [number, number][]): [number, number][][] {
  const out: [number, number][][] = [];
  let run: [number, number][] = [];
  const x0 = cx - h, x1 = cx + h, y0 = cy - h, y1 = cy + h;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const dx = bx - ax, dy = by - ay;
    let t0 = 0, t1 = 1, ok = true;
    for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]] as [number, number][]) {
      if (p === 0) { if (q < 0) ok = false; continue; }
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
    }
    if (!ok || t0 > t1) { if (run.length > 1) out.push(run); run = []; continue; }
    const a: [number, number] = [ax + dx * t0, ay + dy * t0], b: [number, number] = [ax + dx * t1, ay + dy * t1];
    if (!run.length) run.push(a);
    run.push(b);
    if (t1 < 1) { if (run.length > 1) out.push(run); run = []; }
  }
  if (run.length > 1) out.push(run);
  return out;
}
const walls = (data.walls ?? []).flatMap((w) => clipLine(w.pts as [number, number][]).map((pts) => ({ ...w, pts: pts.map(loc) })));
// traffic lanes (for parking test cars on the road): points every 2 m with the heading
const lanes: { pts: [number, number, number][] }[] = [];
for (const l of geo.lanes.lanes.values()) {
  const pts: [number, number, number][] = [];
  for (let s = 0; s < l.line.length; s += 2) {
    const { p, t } = l.line.at(s);
    if (inBox(p[0], p[1], cx, cy, h - 2)) pts.push([Math.round((p[0] - cx) * 100) / 100, Math.round((p[1] - cy) * 100) / 100, Math.round(Math.atan2(t[1], t[0]) * 1000) / 1000]);
  }
  if (pts.length > 4) lanes.push({ pts });
}
const edges = (data.edges ?? []).flatMap((e) => clipLine(e.pts as [number, number][]).map((pts) => ({ ...e, pts: pts.map(loc) })));

mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify({ centre: [cx, cy], size, shapes, buildings, props, walls, edges, lanes }));
const mats = new Map<string, number>();
for (const s of shapes) mats.set(`${s.layer}:${s.mat}`, (mats.get(`${s.layer}:${s.mat}`) ?? 0) + 1);
const pk = new Map<string, number>();
for (const p of props) pk.set(p.type === 'extra' || p.type === 'decal' ? `${p.type}:${(p as { sp?: string }).sp}` : p.type, (pk.get(p.type === 'extra' || p.type === 'decal' ? `${p.type}:${(p as { sp?: string }).sp}` : p.type) ?? 0) + 1);
console.log(file, 'shapes', shapes.length, 'buildings', buildings.length, 'props', props.length, 'walls', walls.length, 'edges', edges.length);
console.log('mats', [...mats].sort().map(([k, v]) => `${k}=${v}`).join(' '));
console.log('props', [...pk].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(' '));
console.log('buildings', buildings.map((b) => `${b.type}/${b.floors}`).join(' '));
