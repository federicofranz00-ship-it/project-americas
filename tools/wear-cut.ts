/**
 * Cuts the ground wear sheets (assets/raw/wear/<set>_<n>.jpg: nine patches on a plain background,
 * painted in Flow) into separate transparent patches: public/assets/wear/<set>_<k>.webp and
 * public/assets/wear/index.json with each patch's size in metres (city overhaul Phase 5).
 *
 *   npx tsx tools/wear-cut.ts            all sets
 *   npx tsx tools/wear-cut.ts asphalt    one set
 *
 * The background colour is the median of the sheet's outer band; a pixel's alpha grows with its
 * colour distance from it (above the band's own grain). Patches are the connected blobs of the
 * thresholded difference, grown a little so a cluster (gum spots, a crack network) stays one patch.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const RAW = process.env.WEAR_RAW ?? 'assets/raw/wear';
const OUT = process.env.WEAR_OUT ?? 'public/assets/wear';
/** How many metres a whole sheet spans, by set. */
const SHEET_M: Record<string, number> = { asphalt: 20, sidewalk: 9, concrete: 14, grass: 22, dirt: 22 };
/** Patch size limits, m (longest side). */
const MIN_M = 0.6, MAX_M = 6;
/** The game texture each set lies on: patches are shifted so the sheet's background matches its mean colour. */
const GROUND: Record<string, string> = { asphalt: 'tex_asphalt', sidewalk: 'tex_sidewalk', concrete: 'tex_concrete', grass: 'tex_grass', dirt: 'tex_dirt' };

async function meanColour(id: string): Promise<number[] | null> {
  const f = `public/assets/sprites/${id}.png`;
  if (!existsSync(f)) return null;
  const st = await sharp(f).removeAlpha().stats();
  return st.channels.slice(0, 3).map((c) => c.mean);
}
const SMALL = 512;
const MAX_PX = 256;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

async function blur1(buf: Uint8Array, w: number, h: number, sigma: number): Promise<Uint8Array> {
  const { data } = await sharp(Buffer.from(buf), { raw: { width: w, height: h, channels: 1 } }).blur(sigma).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  return new Uint8Array(data);
}

interface Out {
  f: string;
  w: number;
  h: number;
}

