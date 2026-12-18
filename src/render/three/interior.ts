/**
 * Interiors in 3D (phase 9 of docs/lowpoly-plan.md). The floor plan of the storey you are on
 * becomes one mesh: floors in each building's own materials, walls with door openings, windows
 * and lintels, stairwells, and the furniture from the Blender kit (furniture.ts) in place.
 *
 * Cut-away walls: walls that run across the view (east-west) stand 1 m high, so the camera sees
 * into the rooms behind them; walls along the view and the back (north) wall of the building
 * stand at full height. Doors and garage doors follow the wall they are in.
 *
 * An upper floor is drawn at its height in the building (the building below it stays, cut at that
 * height); on the roof only what stands on it is drawn.
 */
import * as THREE from 'three';
import type { Drawable, InteriorView } from '../api';
import type { Building, Vec } from '../../map/types';
import type { FloorMat, FloorPlan } from '../../interior/plan';
import { toWorld, WALL_EXT, WALL_INT } from '../../interior/plan';
import { ENTRY, LANDING, stairGeo, type R } from '../../interior/stairs';
import { spec, type ItemType } from '../../interior/furniture';
import { FABRICS, styleOf, type Style } from '../../interior/style';
import { add, dist, dot, hashStr, mul, norm, right, rng, sub } from '../../map/geom';
import { TNode } from './scene';
import { linear, type RGB } from './geo';
import { palHex } from './palette';
import { solid } from './actors';
import { levelHeight } from './buildings';
import { cut, interiorMaterial } from './bmats';
import { furnitureKit, loadFurnitureKit, type FurnitureKit } from './furniture';

/** Wall heights (m): full, and cut away. */
const FULL = 2.6;
const LOW = 1.0;
const DOOR_H = 2.05;
const GARAGE_H = 2.5;
const SILL = 0.9;
const HEAD = 2.1;

/** Floor colour by material and the building's variant of it. */
const FLOOR: Record<FloorMat, Record<string, number>> = {
  wood: { '': 0xb08a5e, dark: 0x7a5636, herring: 0xa27a50, white: 0xd8cdbd },
  tile: { '': 0xd9d6cc, terracotta: 0xc27a55, marble: 0xe9e7e1, terrazzo: 0xd2cdc2, cuban: 0xcbb592 },
  carpet: { '': 0x7d8799, beige: 0xc6b797, hotel: 0x8a3c3c, office: 0x5e6777 },
  linoleum: { '': 0xcfc8b4, vinyl: 0xbcc4c7 },
  concrete: { '': 0x9c9c97, epoxy: 0x8b9ba1 },
  bath: { '': 0xc4dbe2, mosaic: 0x98c6cf },
  checker: { '': 0xe6e2d8 },
  roof: { '': 0x6d6f73 },
};
/** Tile size (m) of floors laid in squares (every other tile a shade darker). */
const TILED: Partial<Record<FloorMat, number>> = { tile: 0.8, bath: 0.4, checker: 0.5, linoleum: 0.6 };

type P3 = [number, number, number];

/** A triangle soup in the building's local frame: (u, height, v). */
class Soup {
  pos: number[] = [];
  col: number[] = [];
  fx: number[] = [];
  tri(a: P3, b: P3, c: P3, k: RGB, glow = 0): void {
    this.pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) this.col.push(k.r, k.g, k.b), this.fx.push(0, glow);
  }
  quad(a: P3, b: P3, c: P3, d: P3, k: RGB, glow = 0): void {
    this.tri(a, b, c, k, glow);
    this.tri(a, c, d, k, glow);
  }
  /** A flat rectangle (u0, v0)-(u1, v1) at height h. */
  rect(u0: number, v0: number, u1: number, v1: number, h: number, k: RGB): void {
    this.quad([u0, h, v0], [u1, h, v0], [u1, h, v1], [u0, h, v1], k);
  }
  /** An upright block over a 4-point footprint, sides `side`, top `top`. */
  block(q: Vec[], z0: number, z1: number, side: RGB, top: RGB): void {
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4];
      this.quad([a[0], z0, a[1]], [b[0], z0, b[1]], [b[0], z1, b[1]], [a[0], z1, a[1]], side);
    }
    this.quad([q[0][0], z1, q[0][1]], [q[1][0], z1, q[1][1]], [q[2][0], z1, q[2][1]], [q[3][0], z1, q[3][1]], top);
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('fx', new THREE.Float32BufferAttribute(this.fx, 2));
    g.computeVertexNormals();
    return g;
  }
  get count(): number {
    return this.pos.length / 9;
  }
}

