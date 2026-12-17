/**
 * The 3D renderer's drawables: `TNode` (a group) and `TPen` (flat shapes), both wrapping a three.js
 * object. Map (x, y) is three (x, z); height is three y; a map rotation r is a turn of -r about y.
 * See docs/lowpoly-plan.md (phase 3) and docs/lowpoly-style.md.
 */
import * as THREE from 'three';
import earcut from 'earcut';
import type { Color, Drawable, FillStyle, Node, Pen, Point2, StrokeStyle, Vec2 } from '../api';

export type Kind = 'ground' | 'object' | 'debug';

/** A map-plane vector over a three.js Vector3 (x -> x, y -> z). For scale, height follows x. */
class V2 implements Vec2 {
  constructor(
    private v: THREE.Vector3,
    private scale = false,
  ) {}
  get x(): number {
    return this.v.x;
  }
  set x(a: number) {
    this.v.x = a;
    if (this.scale) this.v.y = a;
  }
  get y(): number {
    return this.v.z;
  }
  set y(a: number) {
    this.v.z = a;
  }
  set(x = 0, y = x): void {
    this.v.x = x;
    this.v.z = y;
    if (this.scale) this.v.y = x;
  }
}

export abstract class TDrawable implements Drawable {
  readonly position: Vec2;
  readonly scale: Vec2;
  alpha = 1;
  zIndex = 0;
  tint: Color = 0xffffff;
  parentNode: TNode | null = null;
  kind: Kind = 'object';
  destroyed = false;

  constructor(readonly obj: THREE.Object3D) {
    obj.userData.d = this;
    this.position = new V2(obj.position);
    this.scale = new V2(obj.scale, true);
  }

  get rotation(): number {
    return -this.obj.rotation.y;
  }
  set rotation(r: number) {
    this.obj.rotation.y = -r;
  }
  get visible(): boolean {
    return this.obj.visible;
  }
  set visible(v: boolean) {
    this.obj.visible = v;
  }

  removeFromParent(): void {
    if (this.parentNode) this.parentNode.removeChild(this);
    else this.obj.removeFromParent();
  }

  destroy(_options?: { children?: boolean }): void {
    if (this.destroyed) return;
    this.removeFromParent();
    this.destroyed = true;
    this.dispose();
  }

  protected dispose(): void {}

  setKind(k: Kind): void {
    this.kind = k;
  }

  /** Once a frame: the alpha inherited from above and the draw order of the parents. */
  sync(_alpha: number, _order: number): void {}
}

export class TNode extends TDrawable implements Node {
  readonly children: TDrawable[] = [];
  sortableChildren = false;

  constructor(kind: Kind = 'object', obj: THREE.Object3D = new THREE.Group()) {
    super(obj);
    this.kind = kind;
  }

  addChild<T extends Drawable>(...cs: T[]): T {
    for (const c of cs as unknown as TDrawable[]) {
      c.removeFromParent();
      c.parentNode = this;
      c.setKind(this.kind);
      this.children.push(c);
      this.obj.add(c.obj);
    }
    return cs[0];
  }

  removeChild<T extends Drawable>(...cs: T[]): T {
    for (const c of cs as unknown as TDrawable[]) {
      const i = this.children.indexOf(c);
      if (i >= 0) this.children.splice(i, 1);
      this.obj.remove(c.obj);
      c.parentNode = null;
    }
    return cs[0];
  }

  setKind(k: Kind): void {
    this.kind = k;
    for (const c of this.children) c.setKind(k);
  }

  destroy(options?: { children?: boolean }): void {
    if (this.destroyed) return;
    for (const c of [...this.children]) c.destroy(options);
    // meshes the node owns directly (a character's body, a car)
    this.obj.traverse((o) => {
      if (o !== this.obj && (o as THREE.Mesh).isMesh && !o.userData.d && !o.userData.shared) (o as THREE.Mesh).geometry.dispose();
    });
    super.destroy(options);
  }

