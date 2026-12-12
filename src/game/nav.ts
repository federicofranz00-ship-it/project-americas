import type { Body, Fixture } from 'planck';
import type { Game } from './Game';
import type { Entity } from '../engine/ecs';
import type { Vec } from '../map/types';
import { CAT } from '../engine/physics';

/**
 * Walking paths for people (fleeing bystanders, cops on foot, occupants going back to their seat):
 * a fine grid is rasterised from the physics world around the start and the goal (walls,
 * furniture, buildings, props, cars; open door leaves and people don't count), A* finds a route
 * through it (so through doorways), and the corners are pulled tight. `Walker` caches a path per
 * person and replans when the goal moves or they stop making progress.
 */

const CELL = 0.2;
/** Clearance kept from obstacles (a bit under the body radius: bodies slide along walls). */
const CLEAR = 0.26;
const MAX_SPAN = 72;
const MAX_EXPAND = 90_000;

/** Plans allowed per frame (each is a few milliseconds at most). */
let frameStamp = -1;
let plansThisFrame = 0;
const PLANS_PER_FRAME = 3;

function budget(game: Game): boolean {
  const stamp = game.frame;
  if (stamp !== frameStamp) (frameStamp = stamp), (plansThisFrame = 0);
  if (plansThisFrame >= PLANS_PER_FRAME) return false;
  plansThisFrame++;
  return true;
}

/** Planning for someone who breaks locked doors down (police): locked leaves don't block. */
let breaker = false;

/** Door leaves that are locked (they block like walls). */
function lockedLeaves(game: Game): Set<Body> {
  const out = new Set<Body>();
  if (breaker) return out;
  for (const inst of game.interiors?.instances() ?? []) for (const l of inst.leaves) if (l.locked) out.add(l.body);
  return out;
}

/** Does this fixture stop a walker on the ground (category/mask like a person's)? */
function blocks(f: Fixture, locked: Set<Body>): boolean {
  if (f.isSensor()) return false;
  const b = f.getBody();
  const ud = b.getUserData() as { kind?: string } | undefined;
  const kind = ud?.kind;
  if (kind === 'npc' || kind === 'player') return false;
  if (kind === 'door') return locked.has(b);
  const cat = f.getFilterCategoryBits();
  if (cat & (CAT.RAIL | CAT.UP | CAT.SENSOR | CAT.CHARACTER)) return false;
  if (!(f.getFilterMaskBits() & CAT.CHARACTER)) return false;
  return true;
}

interface Grid {
  x0: number;
  y0: number;
  w: number;
  h: number;
  solid: Uint8Array;
}