const lin = (hex: number): RGB => linear(hex);
const scale = (k: RGB, s: number): RGB => ({ r: k.r * s, g: k.g * s, b: k.b * s });

export class ThreeInterior implements InteriorView {
  readonly node: TNode;
  private mesh?: THREE.Mesh;
  private mat: THREE.MeshStandardMaterial;
  /** The room light added to every surface (set each frame from the hour). */
  private room = { value: new THREE.Color(0, 0, 0) };
  private style: Style;
  /** Ceiling fans: each turns about its own centre. */
  private fans: THREE.Mesh[] = [];
  /** Height of the floor shown (m, before the flattening of tall things), and whether it is the roof. */
  h = 0;
  onRoof = false;
  /** Ceiling lights of the floor shown (map coordinates). */
  lights: Vec[] = [];
  /** Door leaves and garage doors (lifted with the floor), with their height once known. */
  private parts = new Map<TNode, { garage: boolean; k: number }>();
  /** Door openings of the floor shown (map coordinates) and whether their wall is full height. */
  private openings: { x: number; y: number; full: boolean }[] = [];
  private last?: [FloorPlan, number, boolean];

  constructor(
    readonly b: Building,
    private add: (d: TNode) => void,
  ) {
    this.node = new TNode('object');
    this.node.visible = false;
    // (the same draw order as the 2D interior: above the dimming of the outside)
    this.node.zIndex = 35;
    this.mat = interiorMaterial(this.room);
    this.style = styleOf(b);
  }

  draw(plan: FloorPlan, level: number, onRoof: boolean): void {
    this.clear();
    this.last = [plan, level, onRoof];
    this.h = levelHeight(this.b, level);
    this.onRoof = onRoof;
    const f = plan.frame;
    this.node.position.set(f.o[0], f.o[1]);
    this.node.rotation = f.angle;
    this.lights = plan.lights.map((p) => toWorld(f, p));
    const kit = furnitureKit();
    if (!kit)
      void loadFurnitureKit().then((k) => {
        if (k && this.last && this.last[0] === plan && !this.node.destroyed) this.draw(...this.last);
      });
    const g = new Soup();
    if (!onRoof) {
      this.floors(g, plan);
      this.walls(g, plan);
    }
    for (const s of plan.stairs) this.stairs(g, s.r, s.kind, plan, onRoof);
    this.items(g, plan, kit);
    if (g.count) {
      this.mesh = new THREE.Mesh(g.geometry(), this.mat);
      this.mesh.receiveShadow = true;
      this.mesh.castShadow = true;
      this.mesh.userData.shared = true;
      // (in the same draw pass as the node: over the dimming of the outside)
      this.mesh.layers.mask = this.node.obj.layers.mask;
      this.node.obj.add(this.mesh);
    }
  }

  // --- floors -------------------------------------------------------------------------------------

  /** Flats in one block each have their own tenant: floors differ room by room. */
  private variant(mat: FloorMat, room: number): string {
    const vs = Object.keys(FLOOR[mat]);
    if (this.b.type === 'apartment') return vs[Math.floor(rng(this.style.seed + room * 977)() * vs.length)];
    const v = this.style.floor[mat] ?? '';
    return v in FLOOR[mat] ? v : '';
  }

  private floors(g: Soup, plan: FloorPlan): void {
    for (const room of plan.rooms) {
      const [u0, v0, u1, v1] = room.r;
      const base = lin(FLOOR[room.floor]?.[this.variant(room.floor, room.id)] ?? 0xb8b2a6);
      const tile = TILED[room.floor];
      const area = (u1 - u0) * (v1 - v0);
      if (room.floor === 'wood') {
        // planks along the room's long side, each a slightly different shade
        const along = u1 - u0 >= v1 - v0, W = 0.2;
        const lo = along ? v0 : u0, hi = along ? v1 : u1;
        const r = rng(this.style.seed + room.id * 31);
        for (let a = lo; a < hi - 1e-3; a += W) {
          const b = Math.min(a + W, hi), k = scale(base, 0.88 + 0.14 * r());
          if (along) g.rect(u0, a, u1, b, 0.02, k);
          else g.rect(a, v0, b, v1, 0.02, k);
        }
        continue;
      }
      if (!tile || area / (tile * tile) > 900) {
        g.rect(u0, v0, u1, v1, 0.02, base);
        continue;
      }
      // laid in squares from the room's corner, every other one darker (dark squares on a checker floor)
      const alt = room.floor === 'checker' ? lin(0x34363c) : scale(base, 0.9);
      for (let u = u0, i = 0; u < u1 - 1e-3; u += tile, i++)
        for (let v = v0, j = 0; v < v1 - 1e-3; v += tile, j++) g.rect(u, v, Math.min(u + tile, u1), Math.min(v + tile, v1), 0.02, (i + j) % 2 ? alt : base);
    }
  }

