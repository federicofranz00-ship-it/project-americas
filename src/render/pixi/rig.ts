import { Container, Graphics, Sprite, type Texture } from 'pixi.js';
import type { MapArt } from './map/art';
import { HUMAN_SCALE } from '../../engine/units';
import type { HoldStyle, Pose, Rig, RigInput } from '../character';

/**
 * Layered character rig, animated procedurally. Parts are the `chr_<id>_parts__*` sprites
 * (stored at 128 px/m, facing +x; the character's left is -y). Everything here is in rig-local
 * meters; the owning view is rotated to the character's facing.
 */

const PPM = 128;
type PartName = 'torso' | 'head' | 'arm_l' | 'arm_r' | 'foot_l' | 'foot_r';
const PARTS: PartName[] = ['foot_l', 'foot_r', 'arm_l', 'arm_r', 'torso', 'head'];

/** Fallback sizes (px at 128 px/m) when a part sprite is missing. */
const FALLBACK: Record<PartName, [number, number, number]> = {
  torso: [45, 64, 0x8fd3f4],
  head: [33, 28, 0x3a2a20],
  arm_l: [58, 14, 0x8a5a3c],
  arm_r: [58, 14, 0x8a5a3c],
  foot_l: [31, 13, 0xf2f2f2],
  foot_r: [31, 13, 0xf2f2f2],
};

export type { Gait, Pose, RigInput, HoldStyle } from '../character';

/** Held-weapon length in rig meters (the rig is drawn at HUMAN_SCALE). */
const WEAPON_LEN: Record<string, number> = { pistol: 0.2, smg: 0.4, shotgun: 0.74, rifle: 0.78, knife: 0.2, bat: 0.78 };

/**
 * Where attachments sit on each gun, in metres from the hand (the gun points +x): the muzzle (a
 * suppressor screws on there) and the middle of the top rail (scope or red dot), plus the bore's
 * small sideways offset in the art. Seen from above only these two show; a magazine or a grip
 * hangs under the gun, out of sight.
 */
const MOUNT: Record<string, { muzzle: number; bore: number; rail: number; sup: number; optic: 'att_scope' | 'att_reddot' }> = {
  pistol: { muzzle: 0.14, bore: 0, rail: 0.0, sup: 0.13, optic: 'att_reddot' },
  smg: { muzzle: 0.28, bore: 0.001, rail: 0.05, sup: 0.16, optic: 'att_reddot' },
  rifle: { muzzle: 0.546, bore: -0.006, rail: 0.1, sup: 0.17, optic: 'att_scope' },
};
const OPTIC_LEN = { att_scope: 0.28, att_reddot: 0.07 };

interface Part {
  node: Container;
  w: number;
  h: number;
}

const smooth = (cur: number, goal: number, rate: number, dt: number) => cur + (goal - cur) * (1 - Math.exp(-rate * dt));

export class CharacterRig implements Rig {
  readonly view = new Container();
  private parts = {} as Record<PartName, Part>;
  private legs = new Graphics();
  private shadow = new Graphics();
  private body = new Container();
  private t = 0;
  private phase = 0;
  private amp = 0;
  private crouchK = 0;
  private handsK = 0;
  private pushK = 0;
  private shuffle = 0;
  private punchT = -1;
  private punchSide: 1 | -1 = 1;
  /** 0 = standing, 1 = lying on the ground. */
  private fallK = 0;
  private fallGoal = 0;
  private poseName: Pose | undefined;
  private poseK = 0;
  private prop = new Graphics();
  private propKey = '';
  private weaponNode: Container | null = null;
  private weaponId = '';
  private hold: HoldStyle | null = null;
  private aimK = 0;
  private swingT = -1;
  private flinchT = 0;
  private flinchX = 0;
  private flinchY = 0;
  private dead = false;
  private art?: MapArt;

