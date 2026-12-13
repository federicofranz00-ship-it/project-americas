import type { Building, BuildingType, Vec } from '../map/types';
import { add, dist, dot, hashStr, mul, norm, pointInPoly, right, rng, sub } from '../map/geom';
import { ITEMS, type ItemType } from './furniture';
import { handmadePlan } from './handmade';
import { defaultRoof } from '../map/roof';
import { robbable, storeKind } from '../crime/stores';
import { isHome } from '../economy/home';
import { isOrtho, mainAndWings, onOutline, subtract } from '../map/shape';

/**
 * Procedural floor plans. Everything is generated in the building's local frame: u runs along the
 * front wall (the wall with the main entrance), v points inward. Rooms are axis-aligned rects in
 * that frame; walls are derived from room edges, then cut where doors are. A building's plan for a
 * given level is always the same (seeded by building id + level).
 */

export type R = [number, number, number, number]; // u0, v0, u1, v1

export type RoomKind =
  | 'sales' | 'storage' | 'office' | 'restroom'
  | 'living' | 'kitchen' | 'bedroom' | 'bathroom' | 'hall'
  | 'corridor' | 'lobby' | 'dining' | 'bar' | 'kitchen_pro'
  | 'apt' | 'hotel_room' | 'motel_room' | 'open_office' | 'meeting' | 'exam' | 'waiting'
  | 'warehouse' | 'workshop' | 'garage' | 'stairs' | 'elevator' | 'roof'
  | 'concourse' | 'vault';

export type FloorMat = 'wood' | 'tile' | 'carpet' | 'linoleum' | 'concrete' | 'bath' | 'checker' | 'roof';

export interface Frame {
  o: Vec;
  u: Vec;
  v: Vec;
  W: number;
  D: number;
  /** World angle of the u axis. */
  angle: number;
  /** Footprint in local coordinates. */
  outline: Vec[];
  /** Rooms outside the main body W x D (L, T and U shaped footprints), local rects. */
  wings: R[];
}

export interface Room {
  id: number;
  kind: RoomKind;
  r: R;
  floor: FloorMat;
  /** A mall unit's kind of shop (clothing, shoes, electronics, jewelry, pharmacy, fastfood, store). */
  shop?: string;
}

export type DoorKind = 'hinged' | 'double' | 'garage' | 'arch';

export interface Door {
  id: string;
  /** Opening end points (local), on a wall line. */
  a: Vec;
  b: Vec;
  kind: DoorKind;
  exterior: boolean;
  locked: boolean;
  /** Rooms on each side (-1 = outdoors). */
  rooms: [number, number];
}

export interface Seg {
  a: Vec;
  b: Vec;
  exterior: boolean;
}

export interface Item {
  type: ItemType;
  /** Centre (local). */
  c: Vec;
  /** Quarter turns: 0 = front toward +v, 1 = -u, 2 = -v, 3 = +u. */
  rot: number;
  room: number;
}

export interface Stairs {
  r: R;
  kind: 'stairs' | 'elevator';
  room: number;
}

export interface FloorPlan {
  building: string;
  level: number;
  /** Number of floors (the roof is level `levels`). */
  levels: number;
  frame: Frame;
  rooms: Room[];
  walls: Seg[];
  doors: Door[];
  windows: Seg[];
  items: Item[];
  stairs: Stairs[];
  lights: Vec[];
}

export const WALL_EXT = 0.3;
export const WALL_INT = 0.14;
const EPS = 0.02;

// --- frame ------------------------------------------------------------------------------------

export function frameOf(b: Building): Frame {
  const n = b.poly.length;
  const front = b.entrances.find((e) => e.kind === 'front') ?? b.entrances[0];
  let i = front?.edge ?? 0;
  if (!front) {
    let best = 0;
    for (let k = 0; k < n; k++) {
      const l = dist(b.poly[k], b.poly[(k + 1) % n]);
      if (l > best) (best = l), (i = k);
    }
  }
  const p0 = b.poly[i], p1 = b.poly[(i + 1) % n];
  const u = norm(sub(p1, p0));
  const v = right(u); // inward for clockwise footprints
  const W = dist(p0, p1);
  let D = 0;
  for (const p of b.poly) D = Math.max(D, dot(sub(p, p0), v));
  const f: Frame = { o: p0, u, v, W, D, angle: Math.atan2(u[1], u[0]), outline: [], wings: [] };
  f.outline = b.poly.map((p) => toLocal(f, p));
  if (b.poly.length > 4) f.outline = snapOutline(f.outline, W);
  if (b.poly.length > 4 && isOrtho(f.outline)) {
    // the main body behind the front wall is laid out as usual; the rest are wings
    const { main, wings } = mainAndWings(f.outline, W);
    f.D = main[3];
    f.wings = wings.filter((w) => w[2] - w[0] > 0.5 && w[3] - w[1] > 0.5);
  }
  return f;
}

/**
 * Corners rounded to 1 cm in the world drift a little in a turned frame: values within 10 cm of
 * each other become one (0 and W stay exact), so walls and wings line up with the main body.
 */
function snapOutline(outline: Vec[], W: number): Vec[] {
  const snap = (vals: number[], fixed: number[]) => {
    const groups: number[][] = [];
    for (const v of [...vals].sort((a, b) => a - b)) {
      const g = groups[groups.length - 1];
      if (g && v - g[g.length - 1] < 0.1) g.push(v);
      else groups.push([v]);
    }
    return (v: number) => {
      const g = groups.find((q) => v >= q[0] - 1e-9 && v <= q[q.length - 1] + 1e-9)!;
      const fx = fixed.find((x) => g.some((q) => Math.abs(q - x) < 0.1));
      return fx ?? Math.round((g.reduce((s, q) => s + q, 0) / g.length) * 1000) / 1000;
    };
  };
  const sx = snap(outline.map((p) => p[0]), [0, W]);
  const sy = snap(outline.map((p) => p[1]), [0]);
  return outline.map(([x, y]) => [sx(x), sy(y)]);
}

export const toWorld = (f: Frame, [x, y]: Vec): Vec => add(f.o, add(mul(f.u, x), mul(f.v, y)));
export const toLocal = (f: Frame, p: Vec): Vec => {
  const d = sub(p, f.o);
  return [dot(d, f.u), dot(d, f.v)];
};

/** Floors a building really gets (tiny footprints stay single-storey). */
export function levelsOf(b: Building): number {
  const f = frameOf(b);
  if (f.W < 7 || f.D < 6) return 1;
  // the tiny-house layout has no room for a staircase
  if (b.type === 'house' && (f.W < 7.5 || f.D < 7.5)) return 1;
  return Math.max(1, Math.min(b.floors, 30));
}

// --- generation context -----------------------------------------------------------------------

type Family = 'retail' | 'restaurant' | 'bar' | 'house' | 'corridor' | 'motel' | 'hall' | 'mall';

const FAMILY: Record<BuildingType, Family> = {
  store: 'retail',
  minimarket: 'retail',
  gunshop: 'retail',
  gas_store: 'retail',
  restaurant: 'restaurant',
  bar: 'bar',
  house: 'house',
  apartment: 'corridor',
  hotel: 'corridor',
  office: 'corridor',
  clinic: 'corridor',
  police: 'corridor',
  motel: 'motel',
  warehouse: 'hall',
  garage: 'hall',
  workshop: 'hall',
  jewelry: 'retail',
  pharmacy: 'retail',
  electronics: 'retail',
  bank: 'retail',
  gym: 'retail',
  laundromat: 'retail',
  barber: 'retail',
  fastfood: 'restaurant',
  nightclub: 'bar',
  mall: 'mall',
};

/** Main-room floors that differ from the room kind's usual one. */
const MAIN_FLOOR: Partial<Record<BuildingType, FloorMat>> = {
  jewelry: 'carpet', bank: 'tile', fastfood: 'checker', nightclub: 'wood', gym: 'concrete', barber: 'checker', laundromat: 'tile', electronics: 'tile', pharmacy: 'linoleum',
};

const FLOOR_OF: Partial<Record<RoomKind, FloorMat>> = {
  sales: 'linoleum', storage: 'concrete', office: 'carpet', restroom: 'bath', living: 'wood',
  kitchen: 'tile', bedroom: 'wood', bathroom: 'bath', hall: 'wood', corridor: 'linoleum',
  lobby: 'tile', dining: 'wood', bar: 'wood', kitchen_pro: 'tile', apt: 'wood', hotel_room: 'carpet',
  motel_room: 'carpet', open_office: 'carpet', meeting: 'carpet', exam: 'linoleum', waiting: 'linoleum',
  warehouse: 'concrete', workshop: 'concrete', garage: 'concrete', stairs: 'concrete', elevator: 'linoleum',
  roof: 'roof', concourse: 'tile', vault: 'concrete',
};

export class Ctx {
  rooms: Room[] = [];
  doors: Door[] = [];
  stairs: Stairs[] = [];
  items: Item[] = [];
  /** Areas items must keep clear of (door swings, stairs), local rects. */
  clear: R[] = [];
  rand: () => number;
  constructor(
    readonly b: Building,
    readonly f: Frame,
    readonly level: number,
    readonly levels: number,
  ) {
    this.rand = rng(hashStr(`${b.id}#${level}`));
  }
  get W(): number {
    return this.f.W;
  }
  get D(): number {
    return this.f.D;
  }
  room(kind: RoomKind, r: R, floor?: FloorMat): number {
    const id = this.rooms.length;
    this.rooms.push({ id, kind, r, floor: floor ?? FLOOR_OF[kind] ?? 'linoleum' });
    return id;
  }
  /** Door on the wall shared by two rooms; `at` picks the position along it (0..1, default middle). */
  connect(a: number, b: number, kind: DoorKind = 'hinged', at = 0.5, width?: number, locked = false): boolean {
    // stairwells are open: a door leaf swinging into one jams against the handrail
    if (this.rooms[a].kind === 'stairs' || this.rooms[b].kind === 'stairs') {
      kind = 'arch';
      locked = false;
      width = Math.max(width ?? 0, 1.4);
    }
    const A = this.rooms[a].r, B = this.rooms[b].r;
    const w = width ?? (kind === 'double' ? 1.7 : kind === 'arch' ? 1.4 : 0.9);
    let line: { fixed: number; axis: 'u' | 'v'; lo: number; hi: number } | null = null;
    if (Math.abs(A[2] - B[0]) < EPS || Math.abs(B[2] - A[0]) < EPS) {
      const x = Math.abs(A[2] - B[0]) < EPS ? A[2] : A[0];
      line = { fixed: x, axis: 'u', lo: Math.max(A[1], B[1]), hi: Math.min(A[3], B[3]) };
    } else if (Math.abs(A[3] - B[1]) < EPS || Math.abs(B[3] - A[1]) < EPS) {
      const y = Math.abs(A[3] - B[1]) < EPS ? A[3] : A[1];
      line = { fixed: y, axis: 'v', lo: Math.max(A[0], B[0]), hi: Math.min(A[2], B[2]) };
    }
    if (!line) return false;
    const room = Math.min(w, line.hi - line.lo - 0.3);
    if (room < 0.75) return false;
    const margin = 0.15 + room / 2;
    const c = Math.min(line.hi - margin, Math.max(line.lo + margin, line.lo + (line.hi - line.lo) * at));
    const a0: Vec = line.axis === 'u' ? [line.fixed, c - room / 2] : [c - room / 2, line.fixed];
    const b0: Vec = line.axis === 'u' ? [line.fixed, c + room / 2] : [c + room / 2, line.fixed];
    this.addDoor(a0, b0, kind, false, [a, b], locked);
    return true;
  }
  addDoor(a: Vec, b: Vec, kind: DoorKind, exterior: boolean, rooms: [number, number], locked = false): Door {
    const d: Door = { id: `${this.b.id}:${this.level}:${this.doors.length}`, a, b, kind, exterior, locked, rooms };
    this.doors.push(d);
    // keep the swing area clear (both sides)
    const t = norm(sub(b, a));
    const n: Vec = [-t[1], t[0]];
    const ext = kind === 'garage' ? 2.5 : 1.05;
    const pts = [add(a, mul(n, ext)), add(a, mul(n, -ext)), add(b, mul(n, ext)), add(b, mul(n, -ext))];
    this.clear.push([Math.min(...pts.map((p) => p[0])) - 0.1, Math.min(...pts.map((p) => p[1])) - 0.1, Math.max(...pts.map((p) => p[0])) + 0.1, Math.max(...pts.map((p) => p[1])) + 0.1]);
    return d;
  }
  /** Smallest room containing p (halls may contain carved-out offices). */
  roomAt(p: Vec): number {
    let best = -1, ba = Infinity;
    for (const r of this.rooms) {
      if (!(p[0] >= r.r[0] - EPS && p[0] <= r.r[2] + EPS && p[1] >= r.r[1] - EPS && p[1] <= r.r[3] + EPS)) continue;
      const a = (r.r[2] - r.r[0]) * (r.r[3] - r.r[1]);
      if (a < ba) (ba = a), (best = r.id);
    }
    return best;
  }
  addStairs(r: R, kind: 'stairs' | 'elevator', room: number): void {
    this.stairs.push({ r, kind, room });
  }
}