function rasterise(game: Game, x0: number, y0: number, x1: number, y1: number): Grid {
  const w = Math.max(2, Math.ceil((x1 - x0) / CELL)), h = Math.max(2, Math.ceil((y1 - y0) / CELL));
  const solid = new Uint8Array(w * h);
  const locked = lockedLeaves(game);
  const r = CLEAR;
  const mark = (bx0: number, by0: number, bx1: number, by1: number, inside: (x: number, y: number) => boolean) => {
    const i0 = Math.max(0, Math.floor((bx0 - r - x0) / CELL)), i1 = Math.min(w - 1, Math.floor((bx1 + r - x0) / CELL));
    const j0 = Math.max(0, Math.floor((by0 - r - y0) / CELL)), j1 = Math.min(h - 1, Math.floor((by1 + r - y0) / CELL));
    for (let j = j0; j <= j1; j++) {
      const y = y0 + (j + 0.5) * CELL;
      for (let i = i0; i <= i1; i++) {
        const k = j * w + i;
        if (solid[k]) continue;
        if (inside(x0 + (i + 0.5) * CELL, y)) solid[k] = 1;
      }
    }
  };
  game.physics.world.queryAABB({ lowerBound: { x: x0 - 1, y: y0 - 1 }, upperBound: { x: x1 + 1, y: y1 + 1 } } as never, (f: Fixture) => {
    if (!blocks(f, locked)) return true;
    const b = f.getBody();
    const s = f.getShape() as unknown as {
      getType(): string;
      m_vertices?: { x: number; y: number }[];
      m_count?: number;
      m_p?: { x: number; y: number };
      m_radius: number;
      m_vertex1?: { x: number; y: number };
      m_vertex2?: { x: number; y: number };
    };
    const type = s.getType();
    if (type === 'polygon' && s.m_vertices) {
      const n = s.m_count ?? s.m_vertices.length;
      const vs: Vec[] = [];
      for (let i = 0; i < n; i++) {
        const p = b.getWorldPoint(s.m_vertices[i] as never);
        vs.push([p.x, p.y]);
      }
      // outward edge normals (planck keeps polygons counter-clockwise)
      const ns: Vec[] = [];
      for (let i = 0; i < n; i++) {
        const a = vs[i], c = vs[(i + 1) % n];
        const ex = c[0] - a[0], ey = c[1] - a[1];
        const L = Math.hypot(ex, ey) || 1;
        ns.push([ey / L, -ex / L]);
      }
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (const v of vs) (bx0 = Math.min(bx0, v[0])), (by0 = Math.min(by0, v[1])), (bx1 = Math.max(bx1, v[0])), (by1 = Math.max(by1, v[1]));
      mark(bx0, by0, bx1, by1, (x, y) => {
        for (let i = 0; i < n; i++) if ((x - vs[i][0]) * ns[i][0] + (y - vs[i][1]) * ns[i][1] > r) return false;
        return true;
      });
    } else if (type === 'circle' && s.m_p) {
      const c = b.getWorldPoint(s.m_p as never);
      const R = s.m_radius + r;
      mark(c.x - s.m_radius, c.y - s.m_radius, c.x + s.m_radius, c.y + s.m_radius, (x, y) => (x - c.x) ** 2 + (y - c.y) ** 2 <= R * R);
    } else if ((type === 'edge' && s.m_vertex1 && s.m_vertex2) || (type === 'chain' && s.m_vertices)) {
      const pts: Vec[] =
        type === 'edge'
          ? [s.m_vertex1!, s.m_vertex2!].map((v) => b.getWorldPoint(v as never)).map((p) => [p.x, p.y] as Vec)
          : s.m_vertices!.map((v) => b.getWorldPoint(v as never)).map((p) => [p.x, p.y] as Vec);
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], c = pts[i];
        mark(Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[0], c[0]), Math.max(a[1], c[1]), (x, y) => segDist(x, y, a, c) <= r);
      }
    }
    return true;
  });
  return { x0, y0, w, h, solid };
}

function segDist(x: number, y: number, a: Vec, b: Vec): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy || 1e-9;
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L2));
  return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
}

/** Nearest free cell to (i, j) within `max` cells, or -1. */
function freeNear(g: Grid, i: number, j: number, max: number): number {
  for (let rr = 0; rr <= max; rr++)
    for (let dj = -rr; dj <= rr; dj++)
      for (let di = -rr; di <= rr; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== rr) continue;
        const x = i + di, y = j + dj;
        if (x < 0 || y < 0 || x >= g.w || y >= g.h) continue;
        if (!g.solid[y * g.w + x]) return y * g.w + x;
      }
  return -1;
}

/** Straight line between two cells crosses no solid cell. */
function lineFree(g: Grid, a: number, b: number): boolean {
  const ax = a % g.w, ay = (a / g.w) | 0, bx = b % g.w, by = (b / g.w) | 0;
  const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 2;
  for (let k = 1; k < n; k++) {
    const t = k / n;
    const x = Math.round(ax + (bx - ax) * t), y = Math.round(ay + (by - ay) * t);
    if (g.solid[y * g.w + x]) return false;
  }
  return true;
}

/**
 * A walking route from `from` to `to` (world points after the start), or null when there is none
 * nearby. With `near` the goal may be any free cell within that many meters of `to`.
 */
export function findPath(game: Game, from: Vec, to: Vec, near = 1.5, breakDoors = false): Vec[] | null {
  breaker = breakDoors;
  try {
    return plan(game, from, to, near);
  } finally {
    breaker = false;
  }
}

