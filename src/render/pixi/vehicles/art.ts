import { Texture } from 'pixi.js';
import type { MapArt } from '../map/art';
import type { Vec } from '../../../map/types';
import { hashStr, rng } from '../../../map/geom';
import type { VehicleModel } from '../../../vehicles/model';

/** Vehicle sprites are 64 px per meter, pointing +x. */
export const VPPM = 64;

export interface PartTex {
  tex: Texture;
  paint?: Texture;
}

/**
 * Cut-up textures for one model, built once from its sprites: the body with holes where the
 * doors, hood and trunk are, each opening part on its own, the engine bay and trunk floor
 * clipped to their lids, and a dent overlay per damage zone.
 */
export interface VehicleTextures {
  w: number;
  h: number;
  /** Pixels per metre of these textures. */
  ppm: number;
  interior?: Texture;
  base: PartTex;
  doors: PartTex[];
  hood?: PartTex;
  trunk?: PartTex;
  engineBay?: Texture;
  trunkBay?: Texture;
  /** front, rear, left, right */
  dents: Texture[];
  /** White silhouette (for flashes and the burnt look). */
  silhouette: Texture;
  /** The windows: opaque where the body art is dark glass (people inside show through it). */
  glass: Texture;
  /** The same as alpha bytes (w × h, at VPPM px per metre, centred), for finding the windscreen. */
  glassA: Uint8Array;
}

type Img = CanvasImageSource;

function sourceOf(t: Texture): { img: Img; x: number; y: number; w: number; h: number } | null {
  const res = (t.source as unknown as { resource?: Img }).resource;
  if (!res) return null;
  const f = t.frame;
  return { img: res, x: f.x, y: f.y, w: f.width, h: f.height };
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return [c, c.getContext('2d')!];
}

export class VehicleArt {
  private cache = new Map<string, VehicleTextures | null>();
  constructor(private art: MapArt | undefined) {}

  get(m: VehicleModel): VehicleTextures | null {
    const key = m.id;
    if (this.cache.has(key)) return this.cache.get(key)!;
    let out: VehicleTextures | null = null;
    try {
      out = this.build(m);
    } catch (e) {
      console.warn('vehicle art', m.id, e);
    }
    this.cache.set(key, out);
    return out;
  }

  private build(m: VehicleModel): VehicleTextures | null {
    const bodyT = this.art?.sprite(m.art.body);
    if (!bodyT) return null;
    const body = sourceOf(bodyT);
    if (!body) return null;
    const paintT = m.paint ? this.art?.sprite(`${m.art.body}__paint`) : undefined;
    const paint = paintT ? sourceOf(paintT) : null;
    const sub = (id?: string) => {
      const t = id ? this.art?.sprite(id) : undefined;
      return t ? sourceOf(t) : null;
    };
    const interior = sub(m.art.interior);
    const engine = sub(m.art.engine);
    const trunk = sub(m.art.trunk);
    const W = body.w, H = body.h;
    const ppm = m.art.ppm ?? VPPM;
    const px = (p: Vec): Vec => [p[0] * ppm + W / 2, p[1] * ppm + H / 2];

    const draw = (src: ReturnType<typeof sourceOf>, keep: Vec[] | null, holes: Vec[][]): Texture | undefined => {
      if (!src) return undefined;
      const [c, g] = canvas(W, H);
      g.drawImage(src.img, src.x, src.y, src.w, src.h, 0, 0, W, H);
      const path = (poly: Vec[]) => {
        g.beginPath();
        poly.forEach((p, i) => {
          const [x, y] = px(p);
          if (i) g.lineTo(x, y);
          else g.moveTo(x, y);
        });
        g.closePath();
        g.fill();
      };
      if (keep) {
        g.globalCompositeOperation = 'destination-in';
        path(keep);
      }
      g.globalCompositeOperation = 'destination-out';
      for (const h of holes) path(h);
      return Texture.from(c);
    };

    const parts = [...m.doors.map((d) => d.poly), ...(m.hood ? [m.hood.poly] : []), ...(m.trunk ? [m.trunk.poly] : [])];
    const part = (poly: Vec[]): PartTex => ({ tex: draw(body, poly, [])!, paint: draw(paint, poly, []) });
    const out: VehicleTextures = {
      w: W,
      h: H,
      ppm,
      interior: draw(interior, null, []),
      base: { tex: draw(body, null, parts)!, paint: draw(paint, null, parts) },
      doors: m.doors.map((d) => part(d.poly)),
      hood: m.hood ? part(m.hood.poly) : undefined,
      trunk: m.trunk ? part(m.trunk.poly) : undefined,
      engineBay: m.hood ? draw(engine ?? interior ?? body, m.hood.poly, []) : undefined,
      trunkBay: m.trunk ? draw(trunk ?? interior ?? body, m.trunk.poly, []) : undefined,
      dents: [0, 1, 2, 3].map((z) => this.dents(m, body, z)),
      silhouette: this.silhouette(body),
      ...this.glass(body),
    };
    return out;
  }

