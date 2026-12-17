import { Container, Graphics, Matrix, Sprite, type Texture } from 'pixi.js';
import type { MapArt } from './art';
import type { Building, BuildingType, Prop, RoofMaterial, Vec } from '../../../map/types';
import { defaultRoof } from '../../../map/roof';
import { roofUnits } from '../../../interior/plan';
import { add, dist, hashStr, mul, norm, pointInPoly, rng, sub } from '../../../map/geom';
import { paintLamp, signalLamps, type Lamp } from '../../../traffic/signals';
import { knocked } from '../../../map/knocked';
import { worldParts, type Rect } from '../../../map/shape';
import { frame, roofKit, roofMaterial } from '../../../map/roofkit';

/** Draw order inside the object layer (characters are 20). */
export const Z = { GROUND_PROP: 5, CAR: 8, BUILDING: 10, CANOPY: 24, POLE: 26, TREE: 30 } as const;

const ROOF_COLOR: Record<RoofMaterial, number> = {
  membrane: 0xe2e0d9,
  tar: 0x56585e,
  terracotta: 0xc0673f,
  metal: 0x9aa4ad,
  gravel: 0x8f8b83,
  glass: 0x3d4f63,
  pastel: 0xf2e6d0,
};

/** Painted seaside roofs: one of these per building. */
const PASTEL = [0xf6d6d0, 0xd3eee4, 0xf7e7b9, 0xd9e4f5, 0xf3d9ea, 0xfff4e2, 0xe2f0cf];

export { defaultRoof };

/** Subtle colour casts for flat and metal roofs: warm, cool, sand, sage, rust, slate. */
const FLAT_TINT = [0xffffff, 0xffffff, 0xf1e6d4, 0xe2e9ef, 0xece2cc, 0xdbe3d6, 0xefdcd0, 0xd6dce6];
const METAL_TINT = [0xffffff, 0xcdd9e6, 0xe9c9b8, 0xcfdcc8, 0xe6e0cc, 0xb9c4cf];

const AWNING: Partial<Record<BuildingType, number>> = {
  minimarket: 0xd8363a,
  gunshop: 0x2f4a3a,
  gas_store: 0x2b6cb0,
  restaurant: 0xe07b2e,
  bar: 0x7a3c8f,
  store: 0x2d8f8a,
  hotel: 0x9c7b3c,
  clinic: 0x3a8fd8,
  police: 0x22324f,
  jewelry: 0x1e1e24,
  fastfood: 0xe0b02a,
  bank: 0x24533a,
  pharmacy: 0x2ea05a,
  nightclub: 0x2a1a3a,
  gym: 0x3a3a3a,
  electronics: 0x2a5ab0,
  laundromat: 0x5ab0d8,
  barber: 0xc03a3a,
  mall: 0x6a4a8a,
};

/** Rotated frame of a footprint along its longest edge (good for rectangles). */
export function buildingView(b: Building, art: MapArt): Container {
  const view = new Container();
  view.zIndex = Z.BUILDING;
  view.label = `building:${b.id}`;
  const g = new Graphics();
  const flat = b.poly.flat();
  const rand = rng(hashStr(b.id));
  const mat = roofMaterial(b);
  const shade = 0.9 + rand() * 0.18;
  const cast = mat === 'metal' ? METAL_TINT[Math.floor(rand() * METAL_TINT.length)] : mat === 'glass' ? 0xffffff : FLAT_TINT[Math.floor(rand() * FLAT_TINT.length)];
  // one of the material's variants, by building (city overhaul Phase 1: neighbours no longer match)
  const vars = art.variants(`tex_roof_${mat}`);
  // (house tiles: the classic orange clay counts twice, and the other colours come untinted)
  const pick = mat === 'terracotta' ? Math.max(0, Math.floor(rand() * (vars.length + 1)) - 1) : Math.floor(rand() * vars.length);
  const tex = vars.length ? vars[pick] : undefined;
  const tower = b.roof === 'glass' || b.floors >= 12;
  const base = mat === 'pastel' ? PASTEL[Math.floor(rand() * PASTEL.length)] : mat === 'terracotta' ? (pick > 0 ? 0xffffff : TILE_TINT[Math.floor(rand() * TILE_TINT.length)]) : cast;
  // (a roof strip, edge_*, repeats along the building instead of stretching: the airport terminal)
  const roofSprite = b.roofSprite ? (b.roofSprite.startsWith('edge_') ? art.texture(b.roofSprite) : art.sprite(b.roofSprite)) : undefined;

  if (roofSprite) {
    const f = frame(b.poly);
    const n = b.roofSprite!.startsWith('edge_') ? Math.max(1, Math.round(f.w / f.h / (roofSprite.width / roofSprite.height))) : 1;
    for (let i = 0; i < n; i++) {
      const s = new Sprite(roofSprite);
      s.anchor.set(0.5);
      s.position.set(...add(f.c, mul(f.ax, ((i + 0.5) / n - 0.5) * f.w)));
      s.rotation = Math.atan2(f.ax[1], f.ax[0]);
      s.width = f.w / n + 0.05;
      s.height = f.h;
      view.addChild(s);
    }
  } else {
    g.poly(flat);
    if (tex) {
      // tiles at 64 px/m, turned to the building's own axes (a quarter turn or not), shifted by a
      // random amount so no two roofs start the pattern at the same place
      const tileM = tex.width / 64;
      const fr = frame(b.poly);
      const turn = Math.atan2(fr.ax[1], fr.ax[0]) + (rand() < 0.5 ? 0 : Math.PI / 2) + (rand() < 0.5 ? 0 : Math.PI);
      g.fill({
        texture: tex,
        color: tint(base, shade),
        textureSpace: 'global',
        matrix: new Matrix().scale(tileM / tex.width, tileM / tex.height).translate(rand() * tileM, rand() * tileM).rotate(turn),
      });
    } else g.fill(tint(mat === 'pastel' ? base : mulColor(ROOF_COLOR[mat], cast), shade));
    // the large wear layer: stains and faded patches, each roof at its own place in it
    const wear = art.wear('roof');
    const WT = 44;
    g.poly(flat).fill({
      texture: wear,
      alpha: mat === 'terracotta' ? 0.6 : 1,
      textureSpace: 'global',
      matrix: new Matrix().scale(WT / wear.width, WT / wear.height).translate(rand() * 200, rand() * 200),
    });
    // parapet / roof edge
    const edge = mat === 'tar' ? 0x8a8c92 : mat === 'glass' ? 0xc8ced6 : mat === 'pastel' ? tint(base, 1.06) : 0xf1efe8;
    const parapet = mat !== 'terracotta' && mat !== 'glass' ? art.texture('edge_roof_parapet') : undefined;
    // towers: a wider, darker parapet
    if (parapet) roofEdgeStrip(g, b.poly, parapet, tower ? 0.6 : 0.45, tint(edge, shade * (tower ? 0.82 : 1)));
    else g.poly(flat).stroke({ width: tower ? 0.6 : 0.45, color: tint(edge, shade * (tower ? 0.82 : 1)), alignment: 1 });
    // neon along the front of the clubs (and some bars on the beach strip)
    if (b.type === 'nightclub' || (b.type === 'bar' && rand() < 0.3)) {
      // one white tube tinted pink or teal (a pink tube painted on the magenta key loses its colour when keyed)
      const pink = (hashStr(b.id) & 1) === 1; // (the same pick as the club's night glow in lighting.ts)
      const white = art.texture('edge_neon_white');
      const neon = white ?? art.texture(pink ? 'edge_neon_pink' : 'edge_neon_teal');
      const fe = b.entrances.find((e) => e.kind === 'front') ?? b.entrances[0];
      if (neon && fe) roofEdgeStrip(g, [b.poly[fe.edge], b.poly[(fe.edge + 1) % b.poly.length]], neon, 0.7, white ? (pink ? 0xff4fc0 : 0x33f0e0) : 0xffffff, 0.95, false);
    }
    g.poly(flat).stroke({ width: 0.08, color: 0x1d1f24, alpha: 0.55, alignment: 0 });
    roofDetails(g, view, b, mat, rand, art, tint(base, shade));
  }

  view.addChildAt(g, 0);
  return view;
}

