/**
 * The 2D renderer: PixiJS. Owns the Pixi application, the stage and the world layers that Game
 * used to hold. A Pen is a Pixi Graphics and a Node a Pixi Container, so render code inside
 * src/render/pixi/ may still treat them as such (`asPixi`).
 */
import { Application, Container, Graphics } from 'pixi.js';
import type { Drawable, GameRenderer, Layer, MapView, Node, Pen } from '../api';
import type { MapGeometry } from '../../map/build';
import { MapArt } from './map/art';
import { MapRenderer } from './map/render';
import { Lighting } from './lighting';
import { Ambient } from './ambient';
import type { Game } from '../../game/Game';
import { CharacterRig } from './rig';
import { PixiHeli } from './heli';
import { VehicleArt } from './vehicles/art';
import { VehicleView } from './vehicles/view';
import { Effects } from './vehicles/effects';
import type { VehicleModel } from '../../vehicles/model';
import type { Building } from '../../map/types';
import { PixiInterior } from './interior';
import { Z_BEAMS, Z_CHARACTER, Z_VEHICLE } from '../layers';

export class PixiWorld implements GameRenderer {
  readonly name = 'pixi';
  get backend(): string {
    return this.app.renderer.name;
  }
  readonly app = new Application();
  /** Meter-scaled world. Children are positioned in meters. */
  readonly worldLayer = new Container();
  readonly groundLayer = new Container();
  readonly objectLayer = new Container();
  readonly debugLayer = new Container();
  /** Screen-space layer (pixels). */
  readonly screenLayer = new Container();

  /** Textures and sprites of the map (after `prepare`). */
  art!: MapArt;
  map?: MapRenderer;
  vehicleArt!: VehicleArt;
  readonly effects = new Effects();
  lighting?: Lighting;
  ambient?: Ambient;
  private game?: Game;

  async init(mount: HTMLElement): Promise<void> {
    await this.app.init({
      resizeTo: window,
      background: '#15171c',
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      preference: 'webgl',
    });
    mount.appendChild(this.app.canvas);
    this.app.ticker.stop(); // the GameLoop drives rendering
    this.objectLayer.sortableChildren = true;
    this.worldLayer.addChild(this.groundLayer, this.objectLayer, this.debugLayer);
    this.app.stage.addChild(this.worldLayer, this.screenLayer);
    this.objectLayer.addChild(this.effects.layer, this.effects.ground);
  }

  get canvas(): HTMLCanvasElement {
    return this.app.canvas;
  }

  get screen(): { width: number; height: number } {
    return this.app.screen;
  }

  layer(l: Layer): Container {
    return l === 'ground' ? this.groundLayer : l === 'object' ? this.objectLayer : this.debugLayer;
  }

  private parentOf(p: Layer | Node): Container {
    return typeof p === 'string' ? this.layer(p) : (p as unknown as Container);
  }

  pen(parent: Layer | Node): Pen {
    const g = new Graphics();
    this.parentOf(parent).addChild(g);
    return g as unknown as Pen;
  }

  node(parent?: Layer | Node): Node {
    const c = new Container();
    if (parent) this.parentOf(parent).addChild(c);
    return c as unknown as Node;
  }

  add(layer: Layer, d: Drawable): void {
    this.layer(layer).addChild(d as unknown as Container);
  }

  async prepare(base: string): Promise<void> {
    this.art = await MapArt.load(base);
    this.vehicleArt = new VehicleArt(this.art);
  }

  mapView(geo: MapGeometry): MapView {
    const r = (this.map = new MapRenderer(this.app.renderer, geo, this.art, this.objectLayer));
    this.groundLayer.addChild(r.ground);
    const res = () => this.app.renderer.resolution;
    return {
      get stats() {
        return r.stats;
      },
      update: (view, ppm) => r.update(view, ppm * res()),
      breakPanel: (p, fall) => r.breakPanel(p, fall),
      redrawProp: (p) => r.redrawProp(p),
      deck: r.deck,
      buildingView: (id) => r.buildingView(id) as unknown as Drawable | undefined,
    };
  }

  character(look?: string, pants?: number): { view: Node; rig: CharacterRig } {
    const view = new Container();
    const rig = new CharacterRig(this.art, look, pants);
    view.addChild(rig.view);
    view.zIndex = Z_CHARACTER;
    this.objectLayer.addChild(view);
    return { view: view as unknown as Node, rig };
  }

  hasLook(look: string): boolean {
    return !!this.art?.sprite(`chr_${look}_parts__torso`);
  }

  vehicle(model: VehicleModel, color: number): { view: Node; car: VehicleView } {
    const car = new VehicleView(model, this.vehicleArt.get(model), color);
    const root = new Container();
    root.addChild(car.root);
    root.zIndex = Z_VEHICLE;
    this.objectLayer.addChild(root);
    car.beams.zIndex = Z_BEAMS;
    this.objectLayer.addChild(car.beams);
    return { view: root as unknown as Node, car };
  }

  interior(b: Building): PixiInterior {
    const v = new PixiInterior(b, this.art, this.objectLayer);
    this.objectLayer.addChild(v.view);
    return v;
  }

  helicopter(): PixiHeli {
    return new PixiHeli(this);
  }

  attach(game: Game): void {
    this.game = game;
    this.lighting = new Lighting(game, this);
    this.ambient = new Ambient(game, this);
  }

  frame(dt: number): void {
    const g = this.game;
    if (g && dt > 0 && !g.minimap?.bigOpen) this.ambient?.update(dt, [g.camera.x, g.camera.y]);
    this.lighting?.update(dt);
  }

  setView(x: number, y: number, s: number, viewW: number, viewH: number): void {
    this.worldLayer.scale.set(s);
    this.worldLayer.position.set(viewW / 2 - x * s, viewH / 2 - y * s);
  }

  render(): void {
    this.app.renderer.render(this.app.stage);
  }
}

/** Inside the Pixi renderer only: the Pixi object behind a Pen or Node. */
export function asPixi<T extends Container = Container>(d: Drawable): T {
  return d as unknown as T;
}

/** Inside the Pixi renderer only: a Pixi object handed to the game as a Node. */
export function asNode(c: Container): Node {
  return c as unknown as Node;
}

/** Inside the Pixi renderer only: a Pixi Graphics handed to the game as a Pen. */
export function asPen(g: Graphics): Pen {
  return g as unknown as Pen;
}