  private silhouette(body: NonNullable<ReturnType<typeof sourceOf>>): Texture {
    const [c, g] = canvas(body.w, body.h);
    g.drawImage(body.img, body.x, body.y, body.w, body.h, 0, 0, body.w, body.h);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = '#fff';
    g.fillRect(0, 0, body.w, body.h);
    return Texture.from(c);
  }

  private glass(body: NonNullable<ReturnType<typeof sourceOf>>): { glass: Texture; glassA: Uint8Array } {
    const [c, g] = canvas(body.w, body.h);
    g.drawImage(body.img, body.x, body.y, body.w, body.h, 0, 0, body.w, body.h);
    const im = g.getImageData(0, 0, c.width, c.height);
    const d = im.data;
    for (let i = 0; i < d.length; i += 4) {
      // dark, fairly grey pixels: tinted glass (paint is a separate multiply layer, so the body art is light)
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      const lum = 0.3 * r + 0.59 * gg + 0.11 * b;
      const sat = Math.max(r, gg, b) - Math.min(r, gg, b);
      const k = d[i + 3] > 200 && sat < 60 ? Math.max(0, Math.min(1, (95 - lum) / 35)) : 0;
      d[i] = d[i + 1] = d[i + 2] = 255;
      d[i + 3] = Math.round(k * 255);
    }
    g.putImageData(im, 0, 0);
    const a = new Uint8Array(c.width * c.height);
    for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
    return { glass: Texture.from(c), glassA: a };
  }

  /** Crumples, scuffs and scratches for one zone, kept inside the body outline. */
  private dents(m: VehicleModel, body: NonNullable<ReturnType<typeof sourceOf>>, zone: number): Texture {
    const W = body.w, H = body.h;
    const [c, g] = canvas(W, H);
    const rand = rng(hashStr(`${m.id}:dent:${zone}`));
    // zone area: front/rear third, left/right strip
    const inZone = (): [number, number] => {
      if (zone === 0) return [W * (0.78 + rand() * 0.22), H * (0.1 + rand() * 0.8)];
      if (zone === 1) return [W * rand() * 0.2, H * (0.1 + rand() * 0.8)];
      if (zone === 2) return [W * (0.12 + rand() * 0.76), H * rand() * 0.22];
      return [W * (0.12 + rand() * 0.76), H * (1 - rand() * 0.22)];
    };
    for (let i = 0; i < 26; i++) {
      const [x, y] = inZone();
      const r = 4 + rand() * 12;
      const grd = g.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r);
      grd.addColorStop(0, 'rgba(255,255,255,0.35)');
      grd.addColorStop(0.45, 'rgba(40,40,44,0.55)');
      grd.addColorStop(1, 'rgba(20,20,22,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.ellipse(x, y, r * (1 + rand()), r, rand() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
    g.lineCap = 'round';
    for (let i = 0; i < 22; i++) {
      const [x, y] = inZone();
      const a = zone < 2 ? Math.PI / 2 + (rand() - 0.5) : (rand() - 0.5) * 0.6;
      const l = 6 + rand() * 18;
      g.strokeStyle = rand() < 0.5 ? 'rgba(235,235,230,0.7)' : 'rgba(30,30,32,0.6)';
      g.lineWidth = 0.6 + rand();
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      g.stroke();
    }
    // keep it on the car
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(body.img, body.x, body.y, body.w, body.h, 0, 0, W, H);
    return Texture.from(c);
  }
}

/** Soft round sprite used for light glows and particles. */
let glowTex: Texture | null = null;
export function glowTexture(): Texture {
  if (glowTex) return glowTex;
  const [c, g] = canvas(64, 64);
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.5)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  glowTex = Texture.from(c);
  return glowTex;
}

/** Headlight beam: a soft cone pointing +x from its left-middle edge. */
let beamTex: Texture | null = null;
export function beamTexture(): Texture {
  if (beamTex) return beamTex;
  const [c, g] = canvas(256, 128);
  const grd = g.createLinearGradient(0, 0, 256, 0);
  grd.addColorStop(0, 'rgba(255,250,220,0.9)');
  grd.addColorStop(1, 'rgba(255,250,220,0)');
  g.fillStyle = grd;
  g.beginPath();
  g.moveTo(0, 56);
  g.lineTo(256, 0);
  g.lineTo(256, 128);
  g.lineTo(0, 72);
  g.closePath();
  g.filter = 'blur(6px)';
  g.fill();
  beamTex = Texture.from(c);
  return beamTex;
}
