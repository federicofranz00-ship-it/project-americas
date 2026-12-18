/**
 * People (the Blender kit, people.ts, phase 7), cars and the police helicopter for the 3D renderer. Vehicles are
 * the Blender kit (vehkit.ts, phase 6); until it has loaded, or if it can't, simple boxes stand in.
 */
import * as THREE from 'three';
import type { HeliView, VehicleView } from '../api';
import type { HoldStyle, Rig, RigInput } from '../character';
import type { VehicleModel } from '../../vehicles/model';
import type { RigState } from '../../vehicles/rigstate';
import type { Vec } from '../../map/types';
import { hashStr } from '../../map/geom';
import { palHex } from './palette';
import { TNode, TPen } from './scene';
import { BONES, FAL, FAR, HEAD as HEADB, LOOKS, SHL, SHR, SPINE, THL, THR, UAL, UAR, dress, loadPeopleKit, personDepthMaterial, personGeometry, personMaterial, personUniforms, poseBones, setSlots, traits, type Traits } from './people';
import { hasVehicle, loadVehicleKit, vehicleMaterial, vehicleShape, vehicleUniforms, type VehicleUniforms } from './vehkit';

const BOX = new THREE.BoxGeometry(1, 1, 1);
const mats = new Map<number, THREE.MeshStandardMaterial>();

/** A shared flat-shaded material per colour. */
export function solid(color: number | THREE.Color): THREE.MeshStandardMaterial {
  const hex = typeof color === 'number' ? color : color.getHex();
  let m = mats.get(hex);
  if (!m) mats.set(hex, (m = new THREE.MeshStandardMaterial({ color: hex, flatShading: true, roughness: 0.85, metalness: 0 })));
  return m;
}

function glow(color: number, on: boolean): THREE.MeshStandardMaterial {
  const k = (on ? 1 : 0) * 0x1000000 + color;
  let m = mats.get(-k);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: on ? color : new THREE.Color(color).multiplyScalar(0.45).getHex(), flatShading: true, roughness: 0.6 });
    if (on) m.emissive.set(color), (m.emissiveIntensity = 1.6);
    mats.set(-k, m);
  }
  return m;
}

/** A box mesh w (x, forward) × h (y, up) × d (z, across), its base at y0. */
function box(w: number, h: number, d: number, mat: THREE.Material, x = 0, y0 = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(BOX, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y0 + h / 2, z);
  m.userData.shared = true;
  return m;
}

/** Only the big parts cast shadows (each caster is another draw call in the shadow pass). */
function caster<T extends THREE.Object3D>(m: T): T {
  m.castShadow = true;
  return m;
}


// --- people ------------------------------------------------------------------------------------

let rigs = 0;
const HELD: Record<HoldStyle, string> = { pistol: 'w_pistol', long: 'w_long', knife: 'w_knife', bat: 'w_bat' };

/**
 * A person (phase 7): one mesh from the people kit (people.ts), dressed from the game's looks and
 * posed bone by bone from the movement the game feeds in. Until the kit has loaded, or if it can't,
 * a plain block stands in.
 */
export class Rig3D implements Rig {
  readonly root = new THREE.Group();
  private mesh?: THREE.Mesh;
  private stand?: THREE.Mesh;
  private u = personUniforms();
  private traits: Traits;
  private outfit: { top: string; head: string; feet: string; pants?: number };
  private shirt: number | null = null;
  private weapon: string | null = null;
  private ang = new Float32Array(BONES * 3);
  private goal = new Float32Array(BONES * 3);
  private place = new THREE.Matrix4();
  private t = Math.random() * 10;
  private phase = 0;
  private swingT = -1;
  private punchT = -1;
  private punchSide = 1;
  private fallGoal = 0;
  private fallTimer = 0;
  private fallK = 0;
  private lieDir = -1;
  private dead = false;
  private asleep = false;
  private flinchT = 0;
  private hold: HoldStyle | null = null;

