import type { Game } from '../game/Game';
import type { Entity } from '../engine/ecs';
import type { Vec } from '../map/types';
import { hashStr, pointInPoly, rng } from '../map/geom';
import type { InteriorInstance } from '../interior/instance';
import { toWorld, type FloorPlan, type Item } from '../interior/plan';
import { spec } from '../interior/furniture';
import type { Pose } from '../render/character';
import type { Anchor, Ped, Peds } from './peds';

/**
 * People inside buildings: whenever an interior is built (the player is near it, or walks to
 * another floor) it is filled with whoever would be there at this hour, placed by the furniture:
 * clerks behind counters, cooks at stoves, diners at tables, office workers at desks, residents
 * asleep in bed at night or cooking and watching TV in the evening. They are drawn only from
 * inside the building.
 */

interface Pop {
  plan: FloorPlan;
  /** The game hour it was filled for: refilled as the day goes on (not while the player is inside). */
  hour: number;
  ents: Entity[];
  /** Every place someone could be at this hour (more than are taken). */
  spots: Spot[];
  /** How many visitors it opened with (new ones come in to keep about that many). */
  visitors: number;
  arriveT: number;
}

/** What one occupant is up to between their spots. */
interface Life {
  spot: number;
  /** A customer, guest or resident (staff stay at their posts). */
  visitor: boolean;
  nextT: number;
  leaving: boolean;
  /** Closest they have got to where they are going, and for how long they have not got closer. */
  bestD: number;
  goT: number;
  fails: number;
}

/** Places people come into and leave during the day. */
const COME_GO = new Set(['store', 'minimarket', 'gunshop', 'gas_store', 'restaurant', 'bar', 'fastfood', 'mall', 'nightclub', 'gym', 'laundromat', 'barber', 'pharmacy', 'electronics', 'jewelry', 'bank', 'clinic']);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

interface Spot {
  a: Anchor;
  look: string;
  what: string;
}

const CASUAL = ['hoodie', 'tourist', 'elder', 'jogger', 'suit'];
const MAX_PER = 7;
/** Busier places. */
const MAX_BY: Record<string, number> = { mall: 12, nightclub: 14, fastfood: 9, gym: 9 };
const MAX_ALL = 64;

export class InteriorLife {
  private pops = new Map<InteriorInstance, Pop>();
  private lives = new Map<Entity, Life>();

  constructor(
    private game: Game,
    private peds: Peds,
  ) {}

  get count(): number {
    let n = 0;
    for (const p of this.pops.values()) n += p.ents.length;
    return n;
  }

  update(dt = 1 / 60): void {
    const im = this.game.interiors;
    if (!im) return;
    const live = new Set(im.instances());
    const hour = Math.floor(this.peds.clock.hour);
    for (const [inst, pop] of this.pops)
      if (!live.has(inst) || pop.plan !== inst.plan || (pop.hour !== hour && im.current !== inst)) {
        this.clear(pop);
        this.pops.delete(inst);
      }
    let total = this.count;
    // the building the player is in, then the nearest: they are filled first when the cap is near
    const pp = this.game.ecs.get(1, 'transform');
    const cen = (i: InteriorInstance) => i.b.poly.reduce((s, q) => [s[0] + q[0] / i.b.poly.length, s[1] + q[1] / i.b.poly.length], [0, 0]);
    const dd = (i: InteriorInstance) => (pp ? Math.hypot(cen(i)[0] - pp.x, cen(i)[1] - pp.y) : 0);
    const near = [...live].sort((a, b) => (a === im.current ? -1 : b === im.current ? 1 : 0) || dd(a) - dd(b));
    // walking into an empty building with the cap reached: make room by emptying the farthest
    const cur = im.current;
    if (cur && !this.pops.has(cur) && total >= MAX_ALL) {
      const far = [...this.pops.keys()].filter((i) => i !== cur).sort((a, b) => near.indexOf(b) - near.indexOf(a))[0];
      const fp = far && this.pops.get(far);
      if (far && fp) {
        total -= fp.ents.length;
        this.clear(fp);
        this.pops.delete(far);
      }
    }
    for (const inst of near) {
      if (this.pops.has(inst) || total >= MAX_ALL) continue;
      const pop: Pop = { plan: inst.plan, hour, ents: [], spots: [], visitors: 0, arriveT: rnd(8, 20) };
      if (!inst.onRoof && inst.b.id !== this.game.economy?.homeId) this.populate(inst, pop);
      this.pops.set(inst, pop);
      total += pop.ents.length;
    }
    for (const [inst, pop] of this.pops) this.routine(inst, pop, dt, total);
  }

