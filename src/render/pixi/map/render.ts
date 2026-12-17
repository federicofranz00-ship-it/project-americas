import { Container, Graphics, Matrix, RenderTexture, Sprite, type Renderer } from 'pixi.js';
import type { MapGeometry, Shape } from '../../../map/build';
import { shapeBox, wreckShapes } from '../../../map/build';
import { broken, type Panel } from '../../../map/panels';
import { clipRect, centroid } from '../../../map/geom';
import type { MapArt } from './art';
import { wearPatches, WearField, type WearDraw } from './groundwear';
import { pointInPoly } from '../../../map/geom';
import { awningView, buildingView, propView } from './views';
import type { Building, Prop } from '../../../map/types';

/** Ground materials: a flat colour, optionally a tiling texture (tile size in meters). */
interface Mat {
  color: number;
  alpha?: number;
  tex?: string;
  tile?: number;
  tint?: number;
  /** Texture opacity over the flat colour (softens busy textures). */
  texAlpha?: number;
}

export const MATS: Record<string, Mat> = {
  grass: { color: 0x6b8f42, tex: 'tex_grass', tile: 8 },
  dirt: { color: 0x8f7a58, tex: 'tex_dirt', tile: 8 },
  concrete: { color: 0xb3ada2, tex: 'tex_concrete', tile: 10, tint: 0xdcd6cb },
  plaza: { color: 0xcdbfa6, tex: 'tex_plaza', tile: 4 },
  parking: { color: 0x3e3e42, tex: 'tex_asphalt', tile: 6, tint: 0xd8d8d8 },
  sand: { color: 0xe2cf9c, tex: 'tex_sand', tile: 8 },
  water: { color: 0x2b86a8, tex: 'tex_water', tile: 8 },
  asphalt: { color: 0x38383d, tex: 'tex_asphalt', tile: 6 },
  alley: { color: 0x403d3b, tex: 'tex_asphalt', tile: 6, tint: 0xbfb6ad },
  sidewalk: { color: 0xc8c2b5, tex: 'tex_sidewalk', tile: 4 },
  curb: { color: 0xe1ddd3 },
  mark_white: { color: 0xf3f1ea, alpha: 0.9 },
  mark_yellow: { color: 0xf1c33c, alpha: 0.9 },
  shadow: { color: 0x0b0d14, alpha: 0.3 },
  barrier: { color: 0xc9c4b8 },
  fence: { color: 0xb99368 },
  fence_post: { color: 0x7d5c3a },
  chainlink: { color: 0x9aa1a8, alpha: 0.85 },
  hedge_base: { color: 0x2d4a22 },
  hedge: { color: 0x47702f, tex: 'tex_grass', tile: 3, texAlpha: 0.5 },
  wall: { color: 0xa59c8c },
  marsh: { color: 0x5f7448, tex: 'tex_marsh', tile: 10 },
  mangrove: { color: 0x3b5a33, tex: 'tex_marsh', tile: 8, texAlpha: 0.6 },
  crops: { color: 0x8c9f50, tex: 'tex_crops', tile: 10 },
  shallows: { color: 0x3197b3, tex: 'tex_water', tile: 8, texAlpha: 0.5 },
  shoal: { color: 0x4fb0c0, tex: 'tex_water', tile: 8, texAlpha: 0.35 },
  pool: { color: 0x4fc3d9, tex: 'tex_pool', tile: 3 },
  lake: { color: 0x2f6f7a, tex: 'tex_water', tile: 10, tint: 0x8fae9f },
  pavers: { color: 0xb36b4f, tex: 'tex_pavers', tile: 6 },
  gravel: { color: 0xaaa497, tex: 'tex_gravel', tile: 8 },
  slab: { color: 0xa9a59b, tex: 'tex_slab', tile: 12 },
  asphalt_old: { color: 0x4a4a4c, tex: 'tex_asphalt_old', tile: 10 },
  boardwalk: { color: 0x9c8a70, tex: 'tex_boardwalk', tile: 6 },
  wetsand: { color: 0xd8c491, tex: 'tex_wetsand', tile: 8, texAlpha: 0.85 },
  foam: { color: 0xf4f8f5, alpha: 0.6 },
  // garden and yard surfaces
  travertine: { color: 0xe6d9bf, tex: 'tex_travertine', tile: 4 },
  dune: { color: 0xd9c99a, tex: 'tex_dune', tile: 6 },
  riprap: { color: 0x8a8478, tex: 'tex_riprap', tile: 6 },
  boat_ramp: { color: 0xa8a49a, tex: 'tex_boat_ramp', tile: 4 },
  brick: { color: 0x9a5a42, tex: 'tex_brick_drive', tile: 4 },
  paver_drive: { color: 0x9c958a, tex: 'tex_paver_drive', tile: 4 },
  cobble: { color: 0x8f8a80, tex: 'tex_cobble', tile: 4 },
  terracotta: { color: 0xc97a52, tex: 'tex_terracotta_tile', tile: 4 },
  mulch: { color: 0x5a3a28, tex: 'tex_mulch', tile: 4 },
  flowerbed: { color: 0x4f6a35, tex: 'tex_flowerbed', tile: 4 },
  lawn: { color: 0x6b9a3f, tex: 'tex_lawn_stripe', tile: 8 },
  lawn_dry: { color: 0x9a9a5a, tex: 'tex_lawn_dry', tile: 8 },
  groundcover: { color: 0x3c5a2c, tex: 'tex_groundcover', tile: 6 },
  deck: { color: 0x9a7a5a, tex: 'tex_deck_wood', tile: 4 },
  // strips along lines (walls, hedges, fences, edges): flat colour until the art loads
  s_hedge_box: { color: 0x47702f, tex: 'edge_hedge_box' },
  s_hedge_ficus: { color: 0x2f5426, tex: 'edge_hedge_ficus' },
  s_hedge_flower: { color: 0x4f6f32, tex: 'edge_hedge_flower' },
  s_wall_stucco: { color: 0xe9e4d8, tex: 'edge_wall_stucco' },
  s_wall_peach: { color: 0xf1cdb0, tex: 'edge_wall_stucco', tint: 0xffd6b8 },
  s_wall_mint: { color: 0xc9e8d6, tex: 'edge_wall_stucco', tint: 0xd2f0de },
  s_wall_sky: { color: 0xc9e0ef, tex: 'edge_wall_stucco', tint: 0xd0e6f5 },
  s_wall_coral: { color: 0xc9b089, tex: 'edge_wall_coral' },
  s_fence_wood: { color: 0xb99368, tex: 'edge_fence_wood' },
  s_fence_pool: { color: 0x2a2c30, tex: 'edge_fence_alu' },
  s_chainlink: { color: 0x9aa1a8, tex: 'edge_chainlink' },
  e_coping: { color: 0xe8dcc2, tex: 'edge_coping' },
  e_seawall: { color: 0xc9c6bd, tex: 'edge_seawall' },
  e_riprap: { color: 0x8a8478, tex: 'edge_riprap' },
  e_wrack: { color: 0x6a5a3a, tex: 'edge_wrack' },
  e_parapet: { color: 0xc9c6bd, tex: 'edge_parapet' },
  e_dune_fence: { color: 0x8a7a60, tex: 'edge_dune_fence' },
  e_dock: { color: 0x9a8a70, tex: 'edge_dock_plank' },
  e_beach_mat: { color: 0xd8c8a0, tex: 'edge_beach_mat' },
  e_bumpers: { color: 0x2a2a2a, tex: 'edge_dock_bumpers' },
  e_lights: { color: 0xffe9b0, tex: 'edge_string_lights' },
  e_canopy: { color: 0xc4c8cc, tex: 'edge_canopy_parking' },
  e_pipes: { color: 0x9a9890, tex: 'edge_pipe_rack' },
  e_track: { color: 0xa08a64, tex: 'edge_dirt_track' },
  e_ditch: { color: 0x4f6a3e, tex: 'edge_ditch' },
  e_hedgerow: { color: 0x34502a, tex: 'edge_hedgerow' },
  e_boardwalk: { color: 0x8f8576, tex: 'edge_boardwalk_marsh' },
  marsh_open: { color: 0x8f8d62, tex: 'tex_marsh_open', tile: 12 },
  hammock: { color: 0x3c5a2c, tex: 'tex_groundcover', tile: 6 },
  sugarcane: { color: 0x6f9a3e, tex: 'tex_sugarcane', tile: 12 },
  citrus: { color: 0x4f7a34, tex: 'tex_citrus_rows', tile: 16 },
  tomato: { color: 0x4a5a3a, tex: 'tex_tomato_rows', tile: 8 },
  pasture: { color: 0x8aa050, tex: 'tex_pasture', tile: 12 },
  fallow: { color: 0x6e5a40, tex: 'tex_fallow', tile: 10 },
  reef: { color: 0x3fb8c0, tex: 'tex_reef', tile: 24, alpha: 0.75 },
  e_bed: { color: 0x4a5a32, tex: 'edge_bed_strip' },
  e_edging: { color: 0xa85a3e, tex: 'edge_edging' },
  e_curb: { color: 0xcfc9bd, tex: 'edge_curb' },
};