  constructor(art: MapArt | undefined, id = 'hero', pantsColor = 0x3b4250) {
    // Drawn at 100x and scaled down: Pixi picks the segment count from the local radius.
    this.shadow.ellipse(6, 6, 30, 34).fill({ color: 0x000000, alpha: 0.25 });
    this.shadow.scale.set(0.01);
    this.view.addChild(this.shadow, this.body);
    this.view.scale.set(HUMAN_SCALE);
    this.body.addChild(this.legs);
    this.pants = pantsColor;
    for (const name of PARTS) {
      const tex: Texture | undefined = art?.sprite(`chr_${id}_parts__${name}`);
      let node: Container;
      let w: number, h: number;
      if (tex) {
        const s = new Sprite(tex);
        node = s;
        w = tex.width;
        h = tex.height;
        // Arms hinge at the shoulder (their inner end); everything else is centred.
        s.anchor.set(name.startsWith('arm') ? 0 : 0.5, 0.5);
      } else {
        const [fw, fh, col] = FALLBACK[name];
        w = fw;
        h = fh;
        const g = new Graphics();
        if (name.startsWith('arm')) g.roundRect(0, -fh / 2, fw, fh, fh / 2).fill(col);
        else g.ellipse(0, 0, fw / 2, fh / 2).fill(col);
        node = g;
      }
      node.scale.set(1 / PPM);
      this.body.addChild(node);
      this.parts[name] = { node, w: w / PPM, h: h / PPM };
    }
    this.prop.scale.set(0.01);
    this.body.addChild(this.prop);
    this.art = art;
  }

  /** Clothes: the torso and arms, head and feet from any look's part set, and the trouser colour. */
  setOutfit(o: { top: string; head: string; feet: string; pants: number }): void {
    const swap = (name: PartName, id: string) => {
      const tex = this.art?.sprite(`chr_${id}_parts__${name}`);
      const p = this.parts[name];
      if (!tex || !(p.node instanceof Sprite)) return;
      p.node.texture = tex;
      p.w = tex.width / PPM;
      p.h = tex.height / PPM;
    };
    swap('torso', o.top);
    swap('arm_l', o.top);
    swap('arm_r', o.top);
    swap('head', o.head);
    swap('foot_l', o.feet);
    swap('foot_r', o.feet);
    this.pants = o.pants;
  }

  /** The weapon in hand (null: empty-handed), with any attachments fitted to it. */
  setWeapon(id: string | null, hold: HoldStyle | null, mods: readonly string[] = []): void {
    const key = id ? `${id}|${[...mods].sort().join(',')}` : '';
    if (key === this.weaponId) return;
    this.weaponNode?.destroy({ children: true });
    this.weaponNode = null;
    this.weaponId = key;
    this.hold = id ? hold : null;
    if (!id) return;
    const len = WEAPON_LEN[id] ?? 0.3;
    const tex = this.art?.sprite(`wpn_${id}`);
    let node: Container;
    if (tex) {
      const sp = new Sprite(tex);
      sp.anchor.set(hold === 'bat' ? 0.12 : hold === 'knife' ? 0.25 : 0.3, 0.5);
      sp.scale.set(len / tex.width);
      node = sp;
    } else {
      // stand-in shapes until the sprite exists (drawn at 100x)
      const g = new Graphics();
      const L = len * 100;
      if (hold === 'bat') g.roundRect(-L * 0.12, -2.2, L, 4.4, 2.2).fill(0xb8bcc4);
      else if (hold === 'knife') g.rect(-2, -1.4, L * 0.35, 2.8).fill(0x2a2a2e).rect(L * 0.35 - 2, -1.1, L * 0.65, 2.2).fill(0xd0d4da);
      else g.roundRect(-L * 0.3, -2, L, 4, 1).fill(0x1c1d21).rect(-L * 0.12, 0, 3.5, 5).fill(0x1c1d21);
      g.scale.set(0.01);
      node = g;
    }
    const m = MOUNT[id];
    if (m && mods.length) {
      const box = new Container();
      box.addChild(node);
      if (mods.includes('scope')) box.addChild(this.attachment(m.optic, OPTIC_LEN[m.optic], m.rail, 0, 0.5));
      if (mods.includes('suppressor')) box.addChild(this.attachment('att_suppressor', m.sup, m.muzzle - 0.01, m.bore, 0));
      node = box;
    }
    this.weaponNode = node;
    this.body.addChild(node);
  }

