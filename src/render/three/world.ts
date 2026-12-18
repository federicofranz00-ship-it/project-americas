/**
 * The 3D renderer (docs/lowpoly-plan.md, phase 3), turned on with `?r=3d`. Same interface as the 2D
 * one (src/render/api.ts): the game does not know which one draws.
 *
 * Camera (docs/lowpoly-style.md): perspective, lens 30°, tilted 25° from straight down and leaning
 * back so north stays up; its distance keeps the 2D zoom's width of view at the player.
 * URL settings: `tilt=` (degrees), `fov=` (degrees), `shadows=0`, `perf=0` (hides the meter).
 */
import * as THREE from 'three';
import type { Drawable, GameRenderer, HeliView, Layer, MapView, Node, Pen, Projection, Rect } from '../api';
import type { MapGeometry } from '../../map/build';
import type { Building } from '../../map/types';
import type { Game } from '../../game/Game';
import type { VehicleModel } from '../../vehicles/model';
import { Z_DECK } from '../layers';

/** Draw order of people inside the building you are in (interior/manager.ts, peds), above its floor. */
const Z_INDOOR = 37;
import { TNode, TPen } from './scene';
import { ThreeMap, standHeight } from './map';
import { buildingMaterials, cut, propMaterial, squashY } from './bmats';
import { Car3D, Heli3D, Rig3D } from './actors';
import { loadPeopleKit } from './people';
import { Effects3D } from './effects';
import { ThreeInterior } from './interior';
import { loadVehicleKit } from './vehkit';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => {
  const v = parseFloat(q.get(k) ?? '');
  return Number.isFinite(v) ? v : d;
};

