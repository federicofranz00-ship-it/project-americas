/**
 * Map data format (stored as JSON in public/maps/<name>.json, edited with /dev/editor).
 *
 * Coordinates are meters, x to the right, y DOWN (screen convention). Roads are splines between
 * nodes; everything else (junction shapes, sidewalks, curbs, crosswalks, markings, the lane graph,
 * traffic lights) is generated from this data by src/map/build.ts.
 */

export type Vec = [number, number];

export interface MapData {
  version: 1;
  name: string;
  /** World rectangle in meters. */
  bounds: { x0: number; y0: number; x1: number; y1: number };
  /** Ground surface outside lots, roads and buildings. */
  ground: Surface;
  spawn: { x: number; y: number };
  /** Neighbourhood names for the full map. */
  labels?: { name: string; x: number; y: number }[];
  nodes: MapNode[];
  roads: Road[];
  lots: Lot[];
  buildings: Building[];
  props: Prop[];
  /** Fences, walls and road barriers: solid lines (physics + a drawn line). */
  walls?: Wall[];
  /** Flat textured lines in the ground (coping, beds, edging, curbs). */
  edges?: Edge[];
}

export interface Wall {
  id: string;
  kind: 'fence' | 'wall' | 'barrier' | 'hedge' | 'chainlink';
  pts: Vec[];
  /**
   * Which look (drawn as a textured strip): hedges 'box' | 'ficus' | 'flower'; walls 'stucco' |
   * 'peach' | 'mint' | 'sky' | 'coral'; fences 'wood' | 'pool'. Missing: the kind's default.
   */
  style?: string;
}

/** A flat line drawn into the ground along `pts` (pool coping, garden beds, brick edging, curbs). Not solid. */
export interface Edge {
  kind: 'coping' | 'bed' | 'edging' | 'curb' | 'seawall' | 'riprap' | 'wrack' | 'parapet' | 'dune_fence' | 'dock' | 'beach_mat' | 'bumpers' | 'lights' | 'canopy' | 'pipes' | 'track' | 'ditch' | 'hedgerow' | 'boardwalk';
  pts: Vec[];
  /** Closed loop (back to the first point). */
  closed?: boolean;
  /** Width, meters (default by kind). */
  w?: number;
}

/**
 * Junction control. `auto` picks one from the roads meeting there: 4+ roads or an avenue get
 * traffic lights, 3-way junctions give the minor road a stop sign, 2 roads join freely.
 */
export type Control = 'auto' | 'signal' | 'stop' | 'allstop' | 'yield' | 'none' | 'roundabout';

export interface MapNode {
  id: string;
  x: number;
  y: number;
  control?: Control;
  /** Roundabout: outer radius of the circulating roadway (m). */
  radius?: number;
  /** 1 = on an elevated deck (highways). Roads between a level-1 and a level-0 node are ramps. */
  level?: 0 | 1;
}

export type RoadKind = 'street' | 'avenue' | 'alley' | 'coastal' | 'highway';

export interface Road {
  id: string;
  name?: string;
  kind: RoadKind;
  a: string;
  b: string;
  /** Extra spline control points between node a and node b (Catmull-Rom through all of them). */
  points?: Vec[];
  /** Lanes travelling a -> b (on the right-hand side of that direction). */
  lanesF: number;
  /** Lanes travelling b -> a. 0 makes the road one-way. */
  lanesB: number;
  laneWidth: number;
  /** Raised centre median width (m), 0 for none. */
  median?: number;
  /** Sidewalk width on each side (m), 0 for none (alleys). */
  sidewalk: number;
  /** Speed limit, km/h. */
  speed: number;
  /** Paint lane markings (default true except alleys). */
  markings?: boolean;
}

export type Surface =
  | 'grass'
  | 'dirt'
  | 'concrete'
  | 'plaza'
  | 'parking'
  | 'sand'
  | 'water'
  | 'asphalt'
  | 'marsh'
  | 'marsh_open'
  | 'hammock'
  | 'sugarcane'
  | 'citrus'
  | 'tomato'
  | 'pasture'
  | 'fallow'
  | 'reef'
  | 'mangrove'
  | 'crops'
  | 'shallows'
  | 'shoal'
  /** Clay brick pavers (plazas, shop-street patios). */
  | 'pavers'
  /** Crushed gravel (storage and contractor yards). */
  | 'gravel'
  /** Worn industrial concrete (truck yards). */
  | 'slab'
  /** Old cracked asphalt (service yards behind buildings). */
  | 'asphalt_old'
  /** Wooden beach boardwalk. */
  | 'boardwalk'
  /** Damp sand along the waterline. */
  | 'wetsand'
  /** Surf foam along a beach's waterline (drawn on the water). */
  | 'foam'
  // garden and yard surfaces (world detail, 2026-12)
  | 'travertine'
  | 'dune'
  | 'riprap'
  | 'boat_ramp'
  | 'brick'
  | 'paver_drive'
  | 'cobble'
  | 'terracotta'
  | 'mulch'
  | 'flowerbed'
  | 'lawn'
  | 'lawn_dry'
  | 'groundcover'
  | 'deck';

/**
 * `land` lots are dry land on a map whose ground is water (coast, islands); `water` lots are rivers,
 * canals, lakes and pools drawn over land. Water edges are solid (cars and people stop at them).
 */
