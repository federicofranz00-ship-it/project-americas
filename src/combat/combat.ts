import type { Pen } from '../render/api';
import type { Body } from 'planck';
import { modal } from '../crime/minigames';
import type { Game } from '../game/Game';
import type { Entity } from '../engine/ecs';
import type { Vec } from '../map/types';
import { inventory } from '../inventory/inventory';
import { item } from '../inventory/items';
import { uiStore } from '../ui/store';
import { toLocal } from '../vehicles/vehicle';
import { WEAPONS, WEAPON_ORDER, type WeaponDef, type WeaponId } from './weapons';
import { fitted, modIcon, withMods } from './mods';

/**
 * Health, armour and weapons for everyone (Step 9).
 *
 * Guns are hitscan: each pellet is a ray cast through the physics world that stops at the first
 * thing it meets (a wall, a car, a person). A crouching person with something solid right in
 * front of them toward the shooter is in cover: most rounds hit the cover instead. Every shot is
 * gunfire for the witness system (`peds.crime`), and the police listen to `onShot` / `onHurt`.
 *
 * The player aims with the right mouse button (or the left trigger), fires with the left
 * button, reloads with R, picks a weapon on the wheel (hold F) or with 1–7, and can shoot a
 * pistol or SMG out of the side windows while driving (not through the windscreen).
 */

export type HitKind = 'bullet' | 'melee' | 'blast' | 'punch' | 'car';

export interface HitInfo {
  from?: Entity;
  /** Direction the hit travelled. */
  dir: Vec;
  amount: number;
  kind: HitKind;
  weapon?: WeaponId;
  point: Vec;
}

interface Arms {
  weapon: WeaponId;
  /** Rounds in each weapon's magazine. */
  mag: Partial<Record<WeaponId, number>>;
  cool: number;
  reloadT: number;
  reloadTotal: number;
  bloom: number;
  /** NPCs never run out of spare ammo. */
  npc: boolean;
  /** Melee: when the swing connects. */
  swingAt: number;
  /** Seconds the gun stays raised after a shot. */
  raisedT: number;
}

interface Tracer {
  a: Vec;
  b: Vec;
  t: number;
  color: number;
}

const DRIVEBY_FRONT = 0.6; // no shooting through the windscreen: ±0.6 rad of the nose

export class Combat {
  /** Every bullet's path (from, where it stopped): store cameras listen. */
  readonly bullets: ((a: Vec, b: Vec) => void)[] = [];
  readonly arms = new Map<Entity, Arms>();
  /** Someone was hurt (after armour); `died` when it killed them. */
  readonly hurt: ((victim: Entity, info: HitInfo, died: boolean) => void)[] = [];
  /** A gun went off. */
  readonly shots: ((shooter: Entity, p: Vec, w: WeaponDef) => void)[] = [];
  /** Slow motion while the weapon wheel is open. */
  timeScale = 1;
  /** Called a few seconds after the player dies. */
  onPlayerDeath: (() => void) | null = null;
  private deadT = 0;
  private respawning = false;
  private tracers: Tracer[] = [];
  private tracerG: Pen;
  private aimG: Pen;
  private wheelOpen = false;
  private wheelSel = 0;
  private hudT = 0;
  private gunfireT = -9;
  private time = 0;

  constructor(private game: Game) {
    // above interiors (their floors and the dimmed city sit at 34-38)
    this.tracerG = game.gfx.pen('object');
    this.aimG = game.gfx.pen('object');
    this.tracerG.zIndex = 44;
    this.aimG.zIndex = 45;
    inventory.onUse = (id) => this.useItem(id);
  }

  // --- who holds what -------------------------------------------------------------------------------

  armsOf(e: Entity): Arms {
    let a = this.arms.get(e);
    if (!a) {
      a = { weapon: 'fists', mag: {}, cool: 0, reloadT: 0, reloadTotal: 1, bloom: 0, npc: !this.game.ecs.has(e, 'player'), swingAt: -1, raisedT: 0 };
      this.arms.set(e, a);
    }
    return a;
  }

  equip(e: Entity, id: WeaponId): void {
    const a = this.armsOf(e);
    if (a.weapon !== id) {
      a.weapon = id;
      a.reloadT = 0;
      a.bloom = WEAPONS[id].hipSpread;
      a.swingAt = -1;
    }
    if (a.npc && a.mag[id] === undefined) a.mag[id] = WEAPONS[id].mag;
    this.game.ecs.get(e, 'rig')?.setWeapon(id === 'fists' ? null : id, WEAPONS[id].hold, a.npc ? [] : (fitted[id] ?? []));
  }

