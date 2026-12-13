import { Container } from 'pixi.js';
import type { Game } from './Game';
import type { Entity } from '../engine/ecs';
import { CAT } from '../engine/physics';
import { makeHealth, makeTransform } from './components';
import { CharacterRig } from './rig';
import { Z_CHARACTER } from './player';
import { CHAR_RADIUS, lerpAngle } from '../engine/units';

/**
 * Minimal non-player characters: enough for drivers who sit in cars, get dragged out and run off.
 * Step 8 grows this into full pedestrian life.
 */
export type NpcMode = 'seated' | 'flee' | 'wander' | 'idle' | 'confront' | 'ped';

export interface Npc {
  mode: NpcMode;
  /** Seconds left in the current mode. */
  t: number;
  /** Who to run from. */
  from?: Entity;
  /** Wander heading. */
  heading: number;
  speed: number;
  /** 'ped' mode: desired velocity and (optional) facing, set by the pedestrian brain. */
  gx?: number;
  gy?: number;
  face?: number;
  /** Rig part set (chr_<look>_parts). */
  look?: string;
}

/** Part sets for people in everyday clothes (job outfits are picked by the job). */
export const CASUAL_LOOKS = ['hoodie', 'tourist', 'elder', 'suit', 'jogger', 'clerk', 'delivery'];
export const ALL_LOOKS = ['hoodie', 'tourist', 'elder', 'suit', 'jogger', 'clerk', 'delivery', 'worker', 'gardener', 'chef', 'beach_m', 'beach_f', 'farmhand', 'angler', 'party'];

const PANTS = [0x3b4250, 0x2a2a2e, 0x5a4a3a, 0x6b7d8f, 0x26324a, 0x7a6a50];

export function spawnNpc(game: Game, x: number, y: number, seed = Math.random(), look?: string, pants?: number): Entity {
  const body = game.physics.dynamicCircle(CHAR_RADIUS, {
    x,
    y,
    density: 300,
    fixedRotation: true,
    friction: 0,
    category: CAT.CHARACTER,
    userData: { kind: 'npc' },
  });
  const view = new Container();
  look ??= CASUAL_LOOKS[Math.floor(seed * 131) % CASUAL_LOOKS.length];
  const rig = new CharacterRig(game.map?.art, look, pants ?? PANTS[Math.floor(seed * 97) % PANTS.length]);
  view.addChild(rig.view);
  view.zIndex = Z_CHARACTER;
  game.objectLayer.addChild(view);
  const e = game.ecs.create();
  body.setUserData({ kind: 'npc', entity: e });
  game.ecs.add(e, 'transform', makeTransform(x, y));
  game.ecs.add(e, 'body', body);
  game.ecs.add(e, 'view', view);
  game.ecs.add(e, 'rig', rig);
  game.ecs.add(e, 'character', {
    walkSpeed: 1.4,
    runSpeed: 3.4,
    sprintSpeed: 5.6,
    accel: 22,
    facing: 0,
    turnRate: 10,
    moveState: 'idle',
    crouch: false,
    handsUp: false,
    prevFacing: 0,
    level: 0,
  });
  game.ecs.add(e, 'faceView', true);
  game.ecs.add(e, 'health', makeHealth());
  game.ecs.add(e, 'npc', { mode: 'idle', t: 0, heading: seed * Math.PI * 2, speed: 0, look });
  return e;
}

/** Sits an NPC in a car: hidden, no collisions, carried along by the car. */
export function seatNpc(game: Game, e: Entity): void {
  const npc = game.ecs.req(e, 'npc');
  npc.mode = 'seated';
  game.ecs.req(e, 'body').setActive(false);
  game.ecs.req(e, 'view').visible = false;
}

/** Puts a seated NPC back on its feet at (x, y). */
export function unseatNpc(game: Game, e: Entity, x: number, y: number, facing: number): void {
  const b = game.ecs.req(e, 'body');
  b.setActive(true);
  b.setPosition({ x, y });
  b.setLinearVelocity({ x: 0, y: 0 });
  const t = game.ecs.req(e, 'transform');
  t.x = t.px = x;
  t.y = t.py = y;
  game.ecs.req(e, 'view').visible = true;
  game.ecs.req(e, 'character').facing = facing;
}

