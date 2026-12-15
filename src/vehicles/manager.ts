import { hashStr, rng } from '../map/geom';
import { makeStorage } from '../inventory/storage';
import type { Grid } from '../inventory/grid';
import type { Body, Contact } from 'planck';
import { knocked } from '../map/knocked';
import { PANEL_BREAK, type Panel } from '../map/panels';
import type { Game } from '../game/Game';
import type { Entity } from '../engine/ecs';
import type { Vec } from '../map/types';
import { Audio, type EngineSound } from '../engine/audio';
import { uiStore } from '../ui/store';
import { VehicleArt } from './art';
import { Effects } from './effects';
import type { VehicleModel } from './model';
import { SurfaceMap } from './surface';
import { spawnVehicle, toLocal, toWorld, type Vehicle } from './vehicle';
import { Boarding } from './boarding';
import { DriftScore } from './drift';
import { rumble } from '../crime/minigames';
import { spawnNpc, seatNpc } from '../game/npc';

const SPAWN_R = 110;
const DESPAWN_R = 170;

interface Slot {
  id: string;
  x: number;
  y: number;
  rot: number;
  model?: string;
  color?: number;
  driver?: boolean;
  engineOn?: boolean;
  /** Trunk contents kept while the car is streamed out. */
  storage?: Grid;
}

interface Hit {
  e: Entity;
  other: unknown;
  impulse: number;
  point: Vec;
  normal: Vec;
}

/**
 * Owns vehicle data and the per-frame vehicle logic: spawning from parking slots, the tyre sim,
 * collision damage, fire and explosions, lights, particles and the player's car sounds.
 */
const HAIR = [0x1c1410, 0x2e1f14, 0x4a3020, 0x6b4a2a, 0xb08a50, 0x8a8a8a, 0x111111];
const SHIRT = [0x2a3a5a, 0x6a2a2a, 0x2a5a3a, 0xd8d8d8, 0x3a3a40, 0x8a6a3a, 0x4a4a7a];

/** How fast a car must be moving into a person (m/s, about 11 km/h) to knock them down. */
const KNOCK_SPEED = 3;

export class VehicleManager {
  readonly art: VehicleArt;
  readonly surface: SurfaceMap;
  readonly effects = new Effects();
  readonly audio = new Audio();
  readonly boarding: Boarding;
  private slots: Slot[] = [];
  private taken = new Set<string>();
  private hits: Hit[] = [];
  /** Poles, hydrants and bins hit by a car this step (knocked over after it). */
  private knocks: { car: Body; prop: Body; id: string }[] = [];
  /** Fence and hedge panels rammed this step. */
  private flattened: { car: Body; body: Body; panel: Panel; gid: string }[] = [];
  /** Broken hydrants still spraying water. */
  private sprays: { x: number; y: number; t: number }[] = [];
  /** Called for every damaging impact on a car (the traffic AI reacts to crashes). */
  onHit?: (e: Entity, other: { kind?: string; entity?: Entity } | undefined, dv: number, point: Vec) => void;
  private t = 0;

  private constructor(
    private game: Game,
    readonly models: Map<string, VehicleModel>,
  ) {
    this.art = new VehicleArt(game.map?.art);
    this.surface = new SurfaceMap(game.map!.geo);
    game.objectLayer.addChild(this.effects.layer, this.effects.ground);
    this.boarding = new Boarding(game, this);
    game.physics.world.on('post-solve', (c: Contact, imp: { normalImpulses: number[] }) => this.onContact(c, imp));
    // boats pass under bridges: they never touch the bridge railings, the cars or the people on it
    game.physics.world.on('pre-solve', (c: Contact) => {
      const ua = c.getFixtureA().getBody().getUserData() as { kind?: string; boat?: boolean; id?: string } | undefined;
      const ub = c.getFixtureB().getBody().getUserData() as { kind?: string; boat?: boolean; id?: string } | undefined;
      // a car driving square into a fence, chain-link or hedge fast enough flattens that panel
      if (ua?.kind === 'panel' || ub?.kind === 'panel') {
        const pA = ua?.kind === 'panel';
        const pu = pA ? ua : ub, ou = pA ? ub : ua;
        if (ou?.kind !== 'vehicle' || !pu?.id) return;
        const wm = c.getWorldManifold(null);
        const hit = wm?.points[0];
        const panel = hit ? this.game.map?.panelAt(pu.id, hit.x, hit.y) : undefined;
        const spec = panel && PANEL_BREAK[panel.wall.kind];
        if (!panel || !spec) return;
        const car = (pA ? c.getFixtureB() : c.getFixtureA()).getBody();
        const v = car.getLinearVelocity();
        const n = wm?.normal;
        // scraping along it doesn't: only the speed into it counts
        const into = n ? Math.abs(v.x * n.x + v.y * n.y) : Math.hypot(v.x, v.y);
        if (into < spec.speed) return;
        c.setEnabled(false);
        if (!this.flattened.some((k) => k.panel === panel)) this.flattened.push({ car, body: (pA ? c.getFixtureA() : c.getFixtureB()).getBody(), panel, gid: pu.id });
        return;
      }
      // a car at speed knocks poles, signal masts, hydrants and bins over instead of stopping dead
      if (ua?.kind === 'prop' || ub?.kind === 'prop') {
        const propA = ua?.kind === 'prop';
        const pu = propA ? ua : ub, ou = propA ? ub : ua;
        if (ou?.kind !== 'vehicle' || !pu?.id || !this.game.map?.breakable.has(pu.id)) return;
        const car = (propA ? c.getFixtureB() : c.getFixtureA()).getBody();
        const v = car.getLinearVelocity();
        if (Math.hypot(v.x, v.y) < 2.5) return;
        c.setEnabled(false);
        if (!this.knocks.some((k) => k.id === pu.id)) this.knocks.push({ car, prop: (propA ? c.getFixtureA() : c.getFixtureB()).getBody(), id: pu.id });
        return;
      }
      const boatA = !!ua?.boat, boatB = !!ub?.boat;
      if (boatA === boatB) return;
      const other = boatA ? ub : ua;
      const k = other?.kind;
      if (k === 'rail' || k === 'vehicle' || k === 'npc' || k === 'player') c.setEnabled(false);
    });
    this.buildSlots();
  }

