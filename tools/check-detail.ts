/**
 * World-detail rules (docs/world-detail-plan.md): counts the places that still look unfinished.
 *   npx tsx tools/check-detail.ts [map.json] [--list]
 * Rules (Session 1): pools without a deck, car parks with no way to a street, houses with no lot
 * line, bare open ground in home districts, dead ends without a turnaround. Session 2: docks without a
 * boat, shore with no edge kit (seawall, riprap, beach, mangrove, dock), axis-aligned ponds. Session 3:
 * car parks without stall lines or (in long rows) tree islands, flat roofs with no equipment, shops
 * and eateries with no service side (dumpster, enclosure or bins out back).
 * Each rule prints a count (and with --list a few places to look at).
 */
import { readFileSync } from 'node:fs';
import type { MapData, Vec } from '../src/map/types.ts';
import { capRadius, parkingLayout } from '../src/map/build.ts';
import { roofKit, roofMaterial } from '../src/map/roofkit.ts';
import { centroid, dist, pointInPoly, polyArea } from '../src/map/geom.ts';
import { districtAt } from '../src/map/gen/city/geo.ts';
import { PolySet, waterTest } from '../src/map/water.ts';

const args = process.argv.slice(2);
const list = args.includes('--list');
const file = args.find((a) => !a.startsWith('--')) ?? 'public/maps/city.json';
const data = JSON.parse(readFileSync(file, 'utf8')) as MapData;
const at = (p: Vec) => `(${Math.round(p[0])},${Math.round(p[1])})`;
const HOMES = new Set(['suburb', 'westside', 'northside', 'tilted', 'uptown', 'grove', 'gables', 'villas', 'island']);
const zone = (p: Vec) => districtAt(p)?.zone ?? '';

/** A coarse grid of things by cell, for "anything near here?" questions. */
class Grid<T> {
  private m = new Map<string, T[]>();
  constructor(private c: number) {}
  add(p: Vec, v: T) {
    const k = `${Math.floor(p[0] / this.c)},${Math.floor(p[1] / this.c)}`;
    (this.m.get(k) ?? this.m.set(k, []).get(k)!).push(v);
  }
  near(p: Vec, r: number): T[] {
    const out: T[] = [];
    const n = Math.ceil(r / this.c);
    const cx = Math.floor(p[0] / this.c), cy = Math.floor(p[1] / this.c);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) out.push(...(this.m.get(`${cx + i},${cy + j}`) ?? []));
    return out;
  }
}

const breaks: Record<string, Vec[]> = {};
const flag = (rule: string, p: Vec) => (breaks[rule] ??= []).push(p);

// --- pools need a deck --------------------------------------------------------------------------------
const paved = new Grid<Vec[]>(32);
for (const l of data.lots) if (l.surface === 'travertine' || l.surface === 'deck' || l.surface === 'plaza' || l.surface === 'pavers') paved.add(centroid(l.poly), l.poly);
let pools = 0;
for (const l of data.lots) {
  if (l.kind !== 'water' || Math.abs(polyArea(l.poly)) >= 400) continue;
  pools++;
  const c = centroid(l.poly);
  // every corner of the pool, pushed 0.6 m out, should stand on paving
  const ok = l.poly.every((p) => {
    const d = dist(p, c) || 1;
    const q: Vec = [p[0] + ((p[0] - c[0]) / d) * 0.6, p[1] + ((p[1] - c[1]) / d) * 0.6];
    return paved.near(q, 40).some((poly) => pointInPoly(q, poly));
  });
  if (!ok) flag('pool without a deck', c);
}

// --- car parks reach a street ------------------------------------------------------------------------
const byId = new Map(data.nodes.map((n) => [n.id, n]));
const roadPts = new Grid<{ p: Vec; half: number }>(32);
for (const r of data.roads) {
  const a = byId.get(r.a)!, b = byId.get(r.b)!;
  const pts: Vec[] = [[a.x, a.y], ...(r.points ?? []), [b.x, b.y]];
  // (a highway's verge and embankment count as part of it)
  const half = ((r.lanesF + r.lanesB) * r.laneWidth + (r.median ?? 0)) / 2 + r.sidewalk + (r.kind === 'highway' ? 25 : 0);
  for (let i = 1; i < pts.length; i++) {
    const n = Math.ceil(dist(pts[i - 1], pts[i]) / 3);
    for (let k = 0; k <= n; k++) {
      const p: Vec = [pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * k) / n, pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * k) / n];
      roadPts.add(p, { p, half });
    }
  }
}
const drives = new Grid<Vec[]>(32);
for (const l of data.lots) if (l.kind === 'apron' || (l.kind === 'generic' && (l.surface === 'asphalt' || l.surface === 'concrete'))) drives.add(centroid(l.poly), l.poly);
const nearRoad = (q: Vec, pad: number) => roadPts.near(q, 30).some((s) => dist(s.p, q) < s.half + pad);
for (const l of data.lots) {
  if (l.kind !== 'parking') continue;
  const c = centroid(l.poly);
  const touches = l.poly.some((p) => nearRoad(p, 3)) || drives.near(c, 80).some((d) => d.some((p) => l.poly.some((q) => dist(p, q) < 3)) || d.some((p) => pointInPoly(p, l.poly)));
  if (!touches) flag('car park with no way to a street', c);
}