  /** One attachment, `len` metres long along the gun, its anchor (0 back end, 0.5 middle) at (x, y). */
  private attachment(art: 'att_suppressor' | 'att_scope' | 'att_reddot', len: number, x: number, y: number, ax: number): Container {
    const tex = this.art?.sprite(art);
    if (tex) {
      const sp = new Sprite(tex);
      sp.anchor.set(ax, 0.5);
      sp.scale.set(len / tex.width);
      sp.position.set(x, y);
      return sp;
    }
    // drawn stand-ins (at 100x) until the art exists
    const g = new Graphics();
    const L = len * 100;
    const x0 = -ax * L;
    if (art === 'att_suppressor') g.roundRect(x0, -1.6, L, 3.2, 1.4).fill(0x26272b).rect(x0 + L * 0.15, -1.6, 0.5, 3.2).fill(0x3a3c42).rect(x0 + L * 0.55, -1.6, 0.5, 3.2).fill(0x3a3c42);
    else if (art === 'att_scope') g.roundRect(x0, -1.5, L, 3, 1.2).fill(0x1d1e22).roundRect(x0 + L * 0.78, -2, L * 0.22, 4, 1.4).fill(0x1d1e22).circle(x0 + L * 0.5, 0, 1.8).fill(0x2e3036).rect(x0 + L - 0.6, -1.4, 0.6, 2.8).fill(0x4f7fa8);
    else g.roundRect(x0, -1.7, L, 3.4, 0.8).fill(0x202125).rect(x0 + L * 0.6, -1.1, L * 0.3, 2.2).fill(0x6b3b3b);
    g.scale.set(0.01);
    g.position.set(x, y);
    return g;
  }

  /** Melee weapon swing (bat: wide arc; knife: quick stab). */
  swing(): boolean {
    if (this.swingT >= 0 || this.fallGoal || this.punchT >= 0) return false;
    this.swingT = 0;
    return true;
  }

  get swinging(): boolean {
    return this.swingT >= 0;
  }

  /** Seconds since the swing started, or -1. */
  get swingTime(): number {
    return this.swingT;
  }

  /** Hit: the body jolts away from (dx, dy) in rig-local axes. */
  flinch(dx: number, dy: number): void {
    const d = Math.hypot(dx, dy) || 1;
    this.flinchT = 0.16;
    this.flinchX = (dx / d) * 0.07;
    this.flinchY = (dy / d) * 0.07;
  }

  /** Dead: down for good (until `revive`). */
  die(): void {
    this.dead = true;
    this.fallGoal = 1;
    this.fallTimer = 1e9;
    this.swingT = -1;
    this.punchT = -1;
  }

  get isDead(): boolean {
    return this.dead;
  }

  revive(): void {
    this.dead = false;
    this.fallGoal = 0;
    this.fallTimer = 0;
    this.fallK = 0;
  }
  private pants: number;

  /** Shirt colour (multiplies the torso sprite). */
  setShirt(tint: number): void {
    (this.parts.torso.node as Container & { tint: number }).tint = tint;
  }

  /** Knocked down (or still getting up). Lying in bed does not count. */
  get fallen(): boolean {
    return (this.fallK > 0.5 && !this.asleep) || this.fallGoal > 0;
  }
  private asleep = false;
  get punching(): boolean {
    return this.punchT >= 0;
  }
  /** Seconds since the punch started (for hit timing), or -1. */
  get punchTime(): number {
    return this.punchT;
  }

  punch(): boolean {
    if (this.punchT >= 0 || this.fallGoal) return false;
    this.punchT = 0;
    this.punchSide = this.punchSide === 1 ? -1 : 1;
    return true;
  }

  /** Knocked down; gets back up after `seconds`. */
  fall(seconds = 1.6): void {
    this.fallGoal = 1;
    this.fallTimer = seconds;
  }
  private fallTimer = 0;

