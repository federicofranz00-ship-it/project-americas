/**
 * Roof equipment, laid out without any drawing so the game and tools/check-detail.ts agree on it.
 * Flat roofs get stair bulkheads, lift overruns, HVAC packages, fans, vents, hatches, cooling towers,
 * antennas, solar blocks, skylight rows, gardens, a pool deck or a helipad, by building type and size.
 * (AC units come from the roof floor plan, water tanks and dishes from views.ts.)
 */
import type { Building, BuildingType, RoofMaterial, Vec } from './types';
import { defaultRoof } from './roof';
import { add, centroid, dist, hashStr, mul, norm, pointInPoly, rng, sub } from './geom';

/** Flat roofs vary from building to building (the map sets only special ones). */
const FLAT_ROOFS: Partial<Record<BuildingType, [RoofMaterial, number][]>> = {
  apartment: [['tar', 3], ['gravel', 2], ['membrane', 2]],
  office: [['gravel', 3], ['membrane', 2], ['tar', 1]],
  hotel: [['gravel', 2], ['membrane', 2]],
  warehouse: [['metal', 4], ['membrane', 1], ['tar', 0.6]],
  workshop: [['metal', 3], ['tar', 1], ['gravel', 0.6]],
  garage: [['metal', 3], ['tar', 1]],
};
const SHOP_ROOFS: [RoofMaterial, number][] = [['membrane', 3], ['tar', 1.2], ['gravel', 1.5], ['metal', 0.5]];

/** The roof material of a building (seeded by its id). */
export function roofMaterial(b: Building): RoofMaterial {
  if (b.roof === 'glass') return (hashStr(b.id) & 3) === 0 ? 'membrane' : 'gravel';
  if (b.roof) return b.roof;
  const def = defaultRoof(b.type);
  if (def === 'terracotta') return def;
  const rand = rng(hashStr(b.id) ^ 0x9e3779b9);
  const list = FLAT_ROOFS[b.type] ?? SHOP_ROOFS;
  let k = rand() * list.reduce((s, [, w]) => s + w, 0);
  for (const [m, w] of list) if ((k -= w) <= 0) return m;
  return list[0][0];
}

/** A footprint's own axes: centre, long axis, cross axis and the size along each. */
export function frame(poly: Vec[]): { c: Vec; ax: Vec; ay: Vec; w: number; h: number } {
  let best = 0, bi = 0;
  for (let i = 0; i < poly.length; i++) {
    const d = dist(poly[i], poly[(i + 1) % poly.length]);
    if (d > best) {
      best = d;
      bi = i;
    }
  }
  const ax = norm(sub(poly[(bi + 1) % poly.length], poly[bi]));
  const ay: Vec = [-ax[1], ax[0]];
  const c = centroid(poly);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of poly) {
    const d = sub(p, c);
    const u = d[0] * ax[0] + d[1] * ax[1], v = d[0] * ay[0] + d[1] * ay[1];
    x0 = Math.min(x0, u);
    x1 = Math.max(x1, u);
    y0 = Math.min(y0, v);
    y1 = Math.max(y1, v);
  }
  return { c: add(c, add(mul(ax, (x0 + x1) / 2), mul(ay, (y0 + y1) / 2))), ax, ay, w: x1 - x0, h: y1 - y0 };
}

export interface RoofItem {
  /** sprite id */
  sp: string;
  p: Vec;
  rot: number;
  /** drawn size of the sprite's longer side, m */
  size: number;
  shadow: boolean;
}

/** A box on the roof in the roof's own axes (centre u, v and size w along the long axis, h across). */
export interface RoofBox {
  u: number;
  v: number;
  w: number;
  h: number;
}

export interface RoofKit {
  items: RoofItem[];
  /** the stair and lift core: a raised box with its own small roof, drawn by views.ts */
  core?: RoofBox;
  /** walkway pads (lighter paving strips) linking the core or hatch to the equipment */
  pads: RoofBox[];
  /** a rooftop pool (in the roof's own axes, centre and size), drawn by views.ts */
  pool?: { u: number; v: number; w: number; h: number };
}