  // --- walls --------------------------------------------------------------------------------------

  /** Whether a wall (local a-b) stands at full height: along the view, or the building's back wall. */
  private full(plan: FloorPlan, a: Vec, b: Vec, exterior: boolean): boolean {
    const f = plan.frame;
    const d = norm(sub(b, a));
    const w = add(mul(f.u, d[0]), mul(f.v, d[1]));
    if (Math.abs(w[1]) > 0.7071) return true;
    if (!exterior) return false;
    const n = right(d);
    const out = add(mul(f.u, -n[0]), mul(f.v, -n[1]));
    return out[1] < -0.5;
  }

  private walls(g: Soup, plan: FloorPlan): void {
    const wall = lin(this.style.wall), cap = scale(lin(this.style.wall), 0.42), outer = scale(lin(this.style.wall), 0.8);
    const glass = lin(palHex('glass_light')), frame = lin(palHex('frame'));
    for (const s of plan.walls) {
      const H = this.full(plan, s.a, s.b, s.exterior) ? FULL : LOW;
      if (!s.exterior) {
        // centred on its line, ends overlapping the walls it meets
        const d = norm(sub(s.b, s.a)), n = mul(right(d), WALL_INT / 2);
        const a = add(s.a, mul(d, -WALL_INT / 2)), b = add(s.b, mul(d, WALL_INT / 2));
        g.block([sub(a, n), sub(b, n), add(b, n), add(a, n)], 0, H, wall, cap);
        continue;
      }
      // the outer walls: from the footprint line inwards, with the windows on it let in
      const d = norm(sub(s.b, s.a)), n = right(d), len = dist(s.a, s.b);
      const wins: [number, number][] = [];
      for (const w of plan.windows) {
        if (Math.abs(dot(sub(w.a, s.a), n)) > 0.05 || Math.abs(dot(sub(w.b, s.a), n)) > 0.05) continue;
        let t0 = dot(sub(w.a, s.a), d), t1 = dot(sub(w.b, s.a), d);
        if (t0 > t1) [t0, t1] = [t1, t0];
        if (t1 > 0 && t0 < len) wins.push([Math.max(0, t0), Math.min(len, t1)]);
      }
      wins.sort((x, y) => x[0] - y[0]);
      const piece = (t0: number, t1: number, z0: number, z1: number, inside: RGB, top: RGB) => {
        if (t1 - t0 < 0.01 || z1 - z0 < 0.01) return;
        const a = add(s.a, mul(d, t0)), b = add(s.a, mul(d, t1));
        const q = [a, b, add(b, mul(n, WALL_EXT)), add(a, mul(n, WALL_EXT))];
        // outer face a shade darker than the plaster inside
        g.quad([q[0][0], z0, q[0][1]], [q[1][0], z0, q[1][1]], [q[1][0], z1, q[1][1]], [q[0][0], z1, q[0][1]], outer);
        g.quad([q[1][0], z0, q[1][1]], [q[2][0], z0, q[2][1]], [q[2][0], z1, q[2][1]], [q[1][0], z1, q[1][1]], inside);
        g.quad([q[2][0], z0, q[2][1]], [q[3][0], z0, q[3][1]], [q[3][0], z1, q[3][1]], [q[2][0], z1, q[2][1]], inside);
        g.quad([q[3][0], z0, q[3][1]], [q[0][0], z0, q[0][1]], [q[0][0], z1, q[0][1]], [q[3][0], z1, q[3][1]], inside);
        g.quad([q[0][0], z1, q[0][1]], [q[1][0], z1, q[1][1]], [q[2][0], z1, q[2][1]], [q[3][0], z1, q[3][1]], top);
      };
      let t = 0;
      for (const [w0, w1] of wins) {
        piece(t, w0, 0, H, wall, cap);
        // a window: sill, glass (up to the head, or the cut-away top), lintel
        piece(w0, w1, 0, Math.min(SILL, H), wall, cap);
        if (H > SILL) {
          const top = Math.min(HEAD, H);
          const a = add(s.a, mul(d, w0)), b = add(s.a, mul(d, w1));
          const m0 = add(a, mul(n, WALL_EXT / 2)), m1 = add(b, mul(n, WALL_EXT / 2));
          g.quad([m0[0], SILL, m0[1]], [m1[0], SILL, m1[1]], [m1[0], top, m1[1]], [m0[0], top, m0[1]], glass);
          const mid = add(m0, mul(d, (w1 - w0) / 2));
          g.block(this.bar(mid, d, 0.05, 0.04), SILL, top, frame, frame);
          if (H > HEAD) piece(w0, w1, HEAD, H, wall, cap);
        }
        t = w1;
      }
      piece(t, len, 0, H, wall, cap);
    }
    // lintels over the doors in full-height walls, and where each door is (for its leaf's height)
    this.openings = [];
    for (const dr of plan.doors) {
      const full = this.full(plan, dr.a, dr.b, dr.exterior);
      const c = toWorld(plan.frame, mul(add(dr.a, dr.b), 0.5));
      this.openings.push({ x: c[0], y: c[1], full });
      if (!full) continue;
      const d = norm(sub(dr.b, dr.a)), t = dr.exterior ? WALL_EXT : WALL_INT;
      const n = right(d);
      const o = dr.exterior ? [0, 0] as Vec : mul(n, -t / 2);
      const a = add(dr.a, o), b = add(dr.b, o);
      const z0 = dr.kind === 'garage' ? GARAGE_H + 0.02 : HEAD;
      if (z0 < FULL) g.block([a, b, add(b, mul(n, t)), add(a, mul(n, t))], z0, FULL, wall, cap);
    }
  }

