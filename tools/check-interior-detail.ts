/**
 * npx tsx tools/check-interior-detail.ts [--list]
 *
 * World detail Session 9: how furnished the interiors are. Plans the ground floor (and one upper floor)
 * of up to 60 buildings of each type and reports, by room kind, the share of rooms that are bare:
 * more than 10 m² with less than one piece of furniture per 14 m² (rugs and other floor items don't
 * count). Corridors, stairs, lifts, halls, roofs, garages and warehouses are left out.
 */
import { readFileSync } from 'node:fs';
import type { MapData } from '../src/map/types';
import { planInterior } from '../src/interior/plan';
import { spec } from '../src/interior/furniture';

const list = process.argv.includes('--list');
const data = JSON.parse(readFileSync(new URL('../public/maps/city.json', import.meta.url), 'utf8')) as MapData;
const SKIP = new Set(['corridor', 'stairs', 'elevator', 'hall', 'roof', 'garage', 'warehouse', 'concourse', 'vault']);

const byType = new Map<string, typeof data.buildings>();
for (const b of data.buildings) {
  const a = byType.get(b.type) ?? [];
  if (a.length < 60) a.push(b);
  byType.set(b.type, a);
}

const rooms = new Map<string, { n: number; bare: number; where: string[] }>();
for (const [type, bs] of byType) {
  for (const b of bs) {
    const levels = Math.max(1, b.floors ?? 1);
    for (const level of levels > 1 ? [0, 1] : [0]) {
      let plan;
      try {
        plan = planInterior(b, level);
      } catch {
        continue;
      }
      for (const r of plan.rooms) {
        if (SKIP.has(r.kind)) continue;
        const area = (r.r[2] - r.r[0]) * (r.r[3] - r.r[1]);
        if (area < 10) continue;
        const n = plan.items.filter((it) => it.room === r.id && !spec(it.type).floor && !spec(it.type).overhead).length;
        const key = `${type}/${r.kind}`;
        const s = rooms.get(key) ?? { n: 0, bare: 0, where: [] };
        s.n++;
        if (n < area / 14) {
          s.bare++;
          if (s.where.length < 4) s.where.push(`${b.id}@${level} ${Math.round(area)}m² ${n} items`);
        }
        rooms.set(key, s);
      }
    }
  }
}

const rows = [...rooms.entries()].sort((a, b) => b[1].bare - a[1].bare);
let total = 0, bare = 0;
for (const [, s] of rows) (total += s.n), (bare += s.bare);
console.log(`checked ${total} rooms in ${data.buildings.length} buildings (sampled): ${bare} bare (${Math.round((bare / total) * 100)}%)`);
for (const [k, s] of rows) {
  if (!s.bare) continue;
  console.log(`${String(s.bare).padStart(5)} / ${String(s.n).padEnd(5)} ${k}`);
  if (list) console.log('        ' + s.where.join('  '));
}
