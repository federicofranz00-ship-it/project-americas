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

export interface RoofKit {
  items: RoofItem[];
  /** a rooftop pool (in the roof's own axes, centre and size), drawn by views.ts */
  pool?: { u: number; v: number; w: number; h: number };
}

const SHOPS = new Set<BuildingType>(['store', 'mall', 'minimarket', 'electronics', 'pharmacy', 'gas_store', 'gunshop', 'jewelry', 'bank', 'restaurant', 'fastfood', 'bar', 'nightclub', 'laundromat', 'barber', 'clinic', 'gym']);
const BIG_BOX = new Set<BuildingType>(['warehouse', 'workshop', 'garage', 'mall', 'store', 'electronics']);

/** The roof kit of one building (empty for pitched tile roofs and art roofs). */
export function roofKit(b: Building, units: Vec[] = []): RoofKit {
  const mat = roofMaterial(b);
  if (mat === 'terracotta' || b.roofSprite) return { items: [] };
  const rand = rng(hashStr(b.id) ^ 0x51f15e);
  const f = frame(b.poly);
  const ang = Math.atan2(f.ax[1], f.ax[0]);
  const at = (u: number, v: number): Vec => add(f.c, add(mul(f.ax, u), mul(f.ay, v)));
  const area = f.w * f.h;
  const items: RoofItem[] = [];
  const taken: { p: Vec; r: number }[] = units.map((p) => ({ p, r: 1 }));
  /** Inside the roof, a margin from its edge, clear of everything placed. */
  const fits = (u: number, v: number, w: number, h: number, m = 0.7) => {
    const c = at(u, v);
    const r = Math.hypot(w, h) / 2;
    for (const [du, dv] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]])
      if (!pointInPoly(at(u + du * (w / 2 + m), v + dv * (h / 2 + m)), b.poly)) return false;
    return taken.every((o) => dist(o.p, c) > o.r + r * 0.85);
  };
  const add1 = (sp: string, u: number, v: number, w: number, h: number, rot: number, shadow: boolean) => {
    const p = at(u, v);
    items.push({ sp, p, rot, size: Math.max(w, h), shadow });
    taken.push({ p, r: Math.hypot(w, h) / 2 });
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
  const kit: RoofKit = { items };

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
      taken.push({ p: at(u, v), r: Math.hypot(pw + 3, ph + 3) / 2 });
      // the loungers along the long side, then planters round about
      const lv = v + ph / 2 + 3.2;
      if (fits(u, lv, 6.2, 3)) add1('roof_pool_set', u, lv, 6.2, 3, ang, true);
      for (let k = 0; k < 1 + Math.floor(rand() * 3); k++) place('roof_garden', 4.2, 4.2, true);
    }
  }
  // stairs and lifts up to the roof
  let hatch = true;
  if (b.floors >= 4 && b.type !== 'house') hatch = !place('roof_stair_bulkhead', 4.2, 4.2);
  if (b.floors >= 8) place('roof_elevator_overrun', 4.2, 4.2);
  if (b.floors >= 25) place('roof_antenna', 3, 3);
  // cooling towers on big offices and hotels
  if ((b.type === 'office' || b.type === 'hotel' || b.type === 'mall' || b.type === 'clinic') && area > 700 && rand() < 0.6) place('roof_cooling_tower', 4.2, 4.2);
  // solar on warehouses, big shops and some flat-roofed houses; skylights on the others
  if ((BIG_BOX.has(b.type) && area > 250 && rand() < 0.5) || (b.type === 'house' && rand() < 0.3)) {
    const rows = Math.min(4, Math.floor((f.h * 0.7) / 2.6)), cols = Math.min(b.type === 'house' ? 2 : 4, Math.floor((f.w * 0.7) / 4.4));
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < cols; j++) {
        const u = (j - (cols - 1) / 2) * 4.4, v = (i - (rows - 1) / 2) * 2.6 + (rand() < 0.5 ? 0 : 0.01);
        if (fits(u, v, 4.2, 2.1, 0.5)) add1('roof_solar_block', u, v, 4.2, 2.1, ang, false);
      }
  } else if ((BIG_BOX.has(b.type) || SHOPS.has(b.type)) && area > 200 && mat !== 'glass') {
    for (let k = 0; k < 1 + Math.floor(rand() * Math.min(4, area / 250)); k++) place('roof_skylight_row', 6.2, 1.5, false);
  }
  // HVAC: packages on the bigger roofs, a row of condensers on the biggest
  if (b.type !== 'house') {
    const n = area > 300 ? Math.min(4, 1 + Math.floor(area / 500)) : area > 120 && rand() < 0.6 ? 1 : 0;
    for (let k = 0; k < n; k++) place('roof_hvac_large', 3.2, 1.8);
    if (area > 600 && rand() < 0.5) place('roof_hvac_row', 6.2, 1.5);
  }
  // fans, vents and the hatch
  if (b.type !== 'house') for (let k = 0; k < Math.min(5, 1 + Math.floor(area / 250)); k++) place('roof_exhaust_fan', 1.1, 1.1, true, 8, rand() * 6);
  for (let k = 0; k < (area > 200 ? 2 : 1); k++) place('roof_vent_cluster', 1.6, 1.6, false, 8, rand() * 6);
  if (hatch && b.type !== 'house') place('roof_hatch', 1.6, 1.6, false, 8);
  // odd shapes where nothing found room: a vent or two hugging the middle
  if (!items.length && !kit.pool && b.type !== 'house')
    for (const [u, v] of [[0, 0], [f.w * 0.2, 0], [-f.w * 0.2, 0], [0, f.h * 0.2], [0, -f.h * 0.2]])
      if (fits(u, v, 1.6, 1.6, 0.2)) {
        add1('roof_vent_cluster', u, v, 1.6, 1.6, ang, false);
        if (items.length >= 2) break;
      }
  return kit;
}