  /** Give an NPC a weapon in hand (bottomless spare ammo). */
  arm(e: Entity, id: WeaponId): void {
    const a = this.armsOf(e);
    a.npc = true;
    a.mag[id] = WEAPONS[id].mag;
    this.equip(e, id);
  }

  weaponOf(e: Entity): WeaponDef {
    return this.defOf(e, this.arms.get(e)?.weapon ?? 'fists');
  }

  /** A gun's stats as this person carries it (the player's with their attachments). */
  defOf(e: Entity, id: WeaponId): WeaponDef {
    const a = this.arms.get(e);
    return a && !a.npc ? withMods(WEAPONS[id], fitted[id]) : WEAPONS[id];
  }

  /** The gun is up (aiming or just fired). */
  raised(e: Entity): boolean {
    const a = this.arms.get(e);
    return !!a && a.weapon !== 'fists' && (a.raisedT > 0 || (this.game.ecs.get(e, 'character')?.aim ?? false));
  }

  private player(): Entity | undefined {
    return this.game.ecs.query('player', 'transform')[0];
  }

  /** Weapons the player carries (fists always). */
  owned(): WeaponId[] {
    return WEAPON_ORDER.filter((id) => id === 'fists' || inventory.count(id) > 0);
  }

  /** The player is holding a gun or blade right now (people react to that). */
  playerArmed(): boolean {
    const p = this.player();
    return p !== undefined && this.armsOf(p).weapon !== 'fists';
  }

  // --- items ------------------------------------------------------------------------------------------

  /** Double-click in the inventory: eat, heal, put on armour, or take a weapon in hand. */
  useItem(id: string): void {
    const p = this.player();
    if (p === undefined) return;
    const h = this.game.ecs.get(p, 'health');
    if (!h || h.dead) return;
    const I = this.game.interactions;
    if (id in WEAPONS) {
      this.equip(p, id as WeaponId);
      I.toast(`${item(id).name} in hand`);
      return;
    }
    const heal = id === 'medkit' ? 50 : id === 'snack' ? 8 : id === 'soda' ? 4 : 0;
    if (heal) {
      if (h.hp >= h.max) return I.toast('Already at full health');
      inventory.use(id, 1);
      h.hp = Math.min(h.max, h.hp + heal);
      inventory.changed();
      I.toast(id === 'medkit' ? 'Patched up (+50)' : `+${heal} health`);
      return;
    }
    if (id === 'armor_vest') {
      if (h.armor >= 100) return I.toast('Already wearing full armour');
      inventory.use(id, 1);
      h.armor = 100;
      inventory.changed();
      I.toast('Put on body armour');
    }
  }

  // --- damage -----------------------------------------------------------------------------------------

  damage(victim: Entity, amount: number, info: HitInfo): void {
    const { ecs } = this.game;
    const h = ecs.get(victim, 'health');
    if (!h || h.dead) return;
    let dmg = amount;
    // NPC gunfire is gentler on the player than the player's is on them (about 7 pistol hits)
    if (ecs.has(victim, 'player') && info.from !== undefined && !ecs.has(info.from, 'player') && info.kind !== 'blast') dmg *= 0.6;
    if (h.armor > 0 && info.kind !== 'car') {
      const soak = Math.min(h.armor, dmg * 0.7);
      h.armor -= soak;
      dmg -= soak;
    }
    h.hp -= dmg;
    h.hitT = 0;
    h.by = info.from;
    const rig = ecs.get(victim, 'rig');
    const c = ecs.get(victim, 'character');
    if (rig && c && info.kind !== 'car') {
      const ca = Math.cos(-c.facing), sa = Math.sin(-c.facing);
      rig.flinch(info.dir[0] * ca - info.dir[1] * sa, info.dir[0] * sa + info.dir[1] * ca);
    }
    const b = ecs.get(victim, 'body');
    if (b?.isActive() && info.kind !== 'car') {
      const k = info.kind === 'melee' ? 90 : info.kind === 'blast' ? 0 : 25;
      b.applyLinearImpulse({ x: info.dir[0] * k, y: info.dir[1] * k }, b.getPosition(), true);
    }
    const died = h.hp <= 0;
    if (died) this.kill(victim);
    else if (info.kind === 'melee' && info.weapon === 'bat' && rig && Math.random() < 0.5) rig.fall(1.6);
    if (ecs.has(victim, 'player')) this.game.camera.shake(Math.min(0.35, 0.08 + dmg * 0.006));
    for (const f of this.hurt) f(victim, info, died);
  }

