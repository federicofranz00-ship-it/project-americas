/**
 * A building's interior drawn in 2D (moved out of interior/instance.ts in phase 2): floors with their
 * materials, furniture art (or vector stand-ins), stairs, walls, windows, light pools, ceiling fans and
 * TV glows, plus the door leaves and garage doors. The game places the doors; everything else is in
 * the building's local frame.
 */
import { Container, Graphics, Matrix, Sprite, Texture } from 'pixi.js';
import type { Building, Vec } from '../../map/types';
import type { MapArt } from './map/art';
import { add, hashStr, mul, norm, right, rng, sub } from '../../map/geom';
import { WALL_EXT, WALL_INT, type FloorMat, type FloorPlan, type R } from '../../interior/plan';
import { ENTRY, LANDING, stairGeo, stairPoint } from '../../interior/stairs';
import { spec, type ItemType } from '../../interior/furniture';
import type { Drawable, InteriorView, Node } from '../api';

const FLOOR_COLOR: Record<FloorMat, number> = {
  wood: 0xb08a5e, tile: 0xd9d6cc, carpet: 0x7d8799, linoleum: 0xcfc8b4, concrete: 0x9c9c97, bath: 0xc4dbe2, checker: 0xe6e2d8, roof: 0x6d6f73,
};
/** Meters per texture repeat; matches post.tileMeters in assets/prompts/interiors.json. */
const TILE_M: Record<FloorMat, number> = { wood: 2.5, tile: 2.4, carpet: 2, linoleum: 3, concrete: 4, bath: 2, checker: 3, roof: 4 };
const WALL_COLOR = 0x2b2d33;

/**
 * Each building its own look: floor variants (`tex_floor_<mat>_<variant>` where the art exists),
 * plaster colour of the walls, the colour of its upholstery, and the colour of its lights.
 */
interface Style {
  floor: Partial<Record<FloorMat, string>>;
  wall: number;
  fabric: number;
  light: number;
  lightA: number;
  seed: number;
}
const FLOOR_VARIANTS: Record<FloorMat, string[]> = {
  wood: ['', 'dark', 'herring', 'white'],
  tile: ['', 'terracotta', 'marble', 'terrazzo', 'cuban'],
  carpet: ['', 'beige', 'hotel', 'office'],
  linoleum: ['', 'vinyl'],
  concrete: ['', 'epoxy'],
  bath: ['', 'mosaic'],
  checker: [''],
  roof: [''],
};
/** Business floors: what suits each trade (houses pick from everything). */
const TRADE_FLOORS: Partial<Record<Building['type'], Partial<Record<FloorMat, string[]>>>> = {
  restaurant: { tile: ['terracotta', 'cuban', 'terrazzo', ''], wood: ['dark', 'herring', ''] },
  bar: { wood: ['dark', ''], tile: ['cuban', 'terracotta'] },
  nightclub: { wood: ['dark'], tile: ['terrazzo', 'marble'] },
  office: { carpet: ['office', ''], tile: ['marble', 'terrazzo'] },
  bank: { tile: ['marble'], carpet: ['office'] },
  jewelry: { tile: ['marble'], linoleum: [''] },
  hotel: { carpet: ['hotel', 'beige'], tile: ['marble', 'terrazzo'] },
  motel: { carpet: ['', 'beige'], tile: ['terracotta', ''] },
  mall: { tile: ['terrazzo', 'marble'] },
  clinic: { linoleum: ['vinyl', ''] },
  pharmacy: { linoleum: ['vinyl', ''] },
  store: { linoleum: ['vinyl', ''] },
  minimarket: { linoleum: ['vinyl', ''] },
  gas_store: { linoleum: ['vinyl', ''] },
  electronics: { linoleum: ['vinyl'], tile: ['marble'] },
  gym: { concrete: ['epoxy'] },
  garage: { concrete: ['epoxy', ''] },
  workshop: { concrete: ['epoxy', ''] },
  barber: { tile: ['cuban', 'terrazzo'], linoleum: [''] },
  fastfood: { tile: ['terrazzo', ''], linoleum: ['vinyl'] },
};
const HOME_WALLS = [0xebe5d9, 0xe6dac4, 0xd8e2d2, 0xead7ca, 0xd5e0e8, 0xebdfb8, 0xe2d3e3, 0xf0ece4];
const WORK_WALLS = [0xdedcd6, 0xd2d6d9, 0xe4ded1, 0xd9d4ca];
const FABRICS = [0x8fa3c4, 0xc49a86, 0x9ab88f, 0xe2d4b4, 0x8a8a96, 0xbc94b0, 0x7fb0bc, 0xe8c27a, 0xffffff, 0xffffff];

