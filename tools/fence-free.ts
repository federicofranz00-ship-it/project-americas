/**
 * Plots whose fences the game draws itself, so cars can flatten them (Dec 2026). For each template
 * listed below with a repainted picture in assets/raw/fence_free/<name>_nofence.(png|jpg) (the
 * same plot with its fences painted out, made in Flow from <name>_src.png):
 *  - the picture is scaled to the old one's size and becomes ground.webp;
 *  - every thin solid (a fence's collider) not in `keep` becomes a fence line in lot.json `fences`
 *    (its centre line) and leaves `solid`.
 *
 *   npx tsx tools/fence-free.ts [name...]
 *   npx tsx tools/fence-free.ts --src name...   writes the <name>_src.png inputs for Flow
 *
 * The original picture and lot.json are kept in assets/raw/lots_orig/ and always used as the
 * source, so the tool can be re-run.
 */
import fs from 'node:fs';
import sharp from 'sharp';

type Vec = [number, number];
interface Spec {
  kind: 'fence' | 'chainlink' | 'hedge';
  style?: string;
  /** Indices of thin solids that are not fences (bunds, benches). */
  keep?: number[];
  /** Painted fences the repaint kept: solid lines added (x0, y0, x1, y1). */
  addSolid?: [number, number, number, number][];
  /** Fence lines to move (index -> new centre, m), where the collider sat off the painted fence. */
  at?: Record<number, number>;
}

export const SPECS: Record<string, Spec> = {
  containeryard_1: { kind: 'chainlink' },
  corner_1: { kind: 'chainlink' },
  corner_2: { kind: 'chainlink', keep: [4] },
  minimart_1: { kind: 'chainlink' },
  pad_1: { kind: 'chainlink', keep: [0, 1] },
  tankfarm_1: { kind: 'chainlink', keep: [4, 5, 6, 7, 8] },
  tankfarm_2: { kind: 'chainlink', keep: [4, 5, 6, 7, 8] },
  truckcourt_1: { kind: 'chainlink' },
  workyard_1: { kind: 'chainlink' },
  workyard_2: { kind: 'chainlink' },
  junkyard_1: { kind: 'chainlink' },
  junkyard_2: { kind: 'chainlink' },
  farmyard_1: { kind: 'fence', addSolid: [[1.8, 1.8, 62.4, 1.8], [1.9, 1.8, 1.9, 44.8], [62.4, 1.8, 62.4, 44.8]] },
  farmyard_2: { kind: 'fence' },
  fruitstand_1: { kind: 'fence' },
  fruitstand_2: { kind: 'fence' },
  townhouse_1: { kind: 'fence' },
  townhouse_2: { kind: 'fence' },
};

const box = (s: Vec[]) => {
  const xs = s.map((p) => p[0]), ys = s.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};
const r = (v: number) => Math.round(v * 100) / 100;

/** Flow sometimes leaves a white strip along an edge: each near-white edge row / column takes the nearest real one. */
function whiteEdges(d: Buffer, w: number, h: number): void {
  const mean = (idx: (i: number) => number, n: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const o = idx(i) * 3;
      s += (d[o] + d[o + 1] + d[o + 2]) / 3;
    }
    return s / n;
  };
  const row = (y: number) => mean((i) => y * w + i, w), col = (x: number) => mean((i) => i * w + x, h);
  const copyRow = (from: number, to: number) => d.copy(d, to * w * 3, from * w * 3, (from + 1) * w * 3);
  const copyCol = (from: number, to: number) => {
    for (let y = 0; y < h; y++) for (let c = 0; c < 3; c++) d[(y * w + to) * 3 + c] = d[(y * w + from) * 3 + c];
  };
  const lim = Math.round(Math.min(w, h) * 0.06);
  for (const [len, get, copy, rev] of [[h, row, copyRow, false], [h, row, copyRow, true], [w, col, copyCol, false], [w, col, copyCol, true]] as const) {
    let n = 0;
    while (n < lim && get(rev ? len - 1 - n : n) > 236) n++;
    // mirrored from the strip just inside it
    if (n) for (let i = 0; i < n + 2; i++) copy(rev ? len - 1 - (2 * (n + 2) - i) : 2 * (n + 2) - i, rev ? len - 1 - i : i);
  }
}

function keepOriginals(name: string): void {
  const dir = `public/assets/lots/${name}`;
  fs.mkdirSync('assets/raw/lots_orig', { recursive: true });
  if (!fs.existsSync(`assets/raw/lots_orig/${name}.webp`)) fs.copyFileSync(`${dir}/ground.webp`, `assets/raw/lots_orig/${name}.webp`);
  if (!fs.existsSync(`assets/raw/lots_orig/${name}.json`)) fs.copyFileSync(`${dir}/lot.json`, `assets/raw/lots_orig/${name}.json`);
}

async function run(name: string, spec: Spec): Promise<void> {
  const dir = `public/assets/lots/${name}`;
  const pic = ['png', 'jpg', 'jpeg', 'webp'].map((e) => `assets/raw/fence_free/${name}_nofence.${e}`).find((f) => fs.existsSync(f));
  if (!pic) return void console.log(name, 'no repainted picture yet');
  keepOriginals(name);
  const src = JSON.parse(fs.readFileSync(`assets/raw/lots_orig/${name}.json`, 'utf8'));
  const meta = await sharp(`assets/raw/lots_orig/${name}.webp`).metadata();
  const { data, info } = await sharp(pic).removeAlpha().resize(meta.width, meta.height, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  whiteEdges(data, info.width, info.height);
  await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).webp({ quality: 88 }).toFile(`${dir}/ground.webp`);
  const fences: { kind: string; style?: string; pts: Vec[] }[] = [];
  const solid: Vec[][] = [];
  (src.solid as Vec[][]).forEach((s, i) => {
    const b = box(s);
    if (Math.min(b.x1 - b.x0, b.y1 - b.y0) >= 1.2 || spec.keep?.includes(i)) return void solid.push(s);
    const vert = b.y1 - b.y0 > b.x1 - b.x0;
    const c = spec.at?.[i] ?? (vert ? (b.x0 + b.x1) / 2 : (b.y0 + b.y1) / 2);
    const [s0, s1] = vert ? [b.y0, b.y1] : [b.x0, b.x1];
    fences.push({ kind: spec.kind, ...(spec.style ? { style: spec.style } : {}), pts: vert ? [[r(c), r(s0)], [r(c), r(s1)]] : [[r(s0), r(c)], [r(s1), r(c)]] });
  });
  for (const [x0, y0, x1, y1] of spec.addSolid ?? []) {
    const h = 0.2;
    solid.push(x0 === x1 ? [[x0 - h, y0], [x0 + h, y0], [x0 + h, y1], [x0 - h, y1]] : [[x0, y0 - h], [x1, y0 - h], [x1, y0 + h], [x0, y0 + h]]);
  }
  fs.writeFileSync(`${dir}/lot.json`, JSON.stringify({ ...src, solid, fences }, null, 1) + '\n');
  console.log(name, `${fences.length} fences, ${solid.length} solids left`);
}

const args = process.argv.slice(2);
if (args[0] === '--src') {
  fs.mkdirSync('assets/raw/fence_free', { recursive: true });
  for (const name of args.slice(1)) {
    keepOriginals(name);
    await sharp(`assets/raw/lots_orig/${name}.webp`).png().toFile(`assets/raw/fence_free/${name}_src.png`);
  }
} else for (const [name, spec] of Object.entries(SPECS)) if (!args.length || args.includes(name)) await run(name, spec);
