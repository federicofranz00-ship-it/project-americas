import type { Game } from '../game/Game';
import { Levels } from '../game/levels';
import type { Entity } from '../engine/ecs';
import type { BusStop, Connector, Lane, NodeGeom } from '../map/build';
import { Polyline, dist, hashStr, lineX, rng } from '../map/geom';
import type { Vec } from '../map/types';
import { spawnVehicle, toWorld, type Vehicle } from '../vehicles/vehicle';
import { spawnNpc, seatNpc, unseatNpc } from '../game/npc';
import { makeStorage } from '../inventory/storage';
import { RoadGraph } from './graph';
import { Signals } from './signals';
import { Parking } from './parking';

/**
 * Traffic AI. Cars live in a bubble around the player: they are spawned out of sight on random
 * lanes, follow the lane graph (pure-pursuit steering over the lane and turn-connector lines),
 * keep their distance, obey lights, stop signs and yields, change lanes, pass parked cars, and
 * react to the player (honk, swerve, road rage, flee) and to crashes. Buses call at bus stops.
 */

/** Cars in the bubble at density 1. */
const BASE_CARS = 28;
const BUBBLE_R = 135;
const DESPAWN_R = 155;
/** Comfortable braking used to plan stops (m/s²). */
const ACC = 3.4;
/** Lateral acceleration allowed in curves (m/s²). */
const LAT = 3.2;
const STEP = 1.5;

type Mood = 'drive' | 'stunned' | 'rage' | 'flee';

interface Seg {
  line: Polyline;
  lane?: Lane;
  conn?: Connector;
}

interface Leader {
  gap: number;
  v: number;
  e?: Entity;
  ped: boolean;
  player: boolean;
  agent: boolean;
}

interface Agent {
  e: Entity;
  v: Vehicle;
  path: Seg[];
  s: number;
  dev: number;
  next: Connector | null;
  mood: Mood;
  moodT: number;
  /** 0 calm .. 1 hot-headed. */
  aggr: number;
  cruise: number;
  committed: boolean;
  stopDone: boolean;
  waitT: number;
  honkT: number;
  stuckT: number;
  revT: number;
  /** Back-ups in a row that did not free the car (it gives up after a few). */
  revN: number;
  thinkT: number;
  vT: number;
  leader: Leader | null;
  /** Seconds the leader has been standing still. */
  blockedT: number;
  /** Lateral offset from the lane (negative = left), used to pass parked cars and to swerve. */
  off: number;
  offGoal: number;
  passE?: Entity;
  passT: number;
  changeT: number;
  changeCool: number;
  swerveT: number;
  swerving: boolean;
  rageNear: number;
  honkReq: boolean;
  bus?: { dwell: number; served: Set<string> };
  /** Pull over at the kerb at `s` on lane `lane` (taxi fares, drop-offs, parking). */
  pull?: Pull;
  lastS: number;
}

interface Pull {
  lane: string;
  s: number;
  state: 'go' | 'stopped';
  cb: (st: 'stopped' | 'missed') => void;
}

export interface TrafficStats {
  cars: number;
  target: number;
}

export class Traffic {
  readonly graph: RoadGraph;
  /** Lanes closed by the police (roadblocks): traffic turns elsewhere when it can. */
  readonly closed = new Set<string>();
  readonly signals: Signals;
  /** Cars turning into car parks and driveways. */
  readonly parking: Parking;
  readonly agents = new Map<Entity, Agent>();
  /** Traffic density: 0 = none, 1 = normal, 2 = heavy. */
  density = Number(localStorage.getItem('ps.density') ?? '1');
  private conflicts = new Map<string, boolean>();
  private stops = new Map<string, BusStop[]>();
  private spawnT = 0;
  private peds = new Set<Entity>();
  private weights: [string, number][];
  private wsum: number;
  private playerHornT = 0;
  /** A bus has just come to a halt at a stop (pedestrians board and alight). */
  onBusStop: ((stop: BusStop, bus: Entity) => void) | null = null;

  constructor(private game: Game) {
    const geo = game.map!.geo;
    this.graph = new RoadGraph(geo);
    this.signals = new Signals(geo);
    this.parking = new Parking(game, this.graph);
    for (const b of geo.busStops) {
      let a = this.stops.get(b.lane);
      if (!a) this.stops.set(b.lane, (a = []));
      a.push(b);
    }
    const W: Record<string, number> = {
      // everyday cars most of the time, premium now and then, supercars rarely
      corolla: 10, civic: 10, versa: 8, elantra: 8, rio: 7, malibu: 7, mirage: 6, bmw330i: 4, bmwx3: 4, charger: 4,
      cayenne: 2.5, sclass: 2, p911: 1.2, huracan: 0.5, sf90: 0.4, taxi: 7, van: 5, boxtruck: 3, moto: 3, scooter: 3,
    };
    const models = game.vehicles!.models;
    this.weights = Object.entries(W).filter(([id]) => models.has(id));
    this.wsum = this.weights.reduce((s, [, w]) => s + w, 0);
    game.vehicles!.onHit = (e, other, dv) => this.onHit(e, other, dv);
    game.vehicles!.addKerbSlots(this.kerbStalls());
  }

  setDensity(d: number): void {
    this.density = d;
    localStorage.setItem('ps.density', String(d));
  }

  get stats(): TrafficStats {
    return { cars: this.agents.size, target: Math.round(BASE_CARS * this.density) };
  }

  // --- parked cars --------------------------------------------------------------------------

  /** Kerbside stalls on the outer lane of multi-lane streets (mid-block only). */
  private kerbStalls(): { id: string; x: number; y: number; rot: number }[] {
    const out: { id: string; x: number; y: number; rot: number }[] = [];
    const geo = this.game.map!.geo;
    for (const l of this.graph.lanes) {
      if (l.count < 2 || l.index !== l.count - 1 || l.line.length < 60) continue;
      const road = geo.roads.get(l.road)?.road;
      if (!road || road.kind !== 'street') continue;
      const stops = this.stops.get(l.id) ?? [];
      for (let s = 16; s < l.line.length - 34; s += 6.6) {
        if (stops.some((b) => Math.abs(b.s - s) < 16)) continue;
        if ((hashStr(`${l.id}@${Math.round(s)}`) % 100) / 100 > 0.42) continue;
        const { p, t } = l.line.at(s);
        out.push({ id: `kerb:${l.id}:${Math.round(s)}`, x: p[0] - t[1] * 0.35, y: p[1] + t[0] * 0.35, rot: Math.atan2(t[1], t[0]) });
      }
    }
    return out;
  }

