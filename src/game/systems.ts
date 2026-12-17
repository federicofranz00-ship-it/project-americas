import type { Game } from './Game';
import { inventory } from '../inventory/inventory';
import { modal } from '../crime/minigames';
import { lerp, lerpAngle } from '../engine/units';
import type { Body } from 'planck';

/** Velocity each player had before the last physics step (fall-on-impact detection). */
const preStep = new Map<number, { x: number; y: number }>();

/** Copies physics state into transforms (keeping the previous pose for interpolation). */
export function physicsSystem(game: Game, dt: number): void {
  const { ecs, physics } = game;
  for (const e of ecs.query('transform', 'body')) {
    const t = ecs.req(e, 'transform');
    t.px = t.x;
    t.py = t.y;
    t.pangle = t.angle;
  }
  physics.step(dt);
  for (const e of ecs.query('transform', 'body')) {
    const t = ecs.req(e, 'transform');
    const b = ecs.req(e, 'body');
    let p = b.getPosition();
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(b.getAngle()) || !Number.isFinite(b.getLinearVelocity().x) || !Number.isFinite(b.getAngularVelocity())) {
      // a violent impact blew the solver up for this body: put it back where it was, at rest
      b.setTransform({ x: t.px, y: t.py }, Number.isFinite(t.pangle) ? t.pangle : 0);
      b.setLinearVelocity({ x: 0, y: 0 });
      b.setAngularVelocity(0);
      p = b.getPosition();
    }
    t.x = p.x;
    t.y = p.y;
    t.angle = b.getAngle();
  }
}

/** On-foot movement for the player: accelerate toward the input direction. */
export function playerControlSystem(game: Game, dt: number): void {
  const { ecs, input, camera } = game;
  if (game.vehicles?.boarding.busy) return;
  for (const e of ecs.query('player', 'character', 'body', 'transform')) {
    const c = ecs.req(e, 'character');
    const b = ecs.req(e, 'body');
    const t = ecs.req(e, 'transform');

    const rig = ecs.get(e, 'rig');
    const fallen = rig?.fallen ?? false;
    const move = fallen || inventory.visible || modal.open ? { x: 0, y: 0 } : input.moveAxis();
    const mag = Math.hypot(move.x, move.y);
    let speed = c.runSpeed;
    if (input.held('walk')) speed = c.walkSpeed;
    else if (input.held('sprint') && !c.crouch) speed = c.sprintSpeed;
    const aiming = input.held('aim');
    if (aiming) speed = Math.min(speed, c.walkSpeed * 1.3);
    if (c.crouch) speed = Math.min(speed, c.walkSpeed * 1.15);
    if (c.handsUp) speed = Math.min(speed, c.walkSpeed);
    if (rig?.punching) speed *= 0.5;
    // a heavy backpack slows you down
    speed *= 1 - 0.35 * inventory.load();

    const v = b.getLinearVelocity();
    const goalX = move.x * speed;
    const goalY = move.y * speed;
    const maxDv = c.accel * dt;
    let dvx = goalX - v.x;
    let dvy = goalY - v.y;
    const dl = Math.hypot(dvx, dvy);
    if (dl > maxDv) {
      dvx = (dvx / dl) * maxDv;
      dvy = (dvy / dl) * maxDv;
    }
    b.setLinearVelocity({ x: v.x + dvx, y: v.y + dvy });
    preStep.set(e, { x: v.x + dvx, y: v.y + dvy });

    // Facing: toward the aim point while aiming, otherwise toward movement.
    let goalFacing = c.facing;
    const padAim = input.padAim();
    if (padAim) {
      goalFacing = Math.atan2(padAim.y, padAim.x);
    } else if (aiming && input.lastDevice === 'kbm') {
      const m = camera.screenToWorld(input.mouseX, input.mouseY);
      goalFacing = Math.atan2(m.y - t.y, m.x - t.x);
    } else if (mag > 0.1 && !fallen) {
      goalFacing = Math.atan2(move.y, move.x);
    }
    c.facing = lerpAngle(c.facing, goalFacing, 1 - Math.exp(-c.turnRate * dt));

    const s = Math.hypot(v.x, v.y);
    c.moveState =
      s < 0.2 ? 'idle' : s < c.walkSpeed + 0.3 ? 'walk' : s < c.runSpeed + 0.5 ? 'run' : 'sprint';
  }
}

/** Interpolates transforms into Pixi views. Views live in the meter-scaled world container. */
export function renderSyncSystem(game: Game, alpha: number): void {
  const { ecs } = game;
  for (const e of ecs.query('transform', 'view')) {
    const t = ecs.req(e, 'transform');
    const v = ecs.req(e, 'view');
    v.position.set(lerp(t.px, t.x, alpha), lerp(t.py, t.y, alpha));
    const c = ecs.has(e, 'faceView') ? ecs.get(e, 'character') : undefined;
    v.rotation = c ? c.facing : lerpAngle(t.pangle, t.angle, alpha);
  }
}