  constructor(look = 'hero', pants?: number) {
    const l = LOOKS[look] ? look : 'hoodie';
    this.traits = traits(l, l === 'hero' ? 1 : ++rigs * 7919 + hashStr(l));
    // outfits that come with their own trousers (suits, uniforms) keep them
    this.outfit = { top: l, head: l, feet: l, pants: LOOKS[l].top.pants && l !== 'hero' ? undefined : pants };
    if (!this.build()) {
      this.stand = caster(box(0.3, 1.75, 0.45, solid(0x8a8f99), 0, 0));
      this.root.add(this.stand);
      void loadPeopleKit().then(() => this.build());
    }
  }

  /** (Re)makes the mesh for the current outfit and weapon; false until the kit is in. */
  private build(): boolean {
    const d = dress(this.traits, this.outfit.top, this.outfit.head, this.outfit.feet, this.outfit.pants);
    const geo = personGeometry(this.weapon ? [...d.pieces, this.weapon] : d.pieces);
    if (!geo) return false;
    if (this.shirt !== null) d.cols[2] = d.cols[3] = this.shirt;
    setSlots(this.u, d.cols);
    if (!this.mesh) {
      const mesh = new THREE.Mesh(geo, personMaterial(this.u));
      mesh.customDepthMaterial = personDepthMaterial(this.u);
      mesh.castShadow = true;
      mesh.userData.shared = true;
      mesh.layers.mask = this.root.layers.mask;
      this.root.add(mesh);
      this.mesh = mesh;
      this.stand?.removeFromParent();
      this.stand = undefined;
    } else this.mesh.geometry = geo;
    return true;
  }

  setOutfit(o: { top: string; head: string; feet: string; pants: number }): void {
    this.outfit = { ...o };
    this.shirt = null;
    this.build();
  }

  setShirt(tint: number): void {
    this.shirt = tint;
    this.build();
  }

  setWeapon(id: string | null, hold: HoldStyle | null): void {
    this.hold = id ? hold : null;
    const w = id && hold ? HELD[hold] : null;
    if (w === this.weapon) return;
    this.weapon = w;
    this.build();
  }

  swing(): boolean {
    if (this.swingT >= 0 || this.fallGoal || this.punchT >= 0) return false;
    this.swingT = 0;
    return true;
  }
  get swinging(): boolean {
    return this.swingT >= 0;
  }
  get swingTime(): number {
    return this.swingT;
  }
  punch(): boolean {
    if (this.punchT >= 0 || this.fallGoal) return false;
    this.punchT = 0;
    this.punchSide = -this.punchSide;
    return true;
  }
  get punching(): boolean {
    return this.punchT >= 0;
  }
  get punchTime(): number {
    return this.punchT;
  }
  flinch(): void {
    this.flinchT = 0.16;
  }
  fall(seconds = 1.6): void {
    this.fallGoal = 1;
    this.fallTimer = seconds;
  }
  get fallen(): boolean {
    return (this.fallK > 0.5 && !this.asleep) || this.fallGoal > 0;
  }
  die(): void {
    this.dead = true;
    this.fallGoal = 1;
    this.fallTimer = 1e9;
    this.swingT = this.punchT = -1;
  }
  get isDead(): boolean {
    return this.dead;
  }
  revive(): void {
    this.dead = false;
    this.fallGoal = this.fallTimer = this.fallK = 0;
  }