const DAY_SKY = new THREE.Color(0x9fb4c8);
const NIGHT_SKY = new THREE.Color(0x0c1020);

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export class ThreeWorld implements GameRenderer {
  readonly name = 'three';
  readonly backend = 'three.js';
  renderer!: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 1, 1000);
  private layers: Record<Layer, TNode> = { ground: new TNode('ground'), object: new TNode('object'), debug: new TNode('debug') };
  private mapRoot = new THREE.Group();
  private material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
  private groundMaterial: THREE.MeshStandardMaterial;
  private deckMaterial: THREE.MeshStandardMaterial;
  private bmats = buildingMaterials();
  private cutP = new THREE.Vector3();
  private cutQ = new THREE.Vector3();
  private buf = new THREE.Vector2();
  /** The see-through circle around the player (?cut=0 turns it off). */
  cutOn = q.get('cut') !== '0';
  private hemi = new THREE.HemisphereLight(0xbcd2ec, 0x6e7a5a, 1.1);
  private sun = new THREE.DirectionalLight(0xfff3df, 2.6);
  private sunDir = new THREE.Vector3();
  readonly effects = new Effects3D();
  map?: ThreeMap;
  private geo?: MapGeometry;
  private game?: Game;
  /** People and cars: lifted onto decks and ramps each frame. */
  private actors = new Set<TNode>();
  private interiors = new Set<ThreeInterior>();
  /** The building cut at a floor (its interior is showing), for undoing. */
  private clipped: string | null = null;
  /** Forced hour for testing (null = the game clock). */
  forceHour: number | null = q.has('hour') ? num('hour', 12) : null;
  tilt = num('tilt', 25);
  fov = num('fov', 30);
  private viewW = 1;
  private viewH = 1;
  private ray = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private hit = new THREE.Vector3();
  private ndc = new THREE.Vector2();
  private perf?: HTMLDivElement;
  private perfT = 0;
  private frames = 0;
  private cpu = 0;
  private last = performance.now();
  private worst = 0;

  constructor() {
    this.groundMaterial = this.material.clone();
    this.groundMaterial.depthFunc = THREE.AlwaysDepth;
    this.deckMaterial = this.material.clone();
  }

  async init(mount: HTMLElement): Promise<void> {
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.setSize(window.innerWidth, window.innerHeight);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    r.shadowMap.enabled = q.get('shadows') !== '0';
    r.shadowMap.type = THREE.PCFShadowMap;
    mount.appendChild(r.domElement);
    window.addEventListener('resize', () => r.setSize(window.innerWidth, window.innerHeight));

    this.scene.background = DAY_SKY.clone();
    this.scene.add(this.hemi, this.sun, this.sun.target, this.mapRoot, this.effects.group);
    // (lights belong to layers too: they light the second pass as well)
    this.hemi.layers.enable(1);
    this.sun.layers.enable(1);
    for (const l of Object.values(this.layers)) this.scene.add(l.obj);
    this.sunDir.set(-Math.cos(0.9) * Math.cos(52 * (Math.PI / 180)), Math.sin(52 * (Math.PI / 180)), Math.sin(0.9) * Math.cos(52 * (Math.PI / 180))).normalize();
    const s = this.sun;
    s.castShadow = r.shadowMap.enabled;
    s.shadow.mapSize.set(2048, 2048);
    s.shadow.camera.near = 1;
    s.shadow.camera.far = 600;
    s.shadow.bias = -0.0004;
    s.shadow.normalBias = 0.05;

    if (q.get('perf') !== '0') {
      const d = (this.perf = document.createElement('div'));
      d.style.cssText = 'position:fixed;left:8px;bottom:44px;z-index:30;padding:4px 7px;border-radius:4px;background:rgba(10,12,18,.62);color:#d8f0e0;font:11px/1.35 ui-monospace,Consolas,monospace;pointer-events:none;white-space:pre';
      document.body.appendChild(d);
    }
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  get screen(): { width: number; height: number } {
    return { width: window.innerWidth, height: window.innerHeight };
  }

  // --- drawables ---------------------------------------------------------------------------------

  private parentOf(p: Layer | Node): TNode {
    return typeof p === 'string' ? this.layers[p] : (p as TNode);
  }

  pen(parent: Layer | Node): Pen {
    const t = new TPen('object');
    this.parentOf(parent).addChild(t);
    return t;
  }

  node(parent?: Layer | Node): Node {
    const n = new TNode('object');
    if (parent) this.parentOf(parent).addChild(n);
    return n;
  }

  add(layer: Layer, d: Drawable): void {
    this.layers[layer].addChild(d);
  }

  async prepare(_base: string): Promise<void> {}

  mapView(geo: MapGeometry): MapView {
    this.geo = geo;
    // (the vehicle models load alongside the map; cars made before they arrive switch over then)
    void loadVehicleKit();
    void loadPeopleKit();
    this.map = new ThreeMap(geo, this.mapRoot, { ground: this.groundMaterial, solid: this.material, props: propMaterial(), deck: this.deckMaterial, walls: this.bmats.walls, glass: this.bmats.glass, ghost: this.bmats.ghost });
    return this.map;
  }

  attach(game: Game): void {
    this.game = game;
  }

  character(look?: string, pants?: number): { view: Node; rig: Rig3D } {
    const view = new TNode('object');
    const rig = new Rig3D(look, pants);
    view.obj.add(rig.root);
    this.layers.object.addChild(view);
    this.actors.add(view);
    return { view, rig };
  }

  hasLook(_look: string): boolean {
    return true;
  }

  vehicle(model: VehicleModel, color: number): { view: Node; car: Car3D } {
    const view = new TNode('object');
    const car = new Car3D(model, color);
    view.obj.add(car.root);
    this.layers.object.addChild(view);
    this.actors.add(view);
    return { view, car };
  }

  helicopter(): HeliView {
    const n = new TNode('object');
    this.layers.object.addChild(n);
    const spot = new TPen('ground');
    this.layers.ground.addChild(spot);
    return new Heli3D(n, spot);
  }

  interior(b: Building): ThreeInterior {
    const v = new ThreeInterior(b, (d) => this.layers.object.addChild(d));
    this.layers.object.addChild(v.node);
    this.interiors.add(v);
    return v;
  }

  // --- camera ------------------------------------------------------------------------------------

  setView(x: number, y: number, ppm: number, viewW: number, viewH: number): void {
    this.viewW = viewW;
    this.viewH = viewH;
    const cam = this.camera;
    const fov = (this.fov * Math.PI) / 180, tilt = (this.tilt * Math.PI) / 180;
    // the distance that shows the 2D zoom's height of ground at the target
    const D = (viewH / ppm / 2) / Math.tan(fov / 2);
    cam.fov = this.fov;
    cam.aspect = viewW / Math.max(1, viewH);
    cam.near = Math.max(1, 0.4 * D);
    cam.far = 3 * D + 200;
    cam.position.set(x, D * Math.cos(tilt), y + D * Math.sin(tilt));
    cam.up.set(0, 0, -1);
    cam.lookAt(x, 0, y);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    // the sun's shadow box follows the view
    const half = (viewW / ppm) * 0.75 + 30;
    const sc = this.sun.shadow.camera;
    if (sc.right !== half) {
      sc.left = sc.bottom = -half;
      sc.right = sc.top = half;
      sc.updateProjectionMatrix();
    }
    this.sun.target.position.set(x, 0, y);
    this.sun.position.set(x + this.sunDir.x * 250, this.sunDir.y * 250, y + this.sunDir.z * 250);
  }

  readonly projection: Projection = {
    screenToWorld: (px, py) => {
      const p = this.groundAt(px, py);
      return p ?? { x: this.camera.position.x, y: this.camera.position.z };
    },
    viewRect: (margin) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [px, py] of [[0, 0], [this.viewW, 0], [0, this.viewH], [this.viewW, this.viewH]]) {
        const p = this.groundAt(px, py);
        if (!p) continue;
        x0 = Math.min(x0, p.x);
        y0 = Math.min(y0, p.y);
        x1 = Math.max(x1, p.x);
        y1 = Math.max(y1, p.y);
      }
      if (x0 === Infinity) {
        const c = this.camera.position;
        return { x0: c.x - 100 - margin, y0: c.z - 100 - margin, x1: c.x + 100 + margin, y1: c.z + 100 + margin };
      }
      return { x0: x0 - margin, y0: y0 - margin, x1: x1 + margin, y1: y1 + margin };
    },
  };

  private groundAt(px: number, py: number): { x: number; y: number } | null {
    this.ndc.set((px / this.viewW) * 2 - 1, -(py / this.viewH) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
    if (!this.ray.ray.intersectPlane(this.plane, this.hit)) return null;
    return { x: this.hit.x, y: this.hit.z };
  }

  // --- per frame ---------------------------------------------------------------------------------

  frame(dt: number): void {
    const game = this.game;
    const h = this.forceHour ?? game?.peds?.clock.hour ?? 12;
    const nightK = Math.max(smooth(18.6, 20.4, h), 1 - smooth(5, 6.8, h));
    const dusk = smooth(17.3, 18.6, h) * (1 - smooth(19.2, 20.4, h));
    this.hemi.intensity = 1.1 * (1 - nightK * 0.82);
    this.sun.intensity = 2.6 * (1 - nightK) * (1 - dusk * 0.35);
    this.sun.color.setHex(dusk > 0.1 ? 0xffc89a : 0xfff3df);
    (this.scene.background as THREE.Color).copy(DAY_SKY).lerp(NIGHT_SKY, nightK);
    cut.uNight.value = nightK;
    cut.uTime.value = performance.now() / 1000;
    // traffic switches its lights on at dusk (the player's own car uses its switch)
    const lamps = nightK > 0.35;
    if (game?.traffic) for (const a of game.traffic.agents.values()) a.v.headlights = lamps;
    // the interior showing: its floor (an upper floor, the roof) at its height, the building below it kept
    let indoor: ThreeInterior | undefined;
    for (const v of this.interiors) {
      if (v.node.destroyed) this.interiors.delete(v);
      else if (v.node.visible && (!indoor || v.onRoof)) indoor = v;
    }
    const floorY = indoor ? squashY(indoor.h) : 0;
    indoor?.lift(floorY);
    const clip = indoor && !indoor.onRoof && indoor.h > 0 ? indoor.b.id : null;
    if (this.clipped && this.clipped !== clip) this.map?.setClip(this.clipped, 0);
    if (clip) this.map?.setClip(clip, indoor!.h);
    this.clipped = clip;
    // people and cars stand on decks and ramps; people in the interior on its floor
    const lv = this.geo?.levels;
    for (const a of this.actors) {
      if (a.destroyed) {
        this.actors.delete(a);
        continue;
      }
      if (a.zIndex >= Z_INDOOR) a.obj.position.y = floorY;
      else a.obj.position.y = lv ? standHeight(lv, a.obj.position.x, a.obj.position.z, a.zIndex > Z_DECK && a.zIndex <= Z_DECK + 2) : 0;
    }
    void dt;
  }

  render(): void {
    const t0 = performance.now();
    for (const l of Object.values(this.layers)) l.sync(1, 0);
    this.placeCut();
    this.draw();
    const t1 = performance.now();
    this.cpu += t1 - t0;
    this.frames++;
    this.worst = Math.max(this.worst, t1 - this.last);
    const since = t1 - this.perfT;
    if (this.perf && since > 500) {
      const info = this.renderer.info.render;
      const st = this.map?.stats;
      this.perf.textContent =
        `3D  ${((since / this.frames) | 0).toString().padStart(2)} ms/frame (${Math.round((this.frames * 1000) / since)} fps, worst ${this.worst | 0})\n` +
        `draw ${this.cpu / this.frames < 10 ? (this.cpu / this.frames).toFixed(1) : Math.round(this.cpu / this.frames)} ms · ${info.calls} calls · ${(info.triangles / 1000).toFixed(0)}k tris\n` +
        `${st?.chunks ?? 0} chunks · ${st?.objects ?? 0} objects`;
      this.perfT = t1;
      this.frames = 0;
      this.cpu = 0;
      this.worst = 0;
    }
    this.last = t1;
  }

  /** Where the player is on screen, for the see-through circle in buildings in front of them. */
  private placeCut(): void {
    const g = this.game;
    const id = g?.ecs.query('player', 'transform')[0];
    const t = id !== undefined ? g!.ecs.get(id, 'transform') : undefined;
    const u = cut.uCut.value;
    cut.uCamY.value = this.camera.position.y;
    if (!t || !this.cutOn) {
      u.w = 0;
      return;
    }
    // (where the player's figure stands: the ground, a deck, a floor of a building, its roof)
    const view = g!.ecs.get(id!, 'view') as TNode | undefined;
    const lv = this.geo?.levels;
    const h = view?.obj ? view.obj.position.y : lv ? standHeight(lv, t.x, t.y, false) : 0;
    this.renderer.getDrawingBufferSize(this.buf);
    const p = this.cutP.set(t.x, h + 1, t.y).project(this.camera);
    const q2 = this.cutQ.set(t.x + 7, h + 1, t.y).project(this.camera);
    u.set((p.x * 0.5 + 0.5) * this.buf.x, (p.y * 0.5 + 0.5) * this.buf.y, Math.max(8, Math.abs(q2.x - p.x) * 0.5 * this.buf.x), 1);
    cut.uCutDepth.value = p.z * 0.5 + 0.5;
    cut.uCutH.value = h + 2.4;
  }

  /**
   * Draws the frame. A big sheet in the object layer (the dimming around a lit interior) covers
   * what is ordered below it, as in 2D: what is ordered above it (the interior, the people in it)
   * is drawn in a second pass on top.
   */
  private draw(): void {
    const obj = this.layers.object;
    let split = Infinity;
    for (const c of obj.children) if (c instanceof TPen && c.visible && c.alpha > 0.01 && c.big) split = Math.min(split, c.zIndex);
    let second = false;
    for (const c of obj.children) {
      const pass = c.zIndex > split ? 1 : 0;
      if (pass) second = true;
      if (c.obj.userData.pass !== pass) {
        c.obj.userData.pass = pass;
        c.obj.traverse((o) => o.layers.set(pass));
      }
    }
    const r = this.renderer;
    this.camera.layers.set(0);
    r.render(this.scene, this.camera);
    if (!second) return;
    // (a colour background clears the picture even without autoClear: drop it for this pass)
    const bg = this.scene.background;
    this.scene.background = null;
    r.autoClear = false;
    r.shadowMap.autoUpdate = false;
    this.camera.layers.set(1);
    r.render(this.scene, this.camera);
    this.scene.background = bg;
    r.autoClear = true;
    r.shadowMap.autoUpdate = true;
    this.camera.layers.set(0);
  }

  /** The visible ground rectangle (for debugging from the console). */
  get view(): Rect {
    return this.projection.viewRect(0);
  }
}