  update(dt: number, s: RigInput): void {
    this.t += dt;
    const P = this.parts;
    const T = P.torso;

    // --- state blending ------------------------------------------------------------------
    if (this.fallGoal) {
      this.fallTimer -= dt;
      if (this.fallTimer <= 0) this.fallGoal = 0;
    }
    if (s.pose) this.poseName = s.pose;
    this.asleep = s.pose === 'sleep';
    this.poseK = smooth(this.poseK, s.pose ? 1 : 0, 8, dt);
    const pose = this.poseK > 0.01 ? this.poseName : undefined;
    const pk = this.poseK;
    const lie = Math.max(this.fallGoal, s.pose === 'sleep' ? 1 : 0);
    this.fallK = smooth(this.fallK, lie, lie ? 9 : 5, dt);
    this.crouchK = smooth(this.crouchK, s.crouch || s.pose === 'sit' ? 1 : 0, 10, dt);
    this.handsK = smooth(this.handsK, s.handsUp ? 1 : 0, 9, dt);
    this.pushK = smooth(this.pushK, s.pushing ? 1 : 0, 8, dt);
    this.aimK = smooth(this.aimK, (s.aim ?? 0) > 0.5 && this.hold && this.hold !== 'bat' ? 1 : 0, 14, dt);

    // Stride: one full cycle per ~1.3 m walking, 1.9 m running.
    const stride = s.gait === 'sprint' ? 2.3 : s.gait === 'run' ? 1.9 : 1.3;
    this.phase += ((s.speed / stride) * Math.PI * 2 * dt) % (Math.PI * 2);
    const goalAmp = s.gait === 'idle' ? 0 : s.gait === 'walk' ? 0.055 : s.gait === 'run' ? 0.09 : 0.12;
    this.amp = smooth(this.amp, goalAmp * (1 - this.crouchK * 0.4), 8, dt);
    // Turning on the spot: short foot shuffle.
    if (s.gait === 'idle' && Math.abs(s.turnRate) > 2) this.shuffle = 0.3;
    this.shuffle = Math.max(0, this.shuffle - dt);
    const shuffleSwing = this.shuffle > 0 ? Math.sin(this.t * 22) * 0.03 : 0;
    const swing = Math.sin(this.phase) * this.amp + shuffleSwing;

    // --- standing pose -------------------------------------------------------------------
    const lean = s.gait === 'sprint' ? 0.05 : s.gait === 'run' ? 0.025 : 0;
    const breathe = s.gait === 'idle' ? Math.sin(this.t * 2.1) * 0.012 : 0;
    const bob = Math.abs(Math.cos(this.phase)) * this.amp * 0.25;
    const crouch = this.crouchK;

    const torso = T.node;
    torso.position.set(lean * 0.5 + crouch * 0.05, 0);
    torso.scale.set((1 + bob - crouch * 0.12) / PPM, (1 + breathe) / PPM);

    const head = P.head.node;
    head.position.set(T.w * 0.04 + lean + crouch * 0.12, 0);
    head.scale.set(1 / PPM);

    const footX = T.w * 0.3 - crouch * 0.04;
    const footY = T.h * (0.16 - crouch * 0.03);
    P.foot_l.node.position.set(footX + swing, -footY);
    P.foot_r.node.position.set(footX - swing, footY);

    // Arms: hang (foreshortened), swing opposite to the feet, pump when sprinting.
    const armPump = s.gait === 'sprint' ? 1.6 : 1;
    const shoulderX = -T.w * 0.1 + lean * 0.4 + crouch * 0.04;
    for (const side of [-1, 1] as const) {
      const arm = side === -1 ? P.arm_l : P.arm_r;
      const n = arm.node;
      const ph = (side === -1 ? -1 : 1) * Math.sin(this.phase) * (this.amp / 0.12);
      let reach = 0.5 + ph * 0.12 * armPump + crouch * 0.12; // fraction of full arm length
      let rot = side * 0.06;
      // push: both arms forward
      reach = reach + (0.95 - reach) * this.pushK;
      rot = rot * (1 - this.pushK);
      // hands up: arms raised beside the head, seen from above as short stubs angled outward
      reach = reach + (0.42 - reach) * this.handsK;
      rot = rot + (side * 1.25 - rot) * this.handsK;
      // punch
      if (this.punchT >= 0 && side === this.punchSide) {
        const k = this.punchT < 0.08 ? this.punchT / 0.08 : this.punchT < 0.14 ? 1 : Math.max(0, 1 - (this.punchT - 0.14) / 0.16);
        reach = reach + (1.15 - reach) * k;
        rot = rot * (1 - k) - side * 0.18 * k;
      }
      // weapon raised: arms forward onto the grip (one-handed: right arm out, left supports)
      if (this.aimK > 0.01 && this.hold) {
        const two = this.hold === 'long';
        const ar = side === 1 ? (two ? 0.92 : 1.02) : two ? 0.98 : 0.8;
        const at = side === 1 ? (two ? -0.16 : -0.24) : two ? 0.5 : 0.42;
        reach = reach + (ar - reach) * this.aimK;
        rot = rot + (at - rot) * this.aimK;
      } else if (this.hold === 'long' && side === 1) {
        // carried at the low ready
        reach = reach + (0.75 - reach) * 0.8;
        rot = rot * 0.2 - 0.25;
      } else if (this.hold === 'long' && side === -1) {
        reach = reach + (0.7 - reach) * 0.8;
        rot = rot * 0.2 + 0.45;
      }
      // melee swing: the right arm sweeps from out wide across the front
      if (this.swingT >= 0 && side === 1) {
        const k = Math.min(1, this.swingT / 0.32);
        if (this.hold === 'knife') {
          const st = k < 0.4 ? k / 0.4 : 1 - (k - 0.4) / 0.6;
          reach = reach + (1.2 - reach) * st;
          rot = rot * (1 - st) - 0.1 * st;
        } else {
          const a = 1.4 - k * 2.6;
          reach = 0.95;
          rot = a;
        }
      }
      // activity poses
      if (pose && pose !== 'sleep' && pose !== 'sit') {
        let pr = reach, pt = rot;
        if (pose === 'film') (pr = 0.85), (pt = -side * 0.35);
        else if (pose === 'carry') (pr = 0.62), (pt = -side * 0.28);
        else if (pose === 'work') (pr = 0.6 + Math.sin(this.t * 8 + side * 1.7) * 0.09), (pt = -side * 0.22);
        else if (pose === 'dig') (pr = 0.55), (pt = -side * 0.32);
        else if (pose === 'phone' && side === 1) (pr = 0.3), (pt = 0.95);
        else if (pose === 'wave' && side === 1) (pr = 0.45), (pt = 1.25 + Math.sin(this.t * 9) * 0.3);
        reach = reach + (pr - reach) * pk;
        rot = rot + (pt - rot) * pk;
      }
      n.position.set(shoulderX, side * (T.h / 2 - arm.h * 0.55));
      n.rotation = rot;
      n.scale.set(reach / PPM, 1 / PPM);
    }
    if (this.swingT >= 0) {
      this.swingT += dt;
      this.body.rotation = Math.sin(Math.min(1, this.swingT / 0.36) * Math.PI) * -0.22;
      if (this.swingT > 0.4) {
        this.swingT = -1;
        this.body.rotation = 0;
      }
    }
    if (this.punchT >= 0) {
      this.punchT += dt;
      this.body.rotation = Math.sin(Math.min(1, this.punchT / 0.3) * Math.PI) * 0.18 * this.punchSide;
      if (this.punchT > 0.32) {
        this.punchT = -1;
        this.body.rotation = 0;
      }
    }

    if (pose === 'dig') this.body.position.set((Math.random() - 0.5) * 0.012 * pk, (Math.random() - 0.5) * 0.012 * pk);
    else if (this.flinchT > 0) {
      this.flinchT -= dt;
      const k = Math.max(0, this.flinchT / 0.16);
      this.body.position.set(this.flinchX * k, this.flinchY * k);
    } else if (this.body.position.x !== 0 || this.body.position.y !== 0) this.body.position.set(0, 0);
    this.placeWeapon(P.arm_r);
    this.drawProp(pose, pk, head.x);

    // --- lying pose (ragdoll-lite) --------------------------------------------------------
    // Blends every part toward a body stretched out on its back, legs drawn as capsules.
    const f = this.fallK;
    this.legs.clear();
    if (f > 0.01) {
      const L = (a: number, b: number) => a + (b - a) * f;
      torso.position.set(L(torso.x, -0.15), 0);
      torso.scale.set(L(torso.scale.x * PPM, 1.55) / PPM, torso.scale.y);
      head.position.set(L(head.x, -0.58), 0);
      P.foot_l.node.position.set(L(P.foot_l.node.x, 0.78), L(P.foot_l.node.y, -0.14));
      P.foot_r.node.position.set(L(P.foot_r.node.x, 0.74), L(P.foot_r.node.y, 0.17));
      P.foot_l.node.rotation = f * 0.2;
      P.foot_r.node.rotation = -f * 0.3;
      P.arm_l.node.rotation = L(P.arm_l.node.rotation, -2.4);
      P.arm_r.node.rotation = L(P.arm_r.node.rotation, 2.2);
      P.arm_l.node.position.set(L(P.arm_l.node.x, -0.3), L(P.arm_l.node.y, -0.2));
      P.arm_r.node.position.set(L(P.arm_r.node.x, -0.3), L(P.arm_r.node.y, 0.2));
      P.arm_l.node.scale.set(L(P.arm_l.node.scale.x * PPM, 1) / PPM, 1 / PPM);
      P.arm_r.node.scale.set(L(P.arm_r.node.scale.x * PPM, 1) / PPM, 1 / PPM);
      this.legs.alpha = Math.min(1, f * 1.5);
      this.legs.scale.set(0.01);
      for (const y of [-8, 9]) this.legs.roundRect(8, y - 7.5, 64, 15, 7.5).fill(this.pants);
      this.shadow.scale.set((1 + f * 1.6) * 0.01, 0.01);
      this.shadow.x = f * 0.05;
    } else {
      P.foot_l.node.rotation = 0;
      P.foot_r.node.rotation = 0;
      this.shadow.scale.set(0.01);
      this.shadow.x = 0;
    }
  }

