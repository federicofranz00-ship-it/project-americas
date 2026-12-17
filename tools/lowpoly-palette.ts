/**
 * Paints the low-poly palette from assets/lowpoly/palette.json:
 *   assets/lowpoly/palette.png       256 x 256, 16 px cells, one colour each
 *   assets/lowpoly/palette_emit.png  the same with only the glowing cells (names ending in *)
 *   assets/lowpoly/palette.index.json  name -> { c, r, emit, hex }
 * and copies them to public/lowpoly/ for the browser.
 *
 *   npx tsx tools/lowpoly-palette.ts
 */
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import sharp from 'sharp';

const N = 16, C = 16, S = N * C;
const src = JSON.parse(readFileSync('assets/lowpoly/palette.json', 'utf8')) as { rows: string[][] };
const base = Buffer.alloc(S * S * 4), emit = Buffer.alloc(S * S * 4);
// unused cells: magenta, so a wrong UV shows at once
for (let i = 0; i < S * S; i++) base.set([255, 0, 255, 255], i * 4), emit.set([0, 0, 0, 255], i * 4);
const index: Record<string, { c: number; r: number; emit: boolean; hex: string }> = {};
src.rows.forEach((row, r) =>
  row.forEach((cell, c) => {
    const [raw, hex] = cell.split(' ');
    const glow = raw.endsWith('*');
    const name = glow ? raw.slice(0, -1) : raw;
    if (index[name]) throw new Error(`palette: ${name} twice`);
    const v = parseInt(hex.slice(1), 16);
    const rgb = [(v >> 16) & 255, (v >> 8) & 255, v & 255];
    index[name] = { c, r, emit: glow, hex };
    for (let y = r * C; y < (r + 1) * C; y++)
      for (let x = c * C; x < (c + 1) * C; x++) {
        base.set([...rgb, 255], (y * S + x) * 4);
        if (glow) emit.set([...rgb, 255], (y * S + x) * 4);
      }
  }),
);
mkdirSync('public/lowpoly', { recursive: true });
await sharp(base, { raw: { width: S, height: S, channels: 4 } }).png().toFile('assets/lowpoly/palette.png');
await sharp(emit, { raw: { width: S, height: S, channels: 4 } }).png().toFile('assets/lowpoly/palette_emit.png');
writeFileSync('assets/lowpoly/palette.index.json', JSON.stringify(index, null, 1) + '\n');
for (const f of ['palette.png', 'palette_emit.png', 'palette.index.json']) copyFileSync(`assets/lowpoly/${f}`, `public/lowpoly/${f}`);
console.log('palette', Object.keys(index).length, 'colours,', Object.values(index).filter((v) => v.emit).length, 'glow');
