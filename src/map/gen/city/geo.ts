import type { Vec } from '../../types';
import { Polyline, add, catmullRom, clipRect, dist, mul, norm, pointInPoly, right, rng, sub } from '../../geom';

/**
 * Geography of the first city: a flat coastal city on a bay, loosely in the spirit of South Florida.
 * The mainland runs down the west side with a winding river through downtown and canals off the
 * bay; a barrier island split by an inlet carries the ocean beach; islands of every shape sit in the
 * bay; wetland fills the far west. Everything here is in metres, x east, y south, on a 6 x 6 km city in a 12 x 12 km world.
 */

const deg = Math.PI / 180;

// --- noise ---------------------------------------------------------------------------------------

export function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise in -1..1. */
export function noise(x: number, y: number, seed = 1): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(x0, y0, seed), b = hash2(x0 + 1, y0, seed), c = hash2(x0, y0 + 1, seed), d = hash2(x0 + 1, y0 + 1, seed);
  return (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy) * 2 - 1;
}

export function fbm(x: number, y: number, seed = 1, oct = 4): number {
  let s = 0, amp = 1, f = 1, norm_ = 0;
  for (let i = 0; i < oct; i++) {
    s += noise(x * f, y * f, seed + i * 17) * amp;
    norm_ += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return s / norm_;
}

// --- shapes ----------------------------------------------------------------------------------------

/** Smooth a control polyline and push it sideways with noise (coastlines, rivers). */
export function wobbly(ctrl: Vec[], amp: number, scale: number, seed: number, step = 20, weight?: (p: Vec) => number): Vec[] {
  const smooth = catmullRom(ctrl, step);
  const line = new Polyline(smooth);
  const out: Vec[] = [];
  const n = Math.max(2, Math.ceil(line.length / step));
  for (let i = 0; i <= n; i++) {
    const s = (i / n) * line.length;
    const { p, t } = line.at(s);
    const k = (i === 0 || i === n ? 0 : 1) * (weight ? weight(p) : 1);
    const off = (fbm(p[0] / scale, p[1] / scale, seed) * amp + noise(p[0] / 60, p[1] / 60, seed + 5) * amp * 0.12) * k;
    out.push(add(p, mul(right(t), off)));
  }
  return out;
}

/** A closed blob (lake, island) around c with mean radii rx, ry. */
export function blob(c: Vec, rx: number, ry: number, seed: number, rough = 0.25, n = 48, rot = 0): Vec[] {
  const out: Vec[] = [];
  const cs = Math.cos(rot), sn = Math.sin(rot);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + fbm(Math.cos(a) * 1.3 + seed, Math.sin(a) * 1.3, seed, 3) * rough;
    const x = Math.cos(a) * rx * k, y = Math.sin(a) * ry * k;
    out.push([c[0] + x * cs - y * sn, c[1] + x * sn + y * cs]);
  }
  return out;
}

/** Strip polygon along a polyline (rivers, canals, causeway fill). */
export function stripPoly(pts: Vec[], w0: number, w1 = w0): Vec[] {
  const line = new Polyline(pts);
  const L = line.length;
  const n = Math.max(2, Math.ceil(L / 15));
  const left: Vec[] = [], rightSide: Vec[] = [];
  for (let i = 0; i <= n; i++) {
    const s = (i / n) * L;
    const { p, t } = line.at(s);
    const w = (w0 + (w1 - w0) * (s / L)) / 2;
    left.push(add(p, mul(right(t), -w)));
    rightSide.push(add(p, mul(right(t), w)));
  }
  return [...rightSide, ...left.reverse()];
}

/** Rounded, slightly irregular polygon through corner points. */
export function roundPoly(corners: Vec[], seed: number, amp = 18): Vec[] {
  // start mid-edge so the closing seam is on a straight side
  const m = mul(add(corners[0], corners[1]), 0.5);
  const loop = catmullRom([m, ...corners.slice(1), corners[0], m], 15);
  loop.pop();
  return loop.map((p, i) => {
    const prev = loop[(i - 1 + loop.length) % loop.length], next = loop[(i + 1) % loop.length];
    const t = norm(sub(next, prev));
    return add(p, mul(right(t), fbm(p[0] / 180, p[1] / 180, seed) * amp));
  });
}



// --- the map -----------------------------------------------------------------------------------------

/**
 * The world: the city fills 0..6000 m both ways; wetland runs off to the west, suburbs thin out into
 * farmland to the north and south, and the ocean lies east of the barrier islands.
 */
export const WORLD = { x0: -3500, y0: -3000, x1: 8500, y1: 9000 };
export const inWorld = (p: Vec) => p[0] >= WORLD.x0 && p[1] >= WORLD.y0 && p[0] <= WORLD.x1 && p[1] <= WORLD.y1;

