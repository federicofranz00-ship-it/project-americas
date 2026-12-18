/**
 * Each building's own interior look, shared by the 2D and 3D renderers: the floor variant of each
 * material, the plaster colour of its walls, its upholstery colour and the colour of its lights.
 */
import type { Building } from '../map/types';
import type { FloorMat } from './plan';
import { hashStr, rng } from '../map/geom';

/** Floor variants (`tex_floor_<mat>_<variant>` in 2D), plaster, fabric and light colours. */
export interface Style {
  floor: Partial<Record<FloorMat, string>>;
  wall: number;
  fabric: number;
  light: number;
  lightA: number;
  seed: number;
}
export const FLOOR_VARIANTS: Record<FloorMat, string[]> = {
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
export const FABRICS = [0x8fa3c4, 0xc49a86, 0x9ab88f, 0xe2d4b4, 0x8a8a96, 0xbc94b0, 0x7fb0bc, 0xe8c27a, 0xffffff, 0xffffff];

export function styleOf(b: Building): Style {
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