// --- entrances --------------------------------------------------------------------------------

const DOOR_WIDTH: Record<Family, number> = { retail: 1.8, restaurant: 1.8, bar: 1.6, house: 1.0, corridor: 1.8, motel: 1.0, hall: 1.2, mall: 2.6 };

function exteriorDoors(ctx: Ctx, fam: Family): void {
  const { b, f } = ctx;
  const n = b.poly.length;
  for (const e of b.entrances) {
    const pa = toLocal(f, b.poly[e.edge]), pb = toLocal(f, b.poly[(e.edge + 1) % n]);
    const len = dist(pa, pb);
    const dir = norm(sub(pb, pa));
    const w = Math.min(len - 0.6, e.width ?? (e.kind === 'garage' ? 3.2 : e.kind === 'front' ? DOOR_WIDTH[fam] : 0.95));
    if (w < 0.7) continue;
    const t = Math.min(1 - (w / 2 + 0.3) / len, Math.max((w / 2 + 0.3) / len, e.t));
    const c = add(pa, mul(dir, t * len));
    const a = add(c, mul(dir, -w / 2)), bb = add(c, mul(dir, w / 2));
    const inward = right(dir);
    const room = ctx.roomAt(add(c, mul(inward, 0.5)));
    if (room < 0) continue;
    const kind: DoorKind = e.kind === 'garage' ? 'garage' : w >= 1.5 ? 'double' : 'hinged';
    // Shops and public buildings are open at the front; back doors and about half the homes are
    // locked (lockpickable). Seeded per building so it never changes.
    const lockRoll = rng(hashStr(`${b.id}:lock`))();
    const locked = kind !== 'garage' && (e.kind === 'back' || e.kind === 'service' || (fam === 'house' && lockRoll < 0.5));
    ctx.addDoor(a, bb, kind, true, [room, -1], locked);
  }
}

/** Main entrance position along the front wall (local u). */
function entranceU(ctx: Ctx): number {
  const e = ctx.b.entrances.find((x) => x.kind === 'front') ?? ctx.b.entrances[0];
  return e ? e.t * ctx.W : ctx.W / 2;
}

// --- stair core (shared by every level of multi-storey non-house buildings) --------------------

const CORE_LEN = 3.2;
const CORR = 1.8;

function corridorBand(D: number): [number, number] {
  if (D < 9) return [0, WALL_EXT + CORR];
  const c0 = Math.round((D / 2 - CORR / 2) * 10) / 10;
  return [c0, c0 + CORR];
}

function coreRect(ctx: Ctx): R {
  const [c0, c1] = corridorBand(ctx.D);
  return [ctx.W - CORE_LEN, c0, ctx.W, c1];
}

function elevatorRect(ctx: Ctx): R | null {
  if (ctx.levels < 4) return null;
  const [c0, c1] = corridorBand(ctx.D);
  return [0, c0, 2.2, c1];
}

// --- layouts ----------------------------------------------------------------------------------

function layoutRetail(ctx: Ctx, kind: 'retail' | 'restaurant' | 'bar'): void {
  const { W, D } = ctx;
  const multi = ctx.levels > 1;
  const backD = D >= 8 ? Math.min(5, Math.max(3, D * 0.3)) : 0;
  const mainKind: RoomKind = kind === 'restaurant' ? 'dining' : kind === 'bar' ? 'bar' : 'sales';
  const mainU1 = multi ? W - CORE_LEN : W;
  const main = ctx.room(mainKind, [0, 0, mainU1, D - backD], MAIN_FLOOR[ctx.b.type]);
  if (multi) {
    const core = coreRect(ctx);
    const front = core[1] > 2 ? ctx.room('office', [mainU1, 0, W, core[1]]) : -1;
    const st = ctx.room('stairs', core);
    ctx.addStairs(core, 'stairs', st);
    ctx.connect(main, st, 'arch', 0.5, 1.2);
    if (front >= 0) ctx.connect(main, front, 'hinged', 0.3, 0.9, true);
    if (core[3] < D - backD - 1.5) {
      const rear = ctx.room('storage', [mainU1, core[3], W, D - backD]);
      ctx.connect(main, rear, 'hinged', 0.7);
    }
  }
  if (!backD) return;
  const bv0 = D - backD;
  const backKinds: RoomKind[] =
    ctx.b.type === 'bank' ? ['vault', 'office', 'restroom']
    : ctx.b.type === 'gym' ? ['restroom', 'storage', 'office']
    : kind === 'restaurant' ? ['kitchen_pro', 'restroom', 'storage'] : kind === 'bar' ? ['storage', 'restroom', 'office'] : ['storage', 'office', 'restroom'];
  const widths = kind === 'restaurant' ? [Math.max(4, W * 0.5), 2.2] : [Math.max(3, W * 0.45), W >= 10 ? 3 : 0];
  const cells: [RoomKind, number][] = [];
  let u = 0;
  for (let i = 0; i < backKinds.length; i++) {
    const last = i === backKinds.length - 1;
    const w = last ? W - u : widths[i];
    if (w < 1.8 && !last) continue;
    if (W - u - w < 1.8 && !last) {
      cells.push([backKinds[i], W - u]);
      u = W;
      break;
    }
    cells.push([backKinds[i], w]);
    u += w;
  }
  u = 0;
  const ids: number[] = [];
  for (const [k, w] of cells) {
    const id = ctx.room(k, [u, bv0, u + w, D]);
    ids.push(id);
    u += w;
  }
  // main -> first back room (storage / kitchen); others open from the main room or the storage
  for (let i = 0; i < ids.length; i++) {
    const k = ctx.rooms[ids[i]].kind;
    const ok = ctx.connect(main, ids[i], k === 'kitchen_pro' ? 'double' : 'hinged', 0.5, undefined, k === 'office' || k === 'vault');
    if (!ok && i > 0) ctx.connect(ids[i - 1], ids[i]);
  }
}

/** The mall's central aisle runs from the entrance hall along the front to the back wall. */
function mallAxis(ctx: Ctx): number {
  return Math.round((ctx.W / 2) * 10) / 10;
}
const MALL_HALL = 4.5;

/** Stairs at the far end of the aisle, the same on every floor. */
function mallStairs(ctx: Ctx): R {
  const eu = mallAxis(ctx);
  return [eu - 0.9, ctx.D - 3.2, eu + 0.9, ctx.D];
}

const MALL_SHOPS = ['clothing', 'clothing', 'shoes', 'electronics', 'jewelry', 'pharmacy', 'fastfood', 'fastfood', 'store', 'clothing'];

/** A mall floor: a wide aisle with shop fronts open onto it on both sides, restrooms and stairs at the end. */
function layoutMall(ctx: Ctx): void {
  const { W, D } = ctx;
  const eu = mallAxis(ctx);
  const c0 = eu - 3, c1 = eu + 3;
  const sr = mallStairs(ctx);
  const hall = ctx.room('concourse', [0, 0, W, MALL_HALL]);
  const aisle = ctx.room('concourse', [c0, MALL_HALL, c1, D - 3.2]);
  ctx.connect(hall, aisle, 'arch', 0.5, 5.6);
  const st = ctx.room('stairs', sr);
  ctx.addStairs(sr, 'stairs', st);
  ctx.connect(aisle, st, 'arch', 0.5, 1.2);
  ctx.connect(aisle, ctx.room('restroom', [c0, D - 3.2, eu - 0.9, D]), 'hinged', 0.5, 0.8);
  ctx.connect(aisle, ctx.room('restroom', [eu + 0.9, D - 3.2, c1, D]), 'hinged', 0.5, 0.8);
  const n = Math.max(1, Math.round((D - MALL_HALL) / 8));
  let k = 0;
  for (const [a, b, left] of [[0, c0, true], [c1, W, false]] as [number, number, boolean][]) {
    const span = b - a;
    if (span < 3) continue;
    const deep = span > 20 ? 14 : span;
    for (let i = 0; i < n; i++) {
      const v0 = Math.round((MALL_HALL + ((D - MALL_HALL) / n) * i) * 10) / 10, v1 = Math.round((MALL_HALL + ((D - MALL_HALL) / n) * (i + 1)) * 10) / 10;
      const ur: R = left ? [b - deep, v0, b, v1] : [a, v0, a + deep, v1];
      const unit = ctx.room('sales', ur);
      ctx.rooms[unit].shop = MALL_SHOPS[(hashStr(`${ctx.b.id}:${ctx.level}:${k++}`) >>> 0) % MALL_SHOPS.length];
      ctx.rooms[unit].floor = ctx.rooms[unit].shop === 'jewelry' ? 'carpet' : ctx.rooms[unit].shop === 'fastfood' ? 'checker' : 'linoleum';
      // shop front: a wide opening onto the aisle (the end units may sit beside the restrooms)
      if (!ctx.connect(aisle, unit, 'arch', 0.5, Math.min(3.2, v1 - v0 - 1))) linkUnitTo(ctx, unit);
      if (deep < span) {
        const back = ctx.room('storage', left ? [a, v0, b - deep, v1] : [a + deep, v0, b, v1]);
        ctx.connect(unit, back, 'hinged', 0.5, 0.9, true);
      }
    }
  }
}

/** A unit beside the restrooms: open onto whichever neighbour it can. */
function linkUnitTo(ctx: Ctx, unit: number): void {
  for (const o of ctx.rooms) if (o.id !== unit && (o.kind === 'concourse' || o.kind === 'sales') && ctx.connect(unit, o.id, 'arch', 0.5, 1.6)) return;
}

function layoutHouse(ctx: Ctx): void {
  const { W, D, level, levels } = ctx;
  const multi = levels > 1;
  const eu = entranceU(ctx);
  if (D < 7.5 || W < 6) {
    // tiny house: living/kitchen up front, bath + bedroom behind
    const split = Math.max(3, D * 0.58);
    const main = ctx.room(level === 0 ? 'living' : 'bedroom', [0, 0, W, split]);
    const bw = Math.min(2.4, W * 0.4);
    const bath = ctx.room('bathroom', [0, split, bw, D]);
    const bed = ctx.room('bedroom', [bw, split, W, D]);
    ctx.connect(main, bath);
    ctx.connect(main, bed);
    return;
  }
  const fD = Math.round(D * 0.52 * 10) / 10;
  const hall: R = [0, fD, W, fD + 1.3];
  const stairsW = multi ? 3.0 : 0;
  const hallId = ctx.room('hall', [0, hall[1], W - stairsW, hall[3]]);
  if (multi) {
    const sr: R = [W - stairsW, hall[1], W, hall[3]];
    const sid = ctx.room('stairs', sr, 'wood');
    ctx.addStairs(sr, 'stairs', sid);
    ctx.connect(hallId, sid, 'arch', 0.5, 1.1);
  }
  const front: number[] = [];
  if (level === 0) {
    const livingLeft = eu < W / 2;
    const lw = Math.round(W * 0.6 * 10) / 10;
    const liv = ctx.room('living', livingLeft ? [0, 0, lw, fD] : [W - lw, 0, W, fD]);
    const kit = ctx.room('kitchen', livingLeft ? [lw, 0, W, fD] : [0, 0, W - lw, fD]);
    front.push(liv, kit);
    ctx.connect(liv, kit, 'arch', 0.6, 1.2);
    ctx.connect(liv, hallId, 'hinged', 0.5);
  } else {
    const n = W >= 9 ? 2 : 1;
    for (let i = 0; i < n; i++) front.push(ctx.room('bedroom', [(W / n) * i, 0, (W / n) * (i + 1), fD]));
    for (const r of front) ctx.connect(r, hallId);
  }
  // back band: bathroom + bedroom(s)
  const bv0 = hall[3];
  const bw = Math.min(2.6, W * 0.3);
  const bath = ctx.room('bathroom', [0, bv0, bw, D]);
  ctx.connect(bath, hallId, 'hinged', 0.5);
  const rest = W - bw;
  const nb = rest >= 8 ? 2 : 1;
  for (let i = 0; i < nb; i++) {
    const r = ctx.room(level === 0 && i === nb - 1 && nb > 1 ? 'office' : 'bedroom', [bw + (rest / nb) * i, bv0, bw + (rest / nb) * (i + 1), D]);
    ctx.connect(r, hallId, 'hinged', 0.5);
  }
}