  sync(alpha: number, order: number): void {
    if (!this.obj.visible) return;
    const a = alpha * this.alpha;
    const o = order + this.zIndex;
    for (const c of this.children) c.sync(a, o);
    // a faded node hides what it owns directly (characters and cars are not see-through yet)
    if (this.obj.children.length > this.children.length) {
      const show = a > 0.05;
      for (const ch of this.obj.children) if (!ch.userData.d) ch.visible = show;
    }
  }
}

// --- colours ------------------------------------------------------------------------------------

const tmpC = new THREE.Color();

export function rgb(c: Color | undefined, fallback = 0xffffff): THREE.Color {
  if (c === undefined) return tmpC.set(fallback);
  return tmpC.set(c as THREE.ColorRepresentation);
}

// --- pens ---------------------------------------------------------------------------------------

interface Path {
  pts: number[];
  closed: boolean;
}

/** Height a pen floats above the ground (ground layer) or the deck. */
const LIFT = 0.06;

/**
 * Flat shapes on the ground plane, built like a path (`circle(...).fill(...)`). Ground-layer pens
 * sit just above the ground and are hidden by what stands on it; object and debug pens are drawn
 * over everything, like an overlay.
 */
export class TPen extends TDrawable implements Pen {
  private paths: Path[] = [];
  private cur: Path | null = null;
  /** The path was filled or stroked: the next shape starts a new one. */
  private used = false;
  private pos: number[] = [];
  private col: number[] = [];
  private dirty = false;
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

