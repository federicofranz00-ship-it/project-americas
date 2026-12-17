import type { HoldStyle } from '../render/character';

/**
 * Weapon stats. Damage is in health points (people have 100, cops 100, SWAT 100 plus armour).
 * Spread is the half-angle of the aim cone in radians: `spread` aimed and standing still,
 * `hipSpread` firing from the hip; every shot adds `bloom` (up to `maxBloom`), which recovers at
 * `recover` rad/s.
 */
export type WeaponId = 'fists' | 'bat' | 'knife' | 'pistol' | 'smg' | 'shotgun' | 'rifle';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  melee: boolean;
  damage: number;
  /** Reach (melee) or effective range (guns), m. */
  range: number;
  /** Attacks per second. */
  rate: number;
  auto: boolean;
  mag: number;
  reload: number;
  spread: number;
  hipSpread: number;
  bloom: number;
  maxBloom: number;
  recover: number;
  pellets: number;
  /** Camera kick per shot. */
  kick: number;
  /** Inventory ammo item. */
  ammo?: string;
  hold: HoldStyle | null;
  /** Can be fired from a car window. */
  driveBy: boolean;
  /** Tracer colour and thickness. */
  tracer: number;
  /** Gunshot sound: pitch and weight. */
  snd: { f: number; body: number; len: number };
  /** Fitted with a suppressor (mods.ts). */
  suppressed?: boolean;
}

const gun = (d: Omit<WeaponDef, 'melee' | 'hold'> & { hold: HoldStyle }): WeaponDef => ({ melee: false, ...d });

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  fists: { id: 'fists', name: 'Fists', melee: true, damage: 9, range: 0.9, rate: 2.5, auto: false, mag: 0, reload: 0, spread: 0, hipSpread: 0, bloom: 0, maxBloom: 0, recover: 0, pellets: 0, kick: 0, hold: null, driveBy: false, tracer: 0, snd: { f: 0, body: 0, len: 0 } },
  bat: { id: 'bat', name: 'Baseball bat', melee: true, damage: 34, range: 1.35, rate: 1.4, auto: false, mag: 0, reload: 0, spread: 0, hipSpread: 0, bloom: 0, maxBloom: 0, recover: 0, pellets: 0, kick: 0.05, hold: 'bat', driveBy: false, tracer: 0, snd: { f: 0, body: 0, len: 0 } },
  knife: { id: 'knife', name: 'Knife', melee: true, damage: 42, range: 1.05, rate: 2.2, auto: false, mag: 0, reload: 0, spread: 0, hipSpread: 0, bloom: 0, maxBloom: 0, recover: 0, pellets: 0, kick: 0, hold: 'knife', driveBy: false, tracer: 0, snd: { f: 0, body: 0, len: 0 } },
  pistol: gun({ id: 'pistol', name: 'Pistol', damage: 26, range: 45, rate: 4.5, auto: false, mag: 15, reload: 1.3, spread: 0.022, hipSpread: 0.075, bloom: 0.035, maxBloom: 0.13, recover: 0.35, pellets: 1, kick: 0.06, ammo: 'ammo_9mm', hold: 'pistol', driveBy: true, tracer: 0xffe9a8, snd: { f: 1500, body: 0.55, len: 0.22 } }),
  smg: gun({ id: 'smg', name: 'SMG', damage: 17, range: 35, rate: 13, auto: true, mag: 30, reload: 1.8, spread: 0.045, hipSpread: 0.09, bloom: 0.016, maxBloom: 0.17, recover: 0.45, pellets: 1, kick: 0.035, ammo: 'ammo_9mm', hold: 'long', driveBy: true, tracer: 0xffe9a8, snd: { f: 1800, body: 0.45, len: 0.16 } }),
  shotgun: gun({ id: 'shotgun', name: 'Pump shotgun', damage: 15, range: 20, rate: 1.15, auto: false, mag: 6, reload: 2.6, spread: 0.12, hipSpread: 0.16, bloom: 0.05, maxBloom: 0.1, recover: 0.3, pellets: 8, kick: 0.16, ammo: 'ammo_shells', hold: 'long', driveBy: false, tracer: 0xffd890, snd: { f: 700, body: 1, len: 0.45 } }),
  rifle: gun({ id: 'rifle', name: 'Assault rifle', damage: 32, range: 75, rate: 9, auto: true, mag: 30, reload: 2.1, spread: 0.016, hipSpread: 0.08, bloom: 0.014, maxBloom: 0.11, recover: 0.4, pellets: 1, kick: 0.07, ammo: 'ammo_rifle', hold: 'long', driveBy: false, tracer: 0xfff2c0, snd: { f: 1100, body: 0.8, len: 0.3 } }),
};

/** Wheel and quick-select order (keys 1–7). */
export const WEAPON_ORDER: WeaponId[] = ['fists', 'bat', 'knife', 'pistol', 'smg', 'shotgun', 'rifle'];

export const isWeapon = (id: string): id is WeaponId => id in WEAPONS;