// --- houses have lot lines ----------------------------------------------------------------------------
const wallPts = new Grid<Vec>(32);
for (const w of data.walls ?? []) for (const p of w.pts) wallPts.add(p, p);
let houses = 0;
for (const b of data.buildings) {
  if (b.type !== 'house') continue;
  const c = centroid(b.poly);
  if (!HOMES.has(zone(c))) continue;
  houses++;
  if (!wallPts.near(c, 30).some((p) => dist(p, c) < 26)) flag('house with no hedge, wall or fence', c);
}

// --- bare open ground in the home districts ---------------------------------------------------------------
// (an 8 m grid; a point is bare if nothing at all stands or lies within 11 m of it)
const things = new Grid<Vec>(24);
for (const b of data.buildings) for (const p of [...b.poly, centroid(b.poly)]) things.add(p, p);
for (const p of data.props) things.add([p.x, p.y], [p.x, p.y]);
for (const w of data.walls ?? []) for (const p of w.pts) things.add(p, p);
for (const l of data.lots) if (l.kind !== 'land' && l.kind !== 'sea' && l.kind !== 'water' && Math.abs(polyArea(l.poly)) < 20000) for (const p of l.poly) things.add(p, p);
const B = data.bounds;
const bare: Vec[] = [];
const wetBare = waterTest(data);
for (let x = B.x0; x < B.x1; x += 8)
  for (let y = B.y0; y < B.y1; y += 8) {
    const q: Vec = [x, y];
    // (well inside a home district: the town's edge against farmland and wild land is fine)
    if (![q, [x + 40, y], [x - 40, y], [x, y + 40], [x, y - 40]].every((p) => HOMES.has(zone(p as Vec)))) continue;
    if (things.near(q, 11).some((p) => dist(p, q) < 11)) continue;
    if (nearRoad(q, 4)) continue;
    // on land? (open water is not bare ground)
    if (wetBare(q)) continue;
    bare.push(q);
  }
// clusters of bare points over ~600 m² (10+ points of 64 m²)
const seen = new Set<string>();
const key = (p: Vec) => `${p[0]},${p[1]}`;
const bareSet = new Set(bare.map(key));
for (const p of bare) {
  if (seen.has(key(p))) continue;
  const stack = [p];
  const cl: Vec[] = [];
  seen.add(key(p));
  while (stack.length) {
    const q = stack.pop()!;
    cl.push(q);
    for (const [dx, dy] of [[8, 0], [-8, 0], [0, 8], [0, -8]]) {
      const r: Vec = [q[0] + dx, q[1] + dy];
      if (bareSet.has(key(r)) && !seen.has(key(r))) (seen.add(key(r)), stack.push(r));
    }
  }
  if (cl.length >= 10) flag('bare ground over 600 m² (home districts)', cl[Math.floor(cl.length / 2)]);
}

// --- dead ends have a turnaround -----------------------------------------------------------------------
const deg = new Map<string, number>();
for (const r of data.roads) for (const id of [r.a, r.b]) deg.set(id, (deg.get(id) ?? 0) + 1);
for (const r of data.roads) {
  for (const id of [r.a, r.b]) {
    const n = byId.get(id)!;
    if (deg.get(id) !== 1 || (n.level ?? 0) || r.kind === 'highway' || r.kind === 'alley') continue;
    if (!capRadius(r)) flag('dead end without a turnaround', [n.x, n.y]);
  }
}

// --- Session 2: docks have boats ------------------------------------------------------------------------
const boats = new Grid<Vec>(32);
for (const p of data.props) if (p.type === 'boat' || (p.type === 'extra' && /^boat_|^kayak/.test(p.sp ?? ''))) boats.add([p.x, p.y], [p.x, p.y]);
let docks = 0;
for (const e of data.edges ?? []) {
  // a private dock's T head (2.6 m) or a marina's main walk (2.4 m)
  if (e.kind !== 'dock' || (e.w !== 2.6 && e.w !== 2.4)) continue;
  docks++;
  const c: Vec = [(e.pts[0][0] + e.pts[e.pts.length - 1][0]) / 2, (e.pts[0][1] + e.pts[e.pts.length - 1][1]) / 2];
  const r = e.w === 2.4 ? 30 : 10;
  if (!boats.near(c, r).some((p) => dist(p, c) < r)) flag('dock with no boat (some are fine)', c);
}