  update(dt: number, s: RigInput): void {
    this.t += dt;
    if (this.fallGoal) {
      this.fallTimer -= dt;
      if (this.fallTimer <= 0) this.fallGoal = 0;
    }
    this.asleep = s.pose === 'sleep';
    const lie = Math.max(this.fallGoal, this.asleep ? 1 : 0);
    if (lie && this.fallK < 0.05) this.lieDir = this.asleep ? 1 : -1;
    this.fallK += (lie - this.fallK) * (1 - Math.exp(-(lie ? 9 : 5) * dt));
    const f = this.fallK, up = 1 - f, t = this.t;

    const g = this.goal;
    g.fill(0);
    const set = (b: number, x: number, y: number, z: number) => {
      g[b * 3] = x;
      g[b * 3 + 1] = y;
      g[b * 3 + 2] = z;
    };
    const mix = (b: number, x: number, y: number, z: number, k: number) => {
      g[b * 3] += (x - g[b * 3]) * k;
      g[b * 3 + 1] += (y - g[b * 3 + 1]) * k;
      g[b * 3 + 2] += (z - g[b * 3 + 2]) * k;
    };
    const sit = s.pose === 'sit';
    let y = 0;

    // legs and the arm swing: walk, run, sprint, the turn-on-the-spot shuffle
    const moving = s.speed > 0.2 && !sit;
    const run = s.gait === 'run' ? 1 : 0, sprint = s.gait === 'sprint' ? 1 : 0;
    const shuffle = !moving && !sit && Math.abs(s.turnRate) > 0.6;
    this.phase += dt * (moving ? Math.min(13, 2.6 + s.speed * 2.2) : shuffle ? 7 : 0);
    const amp = (moving ? (sprint ? 0.95 : run ? 0.72 : 0.42 * Math.min(1, s.speed / 1.2 + 0.3)) : shuffle ? 0.16 : 0) * up;
    const sw = Math.sin(this.phase), cw = Math.cos(this.phase);
    const knee = (sprint ? 1.7 : run ? 1.3 : 0.6) * Math.min(1, amp / 0.4);
    set(THL, 0, 0, sw * amp);
    set(THR, 0, 0, -sw * amp);
    set(SHL, 0, 0, -0.06 - knee * Math.max(0, cw));
    set(SHR, 0, 0, -0.06 - knee * Math.max(0, -cw));
    const elbow = sprint ? 1.5 : run ? 1.25 : 0.18 + amp * 0.3;
    set(UAL, 0.07, 0, -sw * amp * 0.9);
    set(UAR, -0.07, 0, sw * amp * 0.9);
    set(FAL, 0, 0, elbow);
    set(FAR, 0, 0, elbow);
    const lean = -(0.1 * run + 0.28 * sprint) * up;
    set(SPINE, 0, sw * amp * 0.25, lean + Math.sin(t * 1.7) * 0.015);
    set(HEADB, 0, 0, -lean * 0.7);
    y -= Math.abs(sw) * 0.05 * amp;

    if (sit) {
      set(THL, 0, 0, 1.55);
      set(THR, 0, 0, 1.55);
      set(SHL, 0, 0, -1.55);
      set(SHR, 0, 0, -1.55);
      set(UAL, 0.05, 0, 0.35);
      set(UAR, -0.05, 0, 0.35);
      set(FAL, 0, 0, 0.9);
      set(FAR, 0, 0, 0.9);
      y = -0.42;
    } else if (s.crouch) {
      set(THL, 0, 0, 1.15 + sw * amp * 0.5);
      set(THR, 0, 0, 1.15 - sw * amp * 0.5);
      set(SHL, 0, 0, -1.9 - knee * 0.3 * Math.max(0, cw));
      set(SHR, 0, 0, -1.9 - knee * 0.3 * Math.max(0, -cw));
      set(SPINE, 0, sw * amp * 0.2, -0.4);
      set(HEADB, 0, 0, 0.35);
      set(UAL, 0.1, 0, 0.45 - sw * amp * 0.4);
      set(UAR, -0.1, 0, 0.45 + sw * amp * 0.4);
      y = -0.43;
    }

    // what the hands are doing
    if (s.handsUp) {
      set(UAL, 1.45, 0, 0.15);
      set(FAL, 1.5, 0, 0);
      set(UAR, -1.45, 0, 0.15);
      set(FAR, -1.5, 0, 0);
    } else if (s.pushing) {
      set(UAL, 0, 0, 1.45);
      set(UAR, 0, 0, 1.45);
      set(FAL, 0, 0, 0.2);
      set(FAR, 0, 0, 0.2);
      g[SPINE * 3 + 2] -= 0.15;
    } else if (s.pose === 'phone') {
      set(UAR, -0.3, 0, 0.3);
      set(FAR, 0, 0, 2.45);
      set(HEADB, -0.12, 0, 0);
    } else if (s.pose === 'film') {
      set(UAL, -0.3, 0, 1.15);
      set(UAR, 0.3, 0, 1.15);
      set(FAL, 0, 0, 0.9);
      set(FAR, 0, 0, 0.9);
    } else if (s.pose === 'carry') {
      set(UAL, -0.12, 0, 0.6);
      set(UAR, 0.12, 0, 0.6);
      set(FAL, 0, 0, 1.1);
      set(FAR, 0, 0, 1.1);
    } else if (s.pose === 'work') {
      set(UAL, -0.15, 0, 0.85 + 0.2 * Math.sin(t * 5));
      set(UAR, 0.15, 0, 0.85 + 0.2 * Math.sin(t * 5 + 1.5));
      set(FAL, 0, 0, 0.8);
      set(FAR, 0, 0, 0.8);
      g[SPINE * 3 + 2] -= 0.15;
    } else if (s.pose === 'dig') {
      set(UAL, -0.2, 0, 0.45);
      set(UAR, 0.2, 0, 0.45);
      set(FAL, 0, 0, 1.15);
      set(FAR, 0, 0, 1.15);
      g[SPINE * 3 + 2] -= 0.25;
      y += Math.sin(t * 45) * 0.008;
    } else if (s.pose === 'wave') {
      set(UAR, -2.5, 0, 0.2);
      set(FAR, -0.5 - 0.45 * Math.sin(t * 9), 0, 0);
    } else if (this.hold === 'long') {
      // rifle held low across the body, raised to the shoulder when aiming
      const a = Math.min(1, s.aim ?? 0);
      set(UAR, 0.1, 0, 0.4);
      set(FAR, 0, 0, 0.75);
      set(UAL, -0.35, 0, 0.5);
      set(FAL, 0, 0, 1.0);
      mix(UAR, 0.12, 0, 1.4, a);
      mix(FAR, 0, 0, 0.15, a);
      mix(UAL, -0.5, 0, 1.4, a);
      mix(FAL, 0, 0, 0.5, a);
    } else if (this.hold === 'pistol' && (s.aim ?? 0) > 0.02) {
      const a = Math.min(1, s.aim ?? 0);
      mix(UAR, 0.1, 0, 1.5, a);
      mix(FAR, 0, 0, 0.05, a);
      g[SPINE * 3 + 1] -= 0.15 * a;
    }

    if (this.punchT >= 0) {
      this.punchT += dt;
      const k = this.punchT < 0.08 ? this.punchT / 0.08 : this.punchT < 0.14 ? 1 : Math.max(0, 1 - (this.punchT - 0.14) / 0.16);
      const [hit, hitF, guard, guardF, side] = this.punchSide > 0 ? [UAR, FAR, UAL, FAL, 1] : [UAL, FAL, UAR, FAR, -1];
      set(hit, side * 0.1, 0, 1.55 * k + 0.5 * (1 - k));
      set(hitF, 0, 0, 1.7 * (1 - k));
      set(guard, -side * 0.1, 0, 0.5);
      set(guardF, 0, 0, 1.9);
      g[SPINE * 3 + 1] = 0.35 * k * side;
      if (this.punchT > 0.32) this.punchT = -1;
    }
    if (this.swingT >= 0) {
      this.swingT += dt;
      set(UAR, -0.4, 0, 1.5);
      set(FAR, 0, 0, 0.15);
      g[SPINE * 3 + 1] = Math.sin(Math.min(1, this.swingT / 0.36) * Math.PI) * 0.9 - 0.3;
      if (this.swingT > 0.4) this.swingT = -1;
    }
    this.flinchT = Math.max(0, this.flinchT - dt);
    g[SPINE * 3 + 2] += (this.flinchT / 0.16) * 0.3;

    // lying down (knocked over, dead, asleep): limbs fall loose
    if (f > 0.01) {
      const d = this.dead || this.lieDir < 0;
      mix(UAL, d ? 0.9 : 0.25, 0, d ? 0.3 : 0, f);
      mix(UAR, d ? -0.9 : -0.25, 0, d ? 0.3 : 0, f);
      mix(FAL, 0, 0, 0.3, f);
      mix(FAR, 0, 0, 0.3, f);
      mix(THL, 0.12, 0, 0, f);
      mix(THR, -0.12, 0, 0, f);
      mix(SHL, 0, 0, -0.1, f);
      mix(SHR, 0, 0, -0.1, f);
      mix(SPINE, 0, 0, 0, f);
      mix(HEADB, 0, d ? 0.5 : 0, 0, f);
    }

    const a = this.ang, k = 1 - Math.exp(-22 * dt);
    for (let i = 0; i < a.length; i++) a[i] += (g[i] - a[i]) * k;
    const lieA = this.lieDir * f * (Math.PI / 2);
    this.place.makeRotationZ(lieA).setPosition(this.lieDir * f * 0.85, y * up + f * 0.14, 0);
    if (this.mesh) poseBones(this.u, a, this.place);
    else if (this.stand) {
      this.stand.rotation.z = lieA;
      this.stand.position.set(this.lieDir * f * 0.85, 0.875 * up + 0.2 * f + y, 0);
    }
  }
}

