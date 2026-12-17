import type { Grid } from '../inventory/grid';
import { Polygon } from 'planck';
import type { Game } from '../game/Game';
import type { Entity } from '../engine/ecs';
import { CAT } from '../engine/physics';
import { makeTransform } from '../game/components';
import type { Vec } from '../map/types';
import { collisionShape, DEFAULT_COLORS, type VehicleModel } from './model';
import { VehicleSim, type Controls } from './sim';
import { emptyRig, type RigState } from './rigstate';
import type { VehicleView } from '../render/api';

import { Z_VEHICLE, Z_BEAMS } from '../render/layers';
export { Z_VEHICLE, Z_BEAMS };

export type Indicator = 'off' | 'left' | 'right' | 'hazard';

/** Everything about one car. Lives in the `vehicle` component. */
export class Vehicle {
  readonly sim: VehicleSim;
  readonly rig: RigState;
  readonly controls: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  /** Who is in the driver seat. */
  driver: Entity | null = null;
  /** Entities in the car (driver included), so they despawn with it. */
  occupants = new Set<Entity>();
  locked = false;
  /** Seconds of alarm left (break-ins). */
  alarm = 0;
  headlights = false;
  indicator: Indicator = 'off';
  siren = false;
  /** Fast pursuit siren tone. */
  yelp = false;
  lightbarT = 0;
  blinkT = 0;
  /** Door goal openness, and doors left swinging free (bail-outs). */
  doorGoal: number[];
  doorFree: boolean[];
  hoodGoal = 0;
  trunkGoal = 0;
  /** Health per zone (front, rear, left, right) and engine, 1 = perfect. */
  zones = [1, 1, 1, 1];
  engine = 1;
  /** Seconds on fire (explodes after a while), and the wreck state. */
  fire = 0;
  burnt = false;
  /** Parking slot this car was spawned in (so it is not spawned twice). */
  slot?: string;
  /** Kept alive regardless of distance (the player's car). */
  keep = false;
  /** Driven by the traffic AI (which sets `controls` itself). */
  ai = false;
  /** Horn sounding this frame. */
  horn = false;
  windowBroken = false;
  /** No keys in it: the player has to hotwire it before the engine starts. */
  hotwire = false;
  /** Hotwired (or had its keys) once: starts from now on. */
  hotwired = false;
  /** The player's own car (safehouse garage). */
  owned = false;
  /** Cargo space (trunk, frunk, bed...), filled on spawn. */
  storage?: Grid;

  constructor(
    readonly model: VehicleModel,
    readonly view: VehicleView,
    public color: number,
  ) {
    this.sim = new VehicleSim(model);
    this.rig = emptyRig(model);
    this.doorGoal = model.doors.map(() => 0);
    this.doorFree = model.doors.map(() => false);
  }

  get speed(): number {
    return this.sim.speed;
  }
}

export interface SpawnOpts {
  color?: number;
  locked?: boolean;
  slot?: string;
  engineOn?: boolean;
  headlights?: boolean;
}

/** Creates a car entity: dynamic body from the model outline, rig view, simulation. */
export function spawnVehicle(game: Game, model: VehicleModel, x: number, y: number, angle: number, o: SpawnOpts = {}): Entity {
  const color = o.color ?? (model.colors ?? DEFAULT_COLORS)[Math.floor(Math.random() * (model.colors ?? DEFAULT_COLORS).length)];
  const { view: root, car } = game.gfx.vehicle(model, color);
  const veh = new Vehicle(model, car, color);
  veh.locked = o.locked ?? false;
  veh.slot = o.slot;
  veh.sim.engineOn = o.engineOn ?? false;
  veh.headlights = o.headlights ?? false;

  const body = game.physics.world.createBody({
    type: 'dynamic',
    position: { x, y },
    angle,
    linearDamping: 0.02,
    angularDamping: 0.4,
    bullet: false,
  });
  const shape = collisionShape(model);
  const area = polyArea(shape);
  body.createFixture({
    shape: new Polygon(shape.map(([px, py]) => ({ x: px, y: py }))),
    density: model.handling.mass / area,
    friction: 0.35,
    restitution: 0.12,
    filterCategoryBits: CAT.VEHICLE,
  });
  const e = game.ecs.create();
  body.setUserData({ kind: 'vehicle', entity: e, boat: !!model.boat });
  // up on a deck the road is all there is under the tyres
  veh.sim.surfaceAt = (px, py) => (game.levels.of(e) ? 1 : game.vehicles!.surface.grip(px, py));

  game.ecs.add(e, 'transform', makeTransform(x, y, angle));
  game.ecs.add(e, 'body', body);
  game.ecs.add(e, 'view', root);
  game.ecs.add(e, 'vehicle', veh);
  return e;
}

function polyArea(p: Vec[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const j = (i + 1) % p.length;
    a += p[i][0] * p[j][1] - p[j][0] * p[i][1];
  }
  return Math.abs(a) / 2;
}

/** Local point -> world. */
export function toWorld(x: number, y: number, angle: number, p: Vec): Vec {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [x + c * p[0] - s * p[1], y + s * p[0] + c * p[1]];
}

/** World point -> local. */
export function toLocal(x: number, y: number, angle: number, p: Vec): Vec {
  const dx = p[0] - x, dy = p[1] - y;
  const c = Math.cos(angle), s = Math.sin(angle);
  return [c * dx + s * dy, -s * dx + c * dy];
}