// --- Session 2: every shore has a kit ---------------------------------------------------------------------
const wet = waterTest(data);
const kit = new Grid<Vec>(16);
for (const e of data.edges ?? []) if (['seawall', 'riprap', 'dock', 'wrack'].includes(e.kind)) for (let i = 0; i + 1 < e.pts.length; i++) {
  const a = e.pts[i], b = e.pts[i + 1];
  const n = Math.max(1, Math.ceil(dist(a, b) / 2));
  for (let k = 0; k <= n; k++) kit.add([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n], [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
}
const soft = new PolySet(data.lots.filter((l) => l.kind === 'beach' || l.surface === 'mangrove' || l.surface === 'boardwalk' || l.surface === 'marsh').map((l) => l.poly));
const softAt = (q: Vec) => soft.contains(q);
let shoreM = 0;
const bareShore: Vec[] = [];
for (const l of data.lots) {
  if (l.kind !== 'land' || l.surface !== 'grass' || Math.abs(polyArea(l.poly)) < 2000) continue;
  const P = l.poly;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    const len = dist(a, b);
    for (let s = 0; s < len; s += 10) {
      const p: Vec = [a[0] + ((b[0] - a[0]) * s) / len, a[1] + ((b[1] - a[1]) * s) / len];
      const n: Vec = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
      const wa = wet([p[0] + n[0] * 4, p[1] + n[1] * 4]), wb = wet([p[0] - n[0] * 4, p[1] - n[1] * 4]);
      if (wa === wb) continue;
      // (the world's own edge is not a shore)
      if (p[0] < B.x0 + 30 || p[1] < B.y0 + 30 || p[0] > B.x1 - 30 || p[1] > B.y1 - 30) continue;
      shoreM += 10;
      const inland: Vec = wa ? [p[0] - n[0] * 5, p[1] - n[1] * 5] : [p[0] + n[0] * 5, p[1] + n[1] * 5];
      if (kit.near(p, 8).some((q) => dist(q, p) < 6) || softAt(inland) || softAt(p)) continue;
      bareShore.push(p);
    }
  }
}
for (const p of bareShore) flag('shore with no edge kit (10 m pieces)', p);

// --- Session 2: no axis-aligned ponds ---------------------------------------------------------------------
for (const l of data.lots) {
  if (l.kind !== 'water' || Math.abs(polyArea(l.poly)) < 400) continue;
  let straight = 0;
  for (let i = 0; i < l.poly.length; i++) {
    const a = l.poly[i], b = l.poly[(i + 1) % l.poly.length];
    if (dist(a, b) > 15 && (Math.abs(a[0] - b[0]) < 0.5 || Math.abs(a[1] - b[1]) < 0.5)) straight++;
  }
  // (and boxy: it fills most of its bounding box)
  const xs = l.poly.map((p) => p[0]), ys = l.poly.map((p) => p[1]);
  const boxA = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
  if (straight >= 2 && Math.abs(polyArea(l.poly)) > 0.85 * boxA) flag('axis-aligned pond', centroid(l.poly));
}

// --- Session 3: car parks, roofs, service sides ------------------------------------------------------------
const svc = new Grid<string>(24);
for (const p of data.props) if (p.type === 'extra' || p.type === 'dumpster' || p.type === 'wheelie_bins') svc.add([p.x, p.y], p.type === 'extra' ? p.sp ?? '' : p.type);
const kitNear = (q: Vec, r: number) => svc.near(q, r);
const isles = new Grid<Vec>(32);
for (const p of data.props) if (p.type === 'extra' && /tree_island|cart_corral|ev_charger/.test(p.sp ?? '')) isles.add([p.x, p.y], [p.x, p.y]);
for (const l of data.lots) {
  if (l.kind !== 'parking') continue;
  const lay = parkingLayout(l.poly);
  if (!lay.stalls.length) {
    // (the motel courts and small bays are drawn as plain asphalt)
    if (Math.abs(polyArea(l.poly)) > 250) flag('car park without stall lines', centroid(l.poly));
    continue;
  }
  if (lay.stalls.some((s) => s.island) && !isles.near(centroid(l.poly), 60).some((q) => pointInPoly(q, l.poly))) flag('long car park rows without a tree island', centroid(l.poly));
}
let flat = 0;
for (const b of data.buildings) {
  if (b.type === 'house' || b.roofSprite) continue;
  const k = roofKit(b);
  if (!k.items.length && !k.pool && roofMaterial(b) !== 'terracotta') {
    const xs = b.poly.map((p) => p[0]), ys = b.poly.map((p) => p[1]);
    if ((Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)) > 150) flag('flat roof with no equipment (over 150 m²)', centroid(b.poly));
  }
  flat++;
}
const SERVICE = new Set(['store', 'restaurant', 'bar', 'minimarket', 'fastfood', 'pharmacy', 'electronics', 'laundromat', 'barber', 'jewelry', 'gym', 'bank', 'nightclub']);
let shops = 0;
for (const b of data.buildings) {
  if (!SERVICE.has(b.type) || ['rural', 'farm'].includes(zone(centroid(b.poly)))) continue;
  shops++;
  const c = centroid(b.poly);
  const R = Math.max(...b.poly.map((p) => dist(p, c))) + 7;
  if (!kitNear(c, R).some((s) => /dumpster|wheelie|grease/.test(s))) flag('shop with no service side', c);
}

