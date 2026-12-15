import type { Building, BuildingType, Edge, Entrance, Lot, MapData, MapNode, Prop, Road, Vec, Wall } from '../../types';
import { Polyline, add, catmullRom, centroid, convexOverlap, dist, hashStr, mul, norm, pointInPoly, polyArea, rectPoly, right, rng, segDist, sub } from '../../geom';
import { capRadius, parkingLayout, roadWidth } from '../../build';
import { PolySet, waterTest } from '../../water';
import type { Net } from './streets';
import { WORLD, districtAt, naturalShore, type Zone } from './geo';
import { footprint, type Footprint } from './shapes';
import { angWorld, frameFor, toWorld, type LotTemplate, type TemplateKind } from './templates';
import { KERB, WALK_MIN, furnitureWidth } from './zones';

/** Building types that are sometimes a whole painted lot instead: the template kind and the chance. */
const TPL_BY_TYPE: Partial<Record<BuildingType, [TemplateKind, number]>> = {
  motel: ['motel', 0.75],
  fastfood: ['fastfood', 0.6],
  bank: ['bank', 0.6],
  pharmacy: ['pharmacy', 0.6],
  minimarket: ['minimart', 0.6],
  nightclub: ['nightclub', 0.5],
  hotel: ['hotel', 0.4],
  laundromat: ['pad', 0.4],
  electronics: ['pad', 0.4],
  bar: ['pad', 0.35],
  barber: ['pad', 0.35],
  gym: ['pad', 0.25],
  restaurant: ['pad', 0.2],
  store: ['pad', 0.1],
};
/** By district (ahead of the table above): the kinds to pick from and the chance. */
const ZONE_TPL: Partial<Record<Z, Partial<Record<BuildingType, [TemplateKind[], number]>>>> = {
  villas: { house: [['villa'], 0.3] },
  island: { house: [['villa'], 0.25], apartment: [['aptcourt'], 0.25] },
  gables: { house: [['villa'], 0.06] },
  suburb: { house: [['townhouse'], 0.03] },
  westside: { house: [['townhouse'], 0.05], apartment: [['aptcourt'], 0.3] },
  northside: { house: [['townhouse'], 0.04], apartment: [['aptcourt'], 0.25], workshop: [['workyard'], 0.3] },
  tilted: { house: [['townhouse'], 0.04], apartment: [['aptcourt'], 0.25], workshop: [['workyard'], 0.3] },
  uptown: { house: [['townhouse'], 0.05], apartment: [['aptcourt'], 0.35] },
  industrial: { warehouse: [['truckcourt', 'truckcourt', 'tankfarm', 'containeryard'], 0.3], workshop: [['workyard', 'workyard', 'junkyard'], 0.4], garage: [['workyard', 'junkyard'], 0.25] },
  port: { warehouse: [['containeryard', 'containeryard', 'truckcourt'], 0.35], workshop: [['workyard'], 0.35] },
  mixed: { warehouse: [['truckcourt'], 0.25], workshop: [['workyard', 'junkyard'], 0.3], garage: [['workyard'], 0.2] },
};
import { frontFrame, spanAt, splitPlots, type Plot, type PlotOpts } from './plots';

/**
 * Everything built along the streets: buildings on every frontage (type and size by district),
 * the key places (gas stations, corner stores, gun shops, police, clinics, the safehouse garage),
 * the airport, the port, golf courses, parks, the beach, farm fields and street trees.
 */

export interface Areas {
  airport: Vec[];
  golf: Vec[][];
  parks: Vec[][];
  islands: { name: string; poly: Vec[]; natural?: boolean }[];
  stadium?: Vec[];
  wetland?: Vec[];
}

type Z = Zone | 'port' | 'park';

const TYPES: Record<Z, [BuildingType, number][]> = {
  downtown: [['office', 5], ['apartment', 4], ['store', 4], ['hotel', 1.2], ['restaurant', 1.5], ['bar', 1], ['bank', 0.8], ['jewelry', 0.6], ['electronics', 0.5], ['pharmacy', 0.5], ['fastfood', 0.8], ['nightclub', 0.4], ['gym', 0.3], ['barber', 0.3]],
  financial: [['office', 7], ['apartment', 6], ['hotel', 1], ['store', 1.5], ['restaurant', 0.8], ['bank', 1.2], ['jewelry', 0.4], ['fastfood', 0.4], ['gym', 0.3]],
  midtown: [['store', 4], ['apartment', 4], ['restaurant', 1.5], ['bar', 1.2], ['office', 1.5], ['house', 1.5], ['garage', 0.5], ['workshop', 0.6], ['fastfood', 1], ['pharmacy', 0.6], ['laundromat', 0.5], ['barber', 0.6], ['electronics', 0.4], ['gym', 0.4], ['nightclub', 0.4], ['bank', 0.4]],
  uptown: [['house', 6], ['apartment', 3], ['store', 2], ['restaurant', 0.8], ['garage', 0.4], ['motel', 0.3], ['pharmacy', 0.4], ['fastfood', 0.4], ['barber', 0.3], ['laundromat', 0.3], ['bank', 0.2]],
  northside: [['house', 8], ['store', 1.5], ['apartment', 1.5], ['workshop', 0.8], ['garage', 0.6], ['bar', 0.4], ['laundromat', 0.4], ['barber', 0.3], ['fastfood', 0.3]],
  tilted: [['house', 7], ['apartment', 2], ['store', 1.5], ['workshop', 0.6], ['motel', 0.3], ['laundromat', 0.3], ['fastfood', 0.3], ['barber', 0.2]],
  mixed: [['warehouse', 3], ['workshop', 2], ['store', 2], ['house', 3], ['garage', 1.5], ['apartment', 1], ['fastfood', 0.4], ['gym', 0.3]],
  havana: [['store', 4], ['restaurant', 2.5], ['apartment', 3], ['house', 4], ['bar', 1.5], ['garage', 0.4], ['barber', 0.6], ['laundromat', 0.5], ['pharmacy', 0.4], ['fastfood', 0.5], ['jewelry', 0.3], ['nightclub', 0.4]],
  gables: [['house', 14], ['store', 0.5], ['apartment', 0.5], ['pharmacy', 0.15]],
  grove: [['house', 10], ['restaurant', 0.8], ['store', 0.8], ['bar', 0.4], ['barber', 0.2], ['pharmacy', 0.2]],
  suburb: [['house', 16], ['store', 0.4], ['pharmacy', 0.15], ['fastfood', 0.15]],
  westside: [['house', 12], ['store', 0.8], ['motel', 0.3], ['restaurant', 0.4], ['fastfood', 0.4], ['laundromat', 0.3]],
  industrial: [['warehouse', 6], ['workshop', 3], ['garage', 2], ['office', 0.4]],
  deco: [['hotel', 4], ['apartment', 3], ['restaurant', 2], ['bar', 2], ['store', 2], ['nightclub', 1.5], ['jewelry', 0.6], ['fastfood', 0.5]],
  resort: [['hotel', 4], ['apartment', 5], ['store', 0.8], ['restaurant', 0.8], ['nightclub', 0.5], ['jewelry', 0.4]],
  condo: [['apartment', 6], ['hotel', 1.5], ['store', 1], ['house', 1.5], ['gym', 0.3], ['pharmacy', 0.2]],
  island: [['apartment', 3], ['house', 3], ['store', 1], ['restaurant', 0.6], ['jewelry', 0.3]],
  villas: [['house', 1]],
  rural: [['house', 2], ['warehouse', 1]],
  farm: [['house', 1], ['warehouse', 1]],
  port: [['warehouse', 5], ['office', 0.5], ['workshop', 1]],
  park: [],
};

const POOL_ZONES: Partial<Record<Z, number>> = { suburb: 0.4, gables: 0.45, grove: 0.35, westside: 0.25, villas: 0.85, condo: 0.2, island: 0.2, uptown: 0.12 };