export interface Geography {
  /** The mainland with the river and canals cut in (one simple polygon, clipped to the world). */
  mainland: Vec[];
  /** Mainland coast, north to south (before the channels are cut in). */
  coast: Vec[];
  islands: { name: string; poly: Vec[]; natural?: boolean }[];
  /** The river (centre line, mouth first), for river drives and bridges; its water is part of the sea. */
  river: Vec[];
  riverWidth: [number, number];
  /** Other channels cut into the land (canals), centre lines mouth first. */
  canals: Vec[][];
  lakes: Vec[][];
  beaches: Vec[][];
  /** The inner (landward) edge of each beach, running from the sea back out to the sea. */
  beachLines: Vec[][];
  /** The dune band at the back of each beach (between the sand and the street). */
  dunes: Vec[][];
  /** The park between Ocean Drive and the beach, and the park on the island's south tip. */
  promenade: Vec[];
  tipPark: Vec[];
  /** The wetland (marsh) west of the city. */
  wetland: Vec[];
  /** The barrier islands' shores, north to south (for the beach roads). */
  barrier: { westN: Vec[]; eastN: Vec[]; westS: Vec[]; eastS: Vec[] };
}

/** Ocean Drive's centre line: this far in from the ocean shore along the promenade, further north. */
export const BEACH_W = 95;
export const OCEAN_DRIVE = { y0: 3250, y1: 4380, off: 150, offNorth: 235 };
export const oceanOffset = (y: number) => {
  const k = Math.max(0, Math.min(1, (OCEAN_DRIVE.y0 - y) / 450));
  return OCEAN_DRIVE.off + (OCEAN_DRIVE.offNorth - OCEAN_DRIVE.off) * k * k * (3 - 2 * k);
};

const box = (p: Vec[]) => clipRect(p, WORLD.x0, WORLD.y0, WORLD.x1, WORLD.y1).filter((q, i, a) => dist(q, a[(i + 1) % a.length]) > 1e-6);
const smooth01 = (x: number) => {
  const k = Math.max(0, Math.min(1, x));
  return k * k * (3 - 2 * k);
};

/** A rounded rectangle centred on c (half sizes hx, hy, corner radius r), turned by a degrees: a man-made island. */
/** How a man-made island departs from a plain rounded rectangle (all in its own axes, x along it). */
export type IsleForm = {
  /** the ends swing sideways by this fraction of the half-width (a banana) */
  bend?: number;
  /** one end fatter than the other: half-width × (1 + taper · x/hx) */
  taper?: number;
  /** bumps round the outline: count and depth (fraction of the size) */
  lobes?: number;
  lobeAmp?: number;
  /** a bay cut into one long side: centre along the island (-1..1), side (1 = +y), width and depth in m */
  notch?: { u: number; side: 1 | -1; w: number; d: number };
};

/**
 * A man-made island: a rounded rectangle bent, tapered, lobed or notched by `form`, then its outline
 * roughened with noise (pushed mostly outward, so the roads laid across it stay on land).
 */
export function isleShape(c: Vec, hx: number, hy: number, a: number, r: number, form: IsleForm, seed: number): Vec[] {
  const base = rrect([0, 0], hx, hy, 0, r);
  // even spacing first (the straight sides of a rounded rectangle are a single edge)
  const pts: Vec[] = [];
  for (let i = 0; i < base.length; i++) {
    const p = base[i], q = base[(i + 1) % base.length];
    const n = Math.max(1, Math.ceil(dist(p, q) / 6));
    for (let k = 0; k < n; k++) pts.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
  }
  const shaped = pts.map(([x, y]): Vec => {
    const u = x / hx;
    if (form.taper) y *= 1 + form.taper * u;
    if (form.lobes) {
      const th = Math.atan2(y / hy, u);
      const k = 1 + (form.lobeAmp ?? 0.08) * Math.cos(form.lobes * th + seed);
      x *= k;
      y *= k;
    }
    if (form.notch) {
      const { u: nu, side, w, d } = form.notch;
      const s = (x - nu * hx) / w;
      if (Math.abs(s) < 1 && Math.sign(y) === side) y -= side * d * Math.cos((s * Math.PI) / 2) ** 2;
    }
    if (form.bend) y += form.bend * hy * u * u;
    return [x, y];
  });
  // noise along the outward normal, 2 octaves, scaled to the island
  const amp = Math.min(hx, hy) * 0.07 + 2.5;
  const out = shaped.map((p, i): Vec => {
    const prev = shaped[(i - 1 + shaped.length) % shaped.length], next = shaped[(i + 1) % shaped.length];
    const tn = norm(sub(next, prev));
    const nrm: Vec = [tn[1], -tn[0]];
    const off = amp * (0.45 + fbm(p[0] / 70, p[1] / 70, seed, 2) + 0.35 * noise(p[0] / 18, p[1] / 18, seed + 3));
    return add(p, mul(nrm, off));
  });
  const k = Math.cos(a * deg), s = Math.sin(a * deg);
  const world = out.map(([x, y]): Vec => [c[0] + x * k - y * s, c[1] + x * s + y * k]);
  // (clockwise or not, the callers only need a simple ring: the outward normal above assumes the
  // rounded rectangle's own winding, so check the result grew rather than shrank)
  return world;
}