console.log(`checked ${docks} docks, ${Math.round(shoreM / 1000)} km of shore`);
console.log(`checked ${pools} pools, ${houses} houses in the home districts, ${data.lots.filter((l) => l.kind === 'parking').length} car parks`);
// --- Session 4: landmarks keep their hero roofs ----------------------------------------------------------
for (const b of data.buildings) if ((b.type === 'mall' || b.type === 'police' || (b.type === 'clinic' && b.name)) && !b.roofSprite) flag('landmark without a hero roof', centroid(b.poly));

// --- Session 5: every crop parcel meets a track, ditch or hedgerow; every farmyard reaches a road ------------
// points along every road, every ~20 m
const nodeAt = new Map(data.nodes.map((n) => [n.id, [n.x, n.y] as Vec]));
const roadLine: Vec[] = [];
for (const rd of data.roads) {
  const ctl = [nodeAt.get(rd.a)!, ...(rd.points ?? []), nodeAt.get(rd.b)!];
  for (let i = 0; i + 1 < ctl.length; i++) {
    const n = Math.max(1, Math.ceil(dist(ctl[i], ctl[i + 1]) / 20));
    for (let k = 0; k < n; k++) roadLine.push([ctl[i][0] + ((ctl[i + 1][0] - ctl[i][0]) * k) / n, ctl[i][1] + ((ctl[i + 1][1] - ctl[i][1]) * k) / n]);
  }
}
const CROP = new Set(['crops', 'sugarcane', 'citrus', 'tomato', 'pasture', 'fallow']);
const farmLines = (data.edges ?? []).filter((e) => e.kind === 'track' || e.kind === 'ditch' || e.kind === 'hedgerow');
let parcelN = 0;
for (const l of data.lots) {
  if (l.kind !== 'field' || !CROP.has(l.surface)) continue;
  parcelN++;
  const xs = l.poly.map((p) => p[0]), ys = l.poly.map((p) => p[1]);
  const x0 = Math.min(...xs) - 8, x1 = Math.max(...xs) + 8, y0 = Math.min(...ys) - 8, y1 = Math.max(...ys) + 8;
  const inBox = (p: Vec) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
  const touches = farmLines.some((e) => e.pts.some(inBox) || inBox([(e.pts[0][0] + e.pts[e.pts.length - 1][0]) / 2, (e.pts[0][1] + e.pts[e.pts.length - 1][1]) / 2]));
  // (a parcel that fills its whole block is bounded by the streets instead)
  const streetSide = roadLine.some(inBox);
  if (!touches && !streetSide) flag('field with no track, ditch or hedgerow', centroid(l.poly));
}
let yards = 0;
for (const b of data.buildings) {
  if (b.roofSprite !== 'prop_barn_roof') continue;
  yards++;
  const c = centroid(b.poly);
  if (!roadLine.some((p) => dist(p, c) < 90)) flag('farmyard with no road link', c);
}
console.log(`checked ${parcelN} crop parcels, ${yards} farmyards`);
console.log(`checked ${flat} flat roofs, ${shops} shops and eateries`);
const rules = ['pool without a deck', 'car park with no way to a street', 'house with no hedge, wall or fence', 'bare ground over 600 m² (home districts)', 'dead end without a turnaround', 'dock with no boat (some are fine)', 'shore with no edge kit (10 m pieces)', 'axis-aligned pond', 'car park without stall lines', 'long car park rows without a tree island', 'flat roof with no equipment (over 150 m²)', 'shop with no service side', 'landmark without a hero roof', 'field with no track, ditch or hedgerow', 'farmyard with no road link'];
for (const r of rules) {
  const l = breaks[r] ?? [];
  console.log(`${String(l.length).padStart(6)}  ${r}`);
  if (list && l.length) {
    // one place per 150 m cell, so long runs show as one
    const cells = new Map<string, Vec>();
    for (const p of l) cells.set(`${Math.floor(p[0] / 150)},${Math.floor(p[1] / 150)}`, p);
    console.log('          ' + [...cells.values()].slice(0, 30).map(at).join(' '));
  }
}