  // --- spawning ------------------------------------------------------------------------------

  private pickModel(r: number): string {
    let x = r * this.wsum;
    for (const [id, w] of this.weights) if ((x -= w) <= 0) return id;
    return 'corolla';
  }

  private spawnBubble(px: number, py: number, first: boolean): void {
    const target = Math.round(BASE_CARS * this.density);
    if (this.agents.size >= target) return;
    const view = this.game.camera.viewRect(6);
    const lanes = this.graph.lanesNear([px, py], BUBBLE_R);
    const buses = [...this.agents.values()].filter((a) => a.bus).length;
    for (let tries = 0; tries < (first ? 300 : 16) && this.agents.size < target; tries++) {
      const lane = lanes[Math.floor(Math.random() * lanes.length)];
      if (!lane || lane.line.length < 20 || this.closed.has(lane.id)) continue;
      const s = 6 + Math.random() * (lane.line.length - 6 - (lane.stopBeforeEnd ?? 0) - 10);
      if (s < 6) continue;
      const { p, t } = lane.line.at(s);
      const d = Math.hypot(p[0] - px, p[1] - py);
      if (d > BUBBLE_R || d < (first ? 25 : 60)) continue;
      if (p[0] > view.x0 && p[0] < view.x1 && p[1] > view.y0 && p[1] < view.y1) continue;
      if (this.game.vehicles!.vehicleNear(p[0], p[1], 11).length) continue;
      const wantBus = this.game.vehicles!.models.has('bus') && buses < Math.max(1, Math.round(2 * this.density)) && this.stops.has(lane.id) && Math.random() < 0.5;
      const id = wantBus ? 'bus' : this.pickModel(Math.random());
      this.spawnCar(id, lane, s, t);
    }
  }

  private spawnCar(id: string, lane: Lane, s: number, t: Vec): Agent {
    const game = this.game;
    const model = game.vehicles!.model(id);
    const { p } = lane.line.at(s);
    const angle = Math.atan2(t[1], t[0]);
    const e = spawnVehicle(game, model, p[0], p[1], angle, { engineOn: true });
    game.levels.set(e, Levels.ofLane(lane, s));
    const v = game.ecs.req(e, 'vehicle');
    v.ai = true;
    v.storage = makeStorage(model, rng(hashStr(`tr${e}`)));
    const npc = spawnNpc(game, p[0], p[1], Math.random());
    seatNpc(game, npc);
    v.driver = npc;
    v.occupants.add(npc);
    const sp = lane.speed * 0.7;
    game.ecs.req(e, 'body').setLinearVelocity({ x: t[0] * sp, y: t[1] * sp });
    const a = this.makeAgent(e, v, lane, s, sp);
    if (id === 'bus') (a.bus = { dwell: 0, served: new Set() }), (a.cruise = 0.85);
    return a;
  }

  private makeAgent(e: Entity, v: Vehicle, lane: Lane, s: number, sp: number): Agent {
    const aggr = Math.random() ** 1.6;
    const a: Agent = {
      e, v, path: [{ line: lane.line, lane }], s, dev: 0, next: null, mood: 'drive', moodT: 0, aggr,
      cruise: 0.88 + Math.random() * 0.17 + aggr * 0.1, committed: false, stopDone: false, waitT: 0, honkT: 0, stuckT: 0,
      revT: 0, revN: 0, thinkT: Math.random() * 0.1, vT: sp, leader: null, blockedT: 0, off: 0, offGoal: 0, passT: 0, changeT: 0,
      changeCool: 0, swerveT: 0, swerving: false, rageNear: 0, honkReq: false, lastS: s,
    };
    this.plan(a);
    this.agents.set(e, a);
    return a;
  }

  // --- hooks for pedestrians -------------------------------------------------------------------

  /** A pedestrian has got into a parked car and drives it off: it joins the traffic. */
  adopt(e: Entity, driver: Entity): boolean {
    const { ecs } = this.game;
    const v = ecs.get(e, 'vehicle');
    const body = ecs.get(e, 'body');
    if (!v || !body || this.agents.has(e)) return false;
    const pos = body.getPosition();
    const ang = body.getAngle();
    const n = this.graph.nearest([pos.x, pos.y], ang, 6);
    if (!n) return false;
    const t = n.lane.line.at(n.s).t;
    if (Math.cos(ang) * t[0] + Math.sin(ang) * t[1] < 0.3) return false;
    v.ai = true;
    v.sim.engineOn = true;
    v.driver = driver;
    v.occupants.add(driver);
    seatNpc(this.game, driver);
    const a = this.makeAgent(e, v, n.lane, n.s, 0);
    a.v.indicator = 'left';
    a.changeT = 2;
    return true;
  }

  /** Is this a traffic car (driven by the AI)? */
  driving(e: Entity): boolean {
    return this.agents.has(e);
  }

  /** Traffic cars within r of p (optionally one model only). */
  near(p: Vec, r: number, model?: string): Entity[] {
    const out: Entity[] = [];
    for (const a of this.agents.values()) {
      if (model && a.v.model.id !== model) continue;
      const t = this.game.ecs.get(a.e, 'transform');
      if (t && Math.hypot(t.x - p[0], t.y - p[1]) < r) out.push(a.e);
    }
    return out;
  }

  /**
   * Asks a traffic car to pull up at the kerb beside point p (within ~3.5 m of its kerb lane,
   * ahead of it). The callback says when it has stopped, or that it could not.
   */
  requestStop(e: Entity, p: Vec, cb: (st: 'stopped' | 'missed') => void, minAhead = 14): boolean {
    const a = this.agents.get(e);
    if (!a || a.pull || a.bus || a.mood !== 'drive') return false;
    for (let i = 0; i < a.path.length; i++) {
      const l = a.path[i].lane;
      if (!l || l.index !== l.count - 1) continue;
      const pr = l.line.project(p);
      if (pr.d > 3.8 || pr.s < 8 || pr.s > l.line.length - (l.stopBeforeEnd ?? 0) - 6) continue;
      if (i === 0 && pr.s - a.s < minAhead) continue;
      a.pull = { lane: l.id, s: pr.s, state: 'go', cb };
      return true;
    }
    return false;
  }