/** Awnings and canopies outside a building's doors. Drawn above characters: you walk under them. */
export function awningView(b: Building): Container | null {
  if (!b.entrances.length) return null;
  const aw = new Graphics();
  aw.label = `awning:${b.id}`;
  aw.zIndex = Z.CANOPY;
  for (const e of b.entrances) {
    const a = b.poly[e.edge], c = b.poly[(e.edge + 1) % b.poly.length];
    if (!a || !c) continue;
    const along = norm(sub(c, a));
    const out: Vec = [along[1], -along[0]]; // outward for clockwise footprints (y down)
    const p = add(a, mul(sub(c, a), e.t));
    const w = (e.width ?? (e.kind === 'garage' ? 3 : 1.6)) + (e.kind === 'front' ? 1.2 : 0.4);
    const d = e.kind === 'front' ? 1.4 : 0.6;
    const color = e.kind === 'front' ? (AWNING[b.type] ?? 0x6c7480) : 0x4b4f57;
    const q0 = add(p, mul(along, -w / 2)), q1 = add(p, mul(along, w / 2));
    aw.poly([...q0, ...q1, ...add(q1, mul(out, d)), ...add(q0, mul(out, d))]).fill(color);
    if (e.kind === 'front' && AWNING[b.type]) {
      // white stripes on shop awnings
      for (let k = 0.25; k < w - 0.2; k += 0.5) {
        const s0 = add(q0, mul(along, k));
        aw.poly([...s0, ...add(s0, mul(along, 0.22)), ...add(add(s0, mul(along, 0.22)), mul(out, d)), ...add(s0, mul(out, d))]).fill({
          color: 0xffffff,
          alpha: 0.75,
        });
      }
    }
    aw.poly([...q0, ...q1, ...add(q1, mul(out, d)), ...add(q0, mul(out, d))]).stroke({ width: 0.06, color: 0x000000, alpha: 0.35 });
  }
  return aw;
}

function roofDetails(g: Graphics, view: Container, b: Building, mat: RoofMaterial, rand: () => number, art: MapArt, roofColor = 0xffffff): void {
  const f = frame(b.poly);
  const at = (u: number, v: number): Vec => add(f.c, add(mul(f.ax, u * f.w), mul(f.ay, v * f.h)));
  if (mat === 'terracotta') {
    hipRoofs(g, b.poly);
    return;
  }
  const units = roofUnits(b);
  const kit = roofKit(b, units.map((u) => u.p));
  if (kit.pool) roofPool(g, f, kit.pool);
  const boxPts = (r: { u: number; v: number; w: number; h: number }, du = 0, dv = 0, grow = 0): number[] => {
    const q = (a: number, c: number) => add(f.c, add(mul(f.ax, r.u + a), mul(f.ay, r.v + c)));
    const w = r.w / 2 + grow, h = r.h / 2 + grow;
    return [q(-w, -h), q(w, -h), q(w, h), q(-w, h)].flatMap((p) => [p[0] + du, p[1] + dv]);
  };
  // walkway pads: pale concrete pavers with joints
  for (const pd of kit.pads) {
    g.poly(boxPts(pd)).fill({ color: 0xdedbd2, alpha: 0.9 });
    const along = pd.w >= pd.h;
    const n = Math.floor((along ? pd.w : pd.h) / 0.9);
    for (let i = 1; i < n; i++) {
      const t = -((along ? pd.w : pd.h) / 2) + i * 0.9;
      const a = along ? at((pd.u + t) / f.w, (pd.v - pd.h / 2) / f.h) : at((pd.u - pd.w / 2) / f.w, (pd.v + t) / f.h);
      const c = along ? at((pd.u + t) / f.w, (pd.v + pd.h / 2) / f.h) : at((pd.u + pd.w / 2) / f.w, (pd.v + t) / f.h);
      g.moveTo(a[0], a[1]).lineTo(c[0], c[1]);
    }
    if (n > 1) g.stroke({ width: 0.04, color: 0x8a867c, alpha: 0.6 });
  }
  // the stair and lift core: a raised box, its shadow to the lower right, its own small roof and parapet
  if (kit.core) {
    g.poly(boxPts(kit.core, 1.1, 1.1)).fill({ color: 0x0b0d14, alpha: 0.28 });
    g.poly(boxPts(kit.core)).fill(tint(roofColor === 0xffffff ? 0xd8d6cf : roofColor, 0.97));
    const ctex = art.texture('tex_roof_membrane');
    if (ctex)
      g.poly(boxPts(kit.core, 0, 0, -0.35)).fill({ texture: ctex, color: 0xf2f0ea, textureSpace: 'global', matrix: new Matrix().scale(4 / ctex.width, 4 / ctex.height).rotate(Math.atan2(f.ax[1], f.ax[0])) });
    g.poly(boxPts(kit.core)).stroke({ width: 0.35, color: 0xb9b5ab, alignment: 1 });
    g.poly(boxPts(kit.core)).stroke({ width: 0.06, color: 0x1d1f24, alpha: 0.5, alignment: 0 });
  }
  for (const it of kit.items) {
    const tex = art.sprite(it.sp);
    if (!tex) continue;
    const k = it.size / Math.max(tex.width, tex.height);
    if (it.shadow) {
      const sh = new Sprite(tex);
      sh.anchor.set(0.5);
      sh.position.set(it.p[0] + it.size * 0.12, it.p[1] + it.size * 0.12);
      sh.rotation = it.rot;
      sh.scale.set(k);
      sh.tint = 0;
      sh.alpha = 0.28;
      view.addChild(sh);
    }
    const s = new Sprite(tex);
    s.anchor.set(0.5);
    s.position.set(it.p[0], it.p[1]);
    s.rotation = it.rot;
    s.scale.set(k);
    view.addChild(s);
  }
  // (painted seams only where the metal texture is missing: the textures have their own ribs)
  if (mat === 'metal' && !art.texture('tex_roof_metal')) {
    for (let k = -0.45; k <= 0.45; k += 0.06) {
      const p = at(k, -0.47), q = at(k, 0.47);
      g.moveTo(p[0], p[1]).lineTo(q[0], q[1]);
    }
    g.stroke({ width: 0.05, color: 0x000000, alpha: 0.18 });
  }
  // AC units come from the roof floor plan, which also gives them collision up there
  const acTex = art.sprite('prop_ac_unit');
  for (const { p, angle } of units) {
    if (acTex) {
      const s = new Sprite(acTex);
      s.anchor.set(0.5);
      s.position.set(p[0], p[1]);
      s.rotation = angle;
      s.scale.set(1.5 / Math.max(acTex.width, acTex.height));
      view.addChild(s);
    } else {
      const w = 1.4, h = 1.1;
      const cs = Math.cos(angle), sn = Math.sin(angle);
      const corner = (x: number, y: number) => [p[0] + x * cs - y * sn, p[1] + x * sn + y * cs];
      g.poly([...corner(-w / 2, -h / 2), ...corner(w / 2, -h / 2), ...corner(w / 2, h / 2), ...corner(-w / 2, h / 2)]).fill(0xc9ced4);
      g.circle(p[0], p[1], 0.32).fill(0x5d636b);
    }
  }
  // an old wooden water tank on mid-rise roofs, satellite dishes here and there
  const put = (id: string, size: number, chance: number, clear: number) => {
    const tex = art.sprite(id);
    if (!tex || rand() >= chance) return;
    for (let k = 0; k < 6; k++) {
      const q = at(rand() * 0.7 - 0.35, rand() * 0.7 - 0.35);
      if (!pointInPoly(q, b.poly) || units.some((u) => dist(u.p, q) < clear) || dist(q, f.c) < 2) continue;
      if ([0, 1.57, 3.14, 4.71].some((a) => !pointInPoly([q[0] + Math.cos(a) * size * 0.6, q[1] + Math.sin(a) * size * 0.6], b.poly))) continue;
      const sh = new Sprite(tex);
      sh.anchor.set(0.5);
      sh.position.set(q[0] + size * 0.25, q[1] + size * 0.25);
      sh.scale.set(size / Math.max(tex.width, tex.height));
      sh.tint = 0;
      sh.alpha = 0.3;
      const s = new Sprite(tex);
      s.anchor.set(0.5);
      s.position.set(q[0], q[1]);
      s.rotation = rand() * 6.28;
      s.scale.copyFrom(sh.scale);
      view.addChild(sh, s);
      return;
    }
  };
  if (mat !== 'glass' && b.floors >= 3 && b.floors <= 14 && b.type !== 'house') put('prop_roof_water_tank', 2.2, f.w > 12 && f.h > 10 ? 0.28 : 0, 2.4); // (2.2 m: at 3 m it dwarfed the AC units)
  if (mat !== 'glass') put('prop_roof_dish', 1.2, b.type === 'house' ? 0.12 : 0.35, 1.6);
}