const UNIT_W: Partial<Record<BuildingType, number>> = { apartment: 6.5, hotel: 4.6, office: 6, clinic: 4, police: 4.5, motel: 4.2 };
const UNIT_KIND: Partial<Record<BuildingType, RoomKind>> = { apartment: 'apt', hotel: 'hotel_room', office: 'open_office', clinic: 'exam', police: 'office', motel: 'motel_room' };

function layoutCorridor(ctx: Ctx): void {
  const { W, D, level, b } = ctx;
  const [c0, c1] = corridorBand(D);
  const core = ctx.levels > 1 ? coreRect(ctx) : null;
  const elev = elevatorRect(ctx);
  const cu0 = elev ? elev[2] : 0;
  const cu1 = core ? core[0] : W;
  const corr = ctx.room('corridor', [cu0, c0, cu1, c1]);
  if (core) {
    const s = ctx.room('stairs', core);
    ctx.addStairs(core, 'stairs', s);
    ctx.connect(corr, s, 'arch', 0.5, 1.4);
  }
  if (elev) {
    const e = ctx.room('elevator', elev);
    ctx.addStairs(elev, 'elevator', e);
    ctx.connect(corr, e, 'arch', 0.5, 1.2);
  }
  const unitW = UNIT_W[b.type] ?? 5;
  const unitKind = UNIT_KIND[b.type] ?? 'office';
  // Ground floor: a lobby between the main entrance and the corridor.
  const bands: [number, number][] = [];
  if (c0 > 2.5) bands.push([0, c0]);
  if (D - c1 > 2.5) bands.push([c1, D]);
  for (const [v0, v1] of bands) {
    const nearFront = v0 === 0;
    let spans: [number, number][] = [[0, W]];
    if (level === 0 && nearFront) {
      const eu = entranceU(ctx);
      const lw = Math.min(W, b.type === 'office' || b.type === 'hotel' ? 6 : 4.5);
      const l0 = Math.max(0, Math.min(W - lw, eu - lw / 2));
      const lobby = ctx.room(b.type === 'clinic' ? 'waiting' : 'lobby', [l0, v0, l0 + lw, v1]);
      ctx.connect(lobby, corr, 'arch', 0.5, 2.2);
      spans = [[0, l0], [l0 + lw, W]];
    }
    for (const [s0, s1] of spans) {
      const len = s1 - s0;
      if (len < 2.4) {
        // sliver next to the lobby: a closet / utility room
        if (len > 1.2) {
          const r = ctx.room('storage', [s0, v0, s1, v1]);
          ctx.connect(r, corr, 'hinged', 0.5, 0.8);
        }
        continue;
      }
      const n = Math.max(1, Math.round(len / unitW));
      for (let i = 0; i < n; i++) {
        const r: R = [s0 + (len / n) * i, v0, s0 + (len / n) * (i + 1), v1];
        unit(ctx, r, unitKind, corr, nearFront ? 'bottom' : 'top');
      }
    }
  }
}

/** One unit (apartment, hotel room, office…) off the corridor. `side` = which edge touches the corridor. */
function unit(ctx: Ctx, r: R, kind: RoomKind, corr: number, side: 'top' | 'bottom'): void {
  const w = r[2] - r[0], d = r[3] - r[1];
  const locked = kind === 'apt' || kind === 'hotel_room' || kind === 'motel_room';
  // Which end of the unit the bathroom goes: the entry side must face the corridor, which stops
  // short of the stair core / elevator.
  const cr = ctx.rooms[corr].r;
  const overlapU = (u0: number, u1: number) => Math.min(u1, cr[2]) - Math.max(u0, cr[0]);
  if (kind === 'apt' && w >= 5 && d >= 5) {
    // kitchen + bath along the corridor, living + bedroom by the windows
    const nd = Math.min(2.6, d * 0.42);
    const nearR: R = side === 'bottom' ? [r[0], r[3] - nd, r[2], r[3]] : [r[0], r[1], r[2], r[1] + nd];
    const farR: R = side === 'bottom' ? [r[0], r[1], r[2], r[3] - nd] : [r[0], r[1] + nd, r[2], r[3]];
    const bw = 2.1;
    const flip = overlapU(nearR[0] + bw, nearR[2]) < 1.2;
    const kit = ctx.room('kitchen', flip ? [nearR[0], nearR[1], nearR[2] - bw, nearR[3]] : [nearR[0] + bw, nearR[1], nearR[2], nearR[3]]);
    const bath = ctx.room('bathroom', flip ? [nearR[2] - bw, nearR[1], nearR[2], nearR[3]] : [nearR[0], nearR[1], nearR[0] + bw, nearR[3]]);
    const lw = w * 0.58;
    const liv = ctx.room('living', [farR[0], farR[1], farR[0] + lw, farR[3]]);
    const bed = ctx.room('bedroom', [farR[0] + lw, farR[1], farR[2], farR[3]]);
    ctx.connect(kit, corr, 'hinged', 0.5, 0.95, true);
    ctx.connect(kit, bath);
    ctx.connect(kit, liv, 'arch', 0.5, 1.3);
    ctx.connect(liv, bed);
    return;
  }
  if ((kind === 'hotel_room' || kind === 'motel_room' || kind === 'apt') && d >= 4.5 && w >= 3) {
    const bd = 2.2;
    const bw = Math.min(2.2, w * 0.5);
    const flip = overlapU(r[0] + bw, r[2]) < 1.2;
    const [b0, b1] = flip ? [r[2] - bw, r[2]] : [r[0], r[0] + bw];
    const [e0, e1] = flip ? [r[0], r[2] - bw] : [r[0] + bw, r[2]];
    const bathR: R = side === 'bottom' ? [b0, r[3] - bd, b1, r[3]] : [b0, r[1], b1, r[1] + bd];
    const mainR: R = side === 'bottom' ? [r[0], r[1], r[2], r[3] - bd] : [r[0], r[1] + bd, r[2], r[3]];
    const entR: R = side === 'bottom' ? [e0, r[3] - bd, e1, r[3]] : [e0, r[1], e1, r[1] + bd];
    const main = ctx.room(kind, mainR);
    const ent = ctx.room(kind, entR);
    const bath = ctx.room('bathroom', bathR);
    ctx.connect(ent, corr, 'hinged', 0.5, 0.95, locked);
    ctx.connect(ent, main, 'arch', 0.5, 1.2);
    ctx.connect(ent, bath, 'hinged', 0.5, 0.8);
    return;
  }
  const id = ctx.room(kind === 'open_office' && w * d < 18 ? 'meeting' : kind, r);
  ctx.connect(id, corr, 'hinged', 0.5, 0.95, locked);
}

function layoutMotel(ctx: Ctx): void {
  if (ctx.level > 0) return layoutCorridor(ctx);
  const { W, D } = ctx;
  const eu = entranceU(ctx);
  const multi = ctx.levels > 1;
  const end = multi ? W - CORE_LEN : W;
  const rw = 4.5;
  const r0 = Math.max(0, Math.min(end - rw, eu - rw / 2));
  ctx.room('lobby', [r0, 0, r0 + rw, D]);
  if (multi) {
    // open-air stair hall at the end of the block with its own door from the street
    const hall = ctx.room('stairs', [end, 0, W, D], 'concrete');
    ctx.addStairs(coreRect(ctx), 'stairs', hall);
    ctx.addDoor([end + 0.6, 0], [W - 0.6, 0], 'hinged', true, [hall, -1], false);
  }
  for (const [s0, s1] of [[0, r0], [r0 + rw, end]] as [number, number][]) {
    const len = s1 - s0;
    if (len < 3) continue;
    const n = Math.max(1, Math.round(len / 4.2));
    for (let i = 0; i < n; i++) {
      const u0 = s0 + (len / n) * i, u1 = s0 + (len / n) * (i + 1);
      const bd = Math.min(2.4, D * 0.35);
      const main = ctx.room('motel_room', [u0, 0, u1, D - bd]);
      const bath = ctx.room('bathroom', [u0, D - bd, u1, D]);
      ctx.connect(main, bath);
      // each room has its own (locked) door to the street
      const c = (u0 + u1) / 2;
      ctx.addDoor([c - 0.48, 0], [c + 0.48, 0], 'hinged', true, [main, -1], true);
    }
  }
}

function layoutHall(ctx: Ctx): void {
  const { W, D, b } = ctx;
  const multi = ctx.levels > 1;
  const hallKind: RoomKind = b.type === 'warehouse' ? 'warehouse' : b.type === 'garage' ? 'garage' : 'workshop';
  const ow = Math.min(4, W * 0.3), od = Math.min(4, D * 0.4);
  const eu = entranceU(ctx);
  // office + restroom in the front corner away from the main door
  const left = eu > W / 2;
  const off: R = left ? [0, 0, ow, od] : [W - ow, 0, W, od];
  const hallU0 = 0, hallU1 = multi ? W - CORE_LEN : W;
  const main = ctx.room(hallKind, [hallU0, 0, hallU1, D]);
  // carve the office out of the hall by shrinking: keep it simple by using rooms that overlap the
  // hall's corner; walls are derived from edges so the office gets its own walls.
  if (W >= 10 && D >= 8 && !(multi && !left)) {
    const o = ctx.room('office', off);
    const rr: R = left ? [0, od, ow * 0.6, od + 2.2] : [W - ow * 0.6, od, W, od + 2.2];
    const wc = ctx.room('restroom', rr);
    // carved rooms share no edge with the hall, so their doors go on their inner side walls
    const ou = left ? ow : W - ow, wu = left ? ow * 0.6 : W - ow * 0.6;
    ctx.addDoor([ou, od / 2 - 0.45], [ou, od / 2 + 0.45], 'hinged', false, [o, main], true);
    ctx.addDoor([wu, od + 1.1 - 0.4], [wu, od + 1.1 + 0.4], 'hinged', false, [wc, main], false);
  }
  if (multi) {
    const core = coreRect(ctx);
    const st = ctx.room('stairs', core);
    ctx.addStairs(core, 'stairs', st);
    ctx.connect(main, st, 'arch', 0.5, 1.2);
    if (core[1] > 2) ctx.room('storage', [core[0], 0, W, core[1]]);
    if (core[3] < D - 2) ctx.room('storage', [core[0], core[3], W, D]);
    for (const r of ctx.rooms) if (r.kind === 'storage' && r.r[0] === core[0]) ctx.connect(main, r.id);
  }
}

/** Upper floors of shops / halls: offices or apartments around a corridor. */
function layoutUpper(ctx: Ctx): void {
  layoutCorridor(ctx);
}

function layoutRoof(ctx: Ctx): void {
  const { W, D } = ctx;
  const roof = ctx.room('roof', [0, 0, W, D]);
  // wing roofs open onto the main roof (or a wing that does)
  const linked = [roof];
  const left = ctx.f.wings.map((w) => ctx.room('roof', w));
  for (let pass = 0; pass < 4 && left.length; pass++)
    for (let i = left.length - 1; i >= 0; i--)
      if (linked.some((o) => ctx.connect(left[i], o, 'arch', 0.5, 1.4))) linked.push(...left.splice(i, 1));
  const fam = FAMILY[ctx.b.type];
  let sr: R;
  if (fam === 'house') sr = [W - 3, Math.round(D * 0.52 * 10) / 10, W, Math.round(D * 0.52 * 10) / 10 + 1.3];
  else if (fam === 'mall') sr = mallStairs(ctx);
  else sr = coreRect(ctx);
  ctx.addStairs(sr, 'stairs', roof);
}

// --- wings of L, T and U shaped buildings ---------------------------------------------------

