#!/usr/bin/env node
/**
 * Asset post-processing.
 *
 *   node tools/process.mjs add <pack> <assetId> <rawFile...>   process raw images into variants
 *   node tools/process.mjs choose <assetId> <variantNumber>     publish a variant as the game sprite
 *   node tools/process.mjs list                                  show the manifest
 *
 * Sprites: magenta key -> trim -> rotate -> scale to 64 px/m (characters 128 px/m).
 * Textures: centre crop -> scale -> seam blend; a 2x2 preview is written to check tiling.
 */
import sharp from 'sharp';
import { mkdirSync, readFileSync, writeFileSync, existsSync, copyFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPack } from './prompt.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUB = join(ROOT, 'public', 'assets');
const VARIANTS = join(PUB, 'variants');
const SPRITES = join(PUB, 'sprites');
const REFS = join(ROOT, 'assets', 'refs');
const RAW = join(ROOT, 'assets', 'raw');
const MANIFEST = join(ROOT, 'assets', 'manifest.json');
const PUB_MANIFEST = join(PUB, 'manifest.json');

export const PX_PER_M = 64;
export const CHAR_PX_PER_M = 128;

// ---------------------------------------------------------------------------
// manifest

export function readManifest() {
  if (!existsSync(MANIFEST)) return { assets: {} };
  return JSON.parse(readFileSync(MANIFEST, 'utf8'));
}

export function writeManifest(m) {
  mkdirSync(dirname(MANIFEST), { recursive: true });
  mkdirSync(PUB, { recursive: true });
  const json = JSON.stringify(m, null, 2);
  writeFileSync(MANIFEST, json);
  writeFileSync(PUB_MANIFEST, json);
}

// ---------------------------------------------------------------------------
// pixel helpers

async function loadRGBA(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}

function toSharp(img) {
  return sharp(img.data, { raw: { width: img.w, height: img.h, channels: 4 } });
}

/** Median colour of the image border = the background the model actually painted. */
function estimateBackground(img) {
  const rs = [], gs = [], bs = [];
  const { data, w, h } = img;
  const push = (x, y) => {
    const i = (y * w + x) * 4;
    rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]);
  };
  for (let x = 0; x < w; x += 4) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y += 4) { push(0, y); push(w - 1, y); }
  const med = (a) => a.sort((p, q) => p - q)[a.length >> 1];
  return [med(rs), med(gs), med(bs)];
}

/** Soft chroma key against the estimated background, with magenta spill removal. */
function chromaKey(img, inner = 60, outer = 150) {
  const bg = estimateBackground(img);
  const { data } = img;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const d = Math.hypot(r - bg[0], g - bg[1], b - bg[2]);
    let a = d <= inner ? 0 : d >= outer ? 1 : (d - inner) / (outer - inner);
    // Magenta spill: how far red AND blue both exceed green. Real subject colours (skin, coral,
    // red lights, foliage, white paint) have little or none; pixels blended with the background do.
    const spill = Math.min(r, b) - g;
    if (spill > 0) {
      a *= 1 - smooth(25, 110, spill); // strongly pink pixels become transparent
      data[i] = Math.max(0, r - spill); // remove the remaining pink cast
      data[i + 2] = Math.max(0, b - spill);
    }
    if (r > 180 && b > 180 && g < 90) a = 0;
    data[i + 3] = Math.round(data[i + 3] * a);
  }
  erodeAlpha(img);
  return img;
}

/** Shrinks the alpha edge by one pixel (min of 3x3 neighbourhood), removing the last fringe ring. */
function erodeAlpha(img) {
  const { data, w, h } = img;
  const src = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) src[p] = data[p * 4 + 3];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      if (!src[p]) continue;
      let m = src[p];
      for (const q of [p - 1, p + 1, p - w, p + w]) if (src[q] < m) m = src[q];
      // average with the original so edges stay soft instead of jagged
      data[p * 4 + 3] = (m + src[p]) >> 1;
    }
}