/**
 * Ground materials whose texture is blended with its variants (repeating every BLEND_REPS tiles
 * instead of every tile), and those that get the large wear layer on top (city overhaul Phase 1).
 */
const BLENDED = new Set(['asphalt', 'alley', 'parking', 'sidewalk', 'concrete', 'grass', 'lawn']);
const BLEND_REPS = 4;
const WORN = new Set(['asphalt', 'alley', 'parking', 'sidewalk', 'concrete', 'plaza', 'grass', 'lawn', 'lawn_dry', 'dirt', 'gravel', 'slab', 'asphalt_old', 'pavers', 'paver_drive', 'brick', 'cobble', 'travertine', 'pasture', 'fallow']);
/** Size of the wear layer's repeat, m. */
const WEAR_TILE = 72;

/** Bake chunks are CHUNK meters square, rendered at one of these pixel-per-meter levels. */
const CHUNK = 16;
const LEVELS = [16, 32, 64];
const MAX_CACHED = 64;
const BAKES_PER_FRAME = 3;
/** Shapes are indexed in coarse cells (a multiple of CHUNK) and filtered by bbox when baking. */
const INDEX = 128;

interface GroundChunk {
  key: string;
  sprite: Sprite | null;
  rt: RenderTexture | null;
  level: number;
  used: number;
}