/** Tile colours: classic orange clay, brown, red, weathered grey concrete tile, sand. */
const TILE_TINT = [0xffffff, 0xffffff, 0xe6c9b8, 0xd7a99a, 0xbdbab5, 0xf3d2a6, 0xc98f7a];

/**
 * Hipped roofs, one per rectangle of the footprint: four slopes meeting at a ridge, each shaded by
 * the way it faces (light from the top-left). Smaller wings first, each pushed into its neighbour
 * so the bigger roof drawn after it covers the joint.
 */
function hipRoofs(g: Graphics, poly: Vec[]): void {
  const { rects, o, ax, ay } = worldParts(poly);
  const W = (x: number, y: number): Vec => [o[0] + ax[0] * x + ay[0] * y, o[1] + ax[1] * x + ay[1] * y];
  const order = rects.map((r, i) => ({ r, i, a: (r[2] - r[0]) * (r[3] - r[1]) })).sort((p, q) => p.a - q.a);
  const touches = (a: Rect, b: Rect, side: 0 | 1 | 2 | 3) => {
    const E = 0.05;
    const overlapY = Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0.5, overlapX = Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 0.5;
    if (side === 0) return overlapY && Math.abs(a[0] - b[2]) < E;
    if (side === 2) return overlapY && Math.abs(a[2] - b[0]) < E;
    if (side === 1) return overlapX && Math.abs(a[1] - b[3]) < E;
    return overlapX && Math.abs(a[3] - b[1]) < E;
  };
  const light: Vec = [-Math.SQRT1_2, -Math.SQRT1_2];
  for (const { r, i } of order) {
    const big = rects.filter((q, k) => k !== i && (q[2] - q[0]) * (q[3] - q[1]) >= (r[2] - r[0]) * (r[3] - r[1]));
    const e: Rect = [...r];
    const reach = Math.min(r[2] - r[0], r[3] - r[1]) / 2;
    if (big.some((q) => touches(r, q, 0))) e[0] -= reach;
    if (big.some((q) => touches(r, q, 2))) e[2] += reach;
    if (big.some((q) => touches(r, q, 1))) e[1] -= reach;
    if (big.some((q) => touches(r, q, 3))) e[3] += reach;
    const w = e[2] - e[0], h = e[3] - e[1];
    const k = Math.min(w, h) / 2;
    const alongX = w >= h;
    // ridge end points
    const r0: Vec = alongX ? [e[0] + k, (e[1] + e[3]) / 2] : [(e[0] + e[2]) / 2, e[1] + k];
    const r1: Vec = alongX ? [e[2] - k, (e[1] + e[3]) / 2] : [(e[0] + e[2]) / 2, e[3] - k];
    const c00: Vec = [e[0], e[1]], c10: Vec = [e[2], e[1]], c11: Vec = [e[2], e[3]], c01: Vec = [e[0], e[3]];
    // faces with their outward direction (local)
    const faces: [Vec[], Vec][] = alongX
      ? [[[c00, c10, r1, r0], [0, -1]], [[c10, c11, r1], [1, 0]], [[c11, c01, r0, r1], [0, 1]], [[c01, c00, r0], [-1, 0]]]
      : [[[c00, c10, r0], [0, -1]], [[c10, c11, r1, r0], [1, 0]], [[c11, c01, r1], [0, 1]], [[c01, c00, r0, r1], [-1, 0]]];
    for (const [pts, n] of faces) {
      const wn: Vec = [ax[0] * n[0] + ay[0] * n[1], ax[1] * n[0] + ay[1] * n[1]];
      const lit = wn[0] * light[0] + wn[1] * light[1];
      g.poly(pts.flatMap((p) => W(p[0], p[1]))).fill(lit > 0 ? { color: 0xffffff, alpha: 0.16 * lit } : { color: 0x1a0d08, alpha: -0.3 * lit });
    }
    // ridge and hips
    const R0 = W(...r0), R1 = W(...r1);
    g.moveTo(R0[0], R0[1]).lineTo(R1[0], R1[1]);
    for (const [c, rr] of [[c00, r0], [c01, r0], [c10, r1], [c11, r1]] as [Vec, Vec][]) {
      const C = W(...c), Q = W(...rr);
      g.moveTo(C[0], C[1]).lineTo(Q[0], Q[1]);
    }
    g.stroke({ width: 0.14, color: 0x4a2414, alpha: 0.45 });
  }
}

/** A rooftop pool on a teak deck (its loungers and planters come from the roof kit). */
function roofPool(g: Graphics, f: { c: Vec; ax: Vec; ay: Vec }, pool: { u: number; v: number; w: number; h: number }): void {
  const at = (u: number, v: number): Vec => add(f.c, add(mul(f.ax, u), mul(f.ay, v)));
  const box = (u: number, v: number, w: number, h: number): number[] => [...at(u - w / 2, v - h / 2), ...at(u + w / 2, v - h / 2), ...at(u + w / 2, v + h / 2), ...at(u - w / 2, v + h / 2)];
  const { u, v, w: pw, h: ph } = pool;
  g.poly(box(u, v, pw + 3, ph + 3)).fill(0xb08458);
  for (let x = -pw / 2 - 1.3; x < pw / 2 + 1.4; x += 0.35) g.poly(box(u + x, v, 0.04, ph + 3)).fill({ color: 0x6e4f30, alpha: 0.5 });
  g.poly(box(u, v, pw, ph)).fill(0x3fc1d8).stroke({ width: 0.2, color: 0xe9f6f8 });
  g.poly(box(u - pw * 0.15, v - ph * 0.1, pw * 0.4, ph * 0.25)).fill({ color: 0xffffff, alpha: 0.18 });
}

/**
 * A strip texture along the inside of a roof's edge (parapet caps, neon): one quad per side, the
 * texture's height across the strip, repeating along it. `closed`: all the way round.
 */
function roofEdgeStrip(g: Graphics, pts: Vec[], tex: Texture, w: number, color: number, alpha = 1, closed = true): void {
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const len = dist(a, b);
    if (len < 0.3) continue;
    const [tx, ty] = norm(sub(b, a));
    // inward for clockwise footprints (y down)
    const nin: Vec = [-ty, tx];
    const o = add(a, mul(nin, w / 2));
    const k = w / tex.height, nx = -ty, ny = tx;
    g.poly([...a, ...b, ...add(b, mul(nin, w)), ...add(a, mul(nin, w))]).fill({
      texture: tex,
      color,
      alpha,
      textureSpace: 'global',
      matrix: new Matrix(tx * k, ty * k, nx * k, ny * k, o[0] - nx * (w / 2), o[1] - ny * (w / 2)),
    });
  }
}

// ---------------------------------------------------------------------------------------