function plan(game: Game, from: Vec, to: Vec, near: number): Vec[] | null {
  const m = 10;
  let x0 = Math.min(from[0], to[0]) - m, y0 = Math.min(from[1], to[1]) - m;
  let x1 = Math.max(from[0], to[0]) + m, y1 = Math.max(from[1], to[1]) + m;
  if (x1 - x0 > MAX_SPAN || y1 - y0 > MAX_SPAN) {
    // too far for one plan: aim at a point on the way
    const d = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const k = (MAX_SPAN - 2 * m - 2) / d;
    to = [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k];
    x0 = Math.min(from[0], to[0]) - m;
    y0 = Math.min(from[1], to[1]) - m;
    x1 = Math.max(from[0], to[0]) + m;
    y1 = Math.max(from[1], to[1]) + m;
  }
  const g = rasterise(game, x0, y0, x1, y1);
  const cellOf = (p: Vec) => [Math.min(g.w - 1, Math.max(0, Math.floor((p[0] - x0) / CELL))), Math.min(g.h - 1, Math.max(0, Math.floor((p[1] - y0) / CELL)))];
  const [si, sj] = cellOf(from);
  const [gi, gj] = cellOf(to);
  const s = freeNear(g, si, sj, 6);
  const goal = freeNear(g, gi, gj, Math.round(near / CELL));
  if (s < 0 || goal < 0) return null;
  const W = g.w, N = W * g.h;
  const gs = new Float32Array(N).fill(Infinity);
  const from_ = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const gx = goal % W, gy = (goal / W) | 0;
  const hfun = (k: number) => {
    const dx = Math.abs((k % W) - gx), dy = Math.abs(((k / W) | 0) - gy);
    return dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy);
  };
  // binary heap of (f, cell)
  const heapK: number[] = [], heapF: number[] = [];
  const push = (k: number, f: number) => {
    let i = heapK.length;
    heapK.push(k);
    heapF.push(f);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= f) break;
      heapK[i] = heapK[p];
      heapF[i] = heapF[p];
      i = p;
    }
    heapK[i] = k;
    heapF[i] = f;
  };
  const pop = (): number => {
    const top = heapK[0];
    const k = heapK.pop()!, f = heapF.pop()!;
    if (heapK.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m2 = i;
        let mf = f;
        if (l < heapK.length && heapF[l] < mf) (m2 = l), (mf = heapF[l]);
        if (r < heapK.length && heapF[r] < mf) m2 = r;
        if (m2 === i) break;
        heapK[i] = heapK[m2];
        heapF[i] = heapF[m2];
        i = m2;
      }
      heapK[i] = k;
      heapF[i] = f;
    }
    return top;
  };
  gs[s] = 0;
  push(s, hfun(s));
  let expanded = 0;
  let found = false;
  while (heapK.length) {
    const k = pop();
    if (closed[k]) continue;
    if (k === goal) {
      found = true;
      break;
    }
    closed[k] = 1;
    if (++expanded > MAX_EXPAND) break;
    const x = k % W, y = (k / W) | 0;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= g.h) continue;
        const nk = ny * W + nx;
        if (g.solid[nk] || closed[nk]) continue;
        // no cutting corners
        if (dx && dy && (g.solid[y * W + nx] || g.solid[ny * W + x])) continue;
        const ng = gs[k] + (dx && dy ? Math.SQRT2 : 1);
        if (ng < gs[nk]) {
          gs[nk] = ng;
          from_[nk] = k;
          push(nk, ng + hfun(nk));
        }
      }
  }
  if (!found) return null;
  const cells: number[] = [];
  for (let k = goal; k !== -1; k = from_[k]) cells.push(k);
  cells.reverse();
  // pull the string: keep only the corners we can't see past
  const out: Vec[] = [];
  let a = 0;
  while (a < cells.length - 1) {
    let b = cells.length - 1;
    while (b > a + 1 && !lineFree(g, cells[a], cells[b])) b--;
    out.push([x0 + ((cells[b] % W) + 0.5) * CELL, y0 + (((cells[b] / W) | 0) + 0.5) * CELL]);
    a = b;
  }
  if (!out.length) out.push(to);
  return out;
}

