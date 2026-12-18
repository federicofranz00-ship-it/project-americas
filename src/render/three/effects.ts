/**
 * Particles and ground marks in 3D (phase 8 of docs/lowpoly-plan.md).
 *
 * Particles come in three sets, one instanced mesh each: soft round puffs facing the camera (smoke,
 * dust, foam, spray), glowing ones added on top (fire, sparks, muzzle flash, tracer streaks: they
 * bloom at night), and small tumbling bits (debris, glass, blood). Puffs and bits are tinted by how
 * bright the world is lit, so smoke is dark at night. Marks (skids, blood, bullet holes, scorch) are
 * see-through quads just above the ground, in a ring that reuses the oldest. Knocked-down fence
 * panels topple over before they lie flat.
 */
import * as THREE from 'three';
import type { Effects, ParticleKind } from '../api';
import { glowTexture, markTexture } from './sky';

type Set3 = 'soft' | 'glow' | 'bit';

interface Kind {
  color: number;
  life: number;
  size: number;
  /** Size at the end of its life. */
  end: number;
  rise: number;
  gravity: boolean;
  spread: number;
  set: Set3;
  /** Opacity at the start. */
  a: number;
  /** Gives its own light: not darkened at night. */
  self?: boolean;
}

const KINDS: Record<ParticleKind, Kind> = {
  smoke: { color: 0x9a9a9a, life: 1.8, size: 0.7, end: 2.2, rise: 0.8, gravity: false, spread: 0.6, set: 'soft', a: 0.55 },
  blacksmoke: { color: 0x262626, life: 3.2, size: 1.6, end: 5, rise: 1.6, gravity: false, spread: 0.6, set: 'soft', a: 0.7 },
  tiresmoke: { color: 0xe0e0e0, life: 1.2, size: 0.6, end: 2, rise: 0.3, gravity: false, spread: 0.5, set: 'soft', a: 0.45 },
  fire: { color: 0xffb048, life: 0.8, size: 1.9, end: 0.7, rise: 2.2, gravity: false, spread: 1.2, set: 'soft', a: 0.95, self: true },
  spark: { color: 0xffd26a, life: 0.35, size: 0.14, end: 0.06, rise: 2, gravity: true, spread: 2, set: 'glow', a: 1 },
  glass: { color: 0xbfe6ff, life: 1.4, size: 0.08, end: 0.08, rise: 1.5, gravity: true, spread: 1.5, set: 'bit', a: 1 },
  dust: { color: 0xc8b48a, life: 1.1, size: 0.5, end: 1.4, rise: 0.3, gravity: false, spread: 0.6, set: 'soft', a: 0.45 },
  flash: { color: 0xfff4c8, life: 0.2, size: 7, end: 12, rise: 0, gravity: false, spread: 0, set: 'soft', a: 1, self: true },
  debris: { color: 0x555555, life: 1.6, size: 0.16, end: 0.16, rise: 2.5, gravity: true, spread: 1.5, set: 'bit', a: 1 },
  streak: { color: 0xffe9a0, life: 0.06, size: 0.18, end: 0.18, rise: 0, gravity: false, spread: 0, set: 'glow', a: 1 },
  blood: { color: 0x8a1a1a, life: 0.6, size: 0.09, end: 0.06, rise: 1, gravity: true, spread: 1, set: 'bit', a: 1 },
  muzzle: { color: 0xffc860, life: 0.06, size: 0.7, end: 0.4, rise: 0, gravity: false, spread: 0, set: 'glow', a: 1 },
  puff: { color: 0xdddddd, life: 0.6, size: 0.3, end: 0.9, rise: 0.4, gravity: false, spread: 0.4, set: 'soft', a: 0.5 },
  foam: { color: 0xf4fafa, life: 1.3, size: 0.35, end: 0.8, rise: 0.1, gravity: false, spread: 0.4, set: 'soft', a: 0.7 },
  spray: { color: 0xd8eeff, life: 0.8, size: 0.2, end: 0.35, rise: 3, gravity: true, spread: 1, set: 'soft', a: 0.6 },
};

const MAX = 3000;
const MARKS = 2500;
/** Kinds that start above a car's roof, so the body doesn't hide them. */
const HIGH = new Set<ParticleKind>(['fire', 'blacksmoke', 'smoke', 'debris']);
/** How far apart (m) a burst of these starts, so a blast isn't one tight ball. */
const JITTER: Partial<Record<ParticleKind, number>> = { fire: 1.6, blacksmoke: 1.4, debris: 0.8, smoke: 0.3 };

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  t: number;
  spin: number;
  k: Kind;
}

