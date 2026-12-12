import { Container, Graphics, Sprite } from 'pixi.js';
import { Levels } from '../game/levels';
import type { Body } from 'planck';
import type { Game } from '../game/Game';
import type { Entity } from '../engine/ecs';
import type { Building, Vec } from '../map/types';
import type { Door } from '../peds/navgraph';
import { pointInPoly } from '../map/geom';
import { planInterior, toWorld as toWorldPt } from '../interior/plan';
import { stairPoint } from '../interior/stairs';
import type { Fixture } from 'planck';
import type { Lane } from '../map/build';
import { seatNpc, spawnNpc, unseatNpc } from '../game/npc';
import { spawnVehicle } from '../vehicles/vehicle';
import { DEFAULT_COLORS } from '../vehicles/model';
import { canSee, fightStep, makeFighter, type Fighter } from '../combat/ai';
import type { HitInfo } from '../combat/combat';
import type { WeaponId } from '../combat/weapons';
import { cashCarried, payCash, respawn } from '../game/respawn';
import { uiStore } from '../ui/store';

/**
 * Police and the wanted level (Step 10).
 *
 * Crimes only count when the police learn about them: an officer sees it, a witness phones it in
 * (peds.ts), or a store camera records it. Heat turns into 1–5 stars. While officers can see the
 * player they chase; once they lose sight they search around the last known position, and
 * staying out of that zone (or hidden) long enough, or a respray at a garage while unseen, ends
 * the wanted level. Cars chase along the road graph and drive straight at the suspect once they
 * see them, cops on foot arrest unarmed suspects and shoot armed ones, 3★ adds roadblocks with
 * spike strips, 4★ a helicopter with a searchlight, 5★ SWAT vans.
 */

const POINTS: Record<string, number> = {
  gunfire: 10, shooting: 22, assault: 7, murder: 40, hit_ped: 12, threat: 3, car_theft: 6, carjack: 14, break_in: 4,
  cop_assault: 35, cop_shot: 55, cop_killed: 100, witness: 5, robbery: 30, tampering: 4,
};
const CALLS: Record<string, string> = {
  robbery: 'an armed robbery', tampering: 'somebody tampering with an ATM', gunfire: 'shots fired', shooting: 'a shooting', assault: 'an assault', murder: 'a homicide', hit_ped: 'a hit-and-run', threat: 'a disturbance',
  car_theft: 'a vehicle theft', carjack: 'a carjacking', break_in: 'a vehicle break-in', cop_assault: 'an officer assaulted',
  cop_shot: 'an officer shot', cop_killed: 'an officer down', witness: 'a disturbance',
};
const STAR_HEAT = [0, 1, 35, 100, 220, 420];
/** The wanted level rises one star at a time; going from n to n+1 stars needs RISE_GAP[n] seconds at n. */
const RISE_GAP = [0, 8, 14, 22, 30];
/** The same kind of crime reported again within REPEAT_S seconds counts REPEAT_K as much. */
const REPEAT_S = 15;
const REPEAT_K = 0.6;
/** How much more a crime counts when an officer sees it. */
const OFFICER_K = 1.2;
const UNITS_FOR = [0, 2, 3, 4, 5, 6];
/** Crimes loud enough to be heard through a building. */
const LOUD = new Set(['gunfire', 'shooting', 'murder', 'cop_shot', 'cop_killed']);
const CAMERA_TYPES = new Set(['store', 'minimarket', 'gas_store', 'gunshop', 'bar', 'restaurant', 'hotel', 'clinic', 'jewelry', 'bank', 'mall', 'fastfood', 'pharmacy', 'electronics', 'nightclub', 'gym']);
const PHONETIC = ['Adam', 'Lincoln', 'Mary', 'Tom', 'King', 'Edward', 'Union', 'Victor'];
const COLOR_NAMES: [number, string][] = [
  [0xf3f3f0, 'white'], [0xc8102e, 'red'], [0x1f4fa3, 'blue'], [0x2a2a2e, 'black'], [0x8c9097, 'grey'], [0x2d6a4f, 'green'], [0xd9a441, 'gold'],
  [0x6b2737, 'maroon'], [0x9cc5e8, 'light blue'], [0xe7e1d0, 'cream'], [0x3a3f47, 'dark grey'], [0xe86a1c, 'orange'], [0xf2c230, 'yellow'],
];

const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

interface Target {
  e: Entity;
  p: Vec;
  v: Vec;
  car: Entity | null;
  speed: number;
  inside: boolean;
  handsUp: boolean;
  bodies: Body[];
}

type CopState = 'car' | 'foot' | 'board' | 'dead';

interface Cop {
  e: Entity;
  unit: Unit;
  state: CopState;
  fighter: Fighter;
  swat: boolean;
  t: number;
  /** Seconds left on the stairs (out of sight). */
  climbT?: number;
  /** The building this officer is inside (searching it). */
  inB?: Building;
  /** Hidden on a floor the player is not on (see setVirtual). */
  virtual?: boolean;
  /** Building search: the floor and room this officer is clearing. */
  goLevel?: number;
  room?: number;
  roomT?: number;
  /** Cordon: which door post. */
  post?: number;
  /** Investigating: spots still to check, and time spent looking round the current one. */
  inv?: Vec[];
  invT?: number;
  /** Sight: next check, in sight now, seconds since last seen, and where. */
  seeT?: number;
  sees?: boolean;
  lostT?: number;
  lastSeen?: Vec;
  /** Rooms (level*1000+index) this officer couldn't reach: tried again last. */
  skip?: Set<number>;
  /** Seconds spent at a locked door (then it gets kicked in). */
  kickT?: number;
}

/**
 * What a unit is doing: chasing a suspect in sight, investigating a fresh report on foot, holding
 * a cordon round a building, clearing a building room by room, searching the area by car, manning
 * a roadblock, or leaving.
 */
type UnitMode = 'pursue' | 'investigate' | 'cordon' | 'clear' | 'search' | 'block' | 'leave';

/** A building being searched: floors, and the rooms cleared on each. */
interface BSearch {
  b: Building;
  floors: number;
  cleared: Map<number, Set<number>>;
  /** Where shots were last heard inside (searched from there first). */
  hint: Vec | null;
  t: number;
  saidFloor: Set<number>;
}

/** Tape across a building's doors and an officer at each. */
interface Cordon {
  b: Building;
  posts: { p: Vec; face: number }[];
  tape: Graphics;
  up: boolean;
  next: number;
}