  static async load(game: Game): Promise<VehicleManager> {
    const base = `${import.meta.env.BASE_URL}vehicles/`;
    const index = (await (await fetch(`${base}index.json`)).json()) as { models: string[] };
    const list = await Promise.all(index.models.map((id) => fetch(`${base}${id}.json`).then((r) => r.json() as Promise<VehicleModel>)));
    return new VehicleManager(game, new Map(list.map((m) => [m.id, m])));
  }

  model(id: string): VehicleModel {
    return this.models.get(id) ?? this.models.values().next().value!;
  }

  // --- spawning ----------------------------------------------------------------------------

  private buildSlots(): void {
    const geo = this.game.map!.geo;
    const ids = [...this.models.keys()];
    // parking slots from the map: the lot by the start point shows off the whole roster
    const sp = geo.data.spawn;
    const parked = geo.data.props
      .filter((p) => p.type === 'parked_car' && !p.vacant)
      .sort((a, b) => Math.hypot(a.x - sp.x, a.y - sp.y) - Math.hypot(b.x - sp.x, b.y - sp.y));
    // stalls fit cars up to ~5.5 m; buses, trucks and bikes go elsewhere. A per-visit offset rotates
    // which models the lot shows, so the whole roster turns up over a few visits.
    const parkable = ids.filter((id) => this.model(id).length <= 5.5 && !this.model(id).bike && !this.model(id).boat);
    const offset = Math.floor(Math.random() * parkable.length);
    // (a stall can name its model: the patrol cars at the police stations, the hospital's van)
    parked.forEach((p, i) => this.slots.push({ id: p.id, x: p.x, y: p.y, rot: p.rot ?? 0, model: p.variant && this.models.has(p.variant) ? p.variant : parkable[(i + offset) % parkable.length] }));
    // boats moored at docks, marinas and the port quays
    const MOORED = ['speedboat', 'speedboat', 'jetski', 'yacht', 'speedboat', 'fishing'].filter((id) => this.models.has(id));
    for (const p of geo.data.props) {
      if (p.type !== 'boat' || !MOORED.length) continue;
      const model = p.variant && this.models.has(p.variant) ? p.variant : MOORED[hashStr(p.id) % MOORED.length];
      this.slots.push({ id: p.id, x: p.x, y: p.y, rot: p.rot ?? 0, model });
    }
    // cars with someone at the wheel (to carjack) come from the traffic system now
  }

  /** Kerbside parking stalls (from the traffic system): ordinary parked cars, streamed like lot slots. */
  addKerbSlots(list: { id: string; x: number; y: number; rot: number }[]): void {
    const parkable = [...this.models.keys()].filter((id) => this.model(id).length <= 5.4 && !this.model(id).bike && !this.model(id).boat && !id.startsWith('police'));
    for (const s of list) this.slots.push({ ...s, model: parkable[hashStr(s.id) % parkable.length] });
  }

  private stream(px: number, py: number): void {
    const { ecs } = this.game;
    for (const s of this.slots) {
      if (this.taken.has(s.id)) continue;
      if (Math.hypot(s.x - px, s.y - py) > SPAWN_R) continue;
      const e = spawnVehicle(this.game, this.model(s.model ?? 'corolla'), s.x, s.y, s.rot, {
        slot: s.id,
        // bikes and boats have nothing to lock: they only need hotwiring
        locked: !s.driver && !this.model(s.model ?? 'corolla').bike && !this.model(s.model ?? 'corolla').boat && hashUnit(s.id) < 0.45,
        engineOn: s.engineOn,
      });
      this.taken.add(s.id);
      const veh = ecs.req(e, 'vehicle');
      veh.storage = s.storage ??= makeStorage(veh.model, rng(hashStr(s.id + 'loot')));
      if (s.driver) {
        const v = ecs.req(e, 'vehicle');
        const npc = spawnNpc(this.game, s.x, s.y, hashUnit(s.id + 'n'));
        seatNpc(this.game, npc);
        v.driver = npc;
        v.occupants.add(npc);
      }
    }
    for (const e of ecs.query('vehicle', 'transform')) {
      const v = ecs.req(e, 'vehicle');
      const t = ecs.req(e, 'transform');
      if (v.keep || this.boarding.vehicle === e) continue;
      if (Math.hypot(t.x - px, t.y - py) < DESPAWN_R) continue;
      this.despawn(e);
    }
  }