export function populate(data: MapData, net: Net, seed: number, areas: Areas, opts: { plots?: boolean; templates?: LotTemplate[] } = {}): void {
  const rand = rng(seed * 101 + 3);
  const { lots, buildings, props } = data;
  const walls: Wall[] = (data.walls = []);
  /** Flat lines in the ground: garden beds, shore edges, docks (pool coping is added when the map is built). */
  const edges: Edge[] = (data.edges = []);
  /** Fences and hedges, laid piece by piece around whatever is in the way by placeDressing. */
  const fences: { kind: Wall['kind']; pts: Vec[]; style?: string }[] = [];
  let bid = 0, pid = 0, lid = lots.length, wid = 0;
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  const lv = (n: MapNode) => n.level ?? 0;

  // --- what is where --------------------------------------------------------------------------------
  const wet = waterTest(data);
  const beaches = new PolySet(data.lots.filter((l) => l.kind === 'beach').map((l) => l.poly));
  const keep = new PolySet([areas.airport, ...areas.golf, ...areas.parks]);
  const island = (name: string) => areas.islands.find((i) => i.name === name)!.poly;
  const special: [Vec[], Z][] = [
    [island('port'), 'port'],
    [island('virginia'), 'park'],
    [island('star'), 'villas'],
    [island('palm'), 'villas'],
    [island('fisher'), 'park'],
    [island('sun'), 'condo'],
    ...[0, 1, 2, 3].map((i) => [island(`venetian${i}`), 'villas'] as [Vec[], Z]),
  ];
  const zoneAt = (p: Vec): Z => {
    for (const [poly, z] of special) if (pointInPoly(p, poly)) return z;
    return districtAt(p)?.zone ?? 'northside';
  };

  // --- road lines and clearance -------------------------------------------------------------------------
  const lines = data.roads.map((r) => {
    const a = byId.get(r.a)!, b = byId.get(r.b)!;
    const line = new Polyline(catmullRom([[a.x, a.y], ...(r.points ?? []), [b.x, b.y]], 3));
    const up = lv(a) || lv(b);
    return { r, line, half: roadWidth(r) / 2 + r.sidewalk + (up ? 4 : 0), up: !!up };
  });
  const segs = new Hash<{ a: Vec; b: Vec; clear: number; L?: unknown }>(48);
  for (const Lx of lines) {
    const { line, half } = Lx;
    for (let k = 1; k < line.pts.length; k++) {
      const a = line.pts[k - 1], b = line.pts[k];
      segs.add({ a, b, clear: half, L: Lx }, Math.min(a[0], b[0]) - half, Math.min(a[1], b[1]) - half, Math.max(a[0], b[0]) + half, Math.max(a[1], b[1]) + half);
    }
  }
  /** Is p inside the road space (carriageway + sidewalks) of any road but `own`? */
  const onOtherRoad = (p: Vec, own: unknown, pad = 0.3) => {
    for (const sg of segs.query(p[0] - 1, p[1] - 1, p[0] + 1, p[1] + 1)) if (sg.L !== own && segDist(p, sg.a, sg.b) < sg.clear + pad) return true;
    return false;
  };
  for (const n of data.nodes)
    if (n.control === 'roundabout') {
      const R = (n.radius ?? 20) + 12;
      segs.add({ a: [n.x, n.y], b: [n.x, n.y], clear: R }, n.x - R, n.y - R, n.x + R, n.y + R);
    }
  // dead ends: room for the round turnaround
  const nodeDeg = new Map<string, number>();
  for (const r of data.roads) for (const id of [r.a, r.b]) nodeDeg.set(id, (nodeDeg.get(id) ?? 0) + 1);
  for (const Lx of lines) {
    const R = capRadius(Lx.r);
    if (!R || Lx.up) continue;
    for (const [id, p] of [[Lx.r.a, Lx.line.pts[0]], [Lx.r.b, Lx.line.pts[Lx.line.pts.length - 1]]] as const) {
      if (nodeDeg.get(id) !== 1) continue;
      const c = R + Lx.r.sidewalk + 0.6;
      segs.add({ a: p, b: p, clear: c, L: Lx }, p[0] - c, p[1] - c, p[0] + c, p[1] + c);
    }
  }
  const taken = new Hash<Vec[]>(48);
  /** Reserved ground a drive may still cross (the airport's grounds, to reach its car park). */
  const passable = new Set<Vec[]>();
  let airportGrounds: Vec[] | null = null;
  const onLand = (poly: Vec[]) => {
    const probes = [...poly, centroid(poly)];
    for (const p of probes) if (p[0] < WORLD.x0 + 30 || p[1] < WORLD.y0 + 30 || p[0] > WORLD.x1 - 30 || p[1] > WORLD.y1 - 30 || wet(p) || beaches.contains(p) || keep.contains(p)) return false;
    return true;
  };
  const blocked = (poly: Vec[], margin: number, land = true) => {
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
    const probes: Vec[] = [...poly];
    for (let i = 0; i < poly.length; i++) probes.push(mul(add(poly[i], poly[(i + 1) % poly.length]), 0.5));
    probes.push(centroid(poly));
    for (const s of segs.query(x0, y0, x1, y1)) for (const p of probes) if (segDist(p, s.a, s.b) < s.clear + 0.4) return true;
    for (const o of taken.query(x0 - 2, y0 - 2, x1 + 2, y1 + 2)) if (!passable.has(o) && convexOverlap(poly, o, margin)) return true;
    return land && !onLand(poly);
  };
  /** blocked(), plus a probe every 8 m inside a big 4-sided lot (the edge probes miss a street crossing its middle). */
  const blockedBig = (poly: Vec[], margin: number) => {
    if (blocked(poly, margin)) return true;
    const [a, b, , d] = poly;
    const nu = Math.ceil(dist(a, b) / 8), nv = Math.ceil(dist(a, d) / 8);
    for (let i = 0; i <= nu; i++)
      for (let j = 0; j <= nv; j++) {
        const p = add(add(a, mul(sub(b, a), i / nu)), mul(sub(d, a), j / nv));
        for (const s of segs.query(p[0] - 30, p[1] - 30, p[0] + 30, p[1] + 30)) if (segDist(p, s.a, s.b) < s.clear + 0.4) return true;
      }
    return false;
  };
  const reserve = (poly: Vec[]) => {
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    taken.add(poly, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
  };

  type L = (typeof lines)[number];
  const frontRect = (L: L, s: number, side: 1 | -1, w: number, d: number, setback: number) => {
    const { p, t } = L.line.at(s + w / 2);
    const n = mul(right(t), side);
    const c = add(p, mul(n, L.half + setback + d / 2));
    return { poly: clockwise(rectPoly(c, w, d, Math.atan2(t[1], t[0]))), facing: mul(n, -1), center: c, t, n };
  };
  const frontEntrance = (poly: Vec[], facing: Vec, kind: Entrance['kind'], t: number): Entrance => {
    let best = -2, bi = 0;
    for (let i = 0; i < poly.length; i++) {
      const e = norm(sub(poly[(i + 1) % poly.length], poly[i]));
      const d = e[1] * facing[0] - e[0] * facing[1];
      if (d > best) (best = d), (bi = i);
    }
    return { edge: bi, t, kind };
  };
  const round = (poly: Vec[]) => poly.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100] as Vec);
  const addBuilding = (poly: Vec[], type: BuildingType, floors: number, facing: Vec, extra: Partial<Building> = {}) => {
    const front = frontEntrance(poly, facing, type === 'garage' || type === 'workshop' ? 'garage' : 'front', 0.35 + rand() * 0.3);
    const entrances: Entrance[] = [front];
    if (type !== 'house' || rand() < 0.5) entrances.push({ edge: (front.edge + 2) % 4, t: 0.3 + rand() * 0.4, kind: type === 'house' ? 'back' : 'service' });
    const b: Building = { id: `b${bid++}`, type, poly: round(poly), floors, entrances, ...extra };
    buildings.push(b);
    reserve(poly);
    return b;
  };
  /** A shaped building in a front rect's frame (u along the street, v away from it). */
  const addShaped = (fr: ReturnType<typeof frontRect>, w: number, d: number, fp: Footprint, type: BuildingType, floors: number, extra: Partial<Building> = {}, doorT?: number) => {
    const W = (q: Vec): Vec => add(fr.center, add(mul(fr.t, q[0] - w / 2), mul(fr.n, q[1] - d / 2)));
    const poly = clockwise(round(fp.pts.map(W)));
    const edgeOf = ([a, b]: [Vec, Vec]) => {
      const A = W(a), B = W(b);
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i], q = poly[(i + 1) % poly.length];
        if ((dist(p, A) < 0.05 && dist(q, B) < 0.05) || (dist(p, B) < 0.05 && dist(q, A) < 0.05)) return i;
      }
      return 0;
    };
    const entrances: Entrance[] = [{ edge: edgeOf(fp.front), t: doorT ?? 0.35 + rand() * 0.3, kind: type === 'garage' || type === 'workshop' ? 'garage' : 'front' }];
    if (fp.garage) entrances.push({ edge: edgeOf(fp.garage), t: 0.5, kind: 'garage', width: 2.8 });
    if (type !== 'house' || rand() < 0.5) {
      // back door on the longest wall facing away from the street
      let best = 0, bi = -1;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const e = norm(sub(b, a)), out: Vec = [e[1], -e[0]];
        const len = dist(a, b);
        if (out[0] * fr.n[0] + out[1] * fr.n[1] > 0.9 && len > best && len > 2.5) (best = len), (bi = i);
      }
      if (bi >= 0) entrances.push({ edge: bi, t: 0.3 + rand() * 0.4, kind: type === 'house' ? 'back' : 'service' });
    }
    const b: Building = { id: `b${bid++}`, type, poly, floors, entrances, ...extra };
    buildings.push(b);
    reserve(fr.poly);
    return { b, W };
  };
  const addLot = (poly: Vec[], kind: Lot['kind'], surface: Lot['surface'], reserveIt = true) => {
    lots.push({ id: `l${lid++}`, kind, surface, poly: clockwise(round(poly)) });
    if (reserveIt) reserve(poly);
  };
  const prop = (type: Prop['type'], p: Vec, rot = 0, extra: Partial<Prop> = {}) =>
    props.push({ id: `p${pid++}`, type, x: Math.round(p[0] * 100) / 100, y: Math.round(p[1] * 100) / 100, rot: Math.round(rot * 1000) / 1000, ...extra });
  /** Cars in a car park's stalls (the tree islands stay planted: see parkingDressing). */
  const parkCars = (poly: Vec[], chance: number) => {
    for (const st of parkingLayout(poly).stalls) {
      if (st.island) continue;
      const full = rand() < chance;
      prop('parked_car', st.p, Math.atan2(st.inward[1], st.inward[0]), full ? {} : { vacant: true });
    }
  };

  /** A curb cut: the mouth of a drive or car park paved across the sidewalk at road line L. */
  const apron = (L: L, mouth: Vec, side: 1 | -1, hw: number, surface: Lot['surface']) => {
    if (L.up) return;
    const s = L.line.project(mouth).s;
    const rw = L.half - L.r.sidewalk;
    const pts: Vec[] = [];
    for (const [ss, o] of [[s - hw, rw - 0.1], [s + hw, rw - 0.1], [s + hw, L.half + 0.15], [s - hw, L.half + 0.15]] as const) {
      const q = L.line.at(Math.max(0, Math.min(L.line.length, ss)));
      pts.push(add(q.p, mul(right(q.t), side * o)));
    }
    addLot(pts, 'apron', surface, false);
  };

  // --- big special areas ------------------------------------------------------------------------------
  airport(areas.airport);
  for (const g of areas.golf) golf(g);
  for (const p of areas.parks) cityPark(p);
  port();
  harbour();
  beach();
  shores();
  marinas();
  park(island('virginia'), 0.0012);
  // the mangrove key: a thicket of trees inside its mangrove fringe
  for (let k = 0, isl = island('fisher'), bb = bboxOf(isl); k < 220; k++) {
    const q: Vec = [bb.x0 + rand() * (bb.x1 - bb.x0), bb.y0 + rand() * (bb.y1 - bb.y0)];
    if (pointInPoly(q, isl) && !wet(q)) prop(rand() < 0.3 ? 'palm' : rand() < 0.5 ? 'bush' : 'tree', q);
  }
  if (areas.stadium) stadium(areas.stadium);
  // highways that run off the north edge stop at a barrier
  for (const { p, t } of net.closed) {
    const ang = Math.atan2(t[1], t[0]) + Math.PI / 2;
    for (const k of [-1, 1]) prop('road_closed', add(p, mul(right(t), k * 7.5)), ang, { w: 12 });
  }

  // --- painted lot templates (city overhaul Phase 3, docs/lot-templates.md) ---------------------------
  const TEMPLATES = opts.templates ?? [];
  const tplUsed: { name: string; p: Vec }[] = [];
  /** Lots laid from templates, for the interior pass to leave alone. */
  const tplYards: Vec[][] = [];
  /** The templates of a kind not used within 400 m of p, in random order. */
  const tplFor = (kind: TemplateKind, p: Vec): LotTemplate[] => {
    const c = TEMPLATES.filter((t) => t.kind === kind && !tplUsed.some((u) => u.name === t.name && dist(u.p, p) < 400));
    for (let i = c.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [c[i], c[j]] = [c[j], c[i]];
    }
    return c;
  };
  /**
   * Lays a template on the lot whose street edge starts at a (along unit t, w m) and reaches d m in
   * along n: the picture, its buildings, props, parked cars, trees and lamps, driveways over L's
   * sidewalk. False if anything is in the way.
   */
  const placeTpl = (tpl: LotTemplate, a: Vec, t: Vec, n: Vec, w: number, d: number, flip: boolean, L: L | null, side: 1 | -1, asType: BuildingType = 'store'): boolean => {
    const f = frameFor(a, t, n, w, d, tpl.size, flip);
    const W = (x: number, y: number) => toWorld(f, x, y);
    const [sw, sd] = tpl.size;
    const outline = clockwise([W(0, 0), W(sw, 0), W(sw, sd), W(0, sd)]);
    if (blocked(outline, 0.3)) return false;
    addLot(outline, 'generic', (tpl.surface ?? 'concrete') as Lot['surface']);
    const lot = lots[lots.length - 1];
    lot.tpl = { name: tpl.name, size: tpl.size, m: [f.ux[0], f.ux[1], f.uy[0], f.uy[1], f.o[0], f.o[1]] };
    if (tpl.solid?.length) lot.solid = tpl.solid.map((s) => clockwise(s.map(([x, y]) => W(x, y))));
    // fences the game draws over the picture (breakable)
    for (const fc of tpl.fences ?? []) walls.push({ id: `w${wid++}`, kind: fc.kind, ...(fc.style ? { style: fc.style } : {}), pts: fc.pts.map(([x, y]) => W(x, y).map((v) => Math.round(v * 100) / 100) as Vec) });
    tplYards.push(outline);
    for (const b of tpl.buildings) {
      const poly = clockwise(b.poly.map(([x, y]) => W(x, y)));
      const facing = b.door ? norm(sub(W(b.door[0], b.door[1]), centroid(poly))) : mul(n, -1);
      const type = b.type === '*' ? asType : b.type;
      addBuilding(poly, type, b.floors, facing, { ...(b.name ? { name: b.name } : {}), ...(type === 'gas_store' ? { key: true } : {}) });
    }
    for (const [type, x, y, ang, extra] of tpl.props ?? []) prop(type as Prop['type'], W(x, y), angWorld(f, ang), (extra ?? {}) as Partial<Prop>);
    for (const [x, y, ang] of tpl.parking ?? []) if (rand() < (tpl.fill ?? 0.55)) prop('parked_car', W(x, y), angWorld(f, ang), rand() < 0.8 ? {} : { vacant: true });
    for (const [type, x, y] of tpl.trees ?? []) prop(type, W(x, y));
    for (const [x, y] of tpl.lights ?? []) prop('parking_light', W(x, y), angWorld(f, 0));
    if (L) for (const [x0, x1] of tpl.drives ?? []) apron(L, W((x0 + x1) / 2, sd + 0.5), side, (Math.abs(x1 - x0) * w) / sw / 2, 'concrete');
    tplUsed.push({ name: tpl.name, p: centroid(outline) });
    return true;
  };
  /** A template on road L's side, its frontage from s: false if none of the kind fits. */
  const tplOnStreet = (kind: TemplateKind, L: L, s: number, side: 1 | -1, set = 0.5, asType?: BuildingType): number => {
    for (const tp of tplFor(kind, L.line.at(s).p)) {
      const [w, d] = tp.size;
      if (s + w > L.line.length - 4) continue;
      const fr = frontRect(L, s, side, w, d, set);
      const a = sub(sub(fr.center, mul(fr.t, w / 2)), mul(fr.n, d / 2));
      let flip = tp.mirror !== false && rand() < 0.5;
      if (tp.corner) {
        // the picture's left edge goes on the end of the frontage nearer the cross street
        // a cross street: another road, running across the frontage (not the same road going on), into this side
        const across = (sg: { a: Vec; b: Vec }) => Math.abs(dot2(norm(sub(sg.b, sg.a)), fr.t)) < 0.6 && Math.max(dot2(sub(sg.a, a), fr.n), dot2(sub(sg.b, a), fr.n)) > 4;
        const nearEnd = (q: Vec) => [...segs.query(q[0] - 14, q[1] - 14, q[0] + 14, q[1] + 14)].some((sg) => sg.L !== L && sg.a !== sg.b && segDist(q, sg.a, sg.b) < 14 && across(sg));
        const endA = nearEnd(sub(a, mul(fr.t, 2))), endB = nearEnd(add(add(a, mul(fr.t, w)), mul(fr.t, 2)));
        if (!endA && !endB) continue;
        const handed = fr.n[0] * fr.t[1] - fr.n[1] * fr.t[0] > 0;
        flip = endA ? !handed : handed;
      }
      if (placeTpl(tp, a, fr.t, fr.n, w, d, flip, L, side, asType)) return w;
    }
    return 0;
  };

  // --- key places -------------------------------------------------------------------------------------
  const mid = lines.map((L) => L.line.at(L.line.length / 2).p);
  /** Tries road sides near `target` (nearest first) until `fit` succeeds. */
  const near = (target: Vec, ok: (L: L) => boolean, fit: (L: L, s: number, side: 1 | -1) => boolean, maxD = 700): boolean => {
    const order = lines.map((L, i) => ({ L, d: dist(mid[i], target) })).filter((x) => x.d < maxD && !x.L.up && x.L.r.kind !== 'highway' && ok(x.L)).sort((a, b) => a.d - b.d);
    for (const { L } of order.slice(0, 60))
      for (let s = 12; s < L.line.length - 30; s += 9) for (const side of [1, -1] as const) if (fit(L, s, side)) return true;
    return false;
  };
  const bigRoad = (L: L) => L.r.kind === 'avenue' || L.r.lanesF + L.r.lanesB >= 4;
  const anyStreet = (L: L) => L.r.kind !== 'alley';

  // the safehouse: a lock-up garage in midtown, and the start point in front of it
  let spawn: Vec = net.spawnHint;
  near(net.spawnHint, (L) => L.r.kind === 'street' && L.r.lanesB > 0, (L, s, side) => {
    const g = frontRect(L, s, side, 12, 14, 1.5);
    if (blocked(g.poly, 0.5)) return false;
    addBuilding(g.poly, 'garage', 1, g.facing, { name: 'Lock-up garage' });
    const at = L.line.at(s + 6 + 9);
    spawn = add(at.p, mul(right(at.t), side * (L.half - 1.2)));
    return true;
  });

  const gasStation = (target: Vec) =>
    near(target, bigRoad, (L, s, side) => {
      if (tplFor('gas', target).length) return tplOnStreet('gas', L, s, side) > 0;
      const lot = frontRect(L, s, side, 46, 36, 0.5);
      if (blocked(lot.poly, 0.5)) return false;
      addLot(lot.poly, 'gas_station', 'concrete');
      const ang = Math.atan2(lot.t[1], lot.t[0]);
      const canopy = add(add(lot.center, mul(lot.n, -6)), mul(lot.t, -6));
      prop('gas_canopy', canopy, ang, { w: 20, h: 12 });
      for (const [u, v] of [[-6, -2.5], [0, -2.5], [6, -2.5], [-6, 2.5], [0, 2.5], [6, 2.5]] as Vec[]) prop('gas_pump', add(canopy, add(mul(lot.t, u), mul(lot.n, v))), ang);
      const store = clockwise(rectPoly(add(add(lot.center, mul(lot.n, 10.5)), mul(lot.t, 14)), 14, 10, ang));
      addBuilding(store, 'gas_store', 1, lot.facing, { key: true, name: 'Gas station store' });
      // propane exchange and the ice chest by the store front, an EV pair at the far corner
      prop('extra', add(add(lot.center, mul(lot.n, 4.4)), mul(lot.t, 9)), ang, { sp: 'propane_cage' });
      prop('extra', add(add(lot.center, mul(lot.n, 14)), mul(lot.t, -19)), ang, { sp: 'ev_charger' });
      return true;
    });
  type FR = ReturnType<typeof frontRect>;
  /** A landmark building with its car park beside it; `kit` dresses both (and may fill the stalls itself). */
  const withParking = (type: BuildingType, w: number, d: number, extra: Partial<Building>, ok: (L: L) => boolean, kit?: (b: FR, pk: FR) => boolean | void) => (target: Vec) =>
    near(target, ok, (L, s, side) => {
      const b = frontRect(L, s, side, w, d, 1);
      const pk = frontRect(L, s + w + 1.5, side, Math.max(14, w * 0.8), Math.max(14, d), 0.5);
      if (blockedBig(b.poly, 0.5) || blockedBig(pk.poly, 0.5)) return false;
      addBuilding(b.poly, type, extra.floors ?? 1, b.facing, extra);
      addLot(pk.poly, 'parking', 'parking');
      if (!kit?.(b, pk)) parkCars(pk.poly, 0.4);
      return true;
    });
  const rot = (v: Vec) => Math.atan2(v[1], v[0]);
  /** The mall: a loading dock along the back wall with box trucks at the bays. */
  const mallKit = (b: FR) => {
    const back = (k: number) => add(add(b.center, mul(b.n, 34 / 2 + 0.3)), mul(b.t, k));
    edges.push({ kind: 'bumpers', pts: [back(-15), back(15)] });
    const yard = [add(back(-18), mul(b.n, -0.2)), add(back(18), mul(b.n, -0.2)), add(back(18), mul(b.n, 13)), add(back(-18), mul(b.n, 13))];
    if (!blocked(yard, 0.2)) {
      addLot(yard, 'generic', 'slab', false);
      for (const k of [-9, 3]) if (rand() < 0.8) prop('extra', add(back(k + rand() * 4), mul(b.n, 4.4)), rot(b.n), { sp: 'box_truck' });
      prop('extra', add(back(16), mul(b.n, 3)), rot(b.t), { sp: 'dumpster_enclosure' });
    }
  };
  /** Police stations: the lot is the patrol lot, cruisers in most stalls, a chain-link fence round it. */
  const policeKit = (_b: FR, pk: FR) => {
    for (const st of parkingLayout(pk.poly).stalls) {
      if (st.island) continue;
      if (rand() < 0.75) prop('parked_car', st.p, rot(st.inward), { variant: rand() < 0.6 ? 'police' : 'policesuv' });
      else prop('parked_car', st.p, rot(st.inward), { vacant: true });
    }
    const [a, b2, c2, d2] = pk.poly;
    fences.push({ kind: 'chainlink', pts: [b2, c2, d2, a] });
    return true;
  };
  /** Hospitals: the ambulance bay canopy over the stalls next to the building, a van under it. */
  const hospitalKit = (b: FR, pk: FR) => {
    // (the car park is 51.2 m by 40 m; the bay takes its corner by the building, near the street)
    const p = add(add(pk.center, mul(pk.t, -51.2 / 2 + 7)), mul(pk.n, -40 / 2 + 4));
    prop('extra', p, rot(b.t), { sp: 'ambulance_canopy' });
    parkCars(pk.poly, 0.45);
    for (let i = props.length - 1; i >= 0; i--) if (props[i].type === 'parked_car' && dist([props[i].x, props[i].y], p) < 6.5) props.splice(i, 1);
    prop('parked_car', p, rot(b.t), { variant: 'van' });
    return true;
  };
  const miniMarketPlain = withParking('minimarket', 18, 12, { key: true, roofSprite: 'bld_minimarket_roof', name: 'Mini-market' }, anyStreet);
  /** A mini-market: the painted lot where one fits near the target, else the plain store with its car park. */
  const miniMarket = (target: Vec) => (tplFor('minimart', target).length > 0 && near(target, anyStreet, (L, s, side) => tplOnStreet('minimart', L, s, side, 0.5, 'minimarket') > 0 && !!(buildings[buildings.length - 1].key = true))) || miniMarketPlain(target);
  const gunShop = withParking('gunshop', 15, 12, { key: true, name: 'Gun shop' }, anyStreet);
  const police = withParking('police', 34, 24, { floors: 3, name: 'Police station', roofSprite: 'hero_police_station' }, bigRoad, policeKit);
  const clinic = withParking('clinic', 26, 18, { floors: 2, name: 'Clinic', roofSprite: 'hero_clinic' }, anyStreet);
  const hospital = withParking('clinic', 64, 40, { floors: 7, name: 'Hospital', roofSprite: 'hero_hospital' }, bigRoad, hospitalKit);
  const mall = withParking('mall', 44, 34, { floors: 2, roof: 'membrane', roofSprite: 'hero_mall' }, bigRoad, mallKit);

  // --- one-off landmarks (Session 4) ---------------------------------------------------------------------
  /** A point in a front rect's frame: u along the street from its centre, v away from the street. */
  const F = (fr: FR, u: number, v: number): Vec => add(fr.center, add(mul(fr.t, u), mul(fr.n, v)));
  const box = (fr: FR, u: number, v: number, w: number, h: number): Vec[] => clockwise([F(fr, u - w / 2, v - h / 2), F(fr, u + w / 2, v - h / 2), F(fr, u + w / 2, v + h / 2), F(fr, u - w / 2, v + h / 2)]);
  /** The fuel depot: two bunded tank groups, pipe racks to a tanker loading bay, a fenced yard with a gate. */
  const fuelDepot = (target: Vec) =>
    near(target, bigRoad, (L, s, side) => {
      const lot = frontRect(L, s, side, 120, 84, 2);
      if (blockedBig(lot.poly, 0.5)) return false;
      addLot(lot.poly, 'generic', 'slab');
      const ang = Math.atan2(lot.t[1], lot.t[0]);
      for (const gu of [-30, 30]) {
        // the bund: a low concrete wall round four tanks
        const b = box(lot, gu, 14, 50, 50);
        walls.push({ id: `w${wid++}`, kind: 'wall', style: 'stucco', pts: [...b, b[0]] });
        for (const du of [-12, 12]) for (const dv of [-12, 12]) prop('extra', F(lot, gu + du, 14 + dv), rand() * 6, { sp: 'fuel_tank' });
        // pipes from the bund to the loading bay
        edges.push({ kind: 'pipes', pts: [F(lot, gu, -11.5), F(lot, gu, -22), F(lot, gu * 0.25, -22)] });
      }
      // the loading bay by the gate: hazard-painted concrete, tankers filling up
      addLot(box(lot, 0, -30, 44, 16), 'generic', 'concrete', false);
      for (const du of [-12, 12]) if (rand() < 0.85) prop('extra', F(lot, du, -30), ang + (rand() < 0.5 ? 0 : Math.PI), { sp: 'tanker_truck' });
      const of = frontRect(L, s + 90, side, 18, 10, 3);
      addBuilding(of.poly, 'office', 1, of.facing, { name: 'Fuel depot office' });
      // the fence, open at a gate in the middle of the street side; a guard at the gate
      fences.push({ kind: 'chainlink', pts: [F(lot, -8, -41.5), F(lot, -59.5, -41.5), F(lot, -59.5, 41.5), F(lot, 59.5, 41.5), F(lot, 59.5, -41.5), F(lot, 8, -41.5)] });
      prop('extra', F(lot, 12, -38), ang, { sp: 'guard_booth' });
      return true;
    });
  /** City hall: a domed building behind a stone plaza with a fountain, planters and palms. */
  const cityHall = (target: Vec) =>
    near(target, bigRoad, (L, s, side) => {
      const b = frontRect(L, s + 4, side, 40, 30, 20);
      const pz = frontRect(L, s, side, 48, 19.6, 0.4);
      if (blockedBig(b.poly, 0.5) || blocked(pz.poly, 0.3)) return false;
      addBuilding(b.poly, 'office', 4, b.facing, { name: 'City hall', roofSprite: 'hero_city_hall' });
      addLot(pz.poly, 'plaza', 'plaza');
      prop('fountain', F(pz, 0, 0), 0);
      for (const u of [-20, -12, 12, 20]) prop('palm', F(pz, u, 3));
      for (const u of [-6, 6]) prop('planter', F(pz, u, 7.5), Math.atan2(pz.t[1], pz.t[0]));
      for (const u of [-18, -9, 9, 18]) prop('bench', F(pz, u, -6), Math.atan2(pz.t[1], pz.t[0]));
      return true;
    });
  /** The old church in Calle Vieja: the nave runs back from a small cobbled square. */
  const oldChurch = (target: Vec) =>
    near(target, anyStreet, (L, s, side) => {
      const b = frontRect(L, s + 3, side, 20, 36, 10);
      const sq = frontRect(L, s, side, 26, 9.6, 0.4);
      if (blocked(b.poly, 0.5) || blocked(sq.poly, 0.3)) return false;
      addBuilding(b.poly, 'office', 2, b.facing, { name: 'Old church', roofSprite: 'hero_church' });
      addLot(sq.poly, 'plaza', 'cobble');
      for (const u of [-11, 11]) prop('tree', F(sq, u, 0));
      for (const u of [-5, 5]) prop('bench', F(sq, u, -2.5), Math.atan2(sq.t[1], sq.t[0]));
      return true;
    });
  /** The cruise terminal by the port, with its car park. */
  const cruiseTerminal = withParking('office', 70, 30, { floors: 2, name: 'Cruise terminal', roofSprite: 'hero_cruise_terminal' }, anyStreet);
  /** The resort hotel: a tall slab with a big freeform pool deck behind it. */
  const resortHotel = (target: Vec) =>
    near(target, anyStreet, (L, s, side) => {
      const b = frontRect(L, s + 4, side, 56, 22, 6);
      const deck = frontRect(L, s, side, 64, 40, 6 + 22 + 0.8);
      if (blockedBig(b.poly, 0.5) || blockedBig(deck.poly, 0.3) || deck.poly.some((q) => wet(q))) return false;
      addBuilding(b.poly, 'hotel', 14, b.facing, { name: 'Resort hotel' });
      // the porte-cochère: a valet stand at the door, cars waiting at the kerb
      prop('extra', F(b, 0, -14), Math.atan2(b.t[1], b.t[0]), { sp: 'valet_stand' });
      for (const u of [-9, 9]) prop('parked_car', F(b, u, -14.5), Math.atan2(b.t[1], b.t[0]));
      // and a pair of the hotel's golf carts beside the door (Session 6 leftovers)
      for (const u of [-15, -16.6]) prop('extra', F(b, u, -12.5), Math.atan2(b.n[1], b.n[0]) + Math.PI / 2, { sp: 'golf_cart' });
      addLot(deck.poly, 'generic', 'travertine');
      // a kidney pool: an ellipse pinched in the middle
      const pool: Vec[] = [];
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * Math.PI * 2;
        const pinch = 1 - 0.28 * Math.max(0, Math.sin(a)) * Math.cos(a) ** 2 * 4 * 0.25;
        pool.push(F(deck, Math.cos(a) * 17, Math.sin(a) * 7.5 * pinch - 2));
      }
      const pl = clockwise(pool);
      addLot(pl, 'water', 'water', false);
      edges.push({ kind: 'coping', pts: pl, closed: true, w: 0.5 });
      const ang = Math.atan2(deck.t[1], deck.t[0]);
      const face = (dv: number) => Math.atan2(deck.n[0] * dv, -deck.n[1] * dv);
      for (let u = -24; u <= 24; u += 3.2) {
        if (Math.abs(u) > 20 || rand() < 0.8) prop('extra', F(deck, u, 9.5), face(-1), { sp: 'lounger_pair' });
        if (rand() < 0.35) prop('umbrella', F(deck, u + 1.6, 12.5), 0);
      }
      for (const u of [-27, 27]) prop('extra', F(deck, u, -6), ang, { sp: 'cabana' });
      for (const u of [-30, -20, 20, 30]) prop('palm', F(deck, u, 16));
      prop('extra', F(deck, 0, 15.5), ang, { sp: 'dining_terrace' });
      return true;
    });

  const PLACES: [(t: Vec) => boolean, Vec[]][] = [
    [fuelDepot, [[1400, 3100]]],
    [cityHall, [[3258, 2099]]],
    [oldChurch, [[2327, 3530]]],
    [cruiseTerminal, [[4640, 3330]]],
    [resortHotel, [[5350, 2000]]],
    [gasStation, [[3350, 3050], [2600, 1700], [1700, 4400], [2300, 6200], [1500, -800], [3000, 500], [1100, 1500], [5150, 1500], [2700, 2800], [1500, 5800],
      [4200, 2000], [3800, 4200], [2000, 3800], [1200, 3200], [3600, 5600], [4600, 4800], [2400, 800], [4200, -200], [3000, 6800], [900, 600]]],
    [mall, [[3000, 3600], [1700, 2000], [2300, 5600], [4800, 2200], [3700, 800]]],
    [miniMarket, [[3200, 3300], [2900, 2300], [2400, 3600], [1800, 1000], [3000, -400], [1000, 5000], [2100, 5300], [5100, 3400], [5300, -800], [1300, 6700], [2600, 4700], [900, 2200]]],
    [gunShop, [[3100, 2950], [1500, 2400], [2200, 4300], [2200, -400], [1200, 6100]]],
    [police, [[3300, 2600], [1600, 1200], [2000, 5000], [5100, 2600]]],
    [clinic, [[3550, 3400], [2500, 1000], [1100, 4500], [2500, 6000], [5150, 500]]],
    [hospital, [[2900, 2000], [1800, 6300]]],
  ];
  // the first gas station / mini-market / gun shop go nearest the start point
  for (const [place, targets] of PLACES) for (const t of targets) place(t);
  outskirts();

  // --- every street frontage --------------------------------------------------------------------------
  const pick = (z: Z): BuildingType => {
    const list = TYPES[z];
    let k = rand() * list.reduce((s, [, w]) => s + w, 0);
    for (const [t, w] of list) if ((k -= w) <= 0) return t;
    return list[0][0];
  };
  const tall = (lo: number, hi: number) => Math.round(lo + rand() * rand() * (hi - lo));
  const dims = (z: Z, t: BuildingType): { w: number; d: number; set: number; gap: number; floors: number } => {
    const big = z === 'downtown' || z === 'financial';
    switch (t) {
      case 'house':
        if (z === 'villas') return { w: 20 + rand() * 12, d: 16 + rand() * 8, set: 10 + rand() * 8, gap: 12 + rand() * 12, floors: rand() < 0.6 ? 2 : 1 };
        if (z === 'rural') return { w: 12 + rand() * 6, d: 10 + rand() * 5, set: 15 + rand() * 25, gap: 50 + rand() * 120, floors: 1 };
        if (z === 'farm' && opts.plots) return { w: 12 + rand() * 6, d: 10 + rand() * 5, set: 8 + rand() * 12, gap: 25 + rand() * 50, floors: rand() < 0.3 ? 2 : 1 };
        return { w: 10 + rand() * 6, d: 9 + rand() * 6, set: 3.5 + rand() * 3, gap: 2.5 + rand() * 4, floors: rand() < 0.3 ? 2 : 1 };
      case 'warehouse':
        if (z === 'rural') return { w: 18 + rand() * 12, d: 14 + rand() * 8, set: 20 + rand() * 30, gap: 90 + rand() * 160, floors: 1 };
        if (z === 'farm' && opts.plots) return { w: 20 + rand() * 14, d: 14 + rand() * 8, set: 15 + rand() * 20, gap: 30 + rand() * 60, floors: 1 };
        // big sheds with a truck yard in front
        if (IND.has(z)) return { w: 40 + rand() * 40, d: 30 + rand() * 24, set: 9 + rand() * 6, gap: 3 + rand() * 4, floors: 1 };
        return { w: 26 + rand() * 30, d: 22 + rand() * 20, set: 3 + rand() * 3, gap: 2.5 + rand() * 4, floors: 1 };
      case 'workshop':
      case 'garage':
        return { w: 14 + rand() * 8, d: 12 + rand() * 8, set: 2 + rand() * 2.5, gap: 1.5 + rand() * 3, floors: 1 };
      case 'motel':
        return { w: 34 + rand() * 12, d: 24 + rand() * 4, set: 3, gap: 6, floors: 2 };
      case 'hotel':
        if (z === 'deco') return { w: 22 + rand() * 16, d: 16 + rand() * 10, set: 1.5 + rand() * 3, gap: 1.5 + rand() * 3, floors: 3 + Math.floor(rand() * 3) };
        return { w: 30 + rand() * 20, d: 22 + rand() * 12, set: 3, gap: 4, floors: tall(8, 32) };
      case 'office':
      case 'apartment':
        if (big) {
          // the core fills its blocks: deep, broad towers almost shoulder to shoulder
          const floors = tall(z === 'financial' ? 12 : 8, 62);
          // the taller towers often stand back behind a plaza
          return { w: 26 + rand() * 26, d: 28 + rand() * 22, set: floors >= 14 && rand() < 0.4 ? 6 + rand() * 8 : 0.8 + rand() * 1.5, gap: 0.6 + rand() * 1.6, floors };
        }
        // Little Havana: terraced walk-ups wall to wall
        if (z === 'havana') return { w: 12 + rand() * 10, d: 16 + rand() * 8, set: 0.6, gap: 0.3 + rand() * 0.5, floors: 2 + Math.floor(rand() * 3) };
        if (z === 'resort' || z === 'condo') return { w: 28 + rand() * 18, d: 20 + rand() * 12, set: 3 + rand() * 4, gap: 3 + rand() * 5, floors: tall(5, 34) };
        return { w: 14 + rand() * 14, d: 14 + rand() * 12, set: 1 + rand() * 2, gap: 1 + rand() * 2.5, floors: 2 + Math.floor(rand() * 4) };
      default:
        if (z === 'havana') return { w: 8 + rand() * 9, d: 14 + rand() * 8, set: 0.6, gap: 0.3 + rand() * 0.5, floors: 1 + Math.floor(rand() * 3) };
        return z === 'midtown' || z === 'deco' || big
          ? { w: 10 + rand() * 14, d: 12 + rand() * 10, set: 0.6, gap: 0.8 + rand() * 1.5, floors: 1 + Math.floor(rand() * 3) }
          : { w: 11 + rand() * 9, d: 10 + rand() * 7, set: 1.5 + rand() * 2, gap: 1.5 + rand() * 2.5, floors: 1 + Math.floor(rand() * 2) };
    }
  };
  /** Yard trees wait until every building stands, then go only where the ground is free. */
  const yard: ['palm' | 'tree', Vec][] = [];
  /**
   * District dressing waits too: yard, sidewalk and lot props (`walk`: on a sidewalk or in a lot,
   * so roads and lots don't rule it out; `water`: must float), fences and hedges round yards.
   */
  interface Dress { type: Prop['type']; p: Vec; rot: number; r: number; walk?: boolean; water?: boolean; extra?: Partial<Prop> }
  const dress: Dress[] = [];

  const SUBURB = new Set<Z>(['suburb', 'westside', 'northside', 'tilted', 'uptown']);
  const LUSH = new Set<Z>(['grove', 'gables', 'villas', 'island']);
  const URBAN = new Set<Z>(['downtown', 'financial', 'midtown', 'havana', 'deco']);
  const CAFE = new Set<Z>(['deco', 'havana', 'midtown', 'downtown', 'resort', 'grove', 'financial']);
  const IND = new Set<Z>(['industrial', 'port', 'mixed']);
  const FARM = new Set<Z>(['rural', 'farm']);
  /** Shops and eateries with a service side out back. */
  const SERVICE = new Set<BuildingType>(['store', 'restaurant', 'bar', 'minimarket', 'fastfood', 'pharmacy', 'electronics', 'laundromat', 'barber', 'jewelry', 'gym', 'bank', 'nightclub']);
  const EATS = new Set<BuildingType>(['restaurant', 'bar', 'fastfood', 'nightclub']);
  /** A house's drive: brick and pavers in the leafy districts, mostly concrete elsewhere. */
  const driveSurf = (z: Z): Lot['surface'] => {
    const k = rand();
    if (z === 'villas' || z === 'island') return k < 0.5 ? 'brick' : k < 0.8 ? 'paver_drive' : 'concrete';
    if (LUSH.has(z)) return k < 0.35 ? 'brick' : k < 0.7 ? 'paver_drive' : 'concrete';
    if (z === 'havana') return k < 0.3 ? 'terracotta' : 'concrete';
    return k < 0.22 ? 'paver_drive' : 'concrete';
  };
  /** The look of a hedge, wall or fence (see Wall.style). */
  const wallStyle = (kind: Wall['kind'], z: Z, villa: boolean): string | undefined => {
    const k = rand();
    if (kind === 'hedge') return villa ? (k < 0.45 ? 'ficus' : k < 0.75 ? 'box' : 'flower') : k < 0.6 ? 'box' : k < 0.85 ? 'flower' : 'ficus';
    if (kind === 'wall') {
      if ((z === 'villas' || z === 'island' || z === 'grove') && k < 0.35) return 'coral';
      const pastel = ['stucco', 'stucco', 'peach', 'mint', 'sky'];
      return z === 'havana' || villa ? pastel[Math.floor(rand() * pastel.length)] : 'stucco';
    }
    if (kind === 'fence') return 'wood';
    return undefined;
  };
  /** A row of street lamps down the middle of a car park (local frame of a front rect). */
  const lotLights = (fr: ReturnType<typeof frontRect>, w: number, d: number) => {
    for (let u = 10; u < w - 6; u += 22)
      dress.push({ type: 'parking_light', p: add(fr.center, add(mul(fr.t, u - w / 2), mul(fr.n, 0))), rot: Math.atan2(fr.t[1], fr.t[0]), r: 0.3, walk: true });
    void d;
  };
  type FrontR = ReturnType<typeof frontRect>;
  /**
   * One building and everything that goes with it (roof, drive, yard, service side, car park out
   * back). `FR(x, w, d, setback)` is a rectangle along the frontage from position x, `atS(x)` the
   * point there on the clearance line: along the road (the old placement) or a plot's frame.
   */
  /**
   * A house on its own lot (Phase 2, home districts): the yard runs back to the lot's back line
   * (backV, from the house front), and the lot lines are fenced through fence() (once per line).
   */
  /** Set while a farmstead's buildings go up (the farmhouse gets a garden fence, the lot fence is drawn already). */
  let farmstead = false;
  let plotYard: { backV: number; uL?: number; uR?: number; yard?: Vec[]; failed?: boolean; fence: (kind: Wall['kind'], style: string | undefined) => void } | null = null;
  const raise = (L: L, side: 1 | -1, s: number, z: Z, t: BuildingType, d: ReturnType<typeof dims>, w: number, dd: number, r: FrontR, FR: (x: number, w: number, d: number, sb: number) => FrontR, atS: (x: number) => Vec): Building => {
      const extra: Partial<Building> = {};
      if (t === 'house' && rand() < (z === 'villas' || z === 'grove' || z === 'gables' ? 0.85 : 0.55)) extra.roof = 'terracotta';
      // modern villas: flat white roofs
      if (t === 'house' && (z === 'villas' || z === 'gables') && rand() < 0.3) extra.roof = 'membrane';
      // glass towers; painted roofs in the beach quarter
      if ((t === 'office' || t === 'apartment' || t === 'hotel') && d.floors >= 12 && rand() < 0.7) extra.roof = 'glass';
      else if (z === 'deco' && t !== 'house') extra.roof = 'pastel';
      else if ((z === 'resort' || z === 'condo' || z === 'havana' || z === 'grove') && t !== 'house' && rand() < 0.35) extra.roof = 'pastel';
      // (a farmstead's barn is a plain long box under its tin roof)
      const fp = footprint((farmstead || (opts.plots && FARM.has(z))) && t === 'warehouse' ? 'garage' : t, z === 'villas' || (t === 'house' && w > 18), w, dd, d.floors, rand);
      const { W: toW, b: bld } = addShaped(r, w, dd, fp, t, d.floors, extra);
      const lrect = (q: [number, number, number, number]) => [toW([q[0], q[1]]), toW([q[2], q[1]]), toW([q[2], q[3]]), toW([q[0], q[3]])];
      if (fp.garage) {
        // a driveway from the garage door to the street, often with the car on it
        const [g0, g1] = fp.garage;
        const dw = lrect([Math.min(g0[0], g1[0]) - 0.3, -d.set + 0.05, Math.max(g0[0], g1[0]) + 0.3, g0[1]]);
        addLot(dw, 'generic', t === 'house' ? driveSurf(z) : 'concrete');
        apron(L, toW([(g0[0] + g1[0]) / 2, -d.set]), side, Math.abs(g1[0] - g0[0]) / 2 + 0.6, 'concrete');
        const mid = toW([(g0[0] + g1[0]) / 2, g0[1] - 3]);
        prop('parked_car', mid, Math.atan2(r.n[1], r.n[0]), rand() < 0.45 ? {} : { vacant: true });
      }
      // no garage: a concrete drive down the side of the house, usually with the car on it
      let driveU: number | undefined;
      if (t === 'house' && !fp.garage && (FARM.has(z) || rand() < 0.8)) {
        const v1 = Math.min(dd * 0.5, dd - 1.5);
        for (const [a, b2] of [[w + 0.5, w + 3.5], [-3.5, -0.5]] as const) {
          const dw = lrect([a, -d.set + 0.05, b2, v1]);
          // (tested from just inside the sidewalk's edge: the road's own clearance ends there)
          if (blocked(lrect([a, -d.set + 0.7, b2, v1]), 0.2)) continue;
          addLot(dw, 'generic', FARM.has(z) ? 'gravel' : driveSurf(z));
          driveU = (a + b2) / 2;
          apron(L, toW([driveU, -d.set]), side, 2, 'concrete');
          // (in the island, villa and grove districts some people get about in a golf cart instead)
          if ((z === 'island' || z === 'villas' || z === 'grove' || z === 'gables') && rand() < 0.14) prop('extra', toW([driveU, v1 - 1.8]), Math.atan2(r.n[1], r.n[0]) + Math.PI / 2, { sp: 'golf_cart' });
          else prop('parked_car', toW([driveU, v1 - 2.7]), Math.atan2(r.n[1], r.n[0]), rand() < 0.72 ? {} : { vacant: true });
          break;
        }
      }
      if (fp.court && t === 'motel') {
        const c = fp.court;
        const pk = lrect([c[0] + 0.5, 0.2, c[2] - 0.5, c[3] - 0.5]);
        addLot(pk, 'parking', 'parking', false);
        // cars nose-in along the rooms
        for (let u = c[0] + 2; u < c[2] - 2; u += 2.7) if (rand() < 0.5) prop('parked_car', toW([u, c[3] - 3.2]), Math.atan2(-r.n[1], -r.n[0]) + Math.PI);
      }
      if (fp.court && t === 'house') {
        // a pool in the villa's courtyard, on a travertine deck
        const c = fp.court;
        const m = 1.6;
        if (c[2] - c[0] > 5 && c[3] - c[1] > 5) {
          addLot(lrect([c[0] + 0.1, c[1] + 0.1, c[2] - 0.1, c[3] - 0.1]), 'generic', 'travertine', false);
          addLot(lrect([c[0] + m, c[1] + m, c[2] - m, c[3] - m]), 'water', 'water', false);
        }
      }
      dressBuilding(L, r, w, dd, d.set, fp, toW, bld, t, z, driveU);
      if ((t === 'warehouse' || t === 'workshop' || t === 'garage') && FARM.has(z) && d.set > 2.5) {
        // the farm drive: gravel from the road to the barn doors
        const du0 = w * 0.5 - 3;
        if (!blocked(lrect([du0, -d.set + 0.7, du0 + 6, -0.4]), 0.1)) {
          addLot(lrect([du0, -d.set + 0.05, du0 + 6, -0.05]), 'generic', 'gravel');
          apron(L, toW([du0 + 3, -d.set]), side, 3.2, 'concrete');
        }
      }
      if (t === 'warehouse' && IND.has(z) && d.set > 7) {
        // the truck yard in front: worn concrete, a trailer or two at the dock, a wide curb cut
        const yd = FR(s, w, d.set - 0.3, 0.15);
        addLot(yd.poly, 'generic', 'slab', false);
        apron(L, atS(s + w * 0.5), side, Math.min(7, w * 0.25), 'concrete');
        const ang = Math.atan2(r.t[1], r.t[0]);
        const nT = w > 55 && rand() < 0.6 ? 2 : rand() < 0.75 ? 1 : 0;
        for (let k = 0; k < nT; k++) dress.push({ type: 'extra', p: add(yd.center, add(mul(r.t, (k - (nT - 1) / 2) * 16 + (rand() - 0.5) * 4), mul(r.n, (d.set - 0.3) / 2 - 2.6))), rot: ang, r: 1.4, walk: true, extra: { sp: 'trailer' } });
        // dock bumpers along the front wall, a box truck backed up to one bay, a guard at the gate
        edges.push({ kind: 'bumpers', pts: [add(r.center, add(mul(r.t, -w * 0.4), mul(r.n, -dd / 2 - 0.3))), add(r.center, add(mul(r.t, w * 0.4), mul(r.n, -dd / 2 - 0.3)))] });
        if (rand() < 0.55) dress.push({ type: 'extra', p: add(r.center, add(mul(r.t, (rand() - 0.5) * w * 0.6), mul(r.n, -dd / 2 - 4.4))), rot: Math.atan2(-r.n[1], -r.n[0]), r: 1.4, walk: true, extra: { sp: 'box_truck' } });
        if (w > 40 && d.set > 12 && rand() < 0.6) {
          const g = add(L.line.at(s + w * 0.5 + Math.min(7, w * 0.25) + 3).p, mul(right(L.line.at(s + w * 0.5).t), side * (L.half + L.r.sidewalk + 3.2)));
          dress.push({ type: 'extra', p: g, rot: ang, r: 1.2, walk: true, extra: { sp: 'guard_booth' } });
        }
        for (let k = 0; k < 3; k++) if (rand() < 0.5) dress.push({ type: 'decal', p: add(yd.center, add(mul(r.t, (rand() - 0.5) * w * 0.8), mul(r.n, (rand() - 0.5) * (d.set - 2)))), rot: rand() * 6, r: 0.1, walk: true, extra: { sp: 'oil', w: 1.4 + rand() } });
      }
      // (back yards, pools included, are planned in dressBuilding)
      if (rand() < (TREES[z] ?? 0.15)) yard.push([rand() < 0.55 ? 'palm' : 'tree', add(add(r.center, mul(r.n, dd / 2 + 6 + rand() * 6)), mul(r.t, (rand() - 0.5) * w))]);
      if (((t === 'store' || t === 'restaurant' || t === 'office') && rand() < 0.12) || (t === 'apartment' && !URBAN.has(z) && rand() < 0.5)) {
        // a car park out back, with a drive down the side of the building to the street (on
        // whichever side is free); no way in, no car park
        const back = d.set + dd + 1;
        for (const right of [true, false]) {
          const u0 = right ? s + w + 0.4 : s - 4.2;
          const pk = FR(right ? s : s - 4.6, Math.max(14, w + 4.6), 16, back);
          const drive = FR(u0, 3.8, back + 0.6, 0);
          if (blocked(pk.poly, 0.4) || blocked(FR(u0, 3.8, back - 0.1, 0.7).poly, 0.3)) continue;
          addLot(pk.poly, 'parking', 'parking');
          addLot(drive.poly, 'generic', 'asphalt');
          apron(L, atS(u0 + 1.9), side, 2.7, 'asphalt');
          parkCars(pk.poly, 0.35);
          if (t === 'apartment') {
            // covered parking: a solar canopy over the far row (the cars under it are hidden by its roof)
            const P = pk.poly;
            let bi = 0, bd = -1;
            for (let i = 0; i < 4; i++) {
              const a = P[i], b2 = P[(i + 1) % 4];
              if (dist(a, b2) < 12) continue;
              const m = dist(mul(add(a, b2), 0.5), r.center);
              if (m > bd) [bd, bi] = [m, i];
            }
            const a = P[bi], b2 = P[(bi + 1) % 4];
            const inw = norm(sub(centroid(P), mul(add(a, b2), 0.5)));
            const along = norm(sub(b2, a));
            const p0 = add(add(a, mul(inw, 2.5)), mul(along, 1)), p1 = add(add(b2, mul(inw, 2.5)), mul(along, -1));
            edges.push({ kind: 'canopy', pts: [p0, p1] });
            for (let i = props.length - 1; i >= 0; i--) if (props[i].type === 'parked_car' && segDist([props[i].x, props[i].y], p0, p1) < 2.6) props.splice(i, 1);
          }
          break;
        }
      }
      return bld;
  };
  const TREES: Partial<Record<Z, number>> = { suburb: 0.6, gables: 0.75, grove: 0.85, westside: 0.5, villas: 0.9, northside: 0.4, tilted: 0.4, uptown: 0.4, island: 0.5 };
  // --- plots first (city overhaul Phase 2): block -> plots -> one building per plot ------------------
  /** Districts laid out plot by plot (the rest still walk along their streets). */
  const PLOTTED = new Set<Z>(opts.plots ? ['downtown', 'financial', 'midtown', 'havana', 'deco', 'resort', 'condo'] : []);
  const PLOT_OPTS: Partial<Record<Z, PlotOpts>> = {
    downtown: { area: () => 1300 + rand() * 2600, depth: 52, minFront: 16, minArea: 450 },
    financial: { area: () => 1500 + rand() * 2800, depth: 55, minFront: 18, minArea: 500 },
    midtown: { area: () => 650 + rand() * 1300, depth: 42, minFront: 12, minArea: 280 },
    // Little Havana: narrow plots, walk-ups to the sidewalk, courtyards behind
    // (now and then a wide plot, room for a courtyard walk-up or a small square)
    havana: { area: () => (rand() < 0.12 ? 2200 + rand() * 800 : 280 + rand() * 420), depth: 30, minFront: 8, minArea: 150 },
    // the beach quarter: deco hotels and apartments along the street
    deco: { area: () => 450 + rand() * 650, depth: 36, minFront: 12, minArea: 240 },
    // resort hotels and condo towers, a pool deck behind each
    resort: { area: () => 1500 + rand() * 2200, depth: 55, minFront: 22, minArea: 700 },
    condo: { area: () => 1300 + rand() * 2000, depth: 52, minFront: 20, minArea: 600 },
  };
  // --- house lots (home districts): each house's lot runs from the street back to the line halfway to
  // the street behind (the back yards meet there), its side lines halfway between neighbours
  const HOMES = new Set<Z>(opts.plots ? ['suburb', 'westside', 'northside', 'tilted', 'grove', 'gables', 'villas', 'island', 'uptown'] : []);
  /** Industrial districts: each shed or workshop on its own lot, a court in front, a fenced work yard behind. */
  const WORKS = new Set<Z>(opts.plots ? ['industrial', 'port', 'mixed'] : []);
  const WORK_TYPES = new Set<BuildingType>(['warehouse', 'workshop', 'garage']);
  /** One setback a street side (varied a metre or so house to house). */
  const streetSet = new Map<L, [number, number]>();
  /** The house lots, for the interior pass to leave alone. */
  const homeYards: Vec[][] = [];
  /** Private villa docks so far (the area each takes on the water). */
  const privateDocks: Vec[][] = [];
  /** Lot lines already fenced (samples 1 m apart): the neighbour's side of a shared line is skipped. */
  const fencedAt = new Hash<Vec>(16);
  const fencedNear = (p: Vec) => [...fencedAt.query(p[0] - 0.7, p[1] - 0.7, p[0] + 0.7, p[1] + 0.7)].some((q) => dist(p, q) < 0.7);
  /** Fence along a polyline, leaving out the stretches a neighbour has fenced already. */
  const fenceLine = (pts: Vec[], kind: Wall['kind'], style: string | undefined) => {
    const sm: { p: Vec; e: number; keep: boolean }[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const m = Math.max(1, Math.round(dist(a, b)));
      for (let j = i === 0 ? 0 : 1; j <= m; j++) {
        const p = add(a, mul(sub(b, a), j / m));
        sm.push({ p, e: j === m ? -1 - i : i, keep: !fencedNear(p) });
      }
    }
    let run: typeof sm = [];
    const flush = () => {
      if (run.length >= 2 && dist(run[0].p, run[run.length - 1].p) > 1.5)
        fences.push({ kind, style, pts: run.filter((r, j) => j === 0 || j === run.length - 1 || r.e < 0).map((r) => r.p) });
      run = [];
    };
    for (const x of sm) {
      if (x.keep) run.push(x);
      else flush();
    }
    flush();
    for (const x of sm) if (x.keep) fencedAt.add(x.p, x.p[0], x.p[1], x.p[0], x.p[1]);
  };
  /** How far back from road L's centre line (on that side, at x) the lot reaches: where another road is as near. */
  const backAt = (L: L, side: 1 | -1, x: number, v0: number, max = 80) => {
    const a = L.line.at(Math.max(0, Math.min(L.line.length, x)));
    const nn = mul(right(a.t), side);
    let v = v0;
    for (; v < max; v += 2) {
      const q = add(a.p, mul(nn, v));
      if (wet(q)) return v - 2;
      let near = Infinity;
      for (const sg of segs.query(q[0] - v, q[1] - v, q[0] + v, q[1] + v)) if (sg.L !== L && sg.a !== sg.b) near = Math.min(near, segDist(q, sg.a, sg.b));
      if (near <= v) return v;
    }
    return v;
  };
  const plottedBlocks = new Set<(typeof net.blocks)[number]>();
  for (const blk of net.blocks) {
    if (blk.reserved || !blk.tags.some((tg) => tg.k === 'road')) continue;
    const z = zoneAt(centroid(blk.pts));
    if (PLOTTED.has(z) && blk.zone && PLOTTED.has(blk.zone as Z)) plottedBlocks.add(blk);
  }
  const plotted = new PolySet([...plottedBlocks].map((b) => b.pts));
  /** The road line a frontage runs along (its middle is on the line's centre). */
  const lineOf = (pts: Vec[]): L | null => {
    const i = Math.floor((pts.length - 1) / 2);
    const m = mul(add(pts[i], pts[i + 1]), 0.5);
    let best: L | null = null, bd = 6;
    for (const sg of segs.query(m[0] - 8, m[1] - 8, m[0] + 8, m[1] + 8)) {
      if (!sg.L || sg.a === sg.b) continue;
      const d0 = segDist(m, sg.a, sg.b);
      if (d0 < bd) (bd = d0), (best = sg.L as L);
    }
    return best;
  };
  let plotCount = 0, plotBuilt = 0;
  const placePlot = (pl: Plot, z: Z, blockState: { plaza: boolean }) => {
    plotCount++;
    const fronts = pl.fronts
      .filter((f) => f.len >= 8)
      .map((f) => ({ f, L: lineOf(f.pts) }))
      .filter((x): x is { f: Plot['fronts'][number]; L: L } => !!x.L && !x.L.up && x.L.r.kind !== 'highway' && x.L.r.kind !== 'alley');
    if (!fronts.length) return;
    // a row along the plot's main street; corner plots get rows along their other streets too, so
    // the buildings wrap the corner instead of leaving it empty
    let special = false;
    const rowOn = (f: Plot['fronts'][number], L: L, first: boolean): void => {
    const { o, t: tt, n, bulge } = frontFrame(f, pl.pts);
    const ang = Math.atan2(tt[1], tt[0]);
    const vF = bulge + L.half;
    let vmax = 0;
    for (const p of pl.pts) vmax = Math.max(vmax, dot2(sub(p, o), n));
    const mid = f.len / 2;
    /** The stretch along the street the plot covers between depths va and vb (from the clearance line). */
    /** Clear of every road's carriageway and sidewalks (a corner plot's second street too). */
    const clearAt = (p: Vec) => {
      for (const sg of segs.query(p[0] - 1, p[1] - 1, p[0] + 1, p[1] + 1)) if (segDist(p, sg.a, sg.b) < sg.clear + 0.5) return false;
      return true;
    };
    /** The free stretch of the plot at depth v: inside the plot and clear of the roads, round the middle. */
    const freeSpan = (v: number): [number, number] | null => {
      const sp = spanAt(pl, o, tt, n, vF + v, mid);
      if (!sp) return null;
      const P = (u: number): Vec => add(o, add(mul(tt, u), mul(n, vF + v)));
      let c = Math.min(Math.max(mid, sp[0] + 0.5), sp[1] - 0.5);
      if (!clearAt(P(c))) {
        let found = false;
        for (let k = 2; k < sp[1] - sp[0] && !found; k += 2)
          for (const u of [c - k, c + k])
            if (u > sp[0] && u < sp[1] && clearAt(P(u))) {
              c = u;
              found = true;
              break;
            }
        if (!found) return null;
      }
      let lo = c, hi = c;
      while (lo - 1 > sp[0] && clearAt(P(lo - 1))) lo -= 1;
      while (hi + 1 < sp[1] && clearAt(P(hi + 1))) hi += 1;
      return [Math.max(sp[0], lo - 0.5), Math.min(sp[1], hi + 0.5)];
    };
    const span = (va: number, vb: number): [number, number] | null => {
      let lo = -Infinity, hi = Infinity;
      for (const v of [va, (va + vb) / 2, vb]) {
        const sp = freeSpan(v);
        if (!sp) return null;
        lo = Math.max(lo, sp[0]);
        hi = Math.min(hi, sp[1]);
      }
      return hi - lo > 1 ? [lo, hi] : null;
    };
    /** A rectangle in the plot's frame: from u along the street, w wide, d deep, sb back from the clearance line. */
    const PR = (u: number, w: number, d: number, sb: number): FrontR => {
      const c = add(o, add(mul(tt, u + w / 2), mul(n, vF + sb + d / 2)));
      return { poly: clockwise(rectPoly(c, w, d, ang)), facing: mul(n, -1), center: c, t: tt, n };
    };
    const atU = (u: number): Vec => add(o, add(mul(tt, u), mul(n, vF)));
    // which side of the road line the plot is on (for the curb cuts)
    const pr = L.line.project(atU(mid));
    const side: 1 | -1 = dot2(n, right(L.line.at(pr.s).t)) > 0 ? 1 : -1;
    const area = Math.abs(polyArea(pl.pts));
    const depth = vmax - vF;
    if (depth < 9) return;

    // a plaza: at most one a block, on a big downtown plot
    if (first && (z === 'downtown' || z === 'financial') && !blockState.plaza && area > 1100 && rand() < 0.22) {
      const dz = Math.min(depth - 1, 22 + rand() * 14);
      const sp = span(0.3, dz);
      if (sp && sp[1] - sp[0] > 18) {
        const r = PR(sp[0] + 0.8, sp[1] - sp[0] - 1.6, dz - 0.3, 0.3);
        if (!blocked(r.poly, 0.2)) {
          blockState.plaza = true;
          addLot(r.poly, 'plaza', rand() < 0.5 ? 'plaza' : 'pavers');
          const W = sp[1] - sp[0] - 1.6;
          // trees in rows, benches between, a fountain in the middle of the bigger ones
          const cols = Math.max(2, Math.floor(W / 9)), rows = Math.max(1, Math.floor((dz - 4) / 9));
          for (let i = 0; i < cols; i++)
            for (let j = 0; j < rows; j++) {
              const u = sp[0] + 0.8 + ((i + 0.5) * W) / cols, v = 0.3 + ((j + 0.5) * (dz - 0.3)) / rows;
              const p = add(o, add(mul(tt, u), mul(n, vF + v)));
              if (W > 30 && dz > 20 && i === Math.floor(cols / 2) && j === Math.floor(rows / 2)) prop('fountain', p, ang);
              else prop(rand() < 0.4 ? 'palm' : 'tree', p);
              if (j === 0 && i < cols - 1) prop('bench', add(p, mul(tt, W / cols / 2)), ang);
            }
          plotBuilt++;
          special = true;
          return;
        }
      }
    }
    // a car park now and then
    if (first && rand() < (z === 'midtown' ? 0.1 : 0.05) && area > 500) {
      // the painted car park where one fits
      for (const tp of TEMPLATES.length ? tplFor('carpark', o) : []) {
        const sp = span(1, tp.size[1] + 1);
        if (!sp || sp[1] - sp[0] < tp.size[0] + 1) continue;
        const u0 = (sp[0] + sp[1]) / 2 - tp.size[0] / 2;
        if (placeTpl(tp, add(o, add(mul(tt, u0), mul(n, vF + 1))), tt, n, tp.size[0], tp.size[1], tp.mirror !== false && rand() < 0.5, L, side)) {
          plotBuilt++;
          special = true;
          return;
        }
      }
      const dz = Math.min(depth - 1, 30);
      const sp = span(0.4, dz);
      if (sp && sp[1] - sp[0] > 16 && dz > 14) {
        const w = sp[1] - sp[0] - 1;
        const r = PR(sp[0] + 0.5, w, dz - 0.4, 0.4);
        if (!blocked(r.poly, 0.3)) {
          addLot(r.poly, 'parking', 'parking');
          apron(L, atU(sp[0] + 0.5 + w / 2), side, 3.2, 'asphalt');
          parkCars(r.poly, 0.6);
          lotLights(r, w, dz);
          plotBuilt++;
          special = true;
          return;
        }
      }
    }

    // the buildings: a row along the plot's street, each squared to it on the district's setback
    // line. Downtown they stand shoulder to shoulder (a street wall of varied widths and heights),
    // elsewhere with gaps between; a tower may take the whole plot.
    // (Havana and the beach quarter too: walk-ups and deco fronts to the sidewalk, but only the core
    // fills its plots to the back line; their courtyards stay open)
    const street = z === 'downtown' || z === 'financial' || z === 'havana' || z === 'deco';
    const fill = z === 'downtown' || z === 'financial';
    const front = span(1, 10);
    if (!front) return;
    const rowKinds: TemplateKind[] =
      (
        {
          downtown: ['plaza', 'plaza', 'hotel', 'hotel', 'pocket', 'nightclub', 'podium', 'podium'],
          financial: ['plaza', 'plaza', 'hotel', 'hotel', 'pocket', 'nightclub', 'podium', 'podium', 'podium'],
          midtown: ['plaza', 'hotel', 'pocket', 'nightclub', 'cafe', 'aptcourt'],
          resort: ['hotel', 'hotel', 'pocket', 'nightclub', 'aptcourt'],
          deco: ['hotel', 'pocket', 'nightclub', 'nightclub', 'cafe', 'cafe'],
          havana: ['hcourt', 'hcourt', 'cafe', 'cafe', 'hsquare'],
          condo: ['aptcourt', 'aptcourt', 'pocket'],
        } as Partial<Record<Z, TemplateKind[]>>
      )[z] ?? [];
    if (first && rowKinds.length && TEMPLATES.length && rand() < (z === 'havana' ? 0.5 : 0.22)) {
      // a kind picked at random first; where it won't fit the plot, the district's other kinds
      // (downtown's big plots are few: a pick that misses them wasted them)
      const rk = rowKinds[Math.floor(rand() * rowKinds.length)];
      const order = [rk, ...[...new Set(rowKinds)].filter((k) => k !== rk).sort(() => rand() - 0.5)];
      for (const tp of order.flatMap((k) => tplFor(k, o))) {
        const sp = span(1, tp.size[1] + 1);
        if (!sp || sp[1] - sp[0] < tp.size[0] + 1) continue;
        const u0 = (sp[0] + sp[1]) / 2 - tp.size[0] / 2;
        if (placeTpl(tp, add(o, add(mul(tt, u0), mul(n, vF + 1))), tt, n, tp.size[0], tp.size[1], tp.mirror !== false && rand() < 0.5, null, 1)) {
          plotBuilt++;
          return;
        }
      }
    }
    let u = front[0] + (street ? 0.3 : 0.8 + rand() * 2);
    const uEnd = front[1] - (street ? 0.3 : 0.8);
    let vBack = 0, built = 0;
    for (let k = 0; k < 10 && uEnd - u >= 8; k++) {
      const ty = pick(z);
      const d = dims(z, ty);
      const big = ty === 'office' || ty === 'apartment' || ty === 'hotel';
      const set = street ? Math.min(d.set, 2) + (big && d.floors >= 14 && rand() < 0.3 ? 4 + rand() * 6 : 0) : d.set;
      const room = depth - set - 0.6;
      if (room < 8) break;
      // downtown fills its plots nearly to the back line; elsewhere deep plots keep room behind
      let dd = fill ? Math.max(12, Math.min(room - 1.5 - rand() * 3, big ? 58 : 30)) : Math.min(d.d, room);
      if (!fill && room > d.d + 16) dd = d.d;
      // midtown: most buildings run deep into their plot (shops with stores and flats behind), the rest
      // leave a back yard
      if (z === 'midtown' && rand() < 0.6) dd = Math.max(dd, Math.min(room - 2 - rand() * 5, 40));
      let w = big && street ? d.w * (1 + rand() * 0.4) : d.w * (0.9 + rand() * 0.3);
      // no sliver left over at the end of the row
      if (uEnd - (u + w) < 9) w = uEnd - u;
      let done = false;
      for (const kd of first ? [1, 0.75, 0.55] : [1, 0.75, 0.55, 0.4]) {
        const ddd = dd * kd;
        if (ddd < 8) break;
        const sp = span(set + 0.2, set + ddd - 0.2);
        if (!sp) continue;
        const u0 = Math.max(u, sp[0] + 0.3), u1 = Math.min(u + w, sp[1] - 0.3);
        const ww = Math.min(70, u1 - u0);
        if (ww < 8) continue;
        const r = PR(u0, ww, ddd, set);
        if (blocked(r.poly, street ? 0.15 : 0.3)) continue;
        const bld = raise(L, side, 0, z, ty, { ...d, set }, ww, ddd, r, (x, w2, d2, sb) => PR(u0 + x, w2, d2, sb), (x) => atU(u0 + x));
        bld.plot = true;
        vBack = Math.max(vBack, set + ddd);
        u = u0 + ww + (street ? 0.2 + rand() * 0.5 : 1.5 + rand() * 4.5);
        done = true;
        built++;
        break;
      }
      if (!done) u += 5;
    }
    if (!built) return;
    if (first) plotBuilt++;
    // the rest of the plot behind the row: a car park if there is room (connectLots gives it a drive)
    const vb = vBack + 1.2;
    let vEnd = vb;
    while (vEnd + 2 < depth - 0.6 && span(vb, vEnd + 2)) vEnd += 2;
    const back = span(vb, vEnd);
    const BW = back ? back[1] - back[0] - 1.2 : 0, BD = vEnd - vb;
    const B = (u: number, v: number): Vec => add(o, add(mul(tt, (back ? back[0] : 0) + 0.6 + u), mul(n, vF + vb + v)));
    if (back && (z === 'havana' || z === 'deco') && BD >= 7 && BW >= 8) {
      // a courtyard: pavers, a shade tree, tables
      const cy = PR(back[0] + 0.6, BW, BD, vb);
      if (!blocked(cy.poly, 0.3)) {
        addLot(cy.poly, 'generic', rand() < 0.6 ? 'pavers' : 'plaza');
        prop(rand() < 0.5 ? 'tree' : 'palm', B(BW * (0.3 + rand() * 0.4), BD * (0.4 + rand() * 0.2)));
        for (let k = 0; k < 1 + Math.floor(rand() * 2); k++) dress.push({ type: 'patio_set', p: B(1.5 + rand() * (BW - 3), 1.5 + rand() * (BD - 3)), rot: rand(), r: 1.1, walk: true });
        if (rand() < 0.4) dress.push({ type: 'extra', p: B(BW - 1, BD - 1), rot: ang, r: 0.6, walk: true, extra: { sp: 'pot_cluster' } });
      }
    } else if (back && (z === 'resort' || z === 'condo') && BD >= 14 && BW >= 16) {
      // the pool deck: travertine, a long pool, loungers along it, palms at the corners
      const dk = PR(back[0] + 0.6, BW, BD, vb);
      if (!blocked(dk.poly, 0.3)) {
        addLot(dk.poly, 'generic', 'travertine');
        const pw = Math.min(BW - 7, 26), pd = Math.min(BD - 7, 11);
        const pu = (BW - pw) / 2, pv = 2.5 + rand() * Math.max(0, BD - pd - 6);
        addLot(PR(back[0] + 0.6 + pu, pw, pd, vb + pv).poly, 'water', 'water');
        for (let u = pu + 1; u < pu + pw - 1; u += 2.4) if (rand() < 0.8) dress.push({ type: 'extra', p: B(u, pv + pd + 1.6), rot: ang + Math.PI, r: 1, walk: true, extra: { sp: 'lounger_pair' } });
        for (const [u, v] of [[1.5, 1.5], [BW - 1.5, 1.5], [1.5, BD - 1.5], [BW - 1.5, BD - 1.5]] as const) prop('palm', B(u, v));
        if (rand() < 0.7) dress.push({ type: 'extra', p: B(pu - 2, pv + pd / 2), rot: rand() * 6, r: 1.2, walk: true, extra: { sp: 'umbrella_patio_teal' } });
      }
    } else if (!street && back && BD >= 13 && BW >= 14) {
      const pk = PR(back[0] + 0.6, BW, BD, vb);
      if (!blocked(pk.poly, 0.3)) {
        addLot(pk.poly, 'parking', 'parking');
        parkCars(pk.poly, 0.45);
      }
    }
    };
    rowOn(fronts[0].f, fronts[0].L, true);
    if (!special) for (const x of fronts.slice(1, 3)) if (x.f.len >= 14) rowOn(x.f, x.L, false);
  };
  for (const blk of plottedBlocks) {
    const z = zoneAt(centroid(blk.pts));
    const o = PLOT_OPTS[z];
    if (!o) continue;
    const state = { plaza: false };
    for (const pl of splitPlots(blk, o, rand)) placePlot(pl, z, state);
  }
  if (PLOTTED.size) console.log(`plots: ${plotCount} in ${plottedBlocks.size} blocks, ${plotBuilt} used`);

  for (const L of lines) {
    if (L.up || L.r.kind === 'alley' || L.r.kind === 'highway') continue;
    for (const side of [1, -1] as const) {
      let s = 6 + rand() * 4;
      let lastLine: number | null = null;
      while (s < L.line.length - 8) {
        const here = L.line.at(s).p;
        const z = zoneAt(here);
        if (z === 'park' || !TYPES[z].length || plotted.contains(add(here, mul(right(L.line.at(s).t), side * (L.half + 4))))) {
          s += 30;
          continue;
        }
        // instead of a building: a car park in town, a strip mall on a suburban main road, a tank farm
        const big4 = L.r.kind === 'avenue' || L.r.lanesF + L.r.lanesB >= 4;
        const roll = rand();
        if (URBAN.has(z) && roll < 0.045) {
          const w = 24 + rand() * 18, dd = 22 + rand() * 12;
          const fr = frontRect(L, s, side, w, dd, 0.5);
          if (s + w < L.line.length - 4 && !blocked(fr.poly, 0.3)) {
            addLot(fr.poly, 'parking', 'parking');
            apron(L, L.line.at(s + w / 2).p, side, 3.2, 'asphalt');
            parkCars(fr.poly, 0.6);
            lotLights(fr, w, dd);
            s += w + 2;
            continue;
          }
        }
        if ((SUBURB.has(z) || z === 'westside' || z === 'mixed' || z === 'havana') && big4 && roll < 0.1) {
          // a strip mall: a car park in front, a row of shops behind it (mostly a painted template)
          if (TEMPLATES.length && rand() < 0.75) {
            const r2 = rand();
            let tw = 0;
            for (const k of (r2 < 0.55 ? ['stripmall', 'cardealer', 'carwash'] : r2 < 0.8 ? ['cardealer', 'stripmall'] : ['carwash', 'stripmall']) as TemplateKind[]) if (!tw) tw = tplOnStreet(k, L, s, side);
            if (tw) {
              s += tw + 3;
              continue;
            }
          }
          const nShops = 3 + Math.floor(rand() * 4), sw = 9 + rand() * 4, W2 = nShops * sw, lotD = 20 + rand() * 6, shopD = 14 + rand() * 4;
          const whole = frontRect(L, s, side, W2, lotD + shopD, 0.5);
          if (s + W2 < L.line.length - 4 && !blocked(whole.poly, 0.4)) {
            const lot = frontRect(L, s, side, W2, lotD, 0.5);
            addLot(lot.poly, 'parking', 'parking', false);
            for (const k of W2 > 40 ? [0.2, 0.8] : [0.5]) apron(L, L.line.at(s + W2 * k).p, side, 3.2, 'asphalt');
            parkCars(lot.poly, 0.45);
            lotLights(lot, W2, lotD);
            const kinds: BuildingType[] = ['store', 'store', 'restaurant', 'store', 'bar', 'fastfood', 'pharmacy', 'laundromat', 'barber', 'gym', 'fastfood', 'electronics'];
            for (let k = 0; k < nShops; k++) {
              const sh = frontRect(L, s + k * sw, side, sw, shopD, 0.5 + lotD);
              addBuilding(sh.poly, kinds[Math.floor(rand() * kinds.length)], 1, sh.facing, { roof: 'membrane' });
            }
            // the service lane behind: dumpsters
            for (let k = 0; k < nShops; k += 2) dress.push({ type: 'dumpster', p: add(whole.center, add(mul(whole.t, (k + 0.5) * sw - W2 / 2), mul(whole.n, (lotD + shopD) / 2 + 2))), rot: Math.atan2(whole.t[1], whole.t[0]), r: 1.2 });
            reserve(whole.poly);
            s += W2 + 3;
            continue;
          }
        }
        if (z === 'industrial' && roll < 0.06) {
          // tank farm behind a chain-link fence
          const w = 26 + rand() * 14, dd = 24 + rand() * 10;
          const fr = frontRect(L, s, side, w, dd, 3);
          if (s + w < L.line.length - 4 && !blocked(fr.poly, 0.5)) {
            addLot(fr.poly, 'generic', opts.plots ? 'gravel' : 'concrete');
            // the bund: a low concrete wall round the tanks, to hold a spill
            if (opts.plots) {
              const bund = rectPoly(fr.center, w - 4, dd - 5, Math.atan2(fr.t[1], fr.t[0]));
              fences.push({ kind: 'barrier', pts: [...bund, bund[0]] });
            }
            const n = 1 + Math.floor(rand() * 3);
            for (let k = 0; k < n; k++) dress.push({ type: 'tank', p: add(fr.center, mul(fr.t, ((k + 0.5) / n - 0.5) * w)), rot: 0, r: 0.5, walk: true });
            const [a, b, c2, d2] = fr.poly;
            fences.push({ kind: 'chainlink', pts: [mul(add(a, b), 0.5), b, c2, d2, a, add(a, mul(sub(b, a), 0.35))] });
            s += w + 4;
            continue;
          }
        }
        if (opts.plots && FARM.has(z) && rand() < (z === 'farm' ? 0.75 : 0.55)) {
          // the painted farmyard now and then
          if (TEMPLATES.length && rand() < 0.3) {
            const fw = tplOnStreet('farmyard', L, s, side, 2, 'house');
            if (fw) {
              s += fw + (z === 'rural' ? 70 + rand() * 160 : 25 + rand() * 90);
              lastLine = null;
              continue;
            }
          }
          // a farmstead: the farmhouse near the road, the barn behind it to one side with a gravel
          // farmyard in front and its work yard behind, the whole lot fenced post-and-rail; open
          // fields between one farm and the next
          const F = 70 + rand() * 50;
          const P = (x: number, v: number): Vec => {
            const a = L.line.at(x);
            return add(a.p, mul(right(a.t), side * v));
          };
          let done = false;
          if (s + F < L.line.length - 6) {
            const hw = 12 + rand() * 5, hd = 10 + rand() * 4, hs = 12 + rand() * 12;
            const left = rand() < 0.5;
            const bw = 20 + rand() * 12, bd = 14 + rand() * 6, bs = hs + hd + 16 + rand() * 10;
            const hu = left ? 6 + rand() * 6 : F - hw - 6 - rand() * 6;
            const bu = Math.max(4, Math.min(F - bw - 4, left ? hu + hw + 8 + rand() * 12 : hu - bw - 8 - rand() * 12));
            const xs = [s, s + F / 2, s + F];
            const need = L.half + bs + bd + 24;
            const b = xs.map((x) => backAt(L, side, x, L.half + 10, 170));
            const withBarn = Math.min(...b) >= need + 2 && (left ? bu >= hu + hw + 6 : bu + bw <= hu - 6);
            const backV = withBarn ? need : Math.min(...b, L.half + hs + hd + 30) - 1;
            const hr = frontRect(L, s + hu, side, hw, hd, hs);
            const br = frontRect(L, s + bu, side, bw, bd, bs);
            if (backV > L.half + hs + hd + 9 && !blocked(hr.poly, 0.5) && (!withBarn || !blocked(br.poly, 0.5))) {
              const ground = clockwise([P(s, L.half + 0.5), P(s + F, L.half + 0.5), P(s + F, backV), P(s + F / 2, backV), P(s, backV)]);
              homeYards.push(ground);
              // (the crops run up to the yards; only the house garden is lawn)
              const gu0 = Math.max(1, hu - 7), gu1 = Math.min(F - 1, hu + hw + 7);
              addLot(clockwise([P(s + gu0, L.half + 1), P(s + gu1, L.half + 1), P(s + gu1, L.half + hs + hd + 9), P(s + gu0, L.half + hs + hd + 9)]), 'generic', 'lawn_dry', false);
              fenceLine([P(s, L.half + 1.5), P(s, backV), P(s + F / 2, backV), P(s + F, backV), P(s + F, L.half + 1.5)], 'fence', 'wood');
              const FRf = (x: number, ww: number, d2: number, sb: number) => frontRect(L, x, side, ww, d2, sb);
              const atF = (x: number) => L.line.at(x).p;
              farmstead = true;
              const dh = { w: hw, d: hd, set: hs, gap: 0, floors: rand() < 0.4 ? 2 : 1 };
              raise(L, side, s + hu, z, 'house', dh, hw, hd, hr, FRf, atF).plot = true;
              farmstead = false;
              if (withBarn) {
                // the farmyard in front of the barn: gravel, a pickup, a trailer of hay
                const fy = frontRect(L, s + bu - 4, side, bw + 8, 11, bs - 11.3);
                addLot(fy.poly, 'generic', rand() < 0.5 ? 'gravel' : 'dirt', false);
                const ang = Math.atan2(fy.t[1], fy.t[0]);
                if (rand() < 0.6) prop('parked_car', add(fy.center, mul(fy.t, (rand() - 0.5) * bw * 0.6)), ang + (rand() < 0.5 ? 0 : Math.PI));
                for (let k = 0; k < 2 + Math.floor(rand() * 3); k++) dress.push({ type: 'hay_bale', p: add(fy.center, add(mul(fy.t, (rand() - 0.5) * (bw + 4)), mul(fy.n, (rand() - 0.5) * 7))), rot: 0, r: 0.9, walk: true });
                const db = { w: bw, d: bd, set: bs, gap: 0, floors: 1 };
                farmstead = true;
                raise(L, side, s + bu, z, 'warehouse', db, bw, bd, br, FRf, atF).plot = true;
                farmstead = false;
              }
              // a row of trees along the lot's back fence (a windbreak), now and then
              if (rand() < 0.5) for (let x = s + 4; x < s + F - 3; x += 7 + rand() * 4) yard.push(['tree', P(x, backV - 3)]);
              s += F + (z === 'rural' ? 70 + rand() * 160 : 25 + rand() * 90);
              lastLine = null;
              done = true;
            }
          }
          if (done) continue;
          s += 12;
          continue;
        }
        // a corner shop on the first lot of a street side, now and then (a painted template)
        if (lastLine === null && s < 14 && TEMPLATES.length && (SUBURB.has(z) || z === 'westside' || z === 'havana' || z === 'mixed') && rand() < 0.1) {
          let tw = 0;
          for (let s0 = 3; s0 < 20 && !tw; s0 += 1.5) tw = tplOnStreet('corner', L, s0, side);
          if (tw) {
            s += tw + 4;
            continue;
          }
        }
        const t = pick(z);
        const zt = TEMPLATES.length ? ZONE_TPL[z]?.[t] : undefined;
        const tk: [TemplateKind, number] | undefined = zt ? [zt[0][Math.floor(rand() * zt[0].length)], zt[1]] : TPL_BY_TYPE[t];
        if (tk && TEMPLATES.length && rand() < tk[1]) {
          const tw = tplOnStreet(tk[0], L, s, side, t === 'motel' ? 1 : 0.5, t);
          if (tw) {
            s += tw + 3;
            continue;
          }
        }
        const d = dims(z, t);
        const works = WORK_TYPES.has(t) && WORKS.has(z);
        const lotted = (t === 'house' && HOMES.has(z)) || works;
        if (lotted && !works) {
          let ss = streetSet.get(L);
          // (villas stand well back behind a walled forecourt)
          const base = () => (z === 'villas' ? 8 + rand() * 5 : z === 'island' ? 6 + rand() * 3 : LUSH.has(z) ? 4.5 + rand() * 3 : 3.5 + rand() * 3);
          if (!ss) streetSet.set(L, (ss = [base(), base()]));
          d.set = ss[side > 0 ? 0 : 1] + (rand() - 0.5) * 1.2;
        }
        let placed = false;
        for (const shrink of [1, 0.75, 0.55]) {
          const w = d.w * (shrink === 1 ? 1 : 0.85);
          let dd = d.d * shrink;
          if (s + w > L.line.length - 4) break;
          let lot: { xL: number; xR: number; b: number[] } | null = null;
          if (lotted) {
            const xL: number = lastLine !== null && s - lastLine < (z === 'villas' ? 14 : 7) ? lastLine : s - 1.5;
            const xR = Math.min(L.line.length, s + w + d.gap / 2);
            const v0 = L.half + d.set + 6;
            const b = [backAt(L, side, xL, v0), backAt(L, side, (xL + xR) / 2, v0), backAt(L, side, xR, v0)];
            // (too shallow for a yard of its own: the house goes in the old way, its yard a set depth)
            const dl = Math.min(dd, Math.min(...b) - 0.8 - L.half - d.set - (works ? 6 : z === 'villas' ? 12 : 3));
            if (dl >= 7) {
              dd = dl;
              lot = { xL, xR, b };
            }
          }
          const r = frontRect(L, s, side, w, dd, d.set);
          if (blocked(r.poly, 0.3)) continue;
          if (lot) {
            const { xL, xR, b } = lot;
            const P = (x: number, v: number): Vec => {
              const a = L.line.at(x);
              return add(a.p, mul(right(a.t), side * v));
            };
            const xs = [xL, (xL + xR) / 2, xR];
            const vClip = L.half + d.set + dd * 0.55;
            homeYards.push(clockwise([P(xL, L.half), ...xs.map((x, k) => P(x, b[k])), P(xR, L.half)]));
            const vB = L.half + d.set + dd + 0.3;
            if (works) {
              // the front court, paved from the sidewalk to the back of the building, side to side
              addLot(clockwise([P(xL + 0.3, L.half + 0.2), P(xR - 0.3, L.half + 0.2), P(xR - 0.3, vB), P(xL + 0.3, vB)]), 'generic', t === 'warehouse' ? 'slab' : 'concrete', false);
            }
            // a waterfront lot runs down to the water: its side lines are fenced, the shore is left open
            const toWater = xs.some((x, k) => wet(P(x, b[k] + 3)));
            const fencePts = toWater ? null : [P(xL, vClip), ...xs.map((x, k) => P(x, b[k])), P(xR, vClip)];
            plotYard = {
              uL: xL - s,
              uR: xR - s,
              yard: works ? clockwise([P(xL + 0.3, vB), P(xR - 0.3, vB), P(xR - 0.3, b[2] - 0.5), P((xL + xR) / 2, b[1] - 0.5), P(xL + 0.3, b[0] - 0.5)]) : undefined, backV: Math.min(...b) - 0.8 - L.half - d.set, fence: (kind, style) => {
                if (fencePts) fenceLine(fencePts, kind, style);
                else {
                  fenceLine([P(xL, vClip), P(xL, b[0] - 1.5)], kind, style);
                  fenceLine([P(xR, b[2] - 1.5), P(xR, vClip)], kind, style);
                }
              } };
          }
          const bld = raise(L, side, s, z, t, d, w, dd, r, (x, ww, d2, sb) => frontRect(L, x, side, ww, d2, sb), (x) => L.line.at(x).p);
          // (a works lot whose yard did not fit gives its ground back to the block)
          if (lot && plotYard?.failed) homeYards.pop();
          plotYard = null;
          if (lot) {
            bld.plot = true;
            lastLine = lot.xR;
          }
          s += w + d.gap;
          placed = true;
          break;
        }
        if (!placed) s += 4;
      }
    }
  }

  // two passes: the second finds the rows further back, its paths running past the first's
  infill();
  infill();
  connectLots();
  parkingDressing();
  fillInteriors();
  yardPlants();
  for (const [type, p] of yard) if (!blocked(rectPoly(p, 2.5, 2.5), 0.3)) prop(type, p);
  placeDressing();
  streetLife();
  decals();

  // --- street trees, sidewalk furniture, farm fields --------------------------------------------------
  for (const L of lines) {
    if (L.up || L.r.kind === 'highway') continue;
    const r = L.r;
    if (r.median && r.median >= 4) {
      const dv = -roadWidth(r) / 2 + r.lanesB * r.laneWidth + r.median / 2;
      for (let s = 30; s < L.line.length - 30; s += 22) {
        const { p, t } = L.line.at(s);
        const q = add(p, mul(right(t), dv));
        if (wet(q) || wet(L.line.at(s - 6).p) || wet(L.line.at(s + 6).p)) continue; // not on a bridge
        prop('palm', q);
      }
    }
  }
  // mangroves round the wetland pools, west of the town
  for (const l of data.lots) {
    if (l.kind !== 'water' || l.poly[0][0] > 300 || Math.abs(polyArea(l.poly)) < 400) continue;
    const c = centroid(l.poly);
    for (let i = 0; i < l.poly.length; i++) {
      if (rand() < 0.35) continue;
      const p = l.poly[i];
      const out = norm(sub(p, c));
      const q = add(p, mul(out, 2 + rand() * 6));
      if (!wet(q) && !blocked(rectPoly(q, 2, 2), 0)) prop('mangrove', q);
    }
  }
  for (let i = 0; i < 5000; i++) {
    const p: Vec = [WORLD.x0 + 40 + rand() * (300 - WORLD.x0 - 40), WORLD.y0 + 60 + rand() * (WORLD.y1 - WORLD.y0 - 120)];
    const nearWater = wet(add(p, [8, 0])) || wet(add(p, [-8, 0])) || wet(add(p, [0, 8])) || wet(add(p, [0, -8]));
    if (wet(p) || (!nearWater && rand() < 0.6)) continue;
    if (!blocked(rectPoly(p, 2, 2), 0)) prop(nearWater ? 'mangrove' : 'tree', p);
  }

  lakeShores();
  finishHomes();
  tidy();

  data.spawn = { x: Math.round(spawn[0] * 10) / 10, y: Math.round(spawn[1] * 10) / 10 };
  void wid;

  /**
   * Last pass over the home districts (the map-flag fixes): a house whose lot lines were all blocked gets a
   * hedge round its yard wherever the ground is free, and open lawn with nothing on it for 11 m gets trees,
   * palms and shrubs, so no stretch of bare grass is left.
   */
  function finishHomes(): void {
    const HOMEZ = new Set<Z>([...SUBURB, ...LUSH]);
    const near = new Hash<Vec>(24);
    const mark = (p: Vec) => near.add(p, p[0], p[1], p[0], p[1]);
    for (const b of data.buildings) for (const p of [...b.poly, centroid(b.poly)]) mark(p);
    for (const p of props) mark([p.x, p.y]);
    for (const w of walls) for (const p of w.pts) mark(p);
    for (const l of data.lots) if (l.kind !== 'land' && l.kind !== 'sea' && l.kind !== 'water' && Math.abs(polyArea(l.poly)) < 20000) for (const p of l.poly) mark(p);
    const within = (p: Vec, r: number) => [...near.query(p[0] - r, p[1] - r, p[0] + r, p[1] + r)].some((q) => dist(q, p) < r);
    const propAt = new Hash<Vec>(16);
    // (its own free-ground test: blocked() counts every house's whole plot as taken, so it refuses all of these)
    const hard = new Hash<Vec[]>(32);
    for (const b of data.buildings) {
      const bb = bboxOf(b.poly);
      hard.add(b.poly, bb.x0, bb.y0, bb.x1, bb.y1);
    }
    for (const l of data.lots)
      if (l.kind !== 'land' && l.kind !== 'sea' && l.kind !== 'field' && l.kind !== 'park' && l.kind !== 'golf' && Math.abs(polyArea(l.poly)) < 2500) {
        const bb = bboxOf(l.poly);
        hard.add(l.poly, bb.x0, bb.y0, bb.x1, bb.y1);
      }
    /** Open ground: off the roads, the water, buildings, paving and props, for r metres round p. */
    const free = (p: Vec, r: number) => {
      // (query() hands back whole grid cells, so measure)
      if (wet(p) || [...propAt.query(p[0] - r, p[1] - r, p[0] + r, p[1] + r)].some((q) => dist(q, p) < r + 0.6)) return false;
      for (const s of segs.query(p[0] - r - 30, p[1] - r - 30, p[0] + r + 30, p[1] + r + 30)) if (segDist(p, s.a, s.b) < s.clear + r + 0.4) return false;
      const probes: Vec[] = [p, add(p, [r, 0]), add(p, [-r, 0]), add(p, [0, r]), add(p, [0, -r])];
      for (const P of hard.query(p[0] - r, p[1] - r, p[0] + r, p[1] + r)) if (probes.some((q) => pointInPoly(q, P))) return false;
      return true;
    };
    /** Within 3 m of a road's edge (bins don't go on the sidewalk). */
    const nearRoadEdge = (q: Vec) => [...segs.query(q[0] - 30, q[1] - 30, q[0] + 30, q[1] + 30)].some((s) => segDist(q, s.a, s.b) < s.clear + 3);
    for (const p of props) propAt.add([p.x, p.y], p.x, p.y, p.x, p.y);
    const wallPts = new Hash<Vec>(24);
    for (const w of walls) for (const p of w.pts) wallPts.add(p, p[0], p[1], p[0], p[1]);

    // 1. houses with no lot line anywhere near: a hedge 2.5 m out from the walls, piece by piece
    for (const b of data.buildings) {
      if (b.type !== 'house') continue;
      const c = centroid(b.poly);
      if (!HOMEZ.has(zoneAt(c))) continue;
      if ([...wallPts.query(c[0] - 26, c[1] - 26, c[0] + 26, c[1] + 26)].some((p) => dist(p, c) < 26)) continue;
      const e0 = sub(b.poly[1], b.poly[0]);
      const ang = Math.atan2(e0[1], e0[0]);
      const ax: Vec = [Math.cos(ang), Math.sin(ang)], ay = right(ax);
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const p of b.poly) {
        const d = sub(p, c);
        const u = dot2(d, ax), v = dot2(d, ay);
        (u0 = Math.min(u0, u)), (u1 = Math.max(u1, u)), (v0 = Math.min(v0, v)), (v1 = Math.max(v1, v));
      }
      const m = 2.5;
      const P = (u: number, v: number) => add(c, add(mul(ax, u), mul(ay, v)));
      const ring = [P(u0 - m, v0 - m), P(u1 + m, v0 - m), P(u1 + m, v1 + m), P(u0 - m, v1 + m), P(u0 - m, v0 - m)];
      const line = new Polyline(ring);
      // (left open in front of every door)
      const doors = (b.entrances ?? []).map((en) => {
        const p0 = b.poly[en.edge], p1 = b.poly[(en.edge + 1) % b.poly.length];
        return add(p0, mul(sub(p1, p0), en.t));
      });
      let run: Vec[] = [];
      const flush = () => {
        if (run.length >= 2 && dist(run[0], run[run.length - 1]) > 1.2) {
          walls.push({ id: `w${wid++}`, kind: 'hedge', pts: run.map((q) => [Math.round(q[0] * 100) / 100, Math.round(q[1] * 100) / 100] as Vec) });
          for (const q of run) (wallPts.add(q, q[0], q[1], q[0], q[1]), mark(q));
        }
        run = [];
      };
      for (let s0 = 0; s0 < line.length; s0 += 1.2) {
        const a = line.at(s0).p, b2 = line.at(Math.min(line.length, s0 + 1.2)).p;
        const mid = mul(add(a, b2), 0.5);
        const bad = !free(mid, 0.5) || doors.some((d) => dist(d, mid) < 3.4);
        if (bad) flush();
        else {
          if (!run.length) run.push(a);
          run.push(b2);
        }
      }
      flush();
    }

    // 2. bare lawn: every 8 m point with nothing within 11 m (and off the roads and the water) gets planted
    const B = data.bounds;
    for (let x = B.x0; x < B.x1; x += 8)
      for (let y = B.y0; y < B.y1; y += 8) {
        const q: Vec = [x + (rand() - 0.5) * 4, y + (rand() - 0.5) * 4];
        // (the district's own zone, so the park islands inside home districts get trees on their open lawn too)
        if (!(HOMEZ.has(zoneAt(q)) || HOMEZ.has((districtAt(q)?.zone ?? '') as Z)) || within(q, 11) || wet(q)) continue;
        if (!free(q, 1.5)) continue;
        const r = rand();
        prop(r < 0.4 ? 'tree' : r < 0.7 ? 'palm' : 'bush', q, rand() * Math.PI * 2);
        mark(q);
        propAt.add(q, q[0], q[1], q[0], q[1]);
      }

    // 3. shops and eateries whose bins didn't fit out back: wheelie bins on whichever side has room
    const bins = new Hash<Vec>(24);
    for (const p of props) if (p.type === 'dumpster' || p.type === 'wheelie_bins' || (p.type === 'extra' && (p.sp === 'dumpster_enclosure' || p.sp === 'grease_bin'))) bins.add([p.x, p.y], p.x, p.y, p.x, p.y);
    for (const b of data.buildings) {
      const c = centroid(b.poly);
      if (!SERVICE.has(b.type) || FARM.has(zoneAt(c))) continue;
      const R = Math.max(...b.poly.map((p) => dist(p, c))) + 7;
      if ([...bins.query(c[0] - R, c[1] - R, c[0] + R, c[1] + R)].some((p) => dist(p, c) < R)) continue;
      const tries: [Vec, number][] = [];
      for (let i = 0; i < b.poly.length; i++) {
        const p0 = b.poly[i], p1 = b.poly[(i + 1) % b.poly.length];
        const len = dist(p0, p1);
        if (len < 3) continue;
        const tt = mul(sub(p1, p0), 1 / len);
        let n = right(tt);
        if (dot2(n, sub(c, p0)) > 0) n = mul(n, -1);
        for (const k of [0.25, 0.75, 0.5, 0.1, 0.9]) tries.push([add(add(p0, mul(tt, len * k)), mul(n, 1.5)), Math.atan2(tt[1], tt[0])]);
      }
      // (the front faces the street: try the other sides first)
      tries.sort(() => rand() - 0.5);
      for (const [q, rot] of tries) {
        if (nearRoadEdge(q) || !free(q, 0.8)) continue;
        prop('wheelie_bins', q, rot);
        bins.add(q, q[0], q[1], q[0], q[1]);
        propAt.add(q, q[0], q[1], q[0], q[1]);
        break;
      }
    }

    // 4. bits of grass shore that got no edge (where a natural shore meets a field track or a lawn): riprap
    const kitAt = new Hash<Vec>(16);
    for (const e of edges)
      if (e.kind === 'seawall' || e.kind === 'riprap' || e.kind === 'dock' || e.kind === 'wrack')
        for (let i = 0; i + 1 < e.pts.length; i++) {
          const n = Math.max(1, Math.ceil(dist(e.pts[i], e.pts[i + 1]) / 2));
          for (let k = 0; k <= n; k++) {
            const q = add(e.pts[i], mul(sub(e.pts[i + 1], e.pts[i]), k / n));
            kitAt.add(q, q[0], q[1], q[0], q[1]);
          }
        }
    const soft = new PolySet(data.lots.filter((l) => l.kind === 'beach' || l.surface === 'mangrove' || l.surface === 'boardwalk' || l.surface === 'marsh').map((l) => l.poly));
    for (const l of data.lots) {
      if (l.kind !== 'land' || l.surface !== 'grass' || Math.abs(polyArea(l.poly)) < 2000) continue;
      const P = l.poly;
      for (let i = 0; i < P.length; i++) {
        const a = P[i], b2 = P[(i + 1) % P.length];
        const len = dist(a, b2);
        if (len < 1) continue;
        const tt = mul(sub(b2, a), 1 / len), n = right(tt);
        for (let s = 0; s < len; s += 5) {
          const p = add(a, mul(tt, s));
          if (p[0] < B.x0 + 30 || p[1] < B.y0 + 30 || p[0] > B.x1 - 30 || p[1] > B.y1 - 30) continue;
          const wa = wet(add(p, mul(n, 4))), wb = wet(sub(p, mul(n, 4)));
          if (wa === wb) continue;
          const toWater = wa ? n : mul(n, -1);
          if (soft.contains(sub(p, mul(toWater, 5))) || soft.contains(p)) continue;
          if ([...kitAt.query(p[0] - 6, p[1] - 6, p[0] + 6, p[1] + 6)].some((q) => dist(q, p) < 6)) continue;
          const q = add(p, mul(toWater, 1.1));
          const e = Math.min(5.5, len - s);
          edges.push({ kind: 'riprap', pts: [sub(q, mul(tt, 0.5)), add(q, mul(tt, e))], w: 3.4 });
          for (let k = 0; k <= 3; k++) {
            const r = add(q, mul(tt, (e * k) / 3));
            kitAt.add(r, r[0], r[1], r[0], r[1]);
          }
        }
      }
    }
  }

  // ======================================================================================================

  /**
   * The middles of town blocks: a second row of buildings (and small car parks) behind the street
   * frontage, each with a footpath (or a drive) out to the street between the front buildings.
   */
  function infill(): void {
    const INFILL: Partial<Record<Z, [BuildingType | 'lot', number][]>> = {
      downtown: [['apartment', 4], ['office', 2], ['garage', 0.8], ['store', 0.6], ['lot', 1.4]],
      financial: [['apartment', 3], ['office', 3], ['lot', 1.4]],
      midtown: [['apartment', 4], ['garage', 1], ['workshop', 0.8], ['store', 0.6], ['house', 0.8], ['lot', 1.2]],
      havana: [['apartment', 3], ['house', 2], ['garage', 0.6], ['store', 0.5], ['lot', 0.8]],
      deco: [['apartment', 4], ['hotel', 1], ['lot', 1]],
      resort: [['apartment', 3], ['hotel', 1], ['lot', 1]],
      condo: [['apartment', 4], ['lot', 1]],
      uptown: [['apartment', 2], ['garage', 0.6], ['lot', 0.6]],
      mixed: [['warehouse', 3], ['workshop', 2], ['garage', 1.5], ['lot', 1]],
      industrial: [['warehouse', 4], ['workshop', 2], ['garage', 1], ['lot', 1]],
      port: [['warehouse', 4], ['workshop', 1], ['lot', 1]],
    };
    // fenced back yards stay yards
    const yards = new Hash<Vec[]>(48);
    for (const f of fences) {
      if (f.pts.length !== 4) continue;
      const xs = f.pts.map((p) => p[0]), ys = f.pts.map((p) => p[1]);
      yards.add(f.pts, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
    }
    const inYard = (poly: Vec[]) => {
      const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
      for (const y of yards.query(Math.min(...xs) - 2, Math.min(...ys) - 2, Math.max(...xs) + 2, Math.max(...ys) + 2)) if (convexOverlap(poly, y, 1.5)) return true;
      return false;
    };
    const choose = (list: [BuildingType | 'lot', number][]) => {
      let k = rand() * list.reduce((s, [, w]) => s + w, 0);
      for (const [t, w] of list) if ((k -= w) <= 0) return t;
      return list[0][0];
    };
    for (const L of lines) {
      if (L.up || L.r.kind === 'alley' || L.r.kind === 'highway') continue;
      for (const side of [1, -1] as const) {
        let s = 8 + rand() * 6;
        while (s < L.line.length - 14) {
          const z = zoneAt(L.line.at(s).p);
          const list = INFILL[z];
          if (!list || plotted.contains(add(L.line.at(s).p, mul(right(L.line.at(s).t), side * (L.half + 4))))) {
            s += 20;
            continue;
          }
          const t = choose(list);
          const ind = t === 'warehouse';
          const w = t === 'lot' ? 18 + rand() * 12 : ind ? 22 + rand() * 18 : t === 'house' ? 10 + rand() * 5 : 13 + rand() * 12;
          const d = t === 'lot' ? 16 + rand() * 6 : ind ? 18 + rand() * 14 : t === 'house' ? 9 + rand() * 5 : 12 + rand() * 9;
          if (s + w > L.line.length - 6) break;
          let done = false;
          for (let back = 16; back <= 110 && !done; back += 6) {
            const fr = frontRect(L, s, side, w, d, back);
            if (blocked(fr.poly, t === 'lot' ? 1.5 : 2.5) || inYard(fr.poly)) continue;
            // the way out to the street, straight from the door between whatever is in front
            const fp = t === 'lot' ? null : footprint(t, false, w, d, 1, rand);
            const W = (q: Vec): Vec => add(fr.center, add(mul(fr.t, q[0] - w / 2), mul(fr.n, q[1] - d / 2)));
            // a car park needs a drive; a building, a footpath to wherever its door lines up with a gap
            const halfW = t === 'lot' ? 1.9 : 0.85;
            let doorT = 0.5, door: Vec = [0, 0], path: Vec[] | null = null;
            for (const k of t === 'lot' ? [0.5, 0.25, 0.75, 0.12, 0.88] : [0.5, 0.3, 0.7, 0.18, 0.82, 0.4, 0.6]) {
              const dl: Vec = fp ? add(fp.front[0], mul(sub(fp.front[1], fp.front[0]), k)) : [w * k, 0];
              const dw = W(dl);
              const p1 = add(dw, mul(fr.n, -(back + dl[1] - 0.7)));
              const pp = clockwise([add(dw, mul(fr.t, -halfW)), add(dw, mul(fr.t, halfW)), add(p1, mul(fr.t, halfW)), add(p1, mul(fr.t, -halfW))]);
              if (blocked(pp, 0.15) || inYard(pp)) continue;
              (doorT = k), (door = dw), (path = pp);
              break;
            }
            if (!path) continue;
            if (t === 'lot') {
              addLot(fr.poly, 'parking', 'parking');
              parkCars(fr.poly, 0.5);
              lotLights(fr, w, d);
            } else {
              const floors = t === 'apartment' ? 2 + Math.floor(rand() * (z === 'downtown' || z === 'financial' || z === 'resort' || z === 'condo' ? 8 : 4)) : t === 'office' ? 3 + Math.floor(rand() * 8) : t === 'hotel' ? 3 + Math.floor(rand() * 5) : t === 'house' && rand() < 0.4 ? 2 : 1;
              const extra: Partial<Building> = {};
              if (t === 'house') extra.roof = 'terracotta';
              else if (z === 'deco') extra.roof = 'pastel';
              else if ((z === 'havana' || z === 'resort' || z === 'condo') && rand() < 0.35) extra.roof = 'pastel';
              const { W: toW } = addShaped(fr, w, d, fp!, t, floors, extra, doorT);
              // a bin or two round the side
              if (rand() < 0.6) dress.push({ type: ind || t === 'garage' || t === 'workshop' ? 'dumpster' : 'wheelie_bins', p: toW([w + 1.3, d * 0.5]), rot: Math.atan2(fr.t[1], fr.t[0]) + Math.PI / 2, r: 1.1 });
              if ((t === 'garage' || t === 'workshop') && rand() < 0.5) prop('parked_car', add(door, mul(fr.n, -3.5)), Math.atan2(fr.n[1], fr.n[0]));
            }
            addLot(path, 'generic', t === 'lot' ? 'asphalt' : 'concrete');
            if (t === 'lot') apron(L, add(door, mul(fr.n, -(back + 0.5))), side, halfW + 0.8, 'asphalt');
            done = true;
          }
          s += done ? w + 2 + rand() * 4 : 10;
        }
      }
    }
  }

  /**
   * Every car park gets a way to a street: one that does not already meet the sidewalk or have a
   * paved drive gets a straight asphalt drive to the nearest street it can reach, with a curb cut.
   */
  /**
   * Session 5: the countryside and the edges. Hammock trees, cattle and greenhouses on the parcels;
   * boardwalk trails into the marsh; a swamp tour with airboats, fishing camps on the marsh lakes, a
   * highway rest stop, an RV park, a junkyard, a radio tower, fruit stands, an abandoned motel; ships
   * at anchor and a buoy line offshore.
   */
  function outskirts(): void {
    const area = (p: Vec[]) => Math.abs(polyArea(p));
    const inPoly = (p: Vec[]) => {
      const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
      for (let k = 0; k < 20; k++) {
        const q: Vec = [Math.min(...xs) + rand() * (Math.max(...xs) - Math.min(...xs)), Math.min(...ys) + rand() * (Math.max(...ys) - Math.min(...ys))];
        if (pointInPoly(q, p)) return q;
      }
      return null;
    };
    const clearOf = (q: Vec, r: number) => !blocked(rectPoly(q, r * 2, r * 2), 0.2);
    // farmland: crop and pasture parcels (the open marsh is everything else in the wetland)
    const farmLots = lots.filter((l) => l.kind === 'field' && !['marsh', 'marsh_open', 'hammock'].includes(l.surface));
    const fgrid = new Map<string, Lot[]>();
    for (const l of farmLots) {
      const xs = l.poly.map((p) => p[0]), ys = l.poly.map((p) => p[1]);
      for (let x = Math.floor(Math.min(...xs) / 200); x <= Math.floor(Math.max(...xs) / 200); x++)
        for (let y = Math.floor(Math.min(...ys) / 200); y <= Math.floor(Math.max(...ys) / 200); y++) {
          const k = `${x},${y}`;
          if (!fgrid.has(k)) fgrid.set(k, []);
          fgrid.get(k)!.push(l);
        }
    }
    const farmland = (p: Vec) => (fgrid.get(`${Math.floor(p[0] / 200)},${Math.floor(p[1] / 200)}`) ?? []).some((l) => pointInPoly(p, l.poly));
    const openMarsh = (p: Vec) => !!areas.wetland && pointInPoly(p, areas.wetland) && !farmland(p) && !blocked(rectPoly(p, 3, 3), 0);
    for (const l of [...lots]) {
      const A = area(l.poly);
      if (l.surface === 'hammock') {
        // a tree island: live oaks and cabbage palms
        for (let k = 0; k < Math.min(14, 2 + A / 140); k++) {
          const q = inPoly(l.poly);
          // (a road across the marsh runs straight over some islands)
          if (q && !onOtherRoad(q, null, 1)) prop(rand() < 0.35 ? 'palm' : 'tree', q, rand() * 6);
        }
      } else if (l.surface === 'pasture') {
        for (let k = 0; k < Math.min(6, Math.ceil(A / 30000)); k++) {
          const q = inPoly(l.poly);
          if (q && clearOf(q, 7)) prop('extra', q, rand() * 6, { sp: 'cattle_group' });
        }
      } else if (l.surface === 'tomato' && A > 6000 && rand() < 0.35) {
        // a row of greenhouses
        const q = inPoly(l.poly);
        const a = l.rot ?? 0;
        if (q) for (let k = 0; k < 4; k++) {
          const p = add(q, mul([-Math.sin(a), Math.cos(a)], k * 8));
          if (pointInPoly(p, l.poly) && clearOf(p, 8)) prop('extra', p, a, { sp: 'greenhouse' });
        }
      }
    }
    // boardwalk trails from the marsh's edge roads out into the sawgrass
    const wet0 = areas.wetland;
    if (wet0) {
      const edgeLines = lines.filter((L) => !L.up && L.r.kind !== 'highway' && L.r.kind !== 'alley' && L.line.length > 80);
      for (const y of [-1700, -300, 1300, 2600, 3900, 5300, 6600, 7800]) {
        let best: { p: Vec; d: number } | null = null;
        for (const L of edgeLines) {
          const pr = L.line.project([500, y]);
          const p = L.line.at(pr.s).p;
          const d = dist(p, [500, y]);
          if (d < 400 && (!best || d < best.d)) best = { p, d };
        }
        if (!best) continue;
        // start just west of the road, wander west
        // walk west off the road to where the open marsh starts; a dirt path leads in from the road
        let p: Vec = best.p;
        let ok = false;
        for (let k = 3; k < 120 && !ok; k++) {
          p = [best.p[0] - k * 6, best.p[1]];
          ok = openMarsh(p) && !wet(p);
        }
        if (!ok) continue;
        if (dist(p, best.p) > 20) edges.push({ kind: 'track', pts: [[best.p[0] - 12, best.p[1]], p] });
        let h = Math.PI + (rand() - 0.5) * 0.6;
        const pts: Vec[] = [p];
        const len = 350 + rand() * 450;
        for (let s = 0; s < len; s += 14) {
          h += (rand() - 0.5) * 0.5;
          h = Math.PI + Math.max(-0.9, Math.min(0.9, h - Math.PI));
          p = add(p, [Math.cos(h) * 14, Math.sin(h) * 14]);
          if (!openMarsh(p) || wet(p)) break;
          pts.push(p);
        }
        if (pts.length < 6) continue;
        edges.push({ kind: 'boardwalk', pts });
        // a shelter and benches at the end
        prop('extra', pts[pts.length - 1], h, { sp: 'rest_pavilion', w: 8 });
        prop('bench', pts[Math.floor(pts.length / 2)], h);
      }
    }
    // the swamp tour: a shack on the marsh edge, airboats waiting
    near([640, 3300], anyStreet, (L, s, side) => {
      const fr = frontRect(L, s, side, 30, 26, 3);
      if (!wet0 || !fr.poly.every((q) => openMarsh(q)) || blocked(fr.poly, 0.5)) return false;
      addLot(box(fr, -8, -6, 14, 12), 'generic', 'dirt');
      prop('extra', F(fr, 6, 0), Math.atan2(fr.t[1], fr.t[0]), { sp: 'swamp_shack' });
      edges.push({ kind: 'dock', pts: [F(fr, 6, 4), F(fr, 6, 16)] });
      for (const [u, v] of [[0, 10], [11, 12], [2, 19]]) prop('extra', F(fr, u, v), Math.atan2(fr.n[1], fr.n[0]) + (rand() - 0.5) * 0.6, { sp: 'airboat' });
      for (const u of [-12, -9, -6]) if (rand() < 0.7) prop('parked_car', F(fr, u, -6), Math.atan2(fr.n[1], fr.n[0]));
      return true;
    });
    // fishing camps: stilt cabins round two of the big marsh lakes, a dock to each
    if (wet0) {
      // (out in the open marsh, not ponds among the fields)
      const lakes = lots.filter((l) => l.kind === 'water' && area(l.poly) > 15000 && area(l.poly) < 120000 && pointInPoly(centroid(l.poly), wet0) && l.poly.every((q, i) => i % 4 || openMarsh(add(q, mul(norm(sub(q, centroid(l.poly))), 25))))).slice(0, 40);
      const first = lakes[0];
      const second = first && lakes.find((l) => dist(centroid(l.poly), centroid(first.poly)) > 1500);
      for (const lk of [first, second].filter((l): l is Lot => !!l)) {
        const c = centroid(lk.poly);
        const n = lk.poly.length;
        for (let k = 0; k < 4; k++) {
          const sp = lk.poly[Math.floor((k / 4) * n + rand() * (n / 8)) % n];
          const inward = norm(sub(c, sp));
          const cab = add(sp, mul(inward, 7));
          prop('extra', cab, Math.atan2(inward[0], -inward[1]), { sp: 'stilt_cabin' });
          edges.push({ kind: 'dock', pts: [add(sp, mul(inward, -5)), add(sp, mul(inward, 3.5))], w: 1.4 });
          if (rand() < 0.6) prop('extra', add(cab, add(mul(inward, 5.5), mul([-inward[1], inward[0]], 3))), Math.atan2(inward[1], inward[0]), { sp: 'boat_console' });
        }
      }
    }
    // a rest stop beside the highway out in the country
    // (the highway runs furthest from downtown first)
    const far = (L: L) => -dist(L.line.at(L.line.length / 2).p, [3200, 3000]);
    const hw = lines.filter((L) => (L.r.kind === 'highway' || L.r.kind === 'avenue') && !L.up && L.line.length > 160).sort((a, b) => far(a) - far(b));
    let restDone = false;
    for (const L of hw) {
      if (restDone) break;
      for (const side of [1, -1] as const) for (let s0 = 40; s0 < L.line.length - 110 && !restDone; s0 += 40) {
        const fr = frontRect(L, s0, side, 70, 36, 6);
        if (blockedBig(fr.poly, 0.5) || fr.poly.some((q) => wet(q))) continue;
        // the painted rest stop where there is one
        if (tplFor('reststop', fr.center).length) {
          if (tplOnStreet('reststop', L, s0, side, 6, 'minimarket')) restDone = true;
          continue;
        }
        addLot(fr.poly, 'generic', 'asphalt');
        const ang = Math.atan2(fr.t[1], fr.t[0]);
        prop('extra', F(fr, 14, 6), ang, { sp: 'rest_pavilion' });
        const shop = box(fr, -20, 9, 14, 10);
        addBuilding(shop, 'minimarket', 1, mul(fr.n, -1), { name: 'Rest stop' });
        for (let u = -30; u <= 30; u += 3) if (rand() < 0.4) prop('parked_car', F(fr, u, -9), Math.atan2(fr.n[1], fr.n[0]), rand() < 0.5 ? {} : { vacant: true });
        for (const u of [2, 26]) prop('palm', F(fr, u, 14));
        restDone = true;
      }
    }
    // the RV park: pads in rows, motorhomes on most of them
    for (const tg of [[-400, 2900], [-900, 4300], [-300, 6200]] as Vec[]) {
      if (near(tg, anyStreet, (L, s, side) => {
        const fr = frontRect(L, s, side, 84, 52, 3);
        if (blockedBig(fr.poly, 0.5) || fr.poly.some((q) => wet(q))) return false;
        if (tplFor('rvpark', tg).length) return tplOnStreet('rvpark', L, s, side, 3) > 0;
        addLot(fr.poly, 'generic', 'grass');
        addLot(box(fr, 0, 0, 80, 6), 'generic', 'gravel', false);
        for (const v of [-13, 13]) for (let u = -36; u <= 36; u += 9) {
          const toward = v < 0 ? 1 : -1;
          prop('extra', F(fr, u, v), Math.atan2(fr.n[0] * toward, -fr.n[1] * toward), { sp: 'rv_pad' });
          if (rand() < 0.7) prop('extra', F(fr, u - 1.2, v + toward * 0.5), Math.atan2(fr.n[1] * -toward, fr.n[0] * -toward), { sp: 'rv' });
        }
        addBuilding(box(fr, -36, -22, 10, 6), 'store', 1, mul(fr.n, -1), { name: 'RV park office' });
        return true;
      })) break;
    }
    // the junkyard: crushed cars in heaps behind a fence
    for (const tg of [[-200, 1200], [700, 3600], [-600, 5200]] as Vec[]) {
      if (near(tg, anyStreet, (L, s, side) => {
        const fr = frontRect(L, s, side, 70, 50, 3);
        if (blockedBig(fr.poly, 0.5) || fr.poly.some((q) => wet(q))) return false;
        addLot(fr.poly, 'generic', 'dirt');
        // a gravel lane in from the gate, a cross lane down the middle, the wrecks in rows either side
        // (the Dec 2026 review: nine heaps strewn about read as rubble, not a yard)
        const ja = Math.atan2(fr.t[1], fr.t[0]);
        addLot(box(fr, 13, -1.5, 6.5, 50), 'generic', 'gravel', false);
        addLot(box(fr, -11, 6, 46, 6.5), 'generic', 'gravel', false);
        apron(L, F(fr, 13, -27), side, 3.4, 'concrete');
        for (const v of [-6, 17.5]) for (const u of [-28, -15, -2]) prop('extra', F(fr, u + (rand() - 0.5) * 0.8, v), ja + (rand() < 0.5 ? 0 : Math.PI) + (rand() - 0.5) * 0.06, { sp: 'junk_pile' });
        for (const v of [7, 18]) prop('extra', F(fr, 26, v), ja + (rand() < 0.5 ? 0 : Math.PI), { sp: 'junk_pile' });
        prop('forklift', F(fr, 7.5, 2), ja + Math.PI / 2);
        addBuilding(box(fr, 26, -18, 12, 8), 'workshop', 1, mul(fr.n, -1), { name: 'Junkyard office' });
        // the fence: round the yard, open at the gate, the office outside it on the street side
        // (straight into the walls: laid piece by piece it fell inside the yard's own lot and was never drawn)
        walls.push({ id: `w${wid++}`, kind: 'chainlink', pts: [F(fr, 16.7, -24.5), F(fr, 16.7, -12.6), F(fr, 34.5, -12.6), F(fr, 34.5, 24.5), F(fr, -34.5, 24.5), F(fr, -34.5, -24.5), F(fr, 9.3, -24.5)].map((q) => [Math.round(q[0] * 100) / 100, Math.round(q[1] * 100) / 100] as Vec) });
        return true;
      })) break;
    }
    // the radio tower in a field, on a fenced gravel pad
    for (const l of lots) {
      if (l.surface !== 'pasture' || area(l.poly) < 40000) continue;
      const c = centroid(l.poly);
      if (!pointInPoly(c, l.poly) || !clearOf(c, 30)) continue;
      addLot(rectPoly(c, 14, 14), 'generic', 'gravel');
      prop('extra', c, 0.3, { sp: 'radio_tower', w: 60 });
      walls.push({ id: `w${wid++}`, kind: 'chainlink', pts: [...rectPoly(c, 14, 14), rectPoly(c, 14, 14)[0]] });
      break;
    }
    // fruit stands on the country roads
    let stands = 0;
    for (const tg of [[300, -900], [-700, 800], [200, 2000], [-1200, 3600], [400, 5800], [-500, 7400]] as Vec[]) {
      near(tg, anyStreet, (L, s, side) => {
        const fr = frontRect(L, s, side, 12, 8, 1);
        if (blocked(fr.poly, 0.4)) return false;
        if (tplFor('fruitstand', tg).length) {
          const fr2 = frontRect(L, s, side, 20, 15, 1);
          // (where the painted stand won't fit, the plain one goes in)
          if (!fr2.poly.some((q) => wet(q)) && tplOnStreet('fruitstand', L, s, side, 1)) {
            stands++;
            return true;
          }
        }
        addLot(fr.poly, 'generic', 'dirt');
        prop('extra', F(fr, -2, 0), Math.atan2(fr.n[0] * -1, fr.n[1]), { sp: 'fruit_stand' });
        if (rand() < 0.7) prop('parked_car', F(fr, 3.5, 0), Math.atan2(fr.t[1], fr.t[0]));
        stands++;
        return true;
      });
    }
    // the abandoned motel: a worn-out roof, a weedy lot, a dumpster on its side
    for (const tg of [[-100, 6800], [100, -500], [-800, 2400]] as Vec[]) {
      if (near(tg, anyStreet, (L, s, side) => {
        const b = frontRect(L, s, side, 32, 11, 16);
        const yd = frontRect(L, s - 4, side, 40, 15.6, 0.4);
        if (blockedBig(b.poly, 0.5) || blocked(yd.poly, 0.3)) return false;
        addBuilding(b.poly, 'motel', 1, b.facing, { name: 'Abandoned motel', roofSprite: 'prop_motel_roof' });
        addLot(yd.poly, 'generic', 'asphalt_old');
        prop('dumpster', F(yd, 16, 3), 1.2);
        for (let k = 0; k < 2; k++) prop('parked_car', F(yd, -12 + k * 9, 2), Math.atan2(yd.n[1], yd.n[0]) + 0.3, { vacant: true });
        return true;
      })) break;
    }
    // the cruise ship moored alongside the water nearest the cruise terminal, a gangway to the quay (Session 6)
    const ct = buildings.find((b) => b.name === 'Cruise terminal');
    if (ct) {
      const c = centroid(ct.poly);
      let bestShip: { p: Vec; ax: Vec; d: number; edge: Vec } | null = null;
      for (let k = 0; k < 32; k++) {
        const a = (k / 32) * Math.PI * 2, dir: Vec = [Math.cos(a), Math.sin(a)];
        let d = 0;
        while (d < 220 && !wet(add(c, mul(dir, d)))) d += 4;
        if (d >= 220) continue;
        const ax: Vec = [-dir[1], dir[0]];
        const p = add(c, mul(dir, d + 27));
        let ok = true;
        for (let s = -100; s <= 100 && ok; s += 10) for (const q of [-21, 0, 21]) if (!wet(add(add(p, mul(ax, s)), mul(dir, q)))) ok = false;
        if (ok && (!bestShip || d < bestShip.d)) bestShip = { p, ax, d, edge: add(c, mul(dir, d)) };
      }
      if (bestShip) {
        prop('extra', bestShip.p, Math.atan2(bestShip.ax[1], bestShip.ax[0]), { sp: 'cruise_ship' });
        edges.push({ kind: 'dock', pts: [add(bestShip.edge, mul(norm(sub(bestShip.p, bestShip.edge)), -3)), add(bestShip.edge, mul(norm(sub(bestShip.p, bestShip.edge)), 6))], w: 3 });
      }
    }
    // offshore: freighters riding at anchor, a buoy line along the swimming zone
    for (const [x, y] of [[7200, 600], [7600, 2100], [7000, 3600], [7500, 5200], [6900, 6600]] as Vec[]) prop('boat', [x, y], 1.2 + rand() * 0.6, { variant: rand() < 0.75 ? 'cargo' : 'tug' });
    for (let y = 300; y < 5600; y += 70) {
      const p: Vec = [6080 + Math.sin(y / 900) * 40, y];
      if (wet(p)) prop('extra', p, 0, { sp: 'buoy' });
    }
  }

  /**
   * Car parks: a planted tree island in every 10th stall (a cart corral in some, by the shops), a light
   * pole in about half of the islands.
   */
  function parkingDressing(): void {
    const SHOPS = new Set<BuildingType>(['store', 'mall', 'minimarket', 'electronics', 'pharmacy', 'gas_store']);
    const shops = new Hash<Vec>(64);
    for (const b of buildings) if (SHOPS.has(b.type)) {
      const c = centroid(b.poly);
      shops.add(c, c[0], c[1], c[0], c[1]);
    }
    for (const lot of lots) {
      if (lot.kind !== 'parking') continue;
      const c = centroid(lot.poly);
      const byShop = [...shops.query(c[0] - 90, c[1] - 90, c[0] + 90, c[1] + 90)].some((q) => dist(q, c) < 90);
      const roofs = edges.filter((e) => e.kind === 'canopy' && dist(e.pts[0], c) < 80);
      for (const st of parkingLayout(lot.poly).stalls) {
        if (!st.island || roofs.some((e) => segDist(st.p, e.pts[0], e.pts[1]) < 3)) continue;
        const rot = Math.atan2(st.inward[0], -st.inward[1]);
        if (rand() < 0.12) {
          prop('extra', st.p, rot, { sp: 'ev_charger' });
          continue;
        }
        if (byShop && rand() < 0.25) {
          prop('extra', st.p, rot + Math.PI / 2, { sp: 'cart_corral' });
          continue;
        }
        prop('extra', st.p, rot, { sp: 'tree_island' });
        if (rand() < 0.5) prop('streetlight', add(st.p, mul(st.inward, 1.6)), Math.atan2(st.inward[1], st.inward[0]));
      }
    }
  }

  function connectLots(): void {
    // (everything else is placed by now: a drive may cross the airport's open grounds)
    if (airportGrounds) passable.add(airportGrounds);
    const box = (p: Vec[]) => [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))];
    const drives = lots.filter((l) => l.kind === 'apron' || (l.kind === 'generic' && l.surface === 'asphalt')).map((l) => ({ b: box(l.poly), p: l.poly }));
    /** A drive really meets the car park: one has a corner in (or within ~1 m of) the other. */
    const meets = (a: Vec[], b: Vec[]) => a.some((p) => pointInPoly(p, b) || b.some((q) => dist(p, q) < 1.2)) || b.some((p) => pointInPoly(p, a));
    for (const lot of lots.slice()) {
      if (lot.kind !== 'parking') continue;
      const [x0, y0, x1, y1] = box(lot.poly);
      if (drives.some(({ b, p }) => b[0] < x1 + 1 && b[2] > x0 - 1 && b[1] < y1 + 1 && b[3] > y0 - 1 && meets(p, lot.poly))) continue;
      const P = lot.poly;
      const probes: Vec[] = [];
      for (let i = 0; i < P.length; i++) {
        const a = P[i], b = P[(i + 1) % P.length];
        for (const k of [0.25, 0.5, 0.75]) probes.push(add(a, mul(sub(b, a), k)));
      }
      const cands: { q: Vec; c: Vec; L: L; d: number }[] = [];
      for (const q of probes)
        for (const sg of segs.query(q[0] - 130, q[1] - 130, q[0] + 130, q[1] + 130)) {
          const Lx = sg.L as L | undefined;
          if (!Lx || Lx.up || Lx.r.kind === 'highway') continue;
          const ab = sub(sg.b, sg.a), L2 = ab[0] * ab[0] + ab[1] * ab[1] || 1;
          const t = Math.max(0, Math.min(1, ((q[0] - sg.a[0]) * ab[0] + (q[1] - sg.a[1]) * ab[1]) / L2));
          const c = add(sg.a, mul(ab, t));
          cands.push({ q, c, L: Lx, d: dist(q, c) - sg.clear });
        }
      cands.sort((a, b) => a.d - b.d);
      if (cands.length && cands[0].d < 1.6) {
        // already at the sidewalk: just the curb cut
        const { q, c, L: Lx } = cands[0];
        const t = Lx.line.at(Lx.line.project(c).s).t;
        apron(Lx, q, (q[0] - c[0]) * right(t)[0] + (q[1] - c[1]) * right(t)[1] > 0 ? 1 : -1, 3.2, 'asphalt');
        continue;
      }
      let linked = false;
      for (const { q, c, L: Lx, d } of cands.slice(0, 24)) {
        if (d > 120) break;
        const dir = norm(sub(c, q));
        const e = add(q, mul(dir, d)); // the sidewalk's outer edge
        const n = mul(right(dir), 2);
        const strip = (a: Vec, b: Vec) => clockwise([add(a, n), add(b, n), sub(b, mul(n, 1)), sub(a, mul(n, 1))]);
        // (may cross the airport's grounds and other open land, but not water or buildings)
        const test = strip(add(q, mul(dir, 0.6)), sub(e, mul(dir, 0.7)));
        if (blocked(test, 0.3, false) || [...test, centroid(test)].some((p) => wet(p))) continue;
        addLot(strip(sub(q, mul(dir, 0.5)), add(e, mul(dir, 0.3))), 'generic', 'asphalt');
        const t = Lx.line.at(Lx.line.project(c).s).t;
        apron(Lx, e, (q[0] - c[0]) * right(t)[0] + (q[1] - c[1]) * right(t)[1] > 0 ? 1 : -1, 2.7, 'asphalt');
        linked = true;
        break;
      }
      // no way in at all: the car park goes back to lawn (an island of parked cars reads as a bug)
      // (in town the space goes back to the block, for the interior pass to fill)
      if (!linked) {
        for (let i = props.length - 1; i >= 0; i--) if (props[i].type === 'parked_car' && pointInPoly([props[i].x, props[i].y], lot.poly)) props.splice(i, 1);
        if (URBAN.has(zoneAt(centroid(lot.poly)))) {
          lots.splice(lots.indexOf(lot), 1);
          passable.add(lot.poly);
          continue;
        }
        lot.kind = 'generic';
        lot.surface = 'grass';
        for (let i = props.length - 1; i >= 0; i--) if (props[i].type === 'parked_car' && pointInPoly([props[i].x, props[i].y], lot.poly)) props.splice(i, 1);
      }
    }
  }

  /** Yard, street and work-yard props for one building, by district. */
  function dressBuilding(L: L, fr: ReturnType<typeof frontRect>, w: number, dd: number, set: number, fp: Footprint, toW: (q: Vec) => Vec, b: Building, t: BuildingType, z: Z, driveU?: number): void {
    const at = (u: number, v: number) => toW([u, v]);
    const ang = Math.atan2(fr.t[1], fr.t[0]), angIn = Math.atan2(fr.n[1], fr.n[0]);
    const D = (type: Prop['type'], u: number, v: number, rot: number, rad: number, more: Partial<Dress> = {}) => dress.push({ type, p: at(u, v), rot, r: rad, ...more });
    const fe = b.entrances[0];
    const door: Vec = add(b.poly[fe.edge], mul(sub(b.poly[(fe.edge + 1) % b.poly.length], b.poly[fe.edge]), fe.t));
    const frontV = fp.front[0][1];

    if (t === 'house' && FARM.has(z)) {
      // the farmhouse: a wood fence round the house yard
      if (farmstead) {
        // a garden fence round the house, a gate in front; a shade tree, a washing line
        const f = Math.min(set - 1, 5);
        fences.push({ kind: 'fence', style: 'wood', pts: [at(w / 2 - 1.3, -f), at(-4, -f), at(-4, dd + 7), at(w + 4, dd + 7), at(w + 4, -f), at(w / 2 + 1.3, -f)] });
        yard.push(['tree', at(rand() < 0.5 ? -8 : w + 8, dd * 0.3 + rand() * 6)]);
      } else fences.push({ kind: 'fence', style: 'wood', pts: [at(-3, -set + 0.8), at(-3, dd + 8), at(w + 3, dd + 8), at(w + 3, -set + 0.8)] });
      if (rand() < 0.5) D('tractor', w + 6, dd * 0.5, rand() * 6, 2.3);
    }
    if (t === 'house' && !FARM.has(z)) {
      const villa = z === 'villas' || w > 18;
      const lush = LUSH.has(z) || villa;
      const rect = (u0: number, v0: number, u1: number, v1: number) => [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)];
      /** A sprite extra (art in the yard pack); `walk`: it stands on paving (a lot), not open grass. */
      const X = (sp: string, u: number, v: number, rot: number, rad: number, walk = false) => D('extra', u, v, rot, rad, { walk, extra: { sp } });
      /** Rotation that points a sprite's top (the image's up) along local direction (du, dv). */
      const face = (du: number, dv: number) => {
        const d = add(mul(fr.t, du), mul(fr.n, dv));
        return Math.atan2(d[0], -d[1]);
      };
      let Y = (villa ? 14 : 9) + rand() * 5;

      // --- the pool comes first: the yard is made deep enough for it and its deck --------------------
      let pool: { u0: number; u1: number; v0: number; v1: number; deck: [number, number, number, number]; left: boolean; band: number } | null = null;
      if (!fp.court && rand() < (POOL_ZONES[z] ?? 0)) {
        const pw = villa ? 5 + rand() * 3.5 : 3.5 + rand() * 1.5;
        const m = villa ? 1.6 + rand() * 1.2 : 1.2 + rand() * 0.6;
        const band = villa ? 3 : 2.4; // the loungers' end of the deck
        const pl = Math.min(villa ? 9 + rand() * 5 : 6 + rand() * 3, w + 1.6 - 2 * m - band);
        if (pl >= 4.5) {
          const left = rand() < 0.5;
          const span = pl + 2 * m + band;
          const us = -0.8 + rand() * Math.max(0, w + 1.6 - span);
          const u0 = us + m + (left ? band : 0), v0 = dd + 2.8;
          pool = { u0, u1: u0 + pl, v0, v1: v0 + pw, deck: [us, dd + 0.35, us + span, v0 + pw + m], left, band };
          Y = Math.max(Y, pool.deck[3] - dd + (villa ? 3.5 : 2));
        }
      }
      if (plotYard) {
        if (pool && pool.deck[3] > plotYard.backV - 1.2) pool = null;
        Y = Math.max(2, plotYard.backV - dd);
      }
      const backV = dd + Y;

      // --- lot lines: hedges, stucco or coral walls, wood fences -------------------------------------
      const kind: Wall['kind'] = lush ? (rand() < 0.7 ? 'hedge' : 'wall') : z === 'havana' ? 'wall' : rand() < 0.65 ? 'fence' : rand() < 0.6 ? 'hedge' : 'chainlink';
      const style = wallStyle(kind, z, villa);
      if (plotYard) plotYard.fence(kind, style);
      else if (rand() < (lush ? 0.95 : 0.88)) fences.push({ kind, style, pts: [at(-1.4, dd * 0.55), at(-1.4, backV), at(w + 1.4, backV), at(w + 1.4, dd * 0.55)] });

      // --- front: a path to the door, beds along the house, mailbox, bins -----------------------------
      const fountain = villa && set >= 11 && rand() < 0.45;
      const du = dot2(sub(door, at(0, 0)), fr.t);
      if (fountain) D('fountain', w / 2, -set / 2, 0, 3.1);
      else {
        const len = set + frontV;
        const p0 = door, p1 = add(door, mul(fr.n, -(len - 0.05)));
        const stones = !villa && len > 3 && rand() < 0.4;
        if (stones) {
          // stepping stones across the lawn
          for (let v = frontV - 0.8; v > -set + 0.3; v -= 0.85) X(rand() < 0.5 ? 'stepping_stone' : 'stepping_stone_b', du + (rand() - 0.5) * 0.25, v, rand() * 6, 0.3, true);
        } else if (len > 1.5) {
          const pw2 = villa ? 0.9 : 0.65;
          addLot([add(p0, mul(fr.t, -pw2)), add(p0, mul(fr.t, pw2)), add(p1, mul(fr.t, pw2)), add(p1, mul(fr.t, -pw2))], 'generic', villa ? (rand() < 0.5 ? 'travertine' : 'brick') : lush && rand() < 0.5 ? 'paver_drive' : 'concrete', false);
        }
      }
      // planted beds along the front wall, open at the door and the garage
      {
        const fa = Math.min(fp.front[0][0], fp.front[1][0]) + 0.3, fb = Math.max(fp.front[0][0], fp.front[1][0]) - 0.3;
        const cuts: [number, number][] = [[du - 1.3, du + 1.3]];
        if (fp.garage) cuts.push([Math.min(fp.garage[0][0], fp.garage[1][0]) - 0.5, Math.max(fp.garage[0][0], fp.garage[1][0]) + 0.5]);
        let u0 = fa;
        const bedV = frontV - 0.55;
        for (const [a, b2] of [...cuts.sort((x, y) => x[0] - y[0]), [fb, fb] as [number, number]]) {
          const e = Math.min(a, fb);
          if (e - u0 > 1.5 && rand() < (lush ? 0.95 : 0.7)) edges.push({ kind: 'bed', pts: [at(u0, bedV), at(e, bedV)], w: 0.9 });
          u0 = Math.max(u0, b2);
        }
      }
      if (rand() < 0.55) D('mailbox', rand() < 0.5 ? 0.9 : w - 0.9, -set + 0.6, angIn, 0.3);
      if (rand() < 0.6) {
        const gr = fp.garage ? Math.max(fp.garage[0][0], fp.garage[1][0]) > w / 2 : driveU !== undefined ? driveU < 0 : rand() < 0.5;
        D('wheelie_bins', gr ? w + 0.9 : -0.9, fp.garage ? 1.2 : dd * 0.3, ang, 0.8);
      }
      // AC units down the side of the house
      if (rand() < 0.6) X('ac_pair', rand() < 0.5 ? -0.75 : w + 0.75, dd * (0.55 + rand() * 0.3), face(0, 1) + Math.PI / 2, 0.6);
      for (let u = 1.2; u < w - 1; u += 2.6 + rand() * 1.6) {
        const p = at(u, frontV - 2);
        if (dist(p, door) > 1.8 && (!fp.garage || u < Math.min(fp.garage[0][0], fp.garage[1][0]) - 1 || u > Math.max(fp.garage[0][0], fp.garage[1][0]) + 1) && rand() < 0.35)
          dress.push({ type: 'bush', p, rot: 0, r: 0.9 });
      }
      if (lush && rand() < 0.5) X(rand() < 0.5 ? 'potted_palm' : 'pot_cluster', du + (rand() < 0.5 ? -1.6 : 1.6), frontV - 0.9, rand() * 6, 0.6, true);
      if (villa && (LUSH.has(z) || z === 'villas')) {
        // along the street: a hedge or a low wall, open at the path and the drive, piers at the openings
        const gaps: [number, number, string?][] = [];
        gaps.push([du - 1.6, du + 1.6, 'gate_walk']);
        if (fp.garage) gaps.push([Math.min(fp.garage[0][0], fp.garage[1][0]) - 0.6, Math.max(fp.garage[0][0], fp.garage[1][0]) + 0.6, 'gate_drive']);
        if (driveU !== undefined) gaps.push([driveU - 2, driveU + 2, 'gate_drive']);
        if (fountain) gaps.push([w / 2 - 2.5, w / 2 + 2.5]);
        const walled = rand() < 0.45;
        const fk: Wall['kind'] = walled ? 'wall' : 'hedge';
        const fs = walled ? wallStyle('wall', z, true) : style && kind === 'hedge' ? style : wallStyle('hedge', z, true);
        const pier = walled ? (fs === 'coral' ? 'cap_pier_coral' : 'cap_pier_stucco') : null;
        const fv = -set + 0.7;
        let u0 = -1.4;
        for (const [a, b2, gate] of gaps.sort((x, y) => x[0] - y[0])) {
          if (a - u0 > 1) fences.push({ kind: fk, style: fs, pts: [at(u0, fv), at(a, fv)] });
          if (pier) for (const pu of [a, b2]) X(pier.replace('cap_', ''), pu, fv, face(0, 1), 0.35);
          // walled villas: an iron gate across the drive and a small one at the path (Session 6)
          if (walled && gate && b2 > u0) D('extra', (a + b2) / 2, fv, face(0, 1), 0.3, { walk: true, extra: { sp: gate, w: b2 - a - 0.5 } });
          u0 = Math.max(u0, b2);
        }
        if (w + 1.4 - u0 > 1) fences.push({ kind: fk, style: fs, pts: [at(u0, fv), at(w + 1.4, fv)] });
      }

      // --- back yard ---------------------------------------------------------------------------------------
      let busyV = dd + 0.4; // the back yard from here on is free for things
      if (pool) {
        const { u0, u1, v0, v1, deck, left, band } = pool;
        const dk = rect(...deck);
        if (!blocked(dk, 0.2)) {
          addLot(dk, 'generic', 'travertine');
          addLot(rect(u0, v0, u1, v1), 'water', 'water');
          // loungers in pairs at the deck's sunny end, facing the pool; an umbrella by them
          const bu = left ? deck[0] + band / 2 : deck[2] - band / 2;
          for (let v = v0 + 1.1; v < v1 - 0.6; v += 2.3) if (rand() < 0.85) X('lounger_pair', bu, v, face(left ? 1 : -1, 0) + Math.PI, 1, true);
          if (rand() < 0.7) X(rand() < 0.5 ? 'umbrella_patio' : 'umbrella_patio_teal', bu, v1 + 0.2, rand() * 6, 1.2, true);
          // a table by the back door, the pump by the side fence
          if (rand() < 0.6) D(rand() < 0.5 || !villa ? 'patio_set' : 'extra', (u0 + u1) / 2, dd + 1.5, rand(), 1.1, villa ? { walk: true, extra: { sp: 'outdoor_sofa' } } : { walk: true });
          X('pool_equip', left ? Math.min(w + 0.4, deck[2] + 1) : Math.max(-0.4, deck[0] - 1), deck[3] - 0.8, face(0, 1), 0.7);
          if (villa && rand() < 0.5) X('cabana', left ? deck[0] + band / 2 : deck[2] - band / 2, deck[3] + 1.8, face(0, -1), 1.6);
          busyV = deck[3] + 0.5;
        } else pool = null;
      }
      if (!pool) {
        // a patio slab by the back door, a table or a lounge set on it, sometimes under a pergola
        const pw = Math.min(w - 1, 4 + rand() * (villa ? 5 : 3)), pu = 0.5 + rand() * Math.max(0, w - 1 - pw);
        const pd = villa ? 4 : 3.2;
        const pr = rect(pu, dd + 0.35, pu + pw, dd + 0.35 + pd);
        if (!blocked(pr, 0.2)) {
          addLot(pr, 'generic', villa ? 'travertine' : lush ? (rand() < 0.5 ? 'paver_drive' : 'brick') : rand() < 0.6 ? 'concrete' : 'paver_drive');
          const pc = pu + pw / 2, pv = dd + 0.35 + pd / 2;
          if (villa && pw >= 4 && rand() < 0.55) X('pergola', pc, pv, face(1, 0), 2, true);
          else if (lush && rand() < 0.45) X('outdoor_sofa', pc, pv, face(0, -1), 1.7, true);
          else D('patio_set', pc, pv, rand(), 1.1, { walk: true });
          busyV = dd + 0.35 + pd + 0.5;
        }
      }
      // beds along the back fence in the leafy districts
      if (lush && backV - busyV > 4 && rand() < 0.7) {
        edges.push({ kind: 'bed', pts: [at(0.2, backV - 0.95), at(w - 0.2, backV - 0.95)], w: 1 });
        reserve(rect(0.2, backV - 1.45, w - 0.2, backV - 0.45));
      }
      // one to three things in the rest of the yard, by district
      const things: [string, number, number][] = villa
        ? [['outdoor_kitchen', 1.3, 1.6], ['hot_tub', 1, 1.3], ['fire_pit', 1.2, 2.1], ['koi_pond', 0.6, 1.6], ['hammock', 0.8, 1.8], ['shade_sail', 0.5, 2.4], ['raised_beds', 0.3, 1.6], ['birdbath', 0.4, 0.4]]
        : lush
          ? [['fire_pit', 1, 2.1], ['hammock', 1, 1.8], ['koi_pond', 0.5, 1.6], ['raised_beds', 0.8, 1.6], ['playset', 0.8, 2.3], ['outdoor_kitchen', 0.5, 1.6], ['trampoline', 0.12, 1.95], ['birdbath', 0.5, 0.4]]
          : [['playset', 1.2, 2.3], ['trampoline', 0.22, 1.95], ['raised_beds', 0.8, 1.6], ['fire_pit', 0.7, 2.1], ['sandbox', 0.6, 1], ['hammock', 0.4, 1.8], ['shed', 1, 1.8]];
      const nThings = villa ? 2 + Math.floor(rand() * 2) : 1 + Math.floor(rand() * 2);
      const used = new Set<string>();
      for (let k = 0; k < nThings && backV - busyV > 3; k++) {
        let pickW = rand() * things.reduce((s, x) => s + (used.has(x[0]) ? 0 : x[1]), 0);
        const th = things.find((x) => !used.has(x[0]) && (pickW -= x[1]) <= 0);
        if (!th) break;
        used.add(th[0]);
        const [sp, , rad] = th;
        const u = rad + 0.4 + rand() * Math.max(0, w - 2 * rad - 0.8), v = busyV + rad + rand() * Math.max(0, backV - busyV - 2 * rad - 1.4);
        if (sp === 'trampoline') D('trampoline', u, v, 0, rad);
        else if (sp === 'shed') D('shed', u, v, ang + (rand() < 0.5 ? 0 : Math.PI / 2), rad);
        else X(sp, u, v, sp === 'hot_tub' || sp === 'fire_pit' || sp === 'birdbath' ? rand() * 6 : face(rand() < 0.5 ? 1 : 0, rand() < 0.5 ? 0 : 1), rad);
      }
      if (rand() < 0.25) D('shed', rand() < 0.5 ? 1.9 : w - 1.9, backV - 2.1, ang + (rand() < 0.5 ? 0 : Math.PI / 2), 1.8);
      // a villa garden on its own lot: palms down the side lines, a few trees on the lawn
      if (villa && plotYard?.uL !== undefined && plotYard.uR !== undefined) {
        const { uL, uR } = plotYard;
        const palmRow = rand() < 0.6;
        for (const u of [uL + 1.8, uR - 1.8]) for (let v = dd * 0.7; v < backV - 2; v += 6 + rand() * 2) if (rand() < (palmRow ? 0.8 : 0.3)) yard.push(['palm', at(u, v)]);
        for (let k = 0; k < 1 + Math.floor(rand() * 3); k++) yard.push([rand() < 0.5 ? 'palm' : 'tree', at(uL + 4 + rand() * Math.max(0, uR - uL - 8), busyV + 3 + rand() * Math.max(0, backV - busyV - 6))]);
      }
      // a waterfront garden ends in a private dock: a walk out to a T head, a boat on a lift or alongside
      if (z === 'villas' || z === 'island' || villa) {
        const heading = (du: number, dv: number) => {
          const d = add(mul(fr.t, du), mul(fr.n, dv));
          return Math.atan2(d[1], d[0]);
        };
        const du = w * (0.3 + rand() * 0.4);
        let v0 = -1;
        for (let v = dd + 4; v < dd + 60; v += 1)
          if (wet(at(du, v))) {
            v0 = v;
            break;
          }
        const Ld = 6 + rand() * 6;
        let open = v0 > 0;
        for (let v = v0 + 1; open && v <= v0 + Ld + 7; v += 2) for (const uu of [du - 6, du, du + 6]) if (!wet(at(uu, v))) open = false;
        // (and clear of a neighbour's dock, lift and boat)
        const dockArea = open ? rect(du - 7, v0 - 3, du + 7, v0 + Ld + 6) : [];
        if (open && privateDocks.some((o) => o.some((q) => pointInPoly(q, dockArea)) || dockArea.some((q) => pointInPoly(q, o)))) open = false;
        // (and off a marina's walks and slips)
        if (open) { const c0 = dockArea[0]; if (lots.some((l) => l.surface === 'boardwalk' && Math.abs(l.poly[0][0] - c0[0]) < 80 && Math.abs(l.poly[0][1] - c0[1]) < 80 && convexOverlap(l.poly, dockArea))) open = false; }
        if (open) {
          privateDocks.push(dockArea);
          const headV = v0 + Ld;
          lots.push({ id: `l${lid++}`, kind: 'land', surface: 'boardwalk', poly: clockwise(round(rect(du - 0.9, v0 - 2.5, du + 0.9, headV))) });
          lots.push({ id: `l${lid++}`, kind: 'land', surface: 'boardwalk', poly: clockwise(round(rect(du - 3.5, headV, du + 3.5, headV + 2.6))) });
          edges.push({ kind: 'dock', pts: [at(du, v0 - 2.5), at(du, headV + 0.2)], w: 1.8 });
          edges.push({ kind: 'dock', pts: [at(du - 3.5, headV + 1.3), at(du + 3.5, headV + 1.3)], w: 2.6 });
          for (const uu of [du - 3.4, du + 3.4]) prop('extra', at(uu, headV + 2.5), 0, { sp: 'piling' });
          const k = rand();
          const side = rand() < 0.5 ? -1 : 1;
          if (k < 0.35) {
            // on a lift beside the walk
            const lu = du + side * 3.2, lv = headV - 2.6;
            prop('extra', at(lu, lv), face(0, 1), { sp: 'boat_lift' });
            prop('extra', at(lu, lv), heading(0, 1), { sp: rand() < 0.6 ? 'boat_console' : 'boat_pontoon' });
          } else if (k < 0.75) {
            // alongside the head, one you can take
            D('boat', du, headV + 2.6 + 1.6, heading(side, 0), 3.6, { water: true, extra: { variant: rand() < 0.3 ? 'jetski' : 'speedboat' } });
          } else if (k < 0.85) prop('extra', at(du + side * 2.2, headV + 4), heading(side, 0), { sp: rand() < 0.5 ? 'boat_cruiser' : 'boat_sail' });
          if (rand() < 0.3) prop('extra', at(du - side * 1.6, v0 - 1.2), heading(0, 1) + 0.3, { sp: 'kayak_single' });
        }
      }
      return;
    }
    // the doors' places along the front (tables, racks and planters keep clear of them)
    const doorUs = b.entrances.filter((en) => en.kind !== 'garage').map((en) => dot2(sub(add(b.poly[en.edge], mul(sub(b.poly[(en.edge + 1) % b.poly.length], b.poly[en.edge]), en.t)), at(0, 0)), fr.t));
    const clearOfDoors = (u: number, m: number) => doorUs.every((du) => Math.abs(u - du) > m);
    // shops and bars: tables out on the sidewalk, bins behind
    // (the walk stays clear: the tables need the forecourt, or a frontage strip behind the walk)
    const front = Math.max(0, L.r.sidewalk - KERB - furnitureWidth(L.r.sidewalk) - WALK_MIN);
    if ((t === 'restaurant' || t === 'bar' || (t === 'hotel' && z === 'deco')) && CAFE.has(z) && L.r.sidewalk >= 3 && set + front >= 2.1) {
      for (let u = 1.6; u < w - 1.3; u += 2.9) if (rand() < 0.85 && clearOfDoors(u, 2.6)) D('cafe_set', u, -set - 1.45, ang, 1.3, { walk: true });
      // festoon lights zigzagging over the tables at night spots
      if ((t === 'bar' || z === 'deco' || z === 'havana' || rand() < 0.35) && w > 7) {
        const pts: Vec[] = [];
        for (let u = 0.8, k = 0; u < w - 0.6; u += 3, k++) pts.push(at(u, -set - (k % 2 ? 2.7 : 0.3)));
        if (pts.length >= 3) edges.push({ kind: 'lights', pts });
      }
    }
    // a dining terrace on a deep forecourt
    if ((t === 'restaurant' || t === 'bar') && set >= 5 && w >= 9 && rand() < 0.7) D('extra', w / 2, -set / 2, ang, 2.6, { walk: true, extra: { sp: 'dining_terrace' } });
    else if (t === 'restaurant' && dd >= 7 && rand() < 0.6) D('extra', rand() < 0.5 ? -3.6 : w + 3.6, Math.min(dd * 0.35, 4), ang + Math.PI / 2, 2.6, { walk: true, extra: { sp: 'dining_terrace' } });
    if ((t === 'store' || t === 'office') && URBAN.has(z) && L.r.sidewalk >= 3.5 && rand() < 0.22) {
      const u = w * (0.2 + rand() * 0.6);
      if (clearOfDoors(u, 2.4)) D('bike_rack', u, -set - 0.55, ang, 1.4, { walk: true });
    }
    // the service side out back: a dumpster enclosure on a pad, a grease bin at the kitchens,
    // condensers on the wall, now and then the delivery van
    const backFree = (u0: number, v0: number, u1: number, v1: number) => !blocked([at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)], 0.3);
    /** Rotation that points a sprite's top along local (du, dv). */
    const faceL = (du: number, dv: number) => {
      const d = add(mul(fr.t, du), mul(fr.n, dv));
      return Math.atan2(d[0], -d[1]);
    };
    if (SERVICE.has(t) && !FARM.has(z)) {
      const end = rand() < 0.5 ? 2.6 : w - 2.6;
      if (w >= 8 && backFree(end - 2.4, dd + 0.7, end + 2.4, dd + 4.1)) {
        addLot([at(end - 2.6, dd + 0.25), at(end + 2.6, dd + 0.25), at(end + 2.6, dd + 4.3), at(end - 2.6, dd + 4.3)], 'generic', 'concrete', false);
        D('extra', end, dd + 2.25, faceL(0, 1), 1.8, { walk: true, extra: { sp: 'dumpster_enclosure' } });
        if (EATS.has(t)) D('extra', end + (end < w / 2 ? 3.6 : -3.6), dd + 1.1, faceL(0, 1), 0.6, { extra: { sp: 'grease_bin' } });
      } else {
        // no room for a pad: a dumpster or the wheelie bins wherever they fit, out back or down the side
        const bin = rand() < 0.6 ? 'dumpster' : 'wheelie_bins';
        D(bin, w * (0.2 + rand() * 0.6), dd + 1.8, ang, bin === 'dumpster' ? 1.2 : 0.8);
        D(bin, rand() < 0.5 ? -1.3 : w + 1.3, dd * 0.7, ang + Math.PI / 2, 0.8);
      }
      for (let k = 0; k < 1 + Math.floor(w / 12); k++) if (rand() < 0.55) D('ac_unit', 1.2 + rand() * (w - 2.4), dd + 1.1, ang, 0.8);
      if (w > 14 && rand() < 0.22) {
        const u = w / 2 + (rand() - 0.5) * (w - 8);
        if (backFree(u - 3.4, dd + 0.5, u + 3.4, dd + 3.3)) D('extra', u, dd + 1.9, rand() < 0.5 ? ang : ang + Math.PI, 1.6, { walk: true, extra: { sp: 'delivery_van' } });
      }
    }
    // the bank: its limestone roof, a drive-through canopy down the side, the armoured van out back
    if (t === 'bank') {
      if (b.poly.length === 4 && w >= 12) b.roofSprite = 'hero_bank';
      for (const su of [w + 3.2, -3.2])
        if (backFree(su - 2.6, dd * 0.5 - 5.2, su + 2.6, dd * 0.5 + 5.2)) {
          addLot([at(su - 2.7, dd * 0.5 - 5.3), at(su + 2.7, dd * 0.5 - 5.3), at(su + 2.7, dd * 0.5 + 5.3), at(su - 2.7, dd * 0.5 + 5.3)], 'generic', 'asphalt', false);
          D('extra', su, dd * 0.5, faceL(1, 0), 2.5, { walk: true, extra: { sp: 'drive_canopy' } });
          break;
        }
      D('extra', w / 2, dd + 2, rand() < 0.5 ? ang : ang + Math.PI, 1.6, { extra: { sp: 'armored_van' } });
    }
    // nightclubs: one of the two rooftop-lounge roofs
    if (t === 'nightclub' && b.poly.length === 4) b.roofSprite = hashStr(b.id) % 2 ? 'hero_nightclub_1' : 'hero_nightclub_2';
    // a valet stand by the door of the bigger clubs and the hotels (Session 6)
    if (((t === 'nightclub' && w >= 22) || (t === 'hotel' && w >= 26)) && rand() < 0.6) D('extra', dot2(sub(door, at(0, 0)), fr.t) + 3, -Math.min(set, 4) * 0.5, ang, 1, { walk: true, extra: { sp: 'valet_stand' } });
    // apartments: an amenity court out back (a pool on its deck, a barbecue pavilion, a playground or a
    // dog run), a mailbox kiosk by the side
    if (t === 'apartment' && !URBAN.has(z) && w >= 16) {
      const Y = 13 + rand() * 7;
      const v0 = dd + 1.2;
      if (backFree(-0.5, v0, w + 0.5, v0 + Y)) {
        addLot([at(0, v0), at(w, v0), at(w, v0 + Y), at(0, v0 + Y)], 'generic', 'lawn', false);
        let u1 = 0.5;
        if (w >= 24 && rand() < 0.75) {
          // the pool: deck, water, loungers along the far side
          const pw = Math.min(14, w * 0.5), dk = 2.4;
          const ph = Math.min(7, Y - 2 * dk - 2.4);
          const pu = 1 + dk, pv = v0 + 1;
          addLot([at(1, pv), at(1 + pw + 2 * dk, pv), at(1 + pw + 2 * dk, pv + ph + 2 * dk), at(1, pv + ph + 2 * dk)], 'generic', 'travertine', false);
          addLot([at(pu, pv + dk), at(pu + pw, pv + dk), at(pu + pw, pv + dk + ph), at(pu, pv + dk + ph)], 'water', 'water', false);
          edges.push({ kind: 'coping', pts: [at(pu, pv + dk), at(pu + pw, pv + dk), at(pu + pw, pv + dk + ph), at(pu, pv + dk + ph)], closed: true, w: 0.45 });
          for (let u = pu + 1; u < pu + pw - 1; u += 2.6) if (rand() < 0.8) D('extra', u, pv + dk + ph + 1.3, faceL(0, -1), 0.9, { walk: true, extra: { sp: 'lounger_pair' } });
          if (rand() < 0.7) D('umbrella', pu + pw + dk * 0.5, pv + dk * 0.5, 0, 1, { walk: true });
          u1 = 1 + pw + 2 * dk + 1.2;
        }
        // the other amenities in what's left of the court
        const opts: [string, number, number][] = [['bbq_pavilion', 6.2, 4.2], ['playset', 4, 4], ['dog_run', 6.2, 6.2]];
        for (let k = 0; k < 2 && u1 < w - 4.5; k++) {
          const [sp, ow, oh] = opts.splice(Math.floor(rand() * opts.length), 1)[0];
          // (a play set turns at random: its corners swing out, so it keeps a wider berth)
          const pad = sp === 'playset' ? 0.9 : 0;
          if (u1 + pad + ow > w - 0.5 || oh > Y - 1) continue;
          D('extra', u1 + pad + ow / 2, v0 + 0.8 + oh / 2 + rand() * Math.max(0, Y - oh - 1.6), sp === 'playset' ? rand() * 6 : faceL(0, -1), Math.min(ow, oh) / 2, { walk: true, extra: { sp } });
          u1 += pad + ow + 1.5;
        }
        if (rand() < 0.6) fences.push({ kind: 'fence', style: 'pool', pts: [at(-0.6, dd * 0.6), at(-0.6, v0 + Y + 0.3), at(w + 0.6, v0 + Y + 0.3), at(w + 0.6, dd * 0.6)] });
      }
      D('extra', rand() < 0.5 ? -1.8 : w + 1.8, 2, ang, 1.1, { extra: { sp: 'mailbox_kiosk' } });
    }
    // towers in town: a plaza out front with planters and a fountain
    if ((t === 'office' || t === 'apartment' || t === 'hotel') && set >= 5) {
      addLot([at(0, -set + 0.05), at(w, -set + 0.05), at(w, 0), at(0, 0)], 'plaza', 'plaza', false);
      for (let u = 1.5; u < w - 1; u += 4.5) if (clearOfDoors(u, 3)) D('planter', u, -set + 1.3, ang, 1.1);
      if (set >= 9 && w >= 20) D('fountain', w * (rand() < 0.5 ? 0.28 : 0.72), -set / 2, 0, 3.1);
      for (let u = 4; u < w - 3; u += 9) if (rand() < 0.6) D('bench', u, -1.6, ang, 1);
    }
    // a barn in the country: a red tin roof (whether or not there is room for its yard)
    if (t === 'warehouse' && FARM.has(z) && b.poly.length === 4) b.roofSprite = 'prop_barn_roof';
    // work yards behind warehouses and workshops
    if ((t === 'warehouse' || t === 'workshop' || t === 'garage') && (IND.has(z) || FARM.has(z))) {
      const Y = plotYard?.yard ? Math.max(3, plotYard.backV - dd - 0.5) : 10 + rand() * 10;
      const yardPoly = plotYard?.yard ?? [at(-1, dd + 0.3), at(w + 1, dd + 0.3), at(w + 1, dd + Y), at(-1, dd + Y)];
      if (plotYard?.yard && blocked(yardPoly, 0.3)) plotYard.failed = true;
      if (!blocked(yardPoly, 0.3)) {
        addLot(yardPoly, 'generic', FARM.has(z) ? 'dirt' : plotYard?.yard ? (rand() < 0.45 ? 'gravel' : rand() < 0.7 ? 'concrete' : 'asphalt_old') : 'concrete');
        if (plotYard?.yard) plotYard.fence('chainlink', undefined);
        else if (rand() < 0.7) fences.push({ kind: FARM.has(z) ? 'fence' : 'chainlink', pts: [at(-1.3, dd * 0.4), at(-1.3, dd + Y + 0.3), at(w + 1.3, dd + Y + 0.3), at(w + 1.3, dd * 0.4)] });
        const spot = () => [1.5 + rand() * (w - 3), dd + 1.5 + rand() * (Y - 3)] as const;
        if (FARM.has(z)) {
          // the barn: a red tin roof; silos, a coop and a greenhouse round the yard
          if (rand() < 0.7) D('extra', w + 5.5, dd * 0.5, ang, 3.5, { walk: true, extra: { sp: 'silos' } });
          if (rand() < 0.5) D('extra', ...spot(), ang, 1.6, { walk: true, extra: { sp: 'chicken_coop' } });
          for (let k = 0; k < 3 + Math.floor(rand() * 5); k++) D('hay_bale', ...spot(), 0, 0.9, { walk: true });
          if (rand() < 0.5) D('tractor', ...spot(), rand() * 6, 2.3, { walk: true });
        } else {
          for (let k = 0; k < 2 + Math.floor(rand() * 4); k++) D('pallets', ...spot(), ang + (rand() < 0.3 ? 0.3 : 0), 0.85, { walk: true });
          for (let k = 0; k < Math.floor(rand() * 3); k++) D('barrels', ...spot(), rand() * 6, 1, { walk: true });
          for (let k = 0; k < Math.floor(rand() * 3); k++) D('crates', ...spot(), ang, 1.3, { walk: true });
          if (rand() < 0.7) D('dumpster', ...spot(), ang, 1.2, { walk: true });
          if (rand() < 0.3) D('forklift', ...spot(), rand() * 6, 1.7, { walk: true });
          // the yard's plant: propane, a standby generator, the transformer
          if (rand() < 0.45) D('extra', ...spot(), faceL(0, -1), 0.9, { walk: true, extra: { sp: 'propane_cage' } });
          if (w > 20 && rand() < 0.5) D('extra', ...spot(), ang, 1.6, { walk: true, extra: { sp: 'generator' } });
          if (w > 25 && rand() < 0.45) D('extra', ...spot(), ang, 1.3, { walk: true, extra: { sp: 'transformer' } });
        }
      }
    }
  }

  /** Puts down the dressing, fences, power lines and street trees, keeping clear of everything. */
  function placeDressing(): void {
    const used = new Hash<{ p: Vec; r: number }>(16);
    for (const p of props) if (p.type === 'palm' || p.type === 'tree' || p.type === 'parked_car') used.add({ p: [p.x, p.y], r: p.type === 'parked_car' ? 2.4 : 0.8 }, p.x - 3, p.y - 3, p.x + 3, p.y + 3);
    const clash = (p: Vec, r: number) => {
      for (const o of used.query(p[0] - r - 3, p[1] - r - 3, p[0] + r + 3, p[1] + r + 3)) if (dist(o.p, p) < o.r + r + 0.15) return true;
      return false;
    };
    const claim = (p: Vec, r: number) => used.add({ p, r }, p[0] - r, p[1] - r, p[0] + r, p[1] + r);
    // (walk-on dressing skips the lot test, but never stands in a building: a neighbour's, built close)
    const bld = new Hash<Vec[]>(32);
    for (const b of buildings) {
      const bb = bboxOf(b.poly);
      bld.add(b.poly, bb.x0, bb.y0, bb.x1, bb.y1);
    }
    const inBuilding = (q: Vec, r: number) => ([[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]] as Vec[]).some(([dx, dy]) => [...bld.query(q[0] + dx, q[1] + dy, q[0] + dx, q[1] + dy)].some((P) => pointInPoly([q[0] + dx, q[1] + dy], P)));
    for (const d of dress) {
      if (clash(d.p, d.r)) continue;
      if (d.water) {
        if (!wet(d.p)) continue;
      } else if (d.walk) {
        if (wet(d.p) || inBuilding(d.p, d.r * 0.8)) continue;
      } else if (blocked(rectPoly(d.p, d.r * 1.6, d.r * 1.6), 0.15)) continue;
      claim(d.p, d.r);
      prop(d.type, d.p, d.rot, d.extra);
    }
    // fences and hedges, piece by piece, wherever the ground is free
    for (const fc of fences) {
      const line = new Polyline(fc.pts);
      let run: Vec[] = [];
      const flush = () => {
        if (run.length >= 2 && dist(run[0], run[run.length - 1]) > 1.2) walls.push({ id: `w${wid++}`, kind: fc.kind, ...(fc.style ? { style: fc.style } : {}), pts: run.map((q) => [Math.round(q[0] * 100) / 100, Math.round(q[1] * 100) / 100] as Vec) });
        run = [];
      };
      const step = 1.2;
      for (let s0 = 0; s0 < line.length; s0 += step) {
        const a = line.at(s0).p, b = line.at(Math.min(line.length, s0 + step)).p;
        const mid = mul(add(a, b), 0.5);
        const bad = blocked(rectPoly(mid, step, 0.6, Math.atan2(b[1] - a[1], b[0] - a[0])), 0.05) || clash(mid, 0.4);
        if (bad) flush();
        else {
          if (!run.length) run.push(a);
          // keep corners: add a point at every original vertex
          run.push(b);
        }
      }
      flush();
    }
    // power lines along suburban, rural and industrial streets
    for (const L of lines) {
      if (L.up || L.r.kind === 'highway' || L.r.kind === 'alley' || L.line.length < 60) continue;
      const z = zoneAt(L.line.at(L.line.length / 2).p);
      if (!(SUBURB.has(z) || FARM.has(z) || IND.has(z) || z === 'westside')) continue;
      const side = (L.line.length * 7) % 2 < 1 ? 1 : -1;
      let last: Prop | null = null;
      for (let s = 12; s < L.line.length - 12; s += 36) {
        const { p, t: tt } = L.line.at(s);
        const q = add(p, mul(right(tt), side * (L.half + 0.7)));
        if (wet(q) || clash(q, 0.4) || blocked(rectPoly(q, 0.5, 0.5), 0.1, false)) {
          last = null;
          continue;
        }
        claim(q, 0.4);
        prop('power_pole', q, Math.atan2(tt[1], tt[0]));
        const cur = props[props.length - 1];
        if (last && dist([last.x, last.y], q) < 45) last.to = [cur.x, cur.y];
        last = cur;
      }
    }
    // the street furniture (Phase 4 street zones): each sidewalk is a kerb strip (0.5 m), a furniture
    // strip, the walk (always clear) and, where wide enough, a frontage strip by the buildings. Lamps,
    // hydrants, street trees, benches, bins and news boxes stand in one line down the middle of the
    // furniture strip, on a rhythm per street; corners, curb cuts and anything already there leave a
    // gap and the rhythm carries on past it.
    const aprons = new Hash<Vec[]>(32);
    for (const l of lots)
      if (l.kind === 'apron') {
        const b = bboxOf(l.poly);
        aprons.add(l.poly, b.x0, b.y0, b.x1, b.y1);
      }
    const nearApron = (q: Vec, m: number) => [...aprons.query(q[0] - m, q[1] - m, q[0] + m, q[1] + m)].some((P) => pointInPoly(q, P) || P.some((a, i) => segDist(q, a, P[(i + 1) % P.length]) < m));
    for (const L of lines) {
      if (L.up || L.r.kind === 'highway' || L.r.kind === 'alley' || L.r.sidewalk < 1.8) continue;
      const sw = L.r.sidewalk, len = L.line.length;
      if (len < 24) continue;
      const z = zoneAt(L.line.at(len / 2).p);
      const v = L.half - sw + 0.5 + furnitureWidth(sw) / 2;
      const leafy = sw >= 3 && (URBAN.has(z) || z === 'resort' || z === 'condo');
      const town = URBAN.has(z);
      const ang = (t: Vec) => Math.atan2(t[1], t[0]);
      /** The spot at s on side sd, or null where it falls on a corner, a curb cut, water or something already there. */
      const spot = (s: number, sd: 1 | -1, r: number): { q: Vec; t: Vec } | null => {
        if (s < 4 || s > len - 4) return null;
        const { p, t } = L.line.at(s);
        const q = add(p, mul(right(t), sd * v));
        if (wet(q) || onOtherRoad(q, L, 3) || nearApron(q, 1 + r) || clash(q, r)) return null;
        return { q, t };
      };
      const lamp = (s: number, sd: 1 | -1) => {
        const o = spot(s, sd, 0.4);
        if (!o) return;
        claim(o.q, 0.4);
        // (the arm reaches out over the road)
        const arm = mul(right(o.t), -sd);
        prop('streetlight', o.q, Math.atan2(arm[1], arm[0]), { sp: 'street' });
      };
      const small = (s: number, sd: 1 | -1, type: Prop['type'], r: number, extra: Partial<Prop> = {}) => {
        const o = spot(s, sd, r);
        if (!o) return;
        claim(o.q, r);
        prop(type, o.q, ang(o.t), extra);
      };
      if (leafy) {
        // trees every 9–12 m, every third slot a lamp (the two sides out of step); between the
        // slots now and then a hydrant, and in the town quarters a bench, a bin or a news box
        const gap = 9 + rand() * 3;
        const pal = z === 'deco' || z === 'resort' || z === 'condo';
        for (const sd of [1, -1] as const) {
          const phase = sd === 1 ? 0 : 1;
          for (let k = 0, s = 5 + rand() * gap; s < len - 5; k++, s += gap) {
            if (k % 3 === phase) lamp(s, sd);
            else {
              const o = spot(s, sd, 0.9);
              if (o) {
                claim(o.q, 0.9);
                const palm = pal || rand() < 0.35;
                if (!palm && rand() < 0.3) prop('extra', o.q, rand() * 6, { sp: 'tree_grate' });
                else prop(palm ? 'palm' : 'tree', o.q);
              }
            }
            const m = s + gap / 2, x = rand();
            if (x < 0.07) small(m, sd, 'hydrant', 0.35);
            else if (town && x < 0.13) small(m, sd, 'bench', 0.9);
            else if (town && x < 0.19) small(m, sd, 'bin', 0.4);
            else if (town && x < 0.22) small(m, sd, 'extra', 0.4, { sp: 'newsbox' });
          }
        }
      } else {
        // lamps alone, every 26–34 m, side to side; a hydrant across from one now and then
        let sd: 1 | -1 = rand() < 0.5 ? 1 : -1;
        for (let s = 9; s < len - 9; s += 26 + rand() * 8) {
          lamp(s, sd);
          if (rand() < 0.18) small(s + 4, sd === 1 ? -1 : 1, 'hydrant', 0.35);
          sd = sd === 1 ? -1 : 1;
        }
      }
    }
  }

  /** The stadium in its oval: the bowl in the middle, car parks round it, trees on the edge. */
  function stadium(poly: Vec[]): void {
    const c = centroid(poly);
    const b = bboxOf(poly);
    const W = b.x1 - b.x0, H = b.y1 - b.y0;
    const sw = Math.min(W * 0.62, 200), sh = sw * 0.5625;
    props.push({ id: `p${pid++}`, type: 'extra', x: c[0], y: c[1], rot: 0, sp: 'stadium', w: Math.round(sw), h: Math.round(sh) });
    reserve(rectPoly(c, sw, sh, 0));
    // car parks east and west of the bowl, north and south of it a plaza with trees
    for (const k of [-1, 1]) {
      const pw = (W - sw) / 2 - 18, ph = H * 0.5;
      if (pw < 20) continue;
      const pc: Vec = [c[0] + k * (sw / 2 + 8 + pw / 2), c[1]];
      const poly2 = clockwise(rectPoly(pc, pw, ph, Math.PI / 2));
      addLot(poly2, 'parking', 'parking');
      parkCars(poly2, 0.35);
      for (let y = -ph / 2 + 8; y < ph / 2 - 6; y += 22) prop('parking_light', [pc[0], pc[1] + y], 0);
    }
    for (let a = 0; a < Math.PI * 2; a += 0.09) {
      const q: Vec = [c[0] + Math.cos(a) * (W / 2 - 9), c[1] + Math.sin(a) * (H / 2 - 9)];
      if (!pointInPoly(q, poly)) continue;
      prop(rand() < 0.6 ? 'palm' : 'tree', q);
      reserve(rectPoly(q, 2, 2));
    }
  }

  /**
   * Leftover ground inside the town blocks (behind the frontage and the second row) becomes
   * something: pocket parks and gardens, paved courtyards, service yards with bins and AC units,
   * gravel storage yards and truck yards in the industrial quarters.
   */
  function fillInteriors(): void {
    const CORE = new Set<Z>(['downtown', 'financial']);
    const TOWN = new Set<Z>(['midtown', 'havana', 'deco', 'resort', 'condo', 'uptown']);
    const C = 3.5;
    const yards = new Hash<Vec[]>(48);
    for (const y of [...homeYards, ...tplYards]) {
      const xs = y.map((p) => p[0]), ys = y.map((p) => p[1]);
      yards.add(y, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
    }
    for (const f of fences) {
      if (f.pts.length !== 4) continue;
      const xs = f.pts.map((p) => p[0]), ys = f.pts.map((p) => p[1]);
      yards.add(f.pts, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
    }
    const inYard = (poly: Vec[]) => {
      const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
      for (const y of yards.query(Math.min(...xs) - 2, Math.min(...ys) - 2, Math.max(...xs) + 2, Math.max(...ys) + 2)) if (convexOverlap(poly, y, 1)) return true;
      return false;
    };
    const choose = (list: [string, number][]) => {
      let k = rand() * list.reduce((s, [, w]) => s + w, 0);
      for (const [t, w] of list) if ((k -= w) <= 0) return t;
      return list[0][0];
    };
    for (const blk of net.blocks) {
      const z = blk.zone as Z | null;
      const homes = !!z && (SUBURB.has(z) || LUSH.has(z) || z === 'westside');
      if (!z || blk.reserved || !(CORE.has(z) || TOWN.has(z) || IND.has(z) || homes)) continue;
      // (the park islands stay green)
      if (zoneAt(centroid(blk.pts)) === 'park') continue;
      // (behind houses, leave the back yards alone: only well clear of any building)
      const keepOff = homes ? 7 : 1.4;
      const P = blk.pts;
      // (squared up with the longest side that runs along a street, so the yards and greens line up
      // with the houses and kerbs: the Dec 2026 review found them tilted to shorelines and chords)
      let bi = 0, bl = 0, ri = -1, rl = 0;
      for (let i = 0; i < P.length; i++) {
        const l = dist(P[i], P[(i + 1) % P.length]);
        if (l > bl) (bl = l), (bi = i);
        const m = mul(add(P[i], P[(i + 1) % P.length]), 0.5);
        if (l > rl && [...segs.query(m[0] - 30, m[1] - 30, m[0] + 30, m[1] + 30)].some((sg) => sg.a !== sg.b && segDist(m, sg.a, sg.b) < sg.clear + 8)) (rl = l), (ri = i);
      }
      if (ri >= 0 && rl > 10) bi = ri;
      const u = norm(sub(P[(bi + 1) % P.length], P[bi])), v = right(u), ang = Math.atan2(u[1], u[0]);
      const o = P[bi];
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const p of P) {
        const d = sub(p, o), a = dot2(d, u), b = dot2(d, v);
        (u0 = Math.min(u0, a)), (u1 = Math.max(u1, a)), (v0 = Math.min(v0, b)), (v1 = Math.max(v1, b));
      }
      const nu = Math.ceil((u1 - u0) / C), nv = Math.ceil((v1 - v0) / C);
      if (nu < 5 || nv < 5 || nu * nv > 60000) continue;
      const at = (i: number, j: number): Vec => add(o, add(mul(u, u0 + (i + 0.5) * C), mul(v, v0 + (j + 0.5) * C)));
      const free = new Uint8Array(nu * nv);
      for (let j = 0; j < nv; j++)
        for (let i = 0; i < nu; i++) {
          const c = at(i, j);
          if (!pointInPoly(c, P)) continue;
          const sq = rectPoly(c, C, C, ang);
          if (blocked(sq, keepOff) || inYard(sq)) continue;
          free[j * nu + i] = 1;
        }
      // the biggest empty rectangles, one at a time
      const hgt = new Int32Array(nu);
      for (let iter = 0; iter < 40; iter++) {
        hgt.fill(0);
        let best = 0, bx = 0, by = 0, bw = 0, bh = 0;
        for (let j = 0; j < nv; j++) {
          for (let i = 0; i < nu; i++) hgt[i] = free[j * nu + i] ? hgt[i] + 1 : 0;
          const st: number[] = [];
          for (let i = 0; i <= nu; i++) {
            const h = i < nu ? hgt[i] : 0;
            while (st.length && hgt[st[st.length - 1]] >= h) {
              const hh = hgt[st.pop()!];
              const left = st.length ? st[st.length - 1] + 1 : 0;
              const ww = i - left;
              // long thin strips are paths, not yards
              const a = Math.min(ww, hh) >= 3 ? ww * hh : 0;
              if (a > best) (best = a), (bx = left), (by = j - hh + 1), (bw = ww), (bh = hh);
            }
            st.push(i);
          }
        }
        if (best < 12) break;
        for (let j = by; j < by + bh; j++) for (let i = bx; i < bx + bw; i++) free[j * nu + i] = 0;
        const Wm = bw * C - 1.2, Hm = bh * C - 1.2;
        const cen = add(o, add(mul(u, u0 + (bx + bw / 2) * C), mul(v, v0 + (by + bh / 2) * C)));
        const poly = clockwise(rectPoly(cen, Wm, Hm, ang));
        const L2 = (a: number, b: number): Vec => add(cen, add(mul(u, a), mul(v, b)));
        const area = Wm * Hm;
        let use = homes
          ? choose(area > 600 ? [['grove', 3], ['common', 3], ['garden', 1.2]] : [['grove', 3], ['common', 1]])
          : IND.has(z)
          ? choose(area > 700 ? [['truck', 3], ['gravel', 3], ['service', 0.6]] : [['gravel', 3], ['service', 1]])
          : CORE.has(z)
            ? choose(area > 500 ? [['plaza', 3], ['park', 3], ['service', 1.5]] : [['park', 2], ['service', 2], ['plaza', 1]])
            : choose(area > 400 ? [['park', 4], ['patio', 2], ['service', 1.2], ['plaza', 0.8]] : [['park', 3], ['patio', 1.5], ['service', 1.5]]);
        // a paved yard has a way in: a drive to the nearest street, or it isn't paved (Dec 2026 review:
        // dark pads in the middle of nowhere)
        if (use === 'service' || use === 'gravel' || use === 'truck') {
          let best: { a: Vec; b: Vec; clear: number; L?: unknown } | null = null, bd = Infinity;
          for (const sg of segs.query(cen[0] - 70, cen[1] - 70, cen[0] + 70, cen[1] + 70)) {
            if (sg.a === sg.b) continue;
            const d = segDist(cen, sg.a, sg.b) - sg.clear;
            if (d < bd) (bd = d), (best = sg);
          }
          let linked = false;
          if (best) {
            const ab = sub(best.b, best.a);
            const tt = Math.max(0, Math.min(1, dot2(sub(cen, best.a), ab) / Math.max(1e-6, dot2(ab, ab))));
            const np = add(best.a, mul(ab, tt));
            const dir = norm(sub(np, cen));
            const half = Math.abs(dot2(dir, u)) * Wm / 2 + Math.abs(dot2(dir, v)) * Hm / 2;
            const gap = dist(cen, np) - best.clear - half;
            if (gap < 2.5) linked = true;
            else if (gap < 40) {
              const da = Math.atan2(dir[1], dir[0]);
              const test = clockwise(rectPoly(add(cen, mul(dir, half + gap / 2)), Math.max(0.5, gap - 2.2), 5.5, da));
              if (!blocked(test, 0.2) && !inYard(test)) {
                addLot(clockwise(rectPoly(add(cen, mul(dir, half - 0.5 + (gap + 0.8) / 2)), gap + 0.8, 5.5, da)), 'generic', use === 'service' ? 'asphalt_old' : use === 'gravel' ? 'gravel' : 'slab');
                const Lr = best.L as L | undefined;
                if (Lr && !Lr.up) {
                  const pr = Lr.line.project(np);
                  const tq = Lr.line.at(pr.s).t;
                  apron(Lr, np, dot2(sub(cen, np), right(tq)) > 0 ? 1 : -1, 3, 'concrete');
                }
                linked = true;
              }
            }
          }
          if (!linked) use = IND.has(z) ? 'grove' : 'park';
        }
        // a big leftover is a green, not an acre of paving (Dec 2026 review: plazas 60-130 m across)
        const huge = Math.max(Wm, Hm) > 30 || area > 900;
        if (huge && (use === 'plaza' || use === 'patio')) use = choose([['park', 3], ['common', 2]]);
        /** The plot with its corners rounded off (and its edge a little ragged), for greens and stands of trees. */
        const soft = (jit: number, ex = 0.4) => {
          const pts: Vec[] = [];
          for (let k = 0; k < 28; k++) {
            const a = (k / 28) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
            const j = 1 - rand() * jit;
            pts.push(L2(Math.sign(ca) * Math.abs(ca) ** ex * (Wm / 2) * j, Math.sign(sa) * Math.abs(sa) ** ex * (Hm / 2) * j));
          }
          return clockwise(pts);
        };
        const D = (type: Prop['type'], p: Vec, rot: number, r: number, extra?: Partial<Prop>) => dress.push({ type, p, rot, r, walk: true, extra });
        // Calle Vieja: the block centres are cobbled courtyards round a fountain (Session 6)
        if (z === 'havana' && Wm > 9 && Hm > 9 && huge) use = choose([['common', 3], ['park', 2], ['grove', 1]]);
        else if (z === 'havana' && Wm > 9 && Hm > 9) {
          // Calle Vieja: the block centres are cobbled courtyards round a fountain (Session 6). Since the
          // Dec 2026 review less of a square stamp: the corners cut off and planted, smooth paving paths in
          // from the middle of each side, benches along them, planters by the path mouths.
          const ch = Math.min(4, Math.min(Wm, Hm) * 0.22);
          addLot(clockwise([L2(-Wm / 2 + ch, -Hm / 2), L2(Wm / 2 - ch, -Hm / 2), L2(Wm / 2, -Hm / 2 + ch), L2(Wm / 2, Hm / 2 - ch), L2(Wm / 2 - ch, Hm / 2), L2(-Wm / 2 + ch, Hm / 2), L2(-Wm / 2, Hm / 2 - ch), L2(-Wm / 2, -Hm / 2 + ch)]), 'plaza', 'cobble');
          addLot(clockwise(rectPoly(cen, Wm - 0.4, 2.4, ang)), 'plaza', 'pavers', false);
          addLot(clockwise(rectPoly(cen, 2.4, Hm - 0.4, ang)), 'plaza', 'pavers', false);
          const big = Wm > 13 && Hm > 13;
          const rr = big ? 5 : 3;
          addLot(clockwise(Array.from({ length: 20 }, (_, k) => L2(Math.cos((k / 20) * Math.PI * 2) * rr, Math.sin((k / 20) * Math.PI * 2) * rr))), 'plaza', 'pavers', false);
          if (big) D('fountain', cen, 0, 3.4);
          else {
            D('tree', cen, 0, 1.4);
            edges.push({ kind: 'bed', pts: Array.from({ length: 16 }, (_, k) => L2(Math.cos((k / 16) * Math.PI * 2) * 2, Math.sin((k / 16) * Math.PI * 2) * 2)), closed: true, w: 1.2 });
          }
          for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
            edges.push({ kind: 'bed', pts: [L2(a * (Wm / 2 - ch - 0.2), b * (Hm / 2 - 0.9)), L2(a * (Wm / 2 - 0.9), b * (Hm / 2 - ch - 0.2))], w: 1.6 });
            D(rand() < 0.6 ? 'palm' : 'tree', L2(a * (Wm / 2 - (ch + 1.1) / 2), b * (Hm / 2 - (ch + 1.1) / 2)), 0, 1.3);
            if (big && rand() < 0.8) D('bench', L2(a * (rr + 2.8), b * 2.5), ang, 1);
            if (rand() < 0.6) D('extra', L2(a * (Wm / 2 - 1.3), b * 2.4), ang, 0.9, { sp: 'planter' });
          }
          if (area > 260 && rand() < 0.7) D('patio_set', L2((rand() < 0.5 ? -1 : 1) * Wm * 0.28, (rand() < 0.5 ? -1 : 1) * Hm * 0.28), rand() * 6, 1.3);
          continue;
        }
        const scatter = (n: number, fn: (p: Vec) => void, m = 2) => {
          for (let k = 0; k < n; k++) fn(L2((rand() - 0.5) * (Wm - 2 * m), (rand() - 0.5) * (Hm - 2 * m)));
        };
        const palmy = z === 'deco' || z === 'resort' || z === 'condo' || z === 'havana';
        if (use === 'grove') {
          // a stand of trees over ground cover, shrubs under them
          addLot(soft(0.2, 0.75), 'park', 'groundcover');
          scatter(Math.max(2, Math.round(area / 55)), (p) => D(LUSH.has(z) && rand() < 0.45 ? 'palm' : 'tree', p, 0, 1.4), 2.5);
          scatter(Math.round(area / 35), (p) => D('bush', p, 0, 0.8), 1.2);
        } else if (use === 'common') {
          // the neighbours' green: an edged lawn with a path round it, trees and benches by the path, a
          // play area in the middle (Dec 2026: a straight path edge to edge over a green the colour of
          // the lawns round it read as a stray strip)
          const sp = soft(0);
          addLot(sp, 'park', 'grass');
          edges.push({ kind: 'edging', pts: sp, closed: true });
          const ringAt = (k: number): Vec[] =>
            Array.from({ length: 32 }, (_, i) => {
              const a = (i / 32) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
              return L2(Math.sign(ca) * Math.abs(ca) ** 0.6 * (Wm / 2 - k), Math.sign(sa) * Math.abs(sa) ** 0.6 * (Hm / 2 - k));
            });
          const tree = () => (LUSH.has(z) && rand() < 0.5 ? 'palm' : 'tree');
          if (Math.min(Wm, Hm) >= 18) {
            const out = ringAt(3.4), inn = ringAt(5);
            for (let i = 0; i < 32; i++) addLot(clockwise([out[i], out[(i + 1) % 32], inn[(i + 1) % 32], inn[i]]), 'generic', 'concrete', false);
            // trees outside the loop, benches on its inner side facing out over it
            const mid = ringAt(4.2);
            let run = 0;
            for (let i = 0; i < 32; i++) {
              const p0 = mid[i], p1 = mid[(i + 1) % 32];
              const t = norm(sub(p1, p0)), inw = norm(sub(cen, p0));
              run += dist(p0, p1);
              if (run > 9 && rand() < 0.8) {
                run = 0;
                D(tree(), add(p0, mul(inw, -2.4)), 0, 1.3);
              }
              if (i % 8 === 4 && rand() < 0.75) D('bench', add(p0, mul(inw, 1.9)), Math.atan2(t[1], t[0]), 1);
            }
            if (Math.min(Wm, Hm) >= 24) {
              D('extra', L2(-2.5, 0), ang, 2.4, { sp: 'playset' });
              if (rand() < 0.6) D('extra', L2(3.5, 0), ang, 1, { sp: 'sandbox' });
            } else for (let k = 0; k < 2; k++) D(tree(), L2((rand() - 0.5) * (Wm - 14), (rand() - 0.5) * (Hm - 14)), 0, 1.3);
          } else {
            // too narrow for a loop: trees along it, a bench at each end
            const along = Wm >= Hm, span = along ? Wm : Hm;
            const P2 = (a: number, b: number) => (along ? L2(a, b) : L2(b, a));
            for (let a = -span / 2 + 4; a < span / 2 - 3; a += 8 + rand() * 4) if (rand() < 0.8) D(tree(), P2(a, (rand() - 0.5) * 2), 0, 1.3);
            for (const k of [-1, 1]) if (rand() < 0.7) D('bench', P2(k * (span / 2 - 2.5), 0), along ? ang + Math.PI / 2 : ang, 1);
          }
          // shrubs along the edge
          for (const q of ringAt(1.3)) if (rand() < 0.3) D('bush', q, 0, 0.8);
          if (rand() < 0.4 && Math.min(Wm, Hm) >= 18) D('patio_set', L2((rand() < 0.5 ? -1 : 1) * (Wm / 2 - 9), (rand() < 0.5 ? -1 : 1) * (Hm / 2 - 9)), rand() * 6, 1.3);
        } else if (use === 'garden') {
          // a community garden: rows of raised beds on mulch, a shed, a fence round it
          addLot(poly, 'generic', 'mulch');
          for (let a = -Wm / 2 + 3; a < Wm / 2 - 2.5; a += 4.5) for (let b = -Hm / 2 + 3; b < Hm / 2 - 2.5; b += 4) if (rand() < 0.85) D('extra', L2(a, b), ang, 1.5, { sp: 'raised_beds' });
          D('shed', L2(Wm / 2 - 2.5, Hm / 2 - 2.5), ang, 1.8);
          const c4 = [L2(-Wm / 2 - 0.4, -Hm / 2 - 0.4), L2(Wm / 2 + 0.4, -Hm / 2 - 0.4), L2(Wm / 2 + 0.4, Hm / 2 + 0.4), L2(-Wm / 2 - 0.4, Hm / 2 + 0.4)];
          // (open on one side for the gate)
          fences.push({ kind: 'fence', style: 'wood', pts: [mul(add(c4[0], c4[1]), 0.5), c4[1], c4[2], c4[3], c4[0], add(c4[0], mul(sub(c4[1], c4[0]), 0.4))] });
        } else if (use === 'park') {
          // a pocket park: rounded, kerbed
          const sp = soft(0);
          addLot(sp, 'park', 'grass');
          if (!homes) edges.push({ kind: 'curb', pts: sp, closed: true, w: 0.45 });
          scatter(Math.max(1, Math.round(area / 110)), (p) => D(palmy && rand() < 0.6 ? 'palm' : 'tree', p, 0, 1.2), 3);
          scatter(Math.round(area / 45), (p) => D('bush', p, 0, 0.8), 1.2);
          if (Wm > 14) for (const k of [-1, 1]) if (rand() < 0.7) D('bench', L2(k * Wm * 0.25, -Hm / 2 + 1.2), ang, 1);
          if (z === 'havana' && rand() < 0.6) D('patio_set', L2((rand() - 0.5) * Wm * 0.5, (rand() - 0.5) * Hm * 0.5), 0, 1.3);
        } else if (use === 'plaza' || use === 'patio') {
          addLot(poly, 'plaza', 'pavers');
          const step = use === 'plaza' ? 9 : 11;
          for (let a = -Wm / 2 + 3.5; a <= Wm / 2 - 3.5; a += step)
            for (const b of [-Hm / 2 + 3, Hm / 2 - 3]) {
              if (rand() < 0.5) D('extra', L2(a, b), rand() * 6, 1, { sp: 'tree_grate' });
              else D(palmy ? 'palm' : 'tree', L2(a, b), 0, 1);
            }
          if (use === 'plaza' && Wm > 18 && Hm > 16) D('fountain', cen, 0, 3.4);
          if (use === 'patio') scatter(Math.max(2, Math.round(area / 60)), (p) => D('cafe_set', p, rand() * 6, 1.5), 3);
          for (const [a, b] of [[-1, -1], [1, 1]] as const) D('planter', L2(a * (Wm / 2 - 1.2), b * (Hm / 2 - 1.2)), 0, 1);
          if (Wm > 12) D('bench', L2(0, Hm / 2 - 1.2), ang, 1);
        } else if (use === 'service') {
          addLot(poly, 'generic', 'asphalt_old');
          const edge = rand() < 0.5 ? -1 : 1;
          for (let a = -Wm / 2 + 2; a < Wm / 2 - 2; a += 4 + rand() * 4) {
            const k = rand();
            D(k < 0.35 ? 'dumpster' : k < 0.6 ? 'ac_unit' : k < 0.75 ? 'wheelie_bins' : k < 0.88 ? 'pallets' : 'barrels', L2(a, edge * (Hm / 2 - 1.2)), ang, 1.2);
          }
          scatter(2 + Math.floor(rand() * 3), (p) => D('decal', p, rand() * 6, 0.1, { sp: rand() < 0.6 ? 'oil' : 'crack', w: 1.2 + rand() * 1.4 }), 1.5);
          if (rand() < 0.4) scatter(1, (p) => D('decal', p, rand() * 6, 0.1, { sp: 'puddle' }), 3);
        } else if (use === 'gravel') {
          addLot(poly, 'generic', 'gravel');
          scatter(Math.round(area / 60), (p) => {
            const k = rand();
            D(k < 0.35 ? 'pallets' : k < 0.6 ? 'crates' : k < 0.8 ? 'barrels' : 'dumpster', p, ang + (rand() < 0.5 ? 0 : Math.PI / 2), 1.4);
          }, 2);
          if (Wm > 16 && rand() < 0.55) D('container', L2(-Wm / 2 + 7.5, Hm / 2 - 2.2), ang, 6.2);
          if (rand() < 0.4) D('forklift', L2((rand() - 0.5) * Wm * 0.4, 0), ang, 1.8);
        } else {
          addLot(poly, 'generic', 'slab');
          // trailers parked side by side across the yard
          const along = Wm >= Hm, len = along ? Hm : Wm, span = along ? Wm : Hm;
          if (len > 16)
            for (let a = -span / 2 + 3; a < span / 2 - 3; a += 4.2) {
              if (rand() < 0.4) continue;
              D('extra', along ? L2(a, (len - 14.5) / 2 * (rand() < 0.5 ? -1 : 1)) : L2((len - 14.5) / 2, a), along ? ang + Math.PI / 2 : ang, 1.6, { sp: 'trailer' });
            }
          scatter(3 + Math.floor(rand() * 4), (p) => D('decal', p, rand() * 6, 0.1, { sp: rand() < 0.7 ? 'oil' : 'skid' }), 2);
        }
      }
    }
  }

  /** Fenced back yards in the suburbs are not bare lawns: a tree, shrubs along the fence. */
  function yardPlants(): void {
    for (const f of fences) {
      if (f.pts.length !== 4 || f.kind === 'chainlink') continue;
      const c = centroid(f.pts);
      const z = zoneAt(c);
      if (!(SUBURB.has(z) || LUSH.has(z) || z === 'westside')) continue;
      if (Math.abs(polyArea(f.pts)) < 60) continue;
      if (rand() < 0.65) yard.push([rand() < 0.5 ? 'palm' : 'tree', add(c, [(rand() - 0.5) * 4, (rand() - 0.5) * 4])]);
      for (let i = 0; i < 4; i++) {
        const a = f.pts[i], b = f.pts[(i + 1) % 4];
        const len = dist(a, b);
        if (len < 6) continue;
        const inward = norm(sub(c, mul(add(a, b), 0.5)));
        for (let s = 2 + rand() * 3; s < len - 2; s += 4 + rand() * 6) if (rand() < 0.45) dress.push({ type: 'bush', p: add(add(a, mul(sub(b, a), s / len)), mul(inward, 1)), rot: 0, r: 0.7 });
      }
    }
  }

  /** Shop fronts: striped awnings, café tables out front, newspaper boxes by the kerb. */
  function streetLife(): void {
    const SHOPS = new Set<BuildingType>(['store', 'restaurant', 'bar', 'fastfood', 'pharmacy', 'barber' as BuildingType, 'laundromat' as BuildingType, 'electronics', 'jewelry', 'minimarket']);
    const EAT = new Set<BuildingType>(['restaurant', 'bar', 'fastfood']);
    const onRoadway = (q: Vec) => {
      for (const sg of segs.query(q[0] - 1, q[1] - 1, q[0] + 1, q[1] + 1)) {
        const Lx = sg.L as L | undefined;
        if (!Lx) return true;
        // (the sidewalk too: its walk stays clear)
        if (segDist(q, sg.a, sg.b) < Lx.half + 0.7) return true;
      }
      return false;
    };
    for (const b of buildings) {
      if (!SHOPS.has(b.type)) continue;
      const c = centroid(b.poly);
      const z = zoneAt(c);
      if (FARM.has(z) || z === 'villas') continue;
      const e = b.entrances.find((x) => x.kind === 'front');
      if (!e) continue;
      const a = b.poly[e.edge], bb = b.poly[(e.edge + 1) % b.poly.length];
      const len = dist(a, bb);
      if (len < 4) continue;
      const t = norm(sub(bb, a));
      let n = right(t);
      const door = add(a, mul(sub(bb, a), e.t));
      if (dot2(n, sub(door, c)) < 0) n = mul(n, -1);
      const ang = Math.atan2(t[1], t[0]);
      if (rand() < (URBAN.has(z) || CAFE.has(z) ? 0.7 : 0.4)) {
        const w = Math.min(len * 0.85, 4 + rand() * 4);
        props.push({ id: `p${pid++}`, type: 'extra', x: Math.round((door[0] + n[0] * 1.1) * 100) / 100, y: Math.round((door[1] + n[1] * 1.1) * 100) / 100, rot: Math.round(Math.atan2(-n[0], n[1]) * 1000) / 1000, sp: ['awning_red', 'awning_green', 'awning_blue', 'awning_coral'][hashStr(b.id) % 4], w: Math.round(w * 10) / 10 });
      }
      if (EAT.has(b.type) && CAFE.has(z))
        for (const k of [-1, 1]) {
          const q = add(add(door, mul(n, 2.4)), mul(t, k * 2.2));
          if (!onRoadway(q) && !blocked(rectPoly(q, 1.6, 1.6), 0.1, false)) prop('cafe_set', q, ang);
        }
    }
  }

  /** Marks on the ground: manholes, storm drains, cracks and patches, skid marks, oil, leaves. */
  function decals(): void {
    const dec = (sp: string, p: Vec, rot: number, w?: number) => prop('decal', p, rot, w ? { sp, w: Math.round(w * 10) / 10 } : { sp });
    for (const Lx of lines) {
      if (Lx.up || Lx.r.kind === 'highway') continue;
      const rw = roadWidth(Lx.r) / 2, len = Lx.line.length;
      if (len < 12) continue;
      const z = zoneAt(Lx.line.at(len / 2).p);
      const worn = IND.has(z) || z === 'westside' || z === 'havana' || FARM.has(z) || Lx.r.kind === 'alley';
      for (let s = 15 + rand() * 30; s < len - 10; s += 70 + rand() * 50) {
        const { p, t } = Lx.line.at(s);
        const q = add(p, mul(right(t), (rand() < 0.5 ? -1 : 1) * Lx.r.laneWidth * 0.5));
        if (!wet(q)) dec('manhole', q, rand() * 6);
      }
      if (Lx.r.sidewalk > 0 && Lx.r.kind !== 'alley')
        for (const s of [14, len - 14])
          for (const side of [1, -1]) {
            if (s <= 0 || s >= len || rand() < 0.5) continue;
            const { p, t } = Lx.line.at(s);
            const q = add(p, mul(right(t), side * (rw - 0.5)));
            if (!wet(q)) dec('drain', q, Math.atan2(t[1], t[0]));
          }
      const every = worn ? 32 : 75;
      for (let s = rand() * every; s < len; s += every * (0.6 + rand() * 0.8)) {
        const { p, t } = Lx.line.at(s);
        const q = add(p, mul(right(t), (rand() * 2 - 1) * Math.max(0.5, rw - 1.2)));
        if (wet(q)) continue;
        const k = rand();
        dec(k < 0.45 ? 'crack' : k < 0.8 ? 'patch' : k < 0.9 && worn ? 'puddle' : 'oil', q, Math.atan2(t[1], t[0]) + (rand() - 0.5) * 0.6);
      }
    }
    for (const n of data.nodes) if ((nodeDeg.get(n.id) ?? 0) >= 3 && !lv(n) && rand() < 0.14) dec('skid', [n.x + (rand() - 0.5) * 8, n.y + (rand() - 0.5) * 8], rand() * 6);
    const n0 = props.length;
    for (let i = 0; i < n0; i++) {
      const p = props[i];
      if (p.type === 'parked_car' && rand() < 0.3) dec('oil', [p.x + (rand() - 0.5), p.y + (rand() - 0.5)], rand() * 6, 1.1 + rand() * 0.8);
      else if (p.type === 'tree' && rand() < 0.25) dec('leaves', [p.x + (rand() - 0.5) * 3, p.y + (rand() - 0.5) * 3], rand() * 6, 1.4 + rand() * 1.6);
    }
  }

  function airport(poly: Vec[]): void {
    // the site is a turned rectangle: work in its own frame (u along it, v across, from the centre)
    const [p0, p1, , p3] = poly;
    const u = norm(sub(p1, p0)), v = norm(sub(p3, p0)), W = dist(p0, p1), H = dist(p0, p3);
    const c = mul(add(p0, poly[2]), 0.5), ang = Math.atan2(u[1], u[0]);
    // (v runs towards the side nearest the town's north, where the gate is)
    const sv = v[1] < 0 ? 1 : -1;
    const at = (x: number, y: number): Vec => add(c, add(mul(u, x), mul(v, sv * y)));
    const rect = (x: number, y: number, w: number, h: number) => clockwise(rectPoly(at(x, y), w, h, ang));
    addLot(poly, 'field', 'grass', false);
    // the runway and a shorter one beside it, a taxiway, the apron
    addLot(rect(0, -H / 2 + 120, W - 110, 45), 'runway', 'asphalt', false);
    addLot(rect(40, -H / 2 + 235, W - 300, 35), 'runway', 'asphalt', false);
    // (airside tarmac, not car parks)
    addLot(rect(0, -H / 2 + 180, W - 200, 20), 'generic', 'asphalt', false);
    const apronY = H / 2 - 150;
    addLot(rect(0, apronY, W - 260, 120), 'generic', 'concrete', false);
    addLot(rect(-80, (apronY + 60 + -H / 2 + 190) / 2, 22, apronY + 60 - (-H / 2 + 190)), 'generic', 'asphalt', false);
    // the terminal and hangars between the apron and the gate side
    const termY = H / 2 - 55;
    const term = rect(60, termY, 300, 50);
    buildings.push({ id: `b${bid++}`, type: 'office', poly: round(term), floors: 3, name: 'Airport terminal', roofSprite: 'edge_terminal_roof', entrances: [{ edge: 0, t: 0.5, kind: 'front' }, { edge: 2, t: 0.3, kind: 'service' }, { edge: 2, t: 0.7, kind: 'service' }] });
    // jet bridges from the terminal's airside face out over a strip of apron
    addLot(rect(60, termY - 25 - 12, 280, 24), 'generic', 'concrete', false);
    const out = mul(v, -sv);
    for (const x of [-60, -10, 40, 90, 140, 180]) prop('extra', at(x, termY - 25 - 11), Math.atan2(out[1], out[0]), { sp: 'jet_bridge' });
    // airliners nosed in at four of the bridges (nose to the terminal); tugs, baggage trains, a fuel truck
    const inward = Math.atan2(-out[1], -out[0]);
    for (const x of [-60, 40, 90, 180]) {
      prop('extra', at(x - 3, termY - 25 - 11 - 25), inward, { sp: 'airliner' });
      if (rand() < 0.8) prop('extra', at(x + 14, termY - 25 - 11 - 24 + rand() * 6), inward + Math.PI / 2, { sp: 'baggage_train' });
    }
    prop('extra', at(140 + 10, termY - 25 - 11 - 28), inward + 0.4, { sp: 'airport_fuel_truck' });
    for (let i = 0; i < 2; i++) prop('extra', at(-W / 2 + 101 + i * 62, termY - 5 - 22 - 20), inward, { sp: 'regional_jet' });
    for (let i = 0; i < 3; i++) {
      const h = rect(-W / 2 + 70 + i * 62, termY - 5, 52, 44);
      buildings.push({ id: `b${bid++}`, type: 'warehouse', poly: round(h), floors: 1, name: 'Hangar', entrances: [{ edge: 0, t: 0.5, kind: 'front' }, { edge: 2, t: 0.5, kind: 'service' }] });
    }
    // perimeter fence, open at a gate on the gate side; a car park outside the terminal
    const e = 10;
    walls.push({ id: `w${wid++}`, kind: 'chainlink', pts: [at(220, H / 2 - e), at(W / 2 - e, H / 2 - e), at(W / 2 - e, -H / 2 + e), at(-W / 2 + e, -H / 2 + e), at(-W / 2 + e, H / 2 - e), at(250, H / 2 - e)] });
    addLot(rect(235, H / 2 - 30, 30, 50), 'parking', 'asphalt', false);
    reserve(poly);
    airportGrounds = poly;
    // its buildings were placed without reserving: reserve them now (drives go round them)
    for (const b of buildings.slice(-4)) reserve(b.poly);
  }

  function golf(poly: Vec[]): void {
    addLot(poly, 'golf', 'grass');
    const b = bboxOf(poly);
    const keepOut: { c: Vec; r: number }[] = []; // bunkers and trees, for the golf carts below
    for (let i = 0; i < 9; i++) {
      const c: Vec = [b.x0 + 40 + rand() * (b.x1 - b.x0 - 80), b.y0 + 40 + rand() * (b.y1 - b.y0 - 80)];
      if (rand() < 0.5) {
        const bw = 10 + rand() * 12, bh = 6 + rand() * 8;
        addLot(rectPoly(c, bw, bh, rand()), 'generic', 'sand', false);
        keepOut.push({ c, r: Math.hypot(bw, bh) / 2 + 2 });
      } else
        for (let k = 0; k < 6; k++) {
          const q = add(c, [(rand() - 0.5) * 50, (rand() - 0.5) * 50]);
          prop(rand() < 0.5 ? 'palm' : 'tree', q);
          keepOut.push({ c: q, r: 4 });
        }
    }
    const pond = rectPoly([(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], 70, 40, 0.3);
    lots.push({ id: `l${lid++}`, kind: 'water', surface: 'water', poly: clockwise(round(pond)) });
    // golf carts: a row of them parked at the course edge nearest a street, and a few out on the course
    const inPond = (q: Vec) => pointInPoly(q, pond);
    // (not blocked(): the course's own lot would block everything; bunkers, trees and the pond are checked here)
    const okCart = (q: Vec) => pointInPoly(q, poly) && !inPond(q) && !wet(q) && keepOut.every((o) => dist(q, o.c) > o.r) && dist(q, [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]) > 42;
    let best: { p: Vec; d: number; ln: (typeof lines)[number] } | null = null;
    for (const L of lines) {
      const len = L.line.length;
      for (let s = 0; s <= len; s += 25) {
        const p = L.line.at(s).p;
        if (p[0] < b.x0 - 60 || p[0] > b.x1 + 60 || p[1] < b.y0 - 60 || p[1] > b.y1 + 60) continue;
        let dmin = Infinity;
        for (let i = 0; i < poly.length; i++) dmin = Math.min(dmin, segDist(p, poly[i], poly[(i + 1) % poly.length]));
        if (dmin > 2 && (!best || dmin < best.d)) best = { p, d: dmin, ln: L };
      }
    }
    const cc: Vec = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    if (best) {
      // walk in from the street until well inside the course, then line the carts up across that direction
      const dir = norm(sub(cc, best.p));
      let q = best.p;
      for (let k = 0; k < 40 && !(pointInPoly(q, poly) && pointInPoly(add(q, mul(dir, -8)), poly)); k++) q = add(q, mul(dir, 4));
      q = add(q, mul(dir, 6));
      const side = right(dir);
      const rot = Math.atan2(dir[1], dir[0]) + Math.PI / 2;
      for (let i = -3; i <= 3; i++) {
        const p = add(q, mul(side, i * 1.7));
        if (okCart(p) && rand() < 0.85) prop('extra', p, rot, { sp: 'golf_cart' });
      }
    }
    for (let k = 0, n = 0; k < 60 && n < 7; k++) {
      const p: Vec = [b.x0 + 30 + rand() * (b.x1 - b.x0 - 60), b.y0 + 30 + rand() * (b.y1 - b.y0 - 60)];
      if (!okCart(p) || dist(p, cc) < 45) continue;
      prop('extra', p, rand() * Math.PI * 2, { sp: 'golf_cart' });
      n++;
    }
  }

  /**
   * A city park laid out like one (the Dec 2026 review: the oval parks were only trees on grass): a
   * loop path inside the edge, two paths across meeting at a round plaza with a fountain, flower beds
   * round the plaza, benches and lamps along the paths, a playground and picnic tables in two of the
   * quarters, trees and shrubs in the lawns between.
   */
  function cityPark(poly: Vec[]): void {
    addLot(poly, 'park', 'grass');
    const c = centroid(poly);
    // the long axis
    let far = poly[0];
    for (const q of poly) if (dist(q, c) > dist(far, c)) far = q;
    const u = norm(sub(far, c)), v = right(u), ang = Math.atan2(u[1], u[0]);
    const P2 = (a: number, b: number): Vec => add(c, add(mul(u, a), mul(v, b)));
    const reach = (d: Vec) => {
      // how far the park runs from the centre in direction d
      let r = 0;
      while (r < 400 && pointInPoly(add(c, mul(d, r + 1)), poly)) r += 1;
      return r;
    };
    const RU = reach(u), RU2 = reach(mul(u, -1)), RV = reach(v), RV2 = reach(mul(v, -1));
    // the loop: 16 m inside the edge, 3.2 m wide
    const inset = (q: Vec, d: number) => add(c, mul(sub(q, c), Math.max(0.2, 1 - d / Math.max(1, dist(q, c)))));
    const loop = poly.map((q) => inset(q, 16));
    for (let i = 0; i < poly.length; i++) {
      const j = (i + 1) % poly.length;
      addLot(clockwise([inset(poly[i], 14.4), inset(poly[j], 14.4), inset(poly[j], 17.6), inset(poly[i], 17.6)]), 'generic', 'concrete', false);
    }
    // the paths across, out to the sidewalk at both ends
    addLot(clockwise(rectPoly(P2((RU - RU2) / 2, 0), RU + RU2 + 2, 3.2, ang)), 'generic', 'concrete', false);
    addLot(clockwise(rectPoly(P2(0, (RV - RV2) / 2), 3.2, RV + RV2 + 2, ang)), 'generic', 'concrete', false);
    // the plaza and its fountain, beds round it (open where the paths come in)
    const disc = (r: number, n = 28) => clockwise(Array.from({ length: n }, (_, k) => P2(Math.cos((k / n) * Math.PI * 2) * r, Math.sin((k / n) * Math.PI * 2) * r)));
    addLot(disc(11), 'plaza', 'pavers', false);
    prop('fountain', c, 0);
    for (let q = 0; q < 4; q++) {
      const a0 = (q * Math.PI) / 2 + 0.28, a1 = ((q + 1) * Math.PI) / 2 - 0.28;
      const arc: Vec[] = [];
      for (let k = 0; k <= 8; k++) {
        const a = a0 + ((a1 - a0) * k) / 8;
        arc.push(P2(Math.cos(a) * 12.4, Math.sin(a) * 12.4));
      }
      edges.push({ kind: 'bed', pts: arc, w: 1.6 });
      // a bench on the plaza in each quarter, facing the fountain
      const am = (a0 + a1) / 2;
      prop('bench', P2(Math.cos(am) * 8.6, Math.sin(am) * 8.6), ang + am + Math.PI / 2);
    }
    // benches and lamps along the loop, inside it
    const segs2: [Vec, Vec][] = [];
    for (let i = 0; i < loop.length; i++) segs2.push([loop[i], loop[(i + 1) % loop.length]]);
    let run = 0;
    for (const [a, b] of segs2) {
      const len = dist(a, b), t = norm(sub(b, a));
      for (let s = 0; s < len; s += 2) {
        run += 2;
        const p = add(a, mul(t, s));
        const inw = norm(sub(c, p));
        if (run % 26 === 0) prop('bench', add(p, mul(inw, 2.6)), Math.atan2(t[1], t[0]));
        if (run % 34 === 0) prop('parking_light', add(p, mul(inw, -2.3)), 0);
      }
    }
    for (const [d, R] of [[u, RU], [mul(u, -1), RU2], [v, RV], [mul(v, -1), RV2]] as [Vec, number][])
      for (let r = 20; r < R - 20; r += 22) {
        const side = right(d);
        prop('bench', add(add(c, mul(d, r)), mul(side, 2.6)), Math.atan2(d[1], d[0]));
        prop('parking_light', add(add(c, mul(d, r + 11)), mul(side, -2.3)), 0);
      }
    // the playground in one quarter, picnic tables in the opposite one
    const qa = Math.PI / 4 + (rand() < 0.5 ? 0 : Math.PI / 2);
    const pr = Math.min(RU, RV) * 0.45;
    const pg = add(c, add(mul(u, Math.cos(qa) * pr), mul(v, Math.sin(qa) * pr)));
    const pgPoly = clockwise(rectPoly(pg, 17, 12, ang));
    addLot(pgPoly, 'generic', 'mulch', false);
    edges.push({ kind: 'edging', pts: pgPoly, closed: true });
    prop('extra', add(pg, mul(u, -3)), ang, { sp: 'playset' });
    prop('extra', add(add(pg, mul(u, 4.5)), mul(v, -2)), ang, { sp: 'sandbox' });
    for (const k of [-1, 1]) prop('bench', add(add(pg, mul(u, k * 5)), mul(v, 7.6)), ang);
    const pc = add(c, add(mul(u, -Math.cos(qa) * pr), mul(v, -Math.sin(qa) * pr)));
    for (let k = 0; k < 4; k++) prop('patio_set', add(pc, add(mul(u, (k % 2) * 7 - 3.5), mul(v, Math.floor(k / 2) * 6 - 3))), ang + (rand() - 0.5) * 0.3);
    // trees and shrubs in the lawns, clear of the paths, the plaza and the two corners
    const nearPath = (q: Vec) => {
      if (dist(q, c) < 17) return true;
      const a = dot2(sub(q, c), u), b = dot2(sub(q, c), v);
      if (Math.abs(a) < 4.5 || Math.abs(b) < 4.5) return true;
      if (dist(q, pg) < 13 || dist(q, pc) < 9) return true;
      return segs2.some(([p0, p1]) => segDist(q, p0, p1) < 4.2);
    };
    const b = bboxOf(poly);
    const n = Math.round(Math.abs(polyArea(poly)) * 0.0028);
    for (let i = 0; i < n * 3 && i < 4000; i++) {
      const q: Vec = [b.x0 + rand() * (b.x1 - b.x0), b.y0 + rand() * (b.y1 - b.y0)];
      if (!pointInPoly(q, poly) || wet(q) || nearPath(q) || onOtherRoad(q, null, 1) || !pointInPoly(inset(q, -3), poly)) continue;
      const k = rand();
      prop(k < 0.45 ? 'tree' : k < 0.75 ? 'palm' : 'bush', q);
    }
  }

  /**
   * Lakes and big ponds get a shore (the Dec 2026 review: the lake had no edge at all): rocks along
   * most of it, reedy grass in the gaps, a bench or two looking out, a little fishing dock on the
   * bigger ones.
   */
  function lakeShores(): void {
    const coped = new Set(edges.filter((e) => e.closed).map((e) => `${Math.round(e.pts[0][0])},${Math.round(e.pts[0][1])}`));
    for (const l of [...lots]) {
      if (l.kind !== 'water' || l.surface !== 'water') continue;
      const A = Math.abs(polyArea(l.poly));
      if (A < 1200 || bboxOf(l.poly).x1 < 300) continue; // (pools; the wetland pools have their mangroves)
      if (coped.has(`${Math.round(l.poly[0][0])},${Math.round(l.poly[0][1])}`)) continue;
      const ring = [...l.poly, l.poly[0]];
      const c = centroid(l.poly);
      const line = new Polyline(ring);
      let s = 0;
      let rocky = rand() < 0.7;
      while (s < line.length - 2) {
        const len = rocky ? 18 + rand() * 30 : 8 + rand() * 14;
        const e = Math.min(line.length, s + len);
        const pts: Vec[] = [];
        for (let k = s; k <= e; k += 2) pts.push(line.at(k).p);
        if (rocky && pts.length > 1) edges.push({ kind: 'riprap', pts, w: 2.6 });
        else
          for (let k = s + 1; k < e; k += 2.5) {
            const { p } = line.at(k);
            const out = norm(sub(p, c));
            const q = add(p, mul(out, 0.8 + rand() * 1.2));
            if (!wet(q) && rand() < 0.8) prop('bush', q, 0, { sp: rand() < 0.6 ? 'dune_grass' : 'sea_oats' });
          }
        s = e;
        rocky = !rocky || rand() < 0.3;
      }
      // a bench or two on the bank, looking out
      for (let k = 0; k < (A > 5000 ? 2 : 1); k++) {
        const { p } = line.at(rand() * line.length);
        const out = norm(sub(p, c));
        const q = add(p, mul(out, 4));
        if (!wet(q) && !blocked(rectPoly(q, 2, 1), 0.2)) prop('bench', q, Math.atan2(out[0], -out[1]));
      }
      if (A > 5000) {
        // the fishing dock: a short walk out from the bank, a T at the end
        for (let tries = 0; tries < 12; tries++) {
          const { p } = line.at(rand() * line.length);
          const inw = norm(sub(c, p));
          const head = add(p, mul(inw, 11));
          if (!wet(head) || !wet(add(p, mul(inw, 3))) || blocked(rectPoly(sub(p, mul(inw, 2)), 3, 3), 0.1)) continue;
          const angD = Math.atan2(inw[1], inw[0]);
          lots.push({ id: `l${lid++}`, kind: 'land', surface: 'boardwalk', poly: clockwise(round(rectPoly(add(p, mul(inw, 5.2)), 12.4, 1.8, angD))) });
          lots.push({ id: `l${lid++}`, kind: 'land', surface: 'boardwalk', poly: clockwise(round(rectPoly(add(p, mul(inw, 11.4)), 2.4, 6.5, angD))) });
          edges.push({ kind: 'dock', pts: [sub(p, mul(inw, 1)), add(p, mul(inw, 11.4))], w: 1.8 });
          break;
        }
      }
    }
  }

  /**
   * The very last pass (the Dec 2026 screenshot review): nothing that belongs on land stands in
   * water (a pool, a lake, the sea), no fence or hedge runs through water, no moored boat lies
   * across a road or a bridge.
   */
  /** Walls: cut out the pieces that stand in water. (Props standing where they may not are the zone pass's, zones.ts.) */
  function tidy(): void {
    // (built now: the pools, docks and piers added since the start count)
    const wetNow = waterTest(data);
    // walls: cut out the pieces that stand in water
    const out: Wall[] = [];
    for (const w of walls) {
      if (w.kind === 'barrier') {
        out.push(w);
        continue;
      }
      const runs: Vec[][] = [];
      let run: Vec[] = [];
      let last: Vec | null = null;
      let cut = false;
      for (let i = 0; i + 1 < w.pts.length; i++) {
        const a = w.pts[i], b = w.pts[i + 1];
        const n = Math.max(1, Math.ceil(dist(a, b) / 0.9));
        for (let k = i === 0 ? 0 : 1; k <= n; k++) {
          const q = add(a, mul(sub(b, a), k / n));
          if (wetNow(q)) {
            cut = true;
            if (run.length && last && run[run.length - 1] !== last) run.push(last);
            if (run.length >= 2) runs.push(run);
            run = [];
            last = null;
          } else {
            if (!run.length || k === n) run.push(q);
            last = q;
          }
        }
      }
      if (!cut) {
        out.push(w);
        continue;
      }
      if (run.length && last && run[run.length - 1] !== last) run.push(last);
      if (run.length >= 2) runs.push(run);
      let first = true;
      for (const r of runs) {
        let L = 0;
        for (let i = 1; i < r.length; i++) L += dist(r[i - 1], r[i]);
        if (L < 0.9) continue;
        out.push({ ...w, id: first ? w.id : `w${wid++}`, pts: r.map((q) => [Math.round(q[0] * 100) / 100, Math.round(q[1] * 100) / 100] as Vec) });
        first = false;
      }
    }
    walls.length = 0;
    for (const w of out) walls.push(w);
  }

  function park(poly: Vec[], density: number): void {
    addLot(poly, 'park', 'grass');
    const b = bboxOf(poly);
    const n = Math.round((b.x1 - b.x0) * (b.y1 - b.y0) * density);
    // (and off any road a park's outline runs over)
    const inside = (q: Vec) => pointInPoly(q, poly) && !wet(q) && !wet(add(q, [3, 0])) && !wet(add(q, [-3, 0])) && !wet(add(q, [0, 3])) && !wet(add(q, [0, -3])) && !onOtherRoad(q, null, 1);
    for (let i = 0; i < n; i++) {
      const q: Vec = [b.x0 + 8 + rand() * (b.x1 - b.x0 - 16), b.y0 + 8 + rand() * (b.y1 - b.y0 - 16)];
      const k = rand();
      if (inside(q)) prop(k < 0.5 ? 'tree' : 'palm', q);
    }
    for (let i = 0; i < 8; i++) {
      const q: Vec = [b.x0 + 15 + rand() * (b.x1 - b.x0 - 30), b.y0 + 15 + rand() * (b.y1 - b.y0 - 30)];
      const r = rand() * Math.PI;
      if (inside(q)) prop('bench', q, r);
    }
  }

  function port(): void {
    const isl = island('port');
    {
      // the east end: a boatyard by the basin, its car park, and a park round a lighthouse on the point
      const pb0 = lines.find((L) => L.r.name === 'Port Boulevard');
      const end = pb0 ? pb0.line.at(pb0.line.length).p : centroid(isl);
      const ax: Vec = [Math.cos(-3 * (Math.PI / 180)), Math.sin(-3 * (Math.PI / 180))];
      const nx = right(ax);
      const L2 = (u: number, v: number): Vec => add(add(end, mul(ax, u)), mul(nx, v));
      const R = (u0: number, v0: number, u1: number, v1: number) => clockwise([L2(u0, v0), L2(u1, v0), L2(u1, v1), L2(u0, v1)]);
      const onIsle = (poly: Vec[]) => poly.every((q) => pointInPoly(q, isl) && !wet(q));
      // marina car park beside the turnaround, the boatyard beyond it
      const park1 = R(16, -26, 60, 2);
      if (onIsle(park1) && !blocked(park1, 0.5)) {
        addLot(park1, 'parking', 'parking');
        parkCars(park1, 0.55);
      }
      const yard = R(62, -40, 118, 4);
      if (onIsle(yard) && !blocked(yard, 0.5)) {
        addLot(yard, 'generic', 'concrete');
        // boats up on stands in rows, a shed, a boat ramp into the basin
        for (let u = 68; u < 112; u += 9) for (const v of [-30, -18, -6]) if (rand() < 0.75) prop('extra', L2(u, v), Math.atan2(nx[1], nx[0]) + (rand() - 0.5) * 0.1, { sp: rand() < 0.5 ? 'boat_console' : rand() < 0.5 ? 'boat_sail' : 'boat_cruiser' });
        prop('shed', L2(114, 0), Math.atan2(ax[1], ax[0]));
      }
      // the rest of the point: palms and sea grape over the lawn, clear of the yard and the car park
      for (let k = 0; k < 140; k++) {
        const q = L2(120 + rand() * 230, -150 + rand() * 300);
        if (!pointInPoly(q, isl) || wet(q) || blocked(rectPoly(q, 3, 3), 1)) continue;
        prop(rand() < 0.55 ? 'palm' : rand() < 0.5 ? 'tree' : 'bush', q, 0, rand() < 0.3 ? { sp: 'seagrape' } : {});
      }
      // the lighthouse on the far point, in a little park
      let tip = end;
      for (const q of isl) if (q[0] > tip[0]) tip = q;
      const lc = add(tip, [-28, 0]);
      const lp = clockwise(rectPoly(lc, 60, 46, Math.atan2(ax[1], ax[0])));
      {
        const fits = lp.every((q) => pointInPoly(q, isl));
        addLot(fits ? lp : clockwise(rectPoly(lc, 40, 30, 0)), 'park', 'grass');
        prop('extra', lc, 0, { sp: 'lighthouse' });
        for (let k = 0; k < 6; k++) prop('palm', add(lc, [Math.cos(k * 1.05) * 16, Math.sin(k * 1.05) * 14]));
        for (let k = 0; k < 4; k++) prop('bench', add(lc, [Math.cos(k * 1.57 + 0.4) * 9, Math.sin(k * 1.57 + 0.4) * 8]), k * 1.57 + 0.4);
      }
    }
    const pb = lines.filter((L) => L.r.name === 'Port Boulevard' && L.line.pts.some((p) => pointInPoly(p, isl)));
    for (const L of pb)
      for (const side of [1, -1] as const)
        for (let s = 20; s < L.line.length - 60; s += 130) {
          const yard = frontRect(L, s, side, 110, 150, 8);
          if (blocked(yard.poly, 2)) continue;
          addLot(yard.poly, 'container_yard', 'concrete');
          const ang = Math.atan2(yard.t[1], yard.t[0]);
          // stacks of containers in rows, with lanes between
          for (let row = 0; row < 7; row++)
            for (let col = 0; col < 7; col++) {
              if (rand() < 0.25) continue;
              const c = add(add(yard.center, mul(yard.t, (col - 3) * 14.5)), mul(yard.n, (row - 3) * 18));
              for (let k = 0; k < 2; k++) prop('container', add(c, mul(yard.n, (k - 0.5) * 2.6)), ang);
            }
        }
  }

  /**
   * Boats along the coast: freighters, tugs, ferries and fishing boats at the port quays, and
   * speedboats, yachts and jet skis moored along the town waterfronts. Each lies alongside the
   * shore (within a step of dry land, so it can be boarded) in clear water.
   */
  function harbour(): void {
    const placed: { c: Vec; r: number }[] = [];
    const cranes: Vec[] = [];
    const piers: Vec[][] = [];
    const free = (c: Vec, r: number) => placed.every((o) => dist(o.c, c) > o.r + r + 3);
    const MARINA = new Set<Z>(['resort', 'condo', 'deco', 'downtown', 'financial', 'midtown', 'grove', 'havana', 'uptown']);
    const clear = (c: Vec, t: Vec, n: Vec, L: number, W: number) => {
      for (let a = -0.5; a <= 0.5; a += 0.125) for (const b of [-0.5, 0, 0.5]) if (!wet(add(add(c, mul(t, a * (L + 4))), mul(n, b * (W + 2.4))))) return false;
      return true;
    };
    for (const lot of data.lots) {
      if (lot.kind !== 'land' || lot.surface === 'boardwalk') continue;
      const P = lot.poly;
      for (let i = 0; i < P.length; i++) {
        const a = P[i], b = P[(i + 1) % P.length];
        const len = dist(a, b);
        if (len < 10) continue;
        const t = norm(sub(b, a));
        for (let s = 5; s < len - 5; s += 22) {
          const p = add(a, mul(t, s));
          let n = right(t);
          if (!wet(add(p, mul(n, 4)))) {
            n = mul(n, -1);
            if (!wet(add(p, mul(n, 4)))) continue;
          }
          const z = zoneAt(add(p, mul(n, -6)));
          // (nothing ties up to an open beach)
          if (beaches.contains(add(p, mul(n, -6))) || beaches.contains(p)) continue;
          let pick: [string, number, number][];
          if (z === 'port' && rand() < 0.3 && cranes.every((q) => dist(q, p) > 70)) {
            cranes.push(p);
            prop('extra', add(p, mul(n, 6)), Math.atan2(n[1], n[0]), { sp: 'crane' });
          }
          if (z === 'port') pick = [['cargo', 80, 18.2], ['ferry', 32, 8.2], ['tug', 11, 4.2], ['fishing', 12, 3.4], ['fishing', 12, 3.4], ['tug', 11, 4.2]];
          else if (MARINA.has(z) && rand() < 0.3) pick = [['speedboat', 7.2, 2.4], ['speedboat', 7.2, 2.4], ['yacht', 18, 5], ['jetski', 3.2, 1.25], ['fishing', 12, 3.4]];
          else continue;
          // the biggest that fits here
          const order = z === 'port' && rand() < 0.6 ? [...pick].sort((x, y) => y[1] - x[1]) : pick.sort(() => rand() - 0.5);
          for (const [variant, L, W] of order) {
            const c = add(p, mul(n, W / 2 + 1.5));
            if (!clear(c, t, n, L, W) || !free(c, L / 2)) continue;
            placed.push({ c, r: L / 2 });
            prop('boat', c, Math.atan2(t[1], t[0]) + (rand() < 0.5 ? 0 : Math.PI), { variant });
            if (z !== 'port' && L < 20) {
              // a wooden finger pier beside the boat, a bollard either side of it on the quay
              const pc = add(add(p, mul(t, L / 2 + 1.8)), mul(n, (W + 3) / 2 - 0.4));
              const pier = clockwise(rectPoly(pc, 1.8, W + 3.6, Math.atan2(t[1], t[0])));
              if (pier.every((q) => !blocked(rectPoly(q, 0.5, 0.5), 0, false) || wet(q))) piers.push(pier);
              for (const k of [-1, 1]) prop('extra', add(add(p, mul(t, k * L * 0.35)), mul(n, -0.6)), 0, { sp: 'bollard' });
            }
            break;
          }
        }
      }
    }
    // piers are land you can walk out on
    for (const pier of piers) lots.push({ id: `l${lid++}`, kind: 'land', surface: 'boardwalk', poly: round(pier) });
  }

  /** A few boats at anchor round a point, each with its mooring buoy. They all swing the same way, into the breeze. */
  function anchored(c: Vec, n: number, spread: number): void {
    const WIND = 0.35;
    for (let k = 0; k < n; k++) {
      const p: Vec = [c[0] + (rand() - 0.5) * 2 * spread, c[1] + (rand() - 0.5) * 2 * spread];
      const [sp, len] = [['boat_sail', 9], ['boat_cruiser', 11], ['boat_console', 7], ['boat_sail', 9]][Math.floor(rand() * 4)] as [string, number];
      const h = WIND + (rand() - 0.5) * 0.3;
      const fwd: Vec = [Math.cos(h), Math.sin(h)];
      let ok = true;
      for (const a of [-0.7, 0, 0.7]) for (const b of [-4, 0, 4]) if (!wet(add(add(p, mul(fwd, (a * len) / 2 + b)), mul(right(fwd), b)))) ok = false;
      if (!ok) continue;
      prop('extra', p, h, { sp });
      prop('extra', add(p, mul(fwd, len / 2 + 4)), 0, { sp: 'buoy' });
    }
  }

  /**
   * Marinas off the town and island waterfronts: a main walk out from the seawall, finger piers every
   * 5 m, boats in about 60% of the slips, a fuel dock at two of them, boats at anchor beyond.
   */
  function marinas(): void {
    const MAR = new Set<Z>(['downtown', 'financial', 'midtown', 'resort', 'condo', 'port', 'villas', 'grove', 'uptown', 'island', 'deco']);
    const basin = centroid(island('port'));
    const cands: { p: Vec; t: Vec; n: Vec; port: boolean }[] = [];
    for (const e of edges) {
      if (e.kind !== 'seawall' && e.kind !== 'riprap') continue;
      for (let i = 0; i + 1 < e.pts.length; i += 6) {
        const p = e.pts[i], t = norm(sub(e.pts[Math.min(e.pts.length - 1, i + 2)], p));
        let n = right(t);
        if (!wet(add(p, mul(n, 8)))) n = mul(n, -1);
        if (!wet(add(p, mul(n, 8)))) continue;
        const z = zoneAt(sub(p, mul(n, 10)));
        if (!MAR.has(z)) continue;
        if (z === 'port' && !(Math.abs(p[0] - (basin[0] + 230)) < 85 && p[1] < basin[1] - 50 && n[1] < -0.5)) continue;
        cands.push({ p, t, n, port: z === 'port' });
      }
    }
    // (the port's own: deepest into the basin first; the rest in any order)
    const order = new Map(cands.map((c) => [c, rand()]));
    cands.sort((a, b) => (a.port && b.port ? b.p[1] - a.p[1] : a.port !== b.port ? (a.port ? -1 : 1) : order.get(a)! - order.get(b)!));
    const made: Vec[] = [];
    let fuel = 2;
    for (const { p, t, n, port: inPort } of cands) {
      if (made.length >= 13) break;
      if (made.some((m) => dist(m, p) < 520)) continue;
      const Lm = inPort ? 60 : 40 + Math.floor(rand() * 4) * 5;
      const L2 = (u: number, v: number): Vec => add(add(p, mul(t, u)), mul(n, v));
      const R = (u0: number, v0: number, u1: number, v1: number) => clockwise([L2(u0, v0), L2(u1, v0), L2(u1, v1), L2(u0, v1)]);
      // open water over the whole marina, and no road (a bridge) over it
      let ok = true;
      for (let u = -Lm / 2 - 4; ok && u <= Lm / 2 + 4; u += 4) for (let v = 1.5; ok && v <= 24; v += 3) if (!wet(L2(u, v))) ok = false;
      if (!ok) continue;
      const bb = R(-Lm / 2 - 6, -4, Lm / 2 + 6, 26);
      const xs = bb.map((q) => q[0]), ys = bb.map((q) => q[1]);
      if ([...segs.query(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))].some((sg) => !!sg.L)) continue;
      made.push(p);
      const walk = (poly: Vec[]) => lots.push({ id: `l${lid++}`, kind: 'land', surface: 'boardwalk', poly: round(poly) });
      // the gangway, the main walk along the shore, the fingers
      walk(R(-0.8, -1, 0.8, 6.2));
      edges.push({ kind: 'dock', pts: [L2(0, -1), L2(0, 6.3)], w: 1.6 });
      walk(R(-Lm / 2, 6.2, Lm / 2, 8.6));
      edges.push({ kind: 'dock', pts: [L2(-Lm / 2, 7.4), L2(Lm / 2, 7.4)], w: 2.4 });
      for (let u = -Lm / 2 + 0.5; u <= Lm / 2 - 0.5; u += 5) {
        walk(R(u - 0.5, 8.6, u + 0.5, 17.6));
        edges.push({ kind: 'dock', pts: [L2(u, 8.6), L2(u, 17.6)], w: 1 });
        prop('extra', L2(u, 17.8), 0, { sp: 'piling' });
        if (u + 5 > Lm / 2 - 0.5 || rand() > 0.6) continue;
        // a boat in the slip, bow in or stern in
        const c = L2(u + 2.5, 13.2);
        const h = Math.atan2(n[1], n[0]) + (rand() < 0.5 ? 0 : Math.PI);
        const k = rand();
        if (k < 0.25) prop('boat', c, h, { variant: rand() < 0.3 ? 'jetski' : 'speedboat' });
        else prop('extra', c, h, { sp: k < 0.5 ? 'boat_console' : k < 0.72 ? 'boat_pontoon' : k < 0.92 ? 'boat_sail' : 'kayak_single' });
      }
      // a big boat tied up across the ends of the fingers
      if (rand() < 0.7) prop('extra', L2((rand() - 0.5) * (Lm - 14), 21.5), Math.atan2(t[1], t[0]) + (rand() < 0.5 ? 0 : Math.PI), { sp: 'boat_cruiser' });
      if (fuel > 0 && (inPort || rand() < 0.4)) {
        fuel--;
        walk(R(Lm / 2, 5.8, Lm / 2 + 2.4, 9));
        prop('extra', L2(Lm / 2 + 1.2, 7.4), Math.atan2(n[1], n[0]) + Math.PI / 2, { sp: 'fuel_dock' });
      }
      prop('extra', L2(Lm / 2 + 12, 30), 0, { sp: 'channel_marker' });
      // the landing: a little paved square at the top of the gangway
      const land = R(-3, -6, 3, -0.6);
      if (!blocked(land, 0.2)) addLot(land, 'plaza', 'pavers');
      anchored(L2((rand() - 0.5) * 60, 70 + rand() * 40), 2 + Math.floor(rand() * 4), 45);
    }
  }

  /**
   * The edge of the land at the water: a concrete seawall cap along walled shores, rock riprap along the
   * causeway fills, round the port and where a road leaves the land. (Beaches and mangroves have their own.)
   */
  function shores(): void {
    const land = data.lots.filter((l) => l.kind === 'land' && l.surface === 'grass');
    const big = (p: Vec[]) => {
      const b = bboxOf(p);
      return (b.x1 - b.x0) * (b.y1 - b.y0);
    };
    const mainland = land.reduce((m, l) => (big(l.poly) > big(m.poly) ? l : m), land[0]).poly;
    const portPoly = island('port');
    const rings: { pts: Vec[]; rocks: boolean; natural: boolean; main: boolean }[] = [
      { pts: mainland, rocks: false, natural: false, main: true },
      ...areas.islands.map((i) => ({ pts: i.poly, rocks: i.poly === portPoly, natural: !!i.natural, main: false })),
      ...net.fills.map((f) => ({ pts: f, rocks: true, natural: false, main: false })),
    ];
    /** A road crossing the shore here (a causeway or bridge leaving the land). */
    const crossing = (p: Vec, t: Vec) =>
      [...segs.query(p[0] - 18, p[1] - 18, p[0] + 18, p[1] + 18)].some((sg) => {
        if (!sg.L || segDist(p, sg.a, sg.b) > 16) return false;
        const d = norm(sub(sg.b, sg.a));
        return Math.abs(d[0] * t[0] + d[1] * t[1]) < 0.6;
      });
    for (const ring of rings) {
      const P = ring.pts;
      let run: Vec[] = [];
      let runKind: Edge['kind'] | null = null;
      const flush = () => {
        if (runKind && run.length > 1) edges.push({ kind: runKind, pts: run });
        run = [];
        runKind = null;
      };
      for (let i = 0; i < P.length; i++) {
        const a = P[i], b = P[(i + 1) % P.length];
        const len = dist(a, b);
        if (len < 0.5) continue;
        const t = norm(sub(b, a));
        const n = right(t);
        for (let s = 0; s < len; s += 5) {
          const p = add(a, mul(t, s));
          const wa = wet(add(p, mul(n, 4))), wb = wet(sub(p, mul(n, 4)));
          let kind: Edge['kind'] | null = null;
          let toWater = n;
          if (wa !== wb) {
            toWater = wa ? n : mul(n, -1);
            const inland = sub(p, mul(toWater, 4));
            const natural = ring.natural || (ring.main && naturalShore(p));
            if (!natural && !beaches.contains(inland) && !beaches.contains(p)) kind = ring.rocks || crossing(p, t) ? 'riprap' : 'seawall';
          }
          if (kind !== runKind) {
            // carry the last point over so the runs join up
            const last = run[run.length - 1];
            flush();
            if (kind && last) run.push(last);
            runKind = kind;
          }
          if (kind) run.push(sub(p, mul(toWater, kind === 'riprap' ? 1.1 : 0.4)));
        }
      }
      flush();
    }
  }

  function beach(): void {
    const dunes = new PolySet(data.lots.filter((x) => x.kind === 'beach' && x.surface === 'dune').map((x) => x.poly));
    for (const l of data.lots.filter((x) => x.kind === 'beach' && x.surface === 'sand')) {
      const b = bboxOf(l.poly);
      // the waterline: damp sand, then a line of foam on the water
      const wetL: Vec[] = [], wetR: Vec[] = [], foamR: Vec[] = [];
      const flushBands = () => {
        if (wetL.length > 6) edges.push({ kind: 'wrack', w: 1.6, pts: wetL.map(([x, y]) => [x - 2.6 - Math.abs(Math.sin(y / 37)) * 1.5, y] as Vec) });
        if (wetL.length > 2) {
          lots.push({ id: `l${lid++}`, kind: 'beach', surface: 'wetsand', poly: clockwise(round([...wetL, ...wetR.reverse()])) });
          lots.push({ id: `l${lid++}`, kind: 'sea', surface: 'foam', poly: clockwise(round([...wetR.slice().reverse().map(([x, y]) => [x + 0.2, y] as Vec), ...foamR.reverse()])) });
        }
        wetL.length = wetR.length = foamR.length = 0;
      };
      let wasEdge = -1;
      for (let y = b.y0 + 2; y <= b.y1 - 2; y += 4) {
        let xa = b.x1, xb = b.x0;
        for (let x = b.x0; x <= b.x1; x += 2) if (pointInPoly([x, y], l.poly)) (xa = Math.min(xa, x)), (xb = Math.max(xb, x));
        for (let k = 0; k < 8 && xb > xa && pointInPoly([xb + 0.25, y], l.poly); k++) xb += 0.25;
        const ok = xb - xa > 20 && wet([xb + 3, y]);
        if (!ok || (wasEdge >= 0 && Math.abs(xb - wasEdge) > 12)) flushBands();
        if (!ok) {
          wasEdge = -1;
          continue;
        }
        const wv = 5 + (Math.sin(y / 23) + Math.sin(y / 61)) * 1.2;
        wetL.push([xb - wv, y]);
        wetR.push([xb + 0.5, y]);
        foamR.push([xb + 1.8 + Math.sin(y / 9) * 0.5, y]);
        wasEdge = xb;
      }
      flushBands();
      // the sand's extent at a given height (west edge, waterline)
      const span = (y: number, step = 2): [number, number] => {
        let xa = b.x1, xb = b.x0;
        for (let x = b.x0; x <= b.x1; x += step) if (pointInPoly([x, y], l.poly)) (xa = Math.min(xa, x)), (xb = Math.max(xb, x));
        return [xa, xb];
      };
      /** The back of the dunes behind the sand at this height. */
      const duneBack = (y: number, xa: number) => {
        let x = xa - 1;
        while (x > xa - 60 && dunes.contains([x, y])) x -= 1;
        return x + 1;
      };
      // access points: a boardwalk over the dune, a mat across the soft sand, a shower
      const access: number[] = [];
      for (let y = b.y0 + 70 + rand() * 60; y < b.y1 - 60; y += 150 + rand() * 100) {
        const [xa, xb] = span(y);
        if (xb - xa < 35) continue;
        const x0 = duneBack(y, xa);
        access.push(y);
        if (xa - x0 > 2) {
          lots.push({ id: `l${lid++}`, kind: 'plaza', surface: 'boardwalk', poly: clockwise(round([[x0 - 1, y - 1.3], [xa + 1, y - 1.3], [xa + 1, y + 1.3], [x0 - 1, y + 1.3]])) });
          edges.push({ kind: 'dock', pts: [[x0 - 1, y], [xa + 1.5, y]], w: 2.5 });
        }
        edges.push({ kind: 'beach_mat', pts: [[xa + 1.5, y], [Math.max(xa + 12, xb - 13), y]], w: 1.5 });
        prop('extra', [xa + 4, y + 3.5], 0, { sp: 'beach_shower' });
        if (rand() < 0.5) prop('extra', [xa + 6, y + 10], 0, { sp: 'beach_kiosk' });
      }
      // a dead-end street that stops short of the beach gets a path on to it: paving to the dunes, a
      // boardwalk over them, the mat across the soft sand (Dec 2026 review)
      for (const Lx of lines) {
        if (Lx.up || Lx.r.kind === 'highway') continue;
        for (const [id, p] of [[Lx.r.a, Lx.line.pts[0]], [Lx.r.b, Lx.line.pts[Lx.line.pts.length - 1]]] as const) {
          const y = p[1];
          if (nodeDeg.get(id) !== 1 || y < b.y0 + 40 || y > b.y1 - 40 || access.some((ya) => Math.abs(ya - y) < 30)) continue;
          const [xa, xb] = span(y);
          if (xb - xa < 30 || xa < p[0] || xa - p[0] > 170) continue;
          const x0 = p[0] + (capRadius(Lx.r) || 5) + Lx.r.sidewalk + 0.2;
          const x1 = duneBack(y, xa);
          if (x1 - x0 > 1.5 && blocked(clockwise([[x0 + 1, y - 1.2], [x1 - 0.5, y - 1.2], [x1 - 0.5, y + 1.2], [x0 + 1, y + 1.2]]), 0.1)) continue;
          if (x1 - x0 > 0.5) addLot(clockwise(round([[x0, y - 1.2], [x1, y - 1.2], [x1, y + 1.2], [x0, y + 1.2]])), 'plaza', 'pavers');
          if (xa - x1 > 2) {
            lots.push({ id: `l${lid++}`, kind: 'plaza', surface: 'boardwalk', poly: clockwise(round([[x1 - 1, y - 1.3], [xa + 1, y - 1.3], [xa + 1, y + 1.3], [x1 - 1, y + 1.3]])) });
            edges.push({ kind: 'dock', pts: [[x1 - 1, y], [xa + 1.5, y]], w: 2.5 });
          }
          edges.push({ kind: 'beach_mat', pts: [[xa + 1.5, y], [Math.max(xa + 12, xb - 13), y]], w: 1.5 });
          prop('extra', [xa + 4, y + 3.5], 0, { sp: 'beach_shower' });
          prop('bin', [x0 + 1.5, y + 2.2], 0);
          access.push(y);
        }
      }
      const nearAccess = (y: number, d: number) => access.some((ya) => Math.abs(ya - y) < d);
      // a sand fence along the foot of the dunes (open at the crossovers), sea oats and dune grass on them
      {
        let run: Vec[] = [];
        for (let y = b.y0 + 30; y <= b.y1 - 30; y += 4) {
          const [xa, xb] = span(y, 2);
          const gap = nearAccess(y, 3) || xb - xa < 20;
          if (gap) {
            if (run.length > 2) edges.push({ kind: 'dune_fence', pts: run });
            run = [];
          } else run.push([xa - 0.6, y]);
          if (xb - xa < 20) continue;
          const x0 = duneBack(y, xa);
          for (let k = 0; k < Math.round((xa - x0) / 5); k++) if (rand() < 0.75) prop('bush', [x0 + 1 + rand() * (xa - x0 - 2), y + (rand() - 0.5) * 3], 0, { sp: rand() < 0.55 ? 'sea_oats' : 'dune_grass' });
        }
        if (run.length > 2) edges.push({ kind: 'dune_fence', pts: run });
      }
      // two or three fishing piers, a few rock groins
      const piers: number[] = [];
      const len = b.y1 - b.y0;
      for (const f of len > 3000 ? [0.3, 0.72] : len > 2000 ? [0.5] : []) {
        const y = b.y0 + len * f + (rand() - 0.5) * 80;
        const [xa, xb] = span(y);
        if (xb - xa < 35) continue;
        const L = 110 + rand() * 40;
        let open = true;
        for (let x = xb + 4; x <= xb + L + 10; x += 6) for (const dy of [-6, 0, 6]) if (!wet([x, y + dy])) open = false;
        if (!open) continue;
        piers.push(y);
        lots.push({ id: `l${lid++}`, kind: 'plaza', surface: 'boardwalk', poly: clockwise(round([[xa + 4, y - 1.6], [xb + L, y - 1.6], [xb + L, y + 1.6], [xa + 4, y + 1.6]])) });
        edges.push({ kind: 'dock', pts: [[xa + 4, y], [xb + L + 0.5, y]], w: 3.2 });
        lots.push({ id: `l${lid++}`, kind: 'plaza', surface: 'boardwalk', poly: clockwise(round([[xb + L, y - 5], [xb + L + 8, y - 5], [xb + L + 8, y + 5], [xb + L, y + 5]])) });
        prop('extra', [xb + L + 4.5, y], Math.PI / 2, { sp: 'pier_end' });
        for (let x = xb + 10; x < xb + L; x += 9) for (const k of [-1, 1]) prop('extra', [x, y + k * 1.75], 0, { sp: 'piling' });
        // railings down both sides and round the head, lamps every 18 m (Dec 2026 review)
        for (const k of [-1, 1]) edges.push({ kind: 'parapet', pts: [[xb - 2, y + k * 1.45], [xb + L, y + k * 1.45], [xb + L, y + k * 4.8], [xb + L + 7.8, y + k * 4.8]], w: 0.3 });
        edges.push({ kind: 'parapet', pts: [[xb + L + 7.8, y - 4.8], [xb + L + 7.8, y + 4.8]], w: 0.3 });
        for (let x = xb + 4, k = 1; x < xb + L; x += 18, k = -k) prop('parking_light', [x, y + k * 1.2], 0);
      }
      for (let k = 0, y = b.y0 + 300 + rand() * 200; k < 3 && y < b.y1 - 250; y += 500 + rand() * 400) {
        if (piers.some((py) => Math.abs(py - y) < 120) || nearAccess(y, 30)) continue;
        const [xa, xb] = span(y);
        if (xb - xa < 35) continue;
        edges.push({ kind: 'riprap', pts: [[xb - 22, y], [xb + 28 + rand() * 12, y + (rand() - 0.5) * 3]], w: 3.4 });
        k++;
      }
      // umbrellas, towels and rental chairs in loose clusters round the access points, thinning out away from them
      const resort = (y: number) => {
        const z = zoneAt([b.x0 - 60, y]);
        return z === 'resort' || z === 'deco' || z === 'condo';
      };
      for (const ya of access) {
        const groups = 8 + Math.floor(rand() * 10);
        for (let g = 0; g < groups; g++) {
          // distance from the access falls off: most groups close by, a few further along
          const dy = (rand() < 0.5 ? -1 : 1) * -Math.log(1 - rand() * 0.95) * 32;
          const y = ya + dy;
          if (piers.some((py) => Math.abs(py - y) < 8)) continue;
          const [xa, xb] = span(y, 4);
          if (xb - xa < 30) continue;
          const x = xa + 6 + rand() * (xb - xa) * 0.5;
          if (Math.abs(dy) < 4) continue;
          const roll = rand();
          if (roll < 0.12 && resort(y)) prop('extra', [x, y], (rand() - 0.5) * 0.3, { sp: 'beach_cabana' });
          else if (roll < 0.3) prop('extra', [x, y], Math.PI / 2 + (rand() - 0.5) * 0.5, { sp: 'beach_chairs' });
          else
            for (let k = 0; k < 1 + Math.floor(rand() * 3); k++) {
              const q: Vec = [x + (rand() - 0.5) * 8, y + (rand() - 0.5) * 6];
              if (access.some((ya2) => Math.abs(ya2 - q[1]) < 2.6)) continue;
              prop('umbrella', q, rand() * 6);
              if (rand() < 0.6) prop('extra', [q[0] + 1.6, q[1] + (rand() - 0.5) * 1.5], Math.PI / 2 + (rand() - 0.5) * 0.6, { sp: 'towel' });
            }
        }
        if (rand() < 0.35 && span(ya + 40)[1] - span(ya + 40)[0] > 55 && !piers.some((py) => Math.abs(py - (ya + 40)) < 30)) prop('extra', [span(ya + 40)[0] + (span(ya + 40)[1] - span(ya + 40)[0]) * 0.42, ya + 40], Math.PI / 2, { sp: 'volleyball' });
      }
      // lifeguard towers about every 250 m, near the water's edge
      for (let y = b.y0 + 140; y < b.y1 - 100; y += 230 + rand() * 50) {
        const [xa, xb] = span(y, 3);
        if (xb - xa < 30 || piers.some((py) => Math.abs(py - y) < 20)) continue;
        prop('lifeguard_tower', [xb - 14, y], 0);
      }
      // boats at anchor off the beach
      for (let y = b.y0 + 200; y < b.y1 - 200; y += 260 + rand() * 260) {
        const [, xb] = span(y, 4);
        if (rand() < 0.7) anchored([xb + 110 + rand() * 120, y], 1 + Math.floor(rand() * 3), 50);
      }
    }
    // palms behind the beach
    for (const L of lines.filter((x) => x.r.name === 'Ocean Drive'))
      for (let s = 10; s < L.line.length - 10; s += 18) {
        const { p, t } = L.line.at(s);
        for (const side of [1, -1]) {
          const q = add(p, mul(right(t), side * (L.half + 2)));
          if (!wet(q) && rand() < 0.5) prop('palm', q);
        }
      }
  }
}