  private kill(e: Entity): void {
    const { ecs } = this.game;
    const h = ecs.req(e, 'health');
    h.hp = 0;
    h.dead = true;
    const rig = ecs.get(e, 'rig');
    const c = ecs.get(e, 'character');
    if (c) (c.aim = false), (c.handsUp = false), (c.crouch = false), (c.pose = undefined);
    if (ecs.has(e, 'player')) {
      const bd = this.game.vehicles?.boarding;
      if (bd?.busy) bd.eject(false);
      this.deadT = 0;
      this.respawning = false;
      uiStore.set({ banner: { title: 'Down', sub: 'Heading to the hospital…', tone: 'red' } });
    }
    rig?.die();
    rig?.setWeapon(null, null);
    const b = ecs.get(e, 'body');
    if (b) b.setLinearDamping(6);
    // a driver shot dead at the wheel: the car rolls on
    const npc = ecs.get(e, 'npc');
    if (npc?.mode === 'seated') {
      for (const ve of ecs.query('vehicle')) {
        const v = ecs.req(ve, 'vehicle');
        if (v.driver !== e) continue;
        this.game.traffic?.driverLost(ve);
        v.driver = null;
      }
    }
    if (e !== this.player()) this.arms.delete(e);
  }

  /** The player is back on their feet (hospital or arrest). */
  revivePlayer(): void {
    const p = this.player();
    if (p === undefined) return;
    const h = this.game.ecs.req(p, 'health');
    h.hp = h.max;
    h.dead = false;
    h.hitT = 99;
    const b = this.game.ecs.get(p, 'body');
    b?.setLinearDamping(0);
    this.game.ecs.get(p, 'rig')?.revive();
    const a = this.armsOf(p);
    if (a.weapon !== 'fists' && inventory.count(a.weapon) === 0) a.weapon = 'fists';
    this.equip(p, a.weapon);
    this.respawning = false;
  }

  // --- shooting ---------------------------------------------------------------------------------------

