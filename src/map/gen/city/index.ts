import type { Edge, Lot, MapData, Vec } from '../../types';
import type { LotTemplate } from './templates';
import { add, centroid, cross, dist, mul, norm, pointInPoly, polyArea, rectPoly, right, rng, sub } from '../../geom';
import { WORLD, BEACH_W, OCEAN_DRIVE, blob, fbm, geography, naturalShore, simplifyRing } from './geo';
import { buildNet, type Net } from './streets';
import { populate } from './blocks';

/**
 * The city: a ~6 x 6 km coastal city on a bay in a 12 x 12 km world (see geo.ts for the layout,
 * streets.ts for how the streets are made). Run once by `npm run gen:map`; the JSON it writes is the
 * map the game loads.
 */

/** A rectangle centred on c, half sizes hx, hy, turned by a degrees. */
const turned = (c: Vec, hx: number, hy: number, a: number): Vec[] => {
  const k = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180);
  return ([[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]] as Vec[]).map(([x, y]) => [c[0] + x * k - y * s, c[1] + x * s + y * k] as Vec);
};
const oval = (c: Vec, rx: number, ry: number, n = 40): Vec[] =>
  Array.from({ length: n }, (_, i) => [c[0] + Math.cos((i / n) * 2 * Math.PI) * rx, c[1] + Math.sin((i / n) * 2 * Math.PI) * ry] as Vec);

// the big sites go down first; streets wrap round them
export const AIRPORT: Vec[] = turned([1180, 3950], 440, 260, -12);
export const STADIUM: Vec[] = oval([1490, 2950], 150, 115);
export const GOLF: Vec[][] = [oval([1300, 4830], 170, 120, 28)];
export const PARKS: Vec[][] = [oval([3250, 2560], 80, 100, 24), oval([2150, 1000], 120, 90, 24), oval([1250, 5450], 150, 110, 28)];

export interface CityOptions {
  /** Lay the town districts out plot by plot (city overhaul Phase 2); false: the old street walk. */
  plots?: boolean;
  /** Streets and ground only (no buildings or props). */
  streetsOnly?: boolean;
  /** Painted lot templates (Phase 3); none: every lot is procedural. */
  templates?: LotTemplate[];
}

const onWorldEdge = (a: Vec, b: Vec) =>
  ([[0, WORLD.x0], [1, WORLD.y0], [0, WORLD.x1], [1, WORLD.y1]] as [0 | 1, number][]).some(([i, v]) => Math.abs(a[i] - v) < 0.5 && Math.abs(b[i] - v) < 0.5);

/**
 * A band along a shore ring, `w(p)` wide, on the water side (`out`) or the land side: one quad per
 * edge and a fan round each corner, so it follows any shape without folding over itself.
 */
function band(ring0: Vec[], w: (p: Vec) => number, out: boolean, keep: (m: Vec) => boolean = () => true): Vec[][] {
  const ring = simplifyRing(ring0, 1.2);
  const n = ring.length;
  // which side of each edge is the water: vote over a few edges
  let votes = 0;
  for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 25))) {
    const a = ring[i], b = ring[(i + 1) % n];
    if (dist(a, b) < 1) continue;
    const m = mul(add(a, b), 0.5);
    votes += pointInPoly(add(m, mul(right(norm(sub(b, a))), 0.3)), ring0) ? -1 : 1;
  }
  const side = (votes >= 0 ? 1 : -1) * (out ? 1 : -1);
  const res: Vec[][] = [];
  const nrm: (Vec | null)[] = ring.map((a, i) => {
    const b = ring[(i + 1) % n];
    if (dist(a, b) < 0.2 || onWorldEdge(a, b) || !keep(mul(add(a, b), 0.5))) return null;
    return mul(right(norm(sub(b, a))), side);
  });
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], e = nrm[i];
    if (!e) continue;
    res.push([a, b, add(b, mul(e, w(b))), add(a, mul(e, w(a)))]);
    // fan round the corner at b, to the next edge's normal
    const f = nrm[(i + 1) % n];
    if (!f) continue;
    const a0 = Math.atan2(e[1], e[0]);
    let da = Math.atan2(f[1], f[0]) - a0;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    if (Math.abs(da) < 0.05) continue;
    const k = Math.max(1, Math.ceil(Math.abs(da) / 0.35));
    const fan: Vec[] = [b];
    for (let j = 0; j <= k; j++) {
      const t = a0 + (da * j) / k;
      fan.push(add(b, mul([Math.cos(t), Math.sin(t)], w(b))));
    }
    res.push(fan);
  }
  return res;
}