  /** A thin upright bar centred at p across direction d. */
  private bar(p: Vec, d: Vec, w: number, t: number): Vec[] {
    const n = right(d);
    const a = add(p, mul(d, -w / 2)), b = add(p, mul(d, w / 2));
    return [add(a, mul(n, -t / 2)), add(b, mul(n, -t / 2)), add(b, mul(n, t / 2)), add(a, mul(n, t / 2))];
  }

  // --- stairs -------------------------------------------------------------------------------------

  private stairs(g: Soup, r: R, kind: 'stairs' | 'elevator', plan: FloorPlan, roof: boolean): void {
    const [x0, y0, x1, y1] = r;
    if (kind === 'elevator') {
      g.rect(x0 + 0.1, y0 + 0.1, x1 - 0.1, y1 - 0.1, 0.04, lin(palHex('metal')));
      const post = lin(palHex('metal_dark'));
      for (const [u, v] of [[x0 + 0.1, y0 + 0.1], [x1 - 0.1, y0 + 0.1], [x1 - 0.1, y1 - 0.1], [x0 + 0.1, y1 - 0.1]])
        g.block([[u - 0.06, v - 0.06], [u + 0.06, v - 0.06], [u + 0.06, v + 0.06], [u - 0.06, v + 0.06]], 0, roof ? 1.0 : 2.3, post, post);
      return;
    }
    const geo = stairGeo(r);
    // local rect from run fractions (a0..a1) and across fractions (c0..c1)
    const rr = (a0: number, a1: number, c0: number, c1: number): [number, number, number, number] => {
      const A0 = a0 * geo.len, A1 = a1 * geo.len, C0 = c0 * geo.wid, C1 = c1 * geo.wid;
      return geo.along ? [x0 + A0, y0 + C0, x0 + A1, y0 + C1] : [x0 + C0, y0 + A0, x0 + C1, y0 + A1];
    };
    if (roof) {
      // the roof hatch: a raised box with a lid
      const [a, b, c, d] = rr(0.3, 0.7, 0.15, 0.85);
      g.block([[a, b], [c, b], [c, d], [a, d]], 0, 0.5, lin(palHex('concrete_dark')), lin(palHex('metal_dark')));
      return;
    }
    const up = plan.level < plan.levels, down = plan.level > 0;
    const landing = lin(0xa49e92);
    const [la, lb, lc, ld] = rr(LANDING, 1, 0.02, 0.98);
    g.rect(la, lb, lc, ld, 0.03, landing);
    const [ea, eb, ec, ed] = rr(0, ENTRY, 0.02, 0.98);
    g.rect(ea, eb, ec, ed, 0.03, landing);
    const n = Math.max(4, Math.round((geo.len * (LANDING - ENTRY)) / 0.28));
    for (const lane of [0, 1] as const) {
      const open = lane === 0 ? up : down;
      const c0 = lane === 0 ? 0.04 : 0.52, c1 = lane === 0 ? 0.48 : 0.96;
      if (!open) {
        const [a, b, c, d] = rr(ENTRY, LANDING, c0, c1);
        g.rect(a, b, c, d, 0.03, lin(0x3a3631));
        continue;
      }
      // steps: the way up a little raised and lighter towards the top, the way down darker
      for (let i = 0; i < n; i++) {
        const t0 = ENTRY + (i / n) * (LANDING - ENTRY), t1 = ENTRY + ((i + 1) / n) * (LANDING - ENTRY);
        const k = lane === 0 ? i / n : 1 - i / n;
        const z = lane === 0 ? 0.03 + 0.012 * i : 0.03;
        const [a, b, c, d] = rr(t0, t1 - 0.01, c0, c1);
        const col = lin(0x7e786e + Math.floor(k * 0x2a) * 0x010101);
        g.block([[a, b], [c, b], [c, d], [a, d]], 0, z, scale(col, 0.8), col);
      }
    }
    // the handrail down the middle, on posts
    const rail = lin(palHex('wood_dark'));
    const [ha, hb, hc, hd] = rr(ENTRY, LANDING, 0.49, 0.51);
    g.block([[ha, hb], [hc, hb], [hc, hd], [ha, hd]], 0.88, 0.94, rail, rail);
    for (const t of [ENTRY, (ENTRY + LANDING) / 2, LANDING]) {
      const [a, b, c, d] = rr(t - 0.01, t + 0.01, 0.485, 0.515);
      g.block([[a, b], [c, b], [c, d], [a, d]], 0, 0.88, rail, rail);
    }
  }

