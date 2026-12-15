import type { Game } from '../game/Game';
import type { Entity } from '../engine/ecs';
import type { Lane } from '../map/build';
import { dist } from '../map/geom';
import type { Building, Vec } from '../map/types';
import type { RoadGraph } from './graph';

/**
 * Traffic that parks for real: a car near the player picks a free bay in a car park or a free
 * driveway beside its route, pulls up at the kerb just short of it, then (handed over from the
 * traffic AI) turns in and creeps into the bay. Its driver gets out and walks to the nearest door.
 *
 * Bays are the map's parked-car spots (taken or vacant); one is free when no car stands in it.
 */
interface Bay {
  id: string;
  p: Vec;
  rot: number;
  /** Worked out the first time the bay is wanted: how to get in (null: no way in from a road). */
  plan?: Plan | null;
  /** Seconds this bay is spoken for (a car is on its way in). */
  heldT: number;
}

interface Plan {
  lane: Lane;
  /** Where on the kerb lane the car pulls up (just short of the turn-in). */
  stop: Vec;
  /** In front of the bay, lined up with it; then straight in. */
  a: Vec;
  /** The way the car faces once parked. */
  dir: Vec;
}

interface Move {
  e: Entity;
  bay: Bay;
  i: number;
  t: number;
  stopT: number;
  done: (e: Entity) => void;
}

const CELL = 64;

export class Parking {
  private grid = new Map<string, Bay[]>();
  private moves = new Map<Entity, Move>();
  private houses: { b: Building; door: Vec }[] = [];

  constructor(private game: Game, private graph: RoadGraph) {
    const geo = game.map!.geo;
    for (const p of geo.data.props) {
      if (p.type !== 'parked_car') continue;
      const k = `${Math.floor(p.x / CELL)},${Math.floor(p.y / CELL)}`;
      (this.grid.get(k) ?? this.grid.set(k, []).get(k)!).push({ id: p.id, p: [p.x, p.y], rot: p.rot ?? 0, heldT: 0 });
    }
    for (const b of geo.data.buildings) {
      const e = b.entrances.find((x) => x.kind === 'front') ?? b.entrances[0];
      if (!e) continue;
      const a = b.poly[e.edge], c = b.poly[(e.edge + 1) % b.poly.length];
      this.houses.push({ b, door: [a[0] + (c[0] - a[0]) * e.t, a[1] + (c[1] - a[1]) * e.t] });
    }
  }

  /** Is this car being parked right now (no other AI should touch it)? */
  busy(e: Entity): boolean {
    return this.moves.has(e);
  }

  /**
   * Tries to send a traffic car into a free bay near its route. `stopAt(p, cb)` asks the traffic AI
   * to pull up at p; `handOff` takes the car from the traffic AI once stopped; `done` runs when the
   * car stands in its bay with the engine off. False when there is no bay to go to.
   */
  offer(e: Entity, stopAt: (p: Vec, cb: (st: 'stopped' | 'missed') => void) => boolean, handOff: () => void, resume: () => void, done: (e: Entity) => void): boolean {
    const t = this.game.ecs.get(e, 'transform');
    if (!t) return false;
    const here: Vec = [t.x, t.y];
    const list = this.near(here, 110).filter((b) => b.heldT <= 0 && dist(b.p, here) > 25).sort((x, y) => dist(x.p, here) - dist(y.p, here));
    let tries = 0;
    for (const bay of list) {
      if (++tries > 40) break;
      if (bay.plan === undefined) bay.plan = this.planFor(bay);
      const P = bay.plan;
      if (!P || this.occupied(bay)) continue;
      const ok = stopAt(P.stop, (st) => {
        if (st !== 'stopped' || !this.game.ecs.has(e, 'vehicle')) {
          bay.heldT = 0;
          return;
        }
        // last look: the way in is clear (walls, trees, a car that got there first)
        if (this.occupied(bay) || !this.clear(e, [[t.x, t.y], P.a, bay.p])) {
          bay.heldT = 0;
          bay.plan = null;
          resume();
          return;
        }
        handOff();
        const v = this.game.ecs.get(e, 'vehicle')!;
        v.ai = true;
        v.indicator = 'right';
        this.moves.set(e, { e, bay, i: 0, t: 0, stopT: 0, done });
      });
      if (!ok) continue;
      bay.heldT = 60;
      return true;
    }
    return false;
  }

