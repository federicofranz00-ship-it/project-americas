/**
 * Props and vegetation from the Blender kit (phase 5 of docs/lowpoly-plan.md). No three.js here: the
 * building worker merges every chunk's props into two triangle soups (standing props that cast shadows,
 * and flat ones: decals, stepping stones), so a chunk's props cost one or two draw calls.
 *
 * The kit (tools/blender/build_props.py) is public/lowpoly/props.bin + props.json: Int16 positions at
 * 1/128 m in a model's local frame (x forward, y right in map terms, height), one palette cell per triangle.
 */
import index from '../../../assets/lowpoly/palette.index.json';
import { linear } from './geo';

export interface PropKit {
  pos: Int16Array;
  cell: Uint8Array;
  scale: number;
  /** kind -> variants: [first triangle, count, minx, maxx, miny, maxy, height]. */
  kinds: Record<string, number[][]>;
  /** Linear RGB per palette cell (0..1) and whether it glows at night. */
  rgb: Float32Array;
  glow: Uint8Array;
}

/** What the map thread sends for each prop (a Prop, plus how it lies if knocked over). */
export interface PropItem {
  id: string;
  type: string;
  sp?: string;
  x: number;
  y: number;
  rot?: number;
  w?: number;
  h?: number;
  to?: [number, number];
  variant?: string;
  fell?: number;
}

/** A merged soup: positions, colours (Uint8 rgb), effects (Uint8: wind sway, night glow). */
export interface PropSoup {
  pos: Float32Array;
  col: Uint8Array;
  fx: Uint8Array;
}

export interface ChunkProps {
  solid: PropSoup;
  flat: PropSoup;
  tris: number;
}

