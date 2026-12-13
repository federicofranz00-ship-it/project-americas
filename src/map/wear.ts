import { Texture } from 'pixi.js';

/**
 * Large-scale variation drawn over tiled textures so their repeat stops showing (city overhaul
 * Phase 1): a seamless wear layer (soft stains, dust and sun-faded patches, mostly transparent)
 * and blends of several variants of one texture through a soft noise mask.
 */

/** Seamless value noise with `period` cells across, sampled at (x, y) in [0, 1). */
function periodicNoise(seed: number, period: number): (x: number, y: number) => number {
  const cell = new Float32Array(period * period);
  let s = seed >>> 0 || 1;
  for (let i = 0; i < cell.length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    cell[i] = (s >>> 0) / 4294967296;
  }
  const at = (i: number, j: number) => cell[(((j % period) + period) % period) * period + (((i % period) + period) % period)];
  const sm = (t: number) => t * t * (3 - 2 * t);
  return (x, y) => {
    const fx = x * period, fy = y * period;
    const i = Math.floor(fx), j = Math.floor(fy);
    const tx = sm(fx - i), ty = sm(fy - j);
    const a = at(i, j) + (at(i + 1, j) - at(i, j)) * tx;
    const b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * tx;
    return a + (b - a) * ty;
  };
}

/** Fractal noise (four octaves), seamless on [0, 1). */
function fbm(seed: number, base: number): (x: number, y: number) => number {
  const oct = [0, 1, 2, 3].map((k) => periodicNoise(seed + k * 977, base << k));
  return (x, y) => (oct[0](x, y) * 0.5 + oct[1](x, y) * 0.27 + oct[2](x, y) * 0.15 + oct[3](x, y) * 0.08) / 1.0;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function repeat(t: Texture): Texture {
  t.source.style.addressMode = 'repeat';
  t.source.style.mipmapFilter = 'linear';
  t.source.style.update();
  t.source.autoGenerateMipmaps = true;
  t.source.updateMipmaps();
  return t;
}

/**
 * The wear layer: transparent mostly, with soft darker stains (grime, water marks) and lighter
 * sun-faded patches. `strength` scales both.
 */
export function wearTexture(seed: number, strength = 1, size = 512): Texture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const n = fbm(seed, 3), grit = fbm(seed + 31, 16);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const v = n(x / size, y / size) * 0.8 + grit(x / size, y / size) * 0.2;
      const dark = smooth(0.55, 0.8, v) * 0.17 * strength;
      const light = smooth(0.42, 0.24, v) * 0.11 * strength;
      const i = (y * size + x) * 4;
      if (dark >= light) {
        img.data[i] = 46;
        img.data[i + 1] = 40;
        img.data[i + 2] = 30;
        img.data[i + 3] = Math.round(dark * 255);
      } else {
        img.data[i] = 255;
        img.data[i + 1] = 250;
        img.data[i + 2] = 238;
        img.data[i + 3] = Math.round(light * 255);
      }
    }
  ctx.putImageData(img, 0, 0);
  return repeat(Texture.from(c));
}

/**
 * One seamless texture `reps` tiles across, made of the first variant with the others blended in
 * through soft blobs: the pattern now repeats every `reps` tiles, and the blobs read as natural
 * patches instead of a grid.
 */
export function blendVariants(list: Texture[], seed: number, reps = 4, maxSize = 2048): Texture {
  const tile = Math.min(list[0].width, Math.floor(maxSize / reps));
  const size = tile * reps;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const tiled = (t: Texture) => {
    const src = t.source.resource as CanvasImageSource;
    const layer = document.createElement('canvas');
    layer.width = layer.height = size;
    const l = layer.getContext('2d')!;
    for (let i = 0; i < reps; i++) for (let j = 0; j < reps; j++) l.drawImage(src, i * tile, j * tile, tile, tile);
    return layer;
  };
  ctx.drawImage(tiled(list[0]), 0, 0);
  const M = 128;
  for (let k = 1; k < list.length; k++) {
    // a soft mask, seamless over the whole texture, about a third of it covered
    const n = fbm(seed + k * 101, reps);
    const mask = document.createElement('canvas');
    mask.width = mask.height = M;
    const m = mask.getContext('2d')!;
    const img = m.createImageData(M, M);
    const cover = 1 - 0.65 / (k + 0.4);
    for (let y = 0; y < M; y++)
      for (let x = 0; x < M; x++) {
        const a = smooth(cover - 0.08, cover + 0.08, n(x / M, y / M));
        const i = (y * M + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
        img.data[i + 3] = Math.round(a * 255);
      }
    m.putImageData(img, 0, 0);
    const layer = tiled(list[k]);
    const l = layer.getContext('2d')!;
    l.globalCompositeOperation = 'destination-in';
    l.imageSmoothingEnabled = true;
    l.drawImage(mask, 0, 0, size, size);
    ctx.drawImage(layer, 0, 0);
  }
  return repeat(Texture.from(c));
}