  /** The nearest door within reach of a bay (the house it belongs to, the shop it serves). */
  doorNear(p: Vec, maxD = 45): Vec | null {
    let best: Vec | null = null, bd = maxD;
    for (const h of this.houses) {
      const d = Math.abs(h.door[0] - p[0]) + Math.abs(h.door[1] - p[1]);
      if (d > bd * 1.5) continue;
      const dd = dist(h.door, p);
      if (dd < bd) (bd = dd), (best = h.door);
    }
    return best;
  }

  update(dt: number): void {
    for (const s of this.grid.values()) for (const b of s) if (b.heldT > 0) b.heldT -= dt;
    const { ecs } = this.game;
    for (const m of [...this.moves.values()]) {
      const v = ecs.get(m.e, 'vehicle');
      const body = ecs.get(m.e, 'body');
      if (!v || !body || v.driver === null || this.game.vehicles!.boarding.vehicle === m.e) {
        if (v) v.ai = false;
        this.moves.delete(m.e);
        continue;
      }
      m.t += dt;
      const pos = body.getPosition(), ang = body.getAngle();
      const p: Vec = [pos.x, pos.y];
      const fwd: Vec = [Math.cos(ang), Math.sin(ang)];
      const P = m.bay.plan!;
      const c = v.controls;
      const speed = v.sim.vLong;
      // first to the spot in front of the bay, then straight in
      if (m.i === 0 && (dist(p, P.a) < 2.4 || (P.a[0] - p[0]) * fwd[0] + (P.a[1] - p[1]) * fwd[1] < 0.5)) m.i = 1;
      const toBay = (m.bay.p[0] - p[0]) * P.dir[0] + (m.bay.p[1] - p[1]) * P.dir[1];
      const arrived = m.i === 1 && (toBay < 0.25 || dist(p, m.bay.p) < 0.5);
      // (gave up short of the bay, still on the road: drive on with the traffic rather than park in a lane)
      if (!arrived && m.t > 18 && dist(p, m.bay.p) > 3 && v.driver !== null && v.driver !== undefined) {
        const drv = v.driver;
        v.ai = false;
        v.indicator = 'off';
        v.driver = null;
        v.occupants.delete(drv);
        if (this.game.traffic?.adopt(m.e, drv)) {
          this.moves.delete(m.e);
          m.bay.heldT = 0;
          continue;
        }
        v.driver = drv;
        v.occupants.add(drv);
        v.ai = true;
      }
      if (arrived || m.t > 18) {
        c.throttle = 0;
        c.steer = 0;
        c.brake = 1;
        c.handbrake = true;
        if (Math.abs(speed) < 0.2) m.stopT += dt;
        if (m.stopT > 0.4) {
          v.ai = false;
          v.sim.engineOn = false;
          v.indicator = 'off';
          this.moves.delete(m.e);
          m.bay.heldT = 0;
          m.done(m.e);
        }
        continue;
      }
      // aim the front axle at a point a little past the target, along the way in
      const tgt: Vec = m.i === 0 ? P.a : [m.bay.p[0] + P.dir[0] * 2.5, m.bay.p[1] + P.dir[1] * 2.5];
      const fa = v.model.axles.front;
      const front: Vec = [p[0] + fwd[0] * fa, p[1] + fwd[1] * fa];
      const dx = tgt[0] - front[0], dy = tgt[1] - front[1];
      const lx = dx * fwd[0] + dy * fwd[1], ly = -dx * fwd[1] + dy * fwd[0];
      c.steer = Math.max(-1, Math.min(1, (Math.atan2(ly, Math.max(0.5, lx)) * 1.2) / v.model.handling.steerLock));
      const vT = m.i === 0 ? 3 : Math.max(0.7, Math.min(2.2, toBay * 0.7));
      const err = vT - speed;
      c.throttle = err > 0 ? Math.min(0.6, 0.1 + err * 0.35) : 0;
      c.brake = err < -0.3 ? Math.min(1, -err * 0.4) : 0;
      c.handbrake = false;
    }
  }