  /** The weapon sits in the right hand: raised it points straight ahead, lowered it hangs or is holstered. */
  private placeWeapon(arm: Part): void {
    const w = this.weaponNode;
    if (!w) return;
    const n = arm.node;
    const reach = n.scale.x * PPM;
    const hx = n.x + Math.cos(n.rotation) * arm.w * reach * 0.9;
    const hy = n.y + Math.sin(n.rotation) * arm.w * reach * 0.9;
    const lying = this.fallK > 0.3;
    const a = this.aimK;
    let vis = !lying;
    if (this.hold === 'pistol' || this.hold === 'knife') vis = vis && (a > 0.25 || this.swingT >= 0);
    w.visible = vis;
    if (!vis) return;
    if (this.swingT >= 0 && this.hold === 'bat') {
      w.position.set(hx, hy);
      w.rotation = n.rotation - 0.2;
      return;
    }
    if (this.hold === 'bat') {
      // resting on the shoulder, pointing back
      w.position.set(hx, hy);
      w.rotation = 2.5;
      return;
    }
    const restRot = this.hold === 'long' ? -0.75 : n.rotation;
    w.position.set(hx, hy * (1 - a * 0.75));
    w.rotation = restRot * (1 - a);
  }

  /** Hand-held props for the poses (phone, box, jackhammer), drawn at 100x like the legs. */
  private drawProp(pose: Pose | undefined, k: number, headX: number): void {
    const key = pose === 'film' || pose === 'carry' || pose === 'phone' || pose === 'dig' ? pose : '';
    if (key !== this.propKey) {
      this.propKey = key;
      const g = this.prop;
      g.clear();
      if (key === 'film') {
        g.roundRect(44, -8, 7, 16, 1.5).fill(0x15171c);
        g.rect(45.5, -6.5, 4, 13).fill(0x7fb8ff);
      } else if (key === 'phone') {
        g.roundRect(-4, 14, 13, 6, 1.5).fill(0x15171c);
      } else if (key === 'carry') {
        g.roundRect(26, -22, 40, 44, 2).fill(0xb08850).stroke({ color: 0x7a5a30, width: 1.5 });
        g.rect(44, -22, 4, 44).fill(0xd8c8a0);
      } else if (key === 'dig') {
        g.roundRect(30, -18, 8, 36, 3).fill(0x2a2a2e);
        g.roundRect(36, -6, 26, 12, 3).fill(0xd8a020);
        g.rect(60, -2, 14, 4).fill(0x9a9aa0);
      }
    }
    this.prop.alpha = key ? k : 0;
    if (key === 'phone') this.prop.x = headX;
    else this.prop.x = 0;
  }
}