function alphaBBox(img, threshold = 16) {
  const { data, w, h } = img;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (data[(y * w + x) * 4 + 3] > threshold) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Connected components of opaque pixels (4-neighbour), ignoring tiny specks. */
function components(img, minArea = 400) {
  const { data, w, h } = img;
  const seen = new Uint8Array(w * h);
  const out = [];
  const stack = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || data[s * 4 + 3] < 40) continue;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, area = 0;
    stack.push(s); seen[s] = 1;
    while (stack.length) {
      const p = stack.pop();
      const x = p % w, y = (p / w) | 0;
      area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      const nb = [p - 1, p + 1, p - w, p + w];
      for (const q of nb) {
        if (q < 0 || q >= w * h || seen[q]) continue;
        if ((q === p - 1 && x === 0) || (q === p + 1 && x === w - 1)) continue;
        if (data[q * 4 + 3] < 40) continue;
        seen[q] = 1; stack.push(q);
      }
    }
    if (area >= minArea) out.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, area });
  }
  return out;
}

function crop(img, r, pad = 2) {
  const x0 = Math.max(0, r.x - pad), y0 = Math.max(0, r.y - pad);
  const x1 = Math.min(img.w, r.x + r.w + pad), y1 = Math.min(img.h, r.y + r.h + pad);
  const w = x1 - x0, h = y1 - y0;
  const data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++)
    img.data.copy(data, y * w * 4, ((y0 + y) * img.w + x0) * 4, ((y0 + y) * img.w + x1) * 4);
  return { data, w, h };
}

/** Paint mask for recolouring: bright, low-saturation pixels (the white body paint). */
async function paintMask(pngBuffer) {
  const img = { ...(await sharp(pngBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })) };
  const { data, info } = img;
  const out = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const sat = mx === 0 ? 0 : (mx - mn) / mx;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    let m = smooth(0.45, 0.7, lum) * (1 - smooth(0.12, 0.28, sat));
    m *= data[i + 3] / 255;
    const v = Math.round(m * 255);
    out[i] = out[i + 1] = out[i + 2] = 255;
    out[i + 3] = v;
  }
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Removes large-scale brightness blotches (high-pass): pixel - blur(pixel) + mean.
 * Keeps the fine detail but stops patches from visibly repeating when the texture tiles.
 */
async function flattenLighting(buf, size, strength) {
  const raw = await sharp(buf).removeAlpha().raw().toBuffer();
  const blur = await sharp(buf).removeAlpha().blur(size / 10).raw().toBuffer();
  const mean = [0, 0, 0];
  for (let i = 0; i < raw.length; i++) mean[i % 3] += raw[i];
  for (let c = 0; c < 3; c++) mean[c] /= raw.length / 3;
  const out = Buffer.alloc(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i] - strength * (blur[i] - mean[i % 3]);
    out[i] = Math.max(0, Math.min(255, Math.round(v)));
  }
  return sharp(out, { raw: { width: size, height: size, channels: 3 } }).ensureAlpha().png().toBuffer();
}

/** Cross-fade the outer band with the opposite edge so the texture tiles without visible seams. */
async function makeSeamless(buf, size) {
  const { data } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const band = Math.round(size * 0.12);
  const out = Buffer.from(data);
  const px = (x, y) => ((((y % size) + size) % size) * size + (((x % size) + size) % size)) * 4;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = Math.min(x, size - 1 - x), dy = Math.min(y, size - 1 - y);
      const wx = dx < band ? 0.5 * (1 - dx / band) : 0;
      const wy = dy < band ? 0.5 * (1 - dy / band) : 0;
      if (!wx && !wy) continue;
      const i = px(x, y);
      const ix = px(x + size / 2, y), iy = px(x, y + size / 2);
      for (let c = 0; c < 3; c++) {
        let v = data[i + c];
        if (wx) v = v * (1 - wx) + data[ix + c] * wx;
        if (wy) v = v * (1 - wy) + data[iy + c] * wy;
        out[i + c] = Math.round(v);
      }
    }
  return sharp(out, { raw: { width: size, height: size, channels: 4 } }).png().toBuffer();
}

// ---------------------------------------------------------------------------
// processing per kind

