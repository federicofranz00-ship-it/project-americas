/**
 * People (stand-ins until phase 7), cars and the police helicopter for the 3D renderer. Vehicles are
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
import { hasVehicle, loadVehicleKit, vehicleMaterial, vehicleShape, vehicleUniforms, type VehicleUniforms } from './vehkit';

const BOX = new THREE.BoxGeometry(1, 1, 1);
const HEAD = new THREE.IcosahedronGeometry(1, 0);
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

const SKINS = ['skin_1', 'skin_2', 'skin_3', 'skin_4', 'skin_5', 'skin_6'];
const HAIR = ['hair_black', 'hair_brown', 'hair_blonde', 'hair_grey', 'hair_red', 'hair_black', 'hair_brown'];
const CLOTH = ['cloth_white', 'cloth_black', 'cloth_grey', 'cloth_red', 'cloth_blue', 'cloth_yellow', 'cloth_green', 'cloth_pink', 'cloth_orange', 'cloth_teal', 'cloth_purple', 'cloth_khaki', 'cloth_denim'];
const pick = (list: string[], s: string) => palHex(list[hashStr(s) % list.length]);

// --- people ------------------------------------------------------------------------------------

export class Rig3D implements Rig {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private hipL = new THREE.Group();
  private hipR = new THREE.Group();
  private shL = new THREE.Group();
  private shR = new THREE.Group();
  private torso: THREE.Mesh;
  private legL: THREE.Mesh;
  private legR: THREE.Mesh;
  private head: THREE.Mesh;
  private hair: THREE.Mesh;
  private gun: THREE.Mesh;
  private phase = 0;
  private swingT = -1;
  private punchT = -1;
  private punchSide = 1;
  private fallGoal = 0;
  private fallTimer = 0;
  private fallK = 0;
  private dead = false;
  private asleep = false;
  private flinchT = 0;
  private hold: HoldStyle | null = null;

  constructor(look = 'hero', pants?: number) {
    const seed = look + ':' + (pants ?? 0);
    const skin = solid(pick(SKINS, seed + 's'));
    this.legL = box(0.17, 0.82, 0.17, solid(pants ?? palHex('cloth_denim')), 0, -0.82);
    this.legR = box(0.17, 0.82, 0.17, this.legL.material as THREE.Material, 0, -0.82);
    this.hipL.position.set(0, 0.86, -0.11);
    this.hipR.position.set(0, 0.86, 0.11);
    this.hipL.add(this.legL);
    this.hipR.add(this.legR);
    this.torso = caster(box(0.28, 0.6, 0.46, solid(pick(CLOTH, look)), 0, 0.84));
    const armMat = skin;
    this.shL.position.set(0, 1.4, -0.3);
    this.shR.position.set(0, 1.4, 0.3);
    this.shL.add(box(0.13, 0.62, 0.13, armMat, 0, -0.62));
    this.shR.add(box(0.13, 0.62, 0.13, armMat, 0, -0.62));
    this.gun = box(0.45, 0.1, 0.08, solid(palHex('black')), 0.18, -0.68);
    this.gun.visible = false;
    this.shR.add(this.gun);
    this.head = new THREE.Mesh(HEAD, skin);
    this.head.scale.set(0.14, 0.16, 0.14);
    this.head.position.set(0, 1.62, 0);
    this.head.userData.shared = true;
    this.hair = box(0.26, 0.08, 0.26, solid(pick(HAIR, seed)), -0.02, 1.71);
    this.body.add(this.hipL, this.hipR, this.torso, this.shL, this.shR, this.head, this.hair);
    this.root.add(this.body);
  }

  setOutfit(o: { top: string; head: string; feet: string; pants: number }): void {
    this.torso.material = solid(pick(CLOTH, o.top));
    this.legL.material = this.legR.material = solid(o.pants);
    this.hair.material = solid(pick(HAIR, o.head));
  }

  setShirt(tint: number): void {
    this.torso.material = solid(tint);
  }

  setWeapon(id: string | null, hold: HoldStyle | null): void {
    this.hold = id ? hold : null;
    this.gun.visible = !!id;
    this.gun.scale.x = hold === 'long' ? 0.9 : hold === 'bat' ? 0.9 : 0.4;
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
    if (this.fallGoal) {
      this.fallTimer -= dt;
      if (this.fallTimer <= 0) this.fallGoal = 0;
    }
    this.asleep = s.pose === 'sleep';
    const lie = Math.max(this.fallGoal, this.asleep ? 1 : 0);
    this.fallK += (lie - this.fallK) * (1 - Math.exp(-(lie ? 9 : 5) * dt));
    const sit = s.pose === 'sit';

    // walk cycle
    const stride = s.gait === 'sprint' ? 0.9 : s.gait === 'run' ? 0.75 : 0.5;
    this.phase += dt * Math.min(12, 2.2 + s.speed * 2.4);
    const amp = s.speed > 0.2 ? stride : Math.min(0.25, Math.abs(s.turnRate) * 0.1);
    const sw = Math.sin(this.phase) * amp;
    this.hipL.rotation.z = sit ? Math.PI / 2 : sw;
    this.hipR.rotation.z = sit ? Math.PI / 2 : -sw;
    let aL = -sw * 0.8, aR = sw * 0.8;
    if (s.handsUp) aL = aR = Math.PI;
    else if (s.pushing) aL = aR = Math.PI / 2;
    else if (s.pose === 'phone') aR = 2.6;
    else if (s.pose === 'carry' || s.pose === 'work' || s.pose === 'dig') aL = aR = 1.1;
    else if (s.pose === 'wave') aR = Math.PI * 0.9 + Math.sin(this.phase * 2) * 0.3;
    else if (this.hold && (s.aim ?? 0) > 0.25) {
      aR = (Math.PI / 2) * Math.min(1, s.aim ?? 0);
      if (this.hold === 'long') aL = aR * 0.9;
    }
    if (this.punchT >= 0) {
      this.punchT += dt;
      const k = this.punchT < 0.08 ? this.punchT / 0.08 : this.punchT < 0.14 ? 1 : Math.max(0, 1 - (this.punchT - 0.14) / 0.16);
      if (this.punchSide > 0) aR = (Math.PI / 2) * k;
      else aL = (Math.PI / 2) * k;
      if (this.punchT > 0.32) this.punchT = -1;
    }
    this.body.rotation.y = 0;
    if (this.swingT >= 0) {
      this.swingT += dt;
      aR = Math.PI / 2;
      this.body.rotation.y = Math.sin(Math.min(1, this.swingT / 0.36) * Math.PI) * 0.9 - 0.3;
      if (this.swingT > 0.4) this.swingT = -1;
    }
    this.shL.rotation.z = aL;
    this.shR.rotation.z = aR;

    // crouching, sitting, knocked down
    const crouch = s.crouch ? 0.72 : 1;
    this.body.scale.y = crouch;
    this.flinchT = Math.max(0, this.flinchT - dt);
    const f = this.fallK;
    this.body.rotation.z = -f * (Math.PI / 2) + (this.flinchT > 0 ? -0.15 : 0);
    this.body.position.y = sit ? -0.4 : f * 0.15;
    this.body.position.x = -f * 0.3;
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