// --- cars --------------------------------------------------------------------------------------

function carHeight(m: VehicleModel): number {
  switch (m.class) {
    case 'bus':
    case 'truck':
      return 3;
    case 'van':
      return 2.2;
    case 'suv':
    case 'pickup':
      return 1.75;
    case 'moto':
    case 'scooter':
      return 1.1;
    case 'boat':
      return 1;
    case 'sports':
    case 'super':
      return 1.15;
    default:
      return 1.45;
  }
}

export class Car3D implements VehicleView {
  readonly root = new THREE.Group();
  private tilt = new THREE.Group();
  private bodyMat?: THREE.MeshStandardMaterial;
  private heads: THREE.Mesh[] = [];
  private tails: THREE.Mesh[] = [];
  private bar: THREE.Mesh[] = [];
  private wheels: THREE.Group[] = [];
  private t = 0;
  private color = 0xffffff;
  /** The kit model (phase 6): one mesh, parts moved in its shader. */
  private kit?: { mesh: THREE.Mesh; u: VehicleUniforms; mat: THREE.MeshStandardMaterial; r: number };
  private spin = 0;
  private last?: { x: number; z: number };
  private phase = Math.random() * 10;
  private destroyed = false;

  constructor(
    private model: VehicleModel,
    color: number,
  ) {
    this.color = color;
    this.root.add(this.tilt);
    if (!this.build()) {
      this.standIn();
      void loadVehicleKit().then(() => {
        if (this.destroyed || !hasVehicle(this.model.id)) return;
        for (const c of [...this.tilt.children]) c.removeFromParent();
        this.heads.length = this.tails.length = this.bar.length = this.wheels.length = 0;
        this.bodyMat?.dispose();
        this.bodyMat = undefined;
        this.build();
      });
    }
  }