function dot2(a: Vec, b: Vec): number {
  return a[0] * b[0] + a[1] * b[1];
}

function bboxOf(p: Vec[]) {
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

function clockwise(p: Vec[]): Vec[] {
  return polyArea(p) >= 0 ? p : p.slice().reverse();
}

class Hash<T> {
  private cells = new Map<number, T[]>();
  constructor(private size: number) {}
  private key(x: number, y: number) {
    return (x + 1000) * 100000 + (y + 1000);
  }
  add(v: T, x0: number, y0: number, x1: number, y1: number): void {
    const S = this.size;
    for (let x = Math.floor(x0 / S); x <= Math.floor(x1 / S); x++)
      for (let y = Math.floor(y0 / S); y <= Math.floor(y1 / S); y++) {
        const k = this.key(x, y);
        let l = this.cells.get(k);
        if (!l) this.cells.set(k, (l = []));
        l.push(v);
      }
  }
  query(x0: number, y0: number, x1: number, y1: number): Set<T> {
    const S = this.size;
    const out = new Set<T>();
    for (let x = Math.floor(x0 / S); x <= Math.floor(x1 / S); x++)
      for (let y = Math.floor(y0 / S); y <= Math.floor(y1 / S); y++) for (const v of this.cells.get(this.key(x, y)) ?? []) out.add(v);
    return out;
  }
}

export type { Road };