/** What a wing holds, by building family and floor (its main body is laid out as usual). */
function layoutWings(ctx: Ctx, fam: Family): void {
  const { level } = ctx;
  ctx.f.wings.forEach((w, i) => {
    const ww = w[2] - w[0], wd = w[3] - w[1];
    const long = Math.max(ww, wd), short = Math.min(ww, wd);
    const atFront = w[1] < 0.5;
    let kind: RoomKind;
    switch (fam) {
      case 'house':
        kind = level === 0 ? (atFront && short >= 3 && long >= 5.5 && i === 0 ? 'garage' : (['dining', 'bedroom', 'office', 'living'] as RoomKind[])[i % 4]) : 'bedroom';
        if (short < 2.6) kind = level === 0 ? 'storage' : 'bathroom';
        break;
      case 'retail':
      case 'restaurant':
      case 'bar':
        kind = level > 0 ? 'office' : short >= 5 ? (fam === 'retail' ? 'sales' : 'dining') : 'storage';
        break;
      case 'mall':
        kind = short >= 5 ? 'sales' : 'storage';
        break;
      case 'hall':
        kind = ctx.b.type === 'warehouse' ? 'warehouse' : ctx.b.type === 'garage' ? 'garage' : 'workshop';
        break;
      default: {
        // apartments, hotels, offices, motels: a corridor down the wing with units on both sides
        const unitKind = UNIT_KIND[ctx.b.type] ?? 'office';
        if (short >= 7.5 && long >= 9) {
          const vert = wd >= ww;
          const c0 = (vert ? w[0] + w[2] : w[1] + w[3]) / 2 - CORR / 2;
          const corr = ctx.room('corridor', vert ? [c0, w[1], c0 + CORR, w[3]] : [w[0], c0, w[2], c0 + CORR]);
          const uw = UNIT_W[ctx.b.type] ?? 5;
          const n = Math.max(1, Math.round(long / uw));
          for (const side of [0, 1])
            for (let k = 0; k < n; k++) {
              const a = (vert ? w[1] : w[0]) + (long / n) * k, b = a + long / n;
              const r: R = vert ? (side ? [c0 + CORR, a, w[2], b] : [w[0], a, c0, b]) : side ? [a, c0 + CORR, b, w[3]] : [a, w[1], b, c0];
              ctx.connect(ctx.room(unitKind, r), corr);
            }
          return;
        }
        kind = short >= 4 ? unitKind : 'storage';
      }
    }
    ctx.room(kind, w);
  });
}

// --- post-processing: walls, gaps, windows, furniture, lights ---------------------------------

/** Merged wall centre-lines from room edges (interior) and the footprint (exterior). */
function deriveWalls(ctx: Ctx): Seg[] {
  const { f } = ctx;
  const walls: Seg[] = [];
  const n = f.outline.length;
  for (let i = 0; i < n; i++) walls.push({ a: f.outline[i], b: f.outline[(i + 1) % n], exterior: true });
  // interior: group axis-aligned edges by line, union intervals
  const lines = new Map<string, { axis: 'u' | 'v'; at: number; iv: [number, number][] }>();
  // (an edge that is partly on the footprint keeps only its inner part)
  const inner = (axis: 'u' | 'v', at: number, lo: number, hi: number) => subtract(lo, hi, onOutline(f.outline, axis === 'u' ? 'x' : 'y', at, lo, hi));
  for (const r of ctx.rooms) {
    if (r.kind === 'roof') continue;
    const edges: ['u' | 'v', number, number, number][] = [
      ['v', r.r[1], r.r[0], r.r[2]],
      ['v', r.r[3], r.r[0], r.r[2]],
      ['u', r.r[0], r.r[1], r.r[3]],
      ['u', r.r[2], r.r[1], r.r[3]],
    ];
    for (const [axis, at, lo0, hi0] of edges)
      for (const [lo, hi] of inner(axis, at, lo0, hi0)) {
        if (hi - lo < EPS) continue;
        const k = `${axis}:${at.toFixed(2)}`;
        let l = lines.get(k);
        if (!l) lines.set(k, (l = { axis, at, iv: [] }));
        l.iv.push([lo, hi]);
      }
  }
  for (const l of lines.values()) {
    l.iv.sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const iv of l.iv) {
      const last = merged[merged.length - 1];
      if (last && iv[0] <= last[1] + EPS) last[1] = Math.max(last[1], iv[1]);
      else merged.push([...iv]);
    }
    for (const [lo, hi] of merged)
      walls.push(l.axis === 'u' ? { a: [l.at, lo], b: [l.at, hi], exterior: false } : { a: [lo, l.at], b: [hi, l.at], exterior: false });
  }
  return walls;
}

/** Splits wall segments around door openings that lie on them. */
function cutGaps(walls: Seg[], doors: Door[]): Seg[] {
  let out = walls;
  for (const d of doors) {
    const next: Seg[] = [];
    for (const s of out) {
      const len = dist(s.a, s.b);
      const dir = norm(sub(s.b, s.a));
      const proj = (p: Vec) => dot(sub(p, s.a), dir);
      const off = (p: Vec) => Math.abs(dir[0] * (p[1] - s.a[1]) - dir[1] * (p[0] - s.a[0]));
      if (off(d.a) > 0.05 || off(d.b) > 0.05) {
        next.push(s);
        continue;
      }
      let t0 = proj(d.a), t1 = proj(d.b);
      if (t0 > t1) [t0, t1] = [t1, t0];
      if (t1 <= 0 || t0 >= len) {
        next.push(s);
        continue;
      }
      if (t0 > 0.05) next.push({ a: s.a, b: add(s.a, mul(dir, t0)), exterior: s.exterior });
      if (t1 < len - 0.05) next.push({ a: add(s.a, mul(dir, t1)), b: s.b, exterior: s.exterior });
    }
    out = next;
  }
  return out;
}

const WINDOWED = new Set<RoomKind>(['concourse', 'living', 'bedroom', 'kitchen', 'sales', 'dining', 'bar', 'office', 'apt', 'hotel_room', 'motel_room', 'open_office', 'meeting', 'lobby', 'waiting', 'exam', 'corridor', 'workshop']);

function windows(ctx: Ctx, walls: Seg[]): Seg[] {
  const out: Seg[] = [];
  for (const s of walls) {
    if (!s.exterior) continue;
    const len = dist(s.a, s.b);
    const dir = norm(sub(s.b, s.a));
    const inward = right(dir);
    const spacing = ctx.b.type === 'store' || ctx.b.type === 'minimarket' || ctx.b.type === 'restaurant' ? 2.2 : 3;
    for (let t = 1.0; t + 1.0 < len; t += spacing) {
      const c = add(s.a, mul(dir, t + 0.7));
      const rid = ctx.roomAt(add(c, mul(inward, 0.6)));
      if (rid < 0 || !WINDOWED.has(ctx.rooms[rid].kind)) continue;
      const wl = ctx.rooms[rid].kind === 'sales' || ctx.rooms[rid].kind === 'dining' ? 1.8 : 1.3;
      const a = add(s.a, mul(dir, t + 0.7 - wl / 2)), b = add(s.a, mul(dir, t + 0.7 + wl / 2));
      if (dist(s.a, b) > len - 0.3 || dist(s.a, a) < 0.3) continue;
      out.push({ a, b, exterior: true });
    }
  }
  return out;
}

// furniture placement ---------------------------------------------------------------------------

type Side = 'top' | 'bottom' | 'left' | 'right';
const ROT: Record<Side, number> = { top: 0, bottom: 2, left: 3, right: 1 };

function footprint(t: ItemType, rot: number): [number, number] {
  const s = ITEMS[t];
  return rot % 2 ? [s.d, s.w] : [s.w, s.d];
}

function overlaps(a: R, b: R): boolean {
  return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
}

class Placer {
  placed: R[] = [];
  constructor(private ctx: Ctx) {
    for (const s of ctx.stairs) this.placed.push(s.r);
  }
  inner(room: Room): R {
    const { f } = this.ctx;
    const m = (ext: boolean) => (ext ? WALL_EXT + 0.02 : WALL_INT / 2 + 0.02);
    const r = room.r;
    const on = (axis: 'x' | 'y', at: number, lo: number, hi: number) => onOutline(f.outline, axis, at, lo, hi).length > 0;
    return [r[0] + m(on('x', r[0], r[1], r[3])), r[1] + m(on('y', r[1], r[0], r[2])), r[2] - m(on('x', r[2], r[1], r[3])), r[3] - m(on('y', r[3], r[0], r[2]))];
  }
  free(r: R, room: Room, ignoreClear = false): boolean {
    const ir = this.inner(room);
    if (r[0] < ir[0] - EPS || r[1] < ir[1] - EPS || r[2] > ir[2] + EPS || r[3] > ir[3] + EPS) return false;
    for (const p of this.placed) if (overlaps(p, r)) return false;
    // rooms carved out of a bigger one (office inside a warehouse hall)
    for (const o of this.ctx.rooms) {
      if (o.id === room.id || o.kind === 'roof') continue;
      const inside = o.r[0] >= room.r[0] - EPS && o.r[1] >= room.r[1] - EPS && o.r[2] <= room.r[2] + EPS && o.r[3] <= room.r[3] + EPS;
      if (inside && overlaps(o.r, r)) return false;
    }
    if (!ignoreClear) for (const c of this.ctx.clear) if (overlaps(c, r)) return false;
    return true;
  }
  put(type: ItemType, room: Room, c: Vec, rot: number, floor = false): R {
    const [fw, fd] = footprint(type, rot);
    const r: R = [c[0] - fw / 2, c[1] - fd / 2, c[0] + fw / 2, c[1] + fd / 2];
    this.ctx.items.push({ type, c, rot, room: room.id });
    if (!floor) this.placed.push(r);
    return r;
  }
  /**
   * Against a wall, back to the wall; tries the preferred sides in order, centre-out along each.
   * `gap` leaves that much space behind it (a counter with room for the clerk) and keeps it clear.
   */
  wall(type: ItemType, room: Room, sides: Side[] = ['top', 'right', 'bottom', 'left'], at = 0.5, gap = 0): boolean {
    const ir = this.inner(room);
    for (const side of sides) {
      const rot = ROT[side];
      const [fw, fd] = footprint(type, rot);
      const along = side === 'top' || side === 'bottom';
      const lo = along ? ir[0] + fw / 2 : ir[1] + fd / 2;
      const hi = along ? ir[2] - fw / 2 : ir[3] - fd / 2;
      if (hi < lo) continue;
      const start = lo + (hi - lo) * at;
      const cands: number[] = [start];
      for (let k = 0.3; k < hi - lo + 0.3; k += 0.3) cands.push(start + k, start - k);
      for (const x of cands) {
        if (x < lo - EPS || x > hi + EPS) continue;
        const c: Vec =
          side === 'top' ? [x, ir[1] + fd / 2 + gap] : side === 'bottom' ? [x, ir[3] - fd / 2 - gap] : side === 'left' ? [ir[0] + fw / 2 + gap, x] : [ir[2] - fw / 2 - gap, x];
        const r: R = [c[0] - fw / 2, c[1] - fd / 2, c[0] + fw / 2, c[1] + fd / 2];
        // the item and the space behind it
        const rb: R =
          side === 'top' ? [r[0], r[1] - gap, r[2], r[3]] : side === 'bottom' ? [r[0], r[1], r[2], r[3] + gap] : side === 'left' ? [r[0] - gap, r[1], r[2], r[3]] : [r[0], r[1], r[2] + gap, r[3]];
        if (this.free(rb, room)) {
          this.put(type, room, c, rot);
          if (gap > 0) this.placed.push(rb);
          return true;
        }
      }
    }
    return false;
  }
  center(type: ItemType, room: Room, rot = 0, floor = false, offset: Vec = [0, 0]): boolean {
    const r = room.r;
    const c: Vec = [(r[0] + r[2]) / 2 + offset[0], (r[1] + r[3]) / 2 + offset[1]];
    const [fw, fd] = footprint(type, rot);
    const rr: R = [c[0] - fw / 2, c[1] - fd / 2, c[0] + fw / 2, c[1] + fd / 2];
    if (!floor && !this.free(rr, room)) return false;
    if (floor) {
      const ir = this.inner(room);
      if (rr[0] < ir[0] || rr[2] > ir[2] || rr[1] < ir[1] || rr[3] > ir[3]) return false;
    }
    this.put(type, room, c, rot, floor);
    return true;
  }
  /** Rows of items with aisles. */
  grid(type: ItemType, room: Room, rot: number, gapU: number, gapV: number, margin = 1.0, max = 99): number {
    const ir = this.inner(room);
    const [fw, fd] = footprint(type, rot);
    const nu = Math.floor((ir[2] - ir[0] - 2 * margin + gapU) / (fw + gapU));
    const nv = Math.floor((ir[3] - ir[1] - 2 * margin + gapV) / (fd + gapV));
    if (nu < 1 || nv < 1) return 0;
    const u0 = (ir[0] + ir[2]) / 2 - (nu * fw + (nu - 1) * gapU) / 2 + fw / 2;
    const v0 = (ir[1] + ir[3]) / 2 - (nv * fd + (nv - 1) * gapV) / 2 + fd / 2;
    let n = 0;
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        if (n >= max) return n;
        const c: Vec = [u0 + i * (fw + gapU), v0 + j * (fd + gapV)];
        const r: R = [c[0] - fw / 2, c[1] - fd / 2, c[0] + fw / 2, c[1] + fd / 2];
        if (this.free(r, room)) {
          this.put(type, room, c, rot);
          n++;
        }
      }
    return n;
  }
}