function styleOf(b: Building): Style {
  const seed = hashStr(b.id + ':style');
  const r = rng(seed);
  const pick = <T,>(l: T[]) => l[Math.floor(r() * l.length)];
  const home = b.type === 'house' || b.type === 'apartment';
  const trade = TRADE_FLOORS[b.type] ?? {};
  const floor: Style['floor'] = {};
  for (const m of Object.keys(FLOOR_VARIANTS) as FloorMat[]) floor[m] = pick(trade[m] ?? (home ? FLOOR_VARIANTS[m] : [''].concat(FLOOR_VARIANTS[m].slice(1, 2))));
  const night = b.type === 'bar' || b.type === 'nightclub';
  const cool = !home && !night && b.type !== 'restaurant' && b.type !== 'hotel' && b.type !== 'motel';
  return {
    floor,
    wall: home || b.type === 'hotel' || b.type === 'restaurant' ? pick(HOME_WALLS) : pick(WORK_WALLS),
    fabric: pick(FABRICS),
    light: night ? pick([0xff9a5a, 0xb07aff, 0xff6aa0]) : cool ? 0xeaf4ff : pick([0xffe2b0, 0xffd89a, 0xfff0d0]),
    lightA: night ? 0.16 : cool ? 0.07 : 0.1,
    seed,
  };
}

const darker = (c: number, k: number) => (Math.round(((c >> 16) & 255) * k) << 16) | (Math.round(((c >> 8) & 255) * k) << 8) | Math.round((c & 255) * k);

