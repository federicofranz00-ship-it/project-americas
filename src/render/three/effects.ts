/**
 * Particles and ground marks in 3D (phase 3 stand-ins): particles are small instanced boxes that
 * drift, rise or fall; skid marks and stains are see-through quads just above the ground.
 */
import * as THREE from 'three';
import type { Effects, ParticleKind } from '../api';

interface Kind {
  color: number;
  life: number;
  size: number;
  /** Size at the end of its life. */
  end: number;
  rise: number;
  gravity: boolean;
  spread: number;
}

const KINDS: Record<ParticleKind, Kind> = {
  smoke: { color: 0x9a9a9a, life: 1.6, size: 0.6, end: 1.8, rise: 0.8, gravity: false, spread: 0.6 },
  blacksmoke: { color: 0x2a2a2a, life: 2.2, size: 0.8, end: 2.4, rise: 1.4, gravity: false, spread: 0.6 },
  tiresmoke: { color: 0xd8d8d8, life: 1, size: 0.5, end: 1.5, rise: 0.3, gravity: false, spread: 0.5 },
  fire: { color: 0xff8a2a, life: 0.5, size: 0.6, end: 0.15, rise: 1.6, gravity: false, spread: 0.4 },
  spark: { color: 0xffd26a, life: 0.35, size: 0.08, end: 0.04, rise: 2, gravity: true, spread: 2 },
  glass: { color: 0xbfe6ff, life: 1.2, size: 0.09, end: 0.09, rise: 1.5, gravity: true, spread: 1.5 },
  dust: { color: 0xc8b48a, life: 1, size: 0.4, end: 1.1, rise: 0.3, gravity: false, spread: 0.6 },
  flash: { color: 0xfff0b0, life: 0.08, size: 1, end: 1.4, rise: 0, gravity: false, spread: 0 },
  debris: { color: 0x555555, life: 1.5, size: 0.16, end: 0.16, rise: 2.5, gravity: true, spread: 1.5 },
  streak: { color: 0xffe9a0, life: 0.06, size: 0.1, end: 0.1, rise: 0, gravity: false, spread: 0 },
  blood: { color: 0x8a1a1a, life: 0.6, size: 0.1, end: 0.06, rise: 1, gravity: true, spread: 1 },
  muzzle: { color: 0xffd27a, life: 0.05, size: 0.35, end: 0.2, rise: 0, gravity: false, spread: 0 },
  puff: { color: 0xdddddd, life: 0.5, size: 0.3, end: 0.8, rise: 0.4, gravity: false, spread: 0.4 },
  foam: { color: 0xf4fafa, life: 1.2, size: 0.3, end: 0.7, rise: 0.1, gravity: false, spread: 0.4 },
  spray: { color: 0xbfe6ff, life: 0.8, size: 0.15, end: 0.1, rise: 3, gravity: true, spread: 1 },
};

const MAX = 3000;
const MARKS = 2500;

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  t: number;
  k: Kind;
}

export class Effects3D implements Effects {
  readonly group = new THREE.Group();
  private parts: Particle[] = [];
  private mesh: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();
  private marks: THREE.Mesh;
  private mPos: Float32Array;
  private mCol: Float32Array;
  private next = 0;
  private dirty = false;

  constructor() {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), MAX);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.mesh);
    // ground marks: a ring of quads
    const g = new THREE.BufferGeometry();
    this.mPos = new Float32Array(MARKS * 6 * 3);
    this.mCol = new Float32Array(MARKS * 6 * 4);
    g.setAttribute('position', new THREE.BufferAttribute(this.mPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.mCol, 4).setUsage(THREE.DynamicDrawUsage));
    this.marks = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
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
    for (let i = 0; i < n && this.parts.length < MAX; i++) {
      const sp = k.spread;
      this.parts.push({
        x,
        y,
        z: 0.5 + Math.random() * 0.3,
        vx: vx + (Math.random() - 0.5) * sp * 2,
        vy: vy + (Math.random() - 0.5) * sp * 2,
        vz: k.rise * (0.5 + Math.random()),
        t: 0,
        k,
      });
    }
  }

  private quad(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, color: number, a: number): void {
    const i = this.next;
    this.next = (this.next + 1) % MARKS;
    const P = [x0, y0, x1, y1, x2, y2, x0, y0, x2, y2, x3, y3];
    this.c.set(color);
    for (let k = 0; k < 6; k++) {
      this.mPos.set([P[k * 2], 0, P[k * 2 + 1]], (i * 6 + k) * 3);
      this.mCol.set([this.c.r, this.c.g, this.c.b, a], (i * 6 + k) * 4);
    }
    this.dirty = true;
  }

  skidMark(x0: number, y0: number, x1: number, y1: number, w: number, alpha: number): void {
    const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy) || 1;
    const nx = (-dy / l) * (w / 2), ny = (dx / l) * (w / 2);
    this.quad(x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny, 0x141414, alpha * 0.7);
  }

  stain(x: number, y: number, r: number): void {
    const a = Math.random() * Math.PI;
    const c = Math.cos(a) * r, s = Math.sin(a) * r;
    this.quad(x - c, y - s, x - s, y + c, x + c, y + s, x + s, y - c, 0x3a0d0d, 0.75);
  }

  scuff(x: number, y: number): void {
    this.stain(x, y, 0.25);
  }

  update(dt: number): void {
    let n = 0;
    const live: Particle[] = [];
    for (const p of this.parts) {
      p.t += dt;
      if (p.t >= p.k.life) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.k.gravity) {
        p.vz -= 9.8 * dt;
        if (p.z < 0.05) (p.z = 0.05), (p.vz = 0), (p.vx *= 0.6), (p.vy *= 0.6);
      } else (p.vx *= 0.97), (p.vy *= 0.97);
      live.push(p);
      const f = p.t / p.k.life;
      const size = p.k.size + (p.k.end - p.k.size) * f;
      this.s.setScalar(size);
      this.v.set(p.x, p.z, p.y);
      this.m.compose(this.v, this.q, this.s);
      this.mesh.setMatrixAt(n, this.m);
      this.mesh.setColorAt(n, this.c.set(p.k.color));
      n++;
    }
    this.parts = live;
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    if (this.dirty) {
      this.dirty = false;
      this.marks.geometry.getAttribute('position').needsUpdate = true;
      this.marks.geometry.getAttribute('color').needsUpdate = true;
    }
  }
}