function furnish(ctx: Ctx): void {
  const P = new Placer(ctx);
  const rnd = ctx.rand;
  const area = (r: Room) => (r.r[2] - r.r[0]) * (r.r[3] - r.r[1]);
  const isLong = (r: Room) => r.r[2] - r.r[0] >= r.r[3] - r.r[1];
  for (const room of ctx.rooms) {
    const k = room.kind;
    switch (k) {
      case 'living':
        P.wall('sofa', room, ['bottom', 'top', 'left', 'right']);
        P.center('rug', room, 0, true);
        P.center('coffee_table', room);
        P.wall('tv_stand', room, ['top', 'bottom', 'right', 'left']);
        P.wall('armchair', room, ['left', 'right']);
        P.wall('plant', room, ['left', 'right', 'top'], 0.05);
        if (area(room) > 16) P.wall('bookshelf', room, ['right', 'left']);
        P.wall('floor_lamp', room, ['left', 'right'], 0.08);
        P.wall('side_table', room, ['bottom', 'top', 'left'], 0.08);
        if (area(room) > 14 && rnd() < 0.5) P.center('ottoman', room, 0, false, [1.3, 0]);
        if (area(room) > 22 && rnd() < 0.35) P.wall('piano', room, ['right', 'left', 'top']);
        if (rnd() < 0.2) P.wall('aquarium', room, ['left', 'right', 'top']);
        if (area(room) > 18 && rnd() < 0.3) P.wall('bar_cart', room, ['right', 'left'], 0.9);
        break;
      case 'kitchen':
        P.wall('kitchen_counter', room, ['top', 'bottom', 'left', 'right'], 0.3);
        P.wall('stove', room, ['top', 'bottom', 'left', 'right'], 0.6);
        P.wall('fridge', room, ['right', 'left', 'top', 'bottom'], 0.1);
        P.wall('kitchen_counter', room, ['top', 'bottom', 'left', 'right'], 0.75);
        if (area(room) > 15 && P.center('kitchen_island', room, isLong(room) ? 0 : Math.PI / 2, false, [0, -0.3])) break;
        if (area(room) > 9) P.center('dining_set', room);
        if (rnd() < 0.5) P.wall('plant', room, ['bottom', 'left'], 0.05);
        break;
      case 'bedroom':
        P.wall(area(room) > 9 ? 'bed_double' : 'bed_single', room, ['top', 'bottom', 'left', 'right']);
        P.wall('nightstand', room, ['top', 'bottom'], 0.15);
        P.wall('wardrobe', room, ['right', 'left', 'bottom']);
        if (area(room) > 11) P.wall('dresser', room, ['left', 'right', 'bottom']);
        P.wall('plant', room, ['bottom', 'right'], 0.95);
        if (ctx.b.type === 'house') {
          const kids = area(room) <= 11 && rnd() < 0.55;
          if (kids) {
            P.center('play_mat', room, 0, true, [0, 0.4]);
            P.wall('toy_box', room, ['bottom', 'left', 'right'], 0.3);
            if (rnd() < 0.25) P.wall('crib', room, ['left', 'right'], 0.8);
          } else {
            P.wall('floor_lamp', room, ['left', 'right'], 0.05);
            if (rnd() < 0.4) P.wall('ottoman', room, ['bottom'], 0.5);
          }
          if (rnd() < 0.35) P.wall('laundry_basket', room, ['right', 'left', 'bottom'], 0.92);
        }
        break;
      case 'bathroom':
        P.wall('toilet', room, ['top', 'bottom', 'left', 'right'], 0.15);
        P.wall('bath_sink', room, ['top', 'bottom', 'left', 'right'], 0.5);
        if (!P.wall('bathtub', room, ['bottom', 'top', 'left', 'right'], 0.5)) P.wall('shower', room, ['bottom', 'right', 'left', 'top'], 0.9);
        if (area(room) > 6) P.wall('washer', room, ['right', 'left']);
        break;
      case 'restroom': {
        // a row of toilets on one wall and basins on the other, as many as the room takes (Session 9)
        const n = Math.max(1, Math.min(5, Math.floor(area(room) / 8)));
        for (let i = 0; i < n; i++) P.wall('toilet', room, ['top', 'bottom', 'left', 'right'], n === 1 ? 0.2 : 0.12 + (i / (n - 1)) * 0.76);
        for (let i = 0; i < Math.max(1, Math.ceil(n / 2)); i++) P.wall('bath_sink', room, ['bottom', 'top', 'right', 'left'], n === 1 ? 0.7 : 0.25 + i * 0.25);
        if (area(room) > 16) P.wall('mop_bucket', room, ['left', 'right'], 0.9);
        break;
      }
      case 'office':
        if (isHome(ctx.b)) {
          // the safehouse: the office is where you sleep
          P.wall('bed_double', room, ['top', 'bottom', 'left', 'right'], 0.5);
          P.wall('nightstand', room, ['top', 'bottom', 'left', 'right'], 0.1);
          P.wall('wardrobe', room, ['right', 'left', 'bottom', 'top'], 0.5);
          break;
        }
        if (ctx.b.type === 'house') {
          // a home office, or a home gym
          if (area(room) > 10 && rnd() < 0.35) {
            P.wall('treadmill', room, ['left', 'right', 'top'], 0.2);
            P.center('weight_bench', room);
            P.wall('plant', room, ['bottom', 'right'], 0.9);
          } else {
            P.wall('home_desk', room, ['top', 'bottom', 'left', 'right']);
            P.wall('bookshelf', room, ['right', 'left', 'bottom']);
            P.wall('floor_lamp', room, ['left', 'right'], 0.9);
            P.wall('plant', room, ['bottom', 'left'], 0.9);
            if (rnd() < 0.4) P.wall('ironing_board', room, ['bottom', 'right'], 0.5);
          }
          break;
        }
        P.wall('desk_set', room, ['top', 'bottom', 'left', 'right']);
        P.wall('filing_cabinet', room, ['right', 'left', 'top'], 0.1);
        // stores that can be held up always keep a safe in the back
        if (robbable(ctx.b) ? !ctx.items.some((i) => i.type === 'safe') : rnd() < 0.4) P.wall('safe', room, ['left', 'right', 'bottom'], 0.9);
        P.wall('plant', room, ['left', 'bottom'], 0.9);
        break;
      case 'storage':
        P.wall('wall_shelf', room, ['top', 'bottom', 'left', 'right'], 0.2);
        P.wall('wall_shelf', room, ['bottom', 'top', 'right', 'left'], 0.8);
        if (area(room) > 10) P.center('boxes', room, rnd() < 0.5 ? 0 : 1);
        if (robbable(ctx.b) && !ctx.items.some((i) => i.type === 'safe')) P.wall('safe', room, ['left', 'right', 'bottom', 'top'], 0.9);
        // (Session 9) stock stacked along the free walls, a mop in the corner
        P.wall('stock_boxes', room, ['left', 'right', 'top'], 0.5);
        if (area(room) > 20) P.wall('wall_shelf', room, ['right', 'left'], 0.5);
        if (area(room) > 24) P.wall('stock_boxes', room, ['bottom', 'top'], 0.5);
        P.wall('mop_bucket', room, ['left', 'right', 'bottom'], 0.05);
        break;
      case 'sales': {
        const kind = storeKind(ctx.b);
        const shop = room.shop ?? (kind === 'clothing' || kind === 'pawn' ? kind : ctx.b.type);
        const cAt = room.shop ? 0.8 : entranceU(ctx) > ctx.W / 2 ? 0.85 : 0.15;
        // the counter stands off the wall, so the clerk stands behind it
        const counter = (sides: Side[] = ['top', 'left', 'right'], at = cAt) => P.wall('store_counter', room, sides, at, 0.95);
        if (furnishShop(ctx, P, room, shop, counter)) break;
        counter();
        if (shop === 'pawn') {
          // pawn shop: glass cases of jewellery and watches, shelves of electronics, a gun rack
          P.grid('gun_case', room, 0, 1.6, 1.6, 1.6, 4);
          P.wall('wall_shelf', room, ['left', 'right'], 0.5);
          P.wall('wall_shelf', room, ['right', 'left'], 0.5);
          P.wall('gun_rack', room, ['bottom', 'left', 'right']);
        } else if (shop === 'gunshop') {
          P.grid('gun_case', room, 0, 1.6, 1.6, 1.6, 4);
          P.wall('gun_rack', room, ['bottom', 'left', 'right']);
          P.wall('gun_rack', room, ['left', 'right', 'bottom']);
        } else {
          P.wall('drinks_cooler', room, ['bottom', 'left', 'right'], 0.5);
          P.wall('drinks_cooler', room, ['bottom', 'left', 'right'], 0.5);
          // (Session 9: small shops got no aisles at the wider spacing; try tighter before giving up)
          if (P.grid('shelf_gondola', room, isLong(room) ? 1 : 0, 1.5, 1.5, 1.5) < 2) P.grid('shelf_gondola', room, isLong(room) ? 1 : 0, 1.1, 1.2, 1.0);
          P.wall('wall_shelf', room, ['left', 'right'], 0.6);
          P.wall('wall_shelf', room, ['right', 'left'], 0.6);
          P.wall('drinks_cooler', room, ['left', 'right'], 0.25);
          P.wall('magazine_rack', room, ['bottom', 'left', 'right'], 0.1);
          P.wall('basket_stack', room, ['bottom', 'left'], 0.9);
          if (area(room) > 60) P.wall('vending_machine', room, ['bottom', 'right'], 0.2);
        }
        break;
      }
      case 'dining':
        if (ctx.b.type === 'house') {
          // a dining room: the table, a sideboard, a drinks cart
          P.center('rug', room, 0, true);
          P.center('dining_set', room);
          P.wall('dresser', room, ['top', 'bottom', 'left', 'right'], 0.5);
          P.wall('plant', room, ['left', 'right'], 0.05);
          if (rnd() < 0.4) P.wall('bar_cart', room, ['right', 'left'], 0.9);
          break;
        }
        if (ctx.b.type === 'fastfood') {
          // order counter across the back, booths down the sides, tables in the middle
          P.wall('store_counter', room, ['bottom', 'left', 'right'], 0.5, 0.95);
          P.wall('soda_fountain', room, ['left', 'right'], 0.15);
          for (let i = 0; i < 4; i++) P.wall('ff_booth', room, ['left', 'right'], 0.3 + i * 0.2);
          for (let i = 0; i < 4; i++) P.wall('ff_booth', room, ['right', 'left'], 0.3 + i * 0.2);
          P.grid('table_4', room, 0, 1.4, 1.4, 2.6, 6);
          P.wall('plant', room, ['top'], 0.05);
          break;
        }
        P.wall('reception_desk', room, ['top'], entranceU(ctx) > ctx.W / 2 ? 0.25 : 0.75);
        P.grid('table_4', room, 0, 1.2, 1.2, 1.2);
        P.wall('plant', room, ['left', 'right'], 0.1);
        break;
      case 'bar': {
        // a bar counter with room behind it for the bartender, stools along its front
        const barCounter = (sides: Side[], stools: number) => {
          if (!P.wall('bar_counter', room, sides, 0.5, 1.1)) return;
          const it = ctx.items[ctx.items.length - 1];
          const r = ((it.rot % 4) + 4) % 4;
          const f: Vec = r === 0 ? [0, 1] : r === 1 ? [-1, 0] : r === 2 ? [0, -1] : [1, 0];
          const a: Vec = [Math.abs(f[1]), Math.abs(f[0])];
          for (let k = 0; k < stools; k++) {
            const s = (k - (stools - 1) / 2) * 0.85;
            const c: Vec = [it.c[0] + f[0] * 0.75 + a[0] * s, it.c[1] + f[1] * 0.75 + a[1] * s];
            if (P.free([c[0] - 0.23, c[1] - 0.23, c[0] + 0.23, c[1] + 0.23], room)) P.put('bar_stool', room, c, it.rot);
          }
        };
        if (ctx.b.type === 'nightclub') {
          // a dance floor in the middle, the DJ at one end, the bar at the back, sofas round the walls
          P.center('dance_floor', room, 0, true);
          P.wall('dj_booth', room, ['left', 'right'], 0.5, 1);
          barCounter(['bottom', 'right'], 3);
          barCounter(['bottom', 'right'], 3);
          P.wall('sofa', room, ['right', 'left'], 0.25);
          P.wall('sofa', room, ['right', 'left'], 0.75);
          P.wall('sofa', room, ['top'], 0.3);
          P.wall('coffee_table', room, ['right', 'left'], 0.5);
          break;
        }
        barCounter(['bottom', 'left', 'right'], 3);
        barCounter(['bottom', 'left', 'right'], 3);
        if (area(room) > 50) P.center('pool_table', room, 1);
        P.grid('table_4', room, 0, 1.6, 1.6, 1.4, 4);
        break;
      }
      case 'kitchen_pro':
        if (ctx.b.type === 'fastfood') {
          P.wall('fryer', room, ['bottom', 'top', 'left', 'right'], 0.25);
          P.wall('fryer', room, ['bottom', 'top', 'left', 'right'], 0.55);
        }
        P.wall('pro_stove', room, ['bottom', 'top', 'left', 'right'], 0.4);
        P.wall('prep_table', room, ['top', 'bottom', 'right', 'left'], 0.5);
        P.wall('fridge', room, ['left', 'right', 'bottom'], 0.2);
        P.wall('fridge', room, ['left', 'right', 'bottom'], 0.5);
        P.wall('kitchen_counter', room, ['bottom', 'top', 'right'], 0.8);
        break;
      case 'apt':
      case 'hotel_room':
      case 'motel_room': {
        if (area(room) < 4) break; // entry nook
        P.wall('bed_double', room, ['top', 'bottom', 'left', 'right']);
        P.wall('nightstand', room, ['top', 'bottom'], 0.1);
        P.wall('tv_stand', room, ['bottom', 'top', 'right', 'left']);
        P.wall('armchair', room, ['left', 'right']);
        if (k === 'apt') P.wall('kitchen_counter', room, ['right', 'left']);
        else P.wall('desk_set', room, ['right', 'left']);
        // (bigger units: a second nightstand, a wardrobe, a sitting corner; apartments a stove, fridge and table)
        if (area(room) > 20) {
          P.wall('nightstand', room, ['top', 'bottom'], 0.9);
          P.wall('wardrobe', room, ['right', 'left', 'bottom'], 0.85);
          P.wall('plant', room, ['left', 'right'], 0.95);
          if (k === 'apt') {
            P.wall('stove', room, ['right', 'left'], 0.25);
            P.wall('fridge', room, ['right', 'left'], 0.05);
          }
        }
        if (area(room) > 30) {
          P.center('rug', room, 0, true);
          P.wall('sofa', room, ['bottom', 'left', 'right']);
          P.center('coffee_table', room, 0, false, [0, 0.8]);
          if (k === 'apt') P.wall('table_4', room, ['left', 'right', 'top'], 0.7);
          else P.wall('dresser', room, ['left', 'right', 'bottom'], 0.3);
          P.wall('floor_lamp', room, ['left', 'right'], 0.05);
        }
        if (area(room) > 50) {
          P.wall('bookshelf', room, ['left', 'right', 'top'], 0.5);
          P.wall('armchair', room, ['right', 'left'], 0.3);
          P.wall('side_table', room, ['left', 'right'], 0.75);
        }
        break;
      }
      case 'open_office':
        P.grid('desk_set', room, 0, 0.9, 1.0, 0.9);
        P.wall('water_cooler', room, ['left', 'right'], 0.1);
        P.wall('plant', room, ['right', 'left'], 0.9);
        break;
      case 'meeting':
        P.center('meeting_table', room, isLong(room) ? 0 : 1);
        P.wall('plant', room, ['left', 'right'], 0.1);
        break;
      case 'lobby':
        P.wall('reception_desk', room, ['bottom', 'left', 'right'], 0.5);
        P.wall('sofa', room, ['left', 'right'], 0.3);
        P.wall('plant', room, ['left', 'right', 'top'], 0.05);
        P.wall('plant', room, ['right', 'left', 'top'], 0.05);
        break;
      case 'waiting':
        P.wall('reception_desk', room, ['bottom', 'left', 'right'], 0.5);
        P.wall('waiting_chairs', room, ['left', 'right'], 0.5);
        P.wall('waiting_chairs', room, ['right', 'left'], 0.5);
        P.wall('water_cooler', room, ['top', 'left'], 0.05);
        break;
      case 'exam':
        P.wall('exam_bed', room, ['left', 'right', 'top', 'bottom'], 0.5);
        P.wall('desk_set', room, ['right', 'left', 'bottom', 'top'], 0.5);
        P.wall('filing_cabinet', room, ['top', 'bottom'], 0.9);
        // (bigger rooms: a second bed with a curtain gap, a basin, chairs for whoever came along)
        if (area(room) > 30) P.wall('exam_bed', room, ['left', 'right', 'top', 'bottom'], 0.15);
        if (area(room) > 45) P.wall('exam_bed', room, ['right', 'left', 'bottom', 'top'], 0.85);
        P.wall('bath_sink', room, ['top', 'bottom', 'left'], 0.15);
        if (area(room) > 14) P.wall('waiting_chairs', room, ['bottom', 'top', 'right'], 0.5);
        P.wall('office_bin', room, ['right', 'left'], 0.05);
        if (area(room) > 20) P.wall('plant', room, ['bottom', 'left'], 0.95);
        break;
      case 'warehouse':
        P.grid('pallet_rack', room, isLong(room) ? 0 : 1, 1.0, 3.0, 1.6);
        P.wall('pallets', room, ['left', 'right'], 0.3);
        break;
      case 'workshop':
      case 'garage':
        if (isHome(ctx.b) || ctx.b.type === 'house') {
          // a house's garage or the safehouse: benches on the walls, the floor kept for cars
          P.wall('workbench', room, ['bottom', 'left', 'right'], 0.15);
          P.wall('tool_cabinet', room, ['left', 'right', 'bottom'], 0.15);
          break;
        }
        P.center('car_lift', room, isLong(room) ? 1 : 0, true);
        P.wall('workbench', room, ['bottom', 'left', 'right'], 0.3);
        P.wall('workbench', room, ['bottom', 'left', 'right'], 0.7);
        P.wall('tool_cabinet', room, ['left', 'right', 'bottom'], 0.5);
        P.wall('tool_cabinet', room, ['right', 'left', 'bottom'], 0.5);
        // (Session 9) racks of parts down the back wall, benches round the rest, lifts in the big shops
        for (const at of [0.15, 0.4, 0.65, 0.9]) P.wall('pallet_rack', room, ['top'], at);
        for (const at of [0.2, 0.8]) P.wall('workbench', room, ['left', 'right'], at);
        if (area(room) > 80) P.center('car_lift', room, isLong(room) ? 1 : 0, true, [-(room.r[2] - room.r[0]) * 0.22, 0]);
        if (area(room) > 160) P.center('car_lift', room, isLong(room) ? 1 : 0, true, [(room.r[2] - room.r[0]) * 0.22, 0]);
        if (area(room) > 220) P.grid('car_lift', room, isLong(room) ? 1 : 0, 3, 3, 3, 4);
        for (const at of [0.3, 0.7]) P.wall('tool_cabinet', room, ['bottom'], at);
        if (area(room) > 120) P.grid('pallets', room, 0, 3, 3, 2.5, 3);
        P.wall('stock_boxes', room, ['right', 'left'], 0.5);
        P.wall('mop_bucket', room, ['bottom', 'left'], 0.95);
        break;
      case 'concourse': {
        // kiosks down the middle, benches and planters between the shop fronts; tables by the food stalls
        const len = room.r[3] - room.r[1];
        const cu = (room.r[0] + room.r[2]) / 2;
        if (len < 6) {
          // the entrance hall: planters and benches along the front
          for (let u = room.r[0] + 3; u < room.r[2] - 2; u += 9) P.wall(rnd() < 0.5 ? 'plant' : 'mall_bench', room, ['bottom'], (u - room.r[0]) / (room.r[2] - room.r[0]));
          break;
        }
        for (let v = room.r[1] + 5; v < room.r[3] - 4; v += 9) {
          const c: Vec = [cu, v];
          const [fw, fd] = footprint('kiosk', 1);
          const rr: R = [c[0] - fw / 2, c[1] - fd / 2, c[0] + fw / 2, c[1] + fd / 2];
          if (P.free(rr, room)) P.put(rnd() < 0.6 ? 'kiosk' : 'plant', room, c, 1);
          const b: Vec = [cu, v + 4.5];
          const [bw, bd] = footprint('mall_bench', 1);
          const br: R = [b[0] - bw / 2, b[1] - bd / 2, b[0] + bw / 2, b[1] + bd / 2];
          if (v + 4.5 < room.r[3] - 2 && P.free(br, room)) P.put('mall_bench', room, b, 1);
        }
        const food = ctx.rooms.some((r) => r.shop === 'fastfood');
        if (food && ctx.level === 0 && len > 16) P.grid('table_4', room, 0, 2.2, 3.2, 1.6, 2);
        break;
      }
      case 'vault':
        P.wall('vault_door', room, ['top', 'left', 'right'], 0.5);
        P.wall('safe', room, ['bottom', 'left', 'right'], 0.3);
        P.wall('safe', room, ['bottom', 'left', 'right'], 0.7);
        P.wall('wall_shelf', room, ['left', 'right'], 0.5);
        break;
      case 'corridor':
      case 'hall':
        if (area(room) > 12 && rnd() < 0.6) P.wall('plant', room, ['top', 'bottom'], 0.05);
        if (ctx.b.type === 'house') {
          if (rnd() < 0.6) P.wall('console_table', room, ['top', 'bottom', 'left', 'right'], 0.5);
          if (rnd() < 0.5) P.wall('shoe_rack', room, ['left', 'right', 'top'], 0.1);
        }
        break;
      default:
        break;
    }
  }
  enliven(ctx, P);
}