/** Fixed-step movement for NPCs on foot. */
export function npcSystem(game: Game, dt: number): void {
  const { ecs } = game;
  const player = ecs.query('player', 'transform')[0];
  const pt = player !== undefined ? ecs.get(player, 'transform') : undefined;
  for (const e of ecs.query('npc', 'character', 'body', 'transform')) {
    const n = ecs.req(e, 'npc');
    if (n.mode === 'seated') continue;
    const c = ecs.req(e, 'character');
    const b = ecs.req(e, 'body');
    const t = ecs.req(e, 'transform');
    const rig = ecs.get(e, 'rig');
    n.t -= dt;
    let goalX = 0, goalY = 0;
    if (rig?.fallen) {
      // lying down: no steering
    } else if (n.mode === 'ped') {
      goalX = n.gx ?? 0;
      goalY = n.gy ?? 0;
    } else if (n.mode === 'flee') {
      const from = n.from !== undefined ? ecs.get(n.from, 'transform') : pt;
      if (from) {
        const dx = t.x - from.x, dy = t.y - from.y;
        const d = Math.hypot(dx, dy) || 1;
        // run away, bending around a little so they don't glue to walls
        n.heading = lerpAngle(n.heading, Math.atan2(dy, dx), 1 - Math.exp(-3 * dt));
        goalX = Math.cos(n.heading) * c.sprintSpeed * 0.9;
        goalY = Math.sin(n.heading) * c.sprintSpeed * 0.9;
        if (d > 40 || n.t <= 0) (n.mode = 'wander'), (n.t = 6 + Math.random() * 6);
      }
    } else if (n.mode === 'confront') {
      // road rage on foot: storm up to the player and shove them once
      // the player, or the car they sit in (then they kick the door instead)
      const bd = game.vehicles?.boarding;
      const car = bd?.driving && bd.vehicle !== null ? bd.vehicle : undefined;
      const tgt = car !== undefined ? ecs.get(car, 'transform') : pt;
      const reach = car !== undefined ? game.ecs.req(car, 'vehicle').model.width / 2 + 0.75 : 1.15;
      if (tgt && player !== undefined) {
        const dx = tgt.x - t.x, dy = tgt.y - t.y;
        const d = Math.hypot(dx, dy) || 1;
        n.heading = Math.atan2(dy, dx);
        const sp = d > 3 ? c.runSpeed : c.walkSpeed;
        goalX = (dx / d) * sp;
        goalY = (dy / d) * sp;
        if (d < reach) {
          const pb = ecs.get(car ?? player, 'body');
          const k = car !== undefined ? 900 : 260;
          pb?.applyLinearImpulse({ x: (dx / d) * k, y: (dy / d) * k }, pb.getPosition(), true);
          if (car !== undefined) game.vehicles!.audio.hit('thud', 0.8, tgt.x, tgt.y);
          game.camera.shake(0.18);
          (n.mode = 'wander'), (n.t = 6), (n.heading += Math.PI);
        } else if (n.t <= 0 || d > 45) (n.mode = 'wander'), (n.t = 6);
      } else (n.mode = 'wander'), (n.t = 6);
    } else if (n.mode === 'wander') {
      if (n.t <= 0) (n.heading += (Math.random() - 0.5) * 2), (n.t = 3 + Math.random() * 4);
      goalX = Math.cos(n.heading) * c.walkSpeed;
      goalY = Math.sin(n.heading) * c.walkSpeed;
    }
    const v = b.getLinearVelocity();
    const maxDv = c.accel * dt;
    let dvx = goalX - v.x, dvy = goalY - v.y;
    const dl = Math.hypot(dvx, dvy);
    if (dl > maxDv) (dvx = (dvx / dl) * maxDv), (dvy = (dvy / dl) * maxDv);
    b.setLinearVelocity({ x: v.x + dvx, y: v.y + dvy });
    if (n.mode === 'ped' && n.face !== undefined && !rig?.fallen) c.facing = lerpAngle(c.facing, n.face, 1 - Math.exp(-c.turnRate * dt));
    else if (Math.hypot(goalX, goalY) > 0.1) c.facing = lerpAngle(c.facing, Math.atan2(goalY, goalX), 1 - Math.exp(-c.turnRate * dt));
    const s = Math.hypot(v.x, v.y);
    c.moveState = s < 0.2 ? 'idle' : s < c.walkSpeed + 0.3 ? 'walk' : s < c.runSpeed + 0.5 ? 'run' : 'sprint';
    // wandering into a wall: turn around
    if (n.mode === 'wander' && s < 0.3 && Math.hypot(goalX, goalY) > 0.5) n.heading += Math.PI * 0.7;
  }
}