/** Draw order of the elevated deck plane among the objects (above ground cars and people). */
import { Z_DECK } from '../../layers';
export { Z_DECK };

/**
 * Bakes the map's ground shapes (roads, sidewalks, markings, lots, shadows) into chunk textures
 * around the camera, and the elevated decks into a second set drawn above ground-level objects;
 * streams buildings and props in and out by cell.
 */
export class MapRenderer {
  readonly ground = new Container();
  /** The deck plane (lives in the object layer). */
  readonly deck = new Container();
  private planes: ChunkPlane[];
  private objects: ObjectStreamer;

  constructor(renderer: Renderer, geo: MapGeometry, art: MapArt, objectLayer: Container) {
    this.planes = [
      new ChunkPlane(renderer, geo.shapes.filter((s) => !s.deck), art, this.ground, false, new WearField(geo)),
      new ChunkPlane(renderer, geo.shapes.filter((s) => s.deck), art, this.deck, true),
    ];
    this.deck.zIndex = Z_DECK;
    this.deck.label = 'deck';
    objectLayer.addChild(this.deck);
    this.objects = new ObjectStreamer(geo, art, objectLayer);
  }

  /** Call every frame with the visible rectangle (m) and the on-screen pixels per meter. */
  update(view: { x0: number; y0: number; x1: number; y1: number }, screenPPM: number): void {
    for (const p of this.planes) p.update(view, screenPPM);
    this.objects.update(view);
  }

  /** A stretch of fence or hedge was flattened: drop it from the ground and lay its wreck there. */
  breakPanel(p: Panel, fall: number): void {
    const wreck = wreckShapes(p, fall);
    const plane = this.planes[0];
    plane.add(wreck);
    const xs = [...p.pts, ...wreck.flatMap((s) => s.pts)].map((q) => q[0]), ys = [...p.pts, ...wreck.flatMap((s) => s.pts)].map((q) => q[1]);
    plane.refresh(Math.min(...xs) - 2, Math.min(...ys) - 2, Math.max(...xs) + 2, Math.max(...ys) + 2);
  }

  /** Redraw a prop (it was knocked over). */
  redrawProp(p: Prop): void {
    this.objects.redraw(p);
  }

  /** The live roof view of a building, if it is streamed in. */
  buildingView(id: string): Container | undefined {
    return this.objects.buildingViews.get(id);
  }

  get stats(): { chunks: number; objects: number } {
    return { chunks: this.planes.reduce((n, p) => n + p.size, 0), objects: this.objects.live };
  }
}

class ChunkPlane {
  private index = new Map<string, number[]>();
  private chunks = new Map<string, GroundChunk>();
  private frame = 0;
  /** Wear patches of the layer being drawn. */
  private pending: WearDraw[] = [];