/**
 * Signs of life on top of the main furniture: pets and their beds, big plants in the corners, rugs,
 * clothes and shoes left out, ceiling fans; stock, mop buckets and baskets in shops; copiers and
 * bins in offices; arcade machines and a jukebox in bars. Everything goes only where there is room.
 */
function enliven(ctx: Ctx, P: Placer): void {
  const rnd = ctx.rand;
  const t = ctx.b.type;
  const home = t === 'house' || t === 'apartment';
  const area = (r: Room) => (r.r[2] - r.r[0]) * (r.r[3] - r.r[1]);
  const long = (r: Room) => r.r[2] - r.r[0] >= r.r[3] - r.r[1];
  const corner = (type: ItemType, room: Room) => P.wall(type, room, ['left', 'right', 'top', 'bottom'], rnd() < 0.5 ? 0.02 : 0.98);
  /** Fans: one per ~22 m², in a grid. */
  const fans = (room: Room) => {
    const w = room.r[2] - room.r[0], h = room.r[3] - room.r[1];
    if (w < 2.6 || h < 2.6) return;
    const nu = Math.max(1, Math.round(w / 5.5)), nv = Math.max(1, Math.round(h / 5.5));
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) ctx.items.push({ type: 'ceiling_fan', c: [room.r[0] + ((i + 0.5) * w) / nu, room.r[1] + ((j + 0.5) * h) / nv], rot: 0, room: room.id });
  };
  /** Up to n of an item anywhere free in the room, with `pad` metres of room to walk round it. */
  const scatter = (type: ItemType, room: Room, n: number, pad: number) => {
    const ir = P.inner(room);
    const [fw, fd] = footprint(type, 0);
    let put = 0;
    for (let k = 0; k < n * 40 && put < n; k++) {
      const c: Vec = [ir[0] + fw / 2 + rnd() * (ir[2] - ir[0] - fw), ir[1] + fd / 2 + rnd() * (ir[3] - ir[1] - fd)];
      // the walkway is kept round other things; against a wall it needs none
      const big: R = [Math.max(ir[0], c[0] - fw / 2 - pad), Math.max(ir[1], c[1] - fd / 2 - pad), Math.min(ir[2], c[0] + fw / 2 + pad), Math.min(ir[3], c[1] + fd / 2 + pad)];
      if (c[0] - fw / 2 < ir[0] - EPS || c[0] + fw / 2 > ir[2] + EPS || c[1] - fd / 2 < ir[1] - EPS || c[1] + fd / 2 > ir[3] + EPS) continue;
      if (!P.free(big, room)) continue;
      P.put(type, room, c, 0);
      put++;
    }
  };
  const pet = home && rnd() < 0.45 ? (rnd() < 0.55 ? 'dog' : 'cat') : null;
  let petDone = false;
  for (const room of ctx.rooms) {
    const A = area(room);
    switch (room.kind) {
      case 'living':
        if (A > 12) corner(rnd() < 0.5 ? 'plant_palm' : 'plant_monstera', room);
        if (pet && !petDone) petDone = pet === 'dog' ? P.wall('dog_bed', room, ['left', 'right', 'bottom', 'top'], rnd()) : P.wall('cat_bed', room, ['left', 'right', 'bottom'], rnd());
        if (rnd() < 0.6) fans(room);
        break;
      case 'bedroom':
        if (rnd() < 0.45) P.wall('clothes_pile', room, ['bottom', 'left', 'right'], rnd());
        if (rnd() < 0.5) P.wall('shoes', room, ['bottom', 'left', 'right'], rnd());
        if (rnd() < 0.35) P.wall('laundry_basket', room, ['left', 'right', 'bottom'], 0.05);
        if (A > 10 && rnd() < 0.35) corner('plant_monstera', room);
        if (pet === 'cat' && !petDone && rnd() < 0.5) petDone = P.wall('cat_bed', room, ['bottom', 'left', 'right'], rnd());
        if (rnd() < 0.7) fans(room);
        break;
      case 'kitchen':
        if (pet && !petDone && rnd() < 0.4) petDone = P.wall(pet === 'dog' ? 'dog_bed' : 'cat_bed', room, ['bottom', 'left', 'right'], rnd());
        break;
      case 'dining':
        if (A > 10) corner('plant_palm', room);
        if (!home && A > 20) {
          scatter('table_4', room, Math.floor(A / 11), 0.6);
          if (rnd() < 0.5) P.wall('bar_cart', room, ['left', 'right', 'top'], rnd());
          if (A > 35) corner('plant_monstera', room);
        }
        fans(room);
        break;
      case 'hall':
      case 'corridor':
        if (home && A > 4 && rnd() < 0.55) P.center('rug_runner', room, long(room) ? 0 : 1, true);
        if (home && rnd() < 0.4) P.wall('shoes', room, ['left', 'right', 'top', 'bottom'], 0.1);
        break;
      case 'apt':
      case 'hotel_room':
      case 'motel_room':
        if (rnd() < 0.4) P.wall('clothes_pile', room, ['bottom', 'left', 'right'], rnd());
        if (rnd() < 0.4) P.wall('shoes', room, ['bottom', 'left', 'right'], 0.15);
        if (A > 14 && rnd() < 0.5) corner('plant_monstera', room);
        if (room.kind !== 'hotel_room' || rnd() < 0.5) fans(room);
        break;
      case 'sales': {
        const shop = room.shop ?? t;
        if (rnd() < 0.7) P.wall('stock_boxes', room, ['top', 'left', 'right'], rnd());
        if (rnd() < 0.3) P.wall('stock_boxes', room, ['top', 'left', 'right'], rnd());
        if (rnd() < 0.25) P.wall('mop_bucket', room, ['left', 'right', 'top'], rnd());
        if (shop === 'store' || shop === 'minimarket' || shop === 'gas_store' || shop === 'pharmacy') {
          // walls lined with shelving and a run of coolers, leaving the doors clear
          const cool: Side = rnd() < 0.5 ? 'left' : 'right';
          for (let a = 0.12; a < 0.95; a += 0.2) P.wall('drinks_cooler', room, [cool], a);
          for (const side of ['top', cool === 'left' ? 'right' : 'left'] as Side[]) for (let a = 0.08; a < 0.95; a += 0.14) P.wall('wall_shelf', room, [side], a);
          P.wall('basket_stack', room, ['bottom', 'left', 'right'], 0.08);
          if (rnd() < 0.5) P.wall('magazine_rack', room, ['bottom', 'left', 'right'], 0.25);
        }
        if (A > 30 && rnd() < 0.3) P.wall('vending_machine', room, ['bottom', 'left', 'right'], 0.9);
        if (A > 20) corner('plant_palm', room);
        break;
      }
      case 'storage':
        for (let k = 0; k < 3; k++) if (rnd() < 0.7) P.wall('stock_boxes', room, ['top', 'left', 'right', 'bottom'], rnd());
        if (rnd() < 0.5) P.wall('mop_bucket', room, ['left', 'right', 'bottom'], rnd());
        break;
      case 'office':
      case 'open_office':
        if (A > 10) corner('plant_palm', room);
        if (A > 25) corner('plant_monstera', room);
        if (A > 14 && rnd() < 0.6) P.wall('copier', room, ['left', 'right', 'top', 'bottom'], rnd());
        for (let k = 0; k < (A > 30 ? 3 : 1); k++) if (rnd() < 0.7) P.wall('office_bin', room, ['left', 'right', 'top', 'bottom'], rnd());
        if (room.kind === 'office' && t === 'office' && rnd() < 0.15) P.wall('server_rack', room, ['top', 'left', 'right'], 0.9);
        if (room.kind === 'open_office') {
          scatter('plant', room, Math.floor(A / 45), 0.35);
          if (rnd() < 0.7) P.wall('water_cooler', room, ['left', 'right', 'top', 'bottom'], rnd());
          for (let k = 0; k < 3; k++) if (rnd() < 0.5) P.wall('filing_cabinet', room, ['left', 'right', 'top', 'bottom'], rnd());
        }
        break;
      case 'waiting':
      case 'lobby':
        if (A > 25) {
          // a seating island in the middle of a big lobby
          const rug = rnd() < 0.5 ? 'rug_round' : 'rug';
          if (P.center(rug, room, 0, true)) {
            P.center('coffee_table', room);
            P.center('armchair', room, 0, false, [0, -1.15]);
            P.center('armchair', room, 2, false, [0, 1.15]);
          }
          P.wall('waiting_chairs', room, ['top', 'left', 'right'], 0.5);
        }
        if (A > 10) corner('plant_palm', room);
        if (A > 18) corner('plant_monstera', room);
        if (rnd() < 0.3) P.wall('vending_machine', room, ['left', 'right', 'top'], rnd());
        if (room.kind === 'waiting' && rnd() < 0.5) P.wall('magazine_rack', room, ['left', 'right', 'top'], 0.5);
        break;
      case 'bar':
        if (rnd() < 0.55) P.wall('jukebox', room, ['left', 'right', 'top', 'bottom'], rnd());
        for (let k = 0; k < (A > 40 ? 2 : 1); k++) if (rnd() < 0.5) P.wall('arcade_machine', room, ['left', 'right', 'top', 'bottom'], rnd());
        if (A > 16) corner('plant_palm', room);
        // fill the open floor with more tables, a walkway round each
        if (A > 30) scatter('table_4', room, Math.floor(A / 16), 0.6);
        fans(room);
        break;
      case 'warehouse':
      case 'workshop':
      case 'garage':
        for (let k = 0; k < 2; k++) if (rnd() < 0.5) P.wall('stock_boxes', room, ['left', 'right', 'top', 'bottom'], rnd());
        if (rnd() < 0.4) P.wall('office_bin', room, ['left', 'right', 'top'], rnd());
        break;
      default:
        break;
    }
  }
}

