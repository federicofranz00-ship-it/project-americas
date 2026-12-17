import type { Body } from 'planck';
import type { Node } from '../render/api';
import type { ECS } from '../engine/ecs';
import type { Pose, Rig } from '../render/character';
import type { Vehicle } from '../vehicles/vehicle';
import type { Npc } from './npc';

/** World-space pose in meters / radians, with the previous fixed-step pose for interpolation. */
export interface Transform {
  x: number;
  y: number;
  angle: number;
  px: number;
  py: number;
  pangle: number;
}

export type MoveState = 'idle' | 'walk' | 'run' | 'sprint';

export interface Character {
  walkSpeed: number;
  runSpeed: number;
  sprintSpeed: number;
  accel: number;
  /** Direction the character faces (radians, 0 = +x). Rendered instead of the body angle. */
  facing: number;
  turnRate: number;
  moveState: MoveState;
  crouch: boolean;
  handsUp: boolean;
  /** Facing on the previous frame (for the turn rate). */
  prevFacing: number;
  /** Building level the character is on: 0 = ground, n = floor n, -1 = outdoors. */
  level: number;
  /** Activity pose (NPCs: phone, filming, carrying...). */
  pose?: Pose;
  /** Weapon raised (aiming). */
  aim?: boolean;
}

/** Health in points (100 for people); armour soaks 70 % of each hit until it runs out. */
export interface Health {
  hp: number;
  max: number;
  armor: number;
  dead: boolean;
  /** Seconds since the last hit. */
  hitT: number;
  /** Who hit last. */
  by?: number;
}

/** Everything a component can be. Add new component types here. */
export interface Components {
  transform: Transform;
  body: Body;
  view: Node;
  character: Character;
  player: true;
  cameraTarget: true;
  /** Rotate the view by `character.facing` instead of the physics angle. */
  faceView: true;
  rig: Rig;
  vehicle: Vehicle;
  npc: Npc;
  health: Health;
}

export const makeHealth = (hp = 100, armor = 0): Health => ({ hp, max: hp, armor, dead: false, hitT: 99 });

export type GameECS = ECS<Components>;

export function makeTransform(x: number, y: number, angle = 0): Transform {
  return { x, y, angle, px: x, py: y, pangle: angle };
}