  private nextModel = 0;

  /** Debug (F3 then F6): drop the next model of the roster a few metres ahead of the player. */
  private spawnNext(x: number, y: number, rot: number): void {
    const ids = [...this.models.keys()];
    const m = this.model(ids[this.nextModel++ % ids.length]);
    const d = 2 + m.length / 2;
    const e = spawnVehicle(this.game, m, x + Math.cos(rot) * d, y + Math.sin(rot) * d, rot + Math.PI / 2, { slot: `dev${this.nextModel}` });
    const veh = this.game.ecs.req(e, 'vehicle');
    veh.storage = makeStorage(m, rng(hashStr(`dev${this.nextModel}`)));
    uiStore.set({ toast: { text: `${m.name} (${m.id})`, id: Date.now() } });
  }

  despawn(e: Entity): void {
    const { ecs } = this.game;
    const v = ecs.get(e, 'vehicle');
    if (!v) return;
    for (const o of v.occupants) ecs.destroy(o);
    // the beams container is freed when the entity is flushed (Game.onRemove), not here: the
    // entity stays in queries until then
    if (v.slot) {
      // a car moved away from its slot frees the slot only once it is gone
      this.taken.delete(v.slot);
    }
    ecs.destroy(e);
  }

  /**
   * People in a car show through the windscreen; a bike's rider sits on it in plain view
   * (the player is placed by the boarding code).
   */
  private showOccupants(e: Entity, v: Vehicle): void {
    const { ecs } = this.game;
    const player = ecs.query('player')[0];
    if (v.model.bike) {
      const d = v.driver;
      if (d === null || d === player) return;
      const view = ecs.get(d, 'view');
      const t = ecs.get(d, 'transform');
      const ct = ecs.get(e, 'transform');
      if (!view || !t || !ct) return;
      const seat = toWorld(ct.x, ct.y, ct.angle, v.model.doors[0]?.seat ?? [0, 0]);
      t.px = t.x = seat[0];
      t.py = t.y = seat[1];
      t.angle = ct.angle;
      const c = ecs.get(d, 'character');
      if (c) (c.facing = c.prevFacing = ct.angle), (c.moveState = 'idle');
      view.position.set(seat[0], seat[1]);
      view.visible = !v.burnt;
      return;
    }
    const list: { seat: Vec; hair: number; shirt: number }[] = [];
    if (!v.burnt)
      for (const o of v.occupants) {
        const i = o === v.driver ? 0 : 1 + (list.length % Math.max(1, v.model.doors.length - 1));
        const seat = v.model.doors[i]?.seat ?? v.model.doors[0]?.seat;
        if (!seat) continue;
        const h = (o * 2654435761) >>> 0;
        list.push({ seat, hair: HAIR[h % HAIR.length], shirt: SHIRT[(h >>> 8) % SHIRT.length] });
      }
    v.view.setOccupants(list);
  }

  // --- fixed step ----------------------------------------------------------------------------

  fixed(dt: number): void {
    const { ecs, input } = this.game;
    this.boarding.fixed(dt);
    for (const e of ecs.query('vehicle', 'body', 'transform')) {
      const v = ecs.req(e, 'vehicle');
      const b = ecs.req(e, 'body');
      const c = v.controls;
      const isPlayer = this.boarding.driving && this.boarding.vehicle === e;
      if (isPlayer && !this.game.paused && this.boarding.phase === 'driving') {
        const ax = input.moveAxis();
        c.throttle = Math.max(input.held('up') ? 1 : 0, input.padValue(7));
        if (v.hotwire) {
          if (input.pressed('up') || input.padValue(7) > 0.5) this.game.crime?.hotwire(e);
          c.throttle = 0;
        }
        if (this.game.crime?.games.busy) c.throttle = 0;
        // the brake key bites at 60 % and is full on 0.1 s later
        const key = input.held('down') ? Math.min(1, Math.max(0.6, c.brake) + dt * 4) : 0;
        c.brake = Math.max(key, input.padValue(6));
        c.steer = Math.abs(ax.x) > 0.05 ? ax.x : 0;
        if (input.held('left') || input.held('right')) c.steer = (input.held('right') ? 1 : 0) - (input.held('left') ? 1 : 0);
        c.handbrake = input.held('handbrake');
        c.keys = key > 0 || input.held('left') || input.held('right');
      } else if (isPlayer) {
        // getting out: pull up (in reverse gear the brake pedal drives backwards, so rolling
        // backwards it is the handbrake that stops the car)
        c.keys = false;
        c.throttle = 0;
        c.steer = 0;
        c.brake = v.sim.reversing ? 0 : 1;
        c.handbrake = v.speed < 1 || v.sim.reversing;
      } else if (v.ai && v.driver !== null) {
        // the traffic AI has already set the controls
      } else {
        // nobody driving (or an NPC waiting): coast, then hold still
        c.throttle = 0;
        c.steer = 0;
        c.brake = 0;
        c.handbrake = v.speed < 0.6 || v.driver !== null;
      }
      if (v.burnt) {
        c.throttle = 0;
        c.handbrake = true;
      }
      v.sim.power = v.burnt ? 0 : 0.35 + 0.65 * Math.max(0, v.engine);
      // only the player drives without the aids forced on
      v.sim.assist = !isPlayer;
      v.sim.step(b, c, dt);
    }
  }