  private clear(pop: Pop): void {
    for (const e of pop.ents) {
      const pd = this.peds.peds.get(e);
      if (pd) this.peds.remove(pd);
      this.lives.delete(e);
    }
  }

  // --- daily routine: moving about, leaving, coming in ---------------------------------------------

  private isVisitorSpot(s: Spot): boolean {
    return s.a.act === 'idle' && CASUAL.includes(s.look);
  }

  private freeSpot(pop: Pop, near?: Vec): number {
    const taken = new Set<number>();
    for (const e of pop.ents) {
      const L = this.lives.get(e);
      if (L && L.spot >= 0) taken.add(L.spot);
    }
    const free: number[] = [];
    pop.spots.forEach((s, i) => {
      if (!taken.has(i) && this.isVisitorSpot(s) && !s.a.lie) free.push(i);
    });
    if (!free.length) return -1;
    if (near) free.sort((a, b) => Math.hypot(pop.spots[a].a.p[0] - near[0], pop.spots[a].a.p[1] - near[1]) - Math.hypot(pop.spots[b].a.p[0] - near[0], pop.spots[b].a.p[1] - near[1]));
    return near && Math.random() < 0.5 ? free[0] : free[Math.floor(Math.random() * free.length)];
  }

  /** The street doors of this building (with a point just outside each). */
  private doors(inst: InteriorInstance) {
    return this.peds.graph.doors.filter((d) => d.b.id === inst.b.id && d.kind !== 'garage');
  }

  /** Can the player see this floor of this building right now? */
  private watched(inst: InteriorInstance, level: number): boolean {
    const cur = this.game.interiors?.current;
    return !!cur && cur === inst && cur.level === level && !cur.onRoof;
  }