async function processSprite(asset, raw) {
  const post = asset.post ?? {};
  let img = chromaKey(await loadRGBA(raw));
  let bb = alphaBBox(img);
  if (!bb) throw new Error('image is empty after keying');
  // Edit layers (interior, engine bay, trunk) reuse the crop box of the chosen base sprite, so
  // every layer lines up pixel-for-pixel with the body when stacked in the engine.
  if (post.alignTo) {
    const base = readManifest().assets[post.alignTo];
    const v = base?.variants.find((x) => x.n === base.chosen);
    if (!v) throw new Error(`alignTo ${post.alignTo}: choose a base variant first`);
    const baseImg = chromaKey(await loadRGBA(join(RAW, base.pack, post.alignTo, `v${v.n}.png`)));
    if (baseImg.w !== img.w || baseImg.h !== img.h) throw new Error('alignTo: raw sizes differ');
    bb = alphaBBox(baseImg);
  }
  img = crop(img, bb);
  let s = toSharp(img).png();
  if (post.rotate) s = sharp(await s.toBuffer()).rotate(post.rotate);
  let buf = await s.toBuffer();
  const meta = await sharp(buf).metadata();
  let targetW;
  if (post.lengthMeters) targetW = Math.round(post.lengthMeters * (post.pxPerMeter ?? PX_PER_M));
  else if (post.widthMeters) targetW = Math.round(post.widthMeters * PX_PER_M);
  // never upscale past the source, and never past an atlas page (huge things are drawn scaled anyway)
  if (targetW) targetW = Math.min(targetW, Math.max(meta.width, 64), 2000);
  if (targetW) buf = await sharp(buf).resize({ width: targetW, kernel: 'lanczos3' }).png().toBuffer();
  else if (post.maxPx) buf = await sharp(buf).resize({ width: post.maxPx, height: post.maxPx, fit: 'inside', kernel: 'lanczos3' }).png().toBuffer();
  else if (post.heightMeters)
    buf = await sharp(buf)
      .resize({ height: Math.round(post.heightMeters * (post.pxPerMeter ?? PX_PER_M)), kernel: 'lanczos3' })
      .png()
      .toBuffer();
  const files = { main: buf };
  if (post.paintMask) files.paint = await paintMask(buf);
  return { files, size: await sizeOf(buf), sourceSize: [meta.width, meta.height] };
}

async function processSliced(asset, raw) {
  const post = asset.post;
  const img = chromaKey(await loadRGBA(raw));
  let comps = components(img, Math.round(img.w * img.h * 0.002));
  comps = comps.sort((a, b) => b.area - a.area).slice(0, post.slice.length);
  const named = post.rig ? assignRigParts(comps) : readingOrder(comps, post.slice);
  const torso = named.torso ?? comps[0];
  // Scale so the torso (shoulder to shoulder) is torsoMeters wide at CHAR_PX_PER_M.
  const scale = ((post.torsoMeters ?? 0.48) * CHAR_PX_PER_M) / torso.w;
  const parts = {};
  for (const [name, comp] of Object.entries(named)) {
    let buf = await toSharp(crop(img, comp)).png().toBuffer();
    const rot = post.partRotate?.[name] ?? post.rotate;
    if (rot) buf = await sharp(buf).rotate(rot).png().toBuffer();
    const m = await sharp(buf).metadata();
    buf = await sharp(buf)
      .resize({ width: Math.max(4, Math.round(m.width * scale * (post.partScale?.[name] ?? 1))), kernel: 'lanczos3' })
      .png()
      .toBuffer();
    parts[name] = buf;
  }
  const missing = post.slice.filter((n) => !parts[n]);
  if (missing.length) console.warn(`  ! missing parts: ${missing.join(', ')}`);
  return { files: parts, size: null };
}

/** Names the pieces in reading order (rows, then columns). */
function readingOrder(comps, names) {
  const rowH = Math.max(...comps.map((c) => c.h)) * 0.5;
  const sorted = [...comps].sort((a, b) => (Math.abs(a.y - b.y) < rowH ? a.x - b.x : a.y - b.y));
  return Object.fromEntries(sorted.map((c, i) => [names[i], c]));
}

/**
 * Names the pieces of a character rig sheet by where they sit around the torso (the largest
 * piece, facing the top of the image): the head above it, the arms to its left and right, the
 * feet below it. The character's left is image-left.
 */