const SPRITE_FOR: Partial<Record<Prop['type'], [string, number]>> = {
  palm: ['veg_palm', 6],
  tree: ['veg_tree', 7],
  bush: ['veg_bush', 2.2],
  bench: ['prop_bench', 1.8],
  bin: ['prop_bin', 0.7],
  hydrant: ['prop_hydrant', 0.5],
  gas_pump: ['prop_gas_pump', 2.6],
  ac_unit: ['prop_ac_unit', 1.4],
  container: ['prop_container', 12.2],
  umbrella: ['prop_umbrella', 2.6],
  lifeguard_tower: ['prop_lifeguard_tower', 3.6],
  mangrove: ['veg_mangrove', 6],
  planter: ['prop_planter', 1.8],
  dumpster: ['prop_dumpster', 2.0],
  wheelie_bins: ['prop_wheelie_bins', 1.4],
  bike_rack: ['prop_bike_rack', 2.8],
  cafe_set: ['prop_cafe_set', 2.6],
  food_truck: ['prop_food_truck', 6.5],
  pallets: ['prop_pallets', 1.4],
  barrels: ['prop_barrels', 1.9],
  crates: ['prop_crates', 2.4],
  hay_bale: ['prop_hay_bale', 1.6],
  tractor: ['prop_tractor', 4.2],
  lounger: ['prop_lounger', 2.1],
  patio_set: ['prop_patio_set', 2.3],
  fountain: ['prop_fountain', 6],
  shed: ['prop_shed', 3],
  tank: ['prop_tank', 10],
  boat: ['prop_boat', 9],
  forklift: ['prop_forklift', 3.2],
};

/** Props that stand up off the ground: a soft drop shadow toward the bottom-right. */
const SHADOWED = new Set<Prop['type']>(['planter', 'dumpster', 'wheelie_bins', 'bike_rack', 'cafe_set', 'food_truck', 'pallets', 'barrels', 'crates', 'hay_bale', 'tractor', 'lounger', 'patio_set', 'shed', 'tank', 'boat', 'forklift']);
const PROP_Z: Partial<Record<Prop['type'], number>> = {
  cafe_set: Z.CANOPY,
  food_truck: Z.CAR,
  tractor: Z.CAR,
  forklift: Z.CAR,
  boat: Z.CAR,
  shed: Z.BUILDING,
  tank: Z.BUILDING,
  power_pole: Z.POLE,
  parking_light: Z.POLE,
};

const VEG = new Set<Prop['type']>(['palm', 'tree', 'bush', 'mangrove']);

/**
 * Species: a tree, palm or bush without one picks its own from the prop id (only among those with
 * art), so one kind doesn't repeat down every street. [sprite, width m, weight].
 */
const SPECIES: Partial<Record<Prop['type'], [string, number, number][]>> = {
  palm: [['veg_palm', 6, 4], ['veg_royal_palm', 7, 2.5], ['veg_coconut_palm', 7, 2], ['veg_sabal_palm', 4.5, 1.5], ['veg_foxtail_palm', 4.5, 1.6], ['veg_travelers_palm', 4.5, 0.6]],
  tree: [['veg_tree', 7, 3.5], ['veg_oak', 10, 3], ['veg_banyan', 13, 0.8], ['veg_mango', 7, 1.2], ['veg_frangipani', 4.5, 1], ['veg_citrus', 3.5, 0.8]],
  bush: [['veg_bush', 2.2, 4], ['veg_seagrape', 3.2, 1.5], ['veg_bougainvillea', 2.6, 1.3], ['veg_hibiscus', 2.2, 1.3], ['veg_croton', 1.6, 1.3], ['veg_bird_paradise', 1.9, 1], ['veg_agave', 1.3, 0.6], ['veg_fern', 1.3, 0.9], ['veg_saw_palmetto', 2.6, 0.8], ['veg_ornamental_grass', 1.3, 0.7]],
};
const NAMED: Record<string, number> = {
  royal_palm: 7, coconut_palm: 7, sabal_palm: 4.5, banyan: 13, oak: 10, seagrape: 3.2, bougainvillea: 2.6, hibiscus: 2.2, croton: 1.6, dune_grass: 1.8, sea_oats: 1.6,
};
/** Decals: [width m]. Extras: [sprite, width m, z, shadow]. */
const DECAL_W: Record<string, number> = { oil: 1.6, crack: 2.4, manhole: 0.9, drain: 1.0, puddle: 2.2, leaves: 1.6, skid: 4, patch: 2.6 };
const EXTRA: Record<string, [string, number, number, boolean]> = {
  tree_grate: ['prop_tree_grate', 2, Z.GROUND_PROP, false],
  awning: ['prop_awning', 5, Z.CANOPY, true],
  newsbox: ['prop_newsbox', 0.6, Z.GROUND_PROP, true],
  bollard: ['prop_bollard', 0.4, Z.GROUND_PROP, true],
  trailer: ['prop_trailer', 13.6, Z.CAR, true],
  water_tank: ['prop_roof_water_tank', 3, Z.CANOPY, true],
  dish: ['prop_roof_dish', 1.2, Z.CANOPY, true],
  towel: ['prop_towel', 1.8, Z.GROUND_PROP, false],
  volleyball: ['prop_volleyball', 16, Z.GROUND_PROP - 1, false],
  beach_kiosk: ['prop_beach_kiosk', 4.5, Z.CANOPY, true],
  beach_shower: ['prop_beach_shower', 1.2, Z.GROUND_PROP, true],
  crane: ['prop_crane', 40, Z.TREE + 1, true],
  stadium: ['bld_stadium_roof', 220, Z.BUILDING + 1, true],
  // yard pieces (world detail, 2026-12)
  pergola: ['prop_pergola', 4, Z.CANOPY, true],
  cabana: ['prop_cabana', 3, Z.CANOPY, true],
  outdoor_kitchen: ['prop_outdoor_kitchen', 3, Z.GROUND_PROP, true],
  hot_tub: ['prop_hot_tub', 2.4, Z.GROUND_PROP - 1, false],
  fire_pit: ['prop_fire_pit', 4, Z.GROUND_PROP, true],
  lounger_pair: ['prop_lounger_pair', 2, Z.GROUND_PROP, true],
  umbrella_patio: ['prop_umbrella_patio', 2.7, Z.CANOPY, true],
  umbrella_patio_teal: ['prop_umbrella_patio_teal', 2.7, Z.CANOPY, true],
  shade_sail: ['prop_shade_sail', 5, Z.CANOPY, true],
  outdoor_sofa: ['prop_outdoor_sofa', 3.5, Z.GROUND_PROP, true],
  pool_equip: ['prop_pool_equip', 1.5, Z.GROUND_PROP, true],
  playset: ['prop_playset', 4, Z.CANOPY, true],
  // shops, apartments, car parks and industry (Session 3)
  awning_red: ['prop_awning_red', 4, Z.CANOPY, true],
  awning_green: ['prop_awning_green', 4, Z.CANOPY, true],
  awning_blue: ['prop_awning_blue', 4, Z.CANOPY, true],
  awning_coral: ['prop_awning_coral', 4, Z.CANOPY, true],
  dining_terrace: ['prop_dining_terrace', 6, Z.CANOPY, true],
  dumpster_enclosure: ['prop_dumpster_enclosure', 4.2, Z.GROUND_PROP, true],
  grease_bin: ['prop_grease_bin', 1.2, Z.GROUND_PROP, true],
  delivery_van: ['prop_delivery_van', 6, Z.CAR, true],
  box_truck: ['prop_box_truck', 8, Z.CAR, true],
  cart_corral: ['prop_cart_corral', 3.2, Z.GROUND_PROP, true],
  ev_charger: ['prop_ev_charger', 1.8, Z.GROUND_PROP, true],
  tree_island: ['prop_tree_island', 5, Z.CANOPY, true],
  mailbox_kiosk: ['prop_mailbox_kiosk', 2.2, Z.CANOPY, true],
  dog_run: ['prop_dog_run', 6.2, Z.GROUND_PROP, false],
  bbq_pavilion: ['prop_bbq_pavilion', 6.2, Z.CANOPY, true],
  propane_cage: ['prop_propane_cage', 1.8, Z.GROUND_PROP, true],
  generator: ['prop_generator', 3.2, Z.GROUND_PROP, true],
  transformer: ['prop_transformer', 2.6, Z.GROUND_PROP, true],
  guard_booth: ['prop_guard_booth', 4, Z.CANOPY, true],
  ambulance_canopy: ['prop_ambulance_canopy', 12, Z.CANOPY, true],
  fuel_tank: ['prop_fuel_tank', 20, Z.CANOPY, true],
  tanker_truck: ['prop_tanker_truck', 14, Z.CAR, true],
  drive_canopy: ['prop_drive_canopy', 10, Z.CANOPY, true],
  armored_van: ['prop_armored_van', 6.5, Z.CAR, true],
  jet_bridge: ['prop_jet_bridge', 22, Z.CANOPY, true],
  // countryside, marsh and the edges (Session 5)
  silos: ['prop_silos', 9, Z.CANOPY, true],
  greenhouse: ['prop_greenhouse', 16, Z.CANOPY, true],
  chicken_coop: ['prop_chicken_coop', 4, Z.GROUND_PROP, true],
  cattle_group: ['prop_cattle_group', 12, Z.GROUND_PROP, false],
  fruit_stand: ['prop_fruit_stand', 5, Z.CANOPY, true],
  airboat: ['prop_airboat', 5.5, Z.CAR, true],
  swamp_shack: ['prop_swamp_shack', 8, Z.CANOPY, true],
  stilt_cabin: ['prop_stilt_cabin', 7, Z.CANOPY, true],
  rv: ['prop_rv', 10, Z.CAR, true],
  rv_pad: ['prop_rv_pad', 12, Z.GROUND_PROP, false],
  junk_pile: ['prop_junk_pile', 12, Z.CAR, true],
  radio_tower: ['prop_radio_tower', 12, Z.TREE, true],
  rest_pavilion: ['prop_rest_pavilion', 14, Z.CANOPY, true],
  // leftovers (Session 6)
  cruise_ship: ['prop_cruise_ship', 200, Z.CANOPY, true],
  airliner: ['prop_airliner', 38, Z.CANOPY, true],
  regional_jet: ['prop_regional_jet', 27, Z.CANOPY, true],
  baggage_train: ['prop_baggage_train', 14, Z.CAR, true],
  airport_fuel_truck: ['prop_airport_fuel_truck', 11, Z.CAR, true],
  valet_stand: ['prop_valet_stand', 3, Z.GROUND_PROP, true],
  raised_beds: ['prop_raised_beds', 3, Z.GROUND_PROP, true],
  hammock: ['prop_hammock', 3.5, Z.GROUND_PROP, true],
  kayak_rack: ['prop_kayak_rack', 3.5, Z.GROUND_PROP, true],
  potted_palm: ['prop_potted_palm', 1.2, Z.GROUND_PROP, true],
  pot_cluster: ['prop_pot_cluster', 1.5, Z.GROUND_PROP, true],
  birdbath: ['prop_birdbath', 0.7, Z.GROUND_PROP, true],
  koi_pond: ['prop_koi_pond', 3, Z.GROUND_PROP - 1, false],
  golf_cart: ['prop_golf_cart', 2.4, Z.CAR, true],
  ac_pair: ['prop_ac_pair', 1.6, Z.GROUND_PROP, true],
  sandbox: ['prop_sandbox', 1.8, Z.GROUND_PROP - 1, false],
  stepping_stone: ['prop_stepping_stone', 0.6, Z.GROUND_PROP - 1, false],
  stepping_stone_b: ['prop_stepping_stone_b', 0.5, Z.GROUND_PROP - 1, false],
  pier_stucco: ['cap_pier_stucco', 0.6, Z.GROUND_PROP, true],
  pier_coral: ['cap_pier_coral', 0.6, Z.GROUND_PROP, true],
  hedge_end: ['cap_hedge_end', 1.2, Z.GROUND_PROP, false],
  gate_drive: ['cap_gate_drive', 4, Z.GROUND_PROP, true],
  gate_walk: ['cap_gate_walk', 1.2, Z.GROUND_PROP, true],
  // water edges, docks and boats (world detail Session 2); boats point along +x, width = length
  dock_t: ['prop_dock_t', 6, Z.GROUND_PROP - 1, false],
  dock_finger: ['prop_dock_finger', 8, Z.GROUND_PROP - 1, false],
  piling: ['prop_piling', 0.4, Z.GROUND_PROP, true],
  boat_lift: ['prop_boat_lift', 4, Z.GROUND_PROP - 1, true],
  boat_console: ['prop_boat_console', 7, Z.CAR, true],
  boat_cruiser: ['prop_boat_cruiser', 11, Z.CAR, true],
  boat_sail: ['prop_boat_sail', 9, Z.CAR, true],
  boat_pontoon: ['prop_boat_pontoon', 7, Z.CAR, true],
  kayak_single: ['prop_kayak_single', 3, Z.GROUND_PROP, true],
  buoy: ['prop_buoy', 0.8, Z.GROUND_PROP, true],
  channel_marker: ['prop_channel_marker', 2, Z.GROUND_PROP, true],
  pier_end: ['prop_pier_end', 10, Z.GROUND_PROP - 1, true],
  dune_crossover: ['prop_dune_crossover', 5.3, Z.GROUND_PROP - 1, true],
  beach_chairs: ['prop_beach_chairs', 3, Z.GROUND_PROP, true],
  beach_cabana: ['prop_beach_cabana', 3, Z.CANOPY, true],
  lighthouse: ['prop_lighthouse', 6, Z.CANOPY + 1, true],
  fuel_dock: ['prop_fuel_dock', 2.2, Z.GROUND_PROP, true],
};
function pickSpecies(p: Prop, art: MapArt, rand: () => number): [Texture, number] | undefined {
  if (p.sp) {
    const t = art.sprite(`veg_${p.sp}`);
    if (t) return [t, p.w ?? NAMED[p.sp] ?? 3];
  }
  const list = SPECIES[p.type];
  if (!list) return undefined;
  const have = list.filter(([id]) => art.sprite(id));
  if (!have.length) return undefined;
  let k = rand() * have.reduce((s, x) => s + x[2], 0);
  for (const [id, w, wt] of have) if ((k -= wt) <= 0) return [art.sprite(id)!, p.w ?? w];
  return [art.sprite(have[0][0])!, p.w ?? have[0][1]];
}