/** An instanced set with a per-instance opacity. */
function particleMesh(geo: THREE.BufferGeometry, mat: THREE.MeshBasicMaterial): THREE.InstancedMesh {
  const alpha = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1);
  alpha.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('pa', alpha);
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float pa;\nvarying float vPa;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPa = pa;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vPa;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vPa;');
  };
  const m = new THREE.InstancedMesh(geo, mat, MAX);
  m.count = 0;
  m.frustumCulled = false;
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.setColorAt(0, new THREE.Color());
  return m;
}

interface Falling {
  mesh: THREE.Mesh;
  t: number;
  done: () => void;
}

export class Effects3D implements Effects {
  readonly group = new THREE.Group();
  /** How bright the world is lit (the sky sets it): unlit puffs and bits follow it. */
  bright = 1;
  private parts: Particle[] = [];
  private sets: Record<Set3, THREE.InstancedMesh>;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private spinQ = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();
  private axis = new THREE.Vector3(0.3, 1, 0.5).normalize();
  private ember = new THREE.Color(0xb02810);
  private marks: THREE.Mesh;
  private mPos: Float32Array;
  private mCol: Float32Array;
  private mUv: Float32Array;
  private next = 0;
  private dirty = false;
  private falling: Falling[] = [];
  /** The camera's turn, for puffs facing it. */
  camera?: THREE.Camera;