  // --- furniture ----------------------------------------------------------------------------------

  private items(g: Soup, plan: FloorPlan, kit: FurnitureKit | null): void {
    for (const it of plan.items) {
      const s = spec(it.type);
      if (s.hidden) continue;
      const fabric = s.fabric ? (this.b.type === 'apartment' ? FABRICS[Math.floor(rng(this.style.seed + it.room * 131)() * FABRICS.length)] : this.style.fabric) : null;
      const k = kit?.kinds[it.type];
      if (!kit || !k) {
        // stand-in until the kit is in
        const [w, d] = it.rot % 2 ? [s.d, s.w] : [s.w, s.d];
        const h = s.floor ? 0.03 : s.tall ? 1.9 : 0.8;
        const c = lin(s.color);
        g.block([[it.c[0] - w / 2, it.c[1] - d / 2], [it.c[0] + w / 2, it.c[1] - d / 2], [it.c[0] + w / 2, it.c[1] + d / 2], [it.c[0] - w / 2, it.c[1] + d / 2]], 0.02, h, scale(c, 0.85), c);
        continue;
      }
      if (s.overhead) {
        this.fan(kit, it.type, it.c, plan);
        continue;
      }
      this.place(g, kit, k, it.c, it.rot, fabric);
    }
  }

  /** Copies a kit model into the soup at local point c, turned by rot quarter turns. */
  private place(g: Soup, kit: FurnitureKit, k: [number, number, number], c: Vec, rot: number, fabric: number | null, origin = true): void {
    const [first, count] = k;
    const a = (rot * Math.PI) / 2;
    // front (model +x) toward local +v at rot 0; the model's right (its +y) toward local -u
    const F: Vec = [-Math.sin(a), Math.cos(a)], Rt: Vec = [-F[1], F[0]];
    const q = 1 / kit.scale, P = kit.pos;
    const tint = fabric !== null ? lin(fabric) : null;
    const ox = origin ? c[0] : 0, oy = origin ? c[1] : 0;
    for (let t = 0; t < count; t++) {
      const ti = first + t, cell = kit.cell[ti];
      const col: RGB = tint && cell === kit.fabric ? tint : { r: kit.rgb[cell * 3], g: kit.rgb[cell * 3 + 1], b: kit.rgb[cell * 3 + 2] };
      const v: P3[] = [];
      for (let j = 0; j < 3; j++) {
        const src = (ti * 3 + j) * 3;
        const x = P[src] * q, y = P[src + 1] * q, h = P[src + 2] * q;
        v.push([ox + F[0] * x + Rt[0] * y, h + 0.02, oy + F[1] * x + Rt[1] * y]);
      }
      g.tri(v[0], v[1], v[2], col, kit.glow[cell]);
    }
  }