  /** The kit model, if the kit is in; false to draw the stand-in meanwhile. */
  private build(): boolean {
    const shape = vehicleShape(this.model.id);
    if (!shape) return false;
    const u = vehicleUniforms(shape, this.model.length / 2, this.model.width / 2, this.color);
    const mat = vehicleMaterial(u);
    const mesh = new THREE.Mesh(shape.geo, mat);
    mesh.castShadow = true;
    mesh.userData.shared = true;
    this.tilt.add(mesh);
    this.kit = { mesh, u, mat, r: shape.r };
    return true;
  }

  private standIn(): void {
    const model = this.model;
    const L = model.length, W = model.width, H = carHeight(model);
    this.bodyMat = new THREE.MeshStandardMaterial({ color: this.color, flatShading: true, roughness: 0.5, metalness: 0.1 });
    const two = model.class === 'moto' || model.class === 'scooter';
    const boat = model.class === 'boat';
    const lift = boat ? 0 : two ? 0.25 : 0.3;
    const big = H > 2;
    this.tilt.add(caster(box(L, big ? H - lift : (H - lift) * 0.55, W, this.bodyMat, 0, lift)));
    if (two || boat) return;
    const cabL = big ? L * 0.22 : L * 0.5;
    this.tilt.add(box(cabL, big ? 0.6 : (H - lift) * 0.45, W * 0.86, solid(palHex('car_glass')), big ? L * 0.36 : -L * 0.05, big ? H - 1.3 : lift + (H - lift) * 0.55));
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const wg = new THREE.Group();
        wg.position.set(sx * L * 0.33, 0.33, sz * (W / 2 - 0.12));
        wg.add(box(0.66, 0.66, 0.24, solid(palHex('tyre')), 0, -0.33));
        this.tilt.add(wg);
        if (sx > 0) this.wheels.push(wg);
      }
    for (const sz of [-1, 1]) {
      const h = box(0.06, 0.16, 0.34, glow(0xfff4d6, false), L / 2, lift + 0.25, sz * W * 0.32);
      const t = box(0.06, 0.16, 0.34, glow(0xd8262a, false), -L / 2, lift + 0.3, sz * W * 0.32);
      this.heads.push(h);
      this.tails.push(t);
      this.tilt.add(h, t);
    }
  }

  update(s: RigState, dt: number): void {
    this.t += dt;
    this.tilt.rotation.z = (s.pitch ?? 0) * 0.5;
    this.tilt.rotation.x = (s.roll ?? 0) * 0.5 + (s.lean ?? 0);
    const k = this.kit;
    if (!k) return this.updateStandIn(s);
    const u = k.u;
    const m = this.model;
    // wheels roll with the distance driven (from where the car's node moved)
    const node = this.root.parent;
    if (node) {
      const x = node.position.x, z = node.position.z;
      if (this.last) {
        const a = -node.rotation.y;
        const d = (x - this.last.x) * Math.cos(a) + (z - this.last.z) * Math.sin(a);
        if (Math.abs(d) < 5) this.spin -= d / Math.max(0.2, k.r);
      }
      this.last = { x, z };
    }
    const ang = u.uAng.value;
    for (let w = 1; w <= 4; w++) ang[w] = this.spin;
    u.uSteer.value = s.steer * 0.5;
    for (let i = 0; i < m.doors.length && i < 4; i++) ang[5 + i] = (s.doors[i] ?? 0) * m.doors[i].open;
    ang[9] = s.hood * 1.05;
    ang[10] = -s.trunk * 1.15;
    const tail = s.tailBroken ? 0 : s.brake ? 1 : s.headlights ? 0.45 : 0;
    u.uLa.value.set(s.headlights && !s.headBroken ? 1 : 0, tail, s.indL ? 1 : 0, s.indR ? 1 : 0);
    const ph = Math.floor(this.t * 6) % 2;
    u.uLb.value.set(s.lightbar > 0 && ph === 0 ? 1 : 0, s.lightbar > 0 && ph === 1 ? 1 : 0, s.reverse ? 1 : 0, Math.min(1, s.flash) * 0.6);
    const dn = s.dents;
    u.uDent.value.set(dn[0] ?? 0, dn[1] ?? 0, dn[2] ?? 0, dn[3] ?? 0);
    u.uPop.value.set(s.popped[0] ? 1 : 0, s.popped[1] ? 1 : 0, s.popped[2] ? 1 : 0, s.popped[3] ? 1 : 0);
    u.uBurnt.value = s.burnt ? 1 : 0;
    // boats ride the swell
    if (m.class === 'boat') {
      const big = m.length > 20 ? 0.25 : 1;
      this.tilt.position.y = Math.sin(this.t * 1.4 + this.phase) * 0.07 * big;
      this.tilt.rotation.x += Math.sin(this.t * 1.1 + this.phase * 2) * 0.035 * big;
      this.tilt.rotation.z += Math.sin(this.t * 0.9 + this.phase) * 0.02 * big;
    }
  }

  private updateStandIn(s: RigState): void {
    const lit = s.headlights && !s.headBroken;
    for (const h of this.heads) h.material = glow(0xfff4d6, lit);
    const tail = !s.tailBroken && (s.brake || s.headlights || s.reverse);
    for (const t of this.tails) t.material = glow(s.brake ? 0xff3030 : 0xd8262a, tail);
    for (const w of this.wheels) w.rotation.y = -s.steer * 0.5;
    this.bodyMat?.color.set(s.burnt ? 0x2a2624 : this.color);
  }

  setColor(c: number): void {
    this.color = c;
    this.bodyMat?.color.set(c);
    this.kit?.u.uPaint.value.set(c);
  }

  setOccupants(_list: { seat: Vec; hair: number; shirt: number }[]): void {}

  setRaised(_up: boolean): void {}

  destroy(): void {
    this.destroyed = true;
    this.bodyMat?.dispose();
    this.kit?.mat.dispose();
  }

  get length(): number {
    return this.model.length;
  }
}