type NpcC = { gx?: number; gy?: number; face?: number };
type CharC = { level?: number; aim?: boolean; walkSpeed: number; runSpeed: number };
const NO_SEARCH = new Set(['stairs', 'elevator', 'roof']);
// (the same as the floor label on screen: ground, 1st, 2nd...)
const ORD = ['ground', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const floorName = (l: number) => (l < ORD.length ? `the ${ORD[l]} floor` : `floor ${l}`);
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const BLD_NAME: Partial<Record<Building['type'], string>> = { apartment: 'apartment block', gas_store: 'gas station', fastfood: 'fast food place', minimarket: 'minimarket', gunshop: 'gun shop' };
const bldName = (b: Building) => BLD_NAME[b.type] ?? b.type;
function circleOf(poly: Vec[]): [Vec, number] {
  const c: Vec = [0, 0];
  for (const p of poly) (c[0] += p[0] / poly.length), (c[1] += p[1] / poly.length);
  let r = 0;
  for (const p of poly) r = Math.max(r, Math.hypot(p[0] - c[0], p[1] - c[1]));
  return [c, r];
}

interface Unit {
  id: number;
  call: string;
  car: Entity;
  swat: boolean;
  cops: Cop[];
  mode: UnitMode;
  role: 'chase' | 'box';
  route: Vec[] | null;
  routeI: number;
  routeT: number;
  routeGoal: Vec | null;
  searchAt: Vec | null;
  los: boolean;
  stuckT: number;
  revT: number;
  stopT: number;
  block?: Roadblock;
  /** A standing building job (kept until the building search ends). */
  task?: 'cordon' | 'clear';
  /** Investigation finished: on to an area search. */
  invDone?: boolean;
  /** Seconds the car has hardly moved (from idleP). */
  idleT: number;
  idleP?: Vec;
}

interface Roadblock {
  p: Vec;
  t: Vec;
  strip: [Vec, Vec];
  view: Graphics;
  units: Unit[];
  hit: boolean;
  age: number;
  kind: 'chase' | 'perimeter';
  spikes: boolean;
  /** Lanes closed to traffic (perimeter). */
  lanes: string[];
  /** Which area the perimeter is round. */
  area?: string;
}

interface Heli {
  p: Vec;
  v: Vec;
  angle: number;
  light: Vec;
  leaving: boolean;
  view: Container;
  rotor: Graphics;
  shadow: Container;
  beam: Graphics;
  spin: number;
  /** Seconds on scene (it has to refuel eventually). */
  t: number;
  /** Had the suspect in the light last step. */
  saw: boolean;
  /** Seconds to the next radio call-out while tracking. */
  callT: number;
}

export interface RadioLine {
  id: number;
  who: string;
  text: string;
  t: number;
}

export class Police {
  heat = 0;
  stars = 0;
  /** Where the police last saw (or were told about) the player. */
  lastKnown: Vec | null = null;
  /**
   * The search area while the police have lost sight of the player: a circle round the last
   * known position (offset a little, so it doesn't pinpoint them), shown on the maps.
   */
  zone: { c: Vec; r: number } | null = null;
  /** Seconds since an officer last saw the player. */
  seenT = 99;
  /** The building the police believe the suspect is in (null: out in the open), and the floor if they know it. */
  intelBld: Building | null = null;
  intelLevel: number | null = null;
  /** How far off lastKnown may be (m): exact when seen, rough from a phone call. */
  intelR = 0;
  private bs: BSearch | null = null;
  private cordon: Cordon | null = null;
  private seenLevel = 0;
  private incidentT = 0;
  private everSeen = false;
  /** Searching: wanted, but nobody can see the player right now. */
  get searching(): boolean {
    return this.stars > 0 && this.seenT > 3;
  }
  readonly units: Unit[] = [];
  private blocks: Roadblock[] = [];
  private heli: Heli | null = null;
  /** The car the police are looking for (null: on foot). */
  private descCar: Entity | null = null;
  private lostT = 0;
  private lookT = 0;
  private spawnT = 0;
  private blockT = 8;
  private perimT = 0;
  /** The helicopter can't come back before this time (gone to refuel). */
  private heliCool = 0;
  /** The helicopter has the suspect in its searchlight right now. */
  private heliSees = false;
  /** Tree canopies and gas station canopies (cover from the air), by 24 m cell. */
  private coverGrid: Map<number, { x: number; y: number; r: number; w?: number; h?: number; rot?: number }[]> | null = null;
  /** Areas whose road closure has been announced. */
  private perimSaid = new Set<string>();
  private arrestT = 0;
  private tackleT = 0;
  private copShotT = 99;
  private time = 0;
  /** When the wanted level last went up. */
  private riseT = -1e9;
  /** When each kind of crime was last reported (repeats count less). */
  private recent = new Map<string, number>();
  /** Officers the player has already shot or hit (only the first hit on each counts). */
  private hitCops = new Set<Entity>();
  private nextId = 1;
  private pending: { t: number; kind: string; p: Vec; alarm?: boolean }[] = [];
  /** Store cameras (robbery module): does a working camera see this spot? null = not one of those stores. */
  cameraCheck: ((p: Vec) => boolean | null) | null = null;
  private radio: RadioLine[] = [];
  private radioN = 0;
  private hudKey = '';
  private cameras: { poly: Vec[]; x0: number; y0: number; x1: number; y1: number }[] = [];
  private pursuitSaid = false;

  constructor(private game: Game) {
    const peds = game.peds;
    if (peds) {
      peds.onPoliceCalled = (p, kind) => this.report(kind, p, POINTS[kind] ?? POINTS.witness, 'call');
      peds.onCrime = (kind, p) => this.onCrime(kind, p);
      const seen = new Set<string>();
      for (const d of peds.graph.doors) {
        if (!CAMERA_TYPES.has(d.b.type) || seen.has(d.b.id)) continue;
        seen.add(d.b.id);
        const xs = d.b.poly.map((q) => q[0]), ys = d.b.poly.map((q) => q[1]);
        this.cameras.push({ poly: d.b.poly, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
      }
    }
    game.combat?.hurt.push((v, info, died) => this.hurt(v, info, died));
  }

  // --- the player ---------------------------------------------------------------------------------

  private target(): Target | null {
    const { ecs } = this.game;
    const e = ecs.query('player', 'transform')[0];
    if (e === undefined) return null;
    const h = ecs.get(e, 'health');
    if (h?.dead) return null;
    const t = ecs.req(e, 'transform');
    const b = ecs.get(e, 'body');
    const c = ecs.get(e, 'character');
    const bodies: Body[] = b ? [b] : [];
    const car = this.game.combat?.carOf(e) ?? null;
    if (car !== null) {
      const ct = ecs.req(car, 'transform');
      const cb = ecs.req(car, 'body');
      bodies.push(cb);
      const v = cb.getLinearVelocity();
      return { e, p: [ct.x, ct.y], v: [v.x, v.y], car, speed: Math.hypot(v.x, v.y), inside: false, handsUp: false, bodies };
    }
    const v = b?.getLinearVelocity() ?? { x: 0, y: 0 };
    return {
      e, p: [t.x, t.y], v: [v.x, v.y], car: null, speed: Math.hypot(v.x, v.y),
      inside: !!this.game.interiors?.current, handsUp: !!c?.handsUp, bodies,
    };
  }

  // --- crimes and reports ---------------------------------------------------------------------------

  /** A silent alarm: the police hear of it after `delay` seconds, whoever saw what. */
  alarm(kind: string, p: Vec, delay: number): void {
    this.pending.push({ t: delay, kind, p, alarm: true });
  }

  private onCrime(kind: string, p: Vec): void {
    const pts = POINTS[kind] ?? POINTS.witness;
    if (this.bs && LOUD.has(kind) && pointInPoly(p, this.bs.b.poly) && this.seenT > 3) this.heard(p);
    if (this.officerSees(p)) return this.report(kind, p, pts * OFFICER_K, 'officer');
    const cam = this.cameraCheck?.(p) ?? null;
    if (cam === true || (cam === null && this.cameras.some((c) => p[0] > c.x0 && p[0] < c.x1 && p[1] > c.y0 && p[1] < c.y1 && inPoly(p, c.poly)))) {
      this.pending.push({ t: 6, kind, p });
    }
    // otherwise only if a witness phones it in (peds.onPoliceCalled)
  }

  /** Is any officer close enough to see this spot? */
  private officerSees(p: Vec): boolean {
    for (const u of this.units)
      for (const k of u.cops) {
        if (k.state === 'dead') continue;
        const at = this.copPos(k);
        if (!at || dist(at, p) > 50) continue;
        if (canSee(this.game, at, p, this.ignoreFor(k))) return true;
      }
    if (this.heli && !this.heli.leaving && dist(this.heli.light, p) < 14) return true;
    return false;
  }

  private report(kind: string, p: Vec, pts: number, how: 'officer' | 'call' | 'camera'): void {
    const tg = this.target();
    if (!tg) return;
    const before = this.stars;
    const last = this.recent.get(kind);
    this.recent.set(kind, this.time);
    if (last !== undefined && this.time - last < REPEAT_S && kind !== 'cop_killed') pts *= REPEAT_K;
    this.heat += pts;
    if (before === 0) {
      this.stars = 1;
      this.riseT = this.time;
    }
    if (before === 0) (this.incidentT = this.time), (this.everSeen = false);
    if (how === 'officer') this.sighted(tg);
    else if (this.seenT > 3) {
      this.setIntel(p, how, tg);
      if (before === 0) this.descCar = tg.car;
    }
    const street = this.street(p);
    if (before === 0) {
      const src = how === 'call' ? 'Caller reports' : how === 'camera' ? 'Store alarm and camera footage,' : 'Officer reports';
      const where = this.intelBld && how !== 'officer' ? `inside the ${bldName(this.intelBld)}${street ? ` on ${street}` : ''}` : street ? `on ${street}` : 'in the area';
      this.say('Dispatch', `${src} ${CALLS[kind] ?? 'a crime'} ${where}. Units respond.`);
      this.spawnT = 1.5;
      this.pursuitSaid = false;
    } else this.tryRise();
  }

  /**
   * What a phone call or camera tells the police: a crime inside a building gives the building
   * (a camera also the floor), never the room; one in the open gives a rough spot.
   */
  private setIntel(p: Vec, how: 'call' | 'camera', tg: Target): void {
    const b = this.bldAt(p);
    // a vague call from out in the street doesn't undo knowing which building they are in
    if (!b && this.intelBld && dist(p, circleOf(this.intelBld.poly)[0]) < circleOf(this.intelBld.poly)[1] + 40) return;
    this.zone = null;
    if (b) {
      if (this.intelBld !== b) this.intelLevel = null;
      this.intelBld = b;
      if (how === 'camera') this.intelLevel = this.game.ecs.get(tg.e, 'character')?.level ?? 0;
      const door = this.nearestDoor(b, p);
      this.lastKnown = door ? door.out : circleOf(b.poly)[0];
      this.intelR = circleOf(b.poly)[1];
      return;
    }
    this.intelBld = null;
    this.intelLevel = null;
    const j = how === 'camera' ? 4 : rnd(10, 22);
    const a = Math.random() * Math.PI * 2;
    this.lastKnown = [p[0] + Math.cos(a) * j, p[1] + Math.sin(a) * j];
    this.intelR = j + 12;
  }

  /** One more star, if the heat is there and the last rise was long enough ago. */
  private tryRise(): void {
    if (this.stars <= 0 || this.stars >= 5) return;
    if (this.heat < STAR_HEAT[this.stars + 1] || this.time - this.riseT < RISE_GAP[this.stars]) return;
    this.stars++;
    this.riseT = this.time;
    const msg = ['', '', 'All units, suspect is armed and dangerous.', 'Roadblocks authorised. Air support requested.', 'Air 1 en route.', 'SWAT is rolling. Use of lethal force authorised.'];
    this.say('Dispatch', msg[this.stars] || 'Additional units responding.');
  }

  private hurt(victim: Entity, info: HitInfo, died: boolean): void {
    const cop = this.copOf(victim);
    if (!cop) return;
    const { ecs } = this.game;
    const byPlayer = info.from !== undefined && ecs.has(info.from, 'player');
    if (died) {
      cop.state = 'dead';
      cop.t = 0;
      const v = ecs.get(cop.unit.car, 'vehicle');
      if (v?.driver === victim) v.driver = null;
      v?.occupants.delete(victim);
      this.say(cop.unit.call, 'Officer down! Officer down!');
    }
    if (!byPlayer) return;
    this.copShotT = 0;
    const t = ecs.get(victim, 'transform');
    const p: Vec = t ? [t.x, t.y] : this.lastKnown ?? [0, 0];
    const kind = died ? 'cop_killed' : info.kind === 'punch' ? 'cop_assault' : 'cop_shot';
    // only the first hit on each officer counts as shooting them; killing them counts again
    if (!died && this.hitCops.has(victim)) return;
    this.hitCops.add(victim);
    this.report(kind, p, POINTS[kind], 'officer');
  }

  private copOf(e: Entity): Cop | undefined {
    for (const u of this.units) for (const k of u.cops) if (k.e === e) return k;
    return undefined;
  }

  // --- fixed step -----------------------------------------------------------------------------------

  fixed(dt: number): void {
    this.time += dt;
    const tg = this.target();
    for (const q of this.pending) q.t -= dt;
    for (const q of this.pending.filter((q) => q.t <= 0)) {
      // cameras shot out before the footage went out report nothing
      if (!q.alarm && this.cameraCheck?.(q.p) === false) continue;
      this.report(q.kind, q.p, POINTS[q.kind] ?? POINTS.witness, 'camera');
    }
    this.pending = this.pending.filter((q) => q.t > 0);
    this.copShotT += dt;

    if (this.stars > 0 && tg) {
      const was = this.seenT;
      this.seenT += dt;
      if (was <= 3 && this.seenT > 3) this.onLost(tg);
      this.lookT -= dt;
      if (this.lookT <= 0) {
        this.lookT = 0.2;
        if (this.look(tg)) this.sighted(tg);
      }
      this.tryRise();
      // fleeing in plain sight slowly makes it worse (up to 2 stars on its own)
      if (this.seenT < 1 && tg.speed > 5 && this.heat < STAR_HEAT[3] - 1) {
        this.heat = Math.min(STAR_HEAT[3] - 1, this.heat + dt * 1.2);
        if (this.stars < 2 && this.heat >= STAR_HEAT[2] && this.time - this.riseT >= RISE_GAP[1]) (this.stars = 2), (this.riseT = this.time), this.say('Dispatch', 'Suspect is evading. Additional units respond.');
      }
      this.evasion(tg, dt);
    }
    if (this.stars > 0 && tg) this.manageUnits(tg, dt);
    this.assign();
    this.stepSearch(dt);
    for (const u of [...this.units]) this.stepUnit(u, tg, dt);
    this.stepBlocks(tg, dt);
    this.stepHeli(tg, dt);
    if (this.stars > 0 && tg) this.arrestCheck(tg, dt);
    else this.arrestT = 0;
  }

  /** Can any officer (or the helicopter) see the player right now? */
  private look(tg: Target): boolean {
    const mismatch = this.searching && tg.car !== this.descCar;
    // from the air: out in the open or up on a roof, in the searchlight, not under cover
    const h = this.heli;
    const roof = !!this.game.interiors?.current?.onRoof;
    this.heliSees = !!h && !h.leaving && (!tg.inside || roof) && dist(h.light, tg.p) < (mismatch ? 6 : 11) && !this.covered(tg.p);
    for (const u of this.units) {
      for (const k of u.cops) {
        // on foot each officer keeps track of what they can see (stepCop); from a car nobody
        // sees into a building
        if (k.state === 'foot') {
          if (k.sees) return true;
          continue;
        }
        if (k.state !== 'car' || tg.inside) continue;
        const at = this.copPos(k);
        if (!at) continue;
        const d = dist(at, tg.p);
        const range = mismatch ? 11 : k.state === 'car' ? 48 : 38;
        if (d > range) continue;
        const ok = canSee(this.game, at, tg.p, [...this.ignoreFor(k), ...tg.bodies]);
        if (k.state === 'car') u.los = ok;
        if (ok) return true;
      }
    }
    return this.heliSees;
  }

  private sighted(tg: Target): void {
    const was = this.seenT;
    this.seenT = 0;
    this.lostT = 0;
    this.lastKnown = tg.p;
    this.zone = null;
    this.intelR = 0;
    this.everSeen = true;
    const cur = this.game.interiors?.current;
    if (tg.inside && cur) {
      // (up on the roof counts: the roof is one level above the top floor)
      this.intelBld = cur.b;
      this.intelLevel = cur.level;
      this.seenLevel = cur.level;
      // they are on the move: the rooms of this floor need checking again
      if (this.bs?.b === cur.b) this.bs.cleared.get(cur.level)?.clear(), this.bs.saidFloor.delete(cur.level);
    } else {
      this.intelBld = null;
      this.intelLevel = null;
    }
    if (was > 3 && this.stars > 0) {
      if (tg.car !== this.descCar && this.descCar !== null && tg.car !== null) this.say(this.anyCall(), `Suspect switched vehicles, now in a ${this.carDesc(tg.car)}.`);
      else if (tg.inside && cur?.onRoof) this.say(this.heliSees ? 'Air 1' : this.anyCall(), `Visual on the suspect, on the roof of the ${bldName(cur.b)}!`);
      else this.say(this.heliSees ? 'Air 1' : this.anyCall(), `Visual on the suspect${this.street(tg.p) ? `, ${this.street(tg.p)}` : ''}.`);
    }
    if (!this.pursuitSaid && this.stars > 0) {
      this.pursuitSaid = true;
      const what = tg.car !== null ? `in a ${this.carDesc(tg.car)}` : 'on foot';
      const dir = tg.speed > 3 ? `, heading ${compass(Math.atan2(tg.v[1], tg.v[0]))}` : '';
      this.say(this.anyCall(), `In pursuit, suspect ${what}${dir}${this.street(tg.p) ? ` on ${this.street(tg.p)}` : ''}.`);
    }
    this.descCar = tg.car;
  }

  private evasion(tg: Target, dt: number): void {
    if (!this.searching || !this.lastKnown) {
      this.lostT = 0;
      return;
    }
    // a building search runs its own clock (it ends when every room is clear)
    if (this.bs) {
      this.lostT = 0;
      return;
    }
    if (!this.zone) {
      const R = this.searchR;
      const a = Math.random() * Math.PI * 2, o = Math.random() * R * 0.35;
      this.zone = { c: [this.lastKnown[0] + Math.cos(a) * o, this.lastKnown[1] + Math.sin(a) * o], r: R };
      if (this.everSeen) this.say(this.anyCall(), `Lost visual. Searching the area${this.street(this.zone.c) ? ` round ${this.street(this.zone.c)}` : ''}.`);
    }
    this.zone.r = this.searchR;
    const out = dist(tg.p, this.zone.c) > this.zone.r;
    const lim = 8 + 4 * this.stars;
    // still checking out the scene: the case isn't dropped before they have even looked
    if (this.units.some((u) => u.mode === 'investigate')) {
      this.lostT = Math.min(this.lostT + dt * 0.15, lim * 0.6);
      return;
    }
    this.lostT += dt * (out ? 1 : tg.inside ? 0.45 : 0.25);
    if (this.lostT > lim) this.standDown('lost');
  }

  /**
   * Sight just lost. If the suspect was seen going into (or inside) the building they are in now,
   * the police know which building; otherwise it's a search of the streets.
   */
  private onLost(tg: Target): void {
    if (this.intelBld || !tg.inside || !this.lastKnown) return;
    const cur = this.game.interiors?.current;
    if (!cur || cur.onRoof) return;
    const inside = pointInPoly(this.lastKnown, cur.b.poly);
    if (!inside && !this.doorsOf(cur.b).some((d) => dist(d.out, this.lastKnown!) < 9)) return;
    this.intelBld = cur.b;
    this.intelLevel = inside ? this.seenLevel : 0;
    this.say(this.anyCall(), `Suspect went into the ${bldName(cur.b)}${this.street(this.lastKnown) ? ` on ${this.street(this.lastKnown)}` : ''}. Lock it down.`);
  }

  /** Where the search is centred (the zone, or the last known position). */
  private get searchC(): Vec | null {
    return this.zone?.c ?? this.lastKnown;
  }

  /** 0..1: how close an unseen player is to losing the police. */
  get lostK(): number {
    return this.stars > 0 ? clamp(this.lostT / (8 + 4 * this.stars), 0, 1) : 0;
  }

  /** The helicopter, for the minimap. */
  get heliPos(): Vec | null {
    return this.heli && !this.heli.leaving ? this.heli.p : null;
  }

  get searchR(): number {
    return 40 + 22 * this.stars;
  }

  // --- units ----------------------------------------------------------------------------------------

  private manageUnits(tg: Target, dt: number): void {
    this.spawnT -= dt;
    const active = this.units.filter((u) => u.mode !== 'block' && u.mode !== 'leave').length;
    if (active < UNITS_FOR[this.stars] && this.spawnT <= 0) {
      const swats = this.units.filter((u) => u.swat && u.mode !== 'leave').length;
      const centre = this.searching && this.searchC ? this.searchC : tg.p;
      this.spawnUnit(this.stars >= 5 && swats < 2, centre);
      this.spawnT = this.searching ? 6 : 3.5;
    }
    const needHeli = this.heliNeeded();
    if (needHeli && !this.heli) this.spawnHeli(tg);
    if (!needHeli && this.heli && !this.heli.leaving) this.heli.leaving = true;
    // roadblocks ahead of a fleeing car
    this.stepPerimeter(tg, dt);
    this.blockT -= dt;
    if (this.stars >= 2 && !this.searching && tg.car !== null && tg.speed > 10 && this.blockT <= 0 && this.blocks.length < 2) {
      this.blockT = this.tryRoadblock(tg) ? 26 : 4;
    }
  }

  private spawnUnit(swat: boolean, near: Vec): Unit | null {
    const game = this.game;
    const traffic = game.traffic;
    const vm = game.vehicles;
    if (!traffic || !vm) return null;
    const lanes = traffic.graph.lanesNear(near, 170);
    const view = game.camera.viewRect(12);
    for (let tries = 0; tries < 50; tries++) {
      const lane = lanes[Math.floor(Math.random() * lanes.length)];
      if (!lane || lane.line.length < 24) continue;
      const s = rnd(8, lane.line.length - 8);
      const { p, t } = lane.line.at(s);
      const d = dist(p, near);
      if (d < 70 || d > 150) continue;
      // facing the scene (most of the time)
      if (tries < 35 && ((near[0] - p[0]) * t[0] + (near[1] - p[1]) * t[1]) / d < 0.2) continue;
      if (p[0] > view.x0 && p[0] < view.x1 && p[1] > view.y0 && p[1] < view.y1) continue;
      if (vm.vehicleNear(p[0], p[1], 9).length) continue;
      const modelId = swat ? (vm.models.has('van') ? 'van' : 'policesuv') : Math.random() < 0.35 && vm.models.has('policesuv') ? 'policesuv' : 'police';
      const u = this.makeUnit(modelId, p, Math.atan2(t[1], t[0]), swat, swat ? 4 : this.stars >= 3 || Math.random() < 0.6 ? 2 : 1);
      game.levels.set(u.car, Levels.ofLane(lane, s));
      game.ecs.req(u.car, 'body').setLinearVelocity({ x: t[0] * 12, y: t[1] * 12 });
      return u;
    }
    return null;
  }

  private makeUnit(modelId: string, p: Vec, angle: number, swat: boolean, crew: number): Unit {
    const game = this.game;
    const { ecs } = game;
    const model = game.vehicles!.model(modelId);
    const e = spawnVehicle(game, model, p[0], p[1], angle, { engineOn: true, headlights: true, color: swat ? 0x1c2230 : undefined });
    const v = ecs.req(e, 'vehicle');
    v.ai = true;
    v.keep = true;
    v.siren = !!model.lightbar;
    v.lightbarT = Math.random() * 3;
    const id = this.nextId++;
    const u: Unit = {
      id, call: swat ? `SWAT ${id}` : `${1 + (id % 9)}-${PHONETIC[id % PHONETIC.length]}-${10 + ((id * 7) % 40)}`,
      car: e, swat, cops: [], mode: 'pursue', role: id % 2 ? 'chase' : 'box', route: null, routeI: 0, routeT: 0, routeGoal: null,
      searchAt: null, los: false, stuckT: 0, revT: 0, stopT: 0, idleT: 0,
    };
    for (let i = 0; i < crew; i++) {
      const ce = spawnNpc(game, p[0], p[1], Math.random(), swat ? 'swat' : 'cop', swat ? 0x202226 : 0x1d2433);
      seatNpc(game, ce);
      v.occupants.add(ce);
      const h = ecs.req(ce, 'health');
      h.armor = swat ? 100 : 25;
      const c = ecs.req(ce, 'character');
      c.runSpeed = swat ? 4.2 : 4.0;
      c.sprintSpeed = 6;
      const weapon: WeaponId = swat ? 'rifle' : this.stars >= 3 && i === 1 ? (Math.random() < 0.5 ? 'shotgun' : 'smg') : 'pistol';
      game.combat?.arm(ce, weapon);
      const f = makeFighter(ce, swat ? 0.62 : 0.45, swat ? [10, 22] : weapon === 'shotgun' ? [4, 10] : [6, 16]);
      u.cops.push({ e: ce, unit: u, state: 'car', fighter: f, swat, t: 0 });
    }
    v.driver = u.cops[0]?.e ?? null;
    this.units.push(u);
    return u;
  }

  private copPos(k: Cop): Vec | null {
    const t = this.game.ecs.get(k.state === 'car' ? k.unit.car : k.e, 'transform');
    return t ? [t.x, t.y] : null;
  }

  private ignoreFor(k: Cop): Body[] {
    const out: Body[] = [];
    const cb = this.game.ecs.get(k.unit.car, 'body');
    if (cb) out.push(cb);
    const b = this.game.ecs.get(k.e, 'body');
    if (b) out.push(b);
    return out;
  }

  /** Cops on foot near the suspect may shoot (true) or only arrest (false). */
  private lethal(tg: Target): boolean {
    if (tg.handsUp) return false;
    if (this.stars >= 3 || this.copShotT < 20) return true;
    const armed = this.game.combat?.playerArmed() ?? false;
    return this.stars >= 2 && (armed || tg.car !== null);
  }

  private stepUnit(u: Unit, tg: Target | null, dt: number): void {
    const { ecs } = this.game;
    const v = ecs.get(u.car, 'vehicle');
    const ct = ecs.get(u.car, 'transform');
    if (!v || !ct) {
      // the car is gone (despawned or flushed): forget the unit
      this.dropUnit(u, false);
      return;
    }
    // (getting into a car clears `keep` on every other car; police cars despawn only through us)
    v.keep = true;
    const P: Vec = [ct.x, ct.y];
    const pd = tg ? dist(P, tg.p) : 1e9;
    const view = this.game.camera.viewRect(10);
    const visible = P[0] > view.x0 && P[0] < view.x1 && P[1] > view.y0 && P[1] < view.y1;
    // tidy up: far away (or leaving and out of sight)
    if (!visible && (pd > 320 || (u.mode === 'leave' && pd > 110))) {
      this.dropUnit(u, true);
      return;
    }
    if (u.mode === 'leave') v.siren = false;
    v.yelp = u.mode === 'pursue' && pd < 70;

    // cops on foot
    for (const k of u.cops) this.stepCop(k, tg, dt);

    // get out: the suspect is on foot nearby, or stopped
    const carCops = u.cops.filter((k) => k.state === 'car');
    if (tg && carCops.length && u.mode !== 'leave') {
      const slow = Math.abs(v.sim.vLong) < 3;
      let want = false;
      if (u.mode === 'pursue') {
        const tracked = this.seenT <= 3;
        want = tg.car === null ? (tg.inside ? pd < 34 && tracked : pd < 16) : tg.speed < 2 && pd < 14;
      } else if ((u.mode === 'cordon' || u.mode === 'clear') && this.intelBld) {
        const door = this.nearestDoor(this.intelBld, P);
        const dd = door ? dist(P, door.out) : 1e9;
        want = dd < 45 || (dd < 100 && u.idleT > 4);
      } else if (u.mode === 'investigate' && this.lastKnown) want = dist(P, this.lastKnown) < 32 || (dist(P, this.lastKnown) < 90 && u.idleT > 4);
      // stuck in traffic (or behind another police car) near the scene: walk the rest
      // (going nowhere: judged by ground covered, not speed, so a car rocking back and forth counts)
      if (!u.idleP || dist(P, u.idleP) > 5) (u.idleP = [P[0], P[1]]), (u.idleT = 0);
      else u.idleT += dt;
      if (want && slow) u.stopT += dt;
      else u.stopT = 0;
      if (u.stopT > (tg.car === null ? 0.2 : 1.2) || u.mode === 'block') this.dismount(u);
    }
    if (v.burnt || v.engine <= 0) this.dismount(u);

    // driving
    const c = v.controls;
    const driverOk = v.driver !== null && u.cops.some((k) => k.e === v.driver && k.state === 'car');
    if (!driverOk || u.mode === 'block' || v.burnt) {
      c.throttle = 0;
      c.steer = 0;
      c.brake = 1;
      c.handbrake = Math.abs(v.sim.vLong) < 1;
      return;
    }
    this.drive(u, v, P, ct.angle, tg, pd, dt);
  }

  private drive(u: Unit, v: import('../vehicles/vehicle').Vehicle, P: Vec, ang: number, tg: Target | null, pd: number, dt: number): void {
    const c = v.controls;
    const m = v.model;
    const vl = v.sim.vLong;
    const fwd: Vec = [Math.cos(ang), Math.sin(ang)];
    if (u.revT > 0) {
      u.revT -= dt;
      c.throttle = 0;
      c.brake = 0.8;
      c.handbrake = false;
      c.steer = -Math.sign(v.sim.steerAngle || 1) * 0.7;
      return;
    }
    let aim: Vec | null = null;
    let vT = 30;
    let goal: Vec;
    if (u.mode === 'pursue' && tg) {
      goal = tg.p;
      if (u.los && pd < 55 && this.seenT < 1) {
        // straight at them: lead the target, the second car cuts ahead, PIT from behind
        const sp = tg.speed;
        const tf: Vec = sp > 1 ? [tg.v[0] / sp, tg.v[1] / sp] : fwd;
        if (tg.car === null) {
          aim = tg.p;
          vT = clamp((pd - 7) * 0.9, 0, 14);
        } else if (u.role === 'box' && sp > 8 && pd < 40) {
          aim = [tg.p[0] + tg.v[0] * 1.4, tg.p[1] + tg.v[1] * 1.4];
          vT = sp + 6;
        } else if (pd < 10 && sp > 8 && (P[0] - tg.p[0]) * tf[0] + (P[1] - tg.p[1]) * tf[1] < 0) {
          const side = Math.sign((P[0] - tg.p[0]) * -tf[1] + (P[1] - tg.p[1]) * tf[0]) || 1;
          aim = [tg.p[0] - tf[0] * 1.8 - tf[1] * side * 0.9, tg.p[1] - tf[1] * 1.8 + tf[0] * side * 0.9];
          vT = sp + 3;
        } else {
          const lead = clamp(pd / 30, 0.2, 1);
          aim = [tg.p[0] + tg.v[0] * lead, tg.p[1] + tg.v[1] * lead];
          vT = pd < 15 ? sp + 4 : 36;
        }
      }
    } else if ((u.mode === 'cordon' || u.mode === 'clear') && this.intelBld) {
      // to the building's door (the cordon parks by it, the search team goes in)
      // (close enough: pull over and walk the rest)
      goal = this.nearestDoor(this.intelBld, P)?.out ?? this.lastKnown ?? P;
      vT = dist(P, goal) < 42 ? 0 : dist(P, goal) < 70 ? 9 : 26;
    } else if (u.mode === 'investigate' && this.lastKnown) {
      goal = this.lastKnown;
      vT = dist(P, goal) < 30 ? 0 : dist(P, goal) < 60 ? 9 : 28;
    } else if (u.mode === 'search' && this.searchC) {
      const zc = this.searchC;
      if (dist(P, zc) > this.searchR) {
        // responding: lights and siren to the scene
        goal = zc;
        vT = 30;
      } else {
        if (!u.searchAt || dist(P, u.searchAt) < 14) u.searchAt = this.searchPoint();
        goal = u.searchAt ?? zc;
        vT = 13;
      }
    } else {
      // leaving: drive off along the roads, away from the player
      if (!u.searchAt || dist(P, u.searchAt) < 20) {
        const away: Vec = tg ? [P[0] + (P[0] - tg.p[0]) * 3, P[1] + (P[1] - tg.p[1]) * 3] : [P[0] + fwd[0] * 300, P[1] + fwd[1] * 300];
        u.searchAt = away;
      }
      goal = u.searchAt;
      vT = 14;
    }
    if (!aim) {
      // follow a route along the roads
      u.routeT -= dt;
      if (!u.route || u.routeT <= 0 || !u.routeGoal || dist(u.routeGoal, goal) > 20) this.plan(u, P, ang, goal);
      const r = u.route;
      if (r && r.length) {
        while (u.routeI < r.length - 1 && (dist(P, r[u.routeI]) < 8 || (r[u.routeI][0] - P[0]) * fwd[0] + (r[u.routeI][1] - P[1]) * fwd[1] < -2)) u.routeI++;
        const L = clamp(5 + Math.abs(vl) * 0.5, 7, 24);
        let i = u.routeI, acc = dist(P, r[i]);
        while (i < r.length - 1 && acc < L) (acc += dist(r[i], r[i + 1])), i++;
        aim = r[i];
        // slow for the bend coming up
        let j = u.routeI, far = 0;
        while (j < r.length - 1 && far < 28) (far += dist(r[j], r[j + 1])), j++;
        const a1 = Math.atan2(r[Math.min(u.routeI + 1, r.length - 1)][1] - r[u.routeI][1], r[Math.min(u.routeI + 1, r.length - 1)][0] - r[u.routeI][0]);
        const a2 = j > 0 ? Math.atan2(r[j][1] - r[j - 1][1], r[j][0] - r[j - 1][0]) : a1;
        const bend = Math.abs(wrap(a2 - a1));
        vT = Math.min(vT, 9 + 30 * Math.max(0, 1 - bend / 1.3));
        if (u.routeI >= r.length - 1 && dist(P, goal) < 25) aim = goal;
      } else aim = goal;
    }
    // steer the front axle at the aim point (as traffic does)
    const front: Vec = [P[0] + fwd[0] * m.axles.front, P[1] + fwd[1] * m.axles.front];
    const dx = aim[0] - front[0], dy = aim[1] - front[1];
    const lx = dx * fwd[0] + dy * fwd[1];
    const ly = -dx * fwd[1] + dy * fwd[0];
    const delta = Math.atan2(ly, Math.max(0.5, lx));
    const lock = m.handling.steerLock / (1 + Math.abs(vl) / 22);
    c.steer = clamp((delta * 1.15) / lock, -1, 1);
    // a sharp turn needs a slower car
    const turn = Math.abs(Math.atan2(ly, lx));
    if (turn > 0.5) vT = Math.min(vT, 6 + 22 * Math.max(0, 1 - (turn - 0.5) / 1.2));
    if (lx < 0 && Math.hypot(dx, dy) < 12) vT = Math.min(vT, 5);
    const err = vT - vl;
    if (vT < 0.3 && Math.abs(vl) < 1) {
      c.throttle = 0;
      c.brake = 1;
      c.handbrake = true;
    } else if (err > 0) {
      c.throttle = clamp(0.2 + err * 0.35, 0, 1);
      c.brake = 0;
      c.handbrake = false;
    } else {
      c.throttle = 0;
      c.brake = -err > 0.6 ? clamp(-err * 0.3, 0, 1) : 0;
      c.handbrake = false;
    }
    // stuck against something: back up
    if (c.throttle > 0.3 && Math.abs(vl) < 0.8) u.stuckT += dt;
    else u.stuckT = Math.max(0, u.stuckT - dt);
    if (u.stuckT > 1.6) (u.stuckT = 0), (u.revT = 1.3), (u.route = null);
  }

  private plan(u: Unit, P: Vec, ang: number, goal: Vec): void {
    const g = this.game.traffic!.graph;
    u.routeT = 2.5;
    u.routeGoal = goal;
    u.routeI = 0;
    const from = g.nearest(P, ang, 25, this.game.levels.of(u.car));
    const to = g.nearest(goal, undefined, 60);
    if (!from || !to) {
      u.route = null;
      return;
    }
    const r = g.route(from, to);
    u.route = r ? r.flat() : null;
    if (u.route) u.route.push(goal);
  }

  /** A random spot on a road inside the search zone. */
  private searchPoint(): Vec | null {
    const c = this.searchC;
    if (!c) return null;
    const R = this.searchR;
    const lanes = this.game.traffic!.graph.lanesNear(c, R);
    for (let i = 0; i < 12; i++) {
      const l = lanes[Math.floor(Math.random() * lanes.length)];
      if (!l) break;
      const p = l.line.at(Math.random() * l.line.length).p;
      if (dist(p, c) < R) return p;
    }
    return c;
  }

  private dismount(u: Unit): void {
    const { ecs } = this.game;
    const v = ecs.get(u.car, 'vehicle');
    const t = ecs.get(u.car, 'transform');
    if (!v || !t) return;
    const side: Vec = [-Math.sin(t.angle), Math.cos(t.angle)];
    let i = 0;
    for (const k of u.cops) {
      if (k.state !== 'car') continue;
      const s = i % 2 ? 1 : -1;
      const back = Math.floor(i / 2) * -1.6;
      const x = t.x + side[0] * s * (v.model.width / 2 + 0.6) + Math.cos(t.angle) * back;
      const y = t.y + side[1] * s * (v.model.width / 2 + 0.6) + Math.sin(t.angle) * back;
      unseatNpc(this.game, k.e, x, y, t.angle + (s * Math.PI) / 2);
      ecs.req(k.e, 'npc').mode = 'ped';
      v.occupants.delete(k.e);
      k.state = 'foot';
      k.t = 0;
      i++;
    }
    if (i) {
      v.driver = null;
      v.doorGoal = v.doorGoal.map((g, j) => (j < i ? 0.7 : g));
    }
  }

  private board(k: Cop): void {
    const { ecs } = this.game;
    const v = ecs.get(k.unit.car, 'vehicle');
    if (!v) return;
    seatNpc(this.game, k.e);
    v.occupants.add(k.e);
    k.state = 'car';
    const c = ecs.req(k.e, 'character');
    c.aim = false;
    c.crouch = false;
    if (v.driver === null) v.driver = k.e;
    if (k.unit.cops.every((q) => q.state !== 'foot' && q.state !== 'board')) v.doorGoal = v.doorGoal.map(() => 0);
  }

  private stepCop(k: Cop, tg: Target | null, dt: number): void {
    if (k.state === 'car') return;
    const { ecs } = this.game;
    k.t += dt;
    const n = ecs.get(k.e, 'npc');
    const c = ecs.get(k.e, 'character');
    const t = ecs.get(k.e, 'transform');
    if (!n || !c || !t) return;
    n.mode = 'ped';
    const P: Vec = [t.x, t.y];
    if (k.state === 'dead') {
      n.gx = n.gy = 0;
      const b = ecs.get(k.e, 'body');
      if (b?.isActive() && k.t > 0.8) b.setActive(false);
      return;
    }
    const u = k.unit;
    const ct = ecs.get(u.car, 'transform');
    const carV = ecs.get(u.car, 'vehicle');
    const carOk = !!ct && !!carV && !carV.burnt && carV.engine > 0;

    // what this officer can see (never through floors, never while out of sight on another storey)
    k.seeT = (k.seeT ?? 0) - dt;
    if (k.seeT <= 0) {
      k.seeT = 0.2;
      k.sees = !!tg && !k.virtual && this.copSees(k, P, tg);
      if (k.sees && tg) (k.lostT = 0), (k.lastSeen = tg.p);
    }
    k.lostT = (k.lostT ?? 99) + dt;
    if (k.inB && !k.virtual && u.mode !== 'leave') this.breach(k, P, dt);

    // back to the car: the chase is over, the suspect drove off, or the job here is done
    const leaving = u.mode === 'leave' || !tg;
    const chaseOff = !!tg && tg.car !== null && tg.speed > 6 && dist(P, tg.p) > 18 && u.mode !== 'block';
    const done = !k.sees && (u.mode === 'search' || (u.mode === 'investigate' && u.invDone));
    if (carOk && (leaving || chaseOff || done)) k.state = 'board';
    else if (k.state === 'board') k.state = 'foot';
    if (k.state === 'board' && ct) {
      if (k.inB) return this.exitBuilding(k, n, c, P, dt);
      const d = dist(P, [ct.x, ct.y]);
      if (d < 2.8) return this.board(k);
      this.walk(k, n, P, [ct.x, ct.y], dt, 2.4, c.runSpeed);
      c.aim = false;
      return;
    }
    if (!tg) {
      n.gx = n.gy = 0;
      return;
    }

    // in sight (or only just lost): arrest or fight
    const lethal = this.lethal(tg);
    if (k.sees || (k.lostT < 3 && k.lastSeen && !k.virtual)) {
      const f = k.fighter;
      f.target = tg.e;
      f.hold = !lethal;
      if (lethal) {
        const r = fightStep(this.game, f, dt, c.runSpeed, c.walkSpeed);
        n.gx = r.vx;
        n.gy = r.vy;
        n.face = r.face;
        return;
      }
      // arrest: close in, gun drawn but not firing; run them down if they flee
      const goal = k.sees ? tg.p : k.lastSeen!;
      const d = dist(P, goal);
      c.crouch = false;
      const armed = this.game.combat?.playerArmed() ?? false;
      c.aim = k.sees && (armed || tg.handsUp || this.stars >= 2) && d < 25 && d > 2.5;
      const reach = tg.car !== null ? 2.6 : 1.0;
      const sp = d > 6 ? c.runSpeed * (tg.speed > 3 ? 1.35 : 1) : d > reach ? c.walkSpeed * 1.4 : 0;
      const dir = sp > 0 ? this.game.walker.toward(k.e, P, goal, dt, reach) : null;
      n.gx = dir ? dir[0] * sp : 0;
      n.gy = dir ? dir[1] * sp : 0;
      n.face = Math.atan2(goal[1] - P[1], goal[0] - P[0]);
      return;
    }

    // out of sight: the unit's job
    c.crouch = false;
    if (u.mode === 'cordon' && this.cordon) return this.holdPost(k, n, c, P, dt, lethal);
    if (u.mode === 'clear' && this.bs) return this.clearStep(k, n, c, P, dt, lethal);
    if (u.mode === 'investigate') return this.investigateStep(k, n, c, P, dt);
    if (u.mode === 'pursue' && this.lastKnown) {
      // hot on their heels: where they were last seen (up or down the stairs if that is where)
      c.aim = lethal;
      const b = this.intelBld;
      this.nav(k, n, c, P, this.lastKnown, b, b ? (this.intelLevel ?? c.level ?? 0) : 0, dt, 1.5, c.runSpeed);
      return;
    }
    n.gx = n.gy = 0;
    c.aim = false;
  }

  /** Line of sight from an officer on foot to the suspect (same floor, in range, nothing in the way). */
  private copSees(k: Cop, P: Vec, tg: Target): boolean {
    const { ecs } = this.game;
    if ((ecs.get(k.e, 'character')?.level ?? 0) !== (ecs.get(tg.e, 'character')?.level ?? 0)) return false;
    // inside, only from inside the same building (no seeing in through a wall from the street)
    const cur = this.game.interiors?.current;
    if (tg.inside && cur && !pointInPoly(P, cur.b.poly) && dist(P, tg.p) > 6) return false;
    const mismatch = this.searching && tg.car !== this.descCar;
    const d = dist(P, tg.p);
    if (d > (mismatch ? 11 : tg.inside ? 30 : 38)) return false;
    return canSee(this.game, P, tg.p, [...this.ignoreFor(k), ...tg.bodies]);
  }

  private walk(k: Cop, n: NpcC, P: Vec, goal: Vec, dt: number, reach: number, speed: number): boolean {
    // (inside a building, locked doors are no obstacle: they get kicked in, see breach)
    const dir = this.game.walker.toward(k.e, P, goal, dt, reach, !!k.inB);
    if (!dir) {
      n.gx = n.gy = 0;
      return true;
    }
    n.gx = dir[0] * speed;
    n.gy = dir[1] * speed;
    n.face = Math.atan2(dir[1], dir[0]);
    return dist(P, goal) < reach;
  }

  /** Puts an officer somewhere without walking (out of sight on another floor). */
  private place(k: Cop, p: Vec): void {
    const { ecs } = this.game;
    const t = ecs.get(k.e, 'transform');
    const b = ecs.get(k.e, 'body');
    if (t) (t.x = t.px = p[0]), (t.y = t.py = p[1]);
    b?.setPosition({ x: p[0], y: p[1] });
  }

  /**
   * Only the player's floor of a building exists. An officer anywhere else inside is "virtual":
   * hidden, no body, moving about on paper until the player comes to that floor.
   */
  private setVirtual(k: Cop, on: boolean): void {
    if (!!k.virtual === on) return;
    const { ecs } = this.game;
    const b = ecs.get(k.e, 'body');
    const v = ecs.get(k.e, 'view');
    k.virtual = on;
    if (!on) {
      // stepping into view: never inside a wall or a piece of furniture
      const p = this.copPos(k);
      if (p && !this.freeAt(p)) {
        let found: Vec | null = null;
        for (let r = 0.5; r <= 3 && !found; r += 0.5)
          for (let a = 0; a < 12 && !found; a++) {
            const q: Vec = [p[0] + Math.cos((a / 12) * Math.PI * 2) * r, p[1] + Math.sin((a / 12) * Math.PI * 2) * r];
            if (this.freeAt(q)) found = q;
          }
        if (found) this.place(k, found);
      }
    }
    if (b) b.setActive(!on);
    if (v) v.visible = !on;
    if (on) {
      const n = ecs.get(k.e, 'npc');
      if (n) n.gx = n.gy = 0;
    }
  }

  /**
   * Walks an officer to a point, going in or out of a building and up or down its stairs as needed
   * (`b` null: outdoors). True once there.
   */
  private nav(k: Cop, n: NpcC, c: CharC, P: Vec, goal: Vec, b: Building | null, level: number, dt: number, reach: number, speed: number): boolean {
    if (!b || k.inB !== b) {
      if (k.inB) {
        this.exitBuilding(k, n, c, P, dt);
        return false;
      }
      if (!b) return this.walk(k, n, P, goal, dt, reach, speed);
      // to the nearest door, then in
      const door = this.nearestDoor(b, P);
      if (!door) return this.walk(k, n, P, goal, dt, reach, speed);
      if (dist(P, door.out) > 1.8) {
        this.walk(k, n, P, door.out, dt, 1.2, speed);
        return false;
      }
      k.inB = b;
      c.level = 0;
      const cur = this.game.interiors?.current;
      if (!(cur && cur.b.id === b.id && cur.level === 0 && !cur.onRoof)) {
        this.setVirtual(k, true);
        this.place(k, [door.at[0] - door.n[0] * 1.5, door.at[1] - door.n[1] * 1.5]);
      }
      return false;
    }
    const cur = this.game.interiors?.current;
    const L = c.level ?? 0;
    const phys = !!cur && cur.b.id === b.id && cur.level === L;
    this.setVirtual(k, !phys);
    if (L !== level) {
      const sp = this.floorInfo(b, L).stairs;
      if (phys && sp && k.climbT === undefined && dist(P, sp) > 1.5) {
        this.walk(k, n, P, sp, dt, 1.2, speed);
        return false;
      }
      this.setVirtual(k, true);
      if (k.climbT === undefined) k.climbT = 1 + 2.2 * Math.abs(level - L);
      k.climbT -= dt;
      if (k.climbT <= 0) {
        k.climbT = undefined;
        c.level = level;
        const to = this.floorInfo(b, level).stairs;
        if (to) this.place(k, to);
      }
      return false;
    }
    k.climbT = undefined;
    if (phys) return this.walk(k, n, P, goal, dt, reach, speed);
    // out of sight: steady progress straight there
    const d = dist(P, goal);
    if (d < reach) return true;
    const step = Math.min(d, 1.7 * dt);
    this.place(k, [P[0] + ((goal[0] - P[0]) / d) * step, P[1] + ((goal[1] - P[1]) / d) * step]);
    return false;
  }

  /** Out of the building the officer is in, by the nearest door. */
  private exitBuilding(k: Cop, n: NpcC, c: CharC, P: Vec, dt: number): void {
    const b = k.inB;
    if (!b) return;
    const door = this.nearestDoor(b, P);
    const phys = !k.virtual && (c.level ?? 0) === 0;
    if (door && phys && pointInPoly(P, b.poly)) {
      this.walk(k, n, P, door.out, dt, 1.0, this.game.ecs.get(k.e, 'character')?.runSpeed ?? 4);
      return;
    }
    if (door && !phys) this.place(k, door.out);
    k.inB = undefined;
    k.climbT = undefined;
    c.level = 0;
    this.setVirtual(k, false);
  }

  /** A locked door in the way inside the building: a moment's pause, then it gets kicked in. */
  private breach(k: Cop, P: Vec, dt: number): void {
    const cur = this.game.interiors?.current;
    if (!cur || cur.b.id !== k.inB?.id) return;
    for (const leaf of cur.leaves) {
      if (!leaf.locked) continue;
      const q = leaf.body.getPosition();
      if (Math.hypot(q.x - P[0], q.y - P[1]) > 1.5) continue;
      k.kickT = (k.kickT ?? 0) + dt;
      if (k.kickT > 1.1) {
        k.kickT = 0;
        cur.unlock(leaf);
        leaf.body.applyLinearImpulse({ x: (q.x - P[0]) * 30, y: (q.y - P[1]) * 30 }, q, true);
        this.game.vehicles?.audio.hit('door', 1, q.x, q.y);
        this.game.camera.shake(0.12);
        this.say(k.unit.call, 'Police! Coming in!');
      }
      return;
    }
    k.kickT = 0;
  }

  /** Nothing solid at p (walls, furniture). */
  private freeAt(p: Vec): boolean {
    let hit = false;
    const r = 0.3;
    this.game.physics.world.queryAABB({ lowerBound: { x: p[0] - r, y: p[1] - r }, upperBound: { x: p[0] + r, y: p[1] + r } } as never, (f: Fixture) => {
      if (f.isSensor() || !f.getBody().isStatic()) return true;
      hit = true;
      return false;
    });
    return !hit;
  }

  private nearestDoor(b: Building, P: Vec): Door | undefined {
    let best: Door | undefined;
    for (const d of this.doorsOf(b)) if (!best || dist(d.out, P) < dist(best.out, P)) best = d;
    return best;
  }

  /** Cordon: stand at a door of the building, facing it, weapon ready. */
  private holdPost(k: Cop, n: NpcC, c: CharC, P: Vec, dt: number, lethal: boolean): void {
    const cd = this.cordon!;
    if (k.post === undefined) k.post = cd.next++ % Math.max(1, cd.posts.length);
    const post = cd.posts[k.post];
    if (!post) return;
    const there = this.nav(k, n, c, P, post.p, null, 0, dt, 0.8, c.runSpeed);
    if (there) {
      n.gx = n.gy = 0;
      n.face = post.face;
      if (!cd.up) this.raiseCordon(k.unit);
    }
    c.aim = there && lethal;
  }

  /** Building search: room by room, floor by floor, the officer's floor first. */
  private clearStep(k: Cop, n: NpcC, c: CharC, P: Vec, dt: number, lethal: boolean): void {
    const bs = this.bs!;
    const b = bs.b;
    const L = k.inB === b ? (c.level ?? 0) : 0;
    // which floor: where shots were heard, else this one until it is done, else the nearest
    // floor nobody else is on
    let want = L;
    if (this.intelLevel !== null && this.left(this.intelLevel) > 0) want = this.intelLevel;
    else if (this.left(L) === 0) {
      const busy = new Set<number>();
      for (const u of this.units) for (const q of u.cops) if (q !== k && q.inB === b && q.goLevel !== undefined) busy.add(q.goLevel);
      let best = -1, bd = Infinity;
      for (let f = 0; f < bs.floors; f++) {
        if (this.left(f) === 0) continue;
        const d = Math.abs(f - L) + (busy.has(f) ? 50 : 0);
        if (d < bd) (bd = d), (best = f);
      }
      if (best < 0) return; // nothing left: the search wraps up
      want = best;
    }
    if (k.goLevel !== want) (k.goLevel = want), (k.room = undefined);
    const rooms = this.floorInfo(b, want).rooms;
    const cl = this.cleared(want);
    if (k.room === undefined || cl.has(k.room)) {
      const taken = new Set<number>();
      for (const u of this.units) for (const q of u.cops) if (q !== k && q.goLevel === want && q.room !== undefined) taken.add(q.room);
      const from = bs.hint && this.intelLevel === want ? bs.hint : P;
      let best = -1, bd = Infinity;
      rooms.forEach((r, i) => {
        if (cl.has(i)) return;
        const d = dist(r, from) + (taken.has(i) ? 40 : 0) + (k.skip?.has(want * 1000 + i) ? 80 : 0) + Math.random() * 6;
        if (d < bd) (bd = d), (best = i);
      });
      k.room = best < 0 ? undefined : best;
      k.roomT = 0;
    }
    if (k.room === undefined) return;
    c.aim = lethal;
    const goal = rooms[k.room];
    const there = this.nav(k, n, c, P, goal, b, want, dt, 1.4, c.walkSpeed * 1.3);
    // a room is clear once an officer stands in it (or, on the player's floor, has looked in)
    k.roomT = (k.roomT ?? 0) + dt;
    if (k.inB === b && (c.level ?? 0) === want) {
      const ign = this.ignoreFor(k);
      // on the player's floor a room only counts once an officer has actually looked into it
      if (!k.virtual) rooms.forEach((r, i) => !cl.has(i) && dist(r, P) < 2.6 && canSee(this.game, P, r, ign) && this.clearRoom(k, want, i));
      if (there || (k.virtual && k.roomT > 25)) this.clearRoom(k, want, k.room);
      else if (!k.virtual && k.roomT > 14) {
        if (canSee(this.game, P, goal, ign) && dist(P, goal) < 6) this.clearRoom(k, want, k.room);
        else {
          // can't get there for now: try the others first and come back to it
          (k.skip ??= new Set()).add(want * 1000 + k.room);
          k.room = undefined;
        }
      }
    }
  }

  private clearRoom(k: Cop, level: number, i: number): void {
    const bs = this.bs;
    if (!bs) return;
    const cl = this.cleared(level);
    if (cl.has(i)) return;
    cl.add(i);
    if (k.room === i) k.room = undefined;
    if (this.left(level) === 0 && !bs.saidFloor.has(level)) {
      bs.saidFloor.add(level);
      const more = Array.from({ length: bs.floors }, (_, f) => f).some((f) => this.left(f) > 0);
      if (level === this.intelLevel) this.intelLevel = null;
      this.say(k.unit.call, `${cap(this.floorLabel(level))} is clear.${more ? ' Moving on.' : ''}`);
    }
  }

  /** Investigating a report: walk round the spot, look about, then hand over to an area search. */
  private investigateStep(k: Cop, n: NpcC, c: CharC, P: Vec, dt: number): void {
    c.aim = false;
    if (!k.inv) {
      const lk = this.lastKnown ?? P;
      const R = Math.max(10, Math.min(30, this.intelR));
      const g = this.game.peds?.graph;
      const ids = g ? g.around(lk, R) : [];
      k.inv = [];
      for (let i = 0; i < 12 && k.inv.length < 3; i++) {
        const id = ids[Math.floor(Math.random() * ids.length)];
        const nd = id !== undefined ? g!.nodes[id] : undefined;
        if (nd) k.inv.push(nd.p);
      }
      if (!k.inv.length) k.inv.push(lk);
      k.invT = 0;
    }
    const goal = k.inv[0];
    if (!goal) {
      n.gx = n.gy = 0;
      if (k.unit.cops.every((q) => q.state !== 'foot' || !q.inv || q.inv.length === 0)) k.unit.invDone = true;
      return;
    }
    if (this.walk(k, n, P, goal, dt, 1.5, c.walkSpeed * 1.2)) {
      // a look round
      k.invT = (k.invT ?? 0) + dt;
      n.face = (n.face ?? 0) + dt * 1.5;
      if (k.invT > 2.5) (k.inv.shift(), (k.invT = 0));
    }
  }

  // --- building search and cordon -----------------------------------------------------------------

  /** Rooms (centres) and a spot by the stairs, for one floor of a building. */
  private floorInfo(b: Building, level: number): { rooms: Vec[]; stairs: Vec | null; levels: number } {
    const key = `${b.id}:${level}`;
    let f = this.floorCache.get(key);
    if (!f && level > 0 && level >= this.floorInfo(b, 0).levels) {
      // the roof: open space over the footprint, reached by the hatch above the top stairs
      const levels = this.floorInfo(b, 0).levels;
      const [c] = circleOf(b.poly);
      const rooms: Vec[] = [c, ...b.poly.slice(0, 6).map((v): Vec => [c[0] + (v[0] - c[0]) * 0.55, c[1] + (v[1] - c[1]) * 0.55])];
      f = { rooms, stairs: this.floorInfo(b, levels - 1).stairs, levels };
      this.floorCache.set(key, f);
    }
    if (!f) {
      const plan = planInterior(b, level);
      const centre = (r: number[]): Vec => toWorldPt(plan.frame, [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2]);
      const rooms = plan.rooms.filter((r) => !NO_SEARCH.has(r.kind as string)).map((r) => centre(r.r));
      // the stair landing on this floor (where people step off the stairs)
      const st = plan.stairs.find((s) => s.kind === 'stairs');
      const stairs: Vec | null = st ? toWorldPt(plan.frame, stairPoint(st.r, 0.88, -1)) : null;
      f = { rooms, stairs, levels: Math.max(1, plan.levels) };
      this.floorCache.set(key, f);
      if (this.floorCache.size > 60) this.floorCache.delete(this.floorCache.keys().next().value!);
    }
    return f;
  }
  private floorCache = new Map<string, { rooms: Vec[]; stairs: Vec | null; levels: number }>();

  /** "the second floor", or "the roof" of the building being searched. */
  private floorLabel(level: number): string {
    return this.bs && level >= this.bs.floors ? 'the roof' : floorName(level);
  }

  /** When the helicopter is called in: 3 stars, or 2 once a search drags on; not while refuelling. */
  private heliNeeded(): boolean {
    if (this.stars === 0 || this.time < this.heliCool) return false;
    if (this.stars >= 3) return true;
    return this.stars >= 2 && (!!this.bs || this.searching) && this.time - this.incidentT > 25;
  }

  /** Air 1 talks the ground units onto the suspect, and says so when it loses them under cover. */
  private heliCallouts(tg: Target | null, dt: number): void {
    const h = this.heli;
    if (!h || h.leaving || !tg) return;
    const cur = this.game.interiors?.current;
    if (this.heliSees) {
      if (!h.saw) h.callT = 6;
      h.saw = true;
      h.callT -= dt;
      if (h.callT > 0) return;
      h.callT = 9;
      const st = this.street(tg.p);
      if (cur?.onRoof) this.say('Air 1', `Suspect still on the roof of the ${bldName(cur.b)}.`);
      else if (tg.speed > 2.5) this.say('Air 1', `Suspect ${tg.car !== null ? 'driving' : 'running'} ${compass(Math.atan2(tg.v[1], tg.v[0]))}${st ? ` on ${st}` : ''}.`);
      else this.say('Air 1', `Suspect has stopped${st ? ` on ${st}` : ''}. Units, move in.`);
      return;
    }
    if (h.saw) {
      h.saw = false;
      // the light was on them a moment ago: hiding under cover (going indoors is the ground's call)
      if (!tg.inside && this.covered(tg.p) && dist(h.light, tg.p) < 16) this.say('Air 1', 'Lost him under cover. He is somewhere right below me.');
    }
  }

  /** Under a tree, a palm or a gas station canopy: hidden from the helicopter. */
  private covered(p: Vec): boolean {
    if (!this.coverGrid) {
      const grid = new Map<number, { x: number; y: number; r: number; w?: number; h?: number; rot?: number }[]>();
      const R: Partial<Record<string, number>> = { tree: 3.1, palm: 2.3, mangrove: 2.6 };
      for (const pr of this.game.map?.geo.data.props ?? []) {
        const r = R[pr.type];
        const canopy = pr.type === 'gas_canopy';
        if (!r && !canopy) continue;
        const item = canopy ? { x: pr.x, y: pr.y, r: Math.hypot(pr.w ?? 12, pr.h ?? 8) / 2, w: pr.w ?? 12, h: pr.h ?? 8, rot: pr.rot ?? 0 } : { x: pr.x, y: pr.y, r: r! };
        const k = Math.floor(pr.x / 24) * 100003 + Math.floor(pr.y / 24);
        let list = grid.get(k);
        if (!list) grid.set(k, (list = []));
        list.push(item);
      }
      this.coverGrid = grid;
    }
    const cx = Math.floor(p[0] / 24), cy = Math.floor(p[1] / 24);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const c of this.coverGrid.get((cx + i) * 100003 + cy + j) ?? []) {
          const dx = p[0] - c.x, dy = p[1] - c.y;
          if (dx * dx + dy * dy > c.r * c.r) continue;
          if (c.w === undefined) return true;
          const ca = Math.cos(-(c.rot ?? 0)), sa = Math.sin(-(c.rot ?? 0));
          const u = dx * ca - dy * sa, v = dx * sa + dy * ca;
          if (Math.abs(u) < c.w / 2 && Math.abs(v) < c.h! / 2) return true;
        }
    return false;
  }

  private cleared(level: number): Set<number> {
    const bs = this.bs!;
    let s = bs.cleared.get(level);
    if (!s) bs.cleared.set(level, (s = new Set()));
    return s;
  }

  /** Rooms still to search on a floor of the building being searched. */
  private left(level: number): number {
    const bs = this.bs;
    if (!bs || level < 0 || level > bs.floors) return 0;
    return this.floorInfo(bs.b, level).rooms.length - this.cleared(level).size;
  }

  private doorsOf(b: Building): Door[] {
    return this.game.peds?.graph.doors.filter((d) => d.b.id === b.id && d.kind !== 'garage') ?? [];
  }

  private bldAt(p: Vec): Building | null {
    const im = this.game.interiors;
    if (!im) return null;
    const cur = im.current;
    if (cur && !cur.onRoof && pointInPoly(p, cur.b.poly)) return cur.b;
    for (const inst of im.instances()) if (pointInPoly(p, inst.b.poly)) return inst.b;
    return null;
  }

  private startSearch(b: Building): void {
    this.bs = { b, floors: this.floorInfo(b, 0).levels, cleared: new Map(), hint: null, t: 0, saidFloor: new Set() };
    const [c, r] = circleOf(b.poly);
    this.zone = { c, r: r + 10 };
  }

  private endSearch(): void {
    this.bs = null;
    for (const u of this.units)
      for (const k of u.cops) {
        k.room = k.goLevel = undefined;
        if (!k.inB) continue;
        // out by the door
        const door = this.nearestDoor(k.inB, this.copPos(k) ?? k.inB.poly[0]);
        const c = this.game.ecs.get(k.e, 'character');
        if (door && (k.virtual || (c?.level ?? 0) !== 0)) this.place(k, door.out);
        if (c) c.level = 0;
        k.inB = undefined;
        k.climbT = undefined;
        this.setVirtual(k, false);
      }
  }

  private stepSearch(dt: number): void {
    const bs = this.bs;
    if (!bs) return;
    bs.t += dt;
    let left = 0;
    for (let f = 0; f < bs.floors; f++) left += this.left(f);
    if (this.intelLevel === bs.floors) left += this.left(bs.floors);
    if (left > 0 && bs.t < 300) return;
    const u = this.units.find((q) => q.mode === 'clear') ?? this.units[0];
    this.say(u?.call ?? 'Dispatch', 'Building is clear. The suspect must have slipped out. Searching the area.');
    const [c] = circleOf(bs.b.poly);
    this.intelBld = null;
    this.intelLevel = null;
    this.endSearch();
    this.endCordon();
    this.lastKnown = c;
    this.zone = { c, r: this.searchR };
    this.lostT = (8 + 4 * this.stars) * 0.35;
  }

  /** Shots heard inside the building being searched: everyone knows the floor and roughly where. */
  private heard(p: Vec): void {
    const bs = this.bs;
    const tg = this.target();
    if (!bs || !tg) return;
    const level = this.game.ecs.get(tg.e, 'character')?.level ?? 0;
    bs.hint = p;
    this.intelLevel = level;
    this.cleared(level).clear();
    bs.saidFloor.delete(level);
    const u = this.units.find((q) => q.mode === 'clear' || q.mode === 'cordon');
    if (u) this.say(u.call, `Shots fired on ${this.floorLabel(level)}!`);
  }

  private startCordon(b: Building): void {
    const doors = this.doorsOf(b).slice(0, 4);
    const tape = new Graphics();
    const posts = doors.map((d) => ({ p: [d.out[0] + d.n[0] * 2.2, d.out[1] + d.n[1] * 2.2] as Vec, face: Math.atan2(-d.n[1], -d.n[0]) }));
    for (const d of doors) {
      // yellow and black tape across the doorway, on two little posts
      const m: Vec = [d.at[0] + d.n[0] * 1.3, d.at[1] + d.n[1] * 1.3];
      const tx = -d.n[1], ty = d.n[0];
      const a: Vec = [m[0] - tx * 2.1, m[1] - ty * 2.1];
      const e: Vec = [m[0] + tx * 2.1, m[1] + ty * 2.1];
      const N = 9;
      for (let i = 0; i < N; i++) {
        const s0 = i / N, s1 = (i + 1) / N;
        tape.moveTo(a[0] + (e[0] - a[0]) * s0, a[1] + (e[1] - a[1]) * s0).lineTo(a[0] + (e[0] - a[0]) * s1, a[1] + (e[1] - a[1]) * s1).stroke({ width: 0.14, color: i % 2 ? 0x16161a : 0xffd21f });
      }
      tape.circle(a[0], a[1], 0.13).fill(0xe0661c).circle(e[0], e[1], 0.13).fill(0xe0661c);
    }
    tape.zIndex = 30;
    tape.visible = false;
    this.game.objectLayer.addChild(tape);
    this.cordon = { b, posts, tape, up: false, next: 0 };
  }

  private raiseCordon(u: Unit): void {
    const cd = this.cordon;
    if (!cd || cd.up) return;
    cd.up = true;
    cd.tape.visible = true;
    this.game.peds?.cordoned.add(cd.b.id);
    this.say(u.call, `Perimeter set at the ${bldName(cd.b)}. Nobody goes in or out.`);
  }

  private endCordon(): void {
    const cd = this.cordon;
    if (!cd) return;
    cd.tape.destroy();
    this.game.peds?.cordoned.delete(cd.b.id);
    this.cordon = null;
    for (const u of this.units) {
      if (u.task === 'cordon') u.task = undefined;
      for (const k of u.cops) k.post = undefined;
    }
  }

  /**
   * Who does what: units on a building job keep it (a cordon at the doors, the rest search inside);
   * otherwise chase while the suspect is in sight, investigate a fresh report, or search the area.
   */
  private assign(): void {
    const b = this.intelBld;
    if (b && this.bs?.b !== b) {
      if (this.bs) this.endSearch();
      this.endCordon();
      this.startSearch(b);
      this.startCordon(b);
    } else if (!b && this.bs) {
      this.endSearch();
      this.endCordon();
    }
    const active = this.units.filter((u) => u.mode !== 'block' && u.mode !== 'leave');
    if (b) {
      const want = this.stars >= 3 ? 2 : 1;
      let have = active.filter((u) => u.task === 'cordon').length;
      for (const u of active) {
        if (u.task) continue;
        if (have < want && active.some((q) => q !== u && q.task === 'clear')) (u.task = 'cordon'), have++;
        else u.task = 'clear';
      }
    } else for (const u of active) u.task = undefined;
    const hot = this.seenT <= 3;
    for (const u of this.units) {
      if (u.mode === 'block' || u.mode === 'leave') continue;
      if (this.stars === 0) u.mode = 'leave';
      else if (u.task === 'cordon') u.mode = 'cordon';
      else if (hot) u.mode = 'pursue';
      else if (u.task === 'clear') u.mode = 'clear';
      else if (!this.everSeen && !u.invDone && this.time - this.incidentT < 50 && this.lastKnown) u.mode = 'investigate';
      else u.mode = 'search';
    }
  }

  /** One line for the HUD under the stars: what the police are doing. */
  private status(tg: Target | null): string {
    if (this.stars === 0) return '';
    if (this.seenT <= 3) return tg?.car ? 'Pursuit' : 'Pursuit on foot';
    const bs = this.bs;
    if (bs) {
      let all = 0, done = 0;
      for (let f = 0; f < bs.floors; f++) (all += this.floorInfo(bs.b, f).rooms.length), (done += this.cleared(f).size);
      const inside = this.units.some((u) => u.cops.some((k) => k.inB === bs.b));
      return `${this.cordon?.up ? 'Building surrounded' : 'Police on the way'} · ${inside ? `${done}/${all} rooms searched` : 'about to go in'}`;
    }
    if (this.units.some((u) => u.mode === 'investigate')) return 'Police investigating the scene';
    return 'Police searching the area';
  }

  private dropUnit(u: Unit, despawn: boolean): void {
    const { ecs } = this.game;
    const i = this.units.indexOf(u);
    if (i >= 0) this.units.splice(i, 1);
    for (const k of u.cops) if (k.state !== 'car' && ecs.alive.has(k.e)) ecs.destroy(k.e);
    if (despawn && ecs.alive.has(u.car)) this.game.vehicles?.despawn(u.car);
    if (u.block) u.block.units = u.block.units.filter((q) => q !== u);
  }

  // --- arrest -------------------------------------------------------------------------------------

  private arrestCheck(tg: Target, dt: number): void {
    const { ecs } = this.game;
    const lethal = this.lethal(tg);
    let near = 99;
    for (const u of this.units)
      for (const k of u.cops) {
        if (k.state !== 'foot' || k.virtual) continue;
        const t = ecs.get(k.e, 'transform');
        if ((ecs.get(k.e, 'character')?.level ?? 0) !== (ecs.get(tg.e, 'character')?.level ?? 0)) continue;
        if (t) near = Math.min(near, dist([t.x, t.y], tg.p));
      }
    const reach = tg.car !== null ? 3.4 : 1.7;
    const rig = ecs.get(tg.e, 'rig');
    const slow = tg.speed < (tg.car !== null ? 1 : 1.6) || tg.handsUp || !!rig?.fallen;
    if (near < reach && slow && (!lethal || tg.handsUp)) this.arrestT += dt;
    else this.arrestT = Math.max(0, this.arrestT - dt * 1.5);
    // a cop catching a running suspect tackles them
    this.tackleT -= dt;
    if (!lethal && tg.car === null && near < 1.2 && tg.speed > 2.5 && this.tackleT <= 0) {
      this.tackleT = 1;
      if (Math.random() < 0.45) {
        rig?.fall(1.6);
        this.game.camera.shake(0.25);
      }
    }
    const need = tg.handsUp ? 1.2 : 2.2;
    if (this.arrestT >= need) {
      this.arrestT = 0;
      const surrender = tg.handsUp;
      this.say(this.anyCall(), surrender ? 'Suspect has surrendered. In custody.' : 'Suspect in custody.');
      respawn(this.game, surrender ? 'surrender' : 'arrest');
    }
  }

  /** 0..1 progress of the arrest in progress (for the HUD). */
  get arrestK(): number {
    return clamp(this.arrestT / 2.2, 0, 1);
  }

  // --- roadblocks -----------------------------------------------------------------------------------

  private tryRoadblock(tg: Target): boolean {
    const game = this.game;
    const g = game.traffic!.graph;
    const geo = game.map!.geo;
    const n = g.nearest(tg.p, Math.atan2(tg.v[1], tg.v[0]), 12);
    if (!n) return false;
    let lane: Lane = n.lane;
    let s = n.s + clamp(tg.speed * 4.5, 90, 150);
    for (let hop = 0; hop < 5 && s > lane.line.length - 6; hop++) {
      s -= lane.line.length;
      const out = geo.lanes.next.get(lane.id) ?? [];
      const dirEnd = lane.line.at(lane.line.length).t;
      let best: { to: string; len: number } | null = null;
      let bestDot = -2;
      for (const cn of out) {
        const l2 = g.lane(cn.to);
        if (!l2) continue;
        const t2 = l2.line.at(0).t;
        const dot = t2[0] * dirEnd[0] + t2[1] * dirEnd[1];
        if (dot > bestDot) (bestDot = dot), (best = { to: cn.to, len: cn.line.length });
      }
      if (!best) return false;
      s -= best.len;
      lane = g.lane(best.to)!;
      if (s < 6) s = 6;
    }
    return !!this.placeBlock(lane, s, 'chase', this.stars >= 3);
  }

  /**
   * Police cars parked across the road at lane position s: 'chase' blocks close the lanes going
   * the suspect's way, 'perimeter' blocks close the whole road (both ways) round a search.
   * Spikes go on the side the suspect would come from.
   */
  private placeBlock(lane: Lane, s: number, kind: 'chase' | 'perimeter', spikes: boolean, inward?: Vec): Roadblock | null {
    const game = this.game;
    const g = game.traffic!.graph;
    if (s > lane.line.length - 6 || s < 4 || lane.line.length < (kind === 'chase' ? 30 : 14)) return null;
    const { p } = lane.line.at(s);
    let { t } = lane.line.at(s);
    const view = game.camera.viewRect(15);
    if (p[0] > view.x0 && p[0] < view.x1 && p[1] > view.y0 && p[1] < view.y1) return null;
    if (this.blocks.some((b) => dist(b.p, p) < 30)) return null;
    // the lanes to close: this direction only for a chase, both ways for a perimeter
    const close =
      kind === 'chase'
        ? g.siblings(lane)
        : g.lanesNear(p, 14).filter((l) => {
            const q = l.line.at(l.line.project(p).s);
            const tt = q.t;
            return Math.abs(tt[0] * t[0] + tt[1] * t[1]) > 0.8 && Math.abs((q.p[0] - p[0]) * t[0] + (q.p[1] - p[1]) * t[1]) < 4 && dist(q.p, p) < 14;
          });
    // spikes face the way the suspect comes: out of the search area for a perimeter
    if (inward && t[0] * inward[0] + t[1] * inward[1] < 0) t = [-t[0], -t[1]];
    const spots = close.map((l) => l.line.at(l.line.project(p).s).p);
    const norm: Vec = [-t[1], t[0]];
    const offs = spots.map((q) => (q[0] - p[0]) * norm[0] + (q[1] - p[1]) * norm[1]);
    const lo = Math.min(...offs) - 2, hi = Math.max(...offs) + 2;
    if (game.vehicles!.vehicleNear(p[0], p[1], 6).length) return null;
    const block: Roadblock = {
      p, t, strip: [[0, 0], [0, 0]], view: new Graphics(), units: [], hit: false, age: 0, kind, spikes,
      lanes: kind === 'perimeter' ? close.map((l) => l.id) : [],
    };
    // cars across the lanes, nose to tail at an angle
    const count = Math.max(1, Math.min(kind === 'chase' ? 4 : 2, Math.ceil((hi - lo) / 4.2)));
    for (let i = 0; i < count; i++) {
      const o = lo + ((i + 0.5) * (hi - lo)) / count;
      const at: Vec = [p[0] + norm[0] * o, p[1] + norm[1] * o];
      const ang = Math.atan2(t[1], t[0]) + Math.PI / 2 + (i % 2 ? 0.45 : -0.45);
      const u = this.makeUnit(this.stars >= 5 && i === 0 && game.vehicles!.models.has('van') ? 'van' : 'police', at, ang, this.stars >= 5 && i === 0, 1);
      u.mode = 'block';
      u.block = block;
      block.units.push(u);
      this.dismount(u);
      // the officer stands behind the car
      for (const k of u.cops) {
        const b = game.ecs.req(k.e, 'body');
        b.setPosition({ x: at[0] + t[0] * 3.2 + norm[0] * (i % 2 ? 1 : -1), y: at[1] + t[1] * 3.2 + norm[1] * (i % 2 ? 1 : -1) });
      }
    }
    // spike strip in front of it (in front of a perimeter: inside the area, where the suspect is)
    const sp: Vec = kind === 'chase' ? [p[0] - t[0] * 16, p[1] - t[1] * 16] : [p[0] - t[0] * 9, p[1] - t[1] * 9];
    block.strip = [
      [sp[0] + norm[0] * (lo + 0.5), sp[1] + norm[1] * (lo + 0.5)],
      [sp[0] + norm[0] * (hi - 0.5), sp[1] + norm[1] * (hi - 0.5)],
    ];
    const gfx = block.view;
    const [a, b] = block.strip;
    const len = dist(a, b);
    gfx.position.set(a[0], a[1]);
    gfx.rotation = Math.atan2(b[1] - a[1], b[0] - a[0]);
    gfx.rect(0, -0.16, len, 0.32).fill({ color: 0x1b1c1f });
    for (let x = 0.15; x < len - 0.1; x += 0.3) gfx.poly([x, -0.16, x + 0.12, -0.36, x + 0.24, -0.16]).fill({ color: 0xa9adb3 }).poly([x, 0.16, x + 0.12, 0.36, x + 0.24, 0.16]).fill({ color: 0xa9adb3 });
    gfx.zIndex = 6;
    gfx.visible = spikes;
    game.objectLayer.addChild(gfx);
    this.blocks.push(block);
    for (const id of block.lanes) game.traffic!.closed.add(id);
    const where = this.street(p) ? ` on ${this.street(p)}` : '';
    if (kind === 'chase') this.say(this.anyCall(), spikes ? `Roadblock and spike strip set up${where}.` : `Roadblock set up${where}.`);
    return block;
  }

  /** Takes a roadblock down: the cars rejoin the hunt (or drive off) and the road opens again. */
  private removeBlock(bl: Roadblock): void {
    // (a chase block rejoins the chase; a perimeter's cars go back on patrol)
    for (const u of bl.units) {
      u.mode = this.stars > 0 && bl.kind === 'chase' ? 'pursue' : 'leave';
      u.block = undefined;
    }
    bl.view.destroy();
    this.blocks.splice(this.blocks.indexOf(bl), 1);
    const traffic = this.game.traffic;
    if (traffic) for (const id of bl.lanes) if (!this.blocks.some((o) => o.lanes.includes(id))) traffic.closed.delete(id);
  }

  /**
   * Closing the area: roads into a surrounded building (the street out front, both ends) or,
   * from 2 stars, the roads crossing the edge of a street search get police cars across them.
   */
  private stepPerimeter(tg: Target, dt: number): void {
    this.perimT -= dt;
    if (this.perimT > 0) return;
    this.perimT = 2.5;
    const game = this.game;
    const g = game.traffic?.graph;
    if (!g) return;
    let c: Vec | null = null, R = 0, max = 0, key = '';
    if (this.bs && this.cordon?.up) {
      [c, R] = circleOf(this.bs.b.poly);
      R += 30;
      max = this.stars >= 2 ? 3 : 2;
      key = `b:${this.bs.b.id}`;
    } else if (!this.bs && this.searching && this.zone && this.stars >= 2 && this.seenT > 6) {
      c = this.zone.c;
      R = this.zone.r + 12;
      max = this.stars >= 4 ? 4 : 3;
      key = `z:${Math.round(c[0] / 60)}:${Math.round(c[1] / 60)}`;
    }
    // a different area (or none): the old perimeter comes down
    for (const bl of this.blocks.filter((b) => b.kind === 'perimeter' && b.area !== key)) this.removeBlock(bl);
    if (!c) return;
    const have = this.blocks.filter((b) => b.kind === 'perimeter').length;
    if (have >= max) return;
    // where roads cross the circle round the area (one spot per road)
    const cands: { lane: Lane; s: number; p: Vec }[] = [];
    for (const lane of g.lanesNear(c, R + 30)) {
      const L = lane.line.length;
      let prevIn: boolean | null = null;
      for (let s = 2; s < L - 2; s += 4) {
        const q = lane.line.at(s).p;
        const inside = dist(q, c) < R;
        if (prevIn !== null && inside !== prevIn) {
          if (!cands.some((o) => dist(o.p, q) < 22)) cands.push({ lane, s, p: q });
          break;
        }
        prevIn = inside;
      }
    }
    // spread round the area, away from the suspect's eyes, and not where one already stands
    cands.sort((a, b) => dist(b.p, tg.p) - dist(a.p, tg.p));
    for (const cd of cands) {
      if (this.blocks.some((b) => dist(b.p, cd.p) < 40)) continue;
      const inward: Vec = [c[0] - cd.p[0], c[1] - cd.p[1]];
      const bl = this.placeBlock(cd.lane, cd.s, 'perimeter', this.stars >= 3, inward);
      if (!bl) continue;
      bl.area = key;
      if (!this.perimSaid.has(key)) {
        this.perimSaid.add(key);
        this.say(bl.units[0]?.call ?? 'Dispatch', `Closing the roads${this.street(cd.p) ? ` at ${this.street(cd.p)}` : ''}. Nobody drives in or out.`);
      }
      return; // one at a time
    }
  }

  private stepBlocks(tg: Target | null, dt: number): void {
    const { ecs } = this.game;
    for (const bl of [...this.blocks]) {
      bl.age += dt;
      // spikes: pop every tyre that rolls over the strip (not police cars)
      const [a, b] = bl.strip;
      const mid: Vec = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (bl.spikes) for (const e of this.game.vehicles!.vehicleNear(mid[0], mid[1], dist(a, b) / 2 + 4)) {
        const v = ecs.get(e, 'vehicle');
        const t = ecs.get(e, 'transform');
        if (!v || !t || v.model.lightbar) continue;
        const ca = Math.cos(t.angle), sa = Math.sin(t.angle);
        v.sim.wheels.forEach((w, i) => {
          if (w.popped) return;
          const wp: Vec = [t.x + w.pos[0] * ca - w.pos[1] * sa, t.y + w.pos[0] * sa + w.pos[1] * ca];
          if (segDist(wp, a, b) < 0.42) {
            w.popped = true;
            v.rig.popped[i] = true;
            this.game.vehicles!.audio.tick('impact', wp[0], wp[1]);
            if (!bl.hit && tg?.car === e) {
              bl.hit = true;
              this.say(bl.units[0]?.call ?? 'Dispatch', 'Spikes got him! Tyres are out.');
            }
          }
        });
      }
      // the chase has passed (or ended): the cars rejoin it and the strip is picked up
      if (bl.kind === 'perimeter') {
        if (this.stars === 0 || bl.age > 400) this.removeBlock(bl);
        continue;
      }
      const passed = tg ? (tg.p[0] - bl.p[0]) * bl.t[0] + (tg.p[1] - bl.p[1]) * bl.t[1] > 40 : true;
      const far = tg ? dist(tg.p, bl.p) > 240 : true;
      if (this.stars < 2 || far || (passed && bl.age > 4) || bl.age > 120) this.removeBlock(bl);
    }
  }

  // --- helicopter -----------------------------------------------------------------------------------

  private spawnHeli(tg: Target): void {
    const game = this.game;
    const a = Math.random() * Math.PI * 2;
    const p: Vec = [tg.p[0] + Math.cos(a) * 170, tg.p[1] + Math.sin(a) * 170];
    const view = new Container();
    const tex = game.map?.art.sprite('veh_heli_body');
    const shadow = new Container();
    if (tex) {
      const s = new Sprite(tex);
      s.anchor.set(0.5);
      s.scale.set(11.5 / tex.width);
      view.addChild(s);
      const sh = new Sprite(tex);
      sh.anchor.set(0.5);
      sh.scale.set(11.5 / tex.width);
      sh.tint = 0x000000;
      sh.alpha = 0.28;
      shadow.addChild(sh);
    } else {
      const g = new Graphics().ellipse(1.5, 0, 3, 1.4).fill(0x1d2a44).rect(-5.5, -0.25, 6, 0.5).fill(0x1d2a44);
      view.addChild(g);
      shadow.addChild(new Graphics().ellipse(1.5, 0, 3, 1.4).fill({ color: 0, alpha: 0.28 }));
    }
    const rotor = new Graphics();
    rotor.circle(0, 0, 5.4).fill({ color: 0x111111, alpha: 0.07 });
    for (let i = 0; i < 4; i++) {
      const g = new Graphics().roundRect(0, -0.14, 5.3, 0.28, 0.1).fill({ color: 0x15171b, alpha: 0.55 });
      g.rotation = (i * Math.PI) / 2;
      rotor.addChild(g);
    }
    rotor.position.set(0.9, 0);
    view.addChild(rotor);
    view.zIndex = 70;
    shadow.zIndex = 7;
    const beam = new Graphics();
    beam.circle(0, 0, 10).fill({ color: 0xfff6d8, alpha: 0.12 }).circle(0, 0, 6.5).fill({ color: 0xfff6d8, alpha: 0.14 }).circle(0, 0, 3.5).fill({ color: 0xffffff, alpha: 0.12 });
    beam.blendMode = 'add';
    beam.zIndex = 27;
    game.objectLayer.addChild(shadow, beam, view);
    this.heli = { p, v: [0, 0], angle: a + Math.PI, light: tg.p, leaving: false, view, rotor, shadow, beam, spin: 0, t: 0, saw: false, callT: 4 };
    this.say('Air 1', this.bs ? `Air 1 over the ${bldName(this.bs.b)}. Watching the roof and the exits.` : 'Air 1 on scene. Searchlight on.');
  }

  private stepHeli(tg: Target | null, dt: number): void {
    const h = this.heli;
    if (!h) return;
    h.t += dt;
    if (!h.leaving && h.t > 210) {
      h.leaving = true;
      this.heliCool = this.time + 100;
      this.say('Air 1', 'Air 1, low on fuel. Heading back to refuel.');
    }
    this.heliCallouts(tg, dt);
    const bsC = this.bs ? circleOf(this.bs.b.poly) : null;
    let goal: Vec;
    if (h.leaving || !tg) {
      goal = [h.p[0] + Math.cos(h.angle) * 400, h.p[1] + Math.sin(h.angle) * 400];
      const view = this.game.camera.viewRect(30);
      if (h.p[0] < view.x0 || h.p[0] > view.x1 || h.p[1] < view.y0 || h.p[1] > view.y1) {
        const anyTg = tg ? dist(h.p, tg.p) : 999;
        if (anyTg > 200) return this.removeHeli();
      }
    } else if (this.seenT < 2) goal = [tg.p[0] + tg.v[0] * 0.8, tg.p[1] + tg.v[1] * 0.8];
    else if (bsC) {
      // circling the building being searched
      const R = bsC[1] + 16;
      goal = [bsC[0][0] + Math.cos(this.time * 0.18) * R, bsC[0][1] + Math.sin(this.time * 0.18) * R];
    } else {
      const c = this.searchC ?? tg.p;
      const R = this.searchR * 0.55;
      goal = [c[0] + Math.cos(this.time * 0.22) * R, c[1] + Math.sin(this.time * 0.22) * R];
    }
    // fly: accelerate toward the goal, top speed ~40 m/s
    const dx = goal[0] - h.p[0], dy = goal[1] - h.p[1];
    const d = Math.hypot(dx, dy) || 1;
    const want = Math.min(40, d * 0.8);
    const ax = ((dx / d) * want - h.v[0]) * 1.2, ay = ((dy / d) * want - h.v[1]) * 1.2;
    h.v[0] += ax * dt;
    h.v[1] += ay * dt;
    h.p = [h.p[0] + h.v[0] * dt, h.p[1] + h.v[1] * dt];
    const sp = Math.hypot(h.v[0], h.v[1]);
    if (sp > 2) h.angle += wrap(Math.atan2(h.v[1], h.v[0]) - h.angle) * Math.min(1, dt * 1.5);
    // the searchlight: locked on when they see the player, sweeping otherwise
    let lg: Vec;
    if (tg && this.seenT < 2 && !h.leaving) lg = tg.p;
    else if (this.bs && bsC) {
      // the roof, then each way out, in turn
      const pts: Vec[] = [bsC[0], ...this.doorsOf(this.bs.b).slice(0, 4).map((d) => d.out)];
      lg = pts[Math.floor(this.time / 3.5) % pts.length];
    } else {
      const c = this.searchC ?? h.p;
      const R = this.searchR * 0.7;
      lg = [c[0] + Math.cos(this.time * 0.7) * R * Math.sin(this.time * 0.31), c[1] + Math.sin(this.time * 1.1) * R * 0.8];
    }
    const k = 1 - Math.exp(-(tg && this.seenT < 2 ? 4 : 1.2) * dt);
    h.light = [h.light[0] + (lg[0] - h.light[0]) * k, h.light[1] + (lg[1] - h.light[1]) * k];
    const off = dist(h.light, h.p);
    if (off > 45) h.light = [h.p[0] + ((h.light[0] - h.p[0]) / off) * 45, h.p[1] + ((h.light[1] - h.p[1]) / off) * 45];
  }

  private removeHeli(): void {
    const h = this.heli;
    if (!h) return;
    h.view.destroy({ children: true });
    h.shadow.destroy({ children: true });
    h.beam.destroy();
    this.heli = null;
    this.game.vehicles?.audio.setRotor(null);
  }

  // --- frame update -------------------------------------------------------------------------------

  update(dt: number): void {
    const h = this.heli;
    if (h) {
      h.spin += dt * 38;
      h.view.position.set(h.p[0], h.p[1]);
      h.view.rotation = h.angle;
      h.rotor.rotation = h.spin;
      h.shadow.position.set(h.p[0] + 7, h.p[1] + 10);
      h.shadow.rotation = h.angle;
      h.beam.position.set(h.light[0], h.light[1]);
      const hour = (this.game.peds?.clock.minutes ?? 720) / 60;
      const night = hour < 6.5 || hour > 19.5;
      h.beam.alpha = night ? 1 : 0.55;
      this.game.vehicles?.audio.setRotor({ x: h.p[0], y: h.p[1] });
    }
    this.offerRespray();
    // radio lines fade after a while
    const now = this.time;
    const keep = this.radio.filter((r) => now - r.t < 9);
    if (keep.length !== this.radio.length) {
      this.radio = keep;
      uiStore.set({ radio: [...keep] });
    }
    // officers out of sight on another floor stay hidden (the interiors code shows people again
    // when the player leaves a building)
    for (const u of this.units)
      for (const k of u.cops) {
        if (!k.virtual) continue;
        const v = this.game.ecs.get(k.e, 'view');
        if (v?.visible) v.visible = false;
      }
    const status = this.status(this.target());
    const key = this.stars > 0 ? `${this.stars}|${this.searching}|${Math.round(this.arrestK * 20)}|${status}` : '';
    if (key !== this.hudKey) {
      this.hudKey = key;
      uiStore.set({ wanted: this.stars > 0 ? { stars: this.stars, search: this.searching, arrest: this.arrestK, status } : null });
    }
  }

  /** Respray at a garage or workshop door: new paint, and an unseen suspect gets away. */
  private offerRespray(): void {
    const game = this.game;
    const bd = game.vehicles?.boarding;
    if (!bd?.driving || bd.vehicle === null || bd.phase !== 'driving') return;
    const v = game.ecs.get(bd.vehicle, 'vehicle');
    const t = game.ecs.get(bd.vehicle, 'transform');
    if (!v || !t || !v.model.paint || v.speed > 2) return;
    const doors = game.peds?.graph.doors ?? [];
    for (const d of doors) {
      if (d.b.type !== 'garage' && d.b.type !== 'workshop') continue;
      if (d.b.id === game.economy?.homeId) continue;
      const dd = Math.hypot(d.out[0] - t.x, d.out[1] - t.y);
      if (dd > 8) continue;
      const car = bd.vehicle;
      game.interactions.offer({
        id: `respray-${d.b.id}`,
        label: 'Respray ($250)',
        button: 'interact2',
        dist: dd,
        run: () => {
          if (this.stars > 0 && this.seenT < 3) return game.interactions.toast('Not with the police watching');
          if (cashCarried() < 250) return game.interactions.toast('A respray costs $250 in cash');
          payCash(250);
          const pool = (v.model.colors ?? DEFAULT_COLORS).filter((c) => c !== v.color);
          const col = pool[Math.floor(Math.random() * pool.length)] ?? 0x8c9097;
          v.color = col;
          v.view.setColor(col);
          game.vehicles?.audio.tick('reload', t.x, t.y);
          if (this.stars > 0) {
            this.standDown('respray');
            game.interactions.toast('Fresh paint: the police lost track of you');
          } else {
            this.heat = 0; // a new look: any lingering heat is gone too
            game.interactions.toast(`Resprayed ${colorName(col)}`);
          }
          if (car === this.descCar) this.descCar = null;
        },
      });
      return;
    }
  }

  // --- ending a chase -------------------------------------------------------------------------------

  /** The police give up (evaded or resprayed): units drive off, the helicopter leaves. */
  private standDown(why: 'lost' | 'respray'): void {
    this.stars = 0;
    this.heat = 0;
    this.recent.clear();
    this.hitCops.clear();
    this.lastKnown = null;
    this.zone = null;
    this.seenT = 99;
    this.lostT = 0;
    this.arrestT = 0;
    this.pending = [];
    this.intelBld = null;
    this.intelLevel = null;
    this.endSearch();
    this.endCordon();
    for (const u of this.units) u.mode = 'leave';
    if (this.heli) this.heli.leaving = true;
    this.say('Dispatch', why === 'respray' ? 'All units, no sign of the vehicle. Code 4.' : 'All units, suspect lost. Code 4, resume patrol.');
    this.game.interactions.toast('You lost the police');
  }

  /** Immediate reset (arrest, hospital): every unit is removed. */
  clear(): void {
    this.stars = 0;
    this.heat = 0;
    this.recent.clear();
    this.hitCops.clear();
    this.lastKnown = null;
    this.zone = null;
    this.seenT = 99;
    this.lostT = 0;
    this.arrestT = 0;
    this.pending = [];
    this.intelBld = null;
    this.intelLevel = null;
    this.endSearch();
    this.endCordon();
    for (const u of [...this.units]) this.dropUnit(u, true);
    for (const bl of [...this.blocks]) this.removeBlock(bl);
    this.perimSaid.clear();
    this.perimT = 0;
    this.removeHeli();
    this.heliCool = 0;
    this.radio = [];
    this.hudKey = '';
    uiStore.set({ wanted: null, radio: [] });
  }

  // --- radio ----------------------------------------------------------------------------------------

  private say(who: string, text: string): void {
    if (this.radio.some((r) => r.text === text && this.time - r.t < 6)) return;
    this.radio.push({ id: ++this.radioN, who, text, t: this.time });
    if (this.radio.length > 4) this.radio.shift();
    uiStore.set({ radio: [...this.radio] });
  }

  private anyCall(): string {
    const u = this.units.find((q) => q.mode !== 'leave');
    return u?.call ?? 'Dispatch';
  }

  private street(p: Vec): string {
    const g = this.game.traffic?.graph;
    const n = g?.nearest(p, undefined, 40);
    if (!n) return '';
    return this.game.map?.geo.roads.get(n.lane.road)?.road.name ?? '';
  }

  private carDesc(e: Entity): string {
    const v = this.game.ecs.get(e, 'vehicle');
    if (!v) return 'vehicle';
    return `${v.model.paint ? colorName(v.color) + ' ' : ''}${v.model.name}`;
  }

  /** Debug and tests: set the wanted level directly. */
  setWanted(stars: number): void {
    const tg = this.target();
    if (!tg) return;
    if (stars <= 0) return this.standDown('lost');
    this.heat = STAR_HEAT[Math.min(5, stars)] + 0.5;
    const was = this.stars;
    this.stars = Math.min(5, stars);
    this.riseT = this.time;
    this.lastKnown = tg.p;
    this.descCar = tg.car;
    this.seenT = 0;
    this.incidentT = this.time;
    this.everSeen = true;
    if (was === 0) this.say('Dispatch', `All units, suspect wanted${this.street(tg.p) ? ` near ${this.street(tg.p)}` : ''}.`);
  }
}

function inPoly(p: Vec, poly: Vec[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segDist(p: Vec, a: Vec, b: Vec): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L = dx * dx + dy * dy || 1;
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L, 0, 1);
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
}

function compass(a: number): string {
  // screen y points down: north is -y
  const deg = ((a * 180) / Math.PI + 450) % 360; // 0 = north
  return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(deg / 45) % 8];
}

function colorName(c: number): string {
  let best = 'grey', bd = Infinity;
  const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
  for (const [k, name] of COLOR_NAMES) {
    const d = (r - ((k >> 16) & 255)) ** 2 + (g - ((k >> 8) & 255)) ** 2 + (b - (k & 255)) ** 2;
    if (d < bd) (bd = d), (best = name);
  }
  return best;
}