/** Nothing solid (walls, props, cars, locked doors) along a body-wide corridor from a to b. */
export function corridorClear(game: Game, a: Vec, b: Vec, half = 0.28): boolean {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L = Math.hypot(dx, dy);
  if (L < 0.2) return true;
  const nx = (-dy / L) * half, ny = (dx / L) * half;
  const locked = lockedLeaves(game);
  for (const o of [0, 1, -1]) {
    let clear = true;
    const p = { x: a[0] + nx * o, y: a[1] + ny * o }, q = { x: b[0] + nx * o, y: b[1] + ny * o };
    game.physics.world.rayCast(p, q, (f, _p, _n, frac) => {
      if (!blocks(f, locked)) return -1;
      clear = false;
      return frac;
    });
    if (!clear) return false;
  }
  return true;
}

/** How far one can walk from p in direction (dx, dy) (unit) before hitting something, up to max. */
export function clearRun(game: Game, p: Vec, dx: number, dy: number, max: number): number {
  const locked = lockedLeaves(game);
  let best = max;
  game.physics.world.rayCast({ x: p[0], y: p[1] }, { x: p[0] + dx * max, y: p[1] + dy * max }, (f, _p, _n, frac) => {
    if (!blocks(f, locked)) return -1;
    best = Math.min(best, frac * max);
    return frac;
  });
  return best;
}

interface Route {
  goal: Vec;
  path: Vec[] | null;
  i: number;
  t: number;
  lastP: Vec;
  stuckT: number;
  failT: number;
}

/**
 * Per-person route following. `toward` returns the direction to walk this step (unit vector, or
 * null to stand still): straight at the goal when the way is clear, otherwise along a planned path.
 */
export class Walker {
  private routes = new Map<Entity, Route>();

  constructor(private game: Game) {}

  forget(e: Entity): void {
    this.routes.delete(e);
  }

  toward(e: Entity, P: Vec, goal: Vec, dt: number, arrive = 0.35, breakDoors = false): Vec | null {
    const d = Math.hypot(goal[0] - P[0], goal[1] - P[1]);
    if (d < arrive) return null;
    let r = this.routes.get(e);
    if (!r) this.routes.set(e, (r = { goal, path: null, i: 0, t: 0, lastP: P, stuckT: 0, failT: 0 }));
    r.t += dt;
    r.failT -= dt;
    // progress watch
    if (Math.hypot(P[0] - r.lastP[0], P[1] - r.lastP[1]) > 0.5) (r.lastP = P), (r.stuckT = 0);
    else r.stuckT += dt;
    const moved = Math.hypot(goal[0] - r.goal[0], goal[1] - r.goal[1]);
    r.goal = goal;
    // straight there when nothing is in the way (checked a few times a second)
    if (!r.path || r.t > 0.3) {
      if (!r.path && (r.stuckT < 0.8 || d < 1.2) && corridorClear(this.game, P, goal)) return [(goal[0] - P[0]) / d, (goal[1] - P[1]) / d];
    }
    const replan = !r.path || moved > Math.max(2, d * 0.25) || r.stuckT > 1.2 || r.t > 4;
    if (replan && r.failT <= 0 && budget(this.game)) {
      if (r.path && corridorClear(this.game, P, goal)) r.path = null;
      else {
        r.path = findPath(this.game, P, goal, 1.5, breakDoors);
        r.i = 0;
        r.t = 0;
        r.stuckT = 0;
        r.lastP = P;
        if (!r.path) r.failT = 1.5;
      }
    }
    if (!r.path) {
      r.t = 0;
      return [(goal[0] - P[0]) / d, (goal[1] - P[1]) / d];
    }
    // next waypoint (skip ahead when a later one is in plain sight)
    while (r.i < r.path.length - 1 && Math.hypot(r.path[r.i][0] - P[0], r.path[r.i][1] - P[1]) < 0.45) r.i++;
    if (r.i < r.path.length - 1 && r.t > 0.25 && corridorClear(this.game, P, r.path[r.i + 1])) {
      r.i++;
      r.t = 0.01;
    }
    const w = r.path[r.i];
    const wd = Math.hypot(w[0] - P[0], w[1] - P[1]);
    if (r.i === r.path.length - 1 && wd < arrive) {
      r.path = null;
      return null;
    }
    return wd > 1e-3 ? [(w[0] - P[0]) / wd, (w[1] - P[1]) / wd] : null;
  }
}