function assignRigParts(comps) {
  const cx = (c) => c.x + c.w / 2, cy = (c) => c.y + c.h / 2;
  const torso = comps[0];
  const out = { torso };
  const rest = comps.slice(1);
  const below = rest.filter((c) => cy(c) > torso.y + torso.h).sort((a, b) => cx(a) - cx(b));
  const sides = rest.filter((c) => !below.includes(c) && Math.abs(cx(c) - cx(torso)) > torso.w * 0.4);
  const head = rest.filter((c) => !below.includes(c) && !sides.includes(c)).sort((a, b) => cy(a) - cy(b))[0];
  if (head) out.head = head;
  for (const c of sides) out[cx(c) < cx(torso) ? 'arm_l' : 'arm_r'] = c;
  if (below[0]) out.foot_l = below[0];
  if (below[1]) out.foot_r = below[1];
  return out;
}

async function processTexture(asset, raw) {
  const size = Math.round((asset.post?.tileMeters ?? 4) * PX_PER_M);
  const meta = await sharp(raw).metadata();
  const side = Math.min(meta.width, meta.height);
  let buf = await sharp(raw)
    .extract({ left: (meta.width - side) >> 1, top: (meta.height - side) >> 1, width: side, height: side })
    .resize(size, size, { kernel: 'lanczos3' })
    .png()
    .toBuffer();
  buf = await flattenLighting(buf, size, asset.post?.flatten ?? 0.9);
  buf = await makeSeamless(buf, size);
  const preview = await sharp({ create: { width: size * 2, height: size * 2, channels: 4, background: '#000' } })
    .composite([
      { input: buf, left: 0, top: 0 },
      { input: buf, left: size, top: 0 },
      { input: buf, left: 0, top: size },
      { input: buf, left: size, top: size },
    ])
    .png()
    .toBuffer();
  return { files: { main: buf, tiled: preview }, size: [size, size] };
}

/**
 * A strip (hedge, wall, fence, curb...) painted across a wide image on magenta: keyed, cropped to
 * the band of rows the strip covers, the ragged ends trimmed, and the two ends cross-faded so it
 * repeats along a line. Stored with its band ~`post.bandPx` tall (default 96 px); the renderer
 * stretches the band across the strip's width and repeats it every (width x aspect) meters.
 */
async function processStrip(asset, raw) {
  const img = chromaKey(await loadRGBA(raw));
  const { data, w, h } = img;
  // rows that are mostly covered
  const cover = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    let n = 0;
    for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 64) n++;
    cover[y] = n / w;
  }
  const peak = Math.max(...cover);
  if (peak < 0.2) throw new Error('strip: no band found');
  let y0 = cover.indexOf(peak), y1 = y0;
  while (y0 > 0 && cover[y0 - 1] > peak * 0.12) y0--;
  while (y1 < h - 1 && cover[y1 + 1] > peak * 0.12) y1++;
  // columns: drop the first and last 3% (models often fade or cap the ends)
  const x0 = Math.round(w * 0.03), x1 = Math.round(w * 0.97);
  const band = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 + 1 };
  const bh = asset.post?.bandPx ?? 96;
  const outW = Math.round((band.w * bh) / band.h);
  let buf = await toSharp(img).extract({ left: band.x, top: band.y, width: band.w, height: band.h }).resize(outW, bh, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer();
  // cross-fade the last k columns into the first k, then drop them: the ends meet seamlessly
  const k = Math.round(outW * 0.15), W2 = outW - k;
  const out = Buffer.alloc(W2 * bh * 4);
  for (let y = 0; y < bh; y++)
    for (let x = 0; x < W2; x++) {
      const i = (y * outW + x) * 4, o = (y * W2 + x) * 4;
      if (x >= k) for (let c = 0; c < 4; c++) out[o + c] = buf[i + c];
      else {
        const j = (y * outW + W2 + x) * 4, a = x / k;
        for (let c = 0; c < 4; c++) out[o + c] = Math.round(buf[i + c] * a + buf[j + c] * (1 - a));
      }
    }
  const main = await sharp(out, { raw: { width: W2, height: bh, channels: 4 } }).png().toBuffer();
  const preview = await sharp({ create: { width: W2 * 2, height: bh, channels: 4, background: '#5a7a40' } })
    .composite([{ input: main, left: 0, top: 0 }, { input: main, left: W2, top: 0 }])
    .png()
    .toBuffer();
  return { files: { main, tiled: preview }, size: [W2, bh] };
}