export function generateCity(seed = 11, opts: CityOptions = {}): MapData & { net?: Net } {
  const g = geography(seed);
  const lots: Lot[] = [];
  let lid = 0;
  const lot = (kind: Lot['kind'], surface: Lot['surface'], poly: Vec[], rot?: number) => {
    if (Math.abs(polyArea(poly)) < 0.5) return;
    lots.push({ id: `l${lid++}`, kind, surface, poly: clockwise(poly.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10] as Vec)), ...(rot ? { rot: Math.round(rot * 1000) / 1000 } : {}) });
  };
  /** Lines laid here (farm tracks, ditches, hedgerows) join the map's edges after the blocks are dressed. */
  const farmEdges: Edge[] = [];
  const rand = rng(seed * 7919 + 5);
  const CROPS: [Lot['surface'], number][] = [['crops', 3], ['sugarcane', 3], ['citrus', 2], ['tomato', 1.4], ['pasture', 3], ['fallow', 2], ['dirt', 0.5]];
  const crop = () => {
    let k = rand() * CROPS.reduce((s, [, w]) => s + w, 0);
    for (const [c, w] of CROPS) if ((k -= w) <= 0) return c;
    return CROPS[0][0];
  };
  /**
   * A farm block split into parcels: rows across its long axis, cells of different widths in each row,
   * each its own crop with its rows turned a little; dirt tracks, ditches and hedgerows on the lines
   * between them.
   */
  const parcels = (pts: Vec[]) => {
    let bi = 0, bl = 0;
    for (let i = 0; i < pts.length; i++) {
      const l = dist(pts[i], pts[(i + 1) % pts.length]);
      if (l > bl) (bl = l), (bi = i);
    }
    const ax = norm(sub(pts[(bi + 1) % pts.length], pts[bi])), ay: Vec = [-ax[1], ax[0]];
    const c = centroid(pts);
    const uv = pts.map((p) => [(p[0] - c[0]) * ax[0] + (p[1] - c[1]) * ax[1], (p[0] - c[0]) * ay[0] + (p[1] - c[1]) * ay[1]]);
    const u0 = Math.min(...uv.map((q) => q[0])), u1 = Math.max(...uv.map((q) => q[0])), v0 = Math.min(...uv.map((q) => q[1])), v1 = Math.max(...uv.map((q) => q[1]));
    const W = (u: number, v: number): Vec => add(c, add(mul(ax, u), mul(ay, v)));
    const ang = Math.atan2(ax[1], ax[0]);
    // in the huge outer blocks the farms keep to a belt along the roads; the marsh fills the middle
    const edgeD = (p: Vec) => {
      let m = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length], ab = sub(b, a);
        const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / (ab[0] * ab[0] + ab[1] * ab[1] || 1)));
        m = Math.min(m, dist(p, add(a, mul(ab, k))));
      }
      return m;
    };
    const belt = (p: Vec) => edgeD(p) < 420 + fbm(p[0] / 500, p[1] / 500, 6) * 160;
    /** The parts of the line a-b that lie inside the block, sampled every 6 m. */
    const inside = (a: Vec, b: Vec) => {
      const runs: Vec[][] = [];
      let run: Vec[] = [];
      const n = Math.max(1, Math.ceil(dist(a, b) / 6));
      for (let i = 0; i <= n; i++) {
        const p = add(a, mul(sub(b, a), i / n));
        if (pointInPoly(p, pts) && belt(p)) run.push(p);
        else if (run.length) (runs.push(run), (run = []));
      }
      if (run.length) runs.push(run);
      return runs.filter((r) => r.length >= 3).map((r) => [r[0], r[r.length - 1]]);
    };
    const line = (a: Vec, b: Vec, hedge: number) => {
      const k = rand();
      const kind: Edge['kind'] = k < hedge ? 'hedgerow' : k < hedge + 0.3 ? 'ditch' : 'track';
      for (const r of inside(a, b)) farmEdges.push({ kind, pts: r });
    };
    for (let v = v0; v < v1 - 1; ) {
      const h = Math.min(v1 - v, 90 + rand() * 120);
      const hh = v1 - (v + h) < 60 ? v1 - v : h;
      for (let u = u0; u < u1 - 1; ) {
        const w = Math.min(u1 - u, 110 + rand() * 160);
        const ww = u1 - (u + w) < 70 ? u1 - u : w;
        const part = clipConvex(pts, [W(u, v), W(u + ww, v), W(u + ww, v + hh), W(u, v + hh)]);
        if (part.length >= 3 && Math.abs(polyArea(part)) > 1500 && belt(centroid(part))) lot('field', crop(), part, ang + (rand() - 0.5) * 0.14);
        if (u + ww < u1 - 1) line(W(u + ww, v), W(u + ww, v + hh), 0.12);
        u += ww;
      }
      if (v + hh < v1 - 1) line(W(u0, v + hh), W(u1, v + hh), 0.3);
      v += hh;
    }
  };
  const net = buildNet(seed, g, { airport: AIRPORT, stadium: STADIUM, golf: GOLF, parks: PARKS });

  // the sea: lighter water over the shallows along every shore, lightest right at the shore
  const shores = [g.mainland, ...g.islands.map((i) => i.poly), ...net.fills];
  for (const s of shores) for (const q of band(s, (p) => 55 + fbm(p[0] / 300, p[1] / 300, 5) * 25, true)) lot('sea', 'shallows', q);
  for (const s of shores) for (const q of band(s, () => 16, true)) lot('sea', 'shoal', q);

  // land first, then what sits on it, then water cut into it
  lot('land', 'grass', g.mainland);
  for (const i of g.islands) lot('land', 'grass', i.poly);
  for (const f of net.fills) lot('land', 'grass', f);
  // the wetland west of the city
  lot('field', 'marsh', g.wetland);
  // open sawgrass prairie in soft patches through the marsh, and hammocks: tree islands (trees in populate)
  const wx1 = Math.max(...g.wetland.map((p) => p[0]));
  for (let i = 0; i < 700; i++) {
    const p: Vec = [WORLD.x0 + rand() * (wx1 - WORLD.x0), WORLD.y0 + rand() * (WORLD.y1 - WORLD.y0)];
    if (!pointInPoly(p, g.wetland)) continue;
    const big = rand() < 0.45;
    lot('field', big ? 'marsh_open' : 'hammock', blob(p, big ? 90 + rand() * 200 : 18 + rand() * 40, big ? 60 + rand() * 130 : 14 + rand() * 30, seed + 900 + i, 0.35, big ? 36 : 20, rand() * 3));
  }
  // farmland: a field in each farm block, crops or bare earth
  const wide = (p: Vec[]) => (2 * Math.abs(polyArea(p))) / p.reduce((s, q, i) => s + dist(q, p[(i + 1) % p.length]), 0) > 70;
  for (const b of net.blocks) if (b.zone === 'farm' && !b.reserved && wide(b.pts)) parcels(b.pts);
  // the countryside west of town: fields in most of its blocks, pasture between
  for (const b of net.blocks) {
    if (b.zone !== 'rural' || b.reserved || !wide(b.pts)) continue;
    const n = fbm(b.pts[0][0] / 140, b.pts[0][1] / 140, 5);
    if (n > -0.15) parcels(b.pts);
  }
  // the dense districts are paved from street to street (the suburbs keep their lawns)
  const PAVED: Record<string, Lot['surface']> = { downtown: 'concrete', financial: 'concrete', midtown: 'concrete', havana: 'concrete', deco: 'concrete', mixed: 'concrete', industrial: opts.plots === false ? 'concrete' : 'lawn_dry' };
  // (not on the bay islands: their villas keep their gardens)
  const onIsle = (p: Vec) => g.islands.some((i) => i.name !== 'port' && pointInPoly(p, i.poly));
  for (const b of net.blocks) if (b.zone && PAVED[b.zone] && !b.reserved && b.tags.some((t) => t.k === 'road') && !onIsle(centroid(b.pts))) lot('generic', PAVED[b.zone], b.pts);
  // the shore's edge: a concrete seawall in town, mangroves where the shore is left natural
  const mangroveW = (p: Vec) => 22 + (fbm(p[0] / 120, p[1] / 120, 9) + 1) * 14;
  for (const q of band(g.mainland, () => 3.5, false, (m) => !naturalShore(m))) lot('field', 'concrete', q);
  for (const q of band(g.mainland, mangroveW, false, naturalShore)) lot('field', 'mangrove', q);
  for (const i of g.islands) for (const q of band(i.poly, i.natural ? mangroveW : () => 3.5, false)) lot('field', i.natural ? 'mangrove' : 'concrete', q);

  // Ocean Drive's promenade: grass and palms between the road and the sand, a paved walk along the beach
  for (const p of PARKS) lot('park', 'grass', p);
  lot('park', 'grass', g.promenade);
  lot('park', 'grass', g.tipPark);
  const prom = g.barrier.eastS.filter((p) => p[1] >= OCEAN_DRIVE.y0 && p[1] <= OCEAN_DRIVE.y1);
  lot('plaza', 'boardwalk', [...prom.map(([x, y]) => [x - BEACH_W + 3, y] as Vec), ...prom.map(([x, y]) => [x - BEACH_W - 7, y] as Vec).reverse()]);
  for (const d of g.dunes) lot('beach', 'dune', d);
  for (const b of g.beaches) lot('beach', 'sand', b);
  lot('plaza', 'concrete', STADIUM);
  if (opts.streetsOnly) lot('runway', 'asphalt', AIRPORT);
  for (const p of GOLF) lot('golf', 'grass', p);
  for (const l of g.lakes) lot('water', 'water', l);
  // the reef: patches of turquoise shallows off the ocean beaches, and a sandbar out past them
  for (const shore of [g.barrier.eastN, g.barrier.eastS]) {
    const pts = shore.filter((p) => p[1] > WORLD.y0 + 100 && p[1] < WORLD.y1 - 100);
    for (let i = 0; i < pts.length; ) {
      const n = 10 + Math.floor(rand() * 18), gap = 4 + Math.floor(rand() * 10);
      const seg = pts.slice(i, i + n);
      i += n + gap;
      if (seg.length < 6) continue;
      // each patch swells in the middle and closes to a point at both ends
      const k = (j: number) => Math.sqrt(Math.max(0, Math.sin((Math.PI * j) / (seg.length - 1)))); // (sin(pi) is a hair below 0: NaN, saved as x=0)
      const mid = seg.map(([x, y], j) => x + 140 + fbm(y / 140, 1, seed) * 40 + (k(j) - 1) * 20);
      const half = seg.map(([, y], j) => (70 + fbm(y / 180, 2, seed) * 45) * k(j) + 0.5);
      const inner = seg.map(([, y], j) => [mid[j] - half[j], y] as Vec);
      const outer = seg.map(([, y], j) => [mid[j] + half[j], y] as Vec);
      lot('sea', 'reef', [...inner, ...outer.reverse()]);
    }
  }
  const bar = blob([6350, 2700], 170, 38, seed + 1777, 0.3, 40, 1.45);
  lot('land', 'sand', bar);
  lot('beach', 'sand', bar);

  const data: MapData = {
    version: 1,
    name: 'city',
    bounds: { ...WORLD },
    ground: 'water',
    spawn: { x: net.spawnHint[0], y: net.spawnHint[1] },
    // placeholder neighbourhood names (to be renamed)
    labels: [
      ['Downtown', 3250, 3150], ['Financial District', 3480, 3640], ['Midtown', 3150, 2300], ['Arts Quarter', 3250, 1750], ['Northside', 3100, 1000],
      ['Uptown', 2750, 300], ['Warehouse Row', 2350, 1650], ['Westside', 1250, 1650], ['Calle Vieja', 2450, 3500], ['Stadium District', 1490, 2700],
      ['Rail Yards', 2050, 2150], ['South Works', 1100, 4050], ['Cypress Hills', 1300, 550], ['Coral Gardens', 2000, 4850], ['Mango Grove', 2950, 4600],
      ['Bayside Estates', 3000, 5250], ['Sawgrass', 900, 4900], ['Sunridge', 1250, 5550], ['Willow Park', 2250, 5700], ['Deco Beach', 4950, 3900],
      ['Resort Strip', 4950, 2000], ['Condo Row', 4950, 500], ['Marsh Flats', 300, 3000],
    ].map(([name, x, y]) => ({ name: name as string, x: x as number, y: y as number })),
    nodes: net.nodes,
    roads: net.roads,
    lots,
    buildings: [],
    props: [],
  };
  if (!opts.streetsOnly) {
    const nLots = data.lots.length;
    populate(data, net, seed, { airport: AIRPORT, golf: GOLF, parks: PARKS, islands: g.islands, stadium: STADIUM, wetland: g.wetland }, { plots: opts.plots ?? true, templates: opts.templates });
    // a villa's boat lift that a pier built later runs over goes (its own dock walk is beside it, never under it)
    const piers = data.lots.filter((l) => l.surface === 'boardwalk');
    data.props = data.props.filter((p) => !(p.type === 'extra' && p.sp && /^boat_(lift|console|pontoon)$/.test(p.sp) && piers.some((l) => Math.abs(l.poly[0][0] - p.x) < 80 && pointInPoly([p.x, p.y], l.poly))));
    // farm lines stop at whatever was built on the parcels, and at ponds
    const obst: Vec[][] = [...data.buildings.map((b) => b.poly), ...data.lots.slice(nLots).filter((l) => l.kind !== 'field').map((l) => l.poly), ...g.lakes];
    const grid = new Map<string, Vec[][]>();
    const key = (x: number, y: number) => `${Math.floor(x / 100)},${Math.floor(y / 100)}`;
    for (const o of obst) {
      const xs = o.map((p) => p[0]), ys = o.map((p) => p[1]);
      for (let x = Math.floor(Math.min(...xs) / 100); x <= Math.floor(Math.max(...xs) / 100); x++)
        for (let y = Math.floor(Math.min(...ys) / 100); y <= Math.floor(Math.max(...ys) / 100); y++) {
          const k = `${x},${y}`;
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k)!.push(o);
        }
    }
    const hit = (p: Vec) => (grid.get(key(p[0], p[1])) ?? []).some((o) => pointInPoly(p, o));
    const cut: Edge[] = [];
    for (const e of farmEdges) {
      const [a, b] = e.pts;
      const n = Math.max(1, Math.ceil(dist(a, b) / 4));
      let run: Vec[] = [];
      const flush = () => {
        if (run.length >= 4) cut.push({ kind: e.kind, pts: [run[0], run[run.length - 1]] });
        run = [];
      };
      for (let i = 0; i <= n; i++) {
        const p = add(a, mul(sub(b, a), i / n));
        if (hit(p)) flush();
        else run.push(p);
      }
      flush();
    }
    data.edges = [...cut, ...(data.edges ?? [])];
  }
  return Object.assign(data, { net });
}

/** Footprints are stored clockwise on screen (positive shoelace area with y down). */
export function clockwise(p: Vec[]): Vec[] {
  return polyArea(p) >= 0 ? p : p.slice().reverse();
}

export { rectPoly, cross, dist };

/** Sutherland–Hodgman: the part of `subject` inside the convex polygon `clip` (clockwise on screen). */
function clipConvex(subject: Vec[], clip: Vec[]): Vec[] {
  let out = subject;
  const c = clockwise(clip);
  for (let i = 0; i < c.length && out.length; i++) {
    const a = c[i], b = c[(i + 1) % c.length];
    const side = (p: Vec) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const inp = out;
    out = [];
    for (let j = 0; j < inp.length; j++) {
      const p = inp[j], q = inp[(j + 1) % inp.length];
      const sp = side(p), sq = side(q);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) out.push(add(p, mul(sub(q, p), sp / (sp - sq))));
    }
  }
  return out;
}