let fanTex: Texture | null = null;
/** Stand-in ceiling fan (five wooden blades round a brass hub) until the art exists. */
function fanTexture(): Texture {
  if (fanTex) return fanTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.translate(64, 64);
  for (let k = 0; k < 5; k++) {
    g.save();
    g.rotate((k * Math.PI * 2) / 5);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.beginPath();
    g.ellipse(4, 34, 9, 28, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#8a6440';
    g.beginPath();
    g.ellipse(0, 32, 9, 28, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  g.fillStyle = '#c9a85a';
  g.beginPath();
  g.arc(0, 0, 11, 0, Math.PI * 2);
  g.fill();
  fanTex = Texture.from(c);
  return fanTex;
}

let lightTex: Texture | null = null;
function lightTexture(): Texture {
  if (lightTex) return lightTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  lightTex = Texture.from(c);
  return lightTex;
}


export class PixiInterior implements InteriorView {
  readonly view = new Container();
  private plan!: FloorPlan;
  private onRoof = false;
  private level = 0;
  private lights = new Container();
  /** Ceiling fans (turning) and TV glows (flickering). */
  private fans: Sprite[] = [];
  private glows: Sprite[] = [];
  private style: Style;

  constructor(
    private b: Building,
    private art: MapArt | undefined,
    /** Layer that door leaf views go in (they sort with characters). */
    private doorLayer: Container,
  ) {
    this.style = styleOf(b);
    this.view.zIndex = 35;
    this.view.visible = false;
  }

  get node(): Node {
    return this.view as unknown as Node;
  }

  draw(plan: FloorPlan, level: number, onRoof: boolean): void {
    this.clear();
    this.plan = plan;
    this.level = level;
    this.onRoof = onRoof;
    const f = plan.frame;
    this.view.position.set(f.o[0], f.o[1]);
    this.view.rotation = f.angle;
    this.drawVisuals();
  }

  clear(): void {
    for (const c of this.view.removeChildren()) c.destroy({ children: true });
    this.lights = new Container();
    this.fans = [];
    this.glows = [];
  }

  destroy(): void {
    this.clear();
    this.view.destroy();
  }

  itemSize(type: ItemType): [number, number] {
    return this.drawnSize(type);
  }

  doorLeaf(len: number, glass: boolean): Drawable {
    const view = new Graphics();
    const K = 100; // drawn at 100x for smooth small shapes
    view.rect((-len / 2) * K, -5, len * K, 10).fill(glass ? { color: 0xa8d4ec, alpha: 0.85 } : 0x8a5a34);
    view.rect((-len / 2) * K, -5, len * K, 10).stroke({ width: 2.5, color: glass ? 0x3a4048 : 0x4a2e18 });
    if (!glass) view.circle(len * K * 0.36, 0, 3.5).fill(0xd8c27a);
    view.circle((-len / 2) * K, 0, 4).fill(0x2a2a2a);
    view.scale.set(1 / K);
    view.zIndex = 9;
    this.doorLayer.addChild(view);
    return view as unknown as Drawable;
  }

  garageDoor(len: number): Drawable {
    const L = len;
    const view = new Graphics();
    const K = 100;
    view.rect((-L / 2) * K, -12, L * K, 24).fill(0x8f949b);
    for (let x = -L / 2 + 0.12; x < L / 2; x += 0.16) view.rect(x * K, -12, 3, 24).fill({ color: 0x000000, alpha: 0.22 });
    view.rect((-L / 2) * K, -12, L * K, 24).stroke({ width: 3, color: 0x3a3d44 });
    view.scale.set(1 / K);
    view.zIndex = 9;
    this.doorLayer.addChild(view);
    return view as unknown as Drawable;
  }

  setGarageOpen(d: Drawable, open: boolean): void {
    // rolled up: only the drum along the lintel shows
    d.scale.set(0.01, open ? 0.0025 : 0.01);
  }

  private drawVisuals(): void {
    const p = this.plan;
    const roof = this.onRoof;
    const floor = new Graphics();
    const deco = new Graphics();
    const items = new Container();
    const walls = new Graphics();
    if (!roof) {
      const rooms = [...p.rooms].sort((a, b) => area(b.r) - area(a.r));
      for (const r of rooms) this.drawFloor(floor, deco, r.r, r.floor, r.id);
      // thresholds under doorways
      for (const d of p.doors) {
        const dir = norm(sub(d.b, d.a));
        const n = right(dir);
        const t = d.exterior ? WALL_EXT : WALL_INT;
        const o = d.exterior ? mul(n, 0) : mul(n, -t / 2);
        const q0 = add(d.a, o), q1 = add(d.b, o);
        floor.poly([...q0, ...q1, ...add(q1, mul(n, t)), ...add(q0, mul(n, t))]).fill(0x6b6156);
      }
      const order = [...p.items].sort((a, b) => (spec(a.type).floor ? -1 : 0) - (spec(b.type).floor ? -1 : 0) || (spec(a.type).z ?? 0) - (spec(b.type).z ?? 0));
      order.forEach((it, i) => {
        const s = spec(it.type);
        if (s.hidden || s.overhead) return;
        items.addChild(this.itemView(it.type, it.c, it.rot, i, it.room));
        // a television throws a flickering blue light into the room
        if (it.type === 'tv_stand' || it.type === 'tv_wall') {
          const a = (it.rot * Math.PI) / 2;
          const g = new Sprite(lightTexture());
          g.anchor.set(0.5);
          g.position.set(it.c[0] - Math.sin(a) * 1.4, it.c[1] + Math.cos(a) * 1.4);
          g.width = g.height = 3.4;
          g.tint = 0x8fbcff;
          g.blendMode = 'add';
          g.alpha = 0;
          this.glows.push(g);
        }
      });
    }
    for (const s of p.stairs) this.drawStairs(deco, s.r, s.kind, roof);
    // walls
    for (const s of p.walls) {
      const d = norm(sub(s.b, s.a));
      const n = right(d);
      if (s.exterior) {
        const q = [s.a, s.b, add(s.b, mul(n, WALL_EXT)), add(s.a, mul(n, WALL_EXT))];
        walls.poly(q.flat()).fill(roof ? 0x8a8c92 : WALL_COLOR);
        // the plaster face on the inside, the outer skin dark
        if (!roof) walls.poly([...s.a, ...s.b, ...add(s.b, mul(n, 0.09)), ...add(s.a, mul(n, 0.09))]).fill(this.style.wall);
      } else {
        const a = add(s.a, mul(d, -WALL_INT / 2)), b = add(s.b, mul(d, WALL_INT / 2));
        const h = mul(n, WALL_INT / 2);
        walls.poly([...sub(a, h), ...sub(b, h), ...add(b, h), ...add(a, h)]).fill(this.style.wall).stroke({ width: 0.025, color: darker(this.style.wall, 0.55), alignment: 1 });
      }
    }
    for (const w of p.windows) {
      const d = norm(sub(w.b, w.a));
      const n = right(d);
      const q = [add(w.a, mul(n, 0.06)), add(w.b, mul(n, 0.06)), add(w.b, mul(n, WALL_EXT - 0.06)), add(w.a, mul(n, WALL_EXT - 0.06))];
      walls.poly(q.flat()).fill({ color: 0x9fd0ea, alpha: 0.9 });
      const m0 = add(w.a, mul(n, WALL_EXT / 2)), m1 = add(w.b, mul(n, WALL_EXT / 2));
      walls.moveTo(m0[0], m0[1]).lineTo(m1[0], m1[1]).stroke({ width: 0.03, color: 0xe8f6ff });
    }
    // lights: warm additive pools
    const tex = lightTexture();
    for (const l of p.lights) {
      const s = new Sprite(tex);
      s.anchor.set(0.5);
      s.position.set(l[0], l[1]);
      s.width = s.height = 7.5;
      s.tint = this.style.light;
      s.alpha = this.style.lightA;
      s.blendMode = 'add';
      this.lights.addChild(s);
    }
    for (const g of this.glows) this.lights.addChild(g);
    // ceiling fans over everything (the ceiling itself is cut away)
    const overhead = new Container();
    if (!roof)
      for (const it of p.items) {
        if (!spec(it.type).overhead) continue;
        const tex = this.art?.sprite(`int_${it.type}`) ?? fanTexture();
        const s = new Sprite(tex);
        s.anchor.set(0.5);
        s.position.set(it.c[0], it.c[1]);
        s.scale.set(spec(it.type).w / Math.max(tex.width, tex.height));
        s.alpha = 0.9;
        s.rotation = Math.random() * 6.28;
        this.fans.push(s);
        overhead.addChild(s);
      }
    this.view.addChild(floor, deco, items, walls, this.lights, overhead);
  }

  /** Flats in one block each have their own tenant: floors and upholstery differ room by room. */
  private get perRoom(): boolean {
    return this.b.type === 'apartment';
  }

  private drawFloor(g: Graphics, deco: Graphics, r: R, mat: FloorMat, room = 0): void {
    const [x0, y0, x1, y1] = r;
    const vs = FLOOR_VARIANTS[mat];
    const v = this.perRoom ? vs[Math.floor(rng(this.style.seed + room * 977)() * vs.length)] : this.style.floor[mat];
    const tex = (v && this.art?.texture(`tex_floor_${mat}_${v}`)) || this.art?.texture(`tex_floor_${mat}`);
    if (tex) {
      const m = TILE_M[mat];
      g.rect(x0, y0, x1 - x0, y1 - y0).fill({ texture: tex, textureSpace: 'global', matrix: new Matrix().scale(m / tex.width, m / tex.height) });
      return;
    }
    g.rect(x0, y0, x1 - x0, y1 - y0).fill(FLOOR_COLOR[mat]);
    // procedural fallbacks so floors read as wood / tile / checker without the art
    if (mat === 'wood') {
      for (let y = y0 + 0.18; y < y1; y += 0.18) deco.moveTo(x0, y).lineTo(x1, y);
      deco.stroke({ width: 0.012, color: 0x000000, alpha: 0.18 });
    } else if (mat === 'tile' || mat === 'bath') {
      const s = mat === 'tile' ? 0.5 : 0.3;
      for (let x = x0 + s; x < x1; x += s) deco.moveTo(x, y0).lineTo(x, y1);
      for (let y = y0 + s; y < y1; y += s) deco.moveTo(x0, y).lineTo(x1, y);
      deco.stroke({ width: 0.015, color: 0xffffff, alpha: 0.5 });
    } else if (mat === 'checker') {
      const s = 0.5;
      for (let x = x0, i = 0; x < x1 - 1e-3; x += s, i++)
        for (let y = y0, j = 0; y < y1 - 1e-3; y += s, j++) if ((i + j) % 2) deco.rect(x, y, Math.min(s, x1 - x), Math.min(s, y1 - y));
      deco.fill({ color: 0x2b2d33, alpha: 0.22 });
    } else if (mat === 'concrete') {
      for (let x = x0 + 3; x < x1; x += 3) deco.moveTo(x, y0).lineTo(x, y1);
      for (let y = y0 + 3; y < y1; y += 3) deco.moveTo(x0, y).lineTo(x1, y);
      deco.stroke({ width: 0.02, color: 0x000000, alpha: 0.12 });
    }
  }

  private drawStairs(g: Graphics, r: R, kind: 'stairs' | 'elevator', roof: boolean): void {
    const [x0, y0, x1, y1] = r;
    const w = x1 - x0, h = y1 - y0;
    if (kind === 'elevator') {
      g.rect(x0 + 0.2, y0 + 0.2, w - 0.4, h - 0.4).fill(0x8c939b).stroke({ width: 0.05, color: 0x4a4f57 });
      g.moveTo(x0 + w / 2, y0 + 0.2).lineTo(x0 + w / 2, y1 - 0.2).stroke({ width: 0.04, color: 0x4a4f57 });
      return;
    }
    if (roof) {
      // roof access hatch
      const c: Vec = [x0 + w / 2, y0 + h / 2];
      g.rect(c[0] - 0.6, c[1] - 0.6, 1.2, 1.2).fill(0x3b3d42).stroke({ width: 0.06, color: 0x9a9da3 });
      for (let k = -0.4; k <= 0.41; k += 0.2) g.moveTo(c[0] - 0.35, c[1] + k).lineTo(c[0] + 0.35, c[1] + k);
      g.stroke({ width: 0.05, color: 0xb8bcc2 });
      return;
    }
    // two flights split by a handrail, a landing at the far end: lane 0 climbs (lighter toward
    // the top), lane 1 goes down (darker toward the bottom); chevrons point up the climb
    const geo = stairGeo(r);
    const up = this.level < this.plan.levels, down = this.level > 0;
    // local rect from run (a0..a1) x across (c0..c1) fractions
    const rr = (a0: number, a1: number, c0: number, c1: number) => {
      const A0 = a0 * geo.len, A1 = a1 * geo.len, C0 = c0 * geo.wid, C1 = c1 * geo.wid;
      return geo.along ? [x0 + A0, y0 + C0, A1 - A0, C1 - C0] : [x0 + C0, y0 + A0, C1 - C0, A1 - A0];
    };
    const n = Math.max(4, Math.round((geo.len * (LANDING - ENTRY)) / 0.28));
    for (const lane of [0, 1] as const) {
      const open = lane === 0 ? up : down;
      const c0 = lane === 0 ? 0.04 : 0.52, c1 = lane === 0 ? 0.48 : 0.96;
      if (!open) {
        const [a, b, cw, ch] = rr(ENTRY, LANDING, c0, c1);
        g.rect(a, b, cw, ch).fill(0x3a3631);
        continue;
      }
      for (let i = 0; i < n; i++) {
        const t0 = ENTRY + (i / n) * (LANDING - ENTRY), t1 = ENTRY + ((i + 1) / n) * (LANDING - ENTRY);
        const k = lane === 0 ? i / n : 1 - i / n;
        const shade = 0x7e786e + Math.floor(k * 0x2a) * 0x010101;
        const [a, b, cw, ch] = rr(t0, t1 - 0.012, c0, c1);
        g.rect(a, b, cw, ch).fill(shade);
      }
      // chevrons pointing the way up
      for (const tm of [0.36, 0.58]) {
        const dirUp = lane === 0 ? 1 : -1;
        const p = stairPoint(r, tm, lane), q = stairPoint(r, tm + 0.07 * dirUp, lane);
        const side = geo.wid * 0.12;
        const [ox, oy] = geo.along ? [0, side] : [side, 0];
        g.moveTo(p[0] - ox, p[1] - oy).lineTo(q[0], q[1]).lineTo(p[0] + ox, p[1] + oy);
      }
      g.stroke({ width: 0.05, color: 0xe8e2d4, alpha: 0.7 });
    }
    // the landings
    const [la, lb, lw, lh] = rr(LANDING, 1, 0.04, 0.96);
    g.rect(la, lb, lw, lh).fill(0xa49e92);
    const [ea, eb, ew, eh] = rr(0, ENTRY - 0.012, 0.04, 0.96);
    g.rect(ea, eb, ew, eh).fill(0xa49e92);
    // handrail
    const h0 = stairPoint(r, ENTRY, -1), h1 = stairPoint(r, LANDING, -1);
    g.moveTo(h0[0], h0[1]).lineTo(h1[0], h1[1]).stroke({ width: 0.07, color: 0x4a4038 });
  }

  /** Size an item is drawn at (meters, across x front-to-back). */
  private drawnSize(type: ItemType): [number, number] {
    const s = spec(type);
    const tex = s.hidden ? undefined : this.art?.sprite(`int_${type}`);
    if (!tex) return [s.w, s.d];
    const k = Math.min(s.w / tex.width, s.d / tex.height);
    return [tex.width * k, tex.height * k];
  }

  private itemView(type: ItemType, c: Vec, rot: number, i = 0, room = 0): Container {
    const s = spec(type);
    // a second design of the same piece, where there is one: half the buildings use it
    const alt = this.art?.sprite(`int_${type}_b`);
    const useAlt = !!alt && rng(this.style.seed + i * 7919 + hashStr(type))() < 0.5;
    const tex = useAlt ? alt : this.art?.sprite(`int_${type}`);
    let node: Container;
    if (tex) {
      const sp = new Sprite(tex);
      sp.anchor.set(0.5);
      // fill the item's footprint, stretching the painting a little at most
      const sx = s.w / tex.width, sy = s.d / tex.height, k = Math.min(sx, sy);
      sp.scale.set(Math.min(sx, k * 1.35), Math.min(sy, k * 1.35));
      if (s.fabric && !useAlt) sp.tint = this.perRoom ? FABRICS[Math.floor(rng(this.style.seed + room * 131)() * FABRICS.length)] : this.style.fabric;
      node = sp;
    } else {
      const g = new Graphics();
      drawItem(g, type, s.w * 100, s.d * 100, s.color);
      g.scale.set(0.01);
      node = g;
    }
    node.position.set(c[0], c[1]);
    node.rotation = (rot * Math.PI) / 2;
    return node;
  }

  /** Light/fade state for this frame (k = how "inside" the player is). */
  show(k: number): void {
    this.view.visible = k > 0.01;
    this.view.alpha = this.onRoof ? 1 : Math.min(1, k * 1.2);
    if (!this.view.visible) return;
    const t = performance.now() / 1000;
    for (let i = 0; i < this.fans.length; i++) this.fans[i].rotation = t * (2.4 + (i % 3) * 0.3) + i;
    for (let i = 0; i < this.glows.length; i++) {
      const f = Math.sin(t * 7.3 + i * 3) * 0.5 + Math.sin(t * 2.1 + i) * 0.35 + Math.sin(t * 13.7) * 0.15;
      this.glows[i].alpha = 0.07 + f * 0.035;
    }
  }
}

const area = (r: R) => (r[2] - r[0]) * (r[3] - r[1]);

const shade = (c: number, k: number) => {
  const r = Math.min(255, ((c >> 16) & 255) * k), g = Math.min(255, ((c >> 8) & 255) * k), b = Math.min(255, (c & 255) * k);
  return (r << 16) | (g << 8) | b;
};

/**
 * Vector stand-in for an item sprite, in centimetres, centred, back edge at -y, front toward +y.
 * Used until the `int_<type>` art exists.
 */
function drawItem(g: Graphics, type: ItemType, w: number, d: number, col: number): void {
  const x0 = -w / 2, y0 = -d / 2;
  const dark = shade(col, 0.7), light = shade(col, 1.18);
  const outline = { width: 2, color: 0x000000, alpha: 0.35 };
  const body = (r = 6) => g.roundRect(x0, y0, w, d, r).fill(col).stroke(outline);
  switch (type) {
    case 'sofa':
    case 'armchair':
      body(10);
      g.roundRect(x0 + 4, y0 + 4, w - 8, 22, 8).fill(dark);
      g.roundRect(x0 + 4, y0 + 4, 16, d - 8, 8).fill(dark);
      g.roundRect(x0 + w - 20, y0 + 4, 16, d - 8, 8).fill(dark);
      if (type === 'sofa') g.moveTo(0, y0 + 26).lineTo(0, y0 + d - 6).stroke({ width: 2, color: dark });
      break;
    case 'bed_double':
    case 'bed_single':
    case 'exam_bed': {
      g.roundRect(x0, y0, w, d, 6).fill(0x6a4a2a).stroke(outline);
      g.roundRect(x0 + 5, y0 + 5, w - 10, d - 10, 5).fill(0xf2f0ea);
      const np = type === 'bed_double' ? 2 : 1;
      for (let i = 0; i < np; i++) g.roundRect(x0 + 10 + ((w - 20) / np) * i, y0 + 10, (w - 20) / np - 6, 30, 8).fill(0xffffff).stroke({ width: 1.5, color: 0xcfcac0 });
      if (type !== 'exam_bed') g.roundRect(x0 + 5, y0 + d * 0.38, w - 10, d * 0.62 - 5, 5).fill(col === 0xd8d2c4 ? 0x5a7aa8 : 0x7a9a6a);
      break;
    }
    case 'coffee_table':
    case 'nightstand':
      body(5);
      g.roundRect(x0 + 6, y0 + 6, w - 12, d - 12, 4).fill(light);
      break;
    case 'dining_set':
    case 'table_4':
    case 'meeting_table': {
      const tw = w * 0.62, td = d * (type === 'meeting_table' ? 0.55 : 0.62);
      const n = type === 'meeting_table' ? 4 : 2;
      for (let i = 0; i < n; i++) {
        const cx = -tw / 2 + (tw / n) * (i + 0.5);
        for (const sy of [-1, 1]) g.roundRect(cx - 20, sy * (td / 2 + 12) - 20, 40, 40, 8).fill(0x4a3a2a);
      }
      if (type !== 'meeting_table') for (const sx of [-1, 1]) g.roundRect(sx * (tw / 2 + 12) - 20, -20, 40, 40, 8).fill(0x4a3a2a);
      g.roundRect(-tw / 2, -td / 2, tw, td, 8).fill(col).stroke(outline);
      break;
    }
    case 'tv_stand':
      body(3);
      g.rect(x0 + 10, y0 + d * 0.15, w - 20, 8).fill(0x101014);
      break;
    case 'rug':
      g.roundRect(x0, y0, w, d, 4).fill({ color: col, alpha: 0.9 });
      g.roundRect(x0 + 12, y0 + 12, w - 24, d - 24, 4).stroke({ width: 4, color: 0xe8d6b0, alpha: 0.7 });
      break;
    case 'plant':
      g.circle(0, 0, w * 0.32).fill(0x8a5a3a);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        g.ellipse(Math.cos(a) * w * 0.22, Math.sin(a) * w * 0.22, w * 0.2, w * 0.12).fill(i % 2 ? 0x3f7a3a : 0x2f6a2a);
      }
      g.circle(0, 0, w * 0.14).fill(0x4f8a3a);
      break;
    case 'bookshelf':
    case 'wall_shelf':
    case 'shelf_gondola':
    case 'gun_rack':
    case 'pallet_rack': {
      body(2);
      const rows = type === 'shelf_gondola' ? 2 : 1;
      const palette = type === 'gun_rack' ? [0x1c1c1e, 0x3a3a3c] : type === 'pallet_rack' ? [0xa88a5a, 0x9a7a4a, 0x7a6a8a] : [0xd44a3a, 0x3a7ad4, 0xe8c24a, 0x4ab86a, 0xe87a3a, 0xf2f2f2];
      const rowD = (d - 8) / rows;
      let k = 0;
      for (let r = 0; r < rows; r++)
        for (let x = x0 + 5; x < x0 + w - 10; x += type === 'gun_rack' ? 18 : 12) {
          const c = palette[(k++ * 7 + r * 3) % palette.length];
          if (type === 'gun_rack') g.roundRect(x, y0 + 4, 6, d - 8, 3).fill(c);
          else g.rect(x, y0 + 4 + r * rowD, 9, rowD - 3).fill(c);
        }
      break;
    }
    case 'wardrobe':
    case 'dresser':
    case 'filing_cabinet':
    case 'tool_cabinet':
      body(3);
      g.moveTo(0, y0 + 4).lineTo(0, y0 + d - 4).stroke({ width: 2, color: dark });
      g.rect(x0 + 4, y0 + d - 8, w - 8, 4).fill(dark);
      break;
    case 'kitchen_counter':
    case 'store_counter':
    case 'bar_counter':
    case 'reception_desk':
    case 'prep_table':
    case 'workbench':
      body(3);
      g.rect(x0 + 3, y0 + 3, w - 6, d * 0.7).fill(light);
      if (type === 'kitchen_counter') g.roundRect(x0 + w * 0.55, y0 + 8, w * 0.3, d * 0.5, 6).fill(0xb8c0c8).stroke({ width: 1.5, color: 0x6a7078 });
      if (type === 'store_counter') g.rect(x0 + w * 0.2, y0 + 8, 30, 22).fill(0x2a2a2e);
      break;
    case 'stove':
    case 'pro_stove': {
      body(3);
      const nx = type === 'pro_stove' ? 3 : 2;
      for (let i = 0; i < nx; i++) for (let j = 0; j < 2; j++) g.circle(x0 + (w / nx) * (i + 0.5), y0 + (d / 2) * (j + 0.5) - 4, Math.min(w / nx, d / 2) * 0.32).stroke({ width: 3, color: 0x111111 });
      break;
    }
    case 'fridge':
    case 'washer':
    case 'water_cooler':
      body(5);
      if (type === 'washer') g.circle(0, 4, Math.min(w, d) * 0.3).fill(0x9fb8c8).stroke({ width: 3, color: 0x6a7078 });
      else g.moveTo(x0 + 6, y0 + d - 8).lineTo(x0 + w - 6, y0 + d - 8).stroke({ width: 2, color: 0x8a8a8a });
      if (type === 'water_cooler') g.circle(0, 0, w * 0.28).fill(0x5aa8e6);
      break;
    case 'drinks_cooler':
    case 'gun_case':
      body(3);
      g.rect(x0 + 5, y0 + 5, w - 10, d - 10).fill({ color: 0xd8f0ff, alpha: 0.8 });
      for (let x = x0 + 10; x < x0 + w - 10; x += type === 'gun_case' ? 34 : 10) g.rect(x, y0 + 10, type === 'gun_case' ? 24 : 6, d - 20).fill(type === 'gun_case' ? 0x2a2a2e : [0xd44a3a, 0x3a7ad4, 0x4ab86a, 0xe8c24a][Math.floor((x - x0) / 10) % 4]);
      break;
    case 'toilet':
      g.roundRect(x0 + 2, y0, w - 4, d * 0.3, 4).fill(col).stroke(outline);
      g.ellipse(0, y0 + d * 0.62, w * 0.42, d * 0.36).fill(col).stroke(outline);
      g.ellipse(0, y0 + d * 0.62, w * 0.26, d * 0.22).fill(0xcfe3ea);
      break;
    case 'bath_sink':
      body(6);
      g.ellipse(0, 4, w * 0.32, d * 0.3).fill(0xcfe3ea);
      break;
    case 'bathtub':
      body(18);
      g.roundRect(x0 + 8, y0 + 8, w - 16, d - 16, 16).fill(0xcfe3ea);
      break;
    case 'shower':
      g.rect(x0, y0, w, d).fill({ color: col, alpha: 0.7 }).stroke(outline);
      g.moveTo(x0, y0).lineTo(x0 + w, y0 + d).moveTo(x0 + w, y0).lineTo(x0, y0 + d).stroke({ width: 1.5, color: 0xffffff, alpha: 0.6 });
      g.circle(0, 0, 5).fill(0x5a6068);
      break;
    case 'desk_set':
      g.roundRect(x0, y0, w, d * 0.55, 4).fill(col).stroke(outline);
      g.rect(-w * 0.18, y0 + 6, w * 0.36, 8).fill(0x16161a);
      g.rect(-w * 0.16, y0 + 22, w * 0.32, 10).fill(0xdadada);
      g.circle(0, y0 + d * 0.78, d * 0.18).fill(0x2a2a2e);
      break;
    case 'waiting_chairs':
      for (let x = x0 + 4; x < x0 + w - 30; x += (w - 8) / 4) g.roundRect(x, y0 + 4, (w - 8) / 4 - 6, d - 8, 6).fill(col).stroke(outline);
      break;
    case 'safe':
      body(4);
      g.circle(0, 2, Math.min(w, d) * 0.22).fill(0x9aa0a8).stroke({ width: 3, color: 0x2a2d33 });
      break;
    case 'bar_stool':
      g.circle(0, 0, w * 0.45).fill(col).stroke(outline);
      g.circle(0, 0, w * 0.3).fill(0x8a2a2a);
      break;
    case 'pool_table':
      g.roundRect(x0, y0, w, d, 8).fill(0x5a3a22).stroke(outline);
      g.rect(x0 + 12, y0 + 12, w - 24, d - 24).fill(col);
      for (const px of [x0 + 12, x0 + w - 12]) for (const py of [y0 + 12, 0, y0 + d - 12]) g.circle(px, py, 6).fill(0x111111);
      break;
    case 'pallets':
    case 'boxes':
      body(2);
      if (type === 'boxes') {
        g.rect(x0 + 4, y0 + 4, w * 0.5, d * 0.5).fill(light).stroke(outline);
        g.rect(x0 + w * 0.45, y0 + d * 0.4, w * 0.5, d * 0.55).fill(shade(col, 0.9)).stroke(outline);
      } else for (let x = x0 + 8; x < x0 + w; x += 20) g.rect(x, y0 + 2, 10, d - 4).fill(light);
      break;
    case 'car_lift':
      g.rect(x0, y0, w, d).fill({ color: 0x000000, alpha: 0.12 });
      g.rect(x0 + w * 0.12, y0 + 10, w * 0.14, d - 20).fill(col).stroke(outline);
      g.rect(x0 + w * 0.74, y0 + 10, w * 0.14, d - 20).fill(col).stroke(outline);
      g.rect(x0, y0, w, d).stroke({ width: 6, color: 0xe8c24a, alpha: 0.8 });
      break;
    case 'floor_lamp':
      g.circle(0, 0, w * 0.48).fill({ color: 0xfff4d0, alpha: 0.25 });
      g.circle(0, 0, w * 0.34).fill(col).stroke(outline);
      g.circle(0, 0, w * 0.12).fill(0xfff8e0);
      break;
    case 'side_table':
      g.circle(0, 0, w * 0.46).fill(col).stroke(outline);
      g.circle(-w * 0.1, -w * 0.08, w * 0.12).fill(0xf2f2f2);
      break;
    case 'ottoman':
      body(14);
      g.roundRect(x0 + 8, y0 + 8, w - 16, d - 16, 10).fill(light);
      break;
    case 'kitchen_island':
      body(4);
      g.rect(x0 + 4, y0 + 4, w - 8, d - 8).fill(0xf2eee8);
      g.roundRect(x0 + w * 0.12, y0 + 10, w * 0.26, d * 0.42, 6).fill(0xb8c0c8).stroke({ width: 1.5, color: 0x6a7078 });
      for (let i = 0; i < 3; i++) g.circle(x0 + w * (0.25 + i * 0.25), y0 + d + 16, 15).fill(0x3a3a3e);
      break;
    case 'piano':
      body(3);
      g.rect(x0 + 6, y0 + d * 0.55, w - 12, d * 0.3).fill(0xf6f6f2);
      for (let x = x0 + 10; x < x0 + w - 10; x += 9) g.rect(x, y0 + d * 0.55, 4, d * 0.17).fill(0x111111);
      g.roundRect(-22, y0 + d + 6, 44, 26, 5).fill(0x2a2a2e);
      break;
    case 'aquarium':
      body(3);
      g.rect(x0 + 5, y0 + 5, w - 10, d - 10).fill(0x3a9ac8);
      for (let i = 0; i < 5; i++) g.ellipse(x0 + w * (0.15 + i * 0.17), y0 + d * (0.35 + (i % 2) * 0.3), 6, 3).fill([0xf08a3a, 0xf2e04a, 0xe85a8a][i % 3]);
      g.rect(x0 + 5, y0 + d - 12, w - 10, 6).fill(0xd8c8a0);
      break;
    case 'bar_cart':
      body(4);
      for (let i = 0; i < 4; i++) g.circle(x0 + w * (0.2 + i * 0.2), 0, 6).fill([0x6a3a2a, 0x3a6a3a, 0xd8c060, 0xeeeeee][i]);
      break;
    case 'home_desk':
      g.roundRect(x0, y0, w, d * 0.52, 4).fill(col).stroke(outline);
      g.rect(-w * 0.2, y0 + 6, w * 0.26, d * 0.22).fill(0x9aa0a8).stroke({ width: 1.5, color: 0x3a3a3e });
      g.circle(w * 0.25, y0 + d * 0.18, 8).fill(0x8a5a3a);
      g.roundRect(-d * 0.2, y0 + d * 0.6, d * 0.4, d * 0.34, 8).fill(0x3a3a40);
      break;
    case 'treadmill':
      body(6);
      g.roundRect(x0 + 10, y0 + 30, w - 20, d - 40, 4).fill(0x111114);
      g.rect(x0 + 6, y0 + 4, w - 12, 18).fill(0x5a5f66);
      break;
    case 'weight_bench':
      g.roundRect(-14, y0 + 10, 28, d - 20, 6).fill(0x8a2a2a).stroke(outline);
      g.rect(x0, y0 + 12, w, 5).fill(0x9aa0a8);
      for (const sx of [-1, 1]) g.roundRect(sx * (w / 2 - 10) - 8, y0, 16, 30, 3).fill(0x1a1a1e);
      break;
    case 'toy_box':
      body(4);
      g.circle(x0 + w * 0.3, 0, 8).fill(0xf2e04a);
      g.rect(x0 + w * 0.55, -8, 16, 16).fill(0x3a8ad8);
      break;
    case 'play_mat':
      g.roundRect(x0, y0, w, d, 10).fill({ color: col, alpha: 0.85 });
      for (let i = 0; i < 4; i++) g.circle(x0 + w * (0.2 + i * 0.2), y0 + d * (0.3 + (i % 2) * 0.4), 14).fill([0xf2e04a, 0xe85a4a, 0x6ac86a, 0xf0f0f0][i]);
      break;
    case 'crib':
      g.rect(x0, y0, w, d).fill(col).stroke(outline);
      g.rect(x0 + 6, y0 + 6, w - 12, d - 12).fill(0xdceaf6);
      for (let y = y0 + 4; y < y0 + d; y += 12) g.rect(x0, y, 4, 6).fill(shade(col, 0.8)).rect(x0 + w - 4, y, 4, 6).fill(shade(col, 0.8));
      break;
    case 'console_table':
    case 'shoe_rack':
      body(3);
      if (type === 'shoe_rack') for (let x = x0 + 8; x < x0 + w - 12; x += 16) g.ellipse(x + 6, 0, 6, d * 0.32).fill([0x2a2a2e, 0x8a5a3a, 0xe8e8e8][Math.floor((x - x0) / 16) % 3]);
      else g.circle(x0 + w * 0.25, 0, 7).fill(0x4a7a4a);
      break;
    case 'laundry_basket':
      g.roundRect(x0, y0, w, d, 10).fill(col).stroke(outline);
      g.roundRect(x0 + 6, y0 + 6, w - 12, d - 12, 8).fill(0xf2f2f2);
      g.circle(-6, -4, 9).fill(0x5a7aa8);
      break;
    case 'ironing_board':
      g.moveTo(x0, y0 + 6).lineTo(x0 + w - 18, y0 + 6).lineTo(x0 + w, 0).lineTo(x0 + w - 18, y0 + d - 6).lineTo(x0, y0 + d - 6).closePath().fill(col).stroke(outline);
      break;
    default:
      body(4);
  }
}