  /** Where a traffic car could pull over ahead of itself (for drop-offs and parking). */
  kerbAhead(e: Entity, ahead = 28): Vec | null {
    const a = this.agents.get(e);
    if (!a || a.pull || a.bus || a.mood !== 'drive') return null;
    const l = a.path[0].lane;
    if (!l || l.index !== l.count - 1) return null;
    const s = a.s + ahead;
    if (s > l.line.length - (l.stopBeforeEnd ?? 0) - 10) return null;
    const { p, t } = l.line.at(s);
    return [p[0] - t[1] * 1.6, p[1] + t[0] * 1.6];
  }

  /** The car stopped for a pull-over drives on. */
  resume(e: Entity): void {
    const a = this.agents.get(e);
    if (!a?.pull) return;
    a.pull = undefined;
    a.offGoal = 0;
    a.v.indicator = 'left';
    a.changeT = 1.5;
  }

  /** The AI lets go of a car stopped at the kerb, so something else can drive it (into a bay). */
  handOff(e: Entity): void {
    const a = this.agents.get(e);
    if (!a) return;
    a.pull = undefined;
    this.release(a);
  }

  /** The AI lets go of a car whose driver has left it parked. */
  park(e: Entity): void {
    const a = this.agents.get(e);
    if (a) this.release(a);
    const v = this.game.ecs.get(e, 'vehicle');
    if (v) (v.sim.engineOn = false), (v.indicator = 'off');
  }

  private pullOver(a: Agent, lane: Lane, v: number): number {
    const P = a.pull!;
    if (P.state === 'stopped') {
      a.v.indicator = 'right';
      return 0;
    }
    if (lane.id !== P.lane) {
      if (!a.path.some((x) => x.lane?.id === P.lane)) {
        a.pull = undefined;
        P.cb('missed');
      }
      return Infinity;
    }
    const d = P.s - a.s;
    if (d < -3) {
      a.pull = undefined;
      a.offGoal = 0;
      P.cb('missed');
      return Infinity;
    }
    if (d < 40) {
      a.v.indicator = 'right';
      if (!a.passE) a.offGoal = 0.5;
    }
    if (d < 1.4 && v < 0.4) {
      P.state = 'stopped';
      P.cb('stopped');
      return 0;
    }
    return d < 40 ? stopSpeed(d + 0.6) : Infinity;
  }

  /** Stops driving a car (carjacked, wrecked, driver gone): it becomes an ordinary car. */
  /** The driver of a traffic car was killed: the car is nobody's now and rolls to a stop. */
  driverLost(e: Entity): void {
    const a = this.agents.get(e);
    if (a) this.release(a);
    const v = this.game.ecs.get(e, 'vehicle');
    if (v) {
      v.controls.throttle = 0;
      v.controls.brake = 0;
      v.ai = false;
    }
  }

  private release(a: Agent): void {
    this.agents.delete(a.e);
    this.dropPull(a);
    if (this.game.ecs.has(a.e, 'vehicle')) {
      a.v.ai = false;
      a.v.indicator = a.v.driver === null ? 'off' : a.v.indicator;
      a.v.horn = false;
    }
  }

  private dropPull(a: Agent): void {
    if (!a.pull) return;
    const cb = a.pull.cb;
    a.pull = undefined;
    cb('missed');
  }

  private despawn(a: Agent): void {
    this.agents.delete(a.e);
    this.dropPull(a);
    this.game.vehicles!.despawn(a.e);
  }

  // --- route planning --------------------------------------------------------------------------

  /** Picks the turn at the end of the current lane and lays out the path through the junction. */
  private plan(a: Agent, onlyThisLane = false): void {
    const lane = a.path[0].lane!;
    let opts = onlyThisLane || lane.line.length - a.s < 25 ? (this.game.map!.geo.lanes.next.get(lane.id) ?? []) : this.graph.exits(lane);
    if (!opts.length) opts = this.graph.exits(lane);
    // roads the police have closed: any other way will do (a U-turn too)
    if (this.closed.size && opts.some((c) => this.closed.has(c.to))) {
      const open = opts.filter((c) => !this.closed.has(c.to));
      if (open.length) opts = open;
    }
    a.path.length = 1;
    a.next = null;
    if (!opts.length) return;
    const pp = this.playerPos();
    let best: Connector | null = null;
    let bestW = -Infinity;
    for (const c of opts) {
      let w = c.turn === 'straight' || c.turn === 'ring' ? 3 : c.turn === 'uturn' ? 0.08 : c.turn === 'exit' || c.turn === 'enter' ? 2 : 1.4;
      if (a.bus && c.turn !== 'straight') w *= 0.5;
      if (c.from !== lane.id) w *= 0.6;
      let score = Math.log(w) - Math.log(-Math.log(Math.random() + 1e-9)); // Gumbel: weighted random pick
      if (a.mood === 'flee' && pp) {
        const end = c.line.pts[c.line.pts.length - 1];
        score += (dist(end, pp) - dist(c.line.pts[0], pp)) * 0.4;
      }
      if (score > bestW) (bestW = score), (best = c);
    }
    a.next = best!;
    a.path.push({ line: best!.line, conn: best! });
    const to = this.graph.lane(best!.to);
    if (to) a.path.push({ line: to.line, lane: to });
  }

  /** Re-attaches a car that was knocked off its path to the nearest lane going its way. */
  private snap(a: Agent, p: Vec, angle: number): boolean {
    const n = this.graph.nearest(p, angle, 9, this.game.levels.of(a.e));
    if (!n) return false;
    const t = n.lane.line.at(n.s).t;
    if (Math.cos(angle) * t[0] + Math.sin(angle) * t[1] < 0.2) return false;
    a.path = [{ line: n.lane.line, lane: n.lane }];
    a.s = n.s;
    a.committed = false;
    a.stopDone = false;
    a.off = a.offGoal = 0;
    this.plan(a);
    return true;
  }

  // --- geometry helpers ----------------------------------------------------------------------

  /** Point and direction `ds` metres along the agent's path from its current position. */
  private along(a: Agent, ds: number, withOff = true): { p: Vec; t: Vec } {
    let x = a.s + ds;
    let i = 0;
    while (i < a.path.length - 1 && x > a.path[i].line.length) x -= a.path[i++].line.length;
    const r = a.path[i].line.at(x);
    if (!withOff || Math.abs(a.off) < 0.01) return r;
    return { p: [r.p[0] - r.t[1] * a.off, r.p[1] + r.t[0] * a.off], t: r.t };
  }

