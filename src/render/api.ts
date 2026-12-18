/**
 * What the game may ask of a renderer (docs/lowpoly-plan.md, phase 2). Gameplay code imports these
 * types and calls `game.gfx`; it never imports a renderer library. Today `src/render/pixi/` draws
 * it in 2D; the 3D renderer (phase 3) implements the same interface.
 *
 * Everything is in world metres, map coordinates (x east, y south), angles in radians.
 */
import type { Game } from '../game/Game';
import type { Rig } from './character';
import type { MapGeometry } from '../map/build';
import type { Panel } from '../map/panels';
import type { Building, Prop, Vec } from '../map/types';
import type { FloorPlan } from '../interior/plan';
import type { ItemType } from '../interior/furniture';
import type { VehicleModel } from '../vehicles/model';
import type { RigState } from '../vehicles/rigstate';

export type Color = number | string;

export interface FillStyle {
  color?: Color;
  alpha?: number;
}

export interface StrokeStyle {
  width?: number;
  color?: Color;
  alpha?: number;
  cap?: 'butt' | 'round' | 'square';
  join?: 'miter' | 'round' | 'bevel';
}

export interface Point2 {
  x: number;
  y: number;
}

/** A position or scale that can be read and set (`p.set(x, y)`, `p.x = ...`). */
export interface Vec2 {
  x: number;
  y: number;
  set(x?: number, y?: number): void;
}

/** Something drawn in the world: placed, turned, shown or hidden, and freed. */
export interface Drawable {
  position: Vec2;
  scale: Vec2;
  rotation: number;
  visible: boolean;
  alpha: number;
  /** Draw order within its layer (higher on top). */
  zIndex: number;
  /** A colour multiplied into everything drawn (0xffffff = none). */
  tint: Color;
  /** Unhook from the parent without freeing (it can be added again). */
  removeFromParent(): void;
  destroy(options?: { children?: boolean }): void;
  readonly destroyed: boolean;
}

/**
 * Flat shapes drawn on the ground plane, built up like a path and redrawn by `clear()`:
 * `pen.clear().circle(x, y, r).fill({ color, alpha })`. Used for markers, rings, aim lines,
 * tracers, debug views and the like; the 3D renderer lays them a few centimetres above the ground.
 */
export interface Pen extends Drawable {
  clear(): this;
  moveTo(x: number, y: number): this;
  lineTo(x: number, y: number): this;
  arc(x: number, y: number, radius: number, start: number, end: number, counterclockwise?: boolean): this;
  circle(x: number, y: number, radius: number): this;
  ellipse(x: number, y: number, rx: number, ry: number): this;
  rect(x: number, y: number, w: number, h: number): this;
  roundRect(x: number, y: number, w: number, h: number, radius?: number): this;
  poly(points: number[] | Point2[], close?: boolean): this;
  closePath(): this;
  fill(style?: Color | FillStyle): this;
  stroke(style?: StrokeStyle): this;
}

/** A group: its children move, turn, fade and hide with it. */
export interface Node extends Drawable {
  addChild<T extends Drawable>(...children: T[]): T;
  removeChild<T extends Drawable>(...children: T[]): T;
  readonly children: readonly Drawable[];
  /** Keep children ordered by `zIndex`. */
  sortableChildren: boolean;
}

/**
 * The world layers, bottom to top: `ground` (map, decals, markers on the ground), `object`
 * (people, cars, props, sorted by zIndex), `debug` (debug overlays).
 */
export type Layer = 'ground' | 'object' | 'debug';

export interface WorldRenderer {
  /** 'pixi' (2D) or 'three' (3D). */
  readonly name: string;
  /** A new pen, added to a layer or to a node. */
  pen(parent: Layer | Node): Pen;
  /** A new empty group, added to a layer or to a node (or to nothing yet). */
  node(parent?: Layer | Node): Node;
  /** Put an existing drawable into a layer. */
  add(layer: Layer, d: Drawable): void;
  /** Loads what drawing the map needs (textures...), alongside the map data. */
  prepare(base: string): Promise<void>;
  /** The drawn map for this geometry (after `prepare`). */
  mapView(geo: MapGeometry): MapView;
  /** Starts the renderer's own per-frame work (light, weather, show-only traffic in the sky...). */
  attach(game: Game): void;
  /** Once a frame, after the camera moved: `dt` is 0 while paused. */
  frame(dt: number): void;
  /** Where the camera looks: world point at the screen centre, screen pixels per metre, screen size. */
  setView(x: number, y: number, pxPerMetre: number, viewW: number, viewH: number): void;
  /** Draws the frame. */
  render(): void;
  /**
   * A person in the object layer: `view` is placed and turned by the game (renderSync), `rig`
   * animates the body. `look` is a part set ('hero', 'hoodie', 'suit'...), `pants` a colour.
   */
  character(look?: string, pants?: number): { view: Node; rig: Rig };
  /** Whether a part set can be drawn (for the clothes shop). */
  hasLook(look: string): boolean;
  /** The police helicopter (flies high: its shadow and searchlight land on the ground). */
  helicopter(): HeliView;
  /**
   * A car (or bike, boat...) in the object layer: `view` is placed by the game, `car` draws its
   * moving parts, lights and damage from the vehicle's RigState.
   */
  vehicle(model: VehicleModel, color: number): { view: Node; car: VehicleView };
  /** Particles (smoke, sparks, glass...) and ground marks (skids, stains). */
  readonly effects: Effects;
  /** The drawn half of a building's interior. */
  interior(b: Building): InteriorView;
}