  /** Physics callback: collect impacts (applied after the step). */
  private onContact(c: Contact, imp: { normalImpulses: number[] }): void {
    const a = c.getFixtureA().getBody(), b = c.getFixtureB().getBody();
    const sum = imp.normalImpulses.reduce((s, x) => s + Math.abs(x), 0);
    if (sum < 50) return;
    const wm = c.getWorldManifold(null);
    const p = wm?.points[0];
    if (!p || !wm) return;
    const n: Vec = [wm.normal.x, wm.normal.y];
    for (const [self, other] of [
      [a, b],
      [b, a],
    ] as const) {
      const ud = self.getUserData() as { kind?: string; entity?: Entity } | undefined;
      if (ud?.entity === undefined) continue;
      if (ud.kind === 'vehicle' || ud.kind === 'player' || ud.kind === 'npc') this.hits.push({ e: ud.entity, other: other.getUserData(), impulse: sum, point: [p.x, p.y], normal: n });
    }
  }

  /** After the physics step: turn impacts into damage, sparks and knock-downs. */
  afterStep(): void {
    const { ecs } = this.game;
    for (const k of this.knocks) this.knockOver(k.car, k.prop, k.id);
    this.knocks.length = 0;
    // one per fence group a step (its body is rebuilt by the first)
    const groups = new Set<string>();
    for (const k of this.flattened) if (!groups.has(k.gid)) groups.add(k.gid), this.flatten(k.car, k.body, k.panel, k.gid);
    this.flattened.length = 0;
    const seen = new Map<Entity, Hit>();
    for (const h of this.hits) {
      const prev = seen.get(h.e);
      if (!prev || prev.impulse < h.impulse) seen.set(h.e, h);
    }
    this.hits.length = 0;
    for (const h of seen.values()) {
      const v = ecs.get(h.e, 'vehicle');
      const body = ecs.get(h.e, 'body');
      if (!body) continue;
      if (!v) {
        // a person hit hard by something (usually a car): knocked down
        const rig = ecs.get(h.e, 'rig');
        const other = h.other as { kind?: string; entity?: Entity } | undefined;
        const ob = other?.kind === 'vehicle' && other.entity !== undefined ? ecs.get(other.entity, 'body') : undefined;
        const ov = ob?.getLinearVelocity();
        const pb = body.getPosition();
        // only the car's own speed into the person counts: the impulse is the same whoever is moving, so
        // running into a parked or crawling car must not floor the runner
        const into: Vec = [pb.x - h.point[0], pb.y - h.point[1]];
        const il = Math.hypot(into[0], into[1]);
        const closing = ov && il > 1e-3 ? (ov.x * into[0] + ov.y * into[1]) / il : 0;
        if (rig && ob && h.impulse > 260 && closing > KNOCK_SPEED) {
          rig.fall(1.8);
          this.game.peds?.hitByCar(h.e, other!.entity, h.impulse);
          // getting run over hurts (a lot, at speed)
          const dir: Vec = ov && Math.hypot(ov.x, ov.y) > 0.1 ? [ov.x / Math.hypot(ov.x, ov.y), ov.y / Math.hypot(ov.x, ov.y)] : [0, 0];
          const by = other!.entity !== undefined ? (ecs.get(other!.entity!, 'vehicle')?.driver ?? undefined) : undefined;
          this.game.combat?.damage(h.e, Math.min(140, (h.impulse - 220) / 7), { from: by, dir, amount: 0, kind: 'car', point: [pb.x, pb.y] });
          this.audio.hit('thud', h.impulse / 800, h.point[0], h.point[1]);
          if (ecs.has(h.e, 'player')) this.game.camera.shake(0.25);
          const npc = ecs.get(h.e, 'npc');
          if (npc && npc.mode !== 'seated' && npc.mode !== 'ped') (npc.mode = 'flee'), (npc.t = 8);
        }
        continue;
      }
      const dv = h.impulse / body.getMass();
      if (dv < 1.6) continue;
      this.onHit?.(h.e, h.other as { kind?: string; entity?: Entity } | undefined, dv, h.point);
      const pos = body.getPosition();
      const local = toLocal(pos.x, pos.y, body.getAngle(), h.point);
      const hl = v.model.length / 2, hw = v.model.width / 2;
      const zone = Math.abs(local[0]) / hl > Math.abs(local[1]) / hw ? (local[0] > 0 ? 0 : 1) : local[1] < 0 ? 2 : 3;
      const dmg = (dv - 1.6) * 0.055 * v.model.handling.fragility;
      v.zones[zone] = Math.max(0, v.zones[zone] - dmg);
      v.engine -= dmg * (zone === 0 ? 0.9 : 0.35);
      v.rig.dents[zone] = 1 - v.zones[zone];
      if (v.zones[0] < 0.45) v.rig.headBroken = true;
      if (v.zones[1] < 0.45) v.rig.tailBroken = true;
      // hard side hits near a wheel can burst the tyre
      if (dv > 7 && Math.random() < 0.35) {
        const wi = (local[0] > 0 ? 0 : 2) + (local[1] > 0 ? 1 : 0);
        v.sim.wheels[wi].popped = true;
        v.rig.popped[wi] = true;
      }
      v.rig.flash = Math.min(1, dv / 10);
      const sparks = Math.min(14, Math.floor(dv * 1.5));
      this.effects.emit('spark', h.point[0], h.point[1], 0, 0, sparks);
      if (dv > 6) this.effects.emit('glass', h.point[0], h.point[1], 0, 0, Math.floor(dv));
      this.audio.hit('crash', dv / 12, h.point[0], h.point[1]);
      if (this.boarding.vehicle === h.e && this.boarding.driving) {
        this.game.camera.shake(Math.min(0.6, dv * 0.04));
        rumble(Math.min(1, dv / 9), Math.min(1, dv / 6), 120 + dv * 25);
        if (dv > 3) this.drift.crash();
      }
    }
  }