  /** First solid thing on the segment a→b (sensors, the shooter and inactive bodies skipped). */
  /**
   * First thing on the line a→b. Low furniture (desks, tables, counters) is passed over unless
   * `low` is set (cover for someone crouching right behind it).
   */
  ray(a: Vec, b: Vec, ignore: Set<Body>, low = false): { body: Body; point: Vec; normal: Vec } | null {
    let best: { body: Body; point: Vec; normal: Vec } | null = null;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-3) return null;
    this.game.physics.world.rayCast({ x: a[0], y: a[1] }, { x: b[0], y: b[1] }, (fix, p, n, frac) => {
      const body = fix.getBody();
      if (fix.isSensor() || ignore.has(body)) return -1;
      if (!low && (fix.getUserData() as { low?: boolean } | null)?.low) return -1;
      const ud = body.getUserData() as { kind?: string; entity?: Entity } | undefined;
      if (ud?.entity !== undefined && this.game.ecs.get(ud.entity, 'health')?.dead) return -1; // bodies on the ground
      best = { body, point: [p.x, p.y], normal: [n.x, n.y] };
      return frac;
    });
    return best;
  }

  /** Where shots come from: the person, or the car they sit in. */
  private shooterPos(e: Entity): { p: Vec; ignore: Set<Body> } {
    const { ecs } = this.game;
    const ignore = new Set<Body>();
    const b = ecs.get(e, 'body');
    if (b) ignore.add(b);
    const car = this.carOf(e);
    if (car !== undefined) {
      const cb = ecs.get(car, 'body');
      if (cb) ignore.add(cb);
      const t = ecs.req(car, 'transform');
      return { p: [t.x, t.y], ignore };
    }
    const t = ecs.req(e, 'transform');
    return { p: [t.x, t.y], ignore };
  }

  /** The car someone is sitting in. */
  carOf(e: Entity): Entity | undefined {
    const { ecs } = this.game;
    if (ecs.has(e, 'player')) {
      const bd = this.game.vehicles?.boarding;
      return bd?.driving && bd.vehicle !== null ? bd.vehicle : undefined;
    }
    if (ecs.get(e, 'npc')?.mode !== 'seated') return undefined;
    for (const ve of ecs.query('vehicle')) if (ecs.req(ve, 'vehicle').occupants.has(e)) return ve;
    return undefined;
  }

  /**
   * Pull the trigger (or swing). `angle` is where they aim; `spread` is the cone half-angle on top
   * of the weapon's bloom. Returns whether anything happened.
   */
  fire(e: Entity, angle: number, spread: number): boolean {
    const { ecs } = this.game;
    const a = this.armsOf(e);
    const def = this.defOf(e, a.weapon);
    if (a.cool > 0 || a.reloadT > 0) return false;
    const h = ecs.get(e, 'health');
    if (h?.dead) return false;
    if (def.melee) {
      if (def.id === 'fists') return false; // punches stay with the rig (systems.ts)
      const rig = ecs.get(e, 'rig');
      if (!rig?.swing()) return false;
      a.cool = 1 / def.rate;
      a.swingAt = 0.13;
      this.game.vehicles?.audio.tick('swish', ...this.shooterPos(e).p);
      return true;
    }
    const mag = a.mag[def.id] ?? 0;
    if (mag <= 0) {
      a.cool = 0.3;
      const pos = this.shooterPos(e).p;
      this.game.vehicles?.audio.tick('empty', pos[0], pos[1]);
      if (!this.reload(e)) return false;
      return false;
    }
    a.mag[def.id] = mag - 1;
    a.cool = 1 / def.rate;
    a.raisedT = 0.6;
    const { p: P, ignore } = this.shooterPos(e);
    const total = spread + a.bloom;
    a.bloom = Math.min(def.maxBloom, a.bloom + def.bloom);
    const fx = Math.cos(angle), fy = Math.sin(angle);
    const car = this.carOf(e);
    const reach = car !== undefined ? 0.2 : 0.55;
    const muzzle: Vec = [P[0] + fx * reach - fy * 0.1, P[1] + fy * reach + fx * 0.1];
    for (let i = 0; i < def.pellets; i++) {
      const ang = angle + (Math.random() + Math.random() - 1) * total;
      this.bullet(e, P, muzzle, ang, def, ignore);
    }
    const fxs = this.game.vehicles?.effects;
    if (!def.suppressed) fxs?.emit('muzzle', muzzle[0] + fx * 0.15, muzzle[1] + fy * 0.15);
    if (def.pellets > 1 || Math.random() < (def.suppressed ? 0.8 : 0.5)) fxs?.emit('puff', muzzle[0] + fx * 0.3, muzzle[1] + fy * 0.3, fx * 2, fy * 2);
    this.game.vehicles?.audio.gunshot(def.snd, P[0], P[1], (ecs.has(e, 'player') ? 1 : 0.85) * (def.suppressed ? 0.3 : 1));
    if (ecs.has(e, 'player')) {
      this.game.camera.shake(def.kick);
      if (this.time - this.gunfireT > 0.8) {
        this.gunfireT = this.time;
        // a suppressed shot is heard only by people close by
        this.game.peds?.crime('gunfire', P, def.suppressed ? 1 : 3);
      }
    }
    for (const f of this.shots) f(e, P, def);
    return true;
  }

  private bullet(shooter: Entity, from: Vec, muzzle: Vec, ang: number, def: WeaponDef, ignore: Set<Body>): void {
    const { ecs } = this.game;
    const dir: Vec = [Math.cos(ang), Math.sin(ang)];
    const end: Vec = [from[0] + dir[0] * def.range, from[1] + dir[1] * def.range];
    let hit = this.ray(from, end, ignore);
    const fxs = this.game.vehicles?.effects;
    const audio = this.game.vehicles?.audio;
    if (hit) {
      const ud = hit.body.getUserData() as { kind?: string; entity?: Entity } | undefined;
      const victim = ud?.entity;
      if ((ud?.kind === 'player' || ud?.kind === 'npc') && victim !== undefined) {
        // cover-lite: crouched with something solid just in front of them toward the shooter
        const vc = ecs.get(victim, 'character');
        const vt = ecs.get(victim, 'transform');
        if (vc?.crouch && vt && Math.random() < 0.78) {
          const back: Vec = [vt.x - dir[0] * 1.4, vt.y - dir[1] * 1.4];
          const cover = this.ray([vt.x, vt.y], back, new Set([hit.body]), true);
          if (cover && (cover.body.isStatic() || (cover.body.getUserData() as { kind?: string } | undefined)?.kind === 'vehicle')) hit = { ...cover, body: cover.body };
        }
      }
    }
    const to: Vec = hit ? hit.point : end;
    this.tracers.push({ a: muzzle, b: to, t: 0, color: def.tracer });
    for (const f of this.bullets) f(from, to);
    if (!hit) return;
    const ud = hit.body.getUserData() as { kind?: string; entity?: Entity } | undefined;
    const d = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const fall = d > def.range * 0.55 ? 1 - 0.5 * ((d - def.range * 0.55) / (def.range * 0.45)) : 1;
    if ((ud?.kind === 'player' || ud?.kind === 'npc') && ud.entity !== undefined) {
      this.damage(ud.entity, def.damage * fall, { from: shooter, dir, amount: def.damage, kind: 'bullet', weapon: def.id, point: to });
      fxs?.emit('blood', to[0], to[1], dir[0] * 3, dir[1] * 3, 5);
      if (Math.random() < 0.6) fxs?.stain(to[0] + dir[0] * 0.5, to[1] + dir[1] * 0.5, 0.18);
      audio?.tick('flesh', to[0], to[1]);
      return;
    }
    if (ud?.kind === 'vehicle' && ud.entity !== undefined) {
      this.hitVehicle(ud.entity, to, dir, def, shooter);
      return;
    }
    // walls, props, doors
    fxs?.emit('spark', to[0], to[1], hit.normal[0] * 3, hit.normal[1] * 3, 2);
    fxs?.emit('puff', to[0], to[1], hit.normal[0] * 1.5, hit.normal[1] * 1.5, 1);
    fxs?.scuff(to[0] - dir[0] * 0.02, to[1] - dir[1] * 0.02);
    audio?.tick(Math.random() < 0.25 ? 'ricochet' : 'impact', to[0], to[1]);
    if (hit.body.isDynamic()) hit.body.applyLinearImpulse({ x: dir[0] * 6, y: dir[1] * 6 }, { x: to[0], y: to[1] }, true);
  }

  private hitVehicle(e: Entity, p: Vec, dir: Vec, def: WeaponDef, shooter: Entity): void {
    const { ecs } = this.game;
    const v = ecs.get(e, 'vehicle');
    const body = ecs.get(e, 'body');
    if (!v || !body) return;
    const pos = body.getPosition();
    const local = toLocal(pos.x, pos.y, body.getAngle(), p);
    const hl = v.model.length / 2, hw = v.model.width / 2;
    const zone = Math.abs(local[0]) / hl > Math.abs(local[1]) / hw ? (local[0] > 0 ? 0 : 1) : local[1] < 0 ? 2 : 3;
    const dmg = (def.damage / 1000) * v.model.handling.fragility;
    if (!v.burnt) {
      v.zones[zone] = Math.max(0, v.zones[zone] - dmg * 0.7);
      v.engine -= dmg * (zone === 0 ? 0.9 : 0.2);
    }
    const fxs = this.game.vehicles?.effects;
    fxs?.emit('spark', p[0], p[1], -dir[0] * 2, -dir[1] * 2, 3);
    this.game.vehicles?.audio.tick('impact', p[0], p[1]);
    // tyres
    for (let i = 0; i < v.sim.wheels.length; i++) {
      const w = v.sim.wheels[i];
      if (Math.hypot(local[0] - w.pos[0], local[1] - w.pos[1]) < 0.45 && Math.random() < 0.55) {
        w.popped = true;
        v.rig.popped[i] = true;
      }
    }
    // through the side windows into the cabin
    const cabin = Math.abs(local[0]) < hl * 0.4 && zone >= 2;
    if (cabin) {
      if (!v.windowBroken && Math.random() < 0.5) {
        v.windowBroken = true;
        fxs?.emit('glass', p[0], p[1], dir[0] * 2, dir[1] * 2, 8);
        this.game.vehicles?.audio.hit('glass', 0.5, p[0], p[1]);
      }
      if (v.driver !== null && v.driver !== shooter && Math.random() < 0.35) {
        const bd = this.game.vehicles?.boarding;
        const target = bd?.vehicle === e && bd.driving ? this.player() : v.driver;
        if (target !== undefined) this.damage(target, def.damage * 0.8, { from: shooter, dir, amount: def.damage, kind: 'bullet', weapon: def.id, point: p });
      }
    }
    if (v.locked && v.driver === null && v.alarm <= 0 && Math.random() < 0.3) v.alarm = 10;
  }

  reload(e: Entity): boolean {
    const a = this.armsOf(e);
    const def = this.defOf(e, a.weapon);
    if (def.melee || a.reloadT > 0) return false;
    const have = a.mag[def.id] ?? 0;
    if (have >= def.mag) return false;
    if (!a.npc && def.ammo && inventory.count(def.ammo) <= 0) {
      if (this.game.ecs.has(e, 'player')) this.game.interactions.toast(`No ${item(def.ammo).name.toLowerCase()} left`);
      return false;
    }
    a.reloadT = a.reloadTotal = def.reload;
    const pos = this.shooterPos(e).p;
    this.game.vehicles?.audio.tick('reload', pos[0], pos[1]);
    return true;
  }

  private finishReload(e: Entity, a: Arms): void {
    const def = this.defOf(e, a.weapon);
    const have = a.mag[def.id] ?? 0;
    let add = def.mag - have;
    if (!a.npc && def.ammo) {
      add = Math.min(add, inventory.count(def.ammo));
      inventory.use(def.ammo, add);
      inventory.changed();
    }
    a.mag[def.id] = have + add;
    if (this.game.ecs.has(e, 'player')) {
      const pos = this.shooterPos(e).p;
      this.game.vehicles?.audio.tick('empty', pos[0], pos[1]);
    }
  }

  // --- melee ------------------------------------------------------------------------------------------

  private swingHit(e: Entity, def: WeaponDef): void {
    const { ecs } = this.game;
    const t = ecs.req(e, 'transform');
    const c = ecs.req(e, 'character');
    const fx = Math.cos(c.facing), fy = Math.sin(c.facing);
    const R = def.range + 0.4;
    let hitAny = false;
    for (const o of ecs.query('health', 'transform')) {
      if (o === e || ecs.req(o, 'health').dead) continue;
      const ot = ecs.req(o, 'transform');
      const dx = ot.x - t.x, dy = ot.y - t.y;
      const d = Math.hypot(dx, dy);
      if (d > R || d < 1e-3) continue;
      if ((dx * fx + dy * fy) / d < 0.35) continue;
      const ob = ecs.get(o, 'body');
      if (ob && !ob.isActive()) continue;
      hitAny = true;
      const dir: Vec = [dx / d, dy / d];
      this.damage(o, def.damage, { from: e, dir, amount: def.damage, kind: 'melee', weapon: def.id, point: [ot.x, ot.y] });
      if (def.id === 'knife') this.game.vehicles?.effects.emit('blood', ot.x, ot.y, dir[0] * 2, dir[1] * 2, 4);
      this.game.vehicles?.audio.tick('flesh', ot.x, ot.y);
    }
    if (def.id === 'bat') {
      // cars take a dent and lose glass
      const hx = t.x + fx * 1.1, hy = t.y + fy * 1.1;
      for (const ve of this.game.vehicles?.vehicleNear(hx, hy, 3) ?? []) {
        const vb = ecs.req(ve, 'body');
        let inside = false;
        for (let f = vb.getFixtureList(); f; f = f.getNext()) if (f.testPoint({ x: hx, y: hy })) inside = true;
        if (!inside) continue;
        hitAny = true;
        this.hitVehicle(ve, [hx, hy], [fx, fy], { ...def, damage: 60 }, e);
        this.game.vehicles?.audio.hit('thud', 0.6, hx, hy);
      }
    }
    if (hitAny && ecs.has(e, 'player')) {
      this.game.camera.shake(0.08);
      this.game.peds?.crime('assault', [t.x, t.y], 1);
    }
  }

  /** A fist landed (systems.ts): a little damage on top of the knock-about. */
  punchHit(attacker: Entity, victim: Entity): void {
    const { ecs } = this.game;
    const at = ecs.get(attacker, 'transform'), vt = ecs.get(victim, 'transform');
    if (!at || !vt) return;
    const d = Math.hypot(vt.x - at.x, vt.y - at.y) || 1;
    this.damage(victim, WEAPONS.fists.damage, { from: attacker, dir: [(vt.x - at.x) / d, (vt.y - at.y) / d], amount: WEAPONS.fists.damage, kind: 'punch', point: [vt.x, vt.y] });
  }

  // --- per frame --------------------------------------------------------------------------------------

  update(dt: number): void {
    const { ecs } = this.game;
    this.time += dt;
    for (const e of ecs.query('health')) {
      const h = ecs.req(e, 'health');
      h.hitT += dt;
    }
    for (const [e, a] of this.arms) {
      if (!ecs.alive.has(e)) {
        this.arms.delete(e);
        continue;
      }
      const def = this.defOf(e, a.weapon);
      a.cool = Math.max(0, a.cool - dt);
      a.raisedT = Math.max(0, a.raisedT - dt);
      a.bloom = Math.max(0, a.bloom - def.recover * dt);
      if (a.reloadT > 0) {
        a.reloadT -= dt;
        if (a.reloadT <= 0) (a.reloadT = 0), this.finishReload(e, a);
      }
      if (a.swingAt >= 0) {
        const rig = ecs.get(e, 'rig');
        if (rig && rig.swingTime >= a.swingAt) {
          a.swingAt = -1;
          this.swingHit(e, def);
        } else if (!rig?.swinging) a.swingAt = -1;
      }
    }
    this.playerControls(dt);
    this.drawTracers(dt);
    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.08;
      this.publish();
    }
  }

  private playerControls(dt: number): void {
    const { ecs, input, camera } = this.game;
    const p = this.player();
    this.aimG.clear();
    if (p === undefined) return;
    const h = ecs.req(p, 'health');
    const c = ecs.req(p, 'character');
    if (h.dead) {
      this.wheelOpen = false;
      this.timeScale = 1;
      this.deadT += dt;
      if (this.deadT > 3.2 && !this.respawning) {
        this.respawning = true;
        this.onPlayerDeath?.();
      }
      return;
    }
    const a = this.armsOf(p);
    if (a.weapon !== 'fists' && inventory.count(a.weapon) === 0) this.equip(p, 'fists');
    const bd = this.game.vehicles!.boarding;
    const driving = bd.driving && bd.phase === 'driving';
    const rig = ecs.req(p, 'rig');
    const blocked = this.game.paused || inventory.visible || modal.open || (bd.busy && !driving) || rig.fallen;

    // weapon wheel (hold F / LB): the game slows right down while it is open
    const owned = this.owned();
    if (input.held('wheel') && !blocked) {
      const was = this.wheelOpen ? this.wheelSel : -1;
      if (!this.wheelOpen) {
        this.wheelOpen = true;
        this.wheelSel = Math.max(0, owned.indexOf(a.weapon));
      }
      // the stick only when it is really pushed (a resting stick drifts and would steal the mouse);
      // the mouse measured from the middle of the window, where the wheel is drawn
      let { x: vx, y: vy } = input.stick();
      if (Math.hypot(vx, vy) < 0.6) (vx = (input.clientX - window.innerWidth / 2) / 60), (vy = (input.clientY - window.innerHeight / 2) / 60);
      if (Math.hypot(vx, vy) > 0.6) {
        const ang = (Math.atan2(vy, vx) + Math.PI * 2.5) % (Math.PI * 2); // 0 at the top, clockwise
        this.wheelSel = Math.floor((ang / (Math.PI * 2)) * owned.length + 0.5) % owned.length;
      }
      // show the slot under the pointer straight away (the HUD otherwise refreshes on a timer
      // that runs at quarter speed while the wheel slows the game down)
      if (this.wheelSel !== was) this.publish();
    } else if (this.wheelOpen) {
      this.wheelOpen = false;
      const pick = owned[this.wheelSel];
      if (pick) this.equip(p, pick);
      this.publish();
    }
    this.timeScale = this.wheelOpen ? 0.25 : 1;
    if (blocked) {
      c.aim = false;
      return;
    }
    for (let i = 0; i < WEAPON_ORDER.length; i++)
      if (input.keyPressed(`Digit${i + 1}`)) {
        const id = WEAPON_ORDER[i];
        if (owned.includes(id)) this.equip(p, id);
        else this.game.interactions.toast(`No ${WEAPONS[id].name.toLowerCase()}`);
      }
    const aimHeld = input.held('aim');
    if (aimHeld && input.wheelDelta() !== 0 && owned.length > 1) {
      const k = owned.indexOf(a.weapon);
      this.equip(p, owned[(k + Math.sign(input.wheelDelta()) + owned.length) % owned.length]);
    }
    if (input.pressed('reload')) this.reload(p);

    // attachments bought or loaded since the gun was drawn (no-op when nothing changed)
    if (a.weapon !== 'fists') this.game.ecs.get(p, 'rig')?.setWeapon(a.weapon, WEAPONS[a.weapon].hold, fitted[a.weapon] ?? []);
    let def = this.defOf(p, a.weapon);
    // where the player (or their car) is, and where they aim
    const { p: P } = this.shooterPos(p);
    let angle = c.facing;
    const pad = input.padAim();
    if (pad) angle = Math.atan2(pad.y, pad.x);
    else if (input.lastDevice === 'kbm' && (aimHeld || driving)) {
      const m = camera.screenToWorld(input.mouseX, input.mouseY);
      angle = Math.atan2(m.y - P[1], m.x - P[0]);
    }
    if (driving) {
      // drive-by: pistol or SMG out of a side window
      if (!aimHeld) {
        c.aim = false;
        return;
      }
      if (!def.driveBy) {
        const best = (['smg', 'pistol'] as WeaponId[]).find((id) => owned.includes(id));
        if (!best) {
          if (input.pressed('attack')) this.game.interactions.toast('Need a pistol or SMG to shoot from a car');
          return;
        }
        this.equip(p, best);
        def = this.defOf(p, best);
      }
      const car = ecs.req(bd.vehicle!, 'transform');
      const rel = Math.atan2(Math.sin(angle - car.angle), Math.cos(angle - car.angle));
      const front = Math.abs(rel) < DRIVEBY_FRONT;
      this.drawCone(P, angle, def.hipSpread + a.bloom, Math.min(def.range, 22), front);
      const trigger = def.auto ? input.held('attack') : input.pressed('attack');
      if (trigger && !front) this.fire(p, angle, def.hipSpread);
      return;
    }
    // on foot
    c.aim = aimHeld && !def.melee;
    if (aimHeld && !def.melee) {
      const t = ecs.req(p, 'transform');
      const moving = Math.hypot(ecs.req(p, 'body').getLinearVelocity().x, ecs.req(p, 'body').getLinearVelocity().y) > 1.8;
      const spread = def.spread * (c.crouch ? 0.6 : 1) + (moving ? def.spread * 1.5 : 0);
      this.drawCone([t.x, t.y], angle, spread + a.bloom, Math.min(def.range, 24), false);
      const trigger = def.auto ? input.held('attack') : input.pressed('attack');
      if (trigger) this.fire(p, angle, spread);
      return;
    }
    if (def.melee) {
      if (def.id !== 'fists' && input.pressed('attack') && !c.handsUp) this.fire(p, c.facing, 0);
      return;
    }
    // hip fire: in the direction you face
    const trigger = def.auto ? input.held('attack') : input.pressed('attack');
    if (trigger && !c.handsUp) this.fire(p, c.facing, def.hipSpread);
  }

  private drawCone(o: Vec, angle: number, spread: number, len: number, blocked: boolean): void {
    const g = this.aimG;
    const col = blocked ? 0xff5a4a : 0xffffff;
    for (const s of [-1, 1]) {
      const a = angle + s * spread;
      g.moveTo(o[0] + Math.cos(a) * 0.7, o[1] + Math.sin(a) * 0.7)
        .lineTo(o[0] + Math.cos(a) * len, o[1] + Math.sin(a) * len)
        .stroke({ width: 0.05, color: col, alpha: 0.32 });
    }
    g.moveTo(o[0] + Math.cos(angle) * 0.7, o[1] + Math.sin(angle) * 0.7)
      .lineTo(o[0] + Math.cos(angle) * len, o[1] + Math.sin(angle) * len)
      .stroke({ width: 0.03, color: col, alpha: 0.18 });
  }

  private drawTracers(dt: number): void {
    const g = this.tracerG;
    g.clear();
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.t += dt;
      const k = tr.t / 0.09;
      if (k >= 1) {
        this.tracers.splice(i, 1);
        continue;
      }
      // a bright streak running from the muzzle to the hit, fading behind
      const head = Math.min(1, k * 2.2);
      const tail = Math.max(0, k * 2.2 - 0.9);
      const x0 = tr.a[0] + (tr.b[0] - tr.a[0]) * tail, y0 = tr.a[1] + (tr.b[1] - tr.a[1]) * tail;
      const x1 = tr.a[0] + (tr.b[0] - tr.a[0]) * head, y1 = tr.a[1] + (tr.b[1] - tr.a[1]) * head;
      g.moveTo(x0, y0).lineTo(x1, y1).stroke({ width: 0.06, color: tr.color, alpha: 0.85 * (1 - k * 0.5) });
    }
  }

  private publish(): void {
    const { ecs } = this.game;
    const p = this.player();
    if (p === undefined) return;
    const h = ecs.req(p, 'health');
    const a = this.armsOf(p);
    const def = this.defOf(p, a.weapon);
    const owned = this.owned();
    uiStore.set({
      combat: {
        hp: Math.max(0, h.hp) / h.max,
        armor: h.armor / 100,
        weapon: def.id,
        name: def.name,
        mods: fitted[def.id]?.map((m) => modIcon(def.id, m)),
        mag: def.melee ? -1 : (a.mag[def.id] ?? 0),
        magSize: def.mag,
        reserve: def.ammo ? inventory.count(def.ammo) : 0,
        reload: a.reloadT > 0 ? 1 - a.reloadT / a.reloadTotal : -1,
        hurt: h.hitT < 0.4 ? 1 - h.hitT / 0.4 : 0,
      },
      wheel: this.wheelOpen
        ? {
            sel: this.wheelSel,
            items: owned.map((id) => {
              const d = this.defOf(p, id);
              return { id, name: d.name, ammo: d.melee ? '' : `${a.mag[id] ?? 0} / ${d.ammo ? inventory.count(d.ammo) : 0}` };
            }),
          }
        : null,
    });
  }
}
