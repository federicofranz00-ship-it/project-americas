/**
 * Light and weather for the 3D renderer (phase 8 of docs/lowpoly-plan.md).
 *
 * - The sun crosses the sky with the hour (east to west, low and golden at dawn and dusk); at night
 *   a dim blue moon takes over. A sky light fills the shade, haze thickens far off and in rain.
 * - Weather (nightlights.ts): clouds dim the sun, rain falls as streaks around the view, the ground
 *   darkens and shines and puddles spread, storms flash.
 * - Night: every fixed light (street lamps, car park lamps, lit windows, pools, neon...) draws a soft
 *   pool of light on the ground (one instanced mesh, added on top); cars throw headlight beams the
 *   same way. Only the few lamps nearest the view are real lights, so they light walls and cars too,
 *   and the player's car gets a real headlight.
 */
import * as THREE from 'three';
import type { Game } from '../../game/Game';
import type { MapGeometry } from '../../map/build';
import { CELL, collectLights, smooth, WeatherClock, type Light, type Puddle, type Weather } from '../nightlights';

const DAY_SKY = new THREE.Color(0x9fb4c8);
const DUSK_SKY = new THREE.Color(0xe3a27c);
const NIGHT_SKY = new THREE.Color(0x0c1020);
const CLOUD_SKY = new THREE.Color(0x8a93a3);
const HEMI_DAY = new THREE.Color(0xbcd2ec);
const HEMI_DUSK = new THREE.Color(0xf0b890);
const HEMI_NIGHT = new THREE.Color(0x5868a0);
const HEMI_CLOUD = new THREE.Color(0xb4bcc8);
const SUN_DAY = new THREE.Color(0xfff3df);
const SUN_LOW = new THREE.Color(0xffb27a);
const MOON = new THREE.Color(0x9fb4ff);

const POOLS = 4000;
const BEAMS = 160;
const PUDDLES = 600;
const DROPS = 2600;
const LAMPS = 6;

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A soft round glow, white in the middle. */
export function glowTexture(): THREE.CanvasTexture {
  return canvasTexture(128, 128, (g) => {
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.15, 'rgba(255,255,255,0.85)');
    grd.addColorStop(0.45, 'rgba(255,255,255,0.3)');
    grd.addColorStop(0.75, 'rgba(255,255,255,0.08)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
  });
}

/** A soft round mark as grey on black, for alphaMap (which reads the colour, not the alpha). */
export function markTexture(): THREE.CanvasTexture {
  return canvasTexture(64, 64, (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, 64, 64);
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 31);
    grd.addColorStop(0, '#fff');
    grd.addColorStop(0.5, '#e0e0e0');
    grd.addColorStop(1, '#000');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
  });
}

/** A headlight beam opening along +x from the lamp at the left edge. */
function beamTexture(): THREE.CanvasTexture {
  return canvasTexture(256, 128, (g) => {
    const grd = g.createLinearGradient(0, 0, 256, 0);
    grd.addColorStop(0, 'rgba(255,255,255,0.95)');
    grd.addColorStop(0.5, 'rgba(255,255,255,0.45)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.moveTo(0, 58);
    g.lineTo(256, 0);
    g.lineTo(256, 128);
    g.lineTo(0, 70);
    g.closePath();
    g.fill();
    g.globalCompositeOperation = 'destination-in';
    const side = g.createLinearGradient(0, 0, 0, 128);
    side.addColorStop(0, 'rgba(0,0,0,0)');
    side.addColorStop(0.3, 'rgba(0,0,0,1)');
    side.addColorStop(0.7, 'rgba(0,0,0,1)');
    side.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = side;
    g.fillRect(0, 0, 256, 128);
  });
}

/** Three puddle shapes side by side (blobs with soft edges), as the alpha of the puddles. */
function puddleTexture(): THREE.CanvasTexture {
  return canvasTexture(384, 128, (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, 384, 128);
    g.filter = 'blur(6px)';
    g.fillStyle = '#fff';
    let s = 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 3; k++) {
      const cx = 64 + k * 128;
      for (let i = 0; i < 6; i++) {
        g.beginPath();
        g.ellipse(cx + (rnd() - 0.5) * 50, 64 + (rnd() - 0.5) * 26, 16 + rnd() * 24, 10 + rnd() * 14, rnd() * 3, 0, Math.PI * 2);
        g.fill();
      }
    }
  });
}

