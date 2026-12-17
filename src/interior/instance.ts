import { Box, RevoluteJoint, Vec2, type Body } from 'planck';
import type { Building, Vec } from '../map/types';
import type { Drawable, InteriorView } from '../render/api';
import type { Physics } from '../engine/physics';
import { CAT } from '../engine/physics';
import { add, dist, mul, norm, right, sub } from '../map/geom';
import { planInterior, toWorld, WALL_EXT, WALL_INT, type Door, type FloorPlan } from './plan';
import { ENTRY, LANDING, RAILED_W, stairGeo, stairPoint } from './stairs';
import { spec } from './furniture';

/**
 * One building's interior at one level, built in place under its footprint: visuals in the
 * building's local frame (u along the front wall, v inward) plus physics (walls and furniture as
 * one static body, door leaves as dynamic bodies hinged with spring-loaded revolute joints).
 */

/** Persistent per-building state that survives rebuilding the instance (level changes, streaming). */
export interface InteriorState {
  unlocked: Set<string>;
  garageOpen: Set<string>;
}

export interface DoorLeaf {
  door: Door;
  body: Body;
  joint: RevoluteJoint;
  view: Drawable;
  /** Hinge rest direction sign (the swing spring pulls the angle back to 0). */
  locked: boolean;
}

export interface Garage {
  door: Door;
  body: Body;
  view: Drawable;
  /** World centre, for the prompt. */
  c: Vec;
}

export class InteriorInstance {
  readonly leaves: DoorLeaf[] = [];
  readonly garages: Garage[] = [];
  plan!: FloorPlan;
  private walls: Body | null = null;

  constructor(
    readonly b: Building,
    private physics: Physics,
    /** How it is drawn (the renderer's half of the interior). */
    readonly look: InteriorView,
    private state: InteriorState,
    public level = 0,
    interiorDoors = false,
  ) {
    this.build(level, interiorDoors);
  }

  /** The drawn interior, in the building's local frame. */
  get view() {
    return this.look.node;
  }

  /** Light and fade for this frame (k = how far "inside" the player is). */
  show(k: number): void {
    this.look.show(k);
  }

  get levels(): number {
    return this.plan.levels;
  }
  get onRoof(): boolean {
    return this.level >= this.plan.levels;
  }
  /** Door leaves for interior doors exist (the player is inside). */
  interiorDoors = false;

  /** (Re)builds visuals and physics for a level. */
  build(level: number, interiorDoors: boolean): void {
    this.teardown();
    this.level = level;
    this.interiorDoors = interiorDoors;
    this.plan = planInterior(this.b, level);
    this.look.draw(this.plan, level, this.onRoof);
    this.buildPhysics();
  }

  private teardown(): void {
    for (const l of this.leaves) {
      this.physics.remove(l.body);
      l.view.destroy();
    }
    this.leaves.length = 0;
    for (const g of this.garages) {
      this.physics.remove(g.body);
      g.view.destroy();
    }
    this.garages.length = 0;
    if (this.walls) this.physics.remove(this.walls);
    this.walls = null;
    this.look.clear();
  }

  destroy(): void {
    this.teardown();
    this.look.destroy();
  }

  // --- physics -------------------------------------------------------------------------------