  constructor(
    private renderer: Renderer,
    private shapes: Shape[],
    private art: MapArt,
    private layer: Container,
    /** Skip chunks with nothing in them (the deck covers little of the map). */
    private sparse: boolean,
    /** Ground wear hot spots (the ground plane only). */
    private wear?: WearField,
  ) {
    shapes.forEach((s, i) => this.indexShape(s, i));
  }

  /** Adds shapes after the start (a wrecked fence); `refresh` the area to show them. */
  add(list: Shape[]): void {
    for (const s of list) {
      this.shapes.push(s);
      this.indexShape(s, this.shapes.length - 1);
    }
  }

  /** Re-bakes the cached chunks touching this box (something on the ground changed). */
  refresh(x0: number, y0: number, x1: number, y1: number): void {
    for (let cx = Math.floor(x0 / CHUNK); cx <= Math.floor(x1 / CHUNK); cx++)
      for (let cy = Math.floor(y0 / CHUNK); cy <= Math.floor(y1 / CHUNK); cy++) {
        const c = this.chunks.get(`${cx},${cy}`);
        if (c?.rt) this.bake(c.key, cx, cy, c.level);
      }
  }

  private indexShape(s: Shape, i: number): void {
    {
      const b = shapeBox(s);
      for (let cx = Math.floor(b.x0 / INDEX); cx <= Math.floor(b.x1 / INDEX); cx++)
        for (let cy = Math.floor(b.y0 / INDEX); cy <= Math.floor(b.y1 / INDEX); cy++) {
          const k = `${cx},${cy}`;
          let l = this.index.get(k);
          if (!l) this.index.set(k, (l = []));
          l.push(i);
        }
    }
  }

  get size(): number {
    return this.chunks.size;
  }

  update(view: { x0: number; y0: number; x1: number; y1: number }, screenPPM: number): void {
    this.frame++;
    const level = LEVELS.find((l) => l >= screenPPM * 0.85) ?? LEVELS[LEVELS.length - 1];
    const cx0 = Math.floor(view.x0 / CHUNK) - 1, cx1 = Math.floor(view.x1 / CHUNK) + 1;
    const cy0 = Math.floor(view.y0 / CHUNK) - 1, cy1 = Math.floor(view.y1 / CHUNK) + 1;
    const ccx = (view.x0 + view.x1) / 2 / CHUNK, ccy = (view.y0 + view.y1) / 2 / CHUNK;
    const todo: { k: string; cx: number; cy: number; d: number; visible: boolean }[] = [];
    for (let cx = cx0; cx <= cx1; cx++)
      for (let cy = cy0; cy <= cy1; cy++) {
        const k = `${cx},${cy}`;
        const c = this.chunks.get(k);
        const visible = cx > cx0 && cx < cx1 && cy > cy0 && cy < cy1;
        if (c) {
          c.used = this.frame;
          if (c.sprite) c.sprite.visible = true;
          if (c.level === level || !c.sprite) continue;
        }
        todo.push({ k, cx, cy, d: Math.hypot(cx + 0.5 - ccx, cy + 0.5 - ccy), visible });
      }
    todo.sort((a, b) => Number(b.visible) - Number(a.visible) || a.d - b.d);
    // Visible chunks with no texture at all are baked first, regardless of the per-frame budget.
    let budget = BAKES_PER_FRAME;
    for (const t of todo) {
      const missing = !this.chunks.has(t.k);
      if (budget <= 0 && !(missing && t.visible)) break;
      if (this.bake(t.k, t.cx, t.cy, level)) budget--;
    }
    for (const c of this.chunks.values()) if (c.used !== this.frame && c.sprite) c.sprite.visible = false;
    if (this.chunks.size > MAX_CACHED * (this.sparse ? 4 : 1)) {
      const old = [...this.chunks.values()].filter((c) => c.used !== this.frame).sort((a, b) => a.used - b.used);
      for (const c of old.slice(0, this.chunks.size - MAX_CACHED)) this.drop(c);
    }
  }