async function sizeOf(buf) {
  const m = await sharp(buf).metadata();
  return [m.width, m.height];
}

// ---------------------------------------------------------------------------
// commands

async function add(packName, id, raws) {
  const pack = loadPack(packName);
  const asset = pack.assets.find((a) => a.id === id);
  if (!asset) throw new Error(`asset ${id} not in pack ${packName}`);
  const m = readManifest();
  const entry = (m.assets[id] ??= { pack: packName, kind: asset.kind, variants: [], chosen: null });
  const dir = join(VARIANTS, id);
  mkdirSync(dir, { recursive: true });

  for (const raw of raws) {
    const n = entry.variants.length + 1;
    const v = { n, raw: basename(raw), files: {} };
    if (asset.kind === 'reference') {
      mkdirSync(REFS, { recursive: true });
      const out = join(REFS, `${id}_v${n}.png`);
      await sharp(raw).png().toFile(out);
      const thumb = join(dir, `v${n}.png`);
      await sharp(raw).resize({ width: 512 }).png().toFile(thumb);
      v.files.main = `variants/${id}/v${n}.png`;
    } else {
      const res =
        asset.post?.slice ? await processSliced(asset, raw)
        : asset.kind === 'texture' ? await processTexture(asset, raw)
        : asset.kind === 'strip' ? await processStrip(asset, raw)
        : await processSprite(asset, raw);
      for (const [key, buf] of Object.entries(res.files)) {
        const name = key === 'main' ? `v${n}.png` : `v${n}_${key}.png`;
        writeFileSync(join(dir, name), buf);
        v.files[key] = `variants/${id}/${name}`;
      }
      if (res.size) v.size = res.size;
    }
    entry.variants.push(v);
    console.log(`  ${id} v${n} <- ${basename(raw)}  [${Object.keys(v.files).join(', ')}]`);
  }
  writeManifest(m);
}

export function choose(id, n) {
  const m = readManifest();
  const entry = m.assets[id];
  if (!entry) throw new Error(`unknown asset ${id}`);
  const v = entry.variants.find((x) => x.n === Number(n));
  if (!v) throw new Error(`asset ${id} has no variant ${n}`);
  mkdirSync(SPRITES, { recursive: true });
  // remove previously published files of this asset
  for (const f of readdirSync(SPRITES)) if (f === `${id}.png` || f.startsWith(`${id}__`)) rmSync(join(SPRITES, f));
  const published = {};
  for (const [key, rel] of Object.entries(v.files)) {
    if (key === 'tiled') continue;
    const name = key === 'main' ? `${id}.png` : `${id}__${key}.png`;
    copyFileSync(join(PUB, rel), join(SPRITES, name));
    published[key] = `sprites/${name}`;
  }
  entry.chosen = v.n;
  entry.published = published;
  if (entry.kind === 'reference') {
    copyFileSync(join(REFS, `${id}_v${v.n}.png`), join(REFS, `${id}.png`));
  }
  writeManifest(m);
  console.log(`  ${id}: chose v${v.n} -> ${Object.values(published).join(', ')}`);
}

const [cmd, ...args] = process.argv.slice(2);
if (process.argv[1]?.endsWith('process.mjs')) {
  try {
    if (cmd === 'add') await add(args[0], args[1], args.slice(2));
    else if (cmd === 'choose') choose(args[0], args[1]);
    else if (cmd === 'list') {
      const m = readManifest();
      for (const [id, e] of Object.entries(m.assets))
        console.log(`${id.padEnd(24)} ${e.kind.padEnd(9)} variants ${e.variants.length}  chosen ${e.chosen ?? '-'}`);
    } else {
      console.log('usage: process.mjs add <pack> <id> <raw...> | choose <id> <n> | list');
    }
  } catch (err) {
    console.error('error:', err.message);
    process.exit(1);
  }
}
