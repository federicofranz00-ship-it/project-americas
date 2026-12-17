import { World, Box, Chain, Circle, Polygon, type Body, type Fixture } from 'planck';
import earcut from 'earcut';
import type { Pen } from '../render/api';

/** Collision categories (bit flags). Extend as systems are added. */
export const CAT = {
  STATIC: 0x0001,
  CHARACTER: 0x0002,
  PROP: 0x0004,
  VEHICLE: 0x0008,
  SENSOR: 0x0010,
  /** Door leaves: hit everything except the static walls they hang in. */
  DOOR: 0x0020,
  /** Deck and ramp railings: only bodies on the upper level hit them. */
  RAIL: 0x0040,
  /** Any body on the upper level (elevated decks); hits only RAIL and other UP bodies. */
  UP: 0x0080,
} as const;

const levelFilter = new WeakMap<Fixture, [number, number]>();

/**
 * Moves a dynamic body between the ground (0) and the deck (1). On the deck it collides only with
 * railings and other deck bodies; back on the ground its own filter is restored.
 */
export function setBodyLevel(b: Body, level: 0 | 1): void {
  for (let f = b.getFixtureList(); f; f = f.getNext()) {
    let orig = levelFilter.get(f);
    if (!orig) levelFilter.set(f, (orig = [f.getFilterCategoryBits(), f.getFilterMaskBits()]));
    if (f.isSensor()) continue;
    const [cat, mask] = level ? [CAT.UP, CAT.UP | CAT.RAIL] : orig;
    if (f.getFilterCategoryBits() !== cat || f.getFilterMaskBits() !== mask) f.setFilterData({ groupIndex: f.getFilterGroupIndex(), categoryBits: cat, maskBits: mask });
  }
}

export interface BodyOpts {
  x: number;
  y: number;
  angle?: number;
  linearDamping?: number;
  angularDamping?: number;
  fixedRotation?: boolean;
  bullet?: boolean;
  density?: number;
  friction?: number;
  restitution?: number;
  category?: number;
  mask?: number;
  userData?: unknown;
}

/** Thin wrapper over a zero-gravity planck world (top-down view). */
export class Physics {
  readonly world = new World({ gravity: { x: 0, y: 0 } });
  velocityIterations = 8;
  positionIterations = 3;

  step(dt: number): void {
    this.world.step(dt, this.velocityIterations, this.positionIterations);
  }

  staticBox(x: number, y: number, w: number, h: number, angle = 0, userData?: unknown): Body {
    const b = this.world.createBody({ type: 'static', position: { x, y }, angle, userData });
    b.createFixture({
      shape: new Box(w / 2, h / 2),
      friction: 0.6,
      filterCategoryBits: CAT.STATIC,
    });
    return b;
  }

  /** Static body from a polygon in world meters (any simple polygon; concave ones are triangulated). */
  staticPolygon(pts: [number, number][], userData?: unknown): Body {
    // Body sits at the centroid (so debug drawing and queries can cull by position).
    let cx = 0, cy = 0;
    for (const [x, y] of pts) {
      cx += x / pts.length;
      cy += y / pts.length;
    }
    const b = this.world.createBody({ type: 'static', position: { x: cx, y: cy }, userData });
    const fix = (verts: [number, number][]) =>
      b.createFixture({
        shape: new Polygon(verts.map(([x, y]) => ({ x: x - cx, y: y - cy }))),
        friction: 0.6,
        filterCategoryBits: CAT.STATIC,
      });
    if (pts.length <= 8 && isConvex(pts)) fix(pts);
    else {
      const idx = earcut(pts.flat());
      for (let i = 0; i < idx.length; i += 3) {
        const tri: [number, number][] = [pts[idx[i]], pts[idx[i + 1]], pts[idx[i + 2]]];
        if (Math.abs(polyArea2(tri)) > 1e-3) fix(tri);
      }
    }
    return b;
  }