  private buildPhysics(): void {
    const p = this.plan;
    const f = p.frame;
    const world = this.physics.world;
    const body = world.createBody({ type: 'static', position: { x: f.o[0], y: f.o[1] }, angle: f.angle, userData: { kind: 'interior', id: this.b.id } });
    this.walls = body;
    const doorEnds: Vec[] = p.doors.flatMap((d) => [d.a, d.b]);
    const nearDoor = (q: Vec) => doorEnds.some((e) => dist(e, q) < 0.06);
    const box = (c: Vec, hx: number, hy: number, angle: number) => {
      if (hx < 0.02 || hy < 0.02) return null;
      return body.createFixture({ shape: new Box(hx, hy, Vec2(c[0], c[1]), angle), friction: 0.4, filterCategoryBits: CAT.STATIC });
    };
    for (const s of p.walls) {
      const d = norm(sub(s.b, s.a));
      const L = dist(s.a, s.b);
      const ang = Math.atan2(d[1], d[0]);
      if (s.exterior) {
        // exterior walls sit inside the footprint (the footprint edge is their outer face)
        const c = add(mul(add(s.a, s.b), 0.5), mul(right(d), WALL_EXT / 2));
        box(c, L / 2, WALL_EXT / 2, ang);
      } else {
        // interior walls are centred on their line; extend into junctions, not into doorways
        const ea = nearDoor(s.a) ? 0 : WALL_INT / 2, eb = nearDoor(s.b) ? 0 : WALL_INT / 2;
        const a = add(s.a, mul(d, -ea)), b = add(s.b, mul(d, eb));
        box(mul(add(a, b), 0.5), dist(a, b) / 2, WALL_INT / 2, ang);
      }
    }
    for (const it of p.items) {
      const s = spec(it.type);
      if (!s.collide || s.floor) continue;
      // collide with what is drawn: sprites are fitted inside the footprint keeping their shape
      const [w, d] = this.look.itemSize(it.type);
      const [fw, fd] = it.rot % 2 ? [d, w] : [w, d];
      const fx = box(it.c, fw / 2 - 0.04, fd / 2 - 0.04, 0);
      // low furniture: bullets and eyes pass over it (see Combat.ray)
      if (fx && !s.tall) fx.setUserData({ low: true });
    }
    // stairwells: the handrail between the lanes, and the down lane closed off on the ground floor
    if (!this.onRoof)
      for (const s of p.stairs) {
        if (s.kind !== 'stairs') continue;
        const g = stairGeo(s.r);
        if (g.wid < RAILED_W) continue;
        // the handrail is only drawn: as a collider it left lanes too narrow to walk up
        const a = stairPoint(s.r, ENTRY, -1), b = stairPoint(s.r, LANDING, -1);
        for (const lane of [0, 1] as const) {
          const open = lane === 0 ? this.level < p.levels : this.level > 0;
          if (open) continue;
          const c = stairPoint(s.r, (ENTRY + LANDING) / 2, lane);
          box(c, (g.along ? dist(a, b) : g.wid / 2 - 0.06) / 2, (g.along ? g.wid / 2 - 0.06 : dist(a, b)) / 2, 0);
        }
      }
    for (const d of p.doors) if (d.exterior) this.addDoor(d);
    const want = this.interiorDoors;
    this.interiorDoors = false;
    this.setInteriorDoors(want);
  }

  private addDoor(d: Door): void {
    if (d.kind === 'hinged') this.addLeaf(d, d.a, d.b, dist(d.a, d.b) - 0.04);
    else if (d.kind === 'double') {
      const m = mul(add(d.a, d.b), 0.5);
      this.addLeaf(d, d.a, m, dist(d.a, m) - 0.03);
      this.addLeaf(d, d.b, m, dist(d.b, m) - 0.03);
    } else if (d.kind === 'garage') this.addGarage(d);
  }

  /**
   * Inner door leaves only exist while the player is inside (a hotel has dozens); the street doors
   * are left alone so nothing jumps while the player is walking through one.
   */
  setInteriorDoors(on: boolean): void {
    if (on === this.interiorDoors) return;
    this.interiorDoors = on;
    if (on) {
      for (const d of this.plan.doors) if (!d.exterior) this.addDoor(d);
      return;
    }
    for (let i = this.leaves.length - 1; i >= 0; i--) {
      const l = this.leaves[i];
      if (l.door.exterior) continue;
      this.physics.remove(l.body);
      l.view.destroy();
      this.leaves.splice(i, 1);
    }
  }