export function cameraSystem(game: Game, dt: number, alpha: number): void {
  const { ecs, camera, input } = game;
  const zoomSteps =
    (input.held('aim') || modal.open ? 0 : input.wheelDelta()) + (input.held('zoomOut') ? dt * 8 : 0) - (input.held('zoomIn') ? dt * 8 : 0);
  if (zoomSteps) camera.zoomBy(zoomSteps);

  const target = ecs.query('cameraTarget', 'transform')[0];
  if (target !== undefined) {
    const t = ecs.req(target, 'transform');
    const b = ecs.get(target, 'body');
    const v = b ? b.getLinearVelocity() : { x: 0, y: 0 };
    const x = lerp(t.px, t.x, alpha);
    const y = lerp(t.py, t.y, alpha);
    // Lean slightly toward the mouse while aiming so you can see further.
    let ax = 0;
    let ay = 0;
    if (input.held('aim') && input.lastDevice === 'kbm') {
      ax = ((input.mouseX - camera.viewW / 2) / camera.scale) * 0.3;
      ay = ((input.mouseY - camera.viewH / 2) / camera.scale) * 0.3;
    }
    camera.follow(dt, x, y, v.x, v.y, ax, ay);
  }
  camera.apply(game.gfx);
}

/**
 * After the physics step: running into something solid only stops you (a small bump of the
 * camera for the player); nobody falls over from it. Being hit by a moving car is handled by the
 * vehicles.
 */
export function impactSystem(game: Game): void {
  const { ecs } = game;
  for (const [e, pre] of preStep) {
    if (!ecs.has(e, 'player')) continue;
    const b = ecs.get(e, 'body');
    if (!b) continue;
    const before = Math.hypot(pre.x, pre.y);
    const v = b.getLinearVelocity();
    if (before > 5.2 && Math.hypot(v.x, v.y) < before * 0.35) game.camera.shake(0.05);
  }
}

/** Per-frame player actions (edge-triggered input) and rig animation. */
export function playerActionSystem(game: Game, dt: number): void {
  const { ecs, input, physics } = game;
  for (const e of ecs.query('character', 'rig', 'transform')) {
    const c = ecs.req(e, 'character');
    const rig = ecs.req(e, 'rig');
    const t = ecs.req(e, 'transform');
    const b = ecs.get(e, 'body');
    const isPlayer = ecs.has(e, 'player');
    if (isPlayer && !rig.fallen && !game.paused && !game.vehicles?.boarding.busy && !inventory.visible && !modal.open) {
      c.crouch = input.held('crouch');
      if (input.pressed('handsUp')) c.handsUp = !c.handsUp;
      if (input.pressed('attack') && !input.held('aim') && !c.handsUp && (game.combat?.weaponOf(e).id ?? 'fists') === 'fists') rig.punch();
    }
    // Punch contact ~80 ms in: shove whatever dynamic body is in front (doors, props, people).
    const pt = rig.punchTime;
    if (b && pt >= 0.08 && pt - dt < 0.08) {
      const fx = Math.cos(c.facing), fy = Math.sin(c.facing);
      const hx = t.x + fx * 0.6, hy = t.y + fy * 0.6;
      const struck = new Set<Body>();
      physics.world.queryAABB({ lowerBound: { x: hx - 0.3, y: hy - 0.3 }, upperBound: { x: hx + 0.3, y: hy + 0.3 } }, (fix) => {
        const other = fix.getBody();
        if (other === b || !other.isDynamic() || struck.has(other)) return true;
        struck.add(other);
        other.applyLinearImpulse({ x: fx * 55, y: fy * 55 }, { x: hx, y: hy }, true);
        const ud = other.getUserData() as { kind?: string; entity?: number } | undefined;
        if ((ud?.kind === 'npc' || ud?.kind === 'player') && ud.entity !== undefined) {
          game.combat?.punchHit(e, ud.entity);
          game.peds?.punched(e, ud.entity);
        }
        return true;
      });
    }
    const v = b?.getLinearVelocity() ?? { x: 0, y: 0 };
    let turn = (c.facing - c.prevFacing) / Math.max(dt, 1e-4);
    if (Math.abs(turn) > 60) turn = 0;
    c.prevFacing = c.facing;
    rig.update(dt, {
      speed: Math.hypot(v.x, v.y),
      gait: c.moveState,
      crouch: c.crouch,
      handsUp: c.handsUp,
      turnRate: turn,
      pushing: b ? touchingDoor(b) : false,
      pose: c.pose,
      aim: c.aim || game.combat?.raised(e) ? 1 : 0,
    });
  }
}

function touchingDoor(b: Body): boolean {
  for (let ce = b.getContactList(); ce; ce = ce.next ?? null) {
    if (!ce.contact.isTouching()) continue;
    const ud = ce.other?.getUserData() as { kind?: string } | undefined;
    if (ud?.kind === 'door') return true;
  }
  return false;
}