const SHOPS = new Set<BuildingType>(['store', 'mall', 'minimarket', 'electronics', 'pharmacy', 'gas_store', 'gunshop', 'jewelry', 'bank', 'restaurant', 'fastfood', 'bar', 'nightclub', 'laundromat', 'barber', 'clinic', 'gym']);
const BIG_BOX = new Set<BuildingType>(['warehouse', 'workshop', 'garage', 'mall', 'store', 'electronics']);

/** The roof kit of one building (empty for pitched tile roofs and art roofs). */
export function roofKit(b: Building, units: Vec[] = []): RoofKit {
  const mat = roofMaterial(b);
  if (mat === 'terracotta' || b.roofSprite) return { items: [], pads: [] };
  const rand = rng(hashStr(b.id) ^ 0x51f15e);
  const f = frame(b.poly);
  const ang = Math.atan2(f.ax[1], f.ax[0]);
  const at = (u: number, v: number): Vec => add(f.c, add(mul(f.ax, u), mul(f.ay, v)));
  const area = f.w * f.h;
  const items: RoofItem[] = [];
  const uv = (p: Vec): [number, number] => {
    const d = sub(p, f.c);
    return [d[0] * f.ax[0] + d[1] * f.ax[1], d[0] * f.ay[0] + d[1] * f.ay[1]];
  };
  // everything placed, as boxes in the roof's axes (the AC units from the roof floor plan first)
  const taken: RoofBox[] = units.map((p) => {
    const [u, v] = uv(p);
    return { u, v, w: 1.6, h: 1.6 };
  });
  /** Inside the roof, a margin from its edge, a gap clear of everything placed. */
  const fits = (u: number, v: number, w: number, h: number, m = 0.7, gap = 0.45) => {
    for (const [du, dv] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]])
      if (!pointInPoly(at(u + du * (w / 2 + m), v + dv * (h / 2 + m)), b.poly)) return false;
    return taken.every((o) => Math.abs(o.u - u) >= (o.w + w) / 2 + gap || Math.abs(o.v - v) >= (o.h + h) / 2 + gap);
  };
  const add1 = (sp: string, u: number, v: number, w: number, h: number, rot: number, shadow: boolean) => {
    items.push({ sp, p: at(u, v), rot, size: Math.max(w, h), shadow });
    taken.push({ u, v, w, h });
  };
  /** Somewhere on the roof (w along the roof's long axis, h across it), up to `tries` attempts. */
  const place = (sp: string, w: number, h: number, shadow = true, tries = 14, turn = rand() < 0.5 ? 0 : Math.PI) => {
    for (let k = 0; k < tries; k++) {
      const u = (rand() - 0.5) * Math.max(0, f.w - w - 1.4), v = (rand() - 0.5) * Math.max(0, f.h - h - 1.4);
      if (!fits(u, v, w, h)) continue;
      add1(sp, u, v, w, h, ang + turn, shadow);
      return true;
    }
    return false;
  };
  const roll = rand();
  const tall = b.floors >= 20, mid = b.floors >= 6;
  const kit: RoofKit = { items, pads: [] };

  // the tallest glass towers: a helipad
  if (tall && f.w > 20 && f.h > 20 && roll < 0.45 && fits(0, 0, 16, 16, 0.3)) {
    add1('roof_helipad', 0, 0, 16, 16, ang, false);
    place('roof_elevator_overrun', 4.2, 4.2);
    place('roof_antenna', 3, 3, true);
    return kit;
  }
  // hotels and tall apartments: a pool deck, loungers, garden planters
  if ((b.type === 'hotel' || (b.type === 'apartment' && mid)) && f.w > 16 && f.h > 12 && roll < 0.55) {
    const pw = Math.min(10, f.w * 0.45), ph = Math.min(5, f.h * 0.3);
    const u = (rand() - 0.5) * (f.w - pw - 4) * 0.6, v = (rand() - 0.5) * (f.h - ph - 4) * 0.6;
    if (fits(u, v, pw + 3, ph + 3, 0.3)) {
      kit.pool = { u, v, w: pw, h: ph };
      taken.push({ u, v, w: pw + 3, h: ph + 3 });
      // the loungers along the long side, then planters round about
      const lv = v + ph / 2 + 3.2;
      if (fits(u, lv, 6.2, 3)) add1('roof_pool_set', u, lv, 6.2, 3, ang, true);
      for (let k = 0; k < 1 + Math.floor(rand() * 3); k++) place('roof_garden', 4.2, 4.2, true);
    }
  }
  /**
   * A row of n items along the long axis at v, a fixed step apart, as a cluster round a middle
   * point (slots nearest the middle first). Returns the u range used, or null.
   */
  const row = (sp: string, w: number, h: number, n: number, v: number, step: number, mid: number, shadow = true): [number, number] | null => {
    const slots: number[] = [];
    for (let t = -f.w / 2 + w / 2 + 0.7; t <= f.w / 2 - w / 2 - 0.7; t += step) slots.push(t);
    slots.sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid));
    let k = 0, u0 = Infinity, u1 = -Infinity;
    for (const t of slots) {
      if (k >= n) break;
      if (!fits(t, v, w, h)) continue;
      add1(sp, t, v, w, h, ang, shadow);
      u0 = Math.min(u0, t - w / 2);
      u1 = Math.max(u1, t + w / 2);
      k++;
    }
    return k ? [u0, u1] : null;
  };
  const house = b.type === 'house';
  // the AC units from the floor plan sit along one long edge: the rest of the plant goes on the other
  const acSide = taken.length ? Math.sign(taken.reduce((t, o) => t + o.v, 0)) || 1 : rand() < 0.5 ? 1 : -1;
  const edgeV = (h: number, side: number) => side * (f.h / 2 - 0.7 - h / 2 - 0.5);
  const midU = (rand() - 0.5) * f.w * 0.3;

  // the stair and lift core: one box in the middle of mid- and high-rise roofs
  let hatch = !house;
  if (b.floors >= 6 && !house && f.w > 14 && f.h > 10) {
    const cw = Math.min(16, Math.max(5, f.w * (0.2 + rand() * 0.1))), ch = Math.min(10, Math.max(4, f.h * (0.24 + rand() * 0.08)));
    for (const u of [0, f.w * 0.12, -f.w * 0.12, f.w * 0.22, -f.w * 0.22])
      if (fits(u, 0, cw, ch, 1.4, 1.2)) {
        kit.core = { u, v: 0, w: cw, h: ch };
        taken.push({ u, v: 0, w: cw + 1, h: ch + 1 });
        hatch = false;
        // the lift overrun and the mast stand on the core
        if (b.floors >= 8 && cw > 7) items.push({ sp: 'roof_elevator_overrun', p: at(u + cw / 2 - 2.6, 0), rot: ang, size: 4.2, shadow: true });
        if (b.floors >= 25 && cw > 9) items.push({ sp: 'roof_antenna', p: at(u - cw / 2 + 2, 0), rot: ang, size: 3, shadow: true });
        break;
      }
  }
  if (!kit.core && b.floors >= 4 && !house) hatch = !place('roof_stair_bulkhead', 4.2, 4.2);

  // HVAC packages in a row along the free long edge, fans in a row just inside them
  let plant: [number, number] | null = null;
  let plantV = 0;
  if (!house) {
    const n = area > 300 ? Math.min(5, 1 + Math.floor(area / 400)) : area > 120 && rand() < 0.6 ? 1 : 0;
    for (const side of [-acSide, acSide]) {
      if (!n || plant) break;
      plantV = edgeV(1.8, side);
      plant = row('roof_hvac_large', 3.2, 1.8, n, plantV, 4, midU);
    }
    if (plant && area > 600 && rand() < 0.5) row('roof_hvac_row', 6.2, 1.5, 1, plantV - Math.sign(plantV) * 2.4, 7, midU);
    if ((b.type === 'office' || b.type === 'hotel' || b.type === 'mall' || b.type === 'clinic') && area > 700 && rand() < 0.6)
      row('roof_cooling_tower', 4.2, 4.2, 1, edgeV(4.2, Math.sign(plantV) || 1), 5, plant ? plant[1] + 3 : midU);
    const fans = Math.min(5, 1 + Math.floor(area / 250));
    const fanV = plant ? plantV - Math.sign(plantV) * (1.8 / 2 + 1.6) : edgeV(1.1, -acSide);
    row('roof_exhaust_fan', 1.1, 1.1, fans, fanV, 2.2, midU);
  }

  // solar on warehouses, big shops and some flat-roofed houses; skylights in rows on the others
  if ((BIG_BOX.has(b.type) && area > 250 && rand() < 0.5) || (house && rand() < 0.3)) {
    const rows = Math.min(4, Math.floor((f.h * 0.7) / 2.6)), cols = Math.min(house ? 2 : 4, Math.floor((f.w * 0.7) / 4.4));
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < cols; j++) {
        const u = (j - (cols - 1) / 2) * 4.4, v = (i - (rows - 1) / 2) * 2.6;
        if (fits(u, v, 4.2, 2.1, 0.5, 0.2)) add1('roof_solar_block', u, v, 4.2, 2.1, ang, false);
      }
  } else if ((BIG_BOX.has(b.type) || SHOPS.has(b.type)) && area > 200 && !kit.core) {
    // a grid in the middle band, clear of the plant rows along the edges
    const band = Math.max(0, f.h / 2 - 4.2);
    const nr = Math.max(1, Math.min(4, Math.floor((band * 2) / 5) + 1)), nc = Math.max(1, Math.min(5, Math.floor((f.w - 4) / 8.4)));
    let left = Math.min(14, 1 + Math.floor(area / 160));
    for (let i = 0; i < nr && left > 0; i++)
      for (let j = 0; j < nc && left > 0; j++) {
        const u = (j - (nc - 1) / 2) * 8.4, v = nr > 1 ? -band + (i * 2 * band) / (nr - 1) : 0;
        if (fits(u, v, 6.2, 1.5, 0.7, 0.6)) {
          add1('roof_skylight_row', u, v, 6.2, 1.5, ang, false);
          left--;
        }
      }
  }

  // vents and the hatch
  for (let k = 0; k < (area > 200 ? 2 : 1); k++) place('roof_vent_cluster', 1.6, 1.6, false, 8, rand() * 6);
  let hatchAt: [number, number] | null = null;
  if (hatch) {
    // near the plant if there is any
    const hv = plant ? plantV - Math.sign(plantV) * 4.2 : 0;
    const hu = plant ? (plant[0] + plant[1]) / 2 : 0;
    for (const [du, dv] of [[0, 0], [3, 0], [-3, 0], [0, -Math.sign(hv) * 2], [6, 0], [-6, 0]])
      if (fits(hu + du, hv + dv, 1.6, 1.6)) {
        add1('roof_hatch', hu + du, hv + dv, 1.6, 1.6, ang, false);
        hatchAt = [hu + du, hv + dv];
        break;
      }
    if (!hatchAt) place('roof_hatch', 1.6, 1.6, false, 8);
  }

  // walkway pads: along the front of the plant row, and from the core or hatch out to it
  if (plant && f.h > 9) {
    const s = Math.sign(plantV);
    const padV = plantV - s * (1.8 / 2 + 0.75);
    kit.pads.push({ u: (plant[0] + plant[1]) / 2, v: padV, w: plant[1] - plant[0] + 1, h: 0.9 });
    const from = kit.core ? [kit.core.u, s * (kit.core.h / 2)] : hatchAt ? [hatchAt[0], hatchAt[1] + s * 0.8] : null;
    if (from) {
      const pu = Math.min(Math.max(from[0], plant[0] + 0.5), plant[1] - 0.5);
      const v0 = from[1], v1 = padV - s * 0.45;
      if ((v1 - v0) * s > 0.5) kit.pads.push({ u: pu, v: (v0 + v1) / 2, w: 0.9, h: Math.abs(v1 - v0) });
    }
  }

  // odd shapes where nothing found room: a vent or two hugging the middle
  if (!items.length && !kit.pool && !house)
    for (const [u, v] of [[0, 0], [f.w * 0.2, 0], [-f.w * 0.2, 0], [0, f.h * 0.2], [0, -f.h * 0.2]])
      if (fits(u, v, 1.6, 1.6, 0.2, 0)) {
        add1('roof_vent_cluster', u, v, 1.6, 1.6, ang, false);
        if (items.length >= 2) break;
      }
  return kit;
}