  /** Door leaf hinged at `hinge`, closed along hinge→toward. */
  private addLeaf(door: Door, hinge: Vec, toward: Vec, len: number): void {
    const f = this.plan.frame;
    const dir = norm(sub(toward, hinge));
    // exterior doors hang in the middle of the (inset) exterior wall
    const inset = door.exterior ? mul(right(norm(sub(door.b, door.a))), WALL_EXT / 2) : ([0, 0] as Vec);
    const hL = add(hinge, inset);
    const cL = add(hL, mul(dir, len / 2 + 0.02));
    const hW = toWorld(f, hL), cW = toWorld(f, cL);
    const ang = f.angle + Math.atan2(dir[1], dir[0]);
    const locked = door.locked && !this.state.unlocked.has(door.id);
    const world = this.physics.world;
    const body = world.createBody({
      type: locked ? 'static' : 'dynamic',
      position: { x: cW[0], y: cW[1] },
      angle: ang,
      linearDamping: 4,
      angularDamping: 4,
      userData: { kind: 'door', id: door.id },
    });
    body.createFixture({
      shape: new Box(len / 2, 0.045),
      density: 260,
      friction: 0.2,
      filterCategoryBits: CAT.DOOR,
      filterMaskBits: 0xffff & ~CAT.STATIC & ~CAT.DOOR,
    });
    const joint = world.createJoint(
      new RevoluteJoint(
        { enableLimit: true, lowerAngle: -1.75, upperAngle: 1.75, enableMotor: true, maxMotorTorque: 70, motorSpeed: 0 },
        this.walls!,
        body,
        Vec2(hW[0], hW[1]),
      ),
    ) as RevoluteJoint;
    const glass = door.exterior && door.kind === 'double' && this.b.type !== 'house';
    const view = this.look.doorLeaf(len, glass);
    this.leaves.push({ door, body, joint, view, locked });
  }

  private addGarage(door: Door): void {
    const f = this.plan.frame;
    const dir = norm(sub(door.b, door.a));
    const inset = mul(right(dir), WALL_EXT / 2);
    const cL = add(mul(add(door.a, door.b), 0.5), inset);
    const cW = toWorld(f, cL);
    const L = dist(door.a, door.b);
    const ang = f.angle + Math.atan2(dir[1], dir[0]);
    const body = this.physics.world.createBody({ type: 'static', position: { x: cW[0], y: cW[1] }, angle: ang, userData: { kind: 'garage', id: door.id } });
    body.createFixture({ shape: new Box(L / 2, 0.1), filterCategoryBits: CAT.STATIC });
    const view = this.look.garageDoor(L);
    view.position.set(cW[0], cW[1]);
    view.rotation = ang;
    const g: Garage = { door, body, view, c: cW };
    this.garages.push(g);
    this.setGarage(g, this.state.garageOpen.has(door.id));
  }

  setGarage(g: Garage, open: boolean): void {
    if (open) this.state.garageOpen.add(g.door.id);
    else this.state.garageOpen.delete(g.door.id);
    g.body.setActive(!open);
    this.look.setGarageOpen(g.view, open);
  }

  unlock(leaf: DoorLeaf): void {
    this.state.unlocked.add(leaf.door.id);
    leaf.locked = false;
    leaf.body.setDynamic();
    leaf.body.setAwake(true);
  }

  /** Spring the leaves back toward closed (before each physics step). */
  fixed(): void {
    for (const l of this.leaves) {
      if (l.locked) continue;
      const a = l.joint.getJointAngle();
      l.joint.setMotorSpeed(Math.abs(a) < 0.01 ? 0 : -a * 5);
    }
  }

  /** Copies leaf poses into their views. */
  sync(zDoors: number): void {
    for (const l of this.leaves) {
      const p = l.body.getPosition();
      l.view.position.set(p.x, p.y);
      l.view.rotation = l.body.getAngle();
      l.view.zIndex = zDoors;
    }
    for (const g of this.garages) g.view.zIndex = zDoors;
  }

  /** World point → local frame. */
  local(x: number, y: number): Vec {
    const f = this.plan.frame;
    const dx = x - f.o[0], dy = y - f.o[1];
    return [dx * f.u[0] + dy * f.u[1], dx * f.v[0] + dy * f.v[1]];
  }

}