export type LotKind = 'generic' | 'apron' | 'park' | 'parking' | 'gas_station' | 'beach' | 'sea' | 'plaza' | 'yard' | 'land' | 'water' | 'runway' | 'field' | 'golf' | 'container_yard';

export interface Lot {
  id: string;
  kind: LotKind;
  surface: Surface;
  poly: Vec[];
  /** Turns the surface texture (crop rows), radians. */
  rot?: number;
  /**
   * A painted lot template drawn over the lot (docs/lot-templates.md): its folder name, its
   * painted size (m) and the map from template metres to world, [ux.x, ux.y, uy.x, uy.y, o.x, o.y].
   */
  tpl?: { name: string; size: [number, number]; m: [number, number, number, number, number, number] };
  /** Low solid outlines painted into the template (pump islands, planters, fountain rims): physics only, not drawn. */
  solid?: Vec[][];
}

export type BuildingType =
  | 'house'
  | 'apartment'
  | 'store'
  | 'minimarket'
  | 'gunshop'
  | 'gas_store'
  | 'restaurant'
  | 'bar'
  | 'office'
  | 'warehouse'
  | 'garage'
  | 'motel'
  | 'workshop'
  | 'hotel'
  | 'police'
  | 'clinic'
  | 'jewelry'
  | 'mall'
  | 'fastfood'
  | 'bank'
  | 'pharmacy'
  | 'nightclub'
  | 'gym'
  | 'electronics'
  | 'laundromat'
  | 'barber';

/** glass: tower tops; pastel: painted seaside roofs (tinted per building). */
export type RoofMaterial = 'membrane' | 'tar' | 'terracotta' | 'metal' | 'gravel' | 'glass' | 'pastel';

export interface Entrance {
  /** Footprint edge index (edge i runs from poly[i] to poly[i+1]). */
  edge: number;
  /** Position along the edge, 0..1. */
  t: number;
  kind: 'front' | 'back' | 'service' | 'garage';
  /** Door width (m). */
  width?: number;
}

export interface Building {
  id: string;
  type: BuildingType;
  /** Footprint polygon, clockwise on screen (y down). */
  poly: Vec[];
  floors: number;
  entrances: Entrance[];
  roof?: RoofMaterial;
  /** Optional generated roof sprite id (stretched over the footprint), e.g. bld_minimarket_roof. */
  roofSprite?: string;
  /** Hand-made key building (interior authored by hand in Step 4). */
  key?: boolean;
  name?: string;
  /** Placed on its own plot (city overhaul Phase 2), squared to the plot's street. */
  plot?: boolean;
}

export type PropType =
  | 'palm'
  | 'tree'
  | 'bush'
  | 'bench'
  | 'bin'
  | 'hydrant'
  | 'streetlight'
  | 'traffic_light'
  | 'stop_sign'
  | 'bus_stop'
  | 'gas_pump'
  | 'gas_canopy'
  | 'parked_car'
  | 'ac_unit'
  /** Shipping container (w x h footprint, 12.2 x 2.44 by default). */
  | 'container'
  | 'road_closed'
  | 'lifeguard_tower'
  | 'umbrella'
  /** Swamp shrub (a tree with a different canopy). */
  | 'mangrove'
  // themed street, yard, industrial, farm and waterfront props
  | 'planter'
  | 'dumpster'
  | 'wheelie_bins'
  | 'bike_rack'
  | 'cafe_set'
  | 'food_truck'
  | 'pallets'
  | 'barrels'
  | 'crates'
  | 'hay_bale'
  | 'tractor'
  | 'lounger'
  | 'patio_set'
  | 'fountain'
  | 'shed'
  | 'tank'
  | 'boat'
  | 'forklift'
  /** Wooden utility pole; `node` links it to the next pole for the wires. */
  | 'power_pole'
  | 'mailbox'
  | 'trampoline'
  | 'parking_light'
  /** Flat ground marking (oil stain, crack, manhole, drain, puddle, leaves, skid, patch); `sp` names it. */
  | 'decal'
  /** Small street and yard extras drawn from a sprite; `sp` names it (tree_grate, awning, newsbox, bollard, trailer, water_tank, dish, towel, volleyball, beach_kiosk, beach_shower, crane). */
  | 'extra';

export interface Prop {
  id: string;
  type: PropType;
  x: number;
  y: number;
  /** Radians; 0 faces +x. */
  rot?: number;
  /** Species or sprite name for trees, bushes, decals and extras (e.g. 'royal_palm', 'oil'). */
  sp?: string;
  /** Footprint for sized props (canopy, parked car), meters. */
  w?: number;
  h?: number;
  /** Power poles: the next pole along the line (wires are drawn to it). */
  to?: Vec;
  /** Boats: which model is moored here. */
  variant?: string;
  /** Parked car spots: an empty bay (traffic may come and park in it). */
  vacant?: boolean;
}

export function emptyMap(name: string): MapData {
  return {
    version: 1,
    name,
    bounds: { x0: 0, y0: 0, x1: 500, y1: 500 },
    ground: 'grass',
    spawn: { x: 250, y: 250 },
    nodes: [],
    roads: [],
    lots: [],
    buildings: [],
    props: [],
  };
}
