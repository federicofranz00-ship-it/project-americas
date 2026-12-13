/**
 * Renders a map (or a region of it) to PNG through SVG, for checking geometry without the game.
 *   npx tsx tools/preview-map.ts <out.png> [x0 y0 x1 y1] [pxPerMeter] [--lanes] [--map file.json]
 */
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { buildMap } from '../src/map/build.ts';
import type { MapData } from '../src/map/types.ts';

const args = process.argv.slice(2);
const mapArg = args.indexOf('--map');
const mapFile = mapArg >= 0 ? args.splice(mapArg, 2)[1] : 'public/maps/city.json';
const out = args[0];
const nums = args.slice(1).filter((a) => !a.startsWith('--')).map(Number);
const map = JSON.parse(readFileSync(mapFile, 'utf8')) as MapData;
const geo = buildMap(map);
const [x0, y0, x1, y1] = nums.length >= 4 ? nums : [map.bounds.x0, map.bounds.y0, map.bounds.x1, map.bounds.y1];
const ppm = nums[4] ?? Math.min(4, 2000 / (x1 - x0));
const COL: Record<string, string> = {
  grass: '#6b8f42', dirt: '#8f7a58', concrete: '#b3ada2', plaza: '#cdbfa6', parking: '#4a4a4e', sand: '#e2cf9c', water: '#2b86a8', pool: '#4fc3d9', lake: '#2f6f7a', marsh: '#5e7446', mangrove: '#3b5a33', crops: '#8c9f50', shallows: '#3197b3', shoal: '#4fb0c0', barrier: '#c9c4b8', fence: '#55595f', wall: '#a59c8c', pavers: '#b36b4f', gravel: '#aaa497', slab: '#a9a59b', asphalt_old: '#4a4a4c', boardwalk: '#9c8a70', wetsand: '#c6b07c', foam: '#e8f2f0',
  travertine: '#e6d9bf', dune: '#d9c99a', riprap: '#8a8478', boat_ramp: '#a8a49a', e_seawall: '#d0cdc4', e_riprap: '#7a7468', e_wrack: '#6a5a3a', e_parapet: '#d0cdc4', e_dune_fence: '#8a7a60', e_dock: '#9a8a70', e_beach_mat: '#d8c8a0', e_bumpers: '#2a2a2a', e_lights: '#ffe9b0', e_canopy: '#c4c8cc', e_pipes: '#9a9890', e_track: '#a08a64', e_ditch: '#4f6a3e', e_hedgerow: '#34502a', e_boardwalk: '#8f8576', marsh_open: '#8f8d62', hammock: '#3c5a2c', sugarcane: '#6f9a3e', citrus: '#4f7a34', tomato: '#4a5a3a', pasture: '#8aa050', fallow: '#6e5a40', reef: '#3fb8c0', brick: '#9a5a42', paver_drive: '#9c958a', cobble: '#8f8a80', terracotta: '#c97a52', mulch: '#5a3a28', flowerbed: '#6f7a3a', lawn: '#6b9a3f', lawn_dry: '#9a9a5a', groundcover: '#3c5a2c', deck: '#9a7a5a',
  s_hedge_box: '#3f6a2a', s_hedge_ficus: '#2a4a22', s_hedge_flower: '#5a7a32', s_wall_stucco: '#ece6d8', s_wall_peach: '#f1cdb0', s_wall_mint: '#c9e8d6', s_wall_sky: '#c9e0ef', s_wall_coral: '#c9b089', s_fence_wood: '#9a7650', s_fence_pool: '#222', s_chainlink: '#9aa1a8', e_coping: '#efe4cc', e_bed: '#46582e', e_edging: '#a85a3e', e_curb: '#d8d3c8',
  asphalt: '#38383d', alley: '#4a4542', sidewalk: '#c8c2b5', curb: '#e8e4da', mark_white: '#f3f1ea', mark_yellow: '#f1c33c', shadow: 'rgba(10,12,20,0.3)',
};
const P = (pts: [number, number][]) => pts.map(([x, y]) => `${((x - x0) * ppm).toFixed(1)},${((y - y0) * ppm).toFixed(1)}`).join(' ');
const inView = (pts: [number, number][]) => pts.some(([x, y]) => x > x0 - 60 && x < x1 + 60 && y > y0 - 60 && y < y1 + 60);
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round((x1 - x0) * ppm)}" height="${Math.round((y1 - y0) * ppm)}">`;
const tiny = ppm < 0.5 ? (s: { mat: string }) => s.mat.startsWith('mark') || s.mat === 'curb' : () => false;
for (const s of geo.shapes) if (!tiny(s) && inView(s.pts)) svg += `<polygon points="${P(s.pts)}" fill="${COL[s.mat] ?? '#f0f'}"/>`;
for (const b of map.buildings) if (inView(b.poly)) {
  const c = b.key ? '#e85d5d' : b.type === 'house' ? '#c0673f' : b.type === 'warehouse' ? '#9aa4ad' : '#e2e0d9';
  svg += `<polygon points="${P(b.poly)}" fill="${c}" stroke="#222" stroke-width="1"/>`;
  for (const e of b.entrances) {
    const a = b.poly[e.edge], q = b.poly[(e.edge + 1) % b.poly.length];
    const p: [number, number] = [a[0] + (q[0] - a[0]) * e.t, a[1] + (q[1] - a[1]) * e.t];
    svg += `<circle cx="${(p[0] - x0) * ppm}" cy="${(p[1] - y0) * ppm}" r="${Math.max(1.5, ppm * 0.8)}" fill="${e.kind === 'front' ? '#2d8f3a' : '#3355cc'}"/>`;
  }
}
for (const p of [...map.props, ...geo.decor]) if (p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1) {
  const c = p.type === 'traffic_light' ? '#ff3b3b' : p.type === 'stop_sign' ? '#ff9900' : p.type === 'palm' || p.type === 'tree' ? '#2f6b22' : '#555';
  svg += `<circle cx="${(p.x - x0) * ppm}" cy="${(p.y - y0) * ppm}" r="${Math.max(1, ppm * (p.type === 'palm' || p.type === 'tree' ? 2 : 0.5))}" fill="${c}"/>`;
}
if (args.includes('--lanes')) {
  for (const l of geo.lanes.lanes.values()) if (inView(l.line.pts)) svg += `<polyline points="${P(l.line.pts)}" fill="none" stroke="#00e5ff" stroke-width="1"/>`;
  for (const c of geo.lanes.connectors) if (inView(c.line.pts)) svg += `<polyline points="${P(c.line.pts)}" fill="none" stroke="${c.turn === 'left' ? '#ff4fa3' : c.turn === 'right' ? '#7dff4f' : '#ffd166'}" stroke-width="0.8"/>`;
}
svg += '</svg>';
await sharp(Buffer.from(svg)).png().toFile(out);
console.log(`wrote ${out}`);