  /** A car rammed a fence, chain-link or hedge panel: down it goes, the car slowed a little. */
  private flatten(car: Body, body: Body, panel: Panel, gid: string): void {
    const map = this.game.map;
    const spec = PANEL_BREAK[panel.wall.kind];
    if (!map || !spec) return;
    const v = car.getLinearVelocity();
    const sp = Math.hypot(v.x, v.y);
    map.breakPanel(gid, panel, Math.atan2(v.y, v.x), body);
    car.setLinearVelocity({ x: v.x * spec.keep, y: v.y * spec.keep });
    const [x, y] = panel.pts[Math.floor(panel.pts.length / 2)];
    const hedge = panel.wall.kind === 'hedge';
    this.effects.emit(hedge ? 'dust' : 'debris', x, y, v.x * 0.4, v.y * 0.4, hedge ? 4 : 7);
    if (panel.wall.kind === 'chainlink') this.effects.emit('spark', x, y, v.x * 0.3, v.y * 0.3, 3);
    this.audio.hit(panel.wall.kind === 'chainlink' ? 'crash' : 'thud', Math.min(0.7, sp / 20), x, y);
    const ud = car.getUserData() as { entity?: Entity } | undefined;
    if (ud?.entity !== undefined && this.boarding.vehicle === ud.entity && this.boarding.driving) {
      this.game.camera.shake(hedge ? 0.08 : 0.12);
      rumble(0.25, 0.2, 90);
    }
  }

  /** A car ran into a pole (hydrant, bin...): over it goes, the car barely slowed and unhurt. */
  private knockOver(car: Body, prop: Body, id: string): void {
    const map = this.game.map;
    const p = map?.breakable.get(id);
    if (!map || !p || knocked.has(id)) return;
    const v = car.getLinearVelocity();
    const sp = Math.hypot(v.x, v.y);
    map.knock(p, Math.atan2(v.y, v.x), prop);
    const heavy = p.type === 'traffic_light' || p.type === 'power_pole';
    const pole = heavy || p.type === 'streetlight' || p.type === 'parking_light' || p.type === 'stop_sign';
    const keep = heavy ? 0.8 : pole ? 0.88 : 0.95;
    car.setLinearVelocity({ x: v.x * keep, y: v.y * keep });
    if (pole) {
      this.effects.emit('spark', p.x, p.y, v.x * 0.3, v.y * 0.3, heavy ? 10 : 6);
      this.audio.hit('crash', Math.min(0.5, sp / 30), p.x, p.y);
    } else this.audio.hit('thud', Math.min(0.7, sp / 20), p.x, p.y);
    this.effects.emit('debris', p.x, p.y, v.x * 0.4, v.y * 0.4, pole ? 5 : 3);
    if (p.type === 'traffic_light') this.effects.emit('glass', p.x + Math.cos(Math.atan2(v.y, v.x)) * 4, p.y + Math.sin(Math.atan2(v.y, v.x)) * 4, 0, 0, 8);
    if (p.type === 'hydrant') this.sprays.push({ x: p.x, y: p.y, t: 0 });
    const ud = car.getUserData() as { entity?: Entity } | undefined;
    if (ud?.entity !== undefined && this.boarding.vehicle === ud.entity && this.boarding.driving) {
      this.game.camera.shake(heavy ? 0.15 : 0.07);
      rumble(heavy ? 0.4 : 0.2, heavy ? 0.3 : 0.15, 90);
    }
  }

  // --- per frame ---------------------------------------------------------------------------

