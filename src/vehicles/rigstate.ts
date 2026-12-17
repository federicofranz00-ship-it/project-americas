import type { VehicleModel } from './model';

/** Animated state the view draws each frame (filled in by the vehicle systems). */
export interface RigState {
  /** Door openness 0..1 per door. */
  doors: number[];
  hood: number;
  trunk: number;
  steer: number;
  headlights: boolean;
  brake: boolean;
  reverse: boolean;
  /** Indicator lamps lit this instant (blink handled by the caller). */
  indL: boolean;
  indR: boolean;
  /** Light bar: 0 off, else phase time. */
  lightbar: number;
  /** Damage per zone 0..1: front, rear, left, right. */
  dents: number[];
  /** Broken headlights / taillights. */
  headBroken: boolean;
  tailBroken: boolean;
  burnt: boolean;
  popped: boolean[];
  /** White flash on impact. */
  flash: number;
  /** Body sway on the springs (m, car frame): + x toward the nose, + y toward the right. */
  pitch?: number;
  roll?: number;
  /** Bikes: lean into the turn (rad, + = right). */
  lean?: number;
}

export function emptyRig(m: VehicleModel): RigState {
  return {
    doors: m.doors.map(() => 0),
    hood: 0,
    trunk: 0,
    steer: 0,
    headlights: false,
    brake: false,
    reverse: false,
    indL: false,
    indR: false,
    lightbar: 0,
    dents: [0, 0, 0, 0],
    headBroken: false,
    tailBroken: false,
    burnt: false,
    popped: [false, false, false, false],
    flash: 0,
  };
}