/** A flat quad lying on the ground (x across, z along), centred, 1 m square; `uvx` slices the texture. */
function flatQuad(x0 = -0.5, x1 = 0.5): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1);
  g.rotateX(-Math.PI / 2);
  g.translate((x0 + x1) / 2, 0, 0);
  g.scale(x1 - x0, 1, 1);
  return g;
}

function additive(map: THREE.Texture): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
}

export class Sky3D {
  readonly group = new THREE.Group();
  readonly clock = new WeatherClock();
  /** 0 = day, 1 = full night. */
  night = 0;
  /** How bright the world is lit (1 by day, low at night), for unlit things like smoke. */
  bright = 1;
  /** How strongly the night lights show, 0..1. */
  lightK = 0;
  private grid = new Map<string, Light[]>();
  private puddleGrid = new Map<string, Puddle[]>();
  private pools: THREE.InstancedMesh;
  private beams: THREE.InstancedMesh;
  private puddles: THREE.InstancedMesh;
  private rain: THREE.LineSegments;
  private rainU = { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uSize: { value: new THREE.Vector3(120, 40, 120) }, uAlpha: { value: 0 } };
  private lamps: THREE.PointLight[] = [];
  private head: THREE.SpotLight;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();
  private up = new THREE.Vector3(0, 1, 0);
  private refreshT = 0;
  /** The interior you are in: its ceiling lights (map points) take the real lamps, at its floor height. */
  indoor: { lights: [number, number][]; y: number; color: number } | null = null;
  private wasIndoor = false;
  private lastKey = '';
  private sunDir = new THREE.Vector3();
  private moonDir = new THREE.Vector3(-0.38, 0.79, 0.48).normalize();
  /** Camera distance to the ground (for the haze). */
  dist = 100;