  update(dt: number): void {
    const { ecs } = this.game;
    this.t += dt;
    const player = ecs.query('player', 'transform')[0];
    const pt = player !== undefined ? ecs.req(player, 'transform') : undefined;
    const listenAt = this.boarding.vehicle !== null && this.boarding.driving ? ecs.get(this.boarding.vehicle, 'transform') : pt;
    if (listenAt) this.audio.listener = { x: listenAt.x, y: listenAt.y };
    if (pt) this.stream(pt.x, pt.y);
    if (pt && this.game.debug && this.game.input.pressed('spawnCar')) this.spawnNext(pt.x, pt.y, pt.angle);
    this.boarding.update(dt);

    let screech = 0;
    const sirens: { x: number; y: number; t: number; yelp?: boolean; d: number }[] = [];
    for (const e of ecs.query('vehicle', 'body', 'transform', 'view')) {
      const v = ecs.req(e, 'vehicle');
      const b = ecs.req(e, 'body');
      const t = ecs.req(e, 'transform');
      const view = ecs.req(e, 'view');
      const r = v.rig;
      const mine = this.boarding.vehicle === e && this.boarding.driving;

      // doors: animate toward their goals; doors left open swing shut as the car moves
      for (let i = 0; i < r.doors.length; i++) {
        if (v.doorFree[i]) {
          const k = v.sim.vLong;
          r.doors[i] = Math.max(0, Math.min(1, r.doors[i] - k * dt * 0.09 + (Math.random() - 0.5) * dt * 0.2));
          if (r.doors[i] <= 0.02 && Math.abs(k) > 2) {
            v.doorFree[i] = false;
            v.doorGoal[i] = 0;
            this.audio.hit('door', 0.8, t.x, t.y);
          }
        } else r.doors[i] = approach(r.doors[i], v.doorGoal[i], dt * 3.2);
      }
      r.hood = approach(r.hood, v.hoodGoal, dt * 1.8);
      r.trunk = approach(r.trunk, v.trunkGoal, dt * 1.8);
      r.steer = v.sim.steerAngle;
      r.pitch = v.sim.pitch;
      r.roll = v.sim.roll;
      r.lean = v.sim.lean;
      r.brake = v.sim.braking && v.driver !== null;
      r.reverse = v.sim.reversing && v.driver !== null;
      r.headlights = v.headlights && v.sim.engineOn;
      v.blinkT += dt;
      const blink = v.blinkT % 0.8 < 0.45;
      const alarm = v.alarm > 0;
      r.indL = blink && (v.indicator === 'left' || v.indicator === 'hazard' || alarm);
      r.indR = blink && (v.indicator === 'right' || v.indicator === 'hazard' || alarm);
      if (v.siren) v.lightbarT += dt;
      r.lightbar = v.siren ? v.lightbarT : 0;
      r.flash = Math.max(0, r.flash - dt * 4);
      r.burnt = v.burnt;
      this.showOccupants(e, v);
      v.view.update(r, dt);
      if (!v.view.beams.destroyed) {
        v.view.beams.position.copyFrom(view.position);
        v.view.beams.rotation = view.rotation;
      }

      // alarm: honks in bursts
      if (alarm) {
        v.alarm -= dt;
        if (blink && Math.floor(this.t * 2) % 2 === 0) this.audio.hit('door', 0.3, t.x, t.y);
      }

      // tyre marks and smoke
      const ang = t.angle;
      const wv = b.getLinearVelocity();
      if (v.model.boat) {
        // a wake: foam off the stern and the bow wave
        const sp = v.speed;
        if (sp > 0.8 && !v.burnt) {
          const L = v.model.length, W = v.model.width;
          const n = Math.min(4, dt * sp * (2 + W) * 1.5);
          for (let k = 0; k < Math.floor(n) + (Math.random() < n % 1 ? 1 : 0); k++) {
            const side = Math.random() < 0.5 ? -1 : 1;
            const p = toWorld(t.x, t.y, ang, [-L / 2 + Math.random() * 0.6, side * W * 0.3 * Math.random()]);
            this.effects.emit('foam', p[0], p[1], -Math.cos(ang) * sp * 0.15 - Math.sin(ang) * side * sp * 0.12, -Math.sin(ang) * sp * 0.15 + Math.cos(ang) * side * sp * 0.12);
          }
          if (sp > 3 && Math.random() < dt * sp * 0.8) {
            const side = Math.random() < 0.5 ? -1 : 1;
            const p = toWorld(t.x, t.y, ang, [L * 0.3, side * W * 0.5]);
            this.effects.emit('foam', p[0], p[1], -Math.sin(ang) * side * 1.5, Math.cos(ang) * side * 1.5);
          }
        }
      }
      for (let i = 0; i < (v.model.boat ? 0 : 4); i++) {
        const wh = v.sim.wheels[i];
        const p = toWorld(t.x, t.y, ang, wh.pos);
        const marking = wh.slide > 3 || wh.spin > 3;
        if (marking && wh.surface > 0.9) {
          const q = toWorld(t.px, t.py, t.pangle, wh.pos);
          if (v.speed > 0.5) this.effects.skidMark(q[0], q[1], p[0], p[1], v.model.tire.w * 0.9, Math.min(0.5, (wh.slide + wh.spin) * 0.04));
          // a burnout pours smoke out behind the spinning tyre
          const fumes = wh.spin > 6 ? 70 : 30;
          if (Math.random() < dt * fumes) this.effects.emit('tiresmoke', p[0] - Math.cos(ang) * 0.4, p[1] - Math.sin(ang) * 0.4, wv.x * 0.2 - Math.cos(ang) * wh.spin * 0.08, wv.y * 0.2 - Math.sin(ang) * wh.spin * 0.08);
          if (mine) screech = Math.max(screech, Math.min(1, (wh.slide + wh.spin) / 10));
        } else if ((wh.slide > 2 || v.speed > 8) && wh.surface < 0.8 && Math.random() < dt * 14) {
          this.effects.emit('dust', p[0], p[1], wv.x * 0.15, wv.y * 0.15);
        }
        if (wh.popped && v.speed > 4 && Math.random() < dt * 20) this.effects.emit('spark', p[0], p[1], wv.x * 0.3, wv.y * 0.3);
      }

      // engine smoke, fire, explosion
      const ep = toWorld(t.x, t.y, ang, v.model.engine);
      if (!v.burnt) {
        if (v.engine < 0.5 && Math.random() < dt * (v.engine < 0.25 ? 18 : 8)) this.effects.emit(v.engine < 0.25 ? 'blacksmoke' : 'smoke', ep[0], ep[1], 0.6, -0.4);
        if (v.engine <= 0) {
          v.fire += dt;
          v.sim.engineOn = v.fire < 2;
          if (Math.random() < dt * 40) this.effects.emit('fire', ep[0] + (Math.random() - 0.5) * 0.8, ep[1] + (Math.random() - 0.5) * 0.8, 0.3, -0.5);
          if (v.fire > 9) this.explode(e, v);
        }
      } else if (Math.random() < dt * 5) this.effects.emit('blacksmoke', t.x, t.y, 0.5, -0.4);

      // the player's car: sounds and HUD
      if (mine) {
        // speed streaks: lines in the world ahead of the car that it rushes past
        const sp = v.speed;
        if (sp > 28 && Math.random() < dt * (sp - 25) * 1.2) {
          const vv = b.getLinearVelocity();
          const d = Math.atan2(vv.y, vv.x), ahead = 10 + Math.random() * 25, side = (Math.random() - 0.5) * 30;
          this.effects.emit('streak', t.x + Math.cos(d) * ahead - Math.sin(d) * side, t.y + Math.sin(d) * ahead + Math.cos(d) * side, vv.x, vv.y);
        }
        this.audio.setPlayerEngine(v.sim.engineOn ? this.engineSound(v) : null);
        if (v.sim.gear > 1 && v.sim.gear !== this.lastGear && v.sim.engineOn) this.audio.play('shift', 0.5, t.x, t.y, 0.9 + Math.random() * 0.2);
        this.lastGear = v.sim.gear;
        if (v.controls.handbrake && !this.lastHandbrake) this.audio.play('handbrake', 0.7, t.x, t.y);
        this.lastHandbrake = v.controls.handbrake;
        this.audio.setHorn(v.horn);
        this.publishHud(v);
        if (!v.model.boat) this.drift.update(dt, v.sim, v.speed);
      }
      if (v.siren) sirens.push({ x: t.x, y: t.y, t: v.lightbarT, yelp: v.yelp, d: listenAt ? Math.hypot(t.x - listenAt.x, t.y - listenAt.y) : 0 });
    }
    sirens.sort((a, b) => a.d - b.d);
    this.audio.setSirens(sirens);
    // nearby running cars
    if (listenAt) {
      const near: { s: EngineSound & { id: number; x: number; y: number }; d: number }[] = [];
      for (const e of ecs.query('vehicle', 'transform')) {
        if (e === this.boarding.vehicle && this.boarding.driving) continue;
        const v = ecs.req(e, 'vehicle');
        if (!v.sim.engineOn || v.burnt) continue;
        const t = ecs.req(e, 'transform');
        const d = Math.hypot(t.x - listenAt.x, t.y - listenAt.y);
        if (d < 55) near.push({ s: { ...this.engineSound(v), id: e, x: t.x, y: t.y }, d });
      }
      near.sort((a, b) => a.d - b.d);
      this.audio.setTrafficEngines(near.map((n) => n.s));
    }
    if (this.wasDriving && !this.boarding.driving) this.drift.reset();
    this.wasDriving = this.boarding.driving;
    if (!this.boarding.driving) {
      this.audio.setPlayerEngine(null);
      this.audio.setHorn(false);
      if (this.hudShown) {
        this.hudShown = false;
        uiStore.set({ vehicle: null });
      }
    }
    this.audio.setScreech(screech);
    this.effects.update(dt);
    // broken hydrants gush for a while
    for (let i = this.sprays.length - 1; i >= 0; i--) {
      const s = this.sprays[i];
      s.t += dt;
      if (s.t > 40) {
        this.sprays.splice(i, 1);
        continue;
      }
      const l = this.audio.listener;
      if (l && Math.hypot(l.x - s.x, l.y - s.y) < 70) this.effects.emit('spray', s.x, s.y, 0, 0, s.t < 30 ? 3 : 1);
    }
  }