  private routine(inst: InteriorInstance, pop: Pop, dt: number, total: number): void {
    const { ecs } = this.game;
    for (let i = pop.ents.length - 1; i >= 0; i--) {
      const e = pop.ents[i];
      const pd = this.peds.peds.get(e);
      const L = this.lives.get(e);
      if (!pd || !L || !pd.inside) {
        // gone, or ran out into the street (scared off): no longer this building's
        pop.ents.splice(i, 1);
        this.lives.delete(e);
        continue;
      }
      if (pd.act !== 'idle' && pd.act !== 'work') continue;
      const a = pd.anchor;
      const t = ecs.get(e, 'transform');
      if (!a || !t) continue;
      const P: Vec = [t.x, t.y];
      const level = ecs.get(e, 'character')?.level ?? 0;
      // walked out of the door: just someone on the street now
      if (L.leaving && !pointInPoly(P, inst.b.poly)) {
        this.peds.leftBuilding(pd, P);
        this.peds.calm(pd);
        pop.ents.splice(i, 1);
        this.lives.delete(e);
        continue;
      }
      // getting nowhere (furniture in the way, or a spot nobody can reach): sort it out
      const seated = !ecs.get(e, 'body')?.isActive();
      const d = Math.hypot(a.p[0] - P[0], a.p[1] - P[1]);
      if (d > 0.45 && !seated) {
        if (d < L.bestD - 0.25) (L.bestD = d), (L.goT = 0);
        else L.goT += dt;
        if (L.goT > 3) {
          L.goT = 0;
          L.bestD = Infinity;
          L.fails++;
          if (!this.watched(inst, level)) {
            // nobody is looking: they got there
            if (L.leaving) {
              this.peds.remove(pd);
              pop.ents.splice(i, 1);
              this.lives.delete(e);
              continue;
            }
            const body = ecs.get(e, 'body');
            body?.setPosition({ x: a.p[0], y: a.p[1] });
            t.x = t.px = a.p[0];
            t.y = t.py = a.p[1];
          } else if (L.fails >= 2 && !L.leaving) {
            // stay put where they are rather than walk on the spot
            pd.anchor = { ...a, p: P, sit: false, lie: false };
            L.spot = -1;
          } else if (!L.leaving) this.moveTo(pd, L, pop, P);
        }
      } else (L.bestD = d), (L.goT = 0);
      // a customer's next move: somewhere else in the place, or out of the door
      if (!L.visitor || L.leaving || a.lie) continue;
      L.nextT -= dt;
      if (L.nextT > 0) continue;
      L.nextT = rnd(30, 80);
      if (COME_GO.has(inst.b.type) && inst.level === 0 && Math.random() < 0.4) this.leave(pd, L, inst, P);
      else if (Math.random() < 0.7) this.moveTo(pd, L, pop, P);
    }
    // new customers walk in from the street to keep the place about as busy as it opened
    if (!COME_GO.has(inst.b.type) || inst.level !== 0 || pop.visitors === 0 || total >= MAX_ALL || this.peds.cordoned.has(inst.b.id)) return;
    pop.arriveT -= dt;
    if (pop.arriveT > 0) return;
    pop.arriveT = rnd(12, 35);
    const here = pop.ents.filter((e) => this.lives.get(e)?.visitor && !this.lives.get(e)?.leaving).length;
    if (here >= pop.visitors) return;
    const doors = this.doors(inst);
    if (!doors.length) return;
    const door = doors[Math.floor(Math.random() * doors.length)];
    const k = this.freeSpot(pop, door.at);
    if (k < 0) return;
    const at: Vec = [door.out[0] + door.n[0] * 0.8, door.out[1] + door.n[1] * 0.8];
    this.spawn(inst, pop, k, at, rnd(35, 90));
  }

  private moveTo(pd: Ped, L: Life, pop: Pop, P: Vec): void {
    const k = this.freeSpot(pop, P);
    if (k < 0) return;
    this.peds.rise(pd);
    L.spot = k;
    L.bestD = Infinity;
    L.goT = 0;
    pd.anchor = pop.spots[k].a;
    pd.goal = pop.spots[k].what;
  }

  private leave(pd: Ped, L: Life, inst: InteriorInstance, P: Vec): void {
    const doors = this.doors(inst);
    if (!doors.length) return;
    doors.sort((a, b) => Math.hypot(a.at[0] - P[0], a.at[1] - P[1]) - Math.hypot(b.at[0] - P[0], b.at[1] - P[1]));
    const d = doors[0];
    this.peds.rise(pd);
    L.leaving = true;
    L.spot = -1;
    L.bestD = Infinity;
    L.goT = 0;
    L.fails = 0;
    pd.anchor = { p: [d.out[0] + d.n[0] * 1.5, d.out[1] + d.n[1] * 1.5], face: Math.atan2(d.n[1], d.n[0]), act: 'idle' };
    pd.goal = 'leaving';
  }