// --- the police helicopter ---------------------------------------------------------------------

const HELI_H = 32;

export class Heli3D implements HeliView {
  private rotor = new THREE.Group();
  private kit?: VehicleUniforms;
  private kitMat?: THREE.MeshStandardMaterial;
  private body = new THREE.Group();
  private t = 0;
  constructor(
    private node: TNode,
    private spot: TPen,
  ) {
    node.obj.add(this.body);
    this.body.position.y = HELI_H;
    if (!this.build()) {
      this.standIn();
      void loadVehicleKit().then(() => {
        if (this.node.destroyed || !hasVehicle('heli')) return;
        for (const c of [...this.body.children]) c.removeFromParent();
        this.build();
      });
    }
  }

  private build(): boolean {
    const shape = vehicleShape('heli');
    if (!shape) return false;
    this.kit = vehicleUniforms(shape, 3, 1, 0xffffff);
    this.kitMat = vehicleMaterial(this.kit);
    const mesh = new THREE.Mesh(shape.geo, this.kitMat);
    mesh.castShadow = true;
    mesh.userData.shared = true;
    this.body.add(mesh);
    return true;
  }

  private standIn(): void {
    const navy = solid(palHex('police_blue'));
    this.body.add(caster(box(4.2, 1.8, 1.9, navy, 0.6, 0)), box(5, 0.5, 0.4, navy, -3.6, 0.9), box(1.2, 0.8, 1.7, solid(palHex('car_glass')), 2.4, 0.5));
    const black = solid(palHex('black'));
    this.rotor.position.set(0.6, 2.1, 0);
    this.rotor.add(box(11, 0.08, 0.35, black), box(0.35, 0.08, 11, black));
    this.body.add(this.rotor);
  }

  set(x: number, y: number, angle: number, rotor: number, light: readonly [number, number], lightAlpha: number): void {
    this.node.position.set(x, y);
    this.node.rotation = angle;
    this.rotor.rotation.y = rotor;
    if (this.kit) {
      const a = this.kit.uAng.value;
      a[11] = rotor;
      a[12] = rotor * 2.7;
      this.t += 1 / 60;
      this.kit.uLb.value.set(Math.floor(this.t * 1.5) % 2 ? 1 : 0, 0, 0, 0);
      this.kit.uLa.value.set(0, 1, 0, 0);
    }
    this.spot.clear().circle(light[0], light[1], 6).fill({ color: 0xfff2c0, alpha: 0.3 * lightAlpha });
  }

  destroy(): void {
    this.kitMat?.dispose();
    this.node.destroy({ children: true });
    this.spot.destroy();
  }
}