  private hudShown = false;
  private lastGear = 1;
  /** Drift score of the player's car. */
  readonly drift = new DriftScore();
  private wasDriving = false;
  private lastHandbrake = false;

  /** Engine voice for a car: the idle firing note by class (big engines low, small ones high). */
  private engineSound(v: Vehicle): EngineSound {
    const TONE: Record<string, number> = { muscle: 30, truck: 27, bus: 26, suv: 33, pickup: 32, van: 34, sedan: 37, taxi: 37, police: 35, compact: 44, sports: 40, super: 46, moto: 50, scooter: 66 };
    return { rpm: v.sim.rpm, idleRpm: v.sim.h.idleRpm, load: v.controls.throttle, tone: TONE[v.model.class] ?? 37 };
  }
  private hudT = 0;
  private publishHud(v: Vehicle): void {
    this.hudT += 1;
    if (this.hudT % 3 !== 0 && this.hudShown) return;
    this.hudShown = true;
    const health = Math.max(0, Math.min(1, (v.engine + v.zones.reduce((a, b) => a + b, 0) / 4) / 2));
    uiStore.set({
      vehicle: {
        name: v.model.name,
        kmh: Math.round(v.speed * 3.6),
        gear: v.sim.gear === -1 ? 'R' : String(v.sim.gear),
        rpm: v.sim.rpm / v.model.handling.redline,
        health,
        lights: v.headlights,
        siren: v.siren,
        indicator: v.indicator,
        police: !!v.model.lightbar,
      },
    });
  }