  private curv(a: Agent, d: number): number {
    const p = this.along(a, d - 2, false).t, q = this.along(a, d + 2, false).t;
    return Math.abs(Math.atan2(p[0] * q[1] - p[1] * q[0], p[0] * q[0] + p[1] * q[1])) / 4;
  }

  private conflict(c1: Connector, c2: Connector): boolean {
    if (c1 === c2 || c1.from === c2.from) return false;
    if (c1.to === c2.to) return true;
    const k = c1.id < c2.id ? `${c1.id}|${c2.id}` : `${c2.id}|${c1.id}`;
    let r = this.conflicts.get(k);
    if (r === undefined) {
      r = false;
      const A = c1.line.pts, B = c2.line.pts;
      outer: for (let i = 1; i < A.length; i++)
        for (let j = 1; j < B.length; j++) {
          const x = lineX(A[i - 1], [A[i][0] - A[i - 1][0], A[i][1] - A[i - 1][1]], B[j - 1], [B[j][0] - B[j - 1][0], B[j][1] - B[j - 1][1]]);
          if (x && x.t >= 0 && x.t <= 1 && x.u >= 0 && x.u <= 1) {
            r = true;
            break outer;
          }
        }
      this.conflicts.set(k, r);
    }
    return r;
  }

  private playerPos(): Vec | null {
    const p = this.game.ecs.query('player', 'transform')[0];
    if (p === undefined) return null;
    const t = this.game.ecs.req(p, 'transform');
    return [t.x, t.y];
  }

  // --- the per-step update -----------------------------------------------------------------------