export async function loadPropKit(base = '/'): Promise<PropKit> {
  const [bin, meta] = await Promise.all([
    fetch(`${base}lowpoly/props.bin`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`props.bin ${r.status}`)))),
    fetch(`${base}lowpoly/props.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`props.json ${r.status}`)))),
  ]);
  const tris = meta.tris as number;
  const rgb = new Float32Array(256 * 3);
  const glow = new Uint8Array(256);
  for (const e of Object.values(index as Record<string, { r: number; c: number; hex: string; emit: boolean }>)) {
    const i = e.r * 16 + e.c;
    const c = linear(parseInt(e.hex.slice(1), 16));
    rgb[i * 3] = c.r;
    rgb[i * 3 + 1] = c.g;
    rgb[i * 3 + 2] = c.b;
    glow[i] = e.emit ? 1 : 0;
  }
  return { pos: new Int16Array(bin, 0, tris * 9), cell: new Uint8Array(bin, tris * 18, tris), scale: meta.scale, kinds: meta.kinds, rgb, glow };
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return h >>> 0;
}
const rnd = (id: string, salt: string) => hash(id + salt) / 4294967296;

/** Species when the map doesn't name one (same weights as the 2D game, views.ts SPECIES). */
const SPECIES: Record<string, [string, number][]> = {
  palm: [['palm', 4], ['royal_palm', 2.5], ['coconut_palm', 2], ['sabal_palm', 1.5], ['foxtail_palm', 1.6], ['travelers_palm', 0.6]],
  tree: [['tree', 3.5], ['oak', 3], ['banyan', 0.8], ['mango', 1.2], ['frangipani', 1], ['citrus', 0.8]],
  bush: [['bush', 4], ['seagrape', 1.5], ['bougainvillea', 1.3], ['hibiscus', 1.3], ['croton', 1.3], ['bird_paradise', 1], ['agave', 0.6], ['fern', 0.9], ['saw_palmetto', 0.8], ['ornamental_grass', 0.7]],
};
const VEG = new Set(['tree', 'palm', 'bush', 'mangrove']);

/** How a sized prop stretches to the map's w (and h): along its local y (width), both, or evenly. */
const SIZED: Record<string, 'y' | 'xy' | 'u'> = {
  'extra:awning_red': 'y', 'extra:awning_coral': 'y', 'extra:awning_blue': 'y', 'extra:awning_green': 'y',
  'extra:gate_walk': 'y', 'extra:gate_drive': 'y', road_closed: 'y', gas_canopy: 'xy', 'extra:stadium': 'xy', 'extra:rest_pavilion': 'u',
};

/** Models built facing another way than the map's rot: awnings get the wall's direction, the models face out from it. */
const TURN: Record<string, number> = {
  'extra:awning_red': Math.PI / 2, 'extra:awning_coral': Math.PI / 2, 'extra:awning_blue': Math.PI / 2, 'extra:awning_green': Math.PI / 2,
};
/** Drawn by the buildings instead (every shopfront has its own striped awning, buildings.ts). */
const SKIP = new Set(['extra:awning_red', 'extra:awning_coral', 'extra:awning_blue', 'extra:awning_green']);

export function kindOf(p: PropItem, kit: PropKit): string | undefined {
  const K = kit.kinds;
  if (p.type === 'tree' || p.type === 'palm' || p.type === 'bush') {
    if (p.sp) {
      if (K[`${p.type}:${p.sp}`]) return `${p.type}:${p.sp}`;
      for (const t of ['tree', 'bush', 'palm']) if (K[`${t}:${p.sp}`]) return `${t}:${p.sp}`;
    }
    const list = SPECIES[p.type];
    let k = rnd(p.id, 'sp') * list.reduce((s, x) => s + x[1], 0);
    for (const [sp, w] of list) if ((k -= w) <= 0) return `${p.type}:${sp}`;
    return `${p.type}:${list[0][0]}`;
  }
  if (p.type === 'extra' || p.type === 'decal') return K[`${p.type}:${p.sp}`] ? `${p.type}:${p.sp}` : undefined;
  if (p.type === 'parked_car') {
    const v = p.variant ?? (rnd(p.id, 'suv') < 0.22 ? 'suv' : 'car');
    return K[`parked_car:${v}`] ? `parked_car:${v}` : 'parked_car:car';
  }
  if (p.type === 'boat') return K[`boat:${p.variant}`] ? `boat:${p.variant}` : 'boat:speedboat';
  if (p.sp && K[`${p.type}:${p.sp}`]) return `${p.type}:${p.sp}`;
  return K[p.type] ? p.type : undefined;
}

interface Placed {
  v: number[];
  /** Map-space transform: x' = ox + ax*u + bx*v, y' = oy + ay*u + by*v, height = hz*h (+ lying). */
  ox: number;
  oy: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  sh: number;
  lying: boolean;
  sway: number;
  tint: number;
}

/** All the props of one chunk, merged. */
export function buildProps(items: PropItem[], kit: PropKit): ChunkProps {
  const solid: Placed[] = [], flat: Placed[] = [];
  let ns = 0, nf = 0;
  const wires: number[][] = [];
  for (const p of items) {
    const kind = kindOf(p, kit);
    if (!kind || SKIP.has(kind)) continue;
    const vs = kit.kinds[kind];
    const v = vs[hash(p.id + 'v') % vs.length];
    const veg = VEG.has(p.type);
    const roundish = veg || p.type === 'decal' || kind.startsWith('extra:stepping') || p.type === 'hay_bale';
    let rot = (p.rot ?? (roundish ? rnd(p.id, 'r') * Math.PI * 2 : 0)) + (TURN[kind] ?? 0);
    if (p.type === 'power_pole' && p.to) rot = Math.atan2(p.to[1] - p.y, p.to[0] - p.x);
    let sx = 1, sy = 1, sh = 1;
    const L = v[3] - v[2], W = v[5] - v[4];
    const mode = SIZED[kind];
    if (veg) sx = sy = sh = 0.86 + 0.28 * rnd(p.id, 's');
    else if (p.type === 'decal' && p.w) sx = sy = p.w / Math.max(L, W, 0.1);
    else if (mode === 'y' && p.w) sy = p.w / Math.max(W, 0.1);
    else if (mode === 'u' && p.w) sx = sy = p.w / Math.max(L, W, 0.1);
    else if (mode === 'xy' && p.w && p.h) (sx = p.w / Math.max(L, 0.1)), (sy = p.h / Math.max(W, 0.1));
    const c = Math.cos(rot), s = Math.sin(rot);
    const lying = p.fell !== undefined;
    const pl: Placed = {
      v, ox: p.x, oy: p.y, ax: c * sx, ay: s * sx, bx: -s * sy, by: c * sy, sh, lying,
      sway: veg ? 1 : 0, tint: veg ? 0.93 + 0.14 * rnd(p.id, 't') : 1,
    };
    if (lying) {
      // knocked over: the model's height runs along the fall, its width stays across
      const f = p.fell!, fc = Math.cos(f), fs = Math.sin(f);
      Object.assign(pl, { ax: fc, ay: fs, bx: -fs, by: fc, sway: 0 });
    }
    if (v[6] < 0.08) (flat.push(pl), (nf += v[1]));
    else (solid.push(pl), (ns += v[1]));
    if (p.type === 'power_pole' && p.to && !lying) wires.push([p.x, p.y, p.to[0], p.to[1]]);
  }
  const WIRE_TRIS = 3 * 4 * 4;
  ns += wires.length * WIRE_TRIS;
  const out = { solid: soup(ns), flat: soup(nf) };
  let o = 0;
  for (const pl of solid) o = emit(out.solid, o, pl, kit);
  for (const w of wires) o = wire(out.solid, o, w, kit);
  let f = 0;
  for (const pl of flat) f = emit(out.flat, f, pl, kit);
  return { solid: trim(out.solid, o), flat: trim(out.flat, f), tris: o + f };
}

function soup(tris: number): PropSoup {
  return { pos: new Float32Array(tris * 9), col: new Uint8Array(tris * 9), fx: new Uint8Array(tris * 6) };
}

function trim(s: PropSoup, tris: number): PropSoup {
  return tris * 9 === s.pos.length ? s : { pos: s.pos.slice(0, tris * 9), col: s.col.slice(0, tris * 9), fx: s.fx.slice(0, tris * 6) };
}

/** Copies one placed model into a soup; returns the next free triangle. */
function emit(out: PropSoup, t: number, pl: Placed, kit: PropKit): number {
  const [first, count, , , , , H] = pl.v;
  const q = 1 / kit.scale;
  const P = kit.pos, C = kit.cell;
  for (let k = 0; k < count; k++) {
    const ti = first + k;
    const cell = C[ti];
    const g = kit.glow[cell];
    const r = Math.min(255, kit.rgb[cell * 3] * 255 * pl.tint), gg = Math.min(255, kit.rgb[cell * 3 + 1] * 255 * pl.tint), b = Math.min(255, kit.rgb[cell * 3 + 2] * 255 * pl.tint);
    for (let j = 0; j < 3; j++) {
      const src = (ti * 3 + j) * 3;
      const u = P[src] * q, v = P[src + 1] * q, h = P[src + 2] * q;
      const d = (t * 3 + j) * 3;
      if (pl.lying) {
        out.pos[d] = pl.ox + pl.ax * h + pl.bx * v;
        out.pos[d + 1] = 0.12 + Math.abs(u) * 0.12;
        out.pos[d + 2] = pl.oy + pl.ay * h + pl.by * v;
      } else {
        out.pos[d] = pl.ox + pl.ax * u + pl.bx * v;
        out.pos[d + 1] = h * pl.sh;
        out.pos[d + 2] = pl.oy + pl.ay * u + pl.by * v;
      }
      out.col[d] = r;
      out.col[d + 1] = gg;
      out.col[d + 2] = b;
      const e = (t * 3 + j) * 2;
      out.fx[e] = pl.sway ? Math.round(255 * Math.min(1, Math.max(0, h / Math.max(H, 0.5))) ** 1.5) : 0;
      out.fx[e + 1] = g ? 255 : 0;
    }
    t++;
  }
  return t;
}

/** Three sagging wires from one pole to the next (crossarm ends and the top). */
function wire(out: PropSoup, t: number, w: number[], kit: PropKit): number {
  const [x0, y0, x1, y1] = w;
  const L = Math.hypot(x1 - x0, y1 - y0) || 1;
  const ux = (x1 - x0) / L, uy = (y1 - y0) / L;
  const nx = -uy, ny = ux;
  const dark = 1 * 18;
  void kit;
  for (const [off, z] of [[-0.85, 8.94], [0.85, 8.94], [0, 9.6]]) {
    const pt = (k: number): [number, number, number] => {
      const a = k / 4;
      return [x0 + (x1 - x0) * a + nx * off, z - Math.sin(Math.PI * a) * Math.min(0.9, L * 0.02), y0 + (y1 - y0) * a + ny * off];
    };
    for (let k = 0; k < 4; k++) {
      const A = pt(k), B = pt(k + 1);
      const r = 0.025;
      // a vertical strip and a horizontal one, so the wire shows from any angle
      const quads = [
        [[A[0], A[1] - r, A[2]], [B[0], B[1] - r, B[2]], [B[0], B[1] + r, B[2]], [A[0], A[1] + r, A[2]]],
        [[A[0] - nx * r, A[1], A[2] - ny * r], [B[0] - nx * r, B[1], B[2] - ny * r], [B[0] + nx * r, B[1], B[2] + ny * r], [A[0] + nx * r, A[1], A[2] + ny * r]],
      ];
      for (const qd of quads)
        for (const tri of [[0, 1, 2], [0, 2, 3]]) {
          for (let j = 0; j < 3; j++) {
            const p = qd[tri[j]], d = (t * 3 + j) * 3;
            out.pos[d] = p[0];
            out.pos[d + 1] = p[1];
            out.pos[d + 2] = p[2];
            out.col[d] = out.col[d + 1] = out.col[d + 2] = dark;
          }
          t++;
        }
    }
  }
  return t;
}