/** A decal or an extra: a flat sprite, or nothing until its art exists. */
function flatView(p: Prop, c: Container, art: MapArt, rand: () => number): Container {
  const sp = p.sp ?? '';
  if (p.type === 'decal') {
    const tex = art.sprite(`dec_${sp}`);
    c.zIndex = Z.GROUND_PROP - 1;
    if (!tex) return c;
    const s = new Sprite(tex);
    s.anchor.set(0.5);
    s.scale.set((p.w ?? DECAL_W[sp] ?? 1.5) / Math.max(tex.width, tex.height));
    s.alpha = sp === 'manhole' || sp === 'drain' ? 1 : 0.55 + rand() * 0.35;
    c.addChild(s);
    return c;
  }
  const e = EXTRA[sp];
  // (the striped awnings fall back on the old one until their art is in)
  const tex = e && (art.sprite(e[0]) ?? (sp.startsWith('awning_') ? art.sprite('prop_awning') : undefined));
  c.zIndex = e ? e[2] : Z.GROUND_PROP;
  if (!e || !tex) return c;
  const s = new Sprite(tex);
  s.anchor.set(0.5);
  s.scale.set((p.w ?? e[1]) / Math.max(tex.width, tex.height));
  if (e[3]) {
    const sh = new Sprite(tex);
    sh.anchor.set(0.5);
    sh.scale.copyFrom(s.scale);
    sh.tint = 0x000000;
    sh.alpha = 0.28;
    const off = sp === 'crane' || sp === 'stadium' ? 4 : sp === 'trailer' || sp === 'water_tank' ? 1.2 : 0.4;
    const cs = Math.cos(-c.rotation), sn = Math.sin(-c.rotation);
    sh.position.set(off * cs - off * sn, off * sn + off * cs);
    c.addChild(sh);
  }
  c.addChild(s);
  return c;
}