  /**
   * Static polyline (or closed loop) wall. Railings pass CAT.RAIL with mask CAT.UP so only deck
   * bodies hit them; ground walls use the defaults.
   */
  staticChain(pts: [number, number][], loop = false, category: number = CAT.STATIC, mask = 0xffff, userData?: unknown): Body | null {
    const clean: [number, number][] = [];
    for (const p of pts) {
      const q = clean[clean.length - 1];
      if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.08) clean.push(p);
    }
    if (loop && clean.length > 2) {
      const a = clean[0], z = clean[clean.length - 1];
      if (Math.hypot(a[0] - z[0], a[1] - z[1]) < 0.08) clean.pop();
    }
    if (clean.length < (loop ? 3 : 2)) return null;
    const [cx, cy] = clean[0];
    const b = this.world.createBody({ type: 'static', position: { x: cx, y: cy }, userData });
    b.createFixture({
      shape: new Chain(clean.map(([x, y]) => ({ x: x - cx, y: y - cy })), loop),
      friction: 0.5,
      filterCategoryBits: category,
      filterMaskBits: mask,
    });
    return b;
  }

  /** One static body holding several open chains (null if none is long enough). */
  staticChains(runs: [number, number][][], category: number = CAT.STATIC, mask = 0xffff, userData?: unknown): Body | null {
    const clean = runs
      .map((pts) => pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 0.08))
      .filter((r) => r.length >= 2);
    if (!clean.length) return null;
    const [cx, cy] = clean[0][0];
    const b = this.world.createBody({ type: 'static', position: { x: cx, y: cy }, userData });
    for (const r of clean)
      b.createFixture({ shape: new Chain(r.map(([x, y]) => ({ x: x - cx, y: y - cy })), false), friction: 0.5, filterCategoryBits: category, filterMaskBits: mask });
    return b;
  }

  staticCircle(x: number, y: number, r: number, userData?: unknown): Body {
    const b = this.world.createBody({ type: 'static', position: { x, y }, userData });
    b.createFixture({ shape: new Circle(r), friction: 0.6, filterCategoryBits: CAT.STATIC });
    return b;
  }

  dynamicBox(w: number, h: number, o: BodyOpts): Body {
    const b = this.createDynamic(o);
    b.createFixture({
      shape: new Box(w / 2, h / 2),
      density: o.density ?? 1,
      friction: o.friction ?? 0.4,
      restitution: o.restitution ?? 0.1,
      filterCategoryBits: o.category ?? CAT.PROP,
      filterMaskBits: o.mask ?? 0xffff,
    });
    return b;
  }

  dynamicCircle(r: number, o: BodyOpts): Body {
    const b = this.createDynamic(o);
    b.createFixture({
      shape: new Circle(r),
      density: o.density ?? 1,
      friction: o.friction ?? 0.3,
      restitution: o.restitution ?? 0.1,
      filterCategoryBits: o.category ?? CAT.PROP,
      filterMaskBits: o.mask ?? 0xffff,
    });
    return b;
  }

  private createDynamic(o: BodyOpts): Body {
    return this.world.createBody({
      type: 'dynamic',
      position: { x: o.x, y: o.y },
      angle: o.angle ?? 0,
      linearDamping: o.linearDamping ?? 0,
      angularDamping: o.angularDamping ?? 0,
      fixedRotation: o.fixedRotation ?? false,
      bullet: o.bullet ?? false,
      userData: o.userData,
    });
  }

  remove(b: Body): void {
    this.world.destroyBody(b);
  }

  bodyCount(): number {
    return this.world.getBodyCount();
  }
}

function polyArea2(p: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const j = (i + 1) % p.length;
    a += p[i][0] * p[j][1] - p[j][0] * p[i][1];
  }
  return a;
}

function isConvex(p: [number, number][]): boolean {
  let sign = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], c = p[(i + 2) % p.length];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cr) < 1e-9) continue;
    if (sign === 0) sign = Math.sign(cr);
    else if (Math.sign(cr) !== sign) return false;
  }
  return true;
}

/** Draws every fixture as an outline. Lives inside the scaled world container (meters). */
export class PhysicsDebugDraw {
  constructor(
    private physics: Physics,
    readonly g: Pen,
  ) {
    this.g.visible = false;
  }

  draw(pxPerMeter: number, view?: { x0: number; y0: number; x1: number; y1: number }): void {
    const g = this.g;
    g.clear();
    if (!g.visible) return;
    const lw = 1.5 / pxPerMeter;
    for (let b = this.physics.world.getBodyList(); b; b = b.getNext()) {
      const p = b.getPosition();
      if (view && (p.x < view.x0 - 10 || p.x > view.x1 + 10 || p.y < view.y0 - 10 || p.y > view.y1 + 10))
        continue;
      const color = b.isStatic() ? 0x55ff88 : b.isAwake() ? 0xff66cc : 0x8888aa;
      for (let f: Fixture | null = b.getFixtureList(); f; f = f.getNext()) {
        const shape = f.getShape();
        if (shape.getType() === 'circle') {
          const c = shape as Circle;
          const center = b.getWorldPoint(c.getCenter());
          const r = c.getRadius();
          g.circle(center.x, center.y, r).stroke({ width: lw, color });
          const a = b.getAngle();
          g.moveTo(center.x, center.y)
            .lineTo(center.x + Math.cos(a) * r, center.y + Math.sin(a) * r)
            .stroke({ width: lw, color });
        } else if (shape.getType() === 'polygon') {
          const poly = shape as Polygon;
          const verts = poly.m_vertices;
          const pts: number[] = [];
          for (let i = 0; i < verts.length; i++) {
            const v = b.getWorldPoint(verts[i]);
            pts.push(v.x, v.y);
          }
          g.poly(pts, true).stroke({ width: lw, color });
        }
      }
      // body origin
      g.circle(p.x, p.y, 2.5 / pxPerMeter).fill(0xffffff);
    }
  }
}
