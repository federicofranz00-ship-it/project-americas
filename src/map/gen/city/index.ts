import type { Lot, MapData, Vec } from '../../types';
import { add, centroid, cross, dist, mul, norm, pointInPoly, polyArea, rectPoly, right, sub } from '../../geom';
import { WORLD, BEACH_W, OCEAN_DRIVE, fbm, geography, naturalShore, simplifyRing } from './geo';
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
  /** Streets and ground only (no buildings or props). */
  streetsOnly?: boolean;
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
  const lot = (kind: Lot['kind'], surface: Lot['surface'], poly: Vec[]) => {
    if (Math.abs(polyArea(poly)) < 0.5) return;
    lots.push({ id: `l${lid++}`, kind, surface, poly: clockwise(poly.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10] as Vec)) });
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
  // farmland: a field in each farm block, crops or bare earth
  const wide = (p: Vec[]) => (2 * Math.abs(polyArea(p))) / p.reduce((s, q, i) => s + dist(q, p[(i + 1) % p.length]), 0) > 70;
  for (const b of net.blocks) if (b.zone === 'farm' && !b.reserved && wide(b.pts)) lot('field', fbm(b.pts[0][0] / 90, b.pts[0][1] / 90, 3) > 0.05 ? 'dirt' : 'crops', b.pts);
  // the countryside west of town: fields in most of its blocks, pasture between
  for (const b of net.blocks) {
    if (b.zone !== 'rural' || b.reserved || !wide(b.pts)) continue;
    const n = fbm(b.pts[0][0] / 140, b.pts[0][1] / 140, 5);
    if (n > -0.15) lot('field', n > 0.25 ? 'dirt' : 'crops', b.pts);
  }
  // the dense districts are paved from street to street (the suburbs keep their lawns)
  const PAVED: Record<string, Lot['surface']> = { downtown: 'concrete', financial: 'concrete', midtown: 'concrete', havana: 'concrete', deco: 'concrete', mixed: 'concrete', industrial: 'concrete' };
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
  if (!opts.streetsOnly) populate(data, net, seed, { airport: AIRPORT, golf: GOLF, parks: PARKS, islands: g.islands, stadium: STADIUM });
  return Object.assign(data, { net });
}

/** Footprints are stored clockwise on screen (positive shoelace area with y down). */
export function clockwise(p: Vec[]): Vec[] {
  return polyArea(p) >= 0 ? p : p.slice().reverse();
}

export { rectPoly, cross, dist };