  // --- bays -------------------------------------------------------------------------------------

  private near(p: Vec, r: number): Bay[] {
    const out: Bay[] = [];
    const n = Math.ceil(r / CELL), cx = Math.floor(p[0] / CELL), cy = Math.floor(p[1] / CELL);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const b of this.grid.get(`${cx + i},${cy + j}`) ?? []) if (dist(b.p, p) < r) out.push(b);
    return out;
  }

  /** How to get into a bay from the nearest kerb lane: nose first, whichever way faces the road. */
  private planFor(bay: Bay): Plan | null {
    const f: Vec = [Math.cos(bay.rot), Math.sin(bay.rot)];
    let best: Plan | null = null, bestD = Infinity;
    for (const dir of [f, [-f[0], -f[1]] as Vec]) {
      const a: Vec = [bay.p[0] - dir[0] * 6.5, bay.p[1] - dir[1] * 6.5];
      const n = this.graph.nearest(a, undefined, 22, 0);
      if (!n || n.lane.index !== n.lane.count - 1) continue;
      // pull up a few metres short of the turn-in, in the lane's run (not at a junction)
      const s = n.s - 5;
      if (s < 10 || s > n.lane.line.length - (n.lane.stopBeforeEnd ?? 0) - 8) continue;
      // the bay must be on the kerb side of the lane (its right, as traffic drives)
      const { p: q, t } = n.lane.line.at(n.s);
      if ((a[0] - q[0]) * -t[1] + (a[1] - q[1]) * t[0] < 1) continue;
      // no turning back on itself: from the kerb the way in bends at most a little past square
      const stop = n.lane.line.at(s).p;
      const ux = a[0] - stop[0], uy = a[1] - stop[1], uL = Math.hypot(ux, uy) || 1;
      if ((ux * dir[0] + uy * dir[1]) / uL < -0.15) continue;
      if (n.d < bestD) (bestD = n.d), (best = { lane: n.lane, stop, a, dir });
    }
    return best;
  }

  private occupied(bay: Bay): boolean {
    const { ecs } = this.game;
    for (const e of ecs.query('vehicle', 'transform')) {
      const t = ecs.req(e, 'transform');
      if (Math.abs(t.x - bay.p[0]) < 3 && Math.abs(t.y - bay.p[1]) < 3) return true;
    }
    return false;
  }

  /** Nothing solid along the path (three rays, the car's width apart), other than the car itself. */
  private clear(self: Entity, pts: Vec[]): boolean {
    const world = this.game.physics.world;
    let hit = false;
    for (let k = 1; k < pts.length && !hit; k++) {
      const a = pts[k - 1], b = pts[k];
      const L = dist(a, b) || 1;
      const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
      for (const o of [-1, 0, 1]) {
        const p1 = { x: a[0] + nx * o, y: a[1] + ny * o }, p2 = { x: b[0] + nx * o, y: b[1] + ny * o };
        world.rayCast(p1 as never, p2 as never, (f) => {
          if (f.isSensor()) return -1;
          const ud = f.getBody().getUserData() as { kind?: string; entity?: Entity } | undefined;
          if (ud?.entity === self || ud?.kind === 'npc' || ud?.kind === 'player' || ud?.kind === 'door') return -1;
          hit = true;
          return 0;
        });
        if (hit) break;
      }
    }
    return !hit;
  }
}