/** A building's interior as drawn: floors, furniture, stairs, walls, lights, and the doors' looks. */
export interface InteriorView {
  /** In the building's local frame; the game adds overlays to it (store cameras...). */
  readonly node: Node;
  /** Draws a floor plan (a level, or the roof). */
  draw(plan: FloorPlan, level: number, onRoof: boolean): void;
  clear(): void;
  destroy(): void;
  /** The size a piece of furniture is drawn at; its collider matches it. */
  itemSize(type: ItemType): [number, number];
  /** A door leaf `len` long (placed and turned by the game, in world space). */
  doorLeaf(len: number, glass: boolean): Drawable;
  /** A roller garage door `len` long (placed by the game, in world space). */
  garageDoor(len: number): Drawable;
  setGarageOpen(d: Drawable, open: boolean): void;
  /** Fade and animate for this frame (k = how far inside the player is, 0..1). */
  show(k: number): void;
}

export interface VehicleView {
  /** Draws the moving parts, lights and damage. Called every frame after the view was placed. */
  update(s: RigState, dt: number): void;
  setColor(c: number): void;
  /** People seen through the glass. */
  setOccupants(list: { seat: Vec; hair: number; shirt: number }[]): void;
  /** The car is up on a deck: its headlight beams are drawn over the deck. */
  setRaised(up: boolean): void;
  /** Frees what the car view owns outside its node (light beams). */
  destroy(): void;
}

export type ParticleKind = 'smoke' | 'blacksmoke' | 'tiresmoke' | 'fire' | 'spark' | 'glass' | 'dust' | 'flash' | 'debris' | 'streak' | 'blood' | 'muzzle' | 'puff' | 'foam' | 'spray';

export interface Effects {
  /** `n` particles of a kind at (x, y) with velocity (vx, vy) in m/s. */
  emit(kind: ParticleKind, x: number, y: number, vx?: number, vy?: number, n?: number): void;
  /** Tyre mark from (x0, y0) to (x1, y1), `w` wide. */
  skidMark(x0: number, y0: number, x1: number, y1: number, w: number, alpha: number): void;
  /** A dark stain on the ground (blood, oil). */
  stain(x: number, y: number, r: number): void;
  /** A small scuff on the ground. */
  scuff(x: number, y: number): void;
  /** A burnt patch where something blew up. */
  scorch(x: number, y: number, r: number): void;
  update(dt: number): void;
  /** Live particles (for the stats). */
  readonly count: number;
}

export interface HeliView {
  /** Craft position and heading, rotor angle, the searchlight spot and its strength (0..1). */
  set(x: number, y: number, angle: number, rotor: number, light: readonly [number, number], lightAlpha: number): void;
  destroy(): void;
}

/** What Game needs from a renderer besides drawing the world. */
export interface GameRenderer extends WorldRenderer {
  init(mount: HTMLElement): Promise<void>;
  readonly canvas: HTMLCanvasElement;
  /** Screen size in CSS pixels. */
  readonly screen: { width: number; height: number };
  /** Short name for the stats panel (webgl, webgpu, three...). */
  readonly backend: string;
  /** A tilted (3D) view says where a screen point lands on the ground and what ground is in view; a flat view has none. */
  readonly projection?: Projection;
}

export interface Projection {
  screenToWorld(px: number, py: number): { x: number; y: number };
  /** The bounding box of the ground in view, grown by `margin` metres. */
  viewRect(margin: number): Rect;
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The drawn map: ground, buildings, props, decks. Streams itself around the view. */
export interface MapView {
  readonly stats: { chunks: number; objects: number };
  /** Called every frame with the visible world rectangle and the screen pixels per metre. */
  update(view: Rect, pxPerMetre: number): void;
  /** A fence, chain-link or hedge panel was knocked down (`fall` = direction it fell). */
  breakPanel(p: Panel, fall: number): void;
  /** A prop's look changed (knocked over). */
  redrawProp(p: Prop): void;
  /** Highway decks and bridges (faded when the player walks under them). */
  readonly deck: { alpha: number };
  /** A building's outside, to fade while its interior is shown. */
  buildingView(id: string): Drawable | undefined;
}