  constructor() {
    const tex = glowTexture();
    const quad = () => new THREE.PlaneGeometry(1, 1);
    this.sets = {
      soft: particleMesh(quad(), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })),
      glow: particleMesh(quad(), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })),
      bit: particleMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ transparent: true })),
    };
    this.sets.glow.renderOrder = 2;
    this.sets.soft.renderOrder = 1;
    this.group.add(this.sets.soft, this.sets.glow, this.sets.bit);
    // ground marks: a ring of quads
    const g = new THREE.BufferGeometry();
    this.mPos = new Float32Array(MARKS * 6 * 3);
    this.mCol = new Float32Array(MARKS * 6 * 4);
    this.mUv = new Float32Array(MARKS * 6 * 2);
    g.setAttribute('position', new THREE.BufferAttribute(this.mPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.mCol, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(this.mUv, 2).setUsage(THREE.DynamicDrawUsage));
    // (round marks use the whole soft glow as their shape; skid strips sample its solid middle)
    this.marks = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, alphaMap: markTexture() }));
    this.marks.frustumCulled = false;
    this.marks.position.y = 0.03;
    this.marks.renderOrder = -5;
    this.group.add(this.marks);
  }

  get count(): number {
    return this.parts.length;
  }

  emit(kind: ParticleKind, x: number, y: number, vx = 0, vy = 0, n = 1): void {
    const k = KINDS[kind];
    const j = n > 4 ? (JITTER[kind] ?? 0) : 0;
    for (let i = 0; i < n && this.parts.length < MAX; i++) {
      const sp = k.spread;
      this.parts.push({
        x: x + (Math.random() - 0.5) * j,
        y: y + (Math.random() - 0.5) * j,
        z: kind === 'flash' ? 2 : HIGH.has(kind) ? 1.3 + Math.random() * 0.5 : 0.5 + Math.random() * 0.3,
        vx: vx + (Math.random() - 0.5) * sp * 2,
        vy: vy + (Math.random() - 0.5) * sp * 2,
        vz: k.rise * (0.5 + Math.random()),
        t: 0,
        spin: (Math.random() - 0.5) * 14,
        k,
      });
    }
  }

  private quad(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, color: number, a: number, round = false): void {
    const i = this.next;
    this.next = (this.next + 1) % MARKS;
    const P = [x0, y0, x1, y1, x2, y2, x0, y0, x2, y2, x3, y3];
    const U = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1];
    this.c.set(color);
    for (let k = 0; k < 6; k++) {
      this.mPos.set([P[k * 2], 0, P[k * 2 + 1]], (i * 6 + k) * 3);
      this.mCol.set([this.c.r, this.c.g, this.c.b, a], (i * 6 + k) * 4);
      if (round) this.mUv.set([U[k * 2], U[k * 2 + 1]], (i * 6 + k) * 2);
      else this.mUv.set([0.5, 0.5], (i * 6 + k) * 2);
    }
    this.dirty = true;
  }

  /** A rough blob of a few turned quads. */
  private blob(x: number, y: number, r: number, color: number, a: number, n: number): void {
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI, d = Math.random() * r * 0.5, da = Math.random() * Math.PI * 2;
      const cx = x + Math.cos(da) * d, cy = y + Math.sin(da) * d, rr = r * (0.45 + Math.random() * 0.4);
      const c = Math.cos(ang) * rr, s = Math.sin(ang) * rr;
      this.quad(cx - c, cy - s, cx - s, cy + c, cx + c, cy + s, cx + s, cy - c, color, a, true);
    }
  }

  skidMark(x0: number, y0: number, x1: number, y1: number, w: number, alpha: number): void {
    const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy) || 1;
    const nx = (-dy / l) * (w / 2), ny = (dx / l) * (w / 2);
    this.quad(x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny, 0x141414, alpha * 0.7);
  }

  stain(x: number, y: number, r: number): void {
    this.blob(x, y, r * 1.2, 0x3a0d0d, 0.75, 3);
  }

  /** A bullet hole or scuff. */
  scuff(x: number, y: number): void {
    this.blob(x, y, 0.13, 0x1a1a1a, 0.9, 1);
  }

  scorch(x: number, y: number, r: number): void {
    this.blob(x, y, r * 0.8, 0x14110e, 0.6, 6);
  }

  /**
   * A fence panel knocked over: the stretch (x0, y0)-(x1, y1), `h` tall, topples toward `fall` and
   * lands flat; then `done` (the map draws the wreck lying there).
   */
  topple(x0: number, y0: number, x1: number, y1: number, h: number, color: number, fall: number, done: () => void): void {
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len < 0.1) return done();
    const g = new THREE.BoxGeometry(len, h, 0.08);
    g.translate(0, h / 2, 0);
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85 }));
    mesh.castShadow = true;
    mesh.position.set((x0 + x1) / 2, 0, (y0 + y1) / 2);
    const along = Math.atan2(y1 - y0, x1 - x0);
    // which side it falls to: the panel's normal nearest the push
    const side = Math.sin(fall - along) >= 0 ? 1 : -1;
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = -along;
    mesh.userData.side = side;
    this.group.add(mesh);
    this.falling.push({ mesh, t: 0, done });
  }

  update(dt: number): void {
    const cam = this.camera;
    const face = cam ? cam.quaternion : this.q.identity();
    const n: Record<Set3, number> = { soft: 0, glow: 0, bit: 0 };
    const live: Particle[] = [];
    const b = this.bright;
    for (const p of this.parts) {
      p.t += dt;
      if (p.t >= p.k.life) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.k.gravity) {
        p.vz -= 9.8 * dt;
        if (p.z < 0.05) (p.z = 0.05), (p.vz = 0), (p.vx *= 0.6), (p.vy *= 0.6), (p.spin *= 0.5);
      } else (p.vx *= 0.97), (p.vy *= 0.97), (p.vz *= 0.985);
      live.push(p);
      const f = p.t / p.k.life;
      const size = p.k.size + (p.k.end - p.k.size) * f;
      const set = p.k.set;
      const mesh = this.sets[set];
      const i = n[set]++;
      this.v.set(p.x, p.z, p.y);
      this.s.setScalar(size);
      if (set === 'bit') this.m.compose(this.v, this.spinQ.setFromAxisAngle(this.axis, p.t * p.spin), this.s);
      else this.m.compose(this.v, face, this.s);
      mesh.setMatrixAt(i, this.m);
      this.c.set(p.k.color);
      // (glows fade out; puffs thin out as they spread; puffs and bits are lit like the world)
      let a = p.k.a;
      if (set === 'glow') this.c.multiplyScalar(1 - f * f);
      else if (set === 'soft') (a *= (1 - f) * Math.min(1, p.t * 8)), p.k.self || this.c.multiplyScalar(b);
      else this.c.multiplyScalar(Math.min(1, b * 1.2));
      // (flames go from yellow to deep red as they rise)
      if (p.k === KINDS.fire) this.c.lerp(this.ember, f * 0.9), (a = p.k.a * (1 - f * f));
      if (p.k === KINDS.flash) a = 1 - f;
      mesh.setColorAt(i, this.c);
      (mesh.geometry.getAttribute('pa') as THREE.InstancedBufferAttribute).setX(i, a);
    }
    this.parts = live;
    for (const k of ['soft', 'glow', 'bit'] as Set3[]) {
      const mesh = this.sets[k];
      mesh.count = n[k];
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.geometry.getAttribute('pa').needsUpdate = true;
    }
    if (this.dirty) {
      this.dirty = false;
      this.marks.geometry.getAttribute('position').needsUpdate = true;
      this.marks.geometry.getAttribute('color').needsUpdate = true;
      this.marks.geometry.getAttribute('uv').needsUpdate = true;
    }
    // toppling panels: speeding up as they go over, a small bounce on landing
    for (let i = this.falling.length - 1; i >= 0; i--) {
      const f = this.falling[i];
      f.t += dt;
      const k = Math.min(1, f.t / 0.42);
      const land = k < 1 ? k * k : 1 - Math.sin(Math.min(1, (f.t - 0.42) / 0.18) * Math.PI) * 0.06;
      f.mesh.rotation.x = f.mesh.userData.side * land * (Math.PI / 2 - 0.04);
      if (f.t > 0.62) {
        f.mesh.removeFromParent();
        f.mesh.geometry.dispose();
        (f.mesh.material as THREE.Material).dispose();
        this.falling.splice(i, 1);
        f.done();
      }
    }
  }
}
