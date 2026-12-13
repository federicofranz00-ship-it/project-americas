#!/usr/bin/env node
/**
 * Packs every published sprite (public/assets/sprites/*.png, textures excluded) into atlas pages
 * and writes PixiJS spritesheet JSON next to them.
 *
 *   node tools/atlas.mjs            -> public/assets/atlas/atlas-0.png + atlas-0.json ...
 *
 * Packing: sort by height, fill shelves left to right, new page when full. 2 px padding with
 * edge extrusion so filtering at zoom never bleeds neighbouring sprites.
 */
import sharp from 'sharp';
import { readdirSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readManifest } from './process.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SPRITES = join(ROOT, 'public', 'assets', 'sprites');
const OUT = join(ROOT, 'public', 'assets', 'atlas');
const PAGE = 2048;
const PAD = 2;

const manifest = readManifest();
const textureIds = new Set(
  Object.entries(manifest.assets)
    .filter(([, e]) => e.kind === 'texture' || e.kind === 'strip' || e.kind === 'reference' || e.kind === 'icon')
    .map(([id]) => id),
);

const files = existsSync(SPRITES)
  ? readdirSync(SPRITES).filter((f) => f.endsWith('.png') && !textureIds.has(f.split('__')[0].replace('.png', '')))
  : [];

const items = [];
for (const f of files) {
  const m = await sharp(join(SPRITES, f)).metadata();
  if (m.width + PAD * 2 > PAGE || m.height + PAD * 2 > PAGE) {
    console.warn(`skip ${f}: larger than an atlas page`);
    continue;
  }
  items.push({ name: f.replace('.png', ''), file: join(SPRITES, f), w: m.width, h: m.height });
}
items.sort((a, b) => b.h - a.h || b.w - a.w);

// shelf packing
const pages = [];
let page = null;
for (const it of items) {
  const W = it.w + PAD * 2, H = it.h + PAD * 2;
  if (!page || !place(page, it, W, H)) {
    page = { shelves: [], items: [], used: 0 };
    pages.push(page);
    place(page, it, W, H);
  }
}

function place(p, it, W, H) {
  for (const s of p.shelves) {
    if (H <= s.h && s.x + W <= PAGE) {
      it.x = s.x + PAD; it.y = s.y + PAD; s.x += W; p.items.push(it);
      return true;
    }
  }
  if (p.used + H > PAGE) return false;
  const s = { y: p.used, h: H, x: 0 };
  p.shelves.push(s);
  p.used += H;
  it.x = PAD; it.y = s.y + PAD; s.x = W; p.items.push(it);
  return true;
}

if (existsSync(OUT)) rmSync(OUT, { recursive: true });
mkdirSync(OUT, { recursive: true });

for (let i = 0; i < pages.length; i++) {
  const p = pages[i];
  const height = nextPow2(p.used);
  const composites = [];
  const frames = {};
  for (const it of p.items) {
    // extrude edges by PAD px to avoid bleeding when sampled with linear filtering
    const ext = await sharp(it.file).extend({ top: PAD, bottom: PAD, left: PAD, right: PAD, extendWith: 'copy' }).toBuffer();
    composites.push({ input: ext, left: it.x - PAD, top: it.y - PAD });
    frames[it.name] = {
      frame: { x: it.x, y: it.y, w: it.w, h: it.h },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: it.w, h: it.h },
      sourceSize: { w: it.w, h: it.h },
      anchor: { x: 0.5, y: 0.5 },
    };
  }
  const image = `atlas-${i}.png`;
  await sharp({ create: { width: PAGE, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(composites)
    .png({ compressionLevel: 9 })
    .toFile(join(OUT, image));
  writeFileSync(
    join(OUT, `atlas-${i}.json`),
    JSON.stringify({ frames, meta: { image, format: 'RGBA8888', size: { w: PAGE, h: height }, scale: 1 } }, null, 1),
  );
  console.log(`atlas-${i}: ${p.items.length} sprites, ${PAGE}x${height}`);
}
writeFileSync(join(OUT, 'index.json'), JSON.stringify({ pages: pages.map((_, i) => `atlas-${i}.json`) }));

function nextPow2(v) {
  let p = 1;
  while (p < v) p <<= 1;
  return p;
}
