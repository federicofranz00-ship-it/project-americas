/**
 * Colours by name from the low-poly palette (assets/lowpoly/palette.json, docs/lowpoly-style.md).
 * Phase 3 colours vertices straight from the palette; the palette texture comes with the models.
 */
import * as THREE from 'three';
import index from '../../../assets/lowpoly/palette.index.json';

const cache = new Map<string, THREE.Color>();
const missing = new Set<string>();

/** A palette colour (magenta if the name is unknown, so a wrong lookup shows at once). */
export function pal(name: string): THREE.Color {
  let c = cache.get(name);
  if (!c) {
    const e = (index as Record<string, { hex: string }>)[name];
    if (!e && !missing.has(name)) {
      missing.add(name);
      console.warn('[3d] no palette colour', name);
    }
    c = new THREE.Color(e ? e.hex : '#ff00ff');
    cache.set(name, c);
  }
  return c;
}

/** Map ground materials (src/map/build.ts) to palette names. */
const GROUND: Record<string, string> = {
  water: 'water', brick: 'brick_paving', cobble: 'cobble', concrete: 'slab', grass: 'grass',
  groundcover: 'groundcover', paver_drive: 'pavers', pavers: 'pavers', plaza: 'plaza', pool: 'pool',
  terracotta: 'terracotta_tile', travertine: 'travertine', sidewalk: 'sidewalk', curb: 'curb',
  asphalt: 'asphalt', mark_white: 'mark_white', mark_yellow: 'mark_yellow', e_coping: 'trim_white',
  e_bed: 'mulch', e_edging: 'concrete', lawn: 'grass', sand: 'sand', dirt: 'dirt', gravel: 'gravel',
  parking: 'asphalt_light', alley: 'asphalt_light', slab: 'slab', barrier: 'concrete', e_bumpers: 'concrete',
  asphalt_old: 'asphalt_old', boardwalk: 'wood', e_boardwalk: 'wood', e_dock: 'wood_dark',
  citrus: 'leaf_dark', crops: 'grass_dark', sugarcane: 'leaf_light', tomato: 'leaf', fallow: 'dirt', pasture: 'lawn_dry',
  dune: 'sand', wetsand: 'wet_sand', foam: 'foam', lake: 'water', reef: 'water_deep', shallows: 'pool', shoal: 'wet_sand',
  marsh: 'grass_dark', marsh_open: 'mud', mangrove: 'leaf_dark', hammock: 'canvas_white',
  e_beach_mat: 'canvas_blue', e_canopy: 'canvas_white', e_curb: 'curb', e_ditch: 'mud', e_dune_fence: 'wood',
  e_hedgerow: 'hedge', e_lights: 'lamp_warm', e_parapet: 'concrete', e_pipes: 'metal', e_riprap: 'gravel',
  e_seawall: 'concrete_dark', e_track: 'gravel', e_wrack: 'mulch',
  s_fence_wood: 'wood', s_chainlink: 'metal', s_fence_pool: 'metal', s_wall_stucco: 'stucco_white',
};

const unknownGround = new Set<string>();

/** The colour of a ground shape's material. */
export function groundColor(mat: string): THREE.Color {
  const name = GROUND[mat];
  if (name) return pal(name);
  // standing walls: s_wall_<stucco colour>
  if (mat.startsWith('s_wall_')) return pal('stucco_' + mat.slice(7));
  // families by name
  if (/water|sea|lake|canal/.test(mat)) return pal('water');
  if (/wet/.test(mat)) return pal('wet_sand');
  if (/sand|beach/.test(mat)) return pal('sand');
  if (/grass|lawn|turf|field|crop|farm|park|golf/.test(mat)) return pal('grass');
  if (/hedge|bush|shrub|bed/.test(mat)) return pal('hedge');
  if (/dirt|mud|soil/.test(mat)) return pal('dirt');
  if (/gravel/.test(mat)) return pal('gravel');
  if (/asphalt|road|tarmac/.test(mat)) return pal('asphalt');
  if (/fence|chain|rail|wall/.test(mat)) return pal('metal_dark');
  if (/wood|deck|boardwalk|pier/.test(mat)) return pal('wood');
  if (/tile|paver|brick/.test(mat)) return pal('pavers');
  if (!unknownGround.has(mat)) {
    unknownGround.add(mat);
    console.warn('[3d] ground material not mapped, drawn as slab:', mat);
  }
  return pal('slab');
}