async function cutSheet(file: string, set: string, out: Out[]): Promise<void> {
  const img = sharp(file).removeAlpha();
  const { data: full, info } = await img.clone().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  // background: the median of the outer band
  const band = Math.round(Math.min(W, H) * 0.035);
  const ch: number[][] = [[], [], []];
  for (let y = 0; y < H; y += 3)
    for (let x = 0; x < W; x += 3) {
      if (x > band && x < W - band && y > band && y < H - band) continue;
      const i = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) ch[c].push(full[i + c]);
    }
  const bg = ch.map((l) => l.sort((a, b) => a - b)[l.length >> 1]);
  // colour distance from the background (at full size), lightly blurred (the background's own grain)
  const diffAt = (buf: Uint8Array | Buffer, n: number) => {
    const d = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const r = buf[i * 3] - bg[0], g = buf[i * 3 + 1] - bg[1], b = buf[i * 3 + 2] - bg[2];
      d[i] = Math.min(255, Math.round(Math.sqrt(r * r * 0.3 + g * g * 0.59 + b * b * 0.11) * 1.6));
    }
    return d;
  };
  const raw = diffAt(full, W * H);
  const diff = await blur1(raw, W, H, 2.5);
  // a much smoother difference finds faint broad stains on grainy ground (asphalt, grass)
  const diffC = await blur1(raw, W, H, 9);
  // the grain level: the band's 95th percentile
  const bandD: number[] = [];
  for (let y = 0; y < H; y += 2)
    for (let x = 0; x < W; x += 2) if (x < band || x > W - band || y < band || y > H - band) bandD.push(diff[y * W + x]);
  bandD.sort((a, b) => a - b);
  const noise = bandD[Math.floor(bandD.length * 0.95)];
  const lo = noise + 3, hi = noise + 26;
  const bandC: number[] = [];
  for (let y = 0; y < H; y += 2)
    for (let x = 0; x < W; x += 2) if (x < band || x > W - band || y < band || y > H - band) bandC.push(diffC[y * W + x]);
  bandC.sort((a, b) => a - b);
  const noiseC = bandC[Math.floor(bandC.length * 0.97)];
  // (the smooth pass alone gives at most a light veil, so a rim of sheet background stays faint)
  const alphaAt = (i: number) => Math.max(smooth(lo, hi, diff[i]), 0.55 * smooth(noiseC + 2, noiseC + 16, diffC[i]));
  const game = await meanColour(GROUND[set]);
  const shift = game ? game.map((m, c) => m - bg[c]) : [0, 0, 0];
  const px = (v: number, c: number) => Math.max(0, Math.min(255, Math.round(v + shift[c])));
  // blobs at a small size
  const s = SMALL / Math.max(W, H);
  const sw = Math.round(W * s), sh = Math.round(H * s);
  const small = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      let m = 0;
      const fx = Math.floor(x / s), fy = Math.floor(y / s), step = Math.max(1, Math.floor(1 / s / 2));
      for (let dy = 0; dy < 1 / s; dy += step) for (let dx = 0; dx < 1 / s; dx += step) m = Math.max(m, diff[Math.min(H - 1, fy + dy) * W + Math.min(W - 1, fx + dx)]);
      small[y * sw + x] = m > lo + 4 || diffC[Math.min(H - 1, fy) * W + Math.min(W - 1, fx)] > noiseC + 8 ? 255 : 0;
    }
  const grown = await blur1(small, sw, sh, 6);
  const label = new Int32Array(sw * sh).fill(-1);
  const blobs: { x0: number; y0: number; x1: number; y1: number; n: number; id: number }[] = [];
  for (let i = 0; i < sw * sh; i++) {
    if (label[i] >= 0 || grown[i] < 30) continue;
    const id = blobs.length;
    const b = { x0: sw, y0: sh, x1: 0, y1: 0, n: 0, id };
    const stack = [i];
    label[i] = id;
    while (stack.length) {
      const j = stack.pop()!;
      const x = j % sw, y = (j / sw) | 0;
      b.x0 = Math.min(b.x0, x);
      b.y0 = Math.min(b.y0, y);
      b.x1 = Math.max(b.x1, x);
      b.y1 = Math.max(b.y1, y);
      if (small[j]) b.n++;
      for (const k of [j - 1, j + 1, j - sw, j + sw]) {
        if (k < 0 || k >= sw * sh || label[k] >= 0 || grown[k] < 30) continue;
        if ((k === j - 1 && x === 0) || (k === j + 1 && x === sw - 1)) continue;
        label[k] = id;
        stack.push(k);
      }
    }
    blobs.push(b);
  }
  const keep = blobs.filter((b) => b.n > sw * sh * 0.0015 && (b.x1 - b.x0) < sw * 0.6 && (b.y1 - b.y0) < sh * 0.6);
  let k = out.filter((o) => o.f.startsWith(set + '_')).length;
  for (const b of keep) {
    const m = 3;
    const X0 = Math.max(0, Math.floor((b.x0 - m) / s)), Y0 = Math.max(0, Math.floor((b.y0 - m) / s));
    const X1 = Math.min(W, Math.ceil((b.x1 + 1 + m) / s)), Y1 = Math.min(H, Math.ceil((b.y1 + 1 + m) / s));
    const cw = X1 - X0, chh = Y1 - Y0;
    const rgba = Buffer.alloc(cw * chh * 4);
    let sum = 0;
    const al = new Float32Array(cw * chh);
    for (let y = 0; y < chh; y++)
      for (let x = 0; x < cw; x++) {
        const gx = X0 + x, gy = Y0 + y;
        const li = Math.min(sh - 1, Math.floor(gy * s)) * sw + Math.min(sw - 1, Math.floor(gx * s));
        const own = label[li] === b.id ? 1 : 0;
        // fade to nothing at the crop's rim so the clamped edge pixels stay clear
        const rim = Math.min(x, y, cw - 1 - x, chh - 1 - y);
        const a = own * alphaAt(gy * W + gx) * smooth(0, 6, rim);
        al[y * cw + x] = a;
        const i = (gy * W + gx) * 3, o = (y * cw + x) * 4;
        rgba[o] = px(full[i], 0);
        rgba[o + 1] = px(full[i + 1], 1);
        rgba[o + 2] = px(full[i + 2], 2);
        rgba[o + 3] = Math.round(a * 255);
        sum += a;
      }
    // a solid patch (a repair, a burnt ring) gets its enclosed holes filled; a sparse one (gum spots,
    // a crack network) keeps its gaps
    let solid = 0;
    for (const a of al) if (a > 0.35) solid++;
    if (solid / (cw * chh) > 0.3) {
      const out = new Uint8Array(cw * chh);
      const st: number[] = [];
      for (let x = 0; x < cw; x++) st.push(x, (chh - 1) * cw + x);
      for (let y = 0; y < chh; y++) st.push(y * cw, y * cw + cw - 1);
      while (st.length) {
        const j = st.pop()!;
        if (out[j] || al[j] > 0.35) continue;
        out[j] = 1;
        const x = j % cw;
        if (x > 0) st.push(j - 1);
        if (x < cw - 1) st.push(j + 1);
        if (j >= cw) st.push(j - cw);
        if (j < cw * (chh - 1)) st.push(j + cw);
      }
      for (let j = 0; j < cw * chh; j++)
        if (!out[j] && al[j] <= 0.35) {
          sum += 0.85 - al[j];
          rgba[j * 4 + 3] = Math.round(0.85 * 255);
        }
    }
    if (sum / (cw * chh) < 0.04) continue;
    let wm = (cw / W) * SHEET_M[set], hm = (chh / H) * SHEET_M[set];
    const longest = Math.max(wm, hm);
    const fit = longest < MIN_M ? MIN_M / longest : longest > MAX_M ? MAX_M / longest : 1;
    wm *= fit;
    hm *= fit;
    const f = `${set}_${k++}.webp`;
    const sc = Math.min(1, MAX_PX / Math.max(cw, chh));
    await sharp(rgba, { raw: { width: cw, height: chh, channels: 4 } })
      .resize(Math.max(4, Math.round(cw * sc)), Math.max(4, Math.round(chh * sc)))
      .webp({ quality: 85, alphaQuality: 90 })
      .toFile(`${OUT}/${f}`);
    out.push({ f, w: +wm.toFixed(2), h: +hm.toFixed(2) });
  }
  console.log(`${file}: bg ${bg.join(',')} shift ${shift.map(Math.round).join(',')} grain ${noise} blobs ${blobs.length} kept ${keep.length}`);
}

async function main(): Promise<void> {
  if (!existsSync(OUT)) mkdirSync(OUT, { recursive: true });
  const only = process.argv[2];
  const idxFile = `${OUT}/index.json`;
  const index: Record<string, Out[]> = existsSync(idxFile) ? JSON.parse(readFileSync(idxFile, 'utf8')) : {};
  const sets = [...new Set(readdirSync(RAW).filter((f) => /\.(jpe?g|png|webp)$/.test(f)).map((f) => f.replace(/_\d+\.\w+$/, '')))].filter((x) => !only || x === only);
  for (const set of sets) {
    if (!SHEET_M[set]) continue;
    const out: Out[] = [];
    for (const f of readdirSync(RAW).filter((f) => f.startsWith(set + '_')).sort()) await cutSheet(`${RAW}/${f}`, set, out);
    index[set] = out;
    console.log(`${set}: ${out.length} patches`);
  }
  writeFileSync(idxFile, JSON.stringify(index, null, 1) + '\n');
}

main();