/** A knocked-over pole, sign, hydrant, bin or mailbox, lying the way it fell (+x). */
function fallenView(p: Prop, c: Container, fall: number): Container {
  c.rotation = fall;
  c.zIndex = Z.GROUND_PROP;
  const g = new Graphics();
  c.addChild(g);
  const pole = (len: number, w: number, color: number, stump: number) => {
    g.circle(0, 0, stump).fill(0x2b2d31);
    g.rect(0.25 + 0.15, -w / 2 + 0.15, len, w).fill({ color: 0, alpha: 0.25 });
    g.rect(0.25, -w / 2, len, w).fill(color);
  };
  switch (p.type) {
    case 'streetlight':
      pole(5.6, 0.16, 0x50545a, 0.12);
      g.roundRect(5.6, -0.22, 0.8, 0.44, 0.12).fill(0xb8bcc2);
      break;
    case 'traffic_light':
      pole(4.6, 0.18, 0x3a3d42, 0.15);
      g.roundRect(4.5, -0.55, 0.55, 1.1, 0.1).fill(0x22252a);
      for (const k of [-0.32, 0, 0.32]) g.circle(4.78, k, 0.12).fill(0x3a3f45);
      break;
    case 'stop_sign':
      pole(1.9, 0.07, 0x777777, 0.05);
      g.regularPoly(2.4, 0, 0.36, 8, Math.PI / 8).fill(0xa8242a).stroke({ width: 0.05, color: 0xdddddd });
      break;
    case 'power_pole':
      pole(7.8, 0.2, 0x5a4128, 0.15);
      g.rect(7.4, -1.1, 0.16, 2.2).fill(0x4a3520);
      break;
    case 'parking_light':
      pole(5, 0.12, 0x50545a, 0.1);
      g.rect(5, -1.3, 0.12, 2.6).fill(0x50545a);
      break;
    case 'mailbox':
      g.rect(0, -0.05, 0.5, 0.1).fill(0x5a4128);
      g.roundRect(0.5, -0.25, 0.45, 0.5, 0.12).fill(0x3a3f47).stroke({ width: 0.03, color: 0x111111 });
      break;
    case 'hydrant':
      // the cap gone, the hydrant rolled off its base
      g.circle(0, 0, 0.16).fill(0x5a5e64);
      g.circle(0, 0, 0.08).fill(0x1a1c1f);
      g.roundRect(0.5, -0.17, 0.55, 0.34, 0.1).fill(0xc8352b).stroke({ width: 0.03, color: 0x7a1f19 });
      break;
    case 'bin':
      g.roundRect(0.6, -0.3, 0.75, 0.6, 0.18).fill(0x2f5d3d).stroke({ width: 0.06, color: 0x1d3a26 });
      for (let i = 0; i < 5; i++) g.circle(1.5 + i * 0.25, ((i * 37) % 7) * 0.08 - 0.25, 0.07).fill(i % 2 ? 0xd8d2c2 : 0x8a7a5a);
      break;
  }
  return c;
}