  constructor(
    private scene: THREE.Scene,
    private hemi: THREE.HemisphereLight,
    private sun: THREE.DirectionalLight,
    private wetMats: THREE.MeshStandardMaterial[],
  ) {
    this.scene.fog = new THREE.Fog(DAY_SKY.getHex(), 400, 1200);
    this.pools = new THREE.InstancedMesh(flatQuad(), additive(glowTexture()), POOLS);
    this.pools.count = 0;
    this.pools.frustumCulled = false;
    this.pools.position.y = 0.06;
    this.pools.renderOrder = -2;
    this.beams = new THREE.InstancedMesh(flatQuad(0, 1), additive(beamTexture()), BEAMS);
    this.beams.count = 0;
    this.beams.frustumCulled = false;
    this.beams.position.y = 0.07;
    this.beams.renderOrder = -2;
    // puddles: dark glossy patches, one of three shapes each (an instance attribute picks the slice)
    const pg = flatQuad();
    const shape = new THREE.InstancedBufferAttribute(new Float32Array(PUDDLES), 1);
    pg.setAttribute('shape', shape);
    const pm = new THREE.MeshStandardMaterial({ color: 0x3c4450, roughness: 0.1, metalness: 0.2, transparent: true, depthWrite: false, alphaMap: puddleTexture() });
    pm.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float shape;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvAlphaMapUv.x = (vAlphaMapUv.x + shape) / 3.0;');
    };
    this.puddles = new THREE.InstancedMesh(pg, pm, PUDDLES);
    this.puddles.count = 0;
    this.puddles.frustumCulled = false;
    this.puddles.position.y = 0.04;
    this.puddles.renderOrder = -3;
    this.rain = this.makeRain();
    for (let i = 0; i < LAMPS; i++) {
      const l = new THREE.PointLight(0xffb860, 0, 24, 1.3);
      l.layers.enable(1);
      this.lamps.push(l);
      this.group.add(l);
    }
    this.head = new THREE.SpotLight(0xfff4d8, 0, 40, 0.55, 0.6, 1);
    this.head.layers.enable(1);
    this.group.add(this.head, this.head.target, this.pools, this.beams, this.puddles, this.rain);
  }

  /** Streaks falling through a box around the view; the shader moves them (no work per frame here). */
  private makeRain(): THREE.LineSegments {
    const pos = new Float32Array(DROPS * 2 * 3);
    const seed = new Float32Array(DROPS * 2 * 4);
    for (let i = 0; i < DROPS; i++) {
      const sx = Math.random(), sy = Math.random(), sz = Math.random(), sp = 0.8 + Math.random() * 0.4;
      for (let e = 0; e < 2; e++) {
        seed.set([sx, sy, sz, sp], (i * 2 + e) * 4);
        pos[(i * 2 + e) * 3 + 1] = e; // 0 = bottom end, 1 = top end
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    const m = new THREE.ShaderMaterial({
      uniforms: this.rainU,
      transparent: true,
      depthWrite: false,
      vertexShader: `
attribute vec4 seed;
uniform float uTime;
uniform vec3 uCenter;
uniform vec3 uSize;
void main() {
  float fall = 26.0 * seed.w;
  float y = fract(seed.y - uTime * fall / uSize.y) * uSize.y;
  vec3 p = uCenter + vec3((fract(seed.x + uTime * 0.05) - 0.5) * uSize.x, y, (seed.z - 0.5) * uSize.z);
  p += position.y * vec3(-0.35, 1.4, 0.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: `
uniform float uAlpha;
void main() { gl_FragColor = vec4(0.78, 0.83, 0.9, uAlpha); }`,
    });
    const r = new THREE.LineSegments(g, m);
    r.frustumCulled = false;
    r.visible = false;
    return r;
  }

  attach(geo: MapGeometry): void {
    const { grid, puddles } = collectLights(geo);
    this.grid = grid;
    this.puddleGrid = puddles;
  }

  get weather(): Weather {
    return this.clock.weather;
  }
  setWeather(w: Weather): void {
    this.clock.set(w);
  }

  /** Once a frame: `view` is the ground rectangle in sight, (cx, cz) the point the camera looks at. */
  update(dt: number, hour: number, view: { x0: number; y0: number; x1: number; y1: number }, cx: number, cz: number, game?: Game): void {
    const w = this.clock;
    w.update(dt);
    const h = hour;
    const nightK = Math.max(smooth(18.6, 20.4, h), 1 - smooth(5, 6.8, h));
    const dusk = smooth(17.0, 18.6, h) * (1 - smooth(19.2, 20.4, h));
    const dawn = smooth(5, 6, h) * (1 - smooth(6.6, 7.8, h));
    const low = Math.max(dusk, dawn);
    this.night = nightK;
    const cloud = w.cloud, rain = w.rain;

    // the sun: up at 6:30 in the east, south at noon, down at 19:00 in the west
    const th = ((h - 6.5) / 12.5) * Math.PI;
    const elev = Math.sin(th);
    this.sunDir.set(Math.cos(th), Math.max(0.3, elev) * 1.1, 0.45).normalize();
    const sunK = smooth(-0.02, 0.22, elev) * (1 - nightK);
    const moonK = nightK * (1 - cloud * 0.6);
    const useSun = sunK >= moonK * 0.15;
    const dir = useSun ? this.sunDir : this.moonDir;
    this.sun.intensity = useSun ? 2.7 * sunK * (1 - low * 0.3) * (1 - cloud * 0.65) : 0.5 * moonK;
    this.sun.color.copy(useSun ? SUN_DAY : MOON);
    if (useSun) this.sun.color.lerp(SUN_LOW, low * 0.85);
    this.sun.position.set(cx + dir.x * 250, dir.y * 250, cz + dir.z * 250);
    this.sun.target.position.set(cx, 0, cz);

    // sky light and the sky
    this.hemi.color.copy(HEMI_DAY).lerp(HEMI_DUSK, low * 0.6).lerp(HEMI_NIGHT, nightK).lerp(HEMI_CLOUD, cloud * 0.6 * (1 - nightK * 0.7));
    this.hemi.intensity = 1.1 * (1 - nightK * 0.82) * (1 + cloud * 0.12 + low * 0.25) + w.flash * 2.2;
    const bg = this.scene.background as THREE.Color;
    bg.copy(DAY_SKY).lerp(DUSK_SKY, low * 0.7).lerp(NIGHT_SKY, nightK).lerp(CLOUD_SKY, Math.max(cloud * 0.5, rain * 0.6) * (1 - nightK * 0.6));
    if (w.flash > 0) bg.lerp(new THREE.Color(0xe8eeff), w.flash * 0.8);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(bg);
    fog.near = this.dist * (1.15 - rain * 0.25);
    fog.far = this.dist * (4.2 - rain * 2.1 - cloud * 0.4);
    this.bright = Math.max(0.22, 1 - nightK * 0.78) * (1 - cloud * 0.15) + w.flash;

    // wet ground: darker, glossy
    for (const m of this.wetMats) {
      m.roughness = 0.85 - w.wet * 0.55;
      m.metalness = w.wet * 0.12;
      m.color.setScalar(1 - w.wet * 0.28);
    }

    // rain around the view
    this.rain.visible = rain > 0.02;
    if (this.rain.visible) {
      const sx = view.x1 - view.x0 + 40, sz = view.y1 - view.y0 + 40;
      this.rainU.uCenter.value.set((view.x0 + view.x1) / 2, 0, (view.y0 + view.y1) / 2);
      this.rainU.uSize.value.set(sx, 40, sz);
      this.rainU.uTime.value += dt;
      this.rainU.uAlpha.value = 0.22 + rain * 0.25;
      // (as many streaks as the area wants, scaled by how hard it rains)
      this.rain.geometry.setDrawRange(0, Math.min(DROPS, Math.round(rain * DROPS * Math.min(1.6, (sx * sz) / 20000))) * 2);
    }

    // the night lights
    this.lightK = smooth(0.15, 0.7, nightK + rain * 0.25);
    (this.pools.material as THREE.MeshBasicMaterial).opacity = this.lightK;
    (this.beams.material as THREE.MeshBasicMaterial).opacity = 0.3 * this.lightK;
    const pm = this.puddles.material as THREE.MeshStandardMaterial;
    pm.opacity = Math.min(0.85, w.wet * 1.1);
    // (no reflections drawn: the puddles take the sky's colour, as a reflection would)
    pm.emissive.copy(bg).multiplyScalar(0.55);
    this.refreshT -= dt;
    const key = `${Math.floor(view.x0 / 20)},${Math.floor(view.y0 / 20)},${Math.floor(view.x1 / 20)},${Math.floor(view.y1 / 20)},${Math.floor(h * 4)},${this.lightK > 0.01},${w.wet > 0.02}`;
    if (key !== this.lastKey || this.refreshT <= 0 || (this.wasIndoor && !this.indoor)) {
      this.lastKey = key;
      this.refreshT = 1;
      this.fill(view, h, cx, cz);
    }
    this.cars(game, view);
    this.wasIndoor = !!this.indoor;
    if (this.indoor) this.ceiling(this.indoor, cx, cz, nightK);
  }

  /** Indoors the real lamps are the ceiling lights nearest the view: always on, brighter at night. */
  private ceiling(at: { lights: [number, number][]; y: number; color: number }, cx: number, cz: number, night: number): void {
    const near = at.lights.map((p) => ({ p, d: (p[0] - cx) ** 2 + (p[1] - cz) ** 2 })).sort((a, b) => a.d - b.d);
    for (let i = 0; i < LAMPS; i++) {
      const lamp = this.lamps[i], e = near[i];
      lamp.intensity = e ? 1.8 * (0.3 + 0.7 * night) : 0;
      if (!e) continue;
      // (just under the ceiling fans, so their blades are not lit from right beside them)
      lamp.position.set(e.p[0], at.y + 2.05, e.p[1]);
      lamp.color.setHex(at.color);
      lamp.distance = 8;
    }
  }

  /** Light pools, the real lamps nearest the view and the puddles, for what is in sight. */
  private fill(view: { x0: number; y0: number; x1: number; y1: number }, h: number, cx: number, cz: number): void {
    const M = 30;
    const x0 = Math.floor((view.x0 - M) / CELL), x1 = Math.floor((view.x1 + M) / CELL);
    const y0 = Math.floor((view.y0 - M) / CELL), y1 = Math.floor((view.y1 + M) / CELL);
    let n = 0;
    const near: { l: Light; d: number }[] = [];
    if (this.lightK > 0.01) {
      const cells = (x1 - x0 + 1) * (y1 - y0 + 1);
      const thin = cells > 220 ? Math.ceil(cells / 220) : 1;
      for (let gx = x0; gx <= x1; gx++)
        for (let gy = y0; gy <= y1; gy++) {
          const list = this.grid.get(`${gx},${gy}`);
          if (!list) continue;
          for (let i = 0; i < list.length && n < POOLS; i += thin) {
            const l = list[i];
            if (l.on !== undefined && !(h >= l.on || h < 6.5)) continue;
            if (l.x < view.x0 - M || l.x > view.x1 + M || l.y < view.y0 - M || l.y > view.y1 + M) continue;
            const r = l.r * 2 * (thin > 1 ? 1.4 : 1);
            this.m.compose(this.v.set(l.x, 0, l.y), this.q.identity(), this.s.set(r, 1, r));
            this.pools.setMatrixAt(n, this.m);
            this.pools.setColorAt(n, this.c.setHex(l.color).multiplyScalar(l.a * 0.24));
            n++;
            if (l.r >= 12) near.push({ l, d: (l.x - cx) ** 2 + (l.y - cz) ** 2 });
          }
        }
    }
    this.pools.count = n;
    this.pools.instanceMatrix.needsUpdate = true;
    if (this.pools.instanceColor) this.pools.instanceColor.needsUpdate = true;
    // the nearest lamps light walls and cars for real
    near.sort((a, b) => a.d - b.d);
    for (let i = 0; i < LAMPS; i++) {
      const lamp = this.lamps[i], e = near[i];
      lamp.intensity = e ? 6 * this.lightK * e.l.a : 0;
      if (e) {
        lamp.position.set(e.l.x, 6, e.l.y);
        lamp.color.setHex(e.l.color);
        lamp.distance = e.l.r * 1.6;
      }
    }
    // puddles
    let p = 0;
    if (this.clock.wet > 0.02) {
      const shape = this.puddles.geometry.getAttribute('shape') as THREE.InstancedBufferAttribute;
      const grow = 0.5 + 0.5 * this.clock.wet;
      for (let gx = x0; gx <= x1; gx++)
        for (let gy = y0; gy <= y1; gy++)
          for (const d of this.puddleGrid.get(`${gx},${gy}`) ?? []) {
            if (p >= PUDDLES) break;
            const s = d.w * 1.3 * grow;
            this.q.setFromAxisAngle(this.up, -d.rot);
            this.m.compose(this.v.set(d.x, 0, d.y), this.q, this.s.set(s, 1, s * 0.55));
            this.puddles.setMatrixAt(p, this.m);
            shape.setX(p, d.k);
            p++;
          }
      shape.needsUpdate = true;
    }
    this.puddles.count = p;
    this.puddles.instanceMatrix.needsUpdate = true;
  }

  /** Headlight beams of the cars in sight; the player's car gets a real headlight. */
  private cars(game: Game | undefined, view: { x0: number; y0: number; x1: number; y1: number }): void {
    let n = 0;
    let mine = false;
    if (game && this.lightK > 0.01) {
      const player = game.vehicles?.boarding.driving ? game.vehicles.boarding.vehicle : undefined;
      for (const e of game.ecs.query('vehicle', 'transform')) {
        const t = game.ecs.get(e, 'transform')!;
        if (t.x < view.x0 - 20 || t.x > view.x1 + 20 || t.y < view.y0 - 20 || t.y > view.y1 + 20) continue;
        const v = game.ecs.get(e, 'vehicle')!;
        if (v.burnt || !v.headlights || !v.sim.engineOn || n >= BEAMS) continue;
        const L = v.model.length / 2, ca = Math.cos(t.angle), sa = Math.sin(t.angle);
        const len = v.model.class === 'moto' || v.model.class === 'scooter' ? 11 : 16;
        this.q.setFromAxisAngle(this.up, -t.angle);
        this.m.compose(this.v.set(t.x + ca * L, 0, t.y + sa * L), this.q, this.s.set(len, 1, len * 0.42));
        this.beams.setMatrixAt(n++, this.m);
        if (e === player) {
          mine = true;
          this.head.position.set(t.x + ca * L, 0.9, t.y + sa * L);
          this.head.target.position.set(t.x + ca * (L + 14), 0, t.y + sa * (L + 14));
        }
      }
    }
    this.beams.count = n;
    this.beams.instanceMatrix.needsUpdate = true;
    this.head.intensity = mine ? 25 * this.lightK : 0;
  }
}