  /** One occupant at a spot (standing at `at` to begin with, if given: walking in). */
  private spawn(inst: InteriorInstance, pop: Pop, k: number, at: Vec | null, nextT: number): Entity {
    const s = pop.spots[k];
    const p = at ?? s.a.p;
    const pd = this.peds.make(p[0], p[1], 'occupant', s.look, false);
    pd.inside = inst.b.id;
    pd.anchor = s.a;
    pd.act = s.a.act;
    pd.goal = s.what;
    pd.pace = 1.1;
    const c = this.game.ecs.req(pd.e, 'character');
    c.facing = c.prevFacing = s.a.face;
    c.level = inst.level;
    const view = this.game.ecs.req(pd.e, 'view');
    view.visible = false;
    view.zIndex = 37;
    pop.ents.push(pd.e);
    this.lives.set(pd.e, { spot: k, visitor: this.isVisitorSpot(s), nextT, leaving: false, bestD: Infinity, goT: 0, fails: 0 });
    return pd.e;
  }

  private populate(inst: InteriorInstance, pop: Pop): void {
    const b = inst.b;
    const plan = inst.plan;
    const f = plan.frame;
    const clock = this.peds.clock;
    const h = clock.hour;
    const R = rng(hashStr(`${b.id}:${inst.level}:${Math.floor(h)}`));
    const pick = <T>(a: T[]): T => a[Math.floor(R() * a.length)];
    const W = (it: Item) => {
      const loc = (dx: number, dy: number): Vec => {
        // quarter turns: 0 = front toward +v
        const r = ((it.rot % 4) + 4) % 4;
        const [x, y] = r === 0 ? [dx, dy] : r === 1 ? [-dy, dx] : r === 2 ? [-dx, -dy] : [dy, -dx];
        return [f.u[0] * x + f.v[0] * y, f.u[1] * x + f.v[1] * y];
      };
      const c = toWorld(f, it.c);
      const s = spec(it.type);
      const front = loc(0, 1), side = loc(1, 0);
      const at = (fw: number, sd = 0): Vec => [c[0] + front[0] * fw + side[0] * sd, c[1] + front[1] * fw + side[1] * sd];
      const ang = (v: Vec) => Math.atan2(v[1], v[0]);
      return { c, s, front, side, at, faceFront: ang(front), faceBack: ang([-front[0], -front[1]]) };
    };
    const spots: Spot[] = [];
    const stand = (p: Vec, face: number, look: string, what: string, pose?: Pose, act: 'work' | 'idle' = 'idle') =>
      spots.push({ a: { p, face, pose, act }, look, what });
    const sit = (p: Vec, face: number, look: string, what: string, pose?: Pose) => spots.push({ a: { p, face, pose, sit: true, act: 'idle' }, look, what });
    const lie = (p: Vec, face: number, look: string, what: string) => spots.push({ a: { p, face, lie: true, pose: 'sleep', act: 'idle' }, look, what });
    const items = (...types: string[]) => plan.items.filter((i) => types.includes(i.type));
    const faceTo = (p: Vec, q: Vec) => Math.atan2(q[1] - p[1], q[0] - p[0]);

    switch (b.type) {
      case 'store':
      case 'minimarket':
      case 'gunshop':
      case 'gas_store': {
        if (b.type !== 'gas_store' && !clock.between(7, 23)) break;
        for (const it of items('store_counter').slice(0, 2)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, 'clerk', 'serving at the counter');
        }
        const shelves = items('shelf_gondola', 'wall_shelf', 'drinks_cooler', 'gun_case', 'gun_rack');
        const n = Math.floor(R() * 3);
        for (let i = 0; i < n && shelves.length; i++) {
          const w = W(pick(shelves));
          stand(w.at(w.s.d / 2 + 0.55, (R() - 0.5) * w.s.w * 0.6), w.faceBack, pick(CASUAL), 'shopping');
        }
        break;
      }
      case 'jewelry':
      case 'pharmacy':
      case 'electronics':
      case 'bank':
      case 'barber':
      case 'laundromat': {
        const open = b.type === 'bank' ? clock.between(9, 17) : b.type === 'laundromat' ? clock.between(6, 23) : clock.between(9, 21);
        if (!open) break;
        for (const it of items('store_counter', 'teller_counter').slice(0, b.type === 'bank' ? 3 : 1)) {
          const w = W(it);
          if (it.type === 'teller_counter') for (const sd of [-1.2, 0, 1.2]) stand(w.at(-(w.s.d / 2 + 0.42), sd), w.faceFront, 'suit', 'at the teller window');
          else stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, b.type === 'bank' || b.type === 'jewelry' ? 'suit' : 'clerk', 'serving at the counter');
        }
        for (const it of items('teller_counter').slice(0, 1)) {
          const w = W(it);
          for (let k = 0; k < 1 + Math.floor(R() * 3); k++) stand(w.at(w.s.d / 2 + 0.6 + k * 0.7, (R() - 0.5) * 1.5), w.faceBack, pick(CASUAL), 'waiting in line');
        }
        for (const it of items('barber_chair')) {
          if (R() > 0.6) continue;
          const w = W(it);
          sit(w.c, w.faceBack, pick(CASUAL), 'getting a haircut');
          stand(w.at(0.55), w.faceBack, 'clerk', 'cutting hair', 'work', 'work');
        }
        for (const it of items('mall_bench', 'waiting_chairs')) {
          if (R() > 0.5) continue;
          const w = W(it);
          sit(w.at(0.05, (R() - 0.5) * 0.8), w.faceFront, pick(CASUAL), 'waiting');
        }
        const browse = items('jewel_case', 'display_table', 'tv_wall', 'shelf_gondola', 'wall_shelf', 'washer');
        const n = Math.floor(R() * 4);
        for (let i = 0; i < n && browse.length; i++) {
          const w = W(pick(browse));
          stand(w.at(w.s.d / 2 + 0.55, (R() - 0.5) * w.s.w * 0.5), w.faceBack, pick(CASUAL), 'shopping');
        }
        break;
      }
      case 'fastfood': {
        if (!clock.between(6, 2)) break;
        for (const it of items('store_counter').slice(0, 1)) {
          const w = W(it);
          for (const sd of [-0.7, 0.7]) stand(w.at(-(w.s.d / 2 + 0.42), sd), w.faceFront, 'clerk', 'taking orders');
          for (let k = 0; k < Math.floor(R() * 3); k++) stand(w.at(w.s.d / 2 + 0.6 + k * 0.7), w.faceBack, pick(CASUAL), 'ordering food');
        }
        for (const it of items('fryer').slice(0, 2)) {
          const w = W(it);
          stand(w.at(w.s.d / 2 + 0.4), w.faceBack, 'chef', 'frying', 'work', 'work');
        }
        for (const it of items('ff_booth', 'table_4')) {
          if (R() > 0.45) continue;
          const w = W(it);
          const k = w.s.w / 2 - 0.25;
          const sd = R() < 0.5 ? -k : k;
          const p = it.type === 'ff_booth' ? w.at(0, sd) : w.at(0, -(w.s.w / 2 - 0.12));
          sit(p, faceTo(p, w.c), pick(CASUAL), 'eating');
        }
        break;
      }
      case 'nightclub': {
        if (!clock.between(21, 4)) break;
        for (const it of items('bar_counter').slice(0, 1)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.45)), w.faceFront, 'hoodie', 'tending bar', 'work', 'work');
        }
        for (const it of items('dj_booth').slice(0, 1)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.4)), w.faceFront, 'hoodie', 'playing records', 'work', 'work');
        }
        for (const it of items('dance_floor').slice(0, 1)) {
          const w = W(it);
          for (let k = 0; k < 6 + Math.floor(R() * 4); k++) {
            const p = w.at((R() - 0.5) * 3.4, (R() - 0.5) * 3.4);
            stand(p, R() * Math.PI * 2, pick(CASUAL), 'dancing', R() < 0.5 ? 'wave' : undefined);
          }
        }
        for (const it of items('sofa')) {
          if (R() > 0.6) continue;
          const w = W(it);
          sit(w.at(0.08, (R() - 0.5) * 0.9), w.faceFront, pick(CASUAL), 'having a drink');
        }
        for (const it of items('bar_stool')) {
          if (R() > 0.4) continue;
          const w = W(it);
          sit(w.c, w.faceBack + Math.PI, pick(CASUAL), 'having a drink');
        }
        break;
      }
      case 'gym': {
        if (!clock.between(6, 23)) break;
        for (const it of items('reception_desk').slice(0, 1)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, 'jogger', 'at the front desk');
        }
        for (const it of items('treadmill', 'weight_bench', 'dumbbell_rack')) {
          if (R() > 0.45) continue;
          const w = W(it);
          if (it.type === 'weight_bench') sit(w.c, w.faceFront, 'jogger', 'lifting');
          else if (it.type === 'treadmill') sit(w.at(0.1), w.faceBack + Math.PI, 'jogger', 'running', 'work');
          else stand(w.at(w.s.d / 2 + 0.5), w.faceBack, 'jogger', 'lifting weights', 'work', 'work');
        }
        break;
      }
      case 'mall': {
        if (!clock.between(9, 22)) break;
        for (const it of items('store_counter')) {
          if (R() > 0.75) continue;
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, 'clerk', 'serving at the counter');
        }
        for (const it of items('kiosk')) {
          const w = W(it);
          stand(w.at(w.s.d / 2 + 0.4), w.faceBack, 'clerk', 'minding a kiosk');
        }
        for (const it of items('mall_bench', 'table_4')) {
          if (R() > 0.4) continue;
          const w = W(it);
          sit(w.at(0.05, (R() - 0.5) * 0.8), w.faceFront, pick(CASUAL), it.type === 'table_4' ? 'eating' : 'resting');
        }
        const browse = items('clothes_rack', 'display_table', 'jewel_case', 'tv_wall', 'shelf_gondola');
        for (let i = 0; i < 4 && browse.length; i++) {
          const w = W(pick(browse));
          stand(w.at(w.s.d / 2 + 0.55, (R() - 0.5) * w.s.w * 0.5), w.faceBack, pick(CASUAL), 'shopping');
        }
        break;
      }
      case 'restaurant': {
        if (!clock.between(10.5, 23.5)) break;
        for (const it of items('stove', 'pro_stove', 'prep_table').slice(0, 2)) {
          const w = W(it);
          stand(w.at(w.s.d / 2 + 0.38), w.faceBack, 'chef', 'cooking', 'work', 'work');
        }
        const tables = items('table_4', 'dining_set');
        for (const it of tables) {
          if (R() > 0.55) continue;
          const w = W(it);
          const k = w.s.w / 2 - 0.12;
          for (const sd of R() < 0.5 ? [-k] : [-k, k]) {
            const p = w.at(0, sd);
            sit(p, faceTo(p, w.c), pick(CASUAL), 'eating out');
          }
        }
        if (tables.length) {
          const w = W(pick(tables));
          stand(w.at(w.s.d / 2 + 0.7), w.faceBack, 'clerk', 'waiting tables');
        }
        break;
      }
      case 'bar': {
        if (!clock.between(16, 3)) break;
        const counters = items('bar_counter');
        for (const it of counters.slice(0, 1)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.45)), w.faceFront, 'hoodie', 'tending bar', 'work', 'work');
        }
        for (const it of items('bar_stool')) {
          if (R() > 0.5 || !counters.length) continue;
          const w = W(it);
          const cw = W(counters[0]);
          sit(w.c, faceTo(w.c, cw.c), pick(CASUAL), 'having a drink');
        }
        for (const it of items('table_4')) {
          if (R() > 0.4) continue;
          const w = W(it);
          const p = w.at(0, -(w.s.w / 2 - 0.12));
          sit(p, faceTo(p, w.c), pick(CASUAL), 'having a drink');
        }
        for (const it of items('pool_table')) {
          if (R() > 0.45) continue;
          const w = W(it);
          const p = w.at(0, w.s.w / 2 + 0.5);
          stand(p, faceTo(p, w.c), pick(CASUAL), 'playing pool');
        }
        break;
      }
      case 'house':
      case 'apartment':
      case 'hotel':
      case 'motel': {
        const night = clock.between(22.5, 6.5);
        const evening = clock.between(17, 22.5) || clock.between(6.5, 8.5);
        if (b.type === 'hotel' || b.type === 'motel')
          for (const it of items('reception_desk').slice(0, 1)) {
            const w = W(it);
            stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, 'suit', 'at the front desk');
          }
        for (const it of items('bed_double', 'bed_single')) {
          if (night ? R() > 0.75 : R() > 0.08) continue;
          const w = W(it);
          const sides = it.type === 'bed_double' && R() < 0.6 ? [-0.38, 0.38] : [0];
          for (const sd of sides) lie(w.at(-0.1, sd), w.faceFront, pick(CASUAL), 'asleep');
        }
        if (!night) {
          const homeish = b.type === 'house' || b.type === 'apartment';
          const home = evening ? 0.7 : homeish ? 0.4 : 0.25;
          const before = spots.length;
          /** Everything someone at home might be doing, by the furniture it happens at. */
          const chores: { types: string[]; k: number; put: (w: ReturnType<typeof W>) => void }[] = [
            { types: ['stove'], k: 0.8, put: (w) => stand(w.at(w.s.d / 2 + 0.38), w.faceBack, pick(CASUAL), 'cooking', 'work', 'work') },
            { types: ['kitchen_counter', 'kitchen_island'], k: 0.35, put: (w) => stand(w.at(w.s.d / 2 + 0.38, (R() - 0.5) * w.s.w * 0.5), w.faceBack, pick(CASUAL), 'making a snack', 'work', 'work') },
            { types: ['fridge'], k: 0.2, put: (w) => stand(w.at(w.s.d / 2 + 0.45), w.faceBack, pick(CASUAL), 'looking in the fridge') },
            { types: ['sofa'], k: 1, put: (w) => sit(w.at(0.08, (R() - 0.5) * 0.9), w.faceFront, pick(CASUAL), pick(['watching TV', 'on the phone', 'napping on the sofa'])) },
            { types: ['armchair'], k: 0.5, put: (w) => sit(w.at(0.05), w.faceFront, pick(CASUAL), pick(['reading', 'on the phone'])) },
            { types: ['dining_set'], k: 0.5, put: (w) => { const p = w.at(0, -(w.s.w / 2 - 0.12)); sit(p, faceTo(p, w.c), pick(CASUAL), pick(['at the table', 'having lunch', 'paying bills'])); } },
            { types: ['home_desk', 'desk_set'], k: 0.6, put: (w) => sit(w.at(w.s.d / 2 - 0.28), w.faceBack, pick(CASUAL), pick(['on the computer', 'working from home', 'gaming'])) },
            { types: ['bed_double', 'bed_single'], k: 0.25, put: (w) => lie(w.at(-0.1), w.faceFront, pick(CASUAL), pick(['napping', 'scrolling in bed'])) },
            { types: ['wardrobe', 'dresser'], k: 0.2, put: (w) => stand(w.at(w.s.d / 2 + 0.45), w.faceBack, pick(CASUAL), 'getting dressed') },
            { types: ['washer', 'dryer', 'ironing_board'], k: 0.3, put: (w) => stand(w.at(w.s.d / 2 + 0.42), w.faceBack, pick(CASUAL), 'doing laundry', 'work', 'work') },
            { types: ['bookshelf'], k: 0.15, put: (w) => stand(w.at(w.s.d / 2 + 0.5), w.faceBack, pick(CASUAL), 'picking a book', 'phone') },
            { types: ['piano'], k: 0.4, put: (w) => sit(w.at(w.s.d / 2 + 0.25), w.faceBack, pick(CASUAL), 'playing the piano') },
            { types: ['treadmill'], k: 0.4, put: (w) => stand(w.c, w.faceBack, 'jogger', 'running on the treadmill') },
            { types: ['weight_bench'], k: 0.35, put: (w) => lie(w.c, w.faceFront, 'jogger', 'lifting weights') },
            { types: ['play_mat', 'toy_box'], k: 0.4, put: (w) => sit(w.c, w.faceFront, pick(CASUAL), 'playing with the kids') },
            { types: ['dog_bed', 'cat_bed'], k: 0.3, put: (w) => stand(w.at(w.s.d / 2 + 0.45), w.faceBack, pick(CASUAL), 'feeding the pet') },
            { types: ['workbench', 'tool_cabinet'], k: 0.35, put: (w) => stand(w.at(w.s.d / 2 + 0.42), w.faceBack, pick(CASUAL), 'fixing something', 'work', 'work') },
            { types: ['tv_stand'], k: 0.15, put: (w) => stand(w.at(w.s.d / 2 + 0.9), w.faceBack, pick(CASUAL), 'playing video games', 'phone') },
          ];
          for (const ch of chores) for (const it of items(...ch.types)) if (R() < home * ch.k) ch.put(W(it));
          // nearly every home has somebody in during the day
          if (homeish && spots.length === before && R() < 0.9) {
            const all = chores.flatMap((ch) => items(...ch.types).map((it) => ({ ch, it })));
            if (all.length) {
              const { ch, it } = pick(all);
              ch.put(W(it));
            }
          }
        }
        break;
      }
      case 'office': {
        if (!clock.between(8, 18.5)) break;
        for (const it of items('reception_desk').slice(0, 1)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, 'suit', 'at reception');
        }
        for (const it of items('desk_set')) {
          if (R() > 0.7) continue;
          const w = W(it);
          sit(w.at(w.s.d / 2 - 0.28), w.faceBack, pick(['suit', 'clerk', 'tourist', 'hoodie']), 'working at a desk', 'work');
        }
        for (const it of items('meeting_table')) {
          if (R() > 0.3) continue;
          const w = W(it);
          for (const sd of [-1, 1]) {
            const p = w.at((R() - 0.5) * 0.8, sd * (w.s.w / 2 - 0.25));
            sit(p, faceTo(p, w.c), 'suit', 'in a meeting');
          }
        }
        break;
      }
      case 'clinic': {
        if (!clock.between(8, 20)) break;
        for (const it of items('reception_desk').slice(0, 1)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, 'clerk', 'at reception');
        }
        for (const it of items('waiting_chairs')) {
          const n = Math.floor(R() * 3);
          const w = W(it);
          for (let k = 0; k < n; k++) sit(w.at(0.05, (k - 1) * 0.65), w.faceFront, pick(CASUAL), 'waiting');
        }
        for (const it of items('exam_bed')) {
          if (R() > 0.4) continue;
          const w = W(it);
          lie(w.c, w.faceFront, pick(CASUAL), 'being examined');
        }
        break;
      }
      case 'police': {
        for (const it of items('reception_desk').slice(0, 1)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, 'suit', 'on desk duty');
        }
        break;
      }
      case 'warehouse':
      case 'workshop':
      case 'garage': {
        if (!clock.between(7, 18)) break;
        const benches = items('workbench', 'pallet_rack', 'tool_cabinet');
        const n = Math.min(benches.length, 1 + Math.floor(R() * 2));
        for (let i = 0; i < n; i++) {
          const w = W(benches[i]);
          stand(w.at(w.s.d / 2 + 0.42), w.faceBack, 'worker', 'working', 'work', 'work');
        }
        break;
      }
    }

    pop.spots = spots;
    const n = Math.min(spots.length, MAX_BY[b.type] ?? MAX_PER);
    for (let k = 0; k < n; k++) this.spawn(inst, pop, k, null, rnd(15, 80));
    pop.visitors = pop.ents.filter((e) => this.lives.get(e)?.visitor).length;
  }
}