export function propView(p: Prop, art: MapArt): Container {
  const c = new Container();
  c.position.set(p.x, p.y);
  c.rotation = p.rot ?? 0;
  c.label = `prop:${p.type}`;
  const fall = knocked.get(p.id);
  if (fall !== undefined) return fallenView(p, c, fall);
  const rand = rng(hashStr(p.id));
  if (p.type === 'decal' || p.type === 'extra') return flatView(p, c, art, rand);
  const spec = VEG.has(p.type) ? pickSpecies(p, art, rand) : undefined;
  const spr: [string, number] | undefined = spec ? ['', spec[1]] : SPRITE_FOR[p.type];
  const tex = spec ? spec[0] : spr ? art.sprite(spr[0]) : undefined;
  c.zIndex = p.type === 'palm' || p.type === 'tree' || p.type === 'mangrove' ? Z.TREE : p.type === 'container' ? Z.BUILDING : p.type === 'umbrella' || p.type === 'lifeguard_tower' ? Z.CANOPY : PROP_Z[p.type] ?? Z.GROUND_PROP;

  if (tex && spr) {
    const s = new Sprite(tex);
    s.anchor.set(0.5);
    const size = (spec ? spec[1] : p.w ?? spr[1]) * (VEG.has(p.type) && p.type !== 'bush' ? 0.85 + rand() * 0.3 : 1);
    s.scale.set(size / Math.max(tex.width, tex.height));
    if (p.type === 'container') {
      s.tint = CONTAINER_PAINTS[Math.floor(rand() * CONTAINER_PAINTS.length)];
      const w = p.w ?? 12.2, h = p.h ?? 2.44;
      c.addChild(new Graphics().rect(-w / 2 + 0.7, -h / 2 + 0.7, w, h).fill({ color: 0x0b0d14, alpha: 0.28 }));
      s.scale.set(w / tex.width, h / tex.height);
    } else if (p.type === 'umbrella') {
      s.rotation = rand() * Math.PI * 2;
      c.addChild(new Graphics().circle(0.4, 0.4, 1.3).fill({ color: 0x0b0d14, alpha: 0.18 }));
    } else if (p.type === 'lifeguard_tower') {
      c.addChild(new Graphics().rect(-1.1, -1.1, 3.2, 3.2).fill({ color: 0x0b0d14, alpha: 0.22 }));
    }
    if (SHADOWED.has(p.type)) {
      // the same sprite in black, shifted toward the bottom-right whatever the prop's turn
      const sh = new Sprite(tex);
      sh.anchor.set(0.5);
      sh.scale.copyFrom(s.scale);
      sh.tint = 0x000000;
      sh.alpha = 0.28;
      const off = p.type === 'tank' ? 2.2 : p.type === 'shed' ? 0.9 : 0.35;
      const cs = Math.cos(-c.rotation), sn = Math.sin(-c.rotation);
      sh.position.set(off * cs - off * sn, off * sn + off * cs);
      c.addChild(sh);
    }
    if (VEG.has(p.type)) {
      s.rotation = rand() * Math.PI * 2;
      // Soft ground shadow cast toward the bottom-right (light from the top-left).
      const r = size * (p.type === 'palm' ? 0.3 : 0.4);
      const off = p.type === 'bush' ? 0.25 : size * 0.12;
      // Undo the container rotation so the shadow always falls the same way.
      const cs = Math.cos(-c.rotation), sn = Math.sin(-c.rotation);
      const sh = new Graphics().circle((off * cs - off * sn) * 100, (off * sn + off * cs) * 100, r * 100).fill({ color: 0x0b0d14, alpha: 0.22 });
      sh.scale.set(0.01);
      c.addChild(sh);
    }
    c.addChild(s);
    return c;
  }

  const g = new Graphics();
  c.addChild(g);
  switch (p.type) {
    case 'palm':
    case 'tree':
    case 'mangrove':
    case 'bush': {
      const r = p.type === 'bush' ? 1 : p.type === 'palm' ? 2.6 : 3.2;
      g.circle(0.4, 0.4, r).fill({ color: 0, alpha: 0.25 });
      for (let i = 0; i < 7; i++) {
        const a = rand() * Math.PI * 2, d = rand() * r * 0.45;
        g.circle(Math.cos(a) * d, Math.sin(a) * d, r * (0.45 + rand() * 0.3)).fill(i % 2 ? 0x4f7f34 : 0x5f9440);
      }
      break;
    }
    case 'streetlight':
      c.zIndex = Z.POLE;
      g.rect(0, -0.07, 2.3, 0.14).fill(0x50545a);
      g.roundRect(1.9, -0.22, 0.8, 0.44, 0.12).fill(0xd8dbe0);
      g.circle(0, 0, 0.16).fill(0x3c4046);
      break;
    case 'traffic_light': {
      c.zIndex = Z.POLE;
      g.rect(0, -0.08, 4.6, 0.16).fill(0x3a3d42);
      g.circle(0, 0, 0.2).fill(0x2a2d31);
      g.roundRect(3.9, -0.55, 0.55, 1.1, 0.1).fill(0x22252a);
      const lamp = new Graphics();
      lamp.label = 'lamp';
      paintLamp(lamp, 'red', false);
      c.addChild(lamp);
      // the signal controller repaints it while the view lives
      const d = p as Prop & { node?: string; group?: number };
      if (d.node !== undefined && d.group !== undefined && d.group >= 0) {
        const entry: Lamp = { g: lamp, node: d.node, group: d.group, key: '' };
        signalLamps.add(entry);
        c.on('destroyed', () => signalLamps.delete(entry));
      }
      break;
    }
    case 'bus_stop': {
      // shelter seen from above: roof panel along the kerb, a sign pole at the front end
      c.zIndex = Z.POLE;
      g.rect(-2.1 + 0.25, -0.75 + 0.25, 4.2, 1.5).fill({ color: 0x0b0d14, alpha: 0.22 });
      g.roundRect(-2.1, -0.75, 4.2, 1.5, 0.12).fill(0x2f6f8f).stroke({ width: 0.08, color: 0x1c4255 });
      for (let x = -1.7; x <= 1.7; x += 0.85) g.rect(x - 0.03, -0.7, 0.06, 1.4).fill({ color: 0x1c4255, alpha: 0.7 });
      g.circle(2.7, -0.45, 0.09).fill(0x6b7078);
      g.roundRect(2.45, -0.75, 0.5, 0.3, 0.05).fill(0xf2c230).stroke({ width: 0.04, color: 0x333333 });
      break;
    }
    case 'stop_sign':
      c.zIndex = Z.POLE;
      g.circle(0, 0, 0.07).fill(0x777777);
      g.regularPoly(0, 0, 0.36, 8, Math.PI / 8).fill(0xc8282e).stroke({ width: 0.05, color: 0xffffff });
      break;
    case 'hydrant':
      g.circle(0, 0, 0.22).fill(0xc8352b);
      g.circle(0, 0, 0.11).fill(0xe8c64a);
      break;
    case 'bench':
      g.rect(-0.85, -0.28, 1.7, 0.56).fill(0x8a5a32);
      for (let k = -0.18; k <= 0.18; k += 0.18) g.rect(-0.85, k - 0.03, 1.7, 0.05).fill(0x5d3a1e);
      break;
    case 'bin':
      g.circle(0, 0, 0.32).fill(0x2f5d3d).stroke({ width: 0.06, color: 0x1d3a26 });
      break;
    case 'gas_pump':
      g.roundRect(-0.7, -0.35, 1.4, 0.7, 0.12).fill(0xf2f2f2).stroke({ width: 0.06, color: 0xb52a2a });
      g.rect(-0.2, -0.2, 0.4, 0.4).fill(0x2b2f36);
      break;
    case 'gas_canopy': {
      c.zIndex = Z.CANOPY;
      const w = p.w ?? 16, h = p.h ?? 10;
      const ct = art.sprite('bld_gas_canopy');
      if (ct) {
        const s = new Sprite(ct);
        s.anchor.set(0.5);
        s.width = w;
        s.height = h;
        c.addChild(s);
      } else {
        g.rect(-w / 2 + 0.6, -h / 2 + 0.6, w, h).fill({ color: 0, alpha: 0.25 });
        g.rect(-w / 2, -h / 2, w, h).fill(0xf4f4f1).stroke({ width: 0.5, color: 0xc93434, alignment: 1 });
        for (let x = -w / 2 + 2; x < w / 2 - 1; x += 4) g.rect(x, -h / 2 + 1.5, 2.4, h - 3).fill({ color: 0xdfe7ee, alpha: 0.8 });
      }
      c.alpha = 0.97;
      break;
    }
    case 'parked_car': {
      c.zIndex = Z.CAR;
      // (a stand-in until a real car is streamed in: one of the everyday cars, at its own size)
      const pick = PARKED_LOOKS[Math.floor(rand() * PARKED_LOOKS.length)];
      const body = art.sprite(`veh_${pick}_body`);
      const paint = art.sprite(`veh_${pick}_body__paint`);
      const len = body ? body.width / 64 : (p.w ?? 4.8);
      if (body) {
        const s = new Sprite(body);
        s.anchor.set(0.5);
        s.scale.set(len / body.width);
        c.addChild(s);
        if (paint) {
          const m = new Sprite(paint);
          m.anchor.set(0.5);
          m.scale.set(len / paint.width);
          m.tint = CAR_PAINTS[Math.floor(rand() * CAR_PAINTS.length)];
          m.blendMode = 'multiply';
          c.addChild(m);
        }
      } else {
        g.roundRect(-len / 2, -0.92, len, 1.84, 0.5).fill(CAR_PAINTS[Math.floor(rand() * CAR_PAINTS.length)]);
        g.roundRect(-0.6, -0.75, 1.9, 1.5, 0.3).fill(0x22272e);
      }
      break;
    }
    case 'ac_unit':
      g.rect(-0.65, -0.5, 1.3, 1).fill(0xc9ced4);
      g.circle(0, 0, 0.32).fill(0x5d636b);
      break;
    case 'container': {
      // corrugated steel box seen from above; stacks read as one tall block
      c.zIndex = Z.BUILDING;
      const w = p.w ?? 12.2, h = p.h ?? 2.44;
      const col = CONTAINER_PAINTS[Math.floor(rand() * CONTAINER_PAINTS.length)];
      g.rect(-w / 2 + 0.7, -h / 2 + 0.7, w, h).fill({ color: 0x0b0d14, alpha: 0.28 });
      g.rect(-w / 2, -h / 2, w, h).fill(col).stroke({ width: 0.08, color: tint(col, 0.6), alignment: 1 });
      for (let x = -w / 2 + 0.5; x < w / 2 - 0.3; x += 0.55) g.rect(x, -h / 2 + 0.12, 0.08, h - 0.24).fill({ color: tint(col, 0.75), alpha: 0.8 });
      g.rect(-w / 2 + 0.15, -h / 2 + 0.15, 0.5, h - 0.3).fill({ color: tint(col, 1.18), alpha: 0.7 });
      break;
    }
    case 'road_closed': {
      // striped barrier board with a sign
      c.zIndex = Z.POLE;
      const w = p.w ?? 8;
      g.rect(-w / 2, -0.35, w, 0.7).fill(0xf4f4f1).stroke({ width: 0.06, color: 0x333333 });
      for (let x = -w / 2; x < w / 2 - 0.2; x += 1) g.poly([x, -0.35, x + 0.5, -0.35, x + 0.8, 0.35, x + 0.3, 0.35]).fill(0xd6332a);
      g.roundRect(-1.3, 0.5, 2.6, 0.9, 0.08).fill(0xd6332a).stroke({ width: 0.06, color: 0xffffff });
      g.rect(-1, 0.88, 2, 0.14).fill(0xffffff);
      break;
    }
    case 'lifeguard_tower':
      c.zIndex = Z.CANOPY;
      g.rect(-1.6 + 0.5, -1.6 + 0.5, 3.2, 3.2).fill({ color: 0x0b0d14, alpha: 0.22 });
      g.rect(-1.6, -1.6, 3.2, 3.2).fill(LIFEGUARD[Math.floor(rand() * LIFEGUARD.length)]).stroke({ width: 0.12, color: 0xffffff });
      g.poly([-1.6, -1.6, 0, -0.3, 1.6, -1.6]).fill({ color: 0xffffff, alpha: 0.35 });
      g.rect(-0.5, 1.6, 1, 2.2).fill(0xc9b48a);
      break;
    case 'power_pole': {
      // wooden pole with a cross-arm; three wires to the next pole
      g.circle(0, 0, 0.16).fill(0x6b5032);
      g.rect(-0.08, -1.1, 0.16, 2.2).fill(0x5a4128);
      if (p.to) {
        const cs = Math.cos(-c.rotation), sn = Math.sin(-c.rotation);
        const dx = p.to[0] - p.x, dy = p.to[1] - p.y;
        const lx = dx * cs - dy * sn, ly = dx * sn + dy * cs;
        for (const k of [-0.95, 0, 0.95]) g.moveTo(0, k).lineTo(lx, ly + k);
        g.stroke({ width: 0.05, color: 0x1b1d20, alpha: 0.7 });
      }
      break;
    }
    case 'parking_light':
      g.circle(0, 0, 0.14).fill(0x50545a);
      g.rect(-1.3, -0.06, 2.6, 0.12).fill(0x50545a);
      for (const x of [-1.3, 1.3]) g.roundRect(x - 0.35, -0.22, 0.7, 0.44, 0.1).fill(0xd8dbe0);
      break;
    case 'mailbox':
      g.rect(-0.05, -0.05, 0.1, 0.5).fill(0x5a4128);
      g.roundRect(-0.25, -0.45, 0.5, 0.4, 0.12).fill(0x3a3f47).stroke({ width: 0.03, color: 0x111111 });
      g.rect(0.18, -0.45, 0.05, 0.2).fill(0xc8352b);
      break;
    case 'trampoline':
      g.circle(0.3, 0.3, 1.9).fill({ color: 0x0b0d14, alpha: 0.18 });
      g.circle(0, 0, 1.8).fill(0x2f7fc1);
      g.circle(0, 0, 1.45).fill(0x16181b);
      g.circle(0, 0, 1.8).stroke({ width: 0.04, color: 0x8a9096 });
      break;
    case 'planter':
      g.rect(-0.9, -0.9, 1.8, 1.8).fill(0xb7b2a8);
      g.circle(0, 0, 0.7).fill(0x4f7f34);
      break;
    case 'dumpster':
      g.rect(-1, -0.6, 2, 1.2).fill(0x2f5d3d).stroke({ width: 0.06, color: 0x1d3a26 });
      g.moveTo(0, -0.6).lineTo(0, 0.6).stroke({ width: 0.05, color: 0x111111 });
      break;
    case 'wheelie_bins':
      g.roundRect(-0.65, -0.35, 0.6, 0.7, 0.08).fill(0x3a3f47);
      g.roundRect(0.05, -0.35, 0.6, 0.7, 0.08).fill(0x2f6fb3);
      break;
    case 'bike_rack':
      for (let x = -1.2; x <= 1.2; x += 0.6) g.rect(x - 0.03, -0.4, 0.06, 0.8).fill(0x9aa1a8);
      break;
    case 'cafe_set':
      g.rect(-1.25, -1.25, 2.5, 2.5).fill(0xf1e6cf).stroke({ width: 0.05, color: 0xbfae8c });
      g.moveTo(-1.25, -1.25).lineTo(1.25, 1.25).moveTo(1.25, -1.25).lineTo(-1.25, 1.25).stroke({ width: 0.04, color: 0xbfae8c });
      break;
    case 'food_truck':
      g.roundRect(-3.25, -1.2, 6.5, 2.4, 0.3).fill(0xf4f4f1).stroke({ width: 0.06, color: 0x8a8f96 });
      g.rect(1.9, -1.1, 1.2, 2.2).fill(0x2a2f36);
      g.rect(-3, -1.2, 4.5, 0.35).fill(0xf08a4b);
      break;
    case 'pallets':
      g.rect(-0.6, -0.6, 1.2, 1.2).fill(0xb9955f);
      for (let x = -0.5; x < 0.6; x += 0.25) g.rect(x, -0.6, 0.04, 1.2).fill(0x7d5c3a);
      break;
    case 'barrels':
      for (const [x, y, col] of [[-0.45, -0.3, 0x2f5f8a], [0.45, -0.3, 0xa8322d], [0, 0.45, 0xc78a2a]] as [number, number, number][]) g.circle(x, y, 0.3).fill(col).stroke({ width: 0.04, color: 0x222222 });
      break;
    case 'crates':
      for (const [x, y] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) g.rect(x - 0.55, y - 0.55, 1.1, 1.1).fill(0xb08a58).stroke({ width: 0.05, color: 0x6e4f30 });
      break;
    case 'hay_bale':
      g.circle(0, 0, 0.8).fill(0xd8b45a).stroke({ width: 0.05, color: 0xa8843a });
      break;
    case 'tractor':
      g.rect(-2, -1.15, 0.9, 0.5).fill(0x111111).rect(-2, 0.65, 0.9, 0.5).fill(0x111111);
      g.roundRect(-1.4, -0.8, 3.4, 1.6, 0.2).fill(0x2d7a3a);
      break;
    case 'lounger':
      g.roundRect(-1.0, -0.65, 2, 0.55, 0.1).fill(0xf4f4f1);
      g.roundRect(-1.0, 0.1, 2, 0.55, 0.1).fill(0xf4f4f1);
      break;
    case 'patio_set':
      g.circle(0, 0, 0.55).fill(0x9a7448);
      for (let k = 0; k < 4; k++) g.circle(Math.cos((k * Math.PI) / 2) * 0.9, Math.sin((k * Math.PI) / 2) * 0.9, 0.25).fill(0x3a3530);
      break;
    case 'fountain':
      g.circle(0, 0, 3).fill(0xd8d2c4);
      g.circle(0, 0, 2.6).fill(0x3fa7c0);
      g.circle(0, 0, 0.8).fill(0xd8d2c4);
      break;
    case 'shed':
      g.rect(-1.5, -1.5, 3, 3).fill(0x6f7a6a).stroke({ width: 0.08, color: 0xeeeeee });
      g.moveTo(-1.5, 0).lineTo(1.5, 0).stroke({ width: 0.08, color: 0x4a5248 });
      break;
    case 'tank':
      g.circle(0, 0, 5).fill(0xe8e8e4).stroke({ width: 0.2, color: 0x9aa1a8 });
      break;
    case 'boat':
      g.poly([-4.5, -1.4, 2.5, -1.4, 4.5, 0, 2.5, 1.4, -4.5, 1.4]).fill(0xf4f4f1).stroke({ width: 0.08, color: 0x8a8f96 });
      g.rect(-1.5, -0.9, 2.5, 1.8).fill(0x2a2f36);
      break;
    case 'forklift':
      g.rect(-1.6, -0.65, 2.2, 1.3).fill(0xe8b828);
      g.rect(0.6, -0.5, 1.0, 0.12).fill(0x55595f).rect(0.6, 0.38, 1.0, 0.12).fill(0x55595f);
      break;
    case 'umbrella': {
      c.zIndex = Z.CANOPY;
      const col = UMBRELLA[Math.floor(rand() * UMBRELLA.length)];
      g.circle(0.4, 0.4, 1.3).fill({ color: 0x0b0d14, alpha: 0.18 });
      for (let k = 0; k < 8; k++) {
        const a0 = (k / 8) * Math.PI * 2, a1 = ((k + 1) / 8) * Math.PI * 2;
        g.poly([0, 0, Math.cos(a0) * 1.3, Math.sin(a0) * 1.3, Math.cos(a1) * 1.3, Math.sin(a1) * 1.3]).fill(k % 2 ? col : 0xf6f1e6);
      }
      if (rand() < 0.7) g.roundRect(1.2, -0.4, 1.9, 0.8, 0.2).fill(UMBRELLA[Math.floor(rand() * UMBRELLA.length)]);
      break;
    }
  }
  return c;
}

