/**
 * The furniture kit (tools/blender/build_furniture.py, phase 9 of docs/lowpoly-plan.md): one model
 * per interior item type, built at the item's own size. public/lowpoly/furniture.bin holds Int16
 * positions (1/256 m: x forward, y right, height) and then one palette cell per triangle.
 */
import index from '../../../assets/lowpoly/palette.index.json';
import { linear } from './geo';

export interface FurnitureKit {
  pos: Int16Array;
  cell: Uint8Array;
  scale: number;
  /** type -> [first triangle, count, height]. */
  kinds: Record<string, [number, number, number]>;
  /** Linear RGB per palette cell (0..1), whether it glows at night, and the upholstery cell. */
  rgb: Float32Array;
  glow: Uint8Array;
  fabric: number;
}

let kit: FurnitureKit | null = null;
let loading: Promise<FurnitureKit | null> | null = null;

/** The kit if it has loaded (null until then). */
export function furnitureKit(): FurnitureKit | null {
  return kit;
}

export function loadFurnitureKit(base = import.meta.env.BASE_URL ?? '/'): Promise<FurnitureKit | null> {
  if (loading) return loading;
  loading = (async () => {
    try {
      const [bin, meta] = await Promise.all([
        fetch(`${base}lowpoly/furniture.bin`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`furniture.bin ${r.status}`)))),
        fetch(`${base}lowpoly/furniture.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`furniture.json ${r.status}`)))),
      ]);
      const tris = meta.tris as number;
      const rgb = new Float32Array(256 * 3);
      const glow = new Uint8Array(256);
      const pal = index as Record<string, { r: number; c: number; hex: string; emit: boolean }>;
      for (const e of Object.values(pal)) {
        const i = e.r * 16 + e.c;
        const c = linear(parseInt(e.hex.slice(1), 16));
        rgb[i * 3] = c.r;
        rgb[i * 3 + 1] = c.g;
        rgb[i * 3 + 2] = c.b;
        glow[i] = e.emit ? 1 : 0;
      }
      kit = {
        pos: new Int16Array(bin, 0, tris * 9),
        cell: new Uint8Array(bin, tris * 18, tris),
        scale: meta.scale,
        kinds: meta.kinds,
        rgb,
        glow,
        fabric: pal.cushion.r * 16 + pal.cushion.c,
      };
      return kit;
    } catch (e) {
      console.warn('furniture kit', e);
      return null;
    }
  })();
  return loading;
}