/** Shop floors of the newer kinds of business. Returns false for the classic store layouts. */
function furnishShop(ctx: Ctx, P: Placer, room: Room, shop: string, counter: (sides?: Side[], at?: number) => boolean): boolean {
  const rnd = ctx.rand;
  const area = (room.r[2] - room.r[0]) * (room.r[3] - room.r[1]);
  const isLong = room.r[2] - room.r[0] >= room.r[3] - room.r[1];
  /** A second item right in front of one just placed (a chair before a mirror). */
  const before = (type: ItemType, d: number) => {
    const it = ctx.items[ctx.items.length - 1];
    if (!it || !P) return;
    const r = ((it.rot % 4) + 4) % 4;
    const off: Vec = r === 0 ? [0, d] : r === 1 ? [-d, 0] : r === 2 ? [0, -d] : [d, 0];
    const c: Vec = [it.c[0] + off[0], it.c[1] + off[1]];
    const [fw, fd] = footprint(type, it.rot);
    const rr: R = [c[0] - fw / 2, c[1] - fd / 2, c[0] + fw / 2, c[1] + fd / 2];
    if (P.free(rr, room)) P.put(type, room, c, it.rot);
  };
  switch (shop) {
    case 'jewelry':
      counter();
      // (the grids scale with the floor, so a big shop isn't six cases in a hall)
      P.grid('jewel_case', room, isLong ? 0 : 1, 1.5, 1.5, 1.5, Math.max(6, Math.floor(area / 16)));
      for (const at of [0.25, 0.5, 0.75]) P.wall('jewel_case', room, ['left', 'right'], at);
      for (const at of [0.25, 0.5, 0.75]) P.wall('jewel_case', room, ['right', 'left'], at);
      P.wall('jewel_case', room, ['bottom'], 0.5);
      P.wall('waiting_chairs', room, ['top', 'left'], 0.3);
      P.wall('plant', room, ['top', 'left'], 0.05);
      P.wall('plant_palm', room, ['top', 'right'], 0.95);
      return true;
    case 'electronics':
      counter();
      P.wall('tv_wall', room, ['left', 'right'], 0.5);
      P.wall('tv_wall', room, ['right', 'left'], 0.5);
      P.wall('tv_wall', room, ['bottom'], 0.5);
      P.wall('tv_wall', room, ['bottom'], 0.15);
      P.grid('display_table', room, isLong ? 0 : 1, 1.5, 1.5, 1.6, Math.max(6, Math.floor(area / 16)));
      P.wall('tv_wall', room, ['left', 'right'], 0.2);
      P.wall('tv_wall', room, ['right', 'left'], 0.8);
      P.wall('tv_wall', room, ['bottom'], 0.85);
      P.wall('wall_shelf', room, ['left', 'right'], 0.85);
      P.wall('wall_shelf', room, ['right', 'left'], 0.15);
      P.wall('arcade_machine', room, ['top', 'right'], 0.9);
      return true;
    case 'clothing':
    case 'shoes':
      counter();
      P.grid(shop === 'shoes' ? 'display_table' : 'clothes_rack', room, isLong ? 0 : 1, 1.4, 1.5, 1.6, 8);
      P.wall(shop === 'shoes' ? 'wall_shelf' : 'clothes_rack', room, ['left', 'right'], 0.5);
      P.wall(shop === 'shoes' ? 'wall_shelf' : 'clothes_rack', room, ['right', 'left'], 0.5);
      P.wall('wardrobe', room, ['bottom'], 0.9);
      P.wall('plant', room, ['top'], 0.05);
      return true;
    case 'pharmacy':
      counter(['bottom', 'left', 'right'], 0.5);
      P.grid('shelf_gondola', room, isLong ? 1 : 0, 1.5, 1.5, 1.6, 6);
      P.wall('wall_shelf', room, ['left', 'right'], 0.5);
      P.wall('wall_shelf', room, ['right', 'left'], 0.5);
      P.wall('drinks_cooler', room, ['left', 'right', 'top'], 0.9);
      P.wall('waiting_chairs', room, ['top', 'left'], 0.5);
      return true;
    case 'fastfood':
      // a food-court counter: the crew behind it, fryers and drinks on the back wall
      P.wall('fryer', room, ['bottom', 'right', 'left'], 0.35);
      P.wall('soda_fountain', room, ['bottom', 'right', 'left'], 0.7);
      counter(['bottom', 'right', 'left'], 0.5);
      P.wall('ff_booth', room, ['left', 'right'], 0.5);
      // (and seats in front of it: booths down the sides, tables in the middle)
      P.wall('ff_booth', room, ['right', 'left'], 0.5);
      P.wall('ff_booth', room, ['left', 'right'], 0.2);
      P.wall('ff_booth', room, ['right', 'left'], 0.2);
      P.grid('table_4', room, 0, 1.4, 1.4, 2.2, Math.floor(area / 25));
      P.wall('office_bin', room, ['top', 'left'], 0.95);
      return true;
    case 'bank':
      // tellers behind a long counter at the back, the vault behind them
      P.wall('teller_counter', room, ['bottom', 'right', 'left'], 0.5, 1.1);
      counter(['left', 'right'], 0.8);
      P.wall('waiting_chairs', room, ['left', 'right'], 0.25);
      P.wall('desk_set', room, ['right', 'left'], 0.3);
      P.wall('atm', room, ['top'], 0.1);
      P.wall('atm', room, ['top'], 0.9);
      P.wall('plant', room, ['left', 'right'], 0.05);
      P.wall('plant', room, ['right', 'left'], 0.95);
      // (a bank hall is more than one counter: advisers' desks, more seats, a brochure rack, water)
      P.wall('desk_set', room, ['right', 'left'], 0.6);
      P.wall('desk_set', room, ['left', 'right'], 0.6);
      if (area > 150) P.wall('desk_set', room, ['right', 'left'], 0.85);
      P.wall('waiting_chairs', room, ['right', 'left'], 0.1);
      P.wall('waiting_chairs', room, ['top'], 0.35);
      P.wall('magazine_rack', room, ['top'], 0.65);
      P.wall('water_cooler', room, ['left', 'right'], 0.95);
      P.center('rug_runner', room, isLong ? 1 : 0, true);
      return true;
    case 'gym':
      P.wall('reception_desk', room, ['top', 'left'], cAtOf(ctx), 0.9);
      for (let i = 0; i < 5; i++) P.wall('treadmill', room, ['bottom'], 0.1 + i * 0.12);
      P.wall('dumbbell_rack', room, ['left', 'right'], 0.4);
      P.wall('dumbbell_rack', room, ['right', 'left'], 0.6);
      P.grid('weight_bench', room, 0, 1.4, 1.4, 1.8, 6);
      P.wall('water_cooler', room, ['top', 'right'], 0.95);
      return true;
    case 'laundromat':
      for (let i = 0; i < 8; i++) P.wall('washer', room, ['left'], 0.08 + i * 0.12);
      for (let i = 0; i < 8; i++) P.wall('dryer', room, ['right'], 0.08 + i * 0.12);
      P.center('display_table', room, isLong ? 0 : 1);
      P.wall('mall_bench', room, ['top', 'bottom'], 0.3);
      P.wall('mall_bench', room, ['bottom', 'top'], 0.7);
      P.wall('drinks_cooler', room, ['bottom'], 0.9);
      return true;
    case 'barber':
      counter(['top', 'right'], cAtOf(ctx));
      for (let i = 0; i < 4; i++) if (P.wall('barber_station', room, ['left'], 0.2 + i * 0.22)) before('barber_chair', 0.75);
      P.wall('waiting_chairs', room, ['right', 'bottom'], 0.5);
      P.wall('plant', room, ['bottom', 'right'], 0.95);
      if (rnd() < 0.6) P.wall('tv_stand', room, ['bottom'], 0.5);
      return true;
  }
  void area;
  return false;
}