const CONTAINER_PAINTS = [0xb5452f, 0x2f5f8a, 0x3f7a4a, 0xc78a2a, 0x8a8f96, 0x6d3a6e, 0x1f7f86, 0xa8322d, 0x2b3f6b];
const LIFEGUARD = [0xe86a92, 0x5bc0c8, 0xf2c14e, 0x8bd17c, 0xf08a4b];
const UMBRELLA = [0xe63946, 0x2a9d8f, 0xf4a261, 0x457b9d, 0xe9c46a];

export const CAR_PAINTS = [0xf3f3f0, 0xc8102e, 0x1f4fa3, 0x2a2a2e, 0x8c9097, 0x2d6a4f, 0xd9a441, 0x6b2737, 0x9cc5e8, 0xe7e1d0];
/** Everyday cars used for parked-car stand-ins far from the player. */
const PARKED_LOOKS = ['corolla', 'civic', 'elantra', 'malibu', 'versa', 'rio', 'mirage', 'bmw330i', 'charger', 'bmwx3'];

/** Multiplies two colours channel by channel. */
function mulColor(a: number, b: number): number {
  const ch = (s: number) => Math.round((((a >> s) & 255) * ((b >> s) & 255)) / 255);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

function tint(c: number, k: number): number {
  const r = Math.min(255, Math.round(((c >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((c >> 8) & 255) * k));
  const b = Math.min(255, Math.round((c & 255) * k));
  return (r << 16) | (g << 8) | b;
}