  private explode(e: Entity, v: Vehicle): void {
    const { ecs, physics } = this.game;
    const t = ecs.req(e, 'transform');
    const body = ecs.req(e, 'body');
    v.burnt = true;
    v.engine = 0;
    v.sim.engineOn = false;
    v.siren = false;
    v.headlights = false;
    for (let i = 0; i < 4; i++) (v.sim.wheels[i].popped = true), (v.rig.popped[i] = true);
    v.rig.dents = [1, 1, 1, 1];
    v.doorFree = v.doorFree.map(() => false);
    this.effects.emit('flash', t.x, t.y);
    this.effects.emit('fire', t.x, t.y, 0, 0, 40);
    this.effects.emit('debris', t.x, t.y, 0, 0, 30);
    this.effects.emit('blacksmoke', t.x, t.y, 0, 0, 16);
    this.audio.hit('boom', 1, t.x, t.y);
    body.applyLinearImpulse({ x: (Math.random() - 0.5) * 3000, y: (Math.random() - 0.5) * 3000 }, body.getWorldPoint({ x: 0.8, y: 0.3 }), true);
    // blast: shove bodies, wreck nearby cars, knock people down
    const R = 7;
    physics.world.queryAABB({ lowerBound: { x: t.x - R, y: t.y - R }, upperBound: { x: t.x + R, y: t.y + R } }, (fix) => {
      const ob = fix.getBody();
      if (ob === body || !ob.isDynamic()) return true;
      const p = ob.getPosition();
      const dx = p.x - t.x, dy = p.y - t.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d > R) return true;
      const k = 1 - d / R;
      ob.applyLinearImpulse({ x: (dx / d) * k * ob.getMass() * 9, y: (dy / d) * k * ob.getMass() * 9 }, p, true);
      const ud = ob.getUserData() as { kind?: string; entity?: Entity } | undefined;
      if (ud?.entity !== undefined) {
        const ov = ecs.get(ud.entity, 'vehicle');
        if (ov && !ov.burnt) ov.engine = Math.min(ov.engine, ov.engine - k * 1.2);
        const rig = ecs.get(ud.entity, 'rig');
        if (rig) rig.fall(2.5);
        if (ecs.has(ud.entity, 'health')) this.game.combat?.damage(ud.entity, 130 * k, { dir: [dx / d, dy / d], amount: 130 * k, kind: 'blast', point: [p.x, p.y] });
      }
      return true;
    });
    if (this.boarding.vehicle === e) this.boarding.eject(true);
    const pl = ecs.query('player', 'transform')[0];
    const pt = pl !== undefined ? ecs.get(pl, 'transform') : undefined;
    if (pt) this.game.camera.shake(Math.max(0.1, 1 - Math.hypot(pt.x - t.x, pt.y - t.y) / 60));
  }

  vehicleNear(x: number, y: number, r: number): Entity[] {
    const out: Entity[] = [];
    for (const e of this.game.ecs.query('vehicle', 'transform')) {
      const t = this.game.ecs.req(e, 'transform');
      if (Math.hypot(t.x - x, t.y - y) < r) out.push(e);
    }
    return out;
  }

  get count(): number {
    return this.game.ecs.query('vehicle').length;
  }
}

const approach = (a: number, b: number, d: number) => (a < b ? Math.min(b, a + d) : Math.max(b, a - d));

function hashUnit(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}