  constructor(kind: Kind) {
    const mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false }),
    );
    mesh.frustumCulled = false;
    super(mesh);
    this.mesh = mesh;
    this.kind = kind;
  }

  private begin(): void {
    if (this.used) {
      this.paths = [];
      this.cur = null;
      this.used = false;
    }
  }

  private shape(pts: number[], closed = true): this {
    this.begin();
    this.paths.push({ pts, closed });
    this.cur = null;
    return this;
  }

  clear(): this {
    this.paths = [];
    this.cur = null;
    this.used = false;
    this.pos = [];
    this.col = [];
    this.area = 0;
    this.dirty = true;
    return this;
  }

  moveTo(x: number, y: number): this {
    this.begin();
    this.cur = { pts: [x, y], closed: false };
    this.paths.push(this.cur);
    return this;
  }

  lineTo(x: number, y: number): this {
    if (!this.cur || this.used) return this.moveTo(x, y);
    this.cur.pts.push(x, y);
    return this;
  }

  arc(x: number, y: number, r: number, a0: number, a1: number, ccw = false): this {
    if (!ccw && a1 < a0) a1 += Math.PI * 2 * Math.ceil((a0 - a1) / (Math.PI * 2));
    if (ccw && a1 > a0) a1 -= Math.PI * 2 * Math.ceil((a1 - a0) / (Math.PI * 2));
    const n = Math.max(4, Math.min(48, Math.ceil(Math.abs(a1 - a0) * 8)));
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
      if (i === 0 && (!this.cur || this.used)) this.moveTo(px, py);
      else this.lineTo(px, py);
    }
    return this;
  }

  circle(x: number, y: number, r: number): this {
    return this.ellipse(x, y, r, r);
  }

  ellipse(x: number, y: number, rx: number, ry: number): this {
    const pts: number[] = [];
    const n = 24;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      pts.push(x + Math.cos(a) * rx, y + Math.sin(a) * ry);
    }
    return this.shape(pts);
  }

  rect(x: number, y: number, w: number, h: number): this {
    return this.shape([x, y, x + w, y, x + w, y + h, x, y + h]);
  }

  roundRect(x: number, y: number, w: number, h: number, radius = 0): this {
    const r = Math.max(0, Math.min(radius, Math.abs(w) / 2, Math.abs(h) / 2));
    if (r <= 0) return this.rect(x, y, w, h);
    const pts: number[] = [];
    const corner = (cx: number, cy: number, a0: number) => {
      for (let i = 0; i <= 4; i++) {
        const a = a0 + (i / 4) * (Math.PI / 2);
        pts.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
    };
    corner(x + w - r, y + r, -Math.PI / 2);
    corner(x + w - r, y + h - r, 0);
    corner(x + r, y + h - r, Math.PI / 2);
    corner(x + r, y + r, Math.PI);
    return this.shape(pts);
  }

  poly(points: number[] | Point2[], close = true): this {
    const pts = typeof points[0] === 'number' ? [...(points as number[])] : (points as Point2[]).flatMap((p) => [p.x, p.y]);
    return this.shape(pts, close);
  }

  closePath(): this {
    if (this.cur) this.cur.closed = true;
    return this;
  }

  fill(style?: Color | FillStyle): this {
    const s: FillStyle = typeof style === 'object' && style !== null ? style : { color: style as Color | undefined };
    const c = rgb(s.color);
    const a = s.alpha ?? 1;
    for (const p of this.paths) {
      if (p.pts.length < 6) continue;
      const idx = earcut(p.pts);
      for (const i of idx) this.vert(p.pts[i * 2], p.pts[i * 2 + 1], c, a);
      for (let i = 0; i < idx.length; i += 3) {
        const [ax, ay, bx, by, cx, cy] = [idx[i], idx[i + 1], idx[i + 2]].flatMap((k) => [p.pts[k * 2], p.pts[k * 2 + 1]]);
        this.area += Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
      }
    }
    this.used = true;
    this.dirty = true;
    return this;
  }

  stroke(style?: StrokeStyle): this {
    const s = style ?? {};
    const c = rgb(s.color, 0x000000);
    const a = s.alpha ?? 1;
    const hw = (s.width ?? 1) / 2;
    for (const p of this.paths) {
      const n = p.pts.length / 2;
      if (n < 2) continue;
      const P = (i: number): [number, number] => {
        const k = ((i % n) + n) % n;
        return [p.pts[k * 2], p.pts[k * 2 + 1]];
      };
      const segs = p.closed ? n : n - 1;
      // offset points either side, mitred at the corners
      const L: [number, number][] = [], R: [number, number][] = [];
      for (let i = 0; i <= segs; i++) {
        const cur = P(i);
        const hasPrev = p.closed || i > 0, hasNext = p.closed || i < segs;
        const nrm = (a: [number, number], b: [number, number]): [number, number] => {
          const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
          return [-dy / l, dx / l];
        };
        const n0 = hasPrev ? nrm(P(i - 1), cur) : null;
        const n1 = hasNext ? nrm(cur, P(i + 1)) : null;
        let m: [number, number], k = hw;
        if (n0 && n1) {
          m = [n0[0] + n1[0], n0[1] + n1[1]];
          const l = Math.hypot(m[0], m[1]);
          if (l < 1e-6) m = n1;
          else {
            m = [m[0] / l, m[1] / l];
            k = Math.min(hw * 3, hw / Math.max(0.2, m[0] * n1[0] + m[1] * n1[1]));
          }
        } else m = (n0 ?? n1)!;
        L.push([cur[0] + m[0] * k, cur[1] + m[1] * k]);
        R.push([cur[0] - m[0] * k, cur[1] - m[1] * k]);
      }
      for (let i = 0; i < segs; i++) {
        const l0 = L[i], l1 = L[i + 1], r0 = R[i], r1 = R[i + 1];
        this.vert(l0[0], l0[1], c, a).vert(r0[0], r0[1], c, a).vert(l1[0], l1[1], c, a);
        this.vert(l1[0], l1[1], c, a).vert(r0[0], r0[1], c, a).vert(r1[0], r1[1], c, a);
      }
    }
    this.used = true;
    this.dirty = true;
    return this;
  }

  /** Fills over a hectare: a sheet over the view (dimming, tint) rather than markers. */
  get big(): boolean {
    return this.area > 10000;
  }
  private area = 0;

  private vert(x: number, y: number, c: THREE.Color, a: number): this {
    this.pos.push(x, 0, y);
    this.col.push(c.r, c.g, c.b, a);
    return this;
  }

  protected dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  sync(alpha: number, order: number): void {
    if (this.dirty) {
      this.dirty = false;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 4));
      this.mesh.geometry.dispose();
      this.mesh.geometry = g;
    }
    const m = this.mesh.material;
    m.opacity = alpha * this.alpha;
    const ground = this.kind === 'ground';
    m.depthTest = ground;
    this.mesh.renderOrder = (ground ? 0 : this.kind === 'debug' ? 3000 : 2000) + order + this.zIndex;
    // (lifted once: pens inside a node are lifted by the node's own height)
    if (!this.parentNode || this.parentNode.parentNode === null) this.obj.position.y = ground ? LIFT : 0.3;
  }
}