export function rrect(c: Vec, hx: number, hy: number, a: number, r: number): Vec[] {
  const k = Math.cos(a * deg), s = Math.sin(a * deg);
  r = Math.min(r, hx - 1, hy - 1);
  const out: Vec[] = [];
  const corners: [number, number, number][] = [[hx - r, hy - r, 0], [-(hx - r), hy - r, 90], [-(hx - r), -(hy - r), 180], [hx - r, -(hy - r), 270]];
  for (const [cx, cy, a0] of corners) {
    const n = Math.max(2, Math.ceil(((Math.PI / 2) * r) / 10));
    for (let i = 0; i <= n; i++) {
      const t = (a0 + (90 * i) / n) * deg;
      const x = cx + Math.cos(t) * r, y = cy + Math.sin(t) * r;
      out.push([c[0] + x * k - y * s, c[1] + x * s + y * k]);
    }
  }
  return out;
}

interface Channel {
  a: Vec[];
  b: Vec[];
  cap: Vec[];
  poly: Vec[];
}

/** A channel cut into the land along a centre line (starting out at sea): both banks and the head. */
function channel(center: Vec[], w0: number, w1: number): Channel {
  const L = new Polyline(center);
  const a: Vec[] = [], b: Vec[] = [];
  const n = Math.max(2, Math.ceil(L.length / 12));
  for (let i = 0; i <= n; i++) {
    const s = (i / n) * L.length;
    const { p, t } = L.at(s);
    const w = (w0 + (w1 - w0) * (s / L.length)) / 2;
    a.push(add(p, mul(right(t), w)));
    b.push(add(p, mul(right(t), -w)));
  }
  const e = L.at(L.length);
  const cap: Vec[] = [];
  for (let k = 1; k < 8; k++) {
    const ang = (k / 8) * Math.PI;
    cap.push(add(e.p, add(mul(right(e.t), (w1 / 2) * Math.cos(ang)), mul(e.t, (w1 / 2) * Math.sin(ang)))));
  }
  return { a, b, cap, poly: [...a, ...cap, ...b.slice().reverse()] };
}

/** The mainland outline: the coast with every channel spliced in as a notch. */
function spliceChannels(coast: Vec[], rough: Vec[], chans: Channel[]): Vec[] {
  const L = new Polyline(coast);
  const dense: Vec[] = [];
  for (let s = 0; s < L.length; s += 4) dense.push(L.at(s).p);
  dense.push(coast[coast.length - 1]);
  const onLand = (q: Vec) => pointInPoly(q, rough);
  const out: Vec[] = [rough[0]];
  const used = new Set<number>();
  for (const p of dense) {
    const k = chans.findIndex((c) => pointInPoly(p, c.poly));
    if (k < 0) {
      out.push(p);
      continue;
    }
    if (used.has(k)) continue;
    used.add(k);
    const c = chans[k];
    const prev = out[out.length - 1];
    if (dist(prev, c.a[0]) <= dist(prev, c.b[0])) out.push(...c.a.filter(onLand), ...c.cap, ...c.b.slice().reverse().filter(onLand));
    else out.push(...c.b.filter(onLand), ...c.cap.slice().reverse(), ...c.a.slice().reverse().filter(onLand));
  }
  out.push(rough[rough.length - 1]);
  // thin out the straight stretches of the dense coast
  return simplifyRing(out, 0.8);
}

