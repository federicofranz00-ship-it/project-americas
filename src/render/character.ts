/**
 * Characters as the game sees them (docs/lowpoly-plan.md, phase 2): the animation inputs and the
 * rig controls. The 2D rig (src/render/pixi/rig.ts) and the 3D one implement `Rig`.
 */

export type Gait = 'idle' | 'walk' | 'run' | 'sprint';
/** Activity poses (arms and props): on the phone, filming, carrying a box, working with the hands, jackhammering, waving, asleep, sitting. */
export type Pose = 'phone' | 'film' | 'carry' | 'work' | 'dig' | 'wave' | 'sleep' | 'sit';

export interface RigInput {
  /** Ground speed, m/s. */
  speed: number;
  gait: Gait;
  crouch: boolean;
  handsUp: boolean;
  /** Angular velocity of the facing (rad/s), for the turn-in-place shuffle. */
  turnRate: number;
  /** Pushing something (door): arms forward. */
  pushing: boolean;
  pose?: Pose;
  /** 0..1: weapon raised (aiming). */
  aim?: number;
}

/** How a held weapon is carried: one-handed (pistol, knife), two-handed gun, or a bat. */
export type HoldStyle = 'pistol' | 'long' | 'knife' | 'bat';

/** A character's animated body: the game feeds it movement each frame and fires actions. */
export interface Rig {
  update(dt: number, s: RigInput): void;
  setOutfit(o: { top: string; head: string; feet: string; pants: number }): void;
  setShirt(tint: number): void;
  setWeapon(id: string | null, hold: HoldStyle | null, mods?: readonly string[]): void;
  /** Starts a melee swing (false while one is going). */
  swing(): boolean;
  readonly swinging: boolean;
  /** 0..1 through the swing. */
  readonly swingTime: number;
  punch(): boolean;
  readonly punching: boolean;
  readonly punchTime: number;
  /** A hit from direction (dx, dy). */
  flinch(dx: number, dy: number): void;
  /** Knocked down for a while. */
  fall(seconds?: number): void;
  readonly fallen: boolean;
  die(): void;
  readonly isDead: boolean;
  revive(): void;
}
