/**
 * Night lights and weather shared by both renderers: where the fixed lights are (street lamps, car
 * park lamps, lit windows, pools, neon...), where puddles form, and the weather's own clock.
 */
import type { MapGeometry } from '../map/build';
import type { Vec } from '../map/types';
import { centroid, hashStr, polyArea } from '../map/geom';
import { frame } from '../map/roofkit';

export type Weather = 'clear' | 'cloudy' | 'rain' | 'storm';

export interface Light {
  x: number;
  y: number;
  /** Glow radius, m. */
  r: number;
  color: number;
  /** Strength 0..1. */
  a: number;
  /** Lit from this hour (windows come on at different times) */
  on?: number;
}

export interface Puddle {
  x: number;
  y: number;
  rot: number;
  /** Which of three shapes. */
  k: number;
  /** Width, m. */
  w: number;
}

/** Lights and puddle spots are binned in square cells this big (m). */
export const CELL = 120;

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const smooth = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Every fixed light on the map and every puddle spot, binned by cell ("cx,cy"). */
export function collectLights(geo: MapGeometry): { grid: Map<string, Light[]>; puddles: Map<string, Puddle[]> } {
  const grid = new Map<string, Light[]>();
  const puddles = new Map<string, Puddle[]>();

    const add = (l: Light) => {
      const k = `${Math.floor(l.x / CELL)},${Math.floor(l.y / CELL)}`;
      let a = grid.get(k);
      if (!a) grid.set(k, (a = []));
      a.push(l);
    };
    // street lamps: the head hangs ~6 m out along the arm
    for (const p of geo.decor) {
      if (p.type !== 'streetlight') continue;
      add({ x: p.x + Math.cos(p.rot ?? 0) * 6, y: p.y + Math.sin(p.rot ?? 0) * 6, r: 18, color: 0xffb860, a: 1 });
    }
    // puddle spots: every ~30 m on about a third of the road, mostly toward the kerb
    const up = new Set(geo.data.nodes.filter((n) => n.level === 1).map((n) => n.id));
    for (const rg of geo.roads.values()) {
      // (not up on the highway decks)
      if (up.has(rg.road.a) || up.has(rg.road.b)) continue;
      for (let s = 12; s < rg.line.length - 12; s += 30) {
        const h = hashStr(`${rg.road.id}:${Math.round(s)}`) & 0x7fffffff; // (kept positive: a negative hash gave tiny puddles off the road)
        if (h % 3) continue;
        const { p, t } = rg.line.at(s + (h % 17));
        const side = (h >> 4) % 2 ? 1 : -1;
        const off = side * (rg.hw - 1 - ((h >> 6) % 30) / 10);
        const x = p[0] - t[1] * off, y = p[1] + t[0] * off;
        const k = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
        let a = puddles.get(k);
        if (!a) puddles.set(k, (a = []));
        a.push({ x, y, rot: Math.atan2(t[1], t[0]) + ((h >> 9) % 10) / 10 - 0.5, k: (h >> 3) % 3, w: 2 + ((h >> 11) % 30) / 10 });
      }
    }
    const { data } = geo;
    for (const p of data.props) {
      // street lamps in the furniture strip: the head hangs ~6 m out along the arm, over the road
      if (p.type === 'streetlight' && p.sp === 'street') add({ x: p.x + Math.cos(p.rot ?? 0) * 6, y: p.y + Math.sin(p.rot ?? 0) * 6, r: 18, color: 0xffb860, a: 1 });
      else if (p.type === 'parking_light' || p.type === 'streetlight') add({ x: p.x, y: p.y, r: 15, color: 0xfff0d0, a: 0.8 });
      else if (p.type === 'extra' && (p.sp === 'rest_pavilion' || p.sp === 'swamp_shack' || p.sp === 'stilt_cabin' || p.sp === 'fruit_stand')) add({ x: p.x, y: p.y, r: 9, color: 0xffc070, a: 0.7 });
      else if (p.type === 'extra' && (p.sp === 'cruise_ship')) for (let s = -90; s <= 90; s += 15) add({ x: p.x + Math.cos(p.rot ?? 0) * s, y: p.y + Math.sin(p.rot ?? 0) * s, r: 22, color: 0xfff2d8, a: 0.7 });
      else if (p.type === 'extra' && p.sp === 'airliner') add({ x: p.x, y: p.y, r: 14, color: 0xeaf2ff, a: 0.5 });
      else if (p.type === 'extra' && p.sp === 'dining_terrace') add({ x: p.x, y: p.y, r: 8, color: 0xffb860, a: 0.8 });
      else if (p.type === 'extra' && p.sp === 'buoy') add({ x: p.x, y: p.y, r: 3, color: 0xff6040, a: 0.8 });
    }
    // lamps every 18 m down the piers and the boardwalks
    for (const l of data.lots) {
      if (l.surface !== 'boardwalk') continue;
      const f = frame(l.poly);
      for (let s = -f.w / 2 + 6; s <= f.w / 2 - 4; s += 18) add({ x: f.c[0] + f.ax[0] * s, y: f.c[1] + f.ax[1] * s, r: 12, color: 0xffc878, a: 0.9 });
    }
    // swimming pools glow from their underwater lamps
    for (const l of data.lots) {
      if (l.kind !== 'water' || Math.abs(polyArea(l.poly)) > 400) continue;
      const c = centroid(l.poly);
      add({ x: c[0], y: c[1], r: Math.sqrt(Math.abs(polyArea(l.poly))) * 0.9 + 3, color: 0x58e6ff, a: 0.75 });
    }
    // windows: warm light spilling round lived-in and working buildings, coming on through the evening
    const LIT: Record<string, [number, number]> = {
      house: [0.7, 11], apartment: [0.8, 12], hotel: [0.9, 14], office: [0.6, 14], store: [0.7, 10], minimarket: [1, 10],
      restaurant: [1, 10], bar: [1, 10], nightclub: [1, 12], gas_store: [1, 10], police: [1, 12], clinic: [0.8, 12], hospital: [1, 14], mall: [0.8, 16],
    };
    for (const b of data.buildings) {
      const lit = LIT[b.type];
      if (!lit) continue;
      const h = hashStr(b.id) & 0x7fffffff;
      if ((h % 100) / 100 > lit[0]) continue;
      const on = 18 + ((h >> 7) % 40) / 10;
      const P = b.poly;
      const bc = centroid(P);
      for (let i = 0; i < P.length; i++) {
        const a = P[i], c = P[(i + 1) % P.length];
        const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
        // (the light falls on the ground outside the wall, not on the roof)
        let nx = (c[1] - a[1]) / (len || 1), ny = -(c[0] - a[0]) / (len || 1);
        const mx = (a[0] + c[0]) / 2, my = (a[1] + c[1]) / 2;
        if ((mx + nx - bc[0]) ** 2 + (my + ny - bc[1]) ** 2 < (mx - bc[0]) ** 2 + (my - bc[1]) ** 2) (nx = -nx), (ny = -ny);
        const n = Math.max(1, Math.round(len / lit[1]));
        for (let k = 0; k < n; k++) {
          if (((h >> (k % 20)) & 3) === 0) continue;
          const t = (k + 0.5) / n;
          add({ x: lerp(a[0], c[0], t) + nx * 3, y: lerp(a[1], c[1], t) + ny * 3, r: Math.min(7, 3 + len / n / 3), color: 0xffb870, a: 0.45, on });
        }
      }
      // neon on the clubs: a pink or teal wash in front
      if (b.type === 'nightclub') {
        const fe = b.entrances.find((e) => e.kind === 'front') ?? b.entrances[0];
        if (fe) {
          const a = P[fe.edge], c = P[(fe.edge + 1) % P.length];
          add({ x: (a[0] + c[0]) / 2, y: (a[1] + c[1]) / 2, r: 16, color: h % 2 ? 0xff40c0 : 0x30f0e0, a: 0.9 });
        }
      }
    }
    return { grid, puddles };
}