function cAtOf(ctx: Ctx): number {
  return entranceU(ctx) > ctx.W / 2 ? 0.85 : 0.15;
}

function lights(ctx: Ctx): Vec[] {
  const out: Vec[] = [];
  for (const r of ctx.rooms) {
    if (r.kind === 'roof') continue;
    const w = r.r[2] - r.r[0], d = r.r[3] - r.r[1];
    const nu = Math.max(1, Math.round(w / 5)), nv = Math.max(1, Math.round(d / 5));
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) out.push([r.r[0] + (w / nu) * (i + 0.5), r.r[1] + (d / nv) * (j + 0.5)]);
  }
  return out;
}

// --- entry point -----------------------------------------------------------------------------

/** Floor plan of a building at a level (0 = ground, `levels` = roof). */
export function planInterior(b: Building, level: number): FloorPlan {
  const f = frameOf(b);
  const levels = levelsOf(b);
  const ctx = new Ctx(b, f, level, levels);
  const fam = FAMILY[b.type] ?? 'retail';
  const handmade = level < levels ? handmadePlan(ctx) : null;
  if (level >= levels) layoutRoof(ctx);
  else if (!handmade) {
    if (fam === 'mall') layoutMall(ctx);
    else if (level > 0 && fam !== 'house' && fam !== 'corridor') layoutUpper(ctx);
    else if (fam === 'retail' || fam === 'restaurant' || fam === 'bar') layoutRetail(ctx, fam);
    else if (fam === 'house') layoutHouse(ctx);
    else if (fam === 'corridor') layoutCorridor(ctx);
    else if (fam === 'motel') layoutMotel(ctx);
    else layoutHall(ctx);
  }
  if (level < levels && !handmade) layoutWings(ctx, fam);
  if (level === 0) exteriorDoors(ctx, fam);
  if (level < levels) linkUnreachable(ctx);
  let walls = level >= levels ? parapet(ctx) : deriveWalls(ctx);
  walls = cutGaps(walls, ctx.doors);
  // furnished last, so door swings (including the street doors) are kept clear
  if (handmade) handmade();
  else if (level < levels) furnish(ctx);
  else roofEquipment(ctx);
  return {
    building: b.id,
    level,
    levels,
    frame: f,
    rooms: ctx.rooms,
    walls,
    doors: ctx.doors,
    windows: level < levels ? windows(ctx, walls) : [],
    items: ctx.items,
    stairs: ctx.stairs,
    lights: level < levels ? lights(ctx) : [],
  };
}

/**
 * Air-conditioning units on flat roofs: one tidy row along a long edge of the roof (a second row on
 * the far edge if the first is full), evenly spaced, clear of the roof hatch, walkable around.
 */
function roofEquipment(ctx: Ctx): void {
  const b = ctx.b;
  if ((b.roof ?? defaultRoof(b.type)) === 'terracotta') return;
  const roof = ctx.rooms.find((r) => r.kind === 'roof');
  if (!roof) return;
  const rnd = rng(hashStr(`${b.id}:roof`));
  const P = new Placer(ctx);
  const ir = P.inner(roof);
  const want = Math.min(6, Math.max(1, Math.floor((ctx.W * ctx.D) / 120)));
  const GAP = 0.7; // room to walk between units
  const STEP = 2.4; // unit spacing along the row
  const [fw, fd] = footprint('ac_unit', 0);
  const alongU = ir[2] - ir[0] >= ir[3] - ir[1];
  const lo = alongU ? ir[0] : ir[1], hi = alongU ? ir[2] : ir[3];
  const across = alongU ? [ir[1], ir[3]] : [ir[0], ir[2]];
  const len = hi - lo - fw - 2 * GAP;
  if (len < 0) return;
  // the cluster's middle, and which edge first
  const mid = lo + fw / 2 + GAP + len * (0.3 + rnd() * 0.4);
  const edges = [across[0] + fd / 2 + GAP + 0.5, across[1] - fd / 2 - GAP - 0.5];
  if (rnd() < 0.5) edges.reverse();
  let n = 0;
  for (const e of edges) {
    const slots: number[] = [];
    for (let t = lo + fw / 2 + GAP; t <= hi - fw / 2 - GAP + 1e-6; t += STEP) slots.push(t);
    slots.sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid));
    for (const t of slots) {
      if (n >= want) return;
      const u = alongU ? t : e, v = alongU ? e : t;
      const grown: R = [u - fw / 2 - GAP, v - fd / 2 - GAP, u + fw / 2 + GAP, v + fd / 2 + GAP];
      if (!P.free(grown, roof)) continue;
      const inside = [[grown[0], grown[1]], [grown[2], grown[1]], [grown[2], grown[3]], [grown[0], grown[3]]].every((q) => pointInPoly(q as Vec, ctx.f.outline));
      if (!inside) continue;
      P.put('ac_unit', roof, [u, v], 0);
      n++;
    }
  }
}

export function roofUnits(b: Building): { p: Vec; angle: number }[] {
  const plan = planInterior(b, levelsOf(b));
  const f = plan.frame;
  return plan.items.filter((i) => i.type === 'ac_unit').map((i) => ({ p: toWorld(f, i.c), angle: f.angle + (i.rot * Math.PI) / 2 }));
}

const HUB: RoomKind[] = ['concourse', 'corridor', 'hall', 'lobby', 'waiting', 'stairs', 'elevator', 'living', 'sales', 'dining', 'bar', 'kitchen', 'apt', 'hotel_room', 'motel_room'];

/**
 * Safety net: any room the layout left without a way in gets a door to a reachable neighbour
 * (preferring corridors and halls). Starts from the street doors on the ground floor, the stairs above.
 */
function linkUnreachable(ctx: Ctx): void {
  const seen = new Set<number>();
  const start = ctx.level === 0 ? ctx.doors.filter((d) => d.exterior).map((d) => d.rooms[0]) : ctx.stairs.map((s) => s.room);
  const grow = () => {
    const q = start.filter((r) => r >= 0 && !seen.has(r));
    for (const r of q) seen.add(r);
    while (q.length) {
      const r = q.pop()!;
      for (const d of ctx.doors) {
        const o = d.rooms[0] === r ? d.rooms[1] : d.rooms[1] === r ? d.rooms[0] : -1;
        if (o >= 0 && !seen.has(o)) seen.add(o), q.push(o);
      }
    }
  };
  const rank = (k: RoomKind) => {
    const i = HUB.indexOf(k);
    return i < 0 ? HUB.length + (k === 'bathroom' || k === 'restroom' ? 5 : 0) : i;
  };
  for (;;) {
    grow();
    const lost = ctx.rooms.filter((r) => !seen.has(r.id));
    if (!lost.length) return;
    // not through a stairwell if there is any other way (it is entered at its foot, the far end is
    // the landing); only a room with no other way in gets a door off the stairwell
    const all = [...seen].map((id) => ctx.rooms[id]).sort((a, b) => rank(a.kind) - rank(b.kind));
    const cands = all.filter((r) => r.kind !== 'stairs');
    const fixed =
      lost.find((r) => cands.some((c) => ctx.connect(r.id, c.id, 'hinged', 0.5, 0.9))) ??
      lost.find((r) => all.some((c) => c.kind === 'stairs' && ctx.connect(r.id, c.id, 'hinged', 0.5, 0.9))) ??
      (ctx.level === 0 ? [...lost].sort((a, b) => rank(a.kind) - rank(b.kind)).find((r) => streetDoor(ctx, r.id)) : undefined);
    if (!fixed) return;
    start.push(fixed.id);
  }
}

/** A plain street door straight into a room that touches the outside wall (a wing cut off inside). */
function streetDoor(ctx: Ctx, room: number): boolean {
  const o = ctx.f.outline;
  for (let i = 0; i < o.length; i++) {
    const pa = o[i], pb = o[(i + 1) % o.length];
    const len = dist(pa, pb);
    if (len < 1.8) continue;
    const dir = norm(sub(pb, pa));
    const inward = right(dir);
    // the longest run along this wall that opens into the room
    let run0 = -1, best: [number, number] | null = null;
    for (let s = 0.3; s <= len - 0.3 + 1e-6; s += 0.25) {
      const inside = ctx.roomAt(add(add(pa, mul(dir, s)), mul(inward, 0.5))) === room;
      if (inside && run0 < 0) run0 = s;
      if ((!inside || s + 0.25 > len - 0.3) && run0 >= 0) {
        const end = inside ? s : s - 0.25;
        if (!best || end - run0 > best[1] - best[0]) best = [run0, end];
        run0 = -1;
      }
    }
    if (!best || best[1] - best[0] < 1.3) continue;
    const c = (best[0] + best[1]) / 2;
    ctx.addDoor(add(pa, mul(dir, c - 0.475)), add(pa, mul(dir, c + 0.475)), 'hinged', true, [room, -1], false);
    return true;
  }
  return false;
}

function parapet(ctx: Ctx): Seg[] {
  const o = ctx.f.outline;
  return o.map((a, i) => ({ a, b: o[(i + 1) % o.length], exterior: true }));
}

export { FAMILY, Placer };