// --- geometry ----------------------------------------------------------------------------------

/** Builds a non-indexed coloured triangle soup (one draw call, flat-shaded). */
export class Geo {
  pos: number[] = [];
  col: number[] = [];

  get count(): number {
    return this.pos.length / 3;
  }

  tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, c: THREE.Color): void {
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    for (let i = 0; i < 3; i++) this.col.push(c.r, c.g, c.b);
  }

  /** A flat polygon (map coordinates) at height h, or at heights from `hAt`. */
  flat(pts: number[], h: number, c: THREE.Color, hAt?: (x: number, y: number) => number): void {
    if (pts.length < 6) return;
    const idx = earcut(pts);
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 2, b = idx[i + 1] * 2, d = idx[i + 2] * 2;
      const H = (k: number) => (hAt ? hAt(pts[k], pts[k + 1]) : h);
      this.tri(pts[a], H(a), pts[a + 1], pts[b], H(b), pts[b + 1], pts[d], H(d), pts[d + 1], c);
    }
  }

  /** A vertical wall face from (ax, ay) to (bx, by), heights z0..z1. */
  wall(ax: number, ay: number, bx: number, by: number, z0: number, z1: number, c: THREE.Color): void {
    this.tri(ax, z0, ay, bx, z0, by, bx, z1, by, c);
    this.tri(ax, z0, ay, bx, z1, by, ax, z1, ay, c);
  }

  /** A polygon raised into a prism from z0 to z1. */
  prism(pts: number[], z0: number, z1: number, top: THREE.Color, side: THREE.Color = top): void {
    const n = pts.length / 2;
    const sc = side.clone();
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.wall(pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1], z0, z1, sc);
    }
    this.flat(pts, z1, top);
  }

  /** A box centred at (x, y), `w` along the heading r, `d` across, from z0 up by h. */
  box(x: number, y: number, w: number, d: number, z0: number, h: number, r: number, c: THREE.Color): void {
    const cs = Math.cos(r), sn = Math.sin(r);
    const pts: number[] = [];
    for (const [u, v] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]) pts.push(x + u * cs - v * sn, y + u * sn + v * cs);
    this.prism(pts, z0, z0 + h, c);
  }

  /** An upright n-sided column (trunks, poles). */
  column(x: number, y: number, r: number, z0: number, h: number, c: THREE.Color, n = 6): void {
    const pts: number[] = [];
    for (let i = 0; i < n; i++) pts.push(x + Math.cos((i / n) * Math.PI * 2) * r, y + Math.sin((i / n) * Math.PI * 2) * r);
    this.prism(pts, z0, z0 + h, c);
  }

  /** A faceted blob (tree crowns, bushes): an octahedron squashed to height h. */
  blob(x: number, y: number, r: number, z0: number, h: number, c: THREE.Color): void {
    const n = 6;
    const zt = z0 + h, zm = z0 + h * 0.45;
    const ring: [number, number][] = [];
    for (let i = 0; i < n; i++) ring.push([x + Math.cos((i / n) * Math.PI * 2 + 0.3) * r, y + Math.sin((i / n) * Math.PI * 2 + 0.3) * r]);
    const dark = c.clone().multiplyScalar(0.82);
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n];
      this.tri(a[0], zm, a[1], b[0], zm, b[1], x, zt, y, i % 2 ? c : dark);
      this.tri(a[0], zm, a[1], x, z0, y, b[0], zm, b[1], dark);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    return g;
  }
}