  /** Bakes one chunk; false if it was empty (nothing to draw, no texture made). */
  private bake(k: string, cx: number, cy: number, level: number): boolean {
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const pad = 1 / level;
    const bx0 = x0 - pad, by0 = y0 - pad, bx1 = x0 + CHUNK + pad, by1 = y0 + CHUNK + pad;
    const list = (this.index.get(`${Math.floor(x0 / INDEX)},${Math.floor(y0 / INDEX)}`) ?? []).filter((i) => {
      const brk = this.shapes[i].brk;
      if (brk && broken.has(brk)) return false;
      const b = shapeBox(this.shapes[i]);
      return b.x1 > bx0 && b.x0 < bx1 && b.y1 > by0 && b.y0 < by1;
    });
    let c = this.chunks.get(k);
    if (!list.length && this.sparse) {
      if (!c) this.chunks.set(k, { key: k, sprite: null, rt: null, level, used: this.frame });
      return false;
    }
    const px = CHUNK * level;
    if (c && c.rt && c.rt.width !== px) {
      this.drop(c);
      c = undefined;
    }
    const g = new Graphics();
    // ground wear is held until its layer is drawn, then laid over it (still under markings and shadows),
    // skipping a patch where a later shape of that layer in another material covers its centre
    let layer: Shape[] = [];
    const flush = () => {
      for (const w of this.pending) {
        const k = layer.indexOf(w.shape);
        if (layer.some((o, j) => j > k && o.mat !== w.shape.mat && pointInPoly(w.c, o.pts))) continue;
        g.poly(w.poly.flat()).fill({ texture: w.tex, alpha: w.alpha, textureSpace: 'global', matrix: w.matrix });
      }
      this.pending = [];
      layer = [];
    };
    for (const i of list) {
      const s = this.shapes[i];
      if (layer.length && s.layer !== layer[0].layer) flush();
      this.drawShape(g, s, bx0, by0, bx1, by1);
      layer.push(s);
    }
    flush();
    const rt = c?.rt ?? RenderTexture.create({ width: px, height: px, antialias: true });
    this.renderer.render({
      container: g,
      target: rt,
      clear: true,
      clearColor: [0, 0, 0, 0],
      transform: new Matrix(level, 0, 0, level, -x0 * level, -y0 * level),
    });
    g.destroy({ context: true });
    if (!c || !c.sprite) {
      const sprite = new Sprite(rt);
      sprite.position.set(x0, y0);
      sprite.scale.set(1 / level);
      this.layer.addChild(sprite);
      c = { key: k, sprite, rt, level, used: this.frame };
      this.chunks.set(k, c);
    }
    c.level = level;
    c.used = this.frame;
    c.sprite!.visible = true;
    return true;
  }

  private drawShape(g: Graphics, s: Shape, x0: number, y0: number, x1: number, y1: number): void {
    const b = shapeBox(s);
    const pts = b.x0 >= x0 && b.y0 >= y0 && b.x1 <= x1 && b.y1 <= y1 ? s.pts : clipRect(s.pts, x0, y0, x1, y1);
    if (pts.length < 3) return;
    if (s.img) {
      // a painted lot template: the picture mapped onto the lot (its surface shows if the art is missing)
      const tex = this.art.lot(s.img.name);
      if (tex) {
        const [ax, ay, bx, by, ox, oy] = s.img.m;
        const kx = s.img.size[0] / tex.width, ky = s.img.size[1] / tex.height;
        g.poly(pts.flat()).fill({ texture: tex, textureSpace: 'global', matrix: new Matrix(ax * kx, ay * kx, bx * ky, by * ky, ox, oy) });
        return;
      }
    }
    const m = MATS[s.mat] ?? { color: 0xff00ff };
    const blend = !s.uv && m.tex && BLENDED.has(s.mat);
    const tex = m.tex ? (blend ? this.art.blended(m.tex, BLEND_REPS) : this.art.texture(m.tex)) : undefined;
    g.poly(pts.flat());
    if (tex && s.uv) {
      // a strip: the texture's height spans the strip, repeating along the line
      const [ox, oy, tx, ty, w, s0] = s.uv;
      const k = w / tex.height, nx = -ty, ny = tx;
      g.fill({
        texture: tex,
        color: m.tint ?? 0xffffff,
        alpha: m.alpha ?? 1,
        textureSpace: 'global',
        matrix: new Matrix(tx * k, ty * k, nx * k, ny * k, ox - tx * s0 - nx * (w / 2), oy - ty * s0 - ny * (w / 2)),
      });
    } else if (tex) {
      const tile = (m.tile ?? 4) * (blend && tex !== this.art.texture(m.tex!) ? BLEND_REPS : 1);
      if (m.texAlpha !== undefined) {
        g.fill({ color: m.color, alpha: m.alpha ?? 1 });
        g.poly(pts.flat());
      }
      g.fill({
        texture: tex,
        color: m.tint ?? 0xffffff,
        alpha: (m.alpha ?? 1) * (m.texAlpha ?? 1),
        textureSpace: 'global',
        matrix: new Matrix().scale(tile / tex.width, tile / tex.height).rotate(s.rot ?? 0),
      });
      if (WORN.has(s.mat)) {
        const wear = this.art.wear('ground');
        g.poly(pts.flat()).fill({ texture: wear, textureSpace: 'global', matrix: new Matrix().scale(WEAR_TILE / wear.width, WEAR_TILE / wear.height) });
      }
      if (this.wear) wearPatches(this.pending, s, pts, x0, y0, x1, y1, (set) => this.art.wearPatches(set), this.wear);
    } else g.fill({ color: m.color, alpha: m.alpha ?? 1 });
  }