export function simplifyRing(pts: Vec[], tol: number): Vec[] {
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const a = pts[i], b = pts[j];
    const ab = sub(b, a);
    const len = Math.hypot(ab[0], ab[1]) || 1e-9;
    let best = -1, bd = tol;
    for (let k = i + 1; k < j; k++) {
      const d = Math.abs((pts[k][0] - a[0]) * ab[1] - (pts[k][1] - a[1]) * ab[0]) / len;
      if (d > bd) (bd = d), (best = k);
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([i, best], [best, j]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

/** Where the mainland shore is left natural (mangroves) rather than walled: outside the city. */
export const naturalShore = (p: Vec) => p[1] < -1300 || p[1] > 6500 || p[0] < 1250;

export function geography(seed: number): Geography {
  const rand = rng(seed * 31 + 7);
  // mainland coast, north to south: a seawalled city shore with points and coves, natural mangrove
  // shore beyond the city to the north and south
  const coastCtrl: Vec[] = [
    [3700, -3040], [3640, -2500], [3560, -1900], [3500, -1300], [3420, -700],
    [3480, -40], [3430, 300], [3560, 650], [3470, 1000], [3400, 1250], [3480, 1500], [3600, 1800], [3540, 2150],
    [3480, 2450], [3560, 2800], [3600, 3050], [3700, 3300], [3800, 3550], [3720, 3800], [3560, 4000], [3500, 4250],
    [3560, 4500], [3480, 4750], [3300, 5050], [3150, 5300], [2950, 5550], [2750, 5800], [2620, 6040],
    [2560, 6600], [2350, 7200], [2050, 7800], [1800, 8400], [1650, 9040],
  ];
  const wild = (p: Vec) => smooth01((-1300 - p[1]) / 400) + smooth01((p[1] - 6500) / 400);
  const coast = wobbly(coastCtrl, 45, 260, seed + 1, 20, (p) => 0.08 + 0.92 * wild(p));
  const rough: Vec[] = [[WORLD.x0 - 1, coast[0][1]], ...coast, [WORLD.x0 - 1, coast[coast.length - 1][1]]];

  // the river: from the bay west through downtown (walled), winding out into the wetlands
  const river = wobbly(
    [[3720, 3060], [3450, 3020], [3200, 3080], [2950, 2990], [2700, 3030], [2480, 2900], [2250, 2850], [2000, 2720], [1750, 2690], [1500, 2540], [1250, 2480], [1000, 2330], [850, 2250]],
    14, 220, seed + 40, 12, (p) => 0.25 + 0.75 * smooth01((1500 - p[0]) / 300),
  );
  const riverWidth: [number, number] = [85, 30];
  // dug canals: smooth curves, no wobble
  const little = catmullRom([[3520, 1255], [3300, 1240], [3000, 1300], [2700, 1220], [2400, 1260], [2160, 1180]], 12);
  const coral = catmullRom([[3660, 4380], [3350, 4390], [3050, 4330], [2750, 4420], [2500, 4380]], 12);
  const chans = [channel(river, ...riverWidth), channel(little, 42, 22), channel(coral, 34, 20)];
  const canals = [little, coral];
  // finger canals off the south-east shore (waterfront homes between them)
  const CL = new Polyline(coast);
  for (const yy of [5130, 5260, 5390, 5520]) {
    let s = 0;
    for (let q = 0; q < CL.length; q += 5) if (Math.abs(CL.at(q).p[1] - yy) < Math.abs(CL.at(s).p[1] - yy)) s = q;
    const { p, t } = CL.at(s);
    const inward = right(t);
    const len = 230 + rand() * 80;
    const c = [add(p, mul(inward, -40)), add(p, mul(inward, len * 0.5)), add(p, mul(inward, len))];
    chans.push(channel(c, 24, 22));
    canals.push(c);
  }
  const mainland = box(spliceChannels(coast, rough, chans));

  const islands: Geography['islands'] = [];
  // the barrier island: walled on the bay side, a smooth beach on the ocean side, cut by two inlets
  const tip = (a: Vec, m: Vec, b: Vec) => catmullRom([a, m, b], 20).slice(1, -1);
  const westNN = wobbly([[4600, -3100], [4650, -2400], [4720, -1780]], 8, 250, seed + 6);
  // (the waterline itself ripples on a shorter swing than the island's line, so it doesn't read as a
  // ruled edge at play zoom; the roads, the dunes and the promenade keep to the smooth line: Dec 2026 review)
  const rip = (y: number) => noise(y / 95, 7.3, seed + 31) * 9 + Math.sin(y / 47 + seed) * 2.5;
  const rp = (e: Vec[]) => e.map(([x, y]) => [x + rip(y), y] as Vec);
  const eastNN = wobbly([[5700, -3100], [5690, -2400], [5660, -1740]], 12, 500, seed + 7);
  const eastNNw = rp(eastNN);
  islands.push({ name: 'beachNN', poly: box([...westNN, ...tip(westNN[westNN.length - 1], [5190, -1700], eastNNw[eastNNw.length - 1]), ...eastNNw.slice().reverse()]) });
  const westN = wobbly([[4740, -1450], [4800, -900], [4870, -40], [4900, 400], [4820, 800], [4880, 1150], [4960, 1330]], 8, 250, seed + 2);
  const eastN = wobbly([[5660, -1470], [5650, -800], [5640, -40], [5620, 400], [5600, 900], [5570, 1360]], 22, 480, seed + 3);
  const eastNw = rp(eastN);
  const northN = tip(westN[0], [5200, -1520], eastNw[0]);
  const tipN = tip(westN[westN.length - 1], [5250, 1395], eastNw[eastNw.length - 1]);
  islands.push({ name: 'beachN', poly: box([...westN, ...tipN, ...eastNw.slice().reverse(), ...northN.slice().reverse()]) });
  const westS = wobbly([[4990, 1480], [4900, 1800], [4860, 2300], [4930, 2800], [4860, 3400], [4900, 4000], [4990, 4480]], 8, 250, seed + 5);
  const eastS = wobbly([[5565, 1475], [5560, 2200], [5520, 3000], [5450, 3800], [5330, 4400], [5190, 4640]], 22, 480, seed + 4);
  const eastSw = rp(eastS);
  const northS = tip(westS[0], [5280, 1450], eastSw[0]);
  const tipS = tip(eastSw[eastSw.length - 1], [5070, 4640], westS[westS.length - 1]);
  const beachS = box([...westS.slice().reverse(), ...northS, ...eastSw, ...tipS]);
  islands.push({ name: 'beachS', poly: beachS });

  // man-made islands: clean rounded shapes behind seawalls, lined up with their causeways
  const isle = (name: string, poly: Vec[], natural = false) => islands.push({ name, poly, natural });
  // (each its own silhouette: bent, tapered, lobed or notched; see isleShape)
  isle('golf', isleShape([4250, 715], 235, 150, -2, 70, { lobes: 3, lobeAmp: 0.07 }, seed + 50));
  // the causeway chain: four islands along the Venetian Causeway, no two alike
  const chain: [number, number, number, IsleForm][] = [
    [100, 50, -4, { bend: 0.3 }],
    [112, 48, -8, { taper: 0.3, lobes: 2, lobeAmp: 0.06 }],
    [96, 56, -5, { notch: { u: 0.25, side: 1, w: 34, d: 22 } }],
    [108, 50, -7, { bend: -0.25, taper: -0.25 }],
  ];
  chain.forEach(([hx, hy, a, form], i) => {
    const t = i / 3;
    isle(`venetian${i}`, isleShape([3860 + t * 780, 1885 - t * 85], hx, hy, a, 30, form, seed + 51 + i));
  });
  // the middle causeway's long island: long and bent
  isle('sun', isleShape([4170, 3070], 255, 80, -12, 40, { bend: 0.35, taper: 0.15 }, seed + 56));
  isle('star', isleShape([4560, 2860], 160, 44, -3, 30, { lobes: 3, lobeAmp: 0.08 }, seed + 57));
  isle('palm', isleShape([4600, 3105], 130, 46, -2, 30, { taper: -0.3 }, seed + 58));
  // the port: a harbour basin cut into the north side of its east end (the marina and the boatyard)
  isle('port', isleShape([4335, 3505], 385, 140, -3, 45, { notch: { u: 0.6, side: -1, w: 80, d: 78 } }, seed + 59));
  isle('virginia', isleShape([4125, 4230], 200, 110, -5, 55, { lobes: 2, lobeAmp: 0.1, taper: 0.2 }, seed + 60));
  // a little mangrove key off Fisher Point
  isle('fisher', roundPoly([[5200, 4930], [5330, 4880], [5480, 4950], [5470, 5060], [5340, 5110], [5230, 5060]], seed + 61, 16), true);
  // the one natural island in the bay: mangroves on the shore
  isle('key', roundPoly([[4120, 4700], [4560, 4640], [4800, 4900], [4740, 5500], [4460, 5950], [4160, 5850], [4020, 5300]], seed + 35, 14), true);

  // the wetland west of the city: its edge wanders, the marsh runs off the west of the world
  const wetEdge: Vec[] = [];
  for (let y = WORLD.y0 - 40; y <= WORLD.y1 + 40; y += 40) wetEdge.push([650 + fbm(y / 400, 0, 77) * 80, y]);
  const wetland = box([[WORLD.x0 - 1, WORLD.y0 - 40], ...wetEdge, [WORLD.x0 - 1, WORLD.y1 + 40]]);

  const lakes: Vec[][] = [];
  // sloughs and ponds all through the wetland, drawn out north-south with the flow of the water
  for (let i = 0; i < 260; i++) {
    const y = WORLD.y0 + 60 + rand() * (WORLD.y1 - WORLD.y0 - 120);
    const x = WORLD.x0 + 60 + rand() * (560 - WORLD.x0 - 60);
    const big = rand() < 0.15;
    lakes.push(blob([x, y], (big ? 110 : 35) + rand() * (big ? 120 : 60), 14 + rand() * (big ? 45 : 22), seed + 100 + i, 0.4, 26, Math.PI / 2 + (rand() - 0.5) * 0.7));
  }
  // flooded rock quarries near the city edge: square-cut lakes
  for (const [x, y, hx, hy, a] of [[-500, 500, 260, 150, 6], [-1250, 1150, 200, 190, -4], [-600, 4700, 330, 170, 3], [-1400, 5350, 240, 140, 10], [-700, 7300, 280, 190, -6], [-900, -1500, 260, 160, 4]] as const)
    lakes.push(rrect([x, y], hx, hy, a, 25));
  // a few lakes in the neighbourhoods
  for (const [x, y, rx, ry] of [[900, 5600, 70, 50], [2650, 5480, 75, 50], [1250, 1150, 80, 50], [1950, 3700, 70, 45], [1050, 5000, 60, 40], [1500, -700, 90, 55], [1300, 6700, 80, 50]] as [number, number, number, number][])
    lakes.push(blob([x, y], rx, ry, seed + 300 + x, 0.3, 32, rand()));

  // the ocean beaches: sand along the barrier islands' east shores, tapering out at the inlets
  // (the back of each beach is a band of dunes, deeper in some places than others)
  const beaches: Vec[][] = [], beachLines: Vec[][] = [], dunes: Vec[][] = [];
  const beach = (e: Vec[], y0: number, y1: number, open0 = false) => {
    const pts = e.filter((p) => p[1] >= y0 && p[1] <= y1);
    const kAt = (y: number) => (open0 ? 1 : smooth01((y - y0) / 160)) * smooth01((y1 - y) / 160);
    const inner = pts.map(([x, y]) => [x - (BEACH_W + noise(y / 300, 0, seed) * 8) * kAt(y), y] as Vec);
    const duneW = (y: number) => Math.max(6, Math.min(34, 16 + 11 * Math.sin(y / 190 + seed) + 7 * noise(y / 80, 3, seed + 9)));
    const sandEdge = pts.map(([, y], i) => [inner[i][0] + duneW(y) * kAt(y), y] as Vec);
    beaches.push(box([...rp(pts), ...sandEdge.slice().reverse()]));
    dunes.push(box([...sandEdge, ...inner.slice().reverse()]));
    const out = (p: Vec): Vec => [p[0] + rip(p[1]) + 25, p[1]];
    beachLines.push([open0 ? [inner[0][0], inner[0][1] - 80] : out(pts[0]), ...inner, out(pts[pts.length - 1])]);
  };
  beach(eastNN, -3200, -1760, true);
  beach(eastN, -1470, 1340);
  beach(eastS, 1500, 4560);

  // Ocean Drive's promenade: a park strip between the road and the sand, and a park on the south tip
  const prom = eastS.filter((p) => p[1] >= OCEAN_DRIVE.y0 && p[1] <= OCEAN_DRIVE.y1);
  const promenade = [...prom.map(([x, y]) => [x - BEACH_W + 2, y] as Vec), ...prom.map(([x, y]) => [x - oceanOffset(y) + 9, y] as Vec).reverse()];
  const tipPark = clipRect(beachS, 0, OCEAN_DRIVE.y1 + 20, WORLD.x1, WORLD.y1);
  return { mainland, coast, islands, river, riverWidth, canals, lakes, beaches, beachLines, dunes, promenade, tipPark, wetland, barrier: { westN: [...westNN, ...westN], eastN: [...eastNN, ...eastN], westS, eastS } };
}

// --- street grids ---------------------------------------------------------------------------------------

/**
 * A street grid: lines at fixed spacing in two directions, shared by every block of the
 * neighbourhoods that use it, so streets carry straight on across the main roads. Each line sits a
 * little off its exact spot and bends gently with the others (all lines of a grid bend together).
 */
export interface Grid {
  id: number;
  angle: number;
  origin: Vec;
  /** Base spacing of the lines of constant u (running along ay) and of constant v (along ax). */
  bx: number;
  by: number;
  /** How far the lines bend (m), here and there (more in the suburbs, so their streets curve). */
  warp: number;
  warpAt?: (p: Vec) => number;
  /** A big smooth bend of the whole grid: every line is pushed by up to `amp` m, the push changing over `len` m. */
  bendAmp?: number;
  bendLen?: number;
  /**
   * A smooth conformal sweep of the whole grid (w = z + a z^2 + b z^3, z in units of R from the
   * origin): lines turn and blocks grow and shrink across the city, but every crossing stays square.
   */
  sweep?: { R: number; a: Vec; b: Vec };
}
const grid = (id: number, a: number, origin: Vec, bx: number, by: number, warp: number): Grid => ({ id, angle: a * deg, origin, bx, by, warp });
export const GRIDS = {
  core: { ...grid(1, 1, [3000, 2500], 55, 45, 8), bendAmp: 240, bendLen: 1500, sweep: { R: 4200, a: [0.15, 0.03] as Vec, b: [0.02, -0.03] as Vec } },
  beach: grid(9, 0, [5200, 3000], 75, 45, 4),
};
export const gridAxes = (g: Grid): [Vec, Vec] => [[Math.cos(g.angle), Math.sin(g.angle)], [-Math.sin(g.angle), Math.cos(g.angle)]];
/** Position (along the family's normal, from the grid origin) of line k of family f (0: constant u, 1: constant v). */
export const latticePos = (g: Grid, f: 0 | 1, k: number) => {
  const B = f === 0 ? g.bx : g.by;
  return k * B + (hash2(k, f * 7 + 1, g.id * 31) * 2 - 1) * 0.25 * B;
};
/** How much of the big bend applies at q: all of it in the city, fading out into the countryside. */
const bendFade = (q: Vec) => smooth01((q[0] - 250) / 600) * smooth01((q[1] + 2300) / 700) * smooth01((7900 - q[1]) / 700);
/** The bent position of a point of the straight grid. */
const cmul = (p: Vec, q: Vec): Vec => [p[0] * q[0] - p[1] * q[1], p[0] * q[1] + p[1] * q[0]];
/** The sweep alone, and its derivative (a complex number: the turn and stretch there). */
function sweep(g: Grid, q: Vec): { w: Vec; d: Vec } {
  if (!g.sweep) return { w: q, d: [1, 0] };
  const { R, a, b } = g.sweep;
  const z: Vec = [(q[0] - g.origin[0]) / R, (q[1] - g.origin[1]) / R];
  const z2 = cmul(z, z), z3 = cmul(z2, z);
  const az2 = cmul(a, z2), bz3 = cmul(b, z3), az = cmul(a, z), bz2 = cmul(b, z2);
  const w: Vec = [z[0] + az2[0] + bz3[0], z[1] + az2[1] + bz3[1]];
  return { w: [g.origin[0] + w[0] * R, g.origin[1] + w[1] * R], d: [1 + 2 * az[0] + 3 * bz2[0], 2 * az[1] + 3 * bz2[1]] };
}
/** The bent position of a point of the straight grid. */
export function bend(g: Grid, q0: Vec): Vec {
  const q = sweep(g, q0).w;
  if (!g.bendAmp) return q;
  const L = g.bendLen!, a = g.bendAmp * bendFade(q);
  return [q[0] + a * fbm(q[0] / L, q[1] / L, 101, 2), q[1] + a * fbm(q[0] / L + 5.3, q[1] / L - 2.1, 202, 2)];
}
/** The straight-grid point that bends to p. */
export function unbend(g: Grid, p: Vec): Vec {
  if (!g.bendAmp && !g.sweep) return p;
  // Newton steps on the sweep (the small bend on top is near enough the identity)
  let q = p;
  for (let i = 0; i < 10; i++) {
    const e = sub(p, bend(g, q));
    const d = sweep(g, q).d;
    const n = d[0] * d[0] + d[1] * d[1];
    // e / d (complex division)
    q = [q[0] + (e[0] * d[0] + e[1] * d[1]) / n * 0.9, q[1] + (e[1] * d[0] - e[0] * d[1]) / n * 0.9];
  }
  return q;
}
/** Line k of family f, from t0 to t1 along it (t measured from the grid origin). */
export function latticeLine(g: Grid, f: 0 | 1, k: number, t0: number, t1: number, step = 15): Vec[] {
  const [ax, ay] = gridAxes(g);
  const nrm = f === 0 ? ax : ay, dir = f === 0 ? ay : ax;
  const pos = latticePos(g, f, k);
  const out: Vec[] = [];
  const n = Math.max(1, Math.ceil((t1 - t0) / step));
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    const q = add(g.origin, add(mul(nrm, pos), mul(dir, t)));
    const w = (g.warpAt ? g.warpAt(q) : g.warp) * fbm(pos / 1100 + f * 9, t / 1100, g.id * 7 + f);
    out.push(bend(g, add(q, mul(nrm, w))));
  }
  return out;
}

// --- districts ----------------------------------------------------------------------------------------

export type Zone =
  | 'downtown'
  | 'financial'
  | 'midtown'
  | 'uptown'
  | 'northside'
  | 'tilted'
  | 'mixed'
  | 'havana'
  | 'gables'
  | 'grove'
  | 'suburb'
  | 'westside'
  | 'industrial'
  | 'deco'
  | 'resort'
  | 'condo'
  | 'island'
  | 'villas'
  | 'farm'
  | 'rural';

/** How a district cuts its blocks into streets. */
export interface District {
  zone: Zone;
  /** Where the district is centred (mainland districts are the patches nearest each centre). */
  at: Vec;
  /** Grid angle (radians); undefined: each block follows its own shape. */
  angle?: number;
  /** Target block size, centre line to centre line: long side and short side (m). */
  long: number;
  short: number;
  /** Cut position jitter, as a fraction of one block. */
  jitter: number;
  /** Curved streets: bend as a fraction of the street's length. */
  bend: number;
  /** Chance a cut lines up with a street coming from across the road. */
  align: number;
  /** Chance a finished block gets a service alley. */
  alley: number;
  /** Narrow residential lanes instead of streets. */
  lanes?: boolean;
  /** Lanes may end short of the shore (waterfront homes). */
  deadEnds?: boolean;
  /** Chance a big finished block gets a cul-de-sac. */
  culs?: number;
  /** The street grid it cuts along, and which of its lines it uses (every sx-th / sy-th). */
  grid?: Grid;
  sx?: number;
  sy?: number;
  /**
   * A grown suburb: only its collector roads (every sx-th / sy-th grid line, so they carry on into
   * the neighbouring areas) come from the grid; inside them the streets follow each block's shape,
   * curving, with cul-de-sacs.
   */
  organic?: boolean;
}

const D = (zone: Zone, at: Vec, o: Partial<District>): District => ({
  zone, at, long: 200, short: 100, jitter: 0.18, bend: 0, align: 0.7, alley: 0, ...o,
});

/** A neighbourhood on a shared street grid: blocks of sx x sy grid steps. */
const G = (zone: Zone, at: Vec, g: Grid, sx: number, sy: number, o: Partial<District> = {}): District =>
  D(zone, at, { grid: g, sx, sy, angle: g.angle, long: sx * g.bx, short: sy * g.by, align: 0.9, ...o });

/** A grown suburb: collector roads on the grid (every sx-th / sy-th line), curving streets inside. */
const O = (at: Vec, sx: number, sy: number, o: Partial<District> = {}): District =>
  G('suburb', at, GRIDS.core, sx, sy, { organic: true, angle: undefined, long: 230, short: 115, bend: 0.22, jitter: 0.35, align: 0.3, lanes: true, culs: 0.65, ...o });

const RURAL = D('rural', [0, 0], { long: 1e5, short: 1e5 });
const ISLAND = D('island', [0, 0], { long: 1e5, short: 1e5 });
const FARM = G('farm', [0, 0], GRIDS.core, 12, 8);
const CONDO = G('condo', [0, 0], GRIDS.beach, 2, 2, { deadEnds: true });
const RESORT = G('resort', [0, 0], GRIDS.beach, 2, 3, { deadEnds: true });
const DECO = G('deco', [0, 0], GRIDS.beach, 2, 2, { alley: 0.35, deadEnds: true });
const VILLAS = D('villas', [0, 0], { long: 230, short: 130, bend: 0.1, align: 0.5, lanes: true, deadEnds: true });

/** Mainland neighbourhoods: each its own grid angle, block size and street style. */
export const DISTRICTS: District[] = [
  // the core: one grid from uptown to downtown; downtown uses every line, the rest every other
  G('downtown', [3250, 3150], GRIDS.core, 2, 2, { alley: 0.45 }),
  G('financial', [3480, 3620], GRIDS.core, 2, 2, { alley: 0.3 }),
  G('midtown', [3150, 2350], GRIDS.core, 4, 2, { alley: 0.2 }),
  G('midtown', [3250, 1750], GRIDS.core, 4, 2, { alley: 0.1 }),
  G('northside', [3100, 1000], GRIDS.core, 4, 2),
  G('uptown', [2750, 300], GRIDS.core, 4, 2),
  G('mixed', [2350, 1650], GRIDS.core, 4, 2, { alley: 0.2 }),
  G('westside', [1250, 1650], GRIDS.core, 4, 2),
  G('havana', [2450, 3500], GRIDS.core, 4, 2, { alley: 0.2 }),
  G('industrial', [1350, 2650], GRIDS.core, 6, 3),
  O([1300, 550], 8, 8, { zone: 'tilted', lanes: false, culs: 0.3, long: 200, short: 100 }),
  G('industrial', [2050, 2150], GRIDS.core, 6, 3),
  G('industrial', [1100, 4050], GRIDS.core, 6, 3),
  // the south-west suburbs: the same grid, bending more
  O([900, 4900], 8, 7),
  O([1250, 5550], 9, 7),
  O([2250, 5700], 8, 8),
  // garden suburbs and waterfront estates: curving streets that follow each block
  D('gables', [2000, 4850], { long: 240, short: 120, bend: 0.16, jitter: 0.25, align: 0.55, lanes: true, culs: 0.3 }),
  D('grove', [2950, 4600], { long: 210, short: 110, bend: 0.14, jitter: 0.25, align: 0.5, culs: 0.2, deadEnds: true }),
  D('villas', [3000, 5250], { long: 200, short: 110, bend: 0.06, align: 0.5, lanes: true, deadEnds: true }),
  // the outskirts
  O([1300, -850], 9, 7),
  O([2350, -800], 8, 7),
  G('northside', [3150, -700], GRIDS.core, 4, 2),
  O([1300, 6500], 9, 8),
  D('villas', [2200, 6700], { angle: -25 * deg, long: 240, short: 140, bend: 0.12, align: 0.5, lanes: true, deadEnds: true, culs: 0.3 }),
];

/** A few degrees of drift in each district's grid, so long streets are not ruler straight across town. */
export const angleDrift = (p: Vec) => fbm(p[0] / 1400, p[1] / 1400, 91) * 6 * deg;

export function districtAt(p: Vec): District | null {
  const [x, y] = p;
  if (x < 650 + fbm(y / 400, 0, 77) * 80) return RURAL;
  if (x > 4550 && y < 0) return CONDO;
  if (x > 4780) return y < 1100 ? CONDO : y < 3000 ? RESORT : DECO;
  if (x > 3990 && y > 4600) return VILLAS;
  if (x > 3880) return ISLAND;
  if (y < -1650 + fbm(x / 500, 0, 78) * 150 || y > 7250 + fbm(x / 500, 0, 79) * 150) return FARM;
  // nearest neighbourhood centre, with wobbly borders
  let best: District | null = null, bd = Infinity;
  for (const d of DISTRICTS) {
    const k = Math.hypot(x - d.at[0], y - d.at[1]) + fbm(x / 500, y / 500, 61 + d.at[0]) * 160;
    if (k < bd) (bd = k), (best = d);
  }
  return best;
}