/**
 * The weather: it changes every few game hours (a game minute is a real second); rain eases in and
 * out, the ground soaks up and dries, storms flash.
 */
export class WeatherClock {
  weather: Weather = 'clear';
  /** Rain strength now, 0..1. */
  rain = 0;
  /** How wet the ground is, 0..1. */
  wet = 0;
  /** Lightning flash, 1 at the strike fading to 0. */
  flash = 0;
  /** Cloud cover now, 0..1 (eases). */
  cloud = 0;
  private t = 0;
  private next = 60 * (2 + Math.random() * 4);

  set(w: Weather): void {
    this.weather = w;
    this.t = 0;
  }

  update(dt: number): void {
    this.t += dt;
    if (this.t > this.next) {
      this.t = 0;
      this.next = 60 * (2 + Math.random() * 5);
      const k = Math.random();
      this.weather = k < 0.55 ? 'clear' : k < 0.75 ? 'cloudy' : k < 0.93 ? 'rain' : 'storm';
    }
    const w = this.weather;
    const wantRain = w === 'rain' ? 0.7 : w === 'storm' ? 1 : 0;
    this.rain += Math.sign(wantRain - this.rain) * Math.min(Math.abs(wantRain - this.rain), dt * 0.15);
    const wantCloud = w === 'clear' ? 0 : w === 'cloudy' ? 0.55 : w === 'rain' ? 0.8 : 1;
    this.cloud += Math.sign(wantCloud - this.cloud) * Math.min(Math.abs(wantCloud - this.cloud), dt * 0.1);
    if (w === 'storm' && Math.random() < dt * 0.08) this.flash = 1;
    this.flash = Math.max(0, this.flash - dt * 3.5);
    this.wet = Math.max(0, Math.min(1, this.wet + (this.rain > 0.2 ? dt * 0.05 * this.rain : -dt / 90)));
  }
}

export type { Vec };
