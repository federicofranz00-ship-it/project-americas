import { Container, Graphics, RenderTexture, Sprite, Texture } from 'pixi.js';
import type { Game } from '../../game/Game';
import type { PixiWorld } from './world';
import type { Vec } from '../../map/types';
import { centroid, hashStr, polyArea } from '../../map/geom';
import { frame } from '../../map/roofkit';

/**
 * Day, night and weather (world detail Session 7).
 *
 * The world is drawn as by day; over it goes a light map the size of the screen, multiplied in. The
 * light map is filled with the ambient colour for the hour and the weather, then every light near the
 * camera (street lamps, car park lamps, lit windows, pools, neon, headlights and tail lights) is added
 * on top as a soft glow, in world space under the same camera transform as the world. By day the light
 * map is white and the overlay is hidden. Rain is a screen-space layer of streaks over everything.
 */

type Weather = 'clear' | 'cloudy' | 'rain' | 'storm';

interface Light {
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

const CELL = 120;

/** A radial glow: white in the middle fading to nothing at the rim. */
function glowTexture(): Texture {
  const n = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.15, 'rgba(255,255,255,0.85)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.3)');
  grd.addColorStop(0.75, 'rgba(255,255,255,0.08)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, n, n);
  return Texture.from(c);
}

/** A headlight beam: a cone opening to the right (+x), bright at the lamp, fading with distance. */
function beamTexture(): Texture {
  const w = 256, h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, w, 0);
  grd.addColorStop(0, 'rgba(255,255,255,0.95)');
  grd.addColorStop(0.5, 'rgba(255,255,255,0.45)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.beginPath();
  g.moveTo(0, h / 2 - 6);
  g.lineTo(w, 0);
  g.lineTo(w, h);
  g.lineTo(0, h / 2 + 6);
  g.closePath();
  g.fill();
  // soften the cone's sides
  g.globalCompositeOperation = 'destination-in';
  const side = g.createLinearGradient(0, 0, 0, h);
  side.addColorStop(0, 'rgba(0,0,0,0)');
  side.addColorStop(0.3, 'rgba(0,0,0,1)');
  side.addColorStop(0.7, 'rgba(0,0,0,1)');
  side.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = side;
  g.fillRect(0, 0, w, h);
  return Texture.from(c);
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const mix = (c0: number, c1: number, k: number) => {
  const r = lerp((c0 >> 16) & 255, (c1 >> 16) & 255, k), g = lerp((c0 >> 8) & 255, (c1 >> 8) & 255, k), b = lerp(c0 & 255, c1 & 255, k);
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
};
const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const DAY = 0xffffff, DUSK = 0xf2b98c, NIGHT = 0x404c78, DAWN = 0xe8c4b8;

export class Lighting {
  /** Forced hour for testing (null = the game clock). */
  forceHour: number | null = null;
  weather: Weather = 'clear';
  /** Rain strength now, 0..1 (eases in and out). */
  rain = 0;
  /** 0 = day, 1 = full night. */
  night = 0;

  private overlay: Sprite;
  private rt: RenderTexture;
  private lightRoot = new Container();
  private lightLayer = new Container();
  private pool: Sprite[] = [];
  private beams: Sprite[] = [];
  private glow = glowTexture();
  private beam = beamTexture();
  private grid = new Map<string, Light[]>();
  private rainG = new Graphics();
  private drops: { x: number; y: number; l: number; s: number }[] = [];
  private flash = 0;
  /** How wet the ground is, 0..1: it soaks up while it rains and dries over a game hour or so. */
  wet = 0;
  private puddleGrid = new Map<string, { x: number; y: number; rot: number; k: number; w: number }[]>();
  private puddleLayer = new Container();
  private puddles: Sprite[] = [];
  private weatherT = 0;
  private nextChange = 0;

  constructor(
    private game: Game,
    private world: PixiWorld,
  ) {
    const { app } = world;
    this.rt = RenderTexture.create({ width: app.screen.width, height: app.screen.height });
    this.overlay = new Sprite(this.rt);
    this.overlay.blendMode = 'multiply';
    this.overlay.visible = false;
    this.lightRoot.addChild(this.lightLayer);
    // between the world and the HUD
    app.stage.addChildAt(this.overlay, app.stage.getChildIndex(world.worldLayer) + 1);
    app.stage.addChildAt(this.rainG, app.stage.getChildIndex(this.overlay) + 1);
    this.nextChange = 60 * (2 + Math.random() * 4);
    // puddles lie on the road, under the cars and the kerbside props
    this.puddleLayer.zIndex = 1;
    world.objectLayer.addChild(this.puddleLayer);
    this.collect();
  }

  /** Every fixed light on the map, binned by cell. */
  private collect(): void {
    const geo = this.game.map?.geo;
    if (!geo) return;
    const add = (l: Light) => {
      const k = `${Math.floor(l.x / CELL)},${Math.floor(l.y / CELL)}`;
      let a = this.grid.get(k);
      if (!a) this.grid.set(k, (a = []));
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
        let a = this.puddleGrid.get(k);
        if (!a) this.puddleGrid.set(k, (a = []));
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
  }

  /** The hour this frame (forced or the game clock). */
  get hour(): number {
    return this.forceHour ?? this.game.peds?.clock.hour ?? 12;
  }

  setWeather(w: Weather): void {
    this.weather = w;
    this.weatherT = 0;
  }

  update(dt: number): void {
    const { camera } = this.game;
    const { app } = this.world;
    const h = this.hour;
    // the weather changes every few game hours (a game minute is a real second)
    this.weatherT += dt;
    if (this.weatherT > this.nextChange) {
      this.weatherT = 0;
      this.nextChange = 60 * (2 + Math.random() * 5);
      const k = Math.random();
      this.weather = k < 0.55 ? 'clear' : k < 0.75 ? 'cloudy' : k < 0.93 ? 'rain' : 'storm';
    }
    const wantRain = this.weather === 'rain' ? 0.7 : this.weather === 'storm' ? 1 : 0;
    this.rain += Math.sign(wantRain - this.rain) * Math.min(Math.abs(wantRain - this.rain), dt * 0.15);

    // ambient: day, dusk, night, dawn
    const dusk = smooth(17.3, 18.6, h) * (1 - smooth(19.2, 20.4, h));
    const nightK = Math.max(smooth(18.6, 20.4, h), 1 - smooth(5, 6.8, h));
    const dawn = smooth(5, 6, h) * (1 - smooth(6.3, 7.5, h));
    let amb = mix(DAY, DUSK, dusk * 0.85);
    amb = mix(amb, DAWN, dawn * 0.6);
    amb = mix(amb, NIGHT, nightK);
    this.night = nightK;
    // clouds and rain grey the day and darken the night
    const grey = this.weather === 'cloudy' ? 0.25 : 0;
    amb = mix(amb, 0x8a93a3, Math.max(grey, this.rain * 0.45) * (1 - nightK * 0.6));
    // indoors the lamps are on
    if (this.game.interiors?.current) amb = mix(amb, 0xf4ecdc, 0.75);
    // lightning
    if (this.weather === 'storm' && Math.random() < dt * 0.08) this.flash = 1;
    this.flash = Math.max(0, this.flash - dt * 3.5);
    if (this.flash > 0) amb = mix(amb, 0xffffff, this.flash * (this.flash > 0.6 ? 1 : 0.5));

    // the ground soaks up while it rains, then dries
    this.wet = Math.max(0, Math.min(1, this.wet + (this.rain > 0.2 ? dt * 0.05 * this.rain : -dt / 90)));
    this.drawPuddles();

    const w = app.screen.width, hh = app.screen.height;
    if (this.rt.width !== w || this.rt.height !== hh) {
      // (a new texture: resizing the old one in place left the overlay sprite at the old size, so going
      // fullscreen showed the night only over the window's former area)
      const old = this.rt;
      this.rt = RenderTexture.create({ width: w, height: hh });
      this.overlay.texture = this.rt;
      this.overlay.setSize(w, hh);
      old.destroy(true);
    }

    // traffic switches its lights on at dusk and in rain (the player's own car uses its switch)
    const lamps = nightK > 0.35 || this.rain > 0.4;
    for (const a of this.game.traffic?.agents.values() ?? []) a.v.headlights = lamps;

    const dark = amb !== DAY;
    this.overlay.visible = dark;
    if (dark) {
      // lights fade in as it gets dark
      const lightK = smooth(0.15, 0.7, nightK + this.rain * 0.25);
      let used = 0, usedB = 0;
      if (lightK > 0.01) {
        const r = camera.viewRect(30);
        const cx0 = Math.floor(r.x0 / CELL), cx1 = Math.floor(r.x1 / CELL), cy0 = Math.floor(r.y0 / CELL), cy1 = Math.floor(r.y1 / CELL);
        // (zoomed far out there are too many: keep the bright ones)
        const cells = (cx1 - cx0 + 1) * (cy1 - cy0 + 1);
        const thin = cells > 220 ? Math.ceil(cells / 220) : 1;
        for (let cx = cx0; cx <= cx1; cx++)
          for (let cy = cy0; cy <= cy1; cy++) {
            const list = this.grid.get(`${cx},${cy}`);
            if (!list) continue;
            for (let i = 0; i < list.length; i += thin) {
              const l = list[i];
              if (l.on !== undefined && !(h >= l.on || h < 6.5)) continue;
              const s = this.sprite(used++);
              s.position.set(l.x, l.y);
              s.width = s.height = l.r * 2 * (thin > 1 ? 1.4 : 1);
              s.tint = l.color;
              s.alpha = l.a * lightK;
            }
          }
        // cars: headlight beams ahead, red glow behind, when the engine runs
        for (const e of this.game.ecs.query('vehicle', 'transform')) {
          const t = this.game.ecs.get(e, 'transform')!;
          if (t.x < r.x0 || t.x > r.x1 || t.y < r.y0 || t.y > r.y1) continue;
          const v = this.game.ecs.get(e, 'vehicle')!;
          if (v.burnt || !v.headlights || !v.sim.engineOn) continue;
          const L = v.model.length / 2, ca = Math.cos(t.angle), sa = Math.sin(t.angle);
          const b = this.beamSprite(usedB++);
          b.position.set(t.x + ca * L, t.y + sa * L);
          b.rotation = t.angle;
          b.width = 22;
          b.height = 9;
          b.alpha = 0.8 * lightK;
          const tl = this.sprite(used++);
          tl.position.set(t.x - ca * L, t.y - sa * L);
          tl.width = tl.height = 4.5;
          tl.tint = 0xff2a1a;
          tl.alpha = 0.85 * lightK;
        }
      }
      for (let i = used; i < this.pool.length; i++) this.pool[i].visible = false;
      for (let i = usedB; i < this.beams.length; i++) this.beams[i].visible = false;
      this.lightLayer.scale.copyFrom(this.world.worldLayer.scale);
      this.lightLayer.position.copyFrom(this.world.worldLayer.position);
      app.renderer.render({ container: this.lightRoot, target: this.rt, clear: true, clearColor: [((amb >> 16) & 255) / 255, ((amb >> 8) & 255) / 255, (amb & 255) / 255, 1] });
    }
    this.drawRain(dt, w, hh);
  }

  private drawPuddles(): void {
    let used = 0;
    if (this.wet > 0.02) {
      const tex = [1, 2, 3].map((i) => this.world.art.sprite(`prop_puddle_${i}`));
      const r = this.game.camera.viewRect(10);
      for (let cx = Math.floor(r.x0 / CELL); cx <= Math.floor(r.x1 / CELL); cx++)
        for (let cy = Math.floor(r.y0 / CELL); cy <= Math.floor(r.y1 / CELL); cy++)
          for (const p of this.puddleGrid.get(`${cx},${cy}`) ?? []) {
            const tx = tex[p.k];
            if (!tx) continue;
            let s = this.puddles[used];
            if (!s) {
              s = new Sprite(tx);
              s.anchor.set(0.5);
              this.puddles.push(s);
              this.puddleLayer.addChild(s);
            }
            s.texture = tx;
            s.visible = true;
            s.position.set(p.x, p.y);
            s.rotation = p.rot;
            // (they spread as it gets wetter)
            // (a little see-through, so the road shows at the thin wet edge)
            const sc = ((p.w * 1.3) / tx.width) * (0.5 + 0.5 * this.wet);
            s.scale.set(sc);
            s.tint = 0xc8d0d8;
            s.alpha = Math.min(0.75, this.wet * 1.0);
            used++;
          }
    }
    for (let i = used; i < this.puddles.length; i++) this.puddles[i].visible = false;
  }

  private sprite(i: number): Sprite {
    let s = this.pool[i];
    if (!s) {
      s = new Sprite(this.glow);
      s.anchor.set(0.5);
      s.blendMode = 'add';
      this.pool.push(s);
      this.lightLayer.addChild(s);
    }
    s.visible = true;
    return s;
  }

  private beamSprite(i: number): Sprite {
    let s = this.beams[i];
    if (!s) {
      s = new Sprite(this.beam);
      s.anchor.set(0, 0.5);
      s.blendMode = 'add';
      s.tint = 0xfff4d8;
      this.beams.push(s);
      this.lightLayer.addChild(s);
    }
    s.visible = true;
    return s;
  }

  /** Rain: slanted streaks falling across the screen, more of them the harder it rains. */
  private drawRain(dt: number, w: number, h: number): void {
    const g = this.rainG;
    g.clear();
    const want = Math.round(this.rain * 420);
    if (want === 0) {
      this.drops.length = 0;
      return;
    }
    while (this.drops.length < want) this.drops.push({ x: Math.random() * w, y: Math.random() * h, l: 10 + Math.random() * 16, s: 900 + Math.random() * 500 });
    this.drops.length = want;
    const slant = 0.25;
    for (const d of this.drops) {
      d.y += d.s * dt;
      d.x += d.s * slant * dt;
      if (d.y > h) (d.y = -d.l), (d.x = Math.random() * w);
      if (d.x > w) d.x -= w;
      g.moveTo(d.x, d.y).lineTo(d.x - d.l * slant, d.y - d.l);
    }
    g.stroke({ width: 1, color: 0xc8d4e4, alpha: 0.35 + this.rain * 0.2 });
  }

  /** For the dev console: a list of where the fixed lights are thickest (unused in play). */
  count(): number {
    let n = 0;
    for (const a of this.grid.values()) n += a.length;
    return n;
  }
}

export type { Weather, Light, Vec };
