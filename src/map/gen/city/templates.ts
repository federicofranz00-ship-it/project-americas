/**
 * Painted lot templates (city overhaul Phase 3, docs/lot-templates.md): a whole lot painted from
 * straight above, plus the data that puts real buildings, props and parked cars on it.
 * Template space is metres from the picture's top-left corner, x right, y down; the street
 * frontage is the bottom edge (a corner lot's second street is the left edge).
 */
import type { BuildingType, Vec } from '../../types';

export type TemplateKind =
  | 'gas'
  | 'stripmall'
  | 'plaza'
  | 'motel'
  | 'corner'
  | 'fastfood'
  | 'bank'
  | 'pharmacy'
  | 'minimart'
  | 'pad'
  | 'cardealer'
  | 'carwash'
  | 'nightclub'
  | 'hotel'
  | 'pocket'
  | 'hcourt'
  | 'cafe'
  | 'hsquare'
  | 'aptcourt'
  | 'villa'
  | 'townhouse'
  | 'truckcourt'
  | 'workyard'
  | 'junkyard'
  | 'tankfarm'
  | 'containeryard'
  | 'farmyard'
  | 'fruitstand'
  | 'rvpark'
  | 'reststop'
  | 'podium'
  | 'carpark';

export interface LotTemplate {
  /** Folder name under public/assets/lots/. */
  name: string;
  kind: TemplateKind;
  /** Painted size, m (width along the street, depth). */
  size: [number, number];
  /** How far each axis may stretch to fit (fractions). */
  stretch?: [number, number];
  /** The left edge fronts a second street. */
  corner?: boolean;
  /** May be drawn mirrored. */
  mirror?: boolean;
  /** Ground under the picture if the art is missing. */
  surface?: string;
  /** '*': the building type the generator was about to place (the small-shop pad). */
  buildings: { type: BuildingType | '*'; poly: Vec[]; floors: number; door?: Vec; name?: string }[];
  /** Low obstacles (pump islands, planters, fountain rims). */
  solid?: Vec[][];
  /** Fences the game draws (not painted in the picture), so a car can flatten them. */
  fences?: { kind: 'fence' | 'chainlink' | 'hedge'; style?: string; pts: Vec[] }[];
  /** Live props: type, x, y, turn (radians in template space: 0 = +x, pi/2 = +y), extra fields. */
  props?: [string, number, number, number, Record<string, unknown>?][];
  /** Share of stalls with a car in them (default 0.55). */
  fill?: number;
  /** Parking stalls: x, y, heading (template space). */
  parking?: [number, number, number][];
  trees?: ['palm' | 'tree', number, number][];
  lights?: [number, number][];
  /** Driveway mouths: x ranges along the frontage. */
  drives?: [number, number][];
}

/** World placement of a template: world = o + x * ux + y * uy (x, y in template metres). */
export interface TemplateFrame {
  o: Vec;
  ux: Vec;
  uy: Vec;
}

export const toWorld = (f: TemplateFrame, x: number, y: number): Vec => [f.o[0] + f.ux[0] * x + f.uy[0] * y, f.o[1] + f.ux[1] * x + f.uy[1] * y];

/** World angle of a template-space heading. */
export const angWorld = (f: TemplateFrame, a: number): number => {
  const c = Math.cos(a), s = Math.sin(a);
  const len = Math.hypot(f.ux[0], f.ux[1]) || 1, leny = Math.hypot(f.uy[0], f.uy[1]) || 1;
  const dx = (f.ux[0] / len) * c + (f.uy[0] / leny) * s, dy = (f.ux[1] / len) * c + (f.uy[1] / leny) * s;
  return Math.atan2(dy, dx);
};

/**
 * The frame for a lot whose street edge runs from `a` along unit `t` for `w` m, reaching `d` m
 * into the lot along unit `n`. The picture keeps its handedness unless `mirror`; `flip` picks the
 * other end of the frontage as the picture's left edge (that is a mirror image).
 */
export function frameFor(a: Vec, t: Vec, n: Vec, w: number, d: number, size: [number, number], flip: boolean): TemplateFrame {
  const sx = w / size[0], sy = d / size[1];
  // the picture's x axis runs along t or -t so that (x, y) keep the screen's handedness
  const handed = n[0] * t[1] - n[1] * t[0] > 0;
  const plus = handed !== flip;
  const xdir: Vec = plus ? t : [-t[0], -t[1]];
  const left: Vec = plus ? a : [a[0] + t[0] * w, a[1] + t[1] * w];
  // y = size[1] is the street edge; y grows toward the street, so the y axis is -n
  return {
    o: [left[0] + n[0] * d, left[1] + n[1] * d],
    ux: [xdir[0] * sx, xdir[1] * sx],
    uy: [-n[0] * sy, -n[1] * sy],
  };
}