  fixed(dt: number): void {
    const { ecs } = this.game;
    this.signals.update(dt);
    this.parking.update(dt);
    const pp = this.playerPos();
    if (!pp) return;
    const bd = this.game.vehicles!.boarding;
    const pv = bd.driving ? bd.vehicle : null;

    // player's horn: drivers ahead honk back or get out of the way
    this.playerHornT -= dt;
    if (pv !== null && ecs.get(pv, 'vehicle')?.horn && this.playerHornT <= 0) {
      this.playerHornT = 1.2;
      for (const a of this.agents.values()) {
        if (a.leader?.player) continue;
        const t = ecs.req(a.e, 'transform');
        if (Math.hypot(t.x - pp[0], t.y - pp[1]) < 14 && Math.random() < 0.3 + a.aggr * 0.5) (a.honkReq = true), (a.honkT = Math.min(a.honkT, 0.3 + Math.random() * 0.4));
      }
    }

    for (const a of [...this.agents.values()]) {
      if (!ecs.has(a.e, 'vehicle') || !ecs.has(a.e, 'body')) {
        this.agents.delete(a.e);
        continue;
      }
      if (a.v.driver === null || bd.vehicle === a.e || a.v.burnt) {
        this.release(a);
        continue;
      }
      this.step(a, dt, pp, pv);
    }

    // bubble upkeep
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      const first = this.spawnT < -100;
      this.spawnT = 0.3;
      const view = this.game.camera.viewRect(4);
      for (const a of [...this.agents.values()]) {
        const t = ecs.req(a.e, 'transform');
        const d = Math.hypot(t.x - pp[0], t.y - pp[1]);
        const seen = t.x > view.x0 && t.x < view.x1 && t.y > view.y0 && t.y < view.y1;
        if (seen) continue;
        // waiting at a police roadblock, out of sight: gone (turned round somewhere off screen)
        const shut = this.closed.size > 0 && a.blockedT > 10 && !!a.path[0]?.lane && this.closed.has(a.path[0].lane.id);
        if (d > DESPAWN_R || shut || ((a.stuckT > 25 || a.revN > 3) && d > 35) || this.agents.size > Math.round(BASE_CARS * this.density) + 4) this.despawn(a);
      }
      for (const n of [...this.peds]) {
        const t = ecs.get(n, 'transform');
        if (!t) this.peds.delete(n);
        else if (Math.hypot(t.x - pp[0], t.y - pp[1]) > DESPAWN_R && ecs.get(n, 'npc')?.mode !== 'seated') {
          ecs.destroy(n);
          this.peds.delete(n);
        }
      }
      this.spawnBubble(pp[0], pp[1], first);
    }
  }

  /** Called once after the map and vehicles load, to fill the bubble at once. */
  prime(): void {
    this.spawnT = -1000;
  }

  private step(a: Agent, dt: number, pp: Vec, pv: Entity | null): void {
    const { ecs } = this.game;
    const body = ecs.req(a.e, 'body');
    const pos = body.getPosition();
    const p: Vec = [pos.x, pos.y];
    const ang = body.getAngle();

    // where on the path are we?
    let seg = a.path[0];
    let pr = seg.line.project(p);
    let guard = 0;
    while (pr.s >= seg.line.length - 0.05 && a.path.length > 1 && guard++ < 4) {
      this.advance(a);
      seg = a.path[0];
      pr = seg.line.project(p);
    }
    a.s = pr.s;
    a.dev = pr.d;
    if (a.dev > 5 && a.mood !== 'rage' && !this.snap(a, p, ang)) a.stuckT += dt * 3;

    a.moodT -= dt;
    if (a.moodT <= 0 && a.mood !== 'drive') {
      if (a.mood === 'rage' && !this.snap(a, p, ang)) a.stuckT += 5;
      a.mood = 'drive';
      a.v.indicator = 'off';
    }
    // road rage: once the player is on foot or has stopped close by, get out and have a word
    if (a.mood === 'rage') {
      const d = dist(p, pp);
      const still = pv === null || Math.hypot(ecs.req(pv, 'body').getLinearVelocity().x, ecs.req(pv, 'body').getLinearVelocity().y) < 1.2;
      a.rageNear = still && d < (pv === null ? 22 : 10) ? a.rageNear + dt : 0;
      if (a.rageNear > 1.2 && Math.abs(a.v.sim.vLong) < 2) {
        this.bail(a, 'confront');
        return;
      }
    }
    a.changeT -= dt;
    a.changeCool -= dt;
    a.swerveT -= dt;
    a.thinkT -= dt;
    if (a.thinkT <= 0) {
      a.thinkT = 0.1;
      this.think(a, p, ang, pp, pv);
    }
    this.drive(a, dt, p, ang, pp);
  }

  /** Moves on to the next piece of the path (lane -> connector -> lane). */
  private advance(a: Agent): void {
    const done = a.path.shift()!;
    a.stopDone = false;
    a.waitT = 0;
    if (done.lane) {
      a.committed = true;
    } else {
      a.committed = false;
      a.s = 0;
      this.plan(a);
      if (a.offGoal !== 0 && !a.passE) a.offGoal = 0;
    }
  }

  // --- perception and decisions (10 Hz) ----------------------------------------------------------

  private think(a: Agent, p: Vec, ang: number, pp: Vec, pv: Entity | null): void {
    const { ecs } = this.game;
    const m = a.v.model;
    const hl = m.length / 2;
    const v = Math.max(0, a.v.sim.vLong);
    const seg = a.path[0];
    const lane = seg.lane ?? a.path[1]?.lane;
    let vT = (lane?.speed ?? 10) * a.cruise;
    if (a.mood === 'flee') vT *= 1.5;
    if (a.mood === 'stunned') vT = 0;

    // curves ahead
    const look = Math.min(80, 14 + (v * v) / (2 * ACC));
    for (let d = 2; d < look; d += 3) {
      const k = this.curv(a, d);
      if (k < 0.004) continue;
      const vc = Math.sqrt((a.mood === 'flee' ? LAT * 1.6 : LAT) / k);
      vT = Math.min(vT, Math.sqrt(vc * vc + 2 * ACC * Math.max(0, d - hl)));
    }

    // whatever is in the way (applied after the junction rules, so vFree = speed without it)
    const L = this.leader(a, v, pp, pv);
    a.leader = L;
    a.blockedT = L && L.v < 0.4 && L.gap < 14 ? a.blockedT + 0.1 : 0;

    // junction ahead
    if (seg.lane) {
      const stopS = seg.lane.line.length - (seg.lane.stopBeforeEnd ?? 0);
      const dStop = stopS - (a.s + hl);
      if (!a.next) vT = Math.min(vT, stopSpeed(seg.lane.line.length - a.s - hl - 1.5));
      else if (!a.committed && dStop < 45) {
        const go = a.mood === 'flee' ? 'go' : this.gate(a, dStop, v);
        if (go === 'stop') vT = Math.min(vT, stopSpeed(dStop));
        else if (dStop < 2.5) a.committed = true;
      }
      // the lane the planned turn leaves from
      if (a.next && a.next.from !== seg.lane.id && a.changeCool <= 0) {
        const rem = seg.lane.line.length - a.s;
        const want = this.graph.lane(a.next.from)!;
        const step = want.index > seg.lane.index ? 1 : -1;
        const nb = this.graph.neighbour(seg.lane, step);
        if (rem < 14 || !nb) this.plan(a, true);
        else if (this.safeChange(a, nb, p, v)) this.changeLane(a, nb, p, step);
        else if (rem < 30) vT = Math.min(vT, Math.max(3, v - 1));
      }
      // turn signals
      if (a.mood === 'drive' && a.changeT <= 0) {
        const near = seg.lane.line.length - a.s < 38 && a.next;
        a.v.indicator = near && (a.next!.turn === 'left' || a.next!.turn === 'uturn') ? 'left' : near && (a.next!.turn === 'right' || a.next!.turn === 'exit') ? 'right' : 'off';
      }
      // buses: pull up at the stop
      if (a.bus) vT = Math.min(vT, this.busStop(a, seg.lane, v));
      if (a.pull) vT = Math.min(vT, this.pullOver(a, seg.lane, v));
    } else if (a.pull?.state === 'stopped') vT = 0;

    const vFree = vT;
    if (L) vT = Math.min(vT, follow(L.gap, L.v, v));

    // stuck behind something that is not going anywhere
    const la = L?.agent ? this.agents.get(L.e!) : undefined;
    const dead = !L?.agent || (la !== undefined && (la.stuckT > 6 || la.mood === 'stunned' || la.pull?.state === 'stopped' || (la.bus !== undefined && la.bus.dwell > 0)));
    if (L && !L.ped && vFree > 2 && a.blockedT > (L.player ? 4 : 2.2) && dead) this.getAround(a, L, p, v, seg.lane);
    if (a.passE !== undefined) {
      a.passT -= 0.1;
      const t = ecs.get(a.passE, 'transform');
      const behind = !t || this.alongOf(a, [t.x, t.y]) < -(a.v.model.length + 1.5);
      if (behind || a.passT <= 0) (a.passE = undefined), (a.offGoal = 0);
    }

    // honk at whoever holds us up
    const want =
      (L !== null && vFree > 2 && ((L.player && a.blockedT > 1.4) || (!L.agent && !L.ped && a.blockedT > 5))) ||
      (L !== null && L.ped && L.player && L.gap < 10 && a.blockedT > 0.6) ||
      a.mood === 'rage' ||
      (a.mood === 'flee' && Math.random() < 0.04);
    a.honkT -= 0.1;
    if ((want || a.honkReq) && a.honkT <= 0) {
      a.honkReq = false;
      const t = ecs.req(a.e, 'transform');
      const long = a.mood === 'rage' || Math.random() < a.aggr * 0.5;
      this.game.vehicles!.audio.honk(t.x, t.y, long ? 0.9 : 0.25, m.class === 'compact' || m.bike ? 1.25 : m.length > 7 ? 0.7 : 1);
      a.v.horn = true;
      setTimeout(() => (a.v.horn = false), long ? 900 : 250);
      a.honkT = (a.mood === 'rage' ? 1 : 3.5 - a.aggr * 2) + Math.random() * 2;
    }

    // the player's car coming at us: swerve and brake
    if (pv !== null && a.swerveT <= 0) {
      const pb = ecs.req(pv, 'body');
      const pvv = pb.getLinearVelocity();
      const body = ecs.req(a.e, 'body').getLinearVelocity();
      const rx = pp[0] - p[0], ry = pp[1] - p[1];
      const vx = pvv.x - body.x, vy = pvv.y - body.y;
      const vv = vx * vx + vy * vy;
      if (vv > 36) {
        const tc = -(rx * vx + ry * vy) / vv;
        const cx = rx + vx * tc, cy = ry + vy * tc;
        if (tc > 0 && tc < 1.3 && Math.hypot(cx, cy) < 2.6) {
          const side = -Math.sin(ang) * rx + Math.cos(ang) * ry; // player to our right if > 0
          a.offGoal = side > 0 ? -1.6 : 1.6;
          a.swerveT = 1.1;
          a.swerving = true;
          a.honkReq = true;
          a.honkT = Math.min(a.honkT, 0);
        }
      }
    }
    if (a.swerving && a.swerveT <= 0) {
      a.swerving = false;
      if (a.passE === undefined) a.offGoal = 0;
    }
    if (a.swerveT > 0) vT = Math.min(vT, v * 0.4);

    // stuck (wedged against a wall after a crash): back up a little
    if (a.vT > 2 && v < 0.4 && !(L && L.gap < 6)) a.stuckT += 0.1;
    else a.stuckT = Math.max(0, a.stuckT - 0.2);
    if (v > 3) a.revN = 0;
    if (a.stuckT > 4 && a.revT <= 0 && a.stuckT < 12) {
      // wedged for good after a few tries: wait with the hazards on, to be removed out of sight
      if (++a.revN > 3) (a.mood = 'stunned'), (a.moodT = 1e9);
      else a.revT = 1.4;
    }

    a.vT = Math.max(0, vT);
  }

  /** Distance of a point along the agent's current path, relative to the car (negative = behind). */
  private alongOf(a: Agent, q: Vec): number {
    const pr = a.path[0].line.project(q);
    return pr.s - a.s;
  }

  /** The nearest thing on the path ahead: cars (as three discs each), the player, people. */
  private leader(a: Agent, v: number, pp: Vec, pv: Entity | null): Leader | null {
    const { ecs } = this.game;
    const m = a.v.model;
    const hl = m.length / 2, hw = m.width / 2;
    const R = Math.max(16, Math.min(60, 10 + v * 2.6));
    const pts: Vec[] = [];
    const tans: Vec[] = [];
    // from the car's centre, so something already alongside (while passing) still counts
    for (let d = 0; d <= hl + R; d += STEP) {
      const r = this.along(a, d);
      pts.push(r.p);
      tans.push(r.t);
    }
    const me = pts[0];
    let best: Leader | null = null;
    const consider = (q: Vec[], r: number, vel: { x: number; y: number }, info: Omit<Leader, 'gap' | 'v'>) => {
      const lim = best ? (best.gap + hl) / STEP : pts.length;
      for (let i = 0; i < Math.min(pts.length, lim); i++) {
        const s = pts[i];
        for (const c of q) {
          const dx = c[0] - s[0], dy = c[1] - s[1];
          const rr = hw + r + 0.25;
          if (dx * dx + dy * dy < rr * rr) {
            const vAlong = vel.x * tans[i][0] + vel.y * tans[i][1];
            best = { gap: Math.max(0, i * STEP - hl), v: Math.max(0, vAlong), ...info };
            return;
          }
        }
      }
    };
    const myLevel = this.game.levels.of(a.e);
    for (const e of ecs.query('vehicle', 'transform', 'body')) {
      if (e === a.e || this.game.levels.of(e) !== myLevel) continue;
      const t = ecs.req(e, 'transform');
      const ov = ecs.req(e, 'vehicle');
      if (Math.hypot(t.x - me[0], t.y - me[1]) > R + ov.model.length) continue;
      const f: Vec = [Math.cos(t.angle), Math.sin(t.angle)];
      const k = Math.max(0, ov.model.length / 2 - ov.model.width / 2);
      const discs: Vec[] = [
        [t.x, t.y],
        [t.x + f[0] * k, t.y + f[1] * k],
        [t.x - f[0] * k, t.y - f[1] * k],
      ];
      consider(discs, ov.model.width / 2, ecs.req(e, 'body').getLinearVelocity(), { e, ped: false, player: e === pv, agent: this.agents.has(e) });
    }
    // people: the player on foot and pedestrians
    const pl0 = ecs.query('player', 'body')[0];
    if (pv === null && pl0 !== undefined && this.game.levels.of(pl0) === myLevel && Math.hypot(pp[0] - me[0], pp[1] - me[1]) < R + 2) {
      const pl = pl0;
      consider([pp], 0.45, ecs.req(pl, 'body').getLinearVelocity(), { e: pl, ped: true, player: true, agent: false });
    }
    for (const n of myLevel ? [] : ecs.query('npc', 'transform', 'body')) {
      if (ecs.req(n, 'npc').mode === 'seated') continue;
      const t = ecs.req(n, 'transform');
      if (Math.hypot(t.x - me[0], t.y - me[1]) > R + 2) continue;
      consider([[t.x, t.y]], 0.4, ecs.req(n, 'body').getLinearVelocity(), { e: n, ped: true, player: false, agent: false });
    }
    return best;
  }

  /** May we enter the junction? Signals, stop signs, yields and unprotected left turns. */
  private gate(a: Agent, dStop: number, v: number): 'go' | 'stop' {
    const r = this.rules(a, dStop, v);
    // even with right of way: don't drive into a car that is still crossing our path
    if (r === 'go' && dStop > 1 && this.occupied(a, a.next!)) return 'stop';
    return r;
  }

  private occupied(a: Agent, c: Connector): boolean {
    for (const b of this.agents.values()) {
      const bs = b.path[0];
      if (b === a || !bs.conn || bs.conn.node !== c.node) continue;
      if (this.conflict(c, bs.conn) && b.s < bs.conn.line.length - 2.5) return true;
    }
    return false;
  }

  private rules(a: Agent, dStop: number, v: number): 'go' | 'stop' {
    const c = a.next!;
    const lane = a.path[0].lane!;
    const ng = this.game.map!.geo.nodes.get(c.node)!;
    if (ng.control === 'signal' && this.signals.has(c.node)) {
      const g = this.signals.go(c);
      if (g === 'stop') return 'stop';
      if (g === 'yellow') return dStop > (v * v) / (2 * ACC) + 1.5 ? 'stop' : 'go';
      if (g === 'yield') return dStop > 8 || this.clear(a, c, ng) ? 'go' : 'stop';
      return 'go';
    }
    if (ng.mustStop.has(lane.endKey)) {
      if (!a.stopDone) {
        if (dStop < 3 && v < 0.5) {
          a.waitT += 0.1;
          if (a.waitT > 0.7) a.stopDone = true;
        }
        return 'stop';
      }
      a.waitT += 0.1;
      return this.clear(a, c, ng) || a.waitT > 9 ? 'go' : 'stop';
    }
    const yields = ng.mustYield.has(lane.endKey) || c.turn === 'enter' || ((c.turn === 'left' || c.turn === 'uturn') && ng.ends.length >= 3);
    if (yields && dStop < 12) {
      if (v < 0.5) a.waitT += 0.1;
      return this.clear(a, c, ng) || a.waitT > 10 ? 'go' : 'stop';
    }
    return 'go';
  }

  /** Is the junction clear for connector c? Checks cars in it and cars with right of way. */
  private clear(a: Agent, c: Connector, ng: NodeGeom): boolean {
    const { ecs } = this.game;
    for (const b of this.agents.values()) {
      if (b === a) continue;
      const bs = b.path[0];
      if (bs.conn && bs.conn.node === c.node) {
        if (this.conflict(c, bs.conn) && b.s < bs.conn.line.length - 2.5) return false;
        continue;
      }
      if (!bs.lane || !b.next || b.next.node !== c.node || !this.conflict(c, b.next)) continue;
      const dB = bs.lane.line.length - (bs.lane.stopBeforeEnd ?? 0) - (b.s + b.v.model.length / 2);
      const vb = Math.max(0, b.v.sim.vLong);
      if (dB > vb * 6 + 12) continue;
      // all-way stop: whoever stopped first goes first
      if (ng.mustStop.has(bs.lane.endKey)) {
        if (b.stopDone && b.waitT > a.waitT) return false;
        continue;
      }
      if (b.committed) return false;
      let priority = !ng.mustYield.has(bs.lane.endKey) && b.next.turn !== 'enter';
      if (ng.control === 'signal' && this.signals.has(c.node)) {
        const g = this.signals.go(b.next);
        priority = g === 'go' || g === 'yellow';
      } else if ((b.next.turn === 'left' || b.next.turn === 'uturn') && ng.ends.length >= 3 && a.next?.turn !== 'left') priority = false;
      if (priority && vb > 1 && dB / vb < 5.5) return false;
    }
    // the player's car bearing down on the junction
    const bd = this.game.vehicles!.boarding;
    if (bd.driving && bd.vehicle !== null) {
      const pb = ecs.req(bd.vehicle, 'body');
      const pp = pb.getPosition(), pvel = pb.getLinearVelocity();
      const sp = Math.hypot(pvel.x, pvel.y);
      const dx = ng.node.x - pp.x, dy = ng.node.y - pp.y;
      const d = Math.hypot(dx, dy);
      if (sp > 2 && d < 40 && (dx * pvel.x + dy * pvel.y) / (d * sp + 1e-6) > 0.5 && d / sp < 3.5) {
        // unless they are queued right behind us
        const behind = a.path[0].lane ? a.path[0].lane.line.project([pp.x, pp.y]) : null;
        if (!(behind && behind.d < 2 && behind.s < a.s)) return false;
      }
    }
    return true;
  }

  private safeChange(a: Agent, to: Lane, p: Vec, v: number): boolean {
    const { ecs } = this.game;
    const s0 = to.line.project(p).s;
    for (const e of this.game.vehicles!.vehicleNear(p[0], p[1], 40)) {
      if (e === a.e) continue;
      const t = ecs.req(e, 'transform');
      const pr = to.line.project([t.x, t.y]);
      if (pr.d > 2.6) continue;
      const ds = pr.s - s0;
      const ov = ecs.req(e, 'vehicle');
      const closing = Math.max(0, ov.sim.vLong - v);
      if (ds > -(7 + closing * 1.8) && ds < 8 + v * 0.6) return false;
    }
    return true;
  }

  private changeLane(a: Agent, to: Lane, p: Vec, step: number): void {
    a.path[0] = { line: to.line, lane: to };
    a.s = to.line.project(p).s;
    a.changeT = 2.2;
    a.changeCool = 3;
    a.v.indicator = step > 0 ? 'right' : 'left';
    // keep the planned turn if it still starts from this lane, else turn from this lane instead
    if (a.next && a.next.from !== to.id) this.plan(a, true);
  }

  /** Blocked by a stopped car or the player: change lane, or edge past through the other lane. */
  private getAround(a: Agent, L: Leader, p: Vec, v: number, lane?: Lane): void {
    if (!lane || L.e === undefined || a.passE === L.e) return;
    if (a.mood === 'drive' && L.player && a.aggr < 0.3) return; // patient drivers just wait and honk
    for (const step of [-1, 1] as const) {
      const nb = this.graph.neighbour(lane, step);
      if (nb && a.changeCool <= 0 && this.safeChange(a, nb, p, v)) {
        this.changeLane(a, nb, p, step);
        return;
      }
    }
    // single lane: pass on the left through the oncoming lane when it is free
    const { ecs } = this.game;
    const t = ecs.get(L.e, 'transform');
    const ov = ecs.get(L.e, 'vehicle');
    if (!t || !ov) return;
    const { p: lp, t: lt } = lane.line.at(lane.line.project([t.x, t.y]).s);
    const lat = (t.x - lp[0]) * -lt[1] + (t.y - lp[1]) * lt[0];
    const off = Math.max(-4.2, lat - (ov.model.width / 2 + a.v.model.width / 2 + 0.95));
    if (off > -0.5) return;
    // oncoming check along the passing line
    for (const e of this.game.vehicles!.vehicleNear(p[0], p[1], 110)) {
      if (e === a.e || e === L.e) continue;
      const ot = ecs.req(e, 'transform');
      const pr = lane.line.project([ot.x, ot.y]);
      const ds = pr.s - a.s;
      const osp = ecs.req(e, 'vehicle').sim.speed;
      if (ds < -4 || ds > 40 + osp * 5) continue;
      const q = lane.line.at(pr.s);
      const olat = (ot.x - q.p[0]) * -q.t[1] + (ot.y - q.p[1]) * q.t[0];
      if (Math.abs(olat - off) < 2.8 && (osp > 0.5 || ds < 12)) return;
    }
    a.passE = L.e;
    a.passT = 10;
    a.offGoal = off;
    a.v.indicator = 'left';
    a.changeT = 1.5;
  }

  private busStop(a: Agent, lane: Lane, v: number): number {
    const b = a.bus!;
    const stop = (this.stops.get(lane.id) ?? []).find((s) => !b.served.has(s.id) && s.s > a.s - 2);
    if (!stop) return Infinity;
    const d = stop.s - (a.s + a.v.model.length / 2);
    if (d < 1.2 && v < 0.4) {
      if (b.dwell === 0) this.onBusStop?.(stop, a.e);
      b.dwell += 0.1;
      a.v.indicator = 'right';
      if (b.dwell > 6) {
        b.served.add(stop.id);
        b.dwell = 0;
        a.v.indicator = 'left';
        a.changeT = 1.5;
      }
      return 0;
    }
    return d < 40 ? stopSpeed(d) : Infinity;
  }

  // --- control (every fixed step) ------------------------------------------------------------

  private drive(a: Agent, dt: number, p: Vec, ang: number, pp: Vec): void {
    const m = a.v.model;
    const c = a.v.controls;
    const v = a.v.sim.vLong;
    const fwd: Vec = [Math.cos(ang), Math.sin(ang)];
    const step = 1.3 * dt;
    a.off += Math.max(-step, Math.min(step, a.offGoal - a.off));

    if (a.revT > 0) {
      // back up with the wheel turned the other way
      a.revT -= dt;
      c.throttle = 0;
      c.brake = 0.7;
      c.handbrake = false;
      c.steer = -Math.sign(a.v.sim.steerAngle || 1) * 0.6;
      if (a.revT <= 0) a.stuckT = 5;
      return;
    }

    let target: Vec;
    let vT = a.vT;
    if (a.mood === 'rage') {
      // chase the player's car
      target = pp;
      const d = dist(p, pp);
      vT = d < 9 ? 0 : Math.min(26, (d - 8) * 0.8 + 2);
    } else {
      const Ld = Math.max(a.changeT > 0 || Math.abs(a.off - a.offGoal) > 0.2 ? 7 : 3.5, Math.min(13, 2.5 + Math.abs(v) * 0.45));
      target = this.along(a, m.axles.front + Ld).p;
    }
    // aim the front axle at a point ahead on the path: the nose stays in lane and long vehicles
    // cut corners on the inside (kerb side) instead of swinging into the oncoming lane
    const front: Vec = [p[0] + fwd[0] * m.axles.front, p[1] + fwd[1] * m.axles.front];
    const dx = target[0] - front[0], dy = target[1] - front[1];
    const lx = dx * fwd[0] + dy * fwd[1];
    const ly = -dx * fwd[1] + dy * fwd[0];
    const delta = Math.atan2(ly, Math.max(0.5, lx)) * 1.1;
    const lock = m.handling.steerLock / (1 + Math.abs(v) / 22);
    c.steer = Math.max(-1, Math.min(1, delta / lock));

    if (vT < 0.15 && v < 1.2) {
      c.throttle = 0;
      c.brake = 1;
      c.handbrake = v < 0.8;
    } else {
      const err = vT - v;
      if (err > 0) {
        c.throttle = Math.max(0, Math.min(1, 0.1 + err * 0.4));
        c.brake = 0;
      } else {
        c.throttle = 0;
        c.brake = -err > 0.4 ? Math.min(1, -err * 0.28) : 0;
      }
      c.handbrake = c.brake > 0 && v < 0.8;
    }
    // In reverse gear (left over from backing out of a wedge) the brake pedal drives backwards:
    // stop with the handbrake instead, until the throttle puts it back in a forward gear.
    if (a.v.sim.reversing && c.brake > 0) {
      c.brake = 0;
      c.handbrake = true;
    }
    if (a.mood === 'stunned') a.v.indicator = 'hazard';
  }

  // --- reactions to crashes ----------------------------------------------------------------------

  private onHit(e: Entity, other: { kind?: string; entity?: Entity } | undefined, dv: number): void {
    const a = this.agents.get(e);
    if (!a) return;
    const bd = this.game.vehicles!.boarding;
    const player = this.game.ecs.query('player')[0];
    const byPlayer = other?.entity !== undefined && ((bd.driving && other.entity === bd.vehicle) || other.entity === player);
    if (a.v.engine < 0.3 || a.v.fire > 0) {
      this.bail(a, 'flee');
      return;
    }
    if (a.mood === 'rage' || a.mood === 'flee') return;
    if (byPlayer && dv > 2) {
      if (dv > 6.5 || a.aggr < 0.3) {
        a.mood = 'flee';
        a.moodT = 14;
        a.v.indicator = 'off';
        this.plan(a);
      } else if (a.aggr > 0.55) {
        if (bd.driving) {
          a.mood = 'rage';
          a.moodT = 12 + a.aggr * 8;
        } else this.bail(a, 'confront');
      } else {
        a.mood = 'stunned';
        a.moodT = 2.5;
        a.honkT = 1.2;
      }
      return;
    }
    a.mood = 'stunned';
    a.moodT = 2 + Math.random() * 2;
  }

  /** The driver gets out: to run away, or to have a word with the player. */
  private bail(a: Agent, how: 'flee' | 'confront'): void {
    const { ecs } = this.game;
    const drv = a.v.driver;
    if (drv === null) return;
    const t = ecs.req(a.e, 'transform');
    const door = a.v.model.doors[0];
    const side = door?.side ?? -1;
    const out = toWorld(t.x, t.y, t.angle, [0, side * (a.v.model.width / 2 + 0.7)]);
    unseatNpc(this.game, drv, out[0], out[1], t.angle + side * Math.PI / 2);
    a.v.occupants.delete(drv);
    a.v.driver = null;
    if (a.v.doorGoal.length) a.v.doorGoal[0] = 1;
    const npc = ecs.get(drv, 'npc');
    if (npc) {
      npc.mode = how;
      npc.t = how === 'flee' ? 12 : 14;
      npc.from = undefined;
      npc.heading = t.angle + side * Math.PI / 2;
    }
    this.peds.add(drv);
    this.release(a);
  }
}

/** Speed that still stops within d metres. */
function stopSpeed(d: number): number {
  if (d <= 0.6) return 0;
  return Math.min(Math.sqrt(2 * ACC * (d - 0.6)), 1.1 * (d - 0.6) + 0.9);
}

/** Speed to keep behind a leader `gap` metres ahead moving at vl. */
function follow(gap: number, vl: number, v: number): number {
  const g = gap - 2.2;
  if (g <= 0) return 0;
  return Math.max(0, Math.min(vl + 0.5 * (g - 1.3 * v) + 0.6, Math.sqrt(vl * vl + 2 * 4 * g)));
}