  private drop(c: GroundChunk): void {
    c.sprite?.destroy();
    c.rt?.destroy(true);
    this.chunks.delete(c.key);
  }
}

/** Creates building and prop views for cells near the camera and destroys them when far. */
class ObjectStreamer {
  private static CELL = 48;
  private cells = new Map<string, { buildings: Building[]; props: Prop[] }>();
  private live_ = new Map<string, Container[]>();
  private propViews = new Map<string, Container>();
  /** Live building views by building id (the interior system fades the roof). */
  readonly buildingViews = new Map<string, Container>();

  constructor(
    geo: MapGeometry,
    private art: MapArt,
    private layer: Container,
  ) {
    const C = ObjectStreamer.CELL;
    const cell = (x: number, y: number) => {
      const k = `${Math.floor(x / C)},${Math.floor(y / C)}`;
      let c = this.cells.get(k);
      if (!c) this.cells.set(k, (c = { buildings: [], props: [] }));
      return c;
    };
    for (const b of geo.data.buildings) {
      const [x, y] = centroid(b.poly);
      cell(x, y).buildings.push(b);
    }
    for (const p of [...geo.data.props, ...geo.decor]) cell(p.x, p.y).props.push(p);
  }

  redraw(p: Prop): void {
    const old = this.propViews.get(p.id);
    if (!old) return;
    const C = ObjectStreamer.CELL;
    const list = this.live_.get(`${Math.floor(p.x / C)},${Math.floor(p.y / C)}`);
    const v = propView(p, this.art);
    old.parent?.addChild(v);
    if (list) list[list.indexOf(old)] = v;
    this.propViews.set(p.id, v);
    v.on('destroyed', () => this.propViews.get(p.id) === v && this.propViews.delete(p.id));
    old.destroy({ children: true });
  }

  get live(): number {
    let n = 0;
    for (const l of this.live_.values()) n += l.length;
    return n;
  }

  update(view: { x0: number; y0: number; x1: number; y1: number }): void {
    const C = ObjectStreamer.CELL;
    const want = new Set<string>();
    for (let cx = Math.floor(view.x0 / C) - 1; cx <= Math.floor(view.x1 / C) + 1; cx++)
      for (let cy = Math.floor(view.y0 / C) - 1; cy <= Math.floor(view.y1 / C) + 1; cy++) want.add(`${cx},${cy}`);
    for (const k of want) {
      if (this.live_.has(k)) continue;
      const c = this.cells.get(k);
      const views: Container[] = [];
      if (c) {
        for (const b of c.buildings) {
          const v = buildingView(b, this.art);
          this.buildingViews.set(b.id, v);
          views.push(v);
          const aw = awningView(b);
          if (aw) views.push(aw);
        }
        // parked cars and moored boats are real vehicles (streamed by the vehicle manager)
        for (const p of c.props)
          if (p.type !== 'parked_car' && p.type !== 'boat') {
            const v = propView(p, this.art);
            views.push(v);
            this.propViews.set(p.id, v);
            v.on('destroyed', () => this.propViews.get(p.id) === v && this.propViews.delete(p.id));
          }
        for (const v of views) this.layer.addChild(v);
      }
      this.live_.set(k, views);
    }
    for (const [k, views] of this.live_) {
      if (want.has(k)) continue;
      for (const v of views) {
        if (v.label.startsWith('building:')) this.buildingViews.delete(v.label.slice(9));
        v.destroy({ children: true });
      }
      this.live_.delete(k);
    }
  }
}