  private fan(kit: FurnitureKit, type: ItemType, c: Vec, plan: FloorPlan): void {
    const k = kit.kinds[type];
    if (!k) return;
    const g = new Soup();
    this.place(g, kit, k, c, 0, null, false);
    const m = new THREE.Mesh(g.geometry(), this.mat);
    m.position.set(c[0], 0, c[1]);
    m.rotation.y = rng(hashStr(`${plan.building}:${c[0]}:${c[1]}`))() * 6.28;
    m.userData.shared = true;
    m.layers.mask = this.node.obj.layers.mask;
    this.node.obj.add(m);
    this.fans.push(m);
  }

  // --- the rest -----------------------------------------------------------------------------------

  /** Puts this floor (and its doors) at height y. */
  lift(y: number): void {
    if (this.mesh) this.mesh.position.y = y;
    for (const f of this.fans) f.position.y = y;
    for (const [p, st] of this.parts) {
      if (p.destroyed) {
        this.parts.delete(p);
        continue;
      }
      p.obj.position.y = y;
      // a door is as tall as the wall it is in (found once, from the nearest opening)
      if (st.k === 0 && this.openings.length) {
        let best = Infinity, full = true;
        for (const o of this.openings) {
          const d = (o.x - p.position.x) ** 2 + (o.y - p.position.y) ** 2;
          if (d < best) (best = d), (full = o.full);
        }
        st.k = full ? 1 : LOW / (st.garage ? GARAGE_H : DOOR_H);
        const m = p.obj.children[0];
        if (m && !st.garage) {
          m.scale.y = st.k;
          m.position.y = (DOOR_H / 2) * st.k;
        } else if (m) this.garagePose(m, !!m.userData.open, st.k);
      }
    }
  }

  clear(): void {
    if (this.mesh) {
      this.mesh.geometry.dispose();
      this.mesh.removeFromParent();
      this.mesh = undefined;
    }
    for (const f of this.fans) {
      f.geometry.dispose();
      f.removeFromParent();
    }
    this.fans = [];
    // (doors keep their nodes; their heights are found again for this floor)
    for (const st of this.parts.values()) st.k = 0;
  }

  destroy(): void {
    this.clear();
    this.mat.dispose();
    this.node.destroy({ children: true });
  }

  itemSize(type: ItemType): [number, number] {
    const s = spec(type);
    return [s.w, s.d];
  }

  doorLeaf(len: number, glass: boolean): Drawable {
    const n = new TNode('object');
    n.zIndex = 9;
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, DOOR_H, 0.06), solid(palHex(glass ? 'glass_light' : 'door_wood')));
    m.position.y = DOOR_H / 2;
    m.castShadow = true;
    n.obj.add(m);
    this.add(n);
    this.parts.set(n, { garage: false, k: 0 });
    return n;
  }

  garageDoor(len: number): Drawable {
    const n = new TNode('object');
    n.zIndex = 9;
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, GARAGE_H, 0.1), solid(palHex('garage_door')));
    m.position.y = GARAGE_H / 2;
    m.castShadow = true;
    n.obj.add(m);
    this.add(n);
    this.parts.set(n, { garage: true, k: 0 });
    return n;
  }

  setGarageOpen(d: Drawable, open: boolean): void {
    const n = d as TNode;
    const m = n.obj.children[0];
    if (!m) return;
    m.userData.open = open;
    this.garagePose(m, open, this.parts.get(n)?.k || 1);
  }

  /** A garage door closed (k of its full height), or rolled up to a drum under the lintel. */
  private garagePose(m: THREE.Object3D, open: boolean, k: number): void {
    const H = GARAGE_H * k;
    m.scale.y = open ? 0.12 * k : k;
    m.position.y = open ? H - (GARAGE_H * 0.12 * k) / 2 : H / 2;
  }

  show(k: number): void {
    this.node.visible = k > 0.01;
    if (!this.node.visible) return;
    const t = performance.now() / 1000;
    for (let i = 0; i < this.fans.length; i++) this.fans[i].rotation.y = t * (2.4 + (i % 3) * 0.3) + i;
    // the room's own light: a touch by day, more at night
    this.room.value.setHex(this.style.light).multiplyScalar(0.04 + 0.3 * cut.uNight.value);
  }

  /** Colour of this building's ceiling lights. */
  get lightColor(): number {
    return this.style.light;
  }
}

