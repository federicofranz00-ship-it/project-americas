/**
 * Generates the city into public/maps/city.json.
 *   npm run gen:map            (refuses to overwrite an edited map)
 *   npm run gen:map -- --force (regenerate from scratch)
 *   add --streets for streets and ground only (no buildings or props)
 *   add --out file to write somewhere else
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import type { LotTemplate } from '../src/map/gen/city/templates.ts';
import { generateCity } from '../src/map/gen/city/index.ts';
import { buildMap } from '../src/map/build.ts';

const oi = process.argv.indexOf('--out');
const out = oi > 0 ? process.argv[oi + 1] : 'public/maps/city.json';
if (existsSync(out) && !process.argv.includes('--force')) {
  console.error(`${out} exists (it may have editor changes). Use --force to regenerate.`);
  process.exit(1);
}
// painted lot templates (docs/lot-templates.md); --no-templates: all procedural
const templates: LotTemplate[] = [];
if (!process.argv.includes('--no-templates') && existsSync('public/assets/lots'))
  for (const n of readdirSync('public/assets/lots'))
    if (existsSync(`public/assets/lots/${n}/lot.json`)) templates.push({ ...JSON.parse(readFileSync(`public/assets/lots/${n}/lot.json`, 'utf8')), name: n });
const t0 = performance.now();
const { net: _net, zoneReport, ...map } = generateCity(11, { streetsOnly: process.argv.includes('--streets'), plots: !process.argv.includes('--no-plots'), templates });
void _net;
const t1 = performance.now();
const geo = buildMap(map);
const t2 = performance.now();
writeFileSync(out, JSON.stringify(map));
const count: Record<string, number> = {};
for (const b of map.buildings) count[b.type] = (count[b.type] ?? 0) + 1;
console.log(`nodes ${map.nodes.length}, roads ${map.roads.length}, buildings ${map.buildings.length}, lots ${map.lots.length}, props ${map.props.length}`);
console.log('buildings by type', count);
console.log(`shapes ${geo.shapes.length}, lanes ${geo.lanes.lanes.size}, connectors ${geo.lanes.connectors.length}, decor ${geo.decor.length}`);
const ctl: Record<string, number> = {};
for (const n of geo.nodes.values()) ctl[n.control] = (ctl[n.control] ?? 0) + 1;
console.log('junction control', ctl);
// what the zone pass removed (zones.ts): a high count means a rule upstream needs fixing
const zr = Object.entries(zoneReport ?? {}).sort((a, b) => b[1].length - a[1].length);
console.log(`zone pass removed ${zr.reduce((n, [, v]) => n + v.length, 0)}:`, zr.slice(0, 12).map(([k, v]) => `${k} ${v.length}`).join(', '));
if (process.argv.includes('--zones')) for (const [k, v] of zr.slice(0, 16)) console.log('  ', k.padEnd(26), v.slice(0, 8).map((q) => q.join(',')).join(' '));
console.log(`generate ${(t1 - t0).toFixed(0)} ms, build ${(t2 - t1).toFixed(0)} ms, spawn ${map.spawn.x},${map.spawn.y}`);
