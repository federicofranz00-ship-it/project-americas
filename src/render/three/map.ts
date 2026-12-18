/**
 * The city in 3D (phases 3-5 of docs/lowpoly-plan.md): ground, buildings (buildings.ts) and props
 * (propkit.ts), both merged in a worker, and raised decks, built in 128 m chunks around the view. Every
 * chunk is a handful of merged meshes.
 *
 * Ground shapes are the 2D map's own (src/map/build.ts), cut to the chunk square and drawn flat in
 * paint order with the depth test off (docs/lowpoly-style.md): overlapping shapes never flicker.
 */
import * as THREE from 'three';
import type { MapGeometry, Shape } from '../../map/build';
import { LAYER, shapeBox, wreckShapes } from '../../map/build';
import type { LevelIndex } from '../../map/levels';
import type { Panel } from '../../map/panels';
import type { Building, Prop, Vec } from '../../map/types';
import { hashStr } from '../../map/geom';
import { BREAKABLE, knocked } from '../../map/knocked';
import type { Color, Drawable, MapView, Rect, Vec2 } from '../api';
import { Geo } from './geo';
import { toGeometry } from './scene';
import { buildChunk, styleAt, type ChunkBuildings, type Style } from './buildings';
import { buildingDepth, signMesh } from './bmats';
import { buildProps, loadPropKit, type ChunkProps, type PropItem, type PropKit, type PropSoup } from './propkit';
import { groundColor, pal, palHex } from './palette';

export const CHUNK = 128;
/** Height of highway decks and bridges (m). */
export const DECK_H = 7;
/** Ramp shapes start on the deck plane this far up the ramp (build.ts RAMP_DRAW). */
const RAMP_DRAW = 0.3;

/** Deck height at a point on a deck or ramp. */
export function deckHeight(levels: LevelIndex, x: number, y: number): number {
  const p: Vec = [x, y];
  if (levels.deckAt(p, 0.3)) return DECK_H;
  const e = levels.rampAt(p, 0.6);
  if (e !== null) return DECK_H * Math.min(1, Math.max(0, (e - RAMP_DRAW) / (1 - RAMP_DRAW)));
  return DECK_H;
}

/** Where a car or a person stands: on the ground, a ramp, or the deck (`raised`). */
export function standHeight(levels: LevelIndex, x: number, y: number, raised: boolean): number {
  if (!levels.any) return 0;
  if (raised) return deckHeight(levels, x, y);
  const e = levels.rampAt([x, y], 0);
  if (e !== null && e < 0.7) return DECK_H * Math.max(0, (e - RAMP_DRAW) / (1 - RAMP_DRAW));
  return 0;
}

export interface MapMaterials {
  ground: THREE.Material;
  solid: THREE.Material;
  /** Props from the kit: vertex colours, wind sway, night glow. */
  props: THREE.Material;
  deck: THREE.MeshStandardMaterial;
  walls: THREE.Material;
  glass: THREE.Material;
  ghost: () => THREE.MeshStandardMaterial;
}

/** A building's place in its chunk's meshes: first vertex and count in walls and in glass. */
interface BRange {
  s: number;
  n: number;
  g: number;
  gn: number;
  saved: Float32Array | null;
  savedG: Float32Array | null;
}

interface Chunk {
  key: string;
  group: THREE.Group;
  meshes: THREE.Mesh[];
  /** Merged building meshes (from the worker) and each building's vertex ranges in them. */
  bld?: { walls?: THREE.Mesh; glass?: THREE.Mesh; signs?: THREE.Mesh; ranges: Map<string, BRange> };
  /** Which building job is current (a chunk rebuilt meanwhile ignores the old reply). */
  token: number;
  /** Props: standing (cast shadows) and flat (decals); `ptoken` is the current props job. */
  props?: THREE.Mesh;
  flat?: THREE.Mesh;
  ptoken: number;
  ghosts: Map<string, THREE.Mesh>;
  objects: number;
}

const ISLAND_MATS = new Set(['grass', 'groundcover', 'lawn', 'e_bed']);
const key = (cx: number, cy: number) => `${cx},${cy}`;

export class ThreeMap implements MapView {
  private shapes: Shape[];
  private deckShapes: Shape[];
  private gIdx = new Map<string, number[]>();
  private dIdx = new Map<string, number[]>();
  private bIdx = new Map<string, Building[]>();
  /** Each building's district style, in bIdx order. */
  private sIdx = new Map<string, Style[]>();
  /** `?detail=0` gives the phase 4 buildings (for comparison). */
  private detail = new URLSearchParams(location.search).get('detail') !== '0';
  private pIdx = new Map<string, Prop[]>();
  private pillarIdx = new Map<string, Vec[]>();
  private bChunk = new Map<string, string>();
  private broken = new Set<string>();
  private chunks = new Map<string, Chunk>();
  private fades = new Map<string, number>();
  /** Faded buildings kept solid up to a height (an upper floor of theirs is showing). */
  private clips = new Map<string, number>();
  /** Milliseconds of chunk building allowed per frame. */
  budget = 6;
  private worker?: Worker;
  private token = 0;
  /** The prop kit on this thread (only without a worker, or if the worker can't load it). */
  private kit?: Promise<PropKit>;
  private kitFailed = false;

  readonly deck: { alpha: number };

  constructor(
    private geo: MapGeometry,
    private root: THREE.Group,
    private mats: MapMaterials,
  ) {
    this.shapes = [];
    this.deckShapes = [];
    for (const s of geo.shapes) {
      if (s.mat === 'shadow' || s.layer === LAYER.SHADOW) continue;
      if (s.deck) this.deckShapes.push(s);
      else this.shapes.push(s);
    }
    this.shapes.forEach((s, i) => this.index(this.gIdx, s, i));
    this.deckShapes.forEach((s, i) => this.index(this.dIdx, s, i));
    for (const b of geo.data.buildings) {
      let x = 0, y = 0;
      for (const p of b.poly) (x += p[0]), (y += p[1]);
      const k = key(Math.floor(x / b.poly.length / CHUNK), Math.floor(y / b.poly.length / CHUNK));
      this.push(this.bIdx, k, b);
      this.push(this.sIdx, k, styleAt(geo.data.labels ?? [], x / b.poly.length, y / b.poly.length));
      this.bChunk.set(b.id, k);
    }
    for (const p of [...geo.data.props, ...geo.decor]) this.push(this.pIdx, key(Math.floor(p.x / CHUNK), Math.floor(p.y / CHUNK)), p);
    for (const p of geo.elev.pillars) this.push(this.pillarIdx, key(Math.floor(p[0] / CHUNK), Math.floor(p[1] / CHUNK)), p);
    if (new URLSearchParams(location.search).get('worker') !== '0') {
      try {
        this.worker = new Worker(new URL('./bworker.ts', import.meta.url), { type: 'module' });
        this.worker.onmessage = (e: MessageEvent<{ key: string; token: number; out: ChunkBuildings; ptoken: number; props?: ChunkProps; propsFail?: string }>) => {
          const d = e.data;
          if (d.props) this.receiveProps(d.key, d.ptoken, d.props);
          else if (d.propsFail !== undefined) this.propsFailed(d.key, d.ptoken, d.propsFail);
          else this.receive(d.key, d.token, d.out);
        };
        this.worker.onerror = (e) => {
          console.warn('[3d] building worker failed, building on the main thread', e.message);
          this.worker = undefined;
        };
      } catch {
        this.worker = undefined;
      }
    }
    const mat = mats.deck;
    this.deck = {
      get alpha() {
        return mat.opacity;
      },
      set alpha(a: number) {
        mat.opacity = a;
        const t = a < 0.99;
        if (t !== mat.transparent) {
          mat.transparent = t;
          mat.depthWrite = !t;
          mat.needsUpdate = true;
        }
      },
    };
  }

  private push<T>(m: Map<string, T[]>, k: string, v: T): void {
    let l = m.get(k);
    if (!l) m.set(k, (l = []));
    l.push(v);
  }

  private index(m: Map<string, number[]>, s: Shape, i: number): void {
    const b = shapeBox(s);
    for (let cx = Math.floor(b.x0 / CHUNK); cx <= Math.floor(b.x1 / CHUNK); cx++)
      for (let cy = Math.floor(b.y0 / CHUNK); cy <= Math.floor(b.y1 / CHUNK); cy++) this.push(m, key(cx, cy), i);
  }

  get stats(): { chunks: number; objects: number } {
    let n = 0;
    for (const c of this.chunks.values()) n += c.objects;
    return { chunks: this.chunks.size, objects: n };
  }

  /** How far around the view chunks are kept loaded (m; the draw distance setting). */
  margin = 40;

  update(view: Rect, _pxPerMetre: number): void {
    const M = this.margin;
    const cx0 = Math.floor((view.x0 - M) / CHUNK), cx1 = Math.floor((view.x1 + M) / CHUNK);
    const cy0 = Math.floor((view.y0 - M) / CHUNK), cy1 = Math.floor((view.y1 + M) / CHUNK);
    const mx = (view.x0 + view.x1) / 2, my = (view.y0 + view.y1) / 2;
    const todo: [number, number, number][] = [];
    for (let cx = cx0; cx <= cx1; cx++)
      for (let cy = cy0; cy <= cy1; cy++)
        if (!this.chunks.has(key(cx, cy))) todo.push([cx, cy, Math.hypot((cx + 0.5) * CHUNK - mx, (cy + 0.5) * CHUNK - my)]);
    todo.sort((a, b) => a[2] - b[2]);
    const t0 = performance.now();
    for (const [cx, cy] of todo) {
      this.build(cx, cy);
      if (performance.now() - t0 > this.budget) break;
    }
    // unload well outside the view (a ring of slack so turning back does not rebuild)
    const K = 2;
    for (const [k, c] of this.chunks) {
      const [cx, cy] = k.split(',').map(Number);
      if (cx < cx0 - K || cx > cx1 + K || cy < cy0 - K || cy > cy1 + K) this.unload(c);
    }
  }

  private unload(c: Chunk): void {
    c.token = -1;
    for (const m of c.meshes) m.geometry.dispose();
    const sg = c.bld?.signs;
    if (sg) {
      sg.geometry.dispose();
      const m = sg.material as THREE.MeshStandardMaterial;
      m.map?.dispose();
      m.dispose();
    }
    for (const g of c.ghosts.values()) {
      g.geometry.dispose();
      (g.material as THREE.Material).dispose();
    }
    c.group.removeFromParent();
    this.chunks.delete(c.key);
  }

  private rebuild(k: string): void {
    const c = this.chunks.get(k);
    if (!c) return;
    this.unload(c);
    const [cx, cy] = k.split(',').map(Number);
    this.build(cx, cy);
  }

  private mesh(c: Chunk, g: Geo, mat: THREE.Material, opts: { order?: number; cast?: boolean; receive?: boolean }): THREE.Mesh | undefined {
    if (!g.count) return undefined;
    const m = new THREE.Mesh(toGeometry(g), mat);
    if (opts.order !== undefined) m.renderOrder = opts.order;
    m.castShadow = !!opts.cast;
    m.receiveShadow = opts.receive ?? true;
    m.userData.shared = true;
    c.group.add(m);
    c.meshes.push(m);
    return m;
  }

  private build(cx: number, cy: number): void {
    const k = key(cx, cy);
    const c: Chunk = { key: k, group: new THREE.Group(), meshes: [], ghosts: new Map(), objects: 0, token: ++this.token, ptoken: 0 };
    const x0 = cx * CHUNK, y0 = cy * CHUNK, x1 = x0 + CHUNK, y1 = y0 + CHUNK;
    const ground = new Geo(), solid = new Geo(), deck = new Geo();

    // ground, in paint order; islands, kerbs of medians and standing panels rise
    for (const i of this.gIdx.get(k) ?? []) {
      const s = this.shapes[i];
      if (s.brk && this.broken.has(s.brk)) continue;
      const pts = clip(s, x0, y0, x1, y1);
      if (pts.length < 6) continue;
      const col = groundColor(s.mat);
      if (s.brk || s.mat.startsWith('s_')) solid.prism(pts, 0, /hedge/.test(s.mat) ? 1.3 : /wall/.test(s.mat) ? 1.6 : 1.1, col, col);
      else if (s.layer === LAYER.ISLAND && s.mat === 'barrier') solid.prism(pts, 0, 0.9, col, col);
      else if (s.layer === LAYER.ISLAND && ISLAND_MATS.has(s.mat)) solid.prism(pts, 0, 0.2, col, pal('curb'));
      else ground.flat(pts, 0, col);
    }

    // decks and ramps, a few centimetres per layer apart (they are depth-tested: drawn high up)
    const lv = this.geo.levels;
    for (const i of this.dIdx.get(k) ?? []) {
      const s = this.deckShapes[i];
      const pts = clip(s, x0, y0, x1, y1);
      if (pts.length < 6) continue;
      const col = groundColor(s.mat);
      const lift = s.layer * 0.03;
      if (s.mat === 'barrier') {
        let h = 0;
        for (let j = 0; j < pts.length; j += 2) h += deckHeight(lv, pts[j], pts[j + 1]);
        h /= pts.length / 2;
        deck.prism(pts, h - 0.6, h + 0.9, col, pal('concrete_dark'));
      } else deck.flat(pts, 0, col, (x, y) => deckHeight(lv, x, y) + lift);
    }
    for (const p of this.pillarIdx.get(k) ?? []) solid.column(p[0], p[1], 0.7, 0, deckHeight(lv, p[0], p[1]) - 0.4, pal('concrete'), 8);

    this.mesh(c, ground, this.mats.ground, { order: -10, receive: true });
    this.mesh(c, solid, this.mats.solid, { cast: true });
    this.mesh(c, deck, this.mats.deck, { cast: true });
    this.buildProps(c, k);
    this.root.add(c.group);
    this.chunks.set(k, c);
    // buildings come from the worker a moment later
    const list = this.bIdx.get(k);
    if (list?.length) {
      const styles = this.sIdx.get(k);
      if (this.worker) this.worker.postMessage({ key: k, token: c.token, list, styles, detail: this.detail });
      else this.receive(k, c.token, buildChunk(list, styles, this.detail));
    }
  }

  private receive(k: string, token: number, out: ChunkBuildings): void {
    const c = this.chunks.get(k);
    if (!c || c.token !== token) return;
    const add = (a: ChunkBuildings['solid'], mat: THREE.Material) => {
      if (!a.pos.length) return undefined;
      const m = new THREE.Mesh(toGeometry(a), mat);
      m.castShadow = true;
      m.receiveShadow = true;
      m.customDepthMaterial = buildingDepth;
      m.userData.shared = true;
      c.group.add(m);
      c.meshes.push(m);
      return m;
    };
    const ranges = new Map<string, BRange>();
    for (const [id, s, n, g, gn] of out.ranges) ranges.set(id, { s, n, g, gn, saved: null, savedG: null });
    const signs = signMesh(out.signs);
    if (signs) {
      signs.receiveShadow = true;
      c.group.add(signs);
    }
    c.bld = { walls: add(out.solid, this.mats.walls), glass: add(out.glass, this.mats.glass), signs, ranges };
    c.objects += ranges.size;
    for (const id of ranges.keys()) if (this.fades.has(id)) this.applyFade(id);
  }

  private buildProps(c: Chunk, k: string): void {
    const list = this.pIdx.get(k) ?? [];
    c.objects += list.length;
    const token = (c.ptoken = ++this.token);
    if (this.kitFailed) return this.placeholderProps(c, k);
    const items: PropItem[] = list.map((p) => ({
      id: p.id, type: p.type, sp: p.sp, x: p.x, y: p.y, rot: p.rot, w: p.w, h: p.h, to: p.to, variant: p.variant,
      fell: BREAKABLE.has(p.type) ? knocked.get(p.id) : undefined,
    }));
    if (this.worker) {
      this.worker.postMessage({ props: true, key: k, token, items, base: import.meta.env.BASE_URL });
      return;
    }
    (this.kit ??= loadPropKit(import.meta.env.BASE_URL))
      .then((kit) => this.receiveProps(k, token, buildProps(items, kit)))
      .catch((err) => this.propsFailed(k, token, String(err)));
  }

  private dropProps(c: Chunk): void {
    for (const m of [c.props, c.flat]) {
      if (!m) continue;
      m.geometry.dispose();
      m.removeFromParent();
      c.meshes.splice(c.meshes.indexOf(m), 1);
    }
    c.props = c.flat = undefined;
  }

  private receiveProps(k: string, token: number, out: ChunkProps): void {
    const c = this.chunks.get(k);
    if (!c || c.ptoken !== token) return;
    this.dropProps(c);
    const add = (s: PropSoup, cast: boolean) => {
      if (!s.pos.length) return undefined;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(s.pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(s.col, 3, true));
      g.setAttribute('fx', new THREE.BufferAttribute(s.fx, 2, true));
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, this.mats.props);
      m.castShadow = cast;
      m.receiveShadow = true;
      if (cast) m.customDepthMaterial = buildingDepth;
      m.userData.shared = true;
      c.group.add(m);
      c.meshes.push(m);
      return m;
    };
    c.props = add(out.solid, true);
    c.flat = add(out.flat, false);
  }

  /** The kit didn't load: say so once and fall back on the simple stand-ins. */
  private propsFailed(k: string, token: number, why: string): void {
    if (!this.kitFailed) console.warn('[3d] prop kit failed to load, drawing stand-ins:', why);
    this.kitFailed = true;
    const c = this.chunks.get(k);
    if (c && c.ptoken === token) this.placeholderProps(c, k);
  }

  private placeholderProps(c: Chunk, k: string): void {
    this.dropProps(c);
    const g = new Geo();
    for (const p of this.pIdx.get(k) ?? []) propGeo(g, p);
    c.props = this.mesh(c, g, this.mats.solid, { cast: true });
  }

  /** Set by the world: animates a panel toppling over, then calls `done`. */
  topple?: (p: Panel, fall: number, h: number, color: number, done: () => void) => void;

  breakPanel(p: Panel, fall: number): void {
    this.broken.add(p.id);
    const kind = p.wall.kind;
    if (this.topple && kind !== 'hedge') {
      // the standing panel goes at once; the wreck is drawn lying there once it has fallen
      const keys = new Set(p.pts.map((q) => key(Math.floor(q[0] / CHUNK), Math.floor(q[1] / CHUNK))));
      for (const kk of keys) this.rebuild(kk);
      const color = palHex(kind === 'chainlink' ? 'metal' : kind === 'wall' ? 'stucco_white' : kind === 'barrier' ? 'concrete' : 'wood');
      this.topple(p, fall, kind === 'wall' ? 1.6 : 1.1, color, () => this.layWreck(p, fall));
      return;
    }
    this.layWreck(p, fall);
  }

  private layWreck(p: Panel, fall: number): void {
    const wreck = wreckShapes(p, fall);
    const keys = new Set<string>();
    for (const s of wreck) {
      if (s.mat === 'shadow') continue;
      this.shapes.push(s);
      this.index(this.gIdx, s, this.shapes.length - 1);
    }
    for (const q of [...p.pts, ...wreck.flatMap((s) => s.pts)]) keys.add(key(Math.floor(q[0] / CHUNK), Math.floor(q[1] / CHUNK)));
    for (const kk of keys) this.rebuild(kk);
  }

  redrawProp(p: Prop): void {
    const k = key(Math.floor(p.x / CHUNK), Math.floor(p.y / CHUNK));
    const c = this.chunks.get(k);
    if (!c) return;
    c.objects -= this.pIdx.get(k)?.length ?? 0;
    this.buildProps(c, k);
  }

  buildingView(id: string): Drawable | undefined {
    return this.bChunk.has(id) ? new BuildingFade(this, id) : undefined;
  }

  /** Fade a building out (its interior is showing): hidden in the merged mesh, drawn alone see-through. */
  setFade(id: string, a: number): void {
    if (a >= 0.98) {
      if (!this.fades.has(id)) return;
      this.fades.delete(id);
    } else this.fades.set(id, a);
    this.applyFade(id);
  }

  /** Keep a faded building solid up to height h (the floor of its interior that is showing). */
  setClip(id: string, h: number): void {
    if ((this.clips.get(id) ?? 0) === h) return;
    if (h > 0) this.clips.set(id, h);
    else this.clips.delete(id);
    if (this.fades.has(id)) this.applyFade(id);
  }

  getFade(id: string): number {
    return this.fades.get(id) ?? 1;
  }

  private applyFade(id: string): void {
    const c = this.chunks.get(this.bChunk.get(id)!);
    const r = c?.bld?.ranges.get(id);
    if (!c || !c.bld || !r) return;
    const a = this.fades.get(id);
    const hide = (mesh: THREE.Mesh | undefined, s0: number, n: number): Float32Array | null => {
      if (!mesh || !n) return null;
      const attr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const saved = arr.slice(s0 * 3, (s0 + n) * 3);
      arr.fill(0, s0 * 3, (s0 + n) * 3);
      attr.needsUpdate = true;
      return saved;
    };
    const restore = (mesh: THREE.Mesh | undefined, s0: number, saved: Float32Array | null) => {
      if (!mesh || !saved) return;
      const attr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      (attr.array as Float32Array).set(saved, s0 * 3);
      attr.needsUpdate = true;
    };
    const walls = c.bld.walls;
    if (a !== undefined && !r.saved && walls) {
      r.saved = hide(walls, r.s, r.n);
      r.savedG = hide(c.bld.glass, r.g, r.gn);
      if (r.saved) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(r.saved, 3));
        for (const name of ['color', 'normal']) {
          const src = walls.geometry.getAttribute(name) as THREE.BufferAttribute;
          g.setAttribute(name, new THREE.BufferAttribute((src.array as Uint8Array).slice(r.s * 3, (r.s + r.n) * 3), 3, src.normalized));
        }
        const m = this.mats.ghost();
        m.userData.clip.value = this.clips.get(id) ?? 0;
        const ghost = new THREE.Mesh(g, m);
        c.group.add(ghost);
        c.ghosts.set(id, ghost);
      }
    } else if (a === undefined && r.saved) {
      restore(walls, r.s, r.saved);
      restore(c.bld.glass, r.g, r.savedG);
      r.saved = r.savedG = null;
      const ghost = c.ghosts.get(id);
      if (ghost) {
        ghost.geometry.dispose();
        (ghost.material as THREE.Material).dispose();
        ghost.removeFromParent();
        c.ghosts.delete(id);
      }
    }
    const ghost = c.ghosts.get(id);
    if (ghost && a !== undefined) {
      const m = ghost.material as THREE.MeshStandardMaterial;
      m.opacity = a * 0.5;
      m.userData.clip.value = this.clips.get(id) ?? 0;
      ghost.visible = a > 0.03 || this.clips.has(id);
    }
  }
}

/** A building's outside as a Drawable: only its alpha and visibility do anything. */
class BuildingFade implements Drawable {
  readonly position: Vec2 = { x: 0, y: 0, set() {} };
  readonly scale: Vec2 = { x: 1, y: 1, set() {} };
  rotation = 0;
  zIndex = 0;
  tint: Color = 0xffffff;
  readonly destroyed = false;
  private shown = true;
  constructor(
    private map: ThreeMap,
    private id: string,
  ) {}
  get alpha(): number {
    return this.map.getFade(this.id);
  }
  set alpha(a: number) {
    this.map.setFade(this.id, this.shown ? a : 0);
  }
  get visible(): boolean {
    return this.shown;
  }
  set visible(v: boolean) {
    this.shown = v;
    if (!v) this.map.setFade(this.id, 0);
  }
  removeFromParent(): void {}
  destroy(): void {}
}

// --- pieces ------------------------------------------------------------------------------------

/** A stand-in for each prop, if the prop kit (propkit.ts) can't be loaded. */
function propGeo(g: Geo, p: Prop): void {
  const x = p.x, y = p.y, r = p.rot ?? 0;
  const fell = BREAKABLE.has(p.type) ? knocked.get(p.id) : undefined;
  if (fell !== undefined) {
    // lying where it fell
    const L = p.type === 'power_pole' ? 9 : p.type === 'streetlight' ? 7 : p.type === 'traffic_light' ? 5 : 1;
    g.box(x + (Math.cos(fell) * L) / 2, y + (Math.sin(fell) * L) / 2, L, 0.3, 0, 0.3, fell, pal(p.type === 'power_pole' ? 'wood' : p.type === 'hydrant' ? 'prop_red' : 'metal_dark'));
    return;
  }
  const W = p.w, D = p.h;
  switch (p.type) {
    case 'palm':
      g.column(x, y, 0.2, 0, 6.5, pal('trunk_palm'));
      g.blob(x, y, 2.4, 5.8, 1.4, pal('palm_frond'));
      break;
    case 'tree':
      g.column(x, y, 0.25, 0, 2.6, pal('trunk'));
      g.blob(x, y, 2.6, 2.2, 4, pal('leaf'));
      break;
    case 'mangrove':
      g.blob(x, y, 1.8, 0, 2.6, pal('leaf_dark'));
      break;
    case 'bush':
      g.blob(x, y, 0.9, 0, 1.3, pal('hedge'));
      break;
    case 'planter':
      g.box(x, y, W ?? 1.2, D ?? 1.2, 0, 0.5, r, pal('concrete'));
      g.blob(x, y, 0.6, 0.5, 0.8, pal('hedge'));
      break;
    case 'streetlight':
      g.column(x, y, 0.09, 0, 7, pal('metal_dark'));
      g.box(x + Math.cos(r) * 0.9, y + Math.sin(r) * 0.9, 1.8, 0.25, 6.8, 0.2, r, pal('metal_dark'));
      break;
    case 'parking_light':
      g.column(x, y, 0.1, 0, 6, pal('metal_dark'));
      g.box(x, y, 1, 0.4, 5.9, 0.2, r, pal('metal_dark'));
      break;
    case 'traffic_light':
      g.column(x, y, 0.1, 0, 5, pal('metal_dark'));
      g.box(x, y, 0.35, 0.35, 4, 1.1, r, pal('black'));
      break;
    case 'power_pole':
      g.column(x, y, 0.14, 0, 9, pal('wood'));
      g.box(x, y, 0.2, 1.8, 8.4, 0.15, r, pal('wood'));
      break;
    case 'stop_sign':
      g.column(x, y, 0.05, 0, 2.2, pal('metal'));
      g.box(x, y, 0.08, 0.7, 2.1, 0.7, r, pal('mark_red'));
      break;
    case 'hydrant':
      g.column(x, y, 0.2, 0, 0.7, pal('prop_red'));
      break;
    case 'mailbox':
      g.box(x, y, 0.45, 0.45, 0, 1.1, r, pal('navy'));
      break;
    case 'bin':
      g.column(x, y, 0.3, 0, 0.9, pal('prop_green'));
      break;
    case 'bench':
      g.box(x, y, 1.7, 0.56, 0, 0.5, r, pal('wood'));
      break;
    case 'bus_stop':
      g.box(x, y, 4.2, 1.5, 2.3, 0.15, r, pal('prop_blue'));
      g.box(x, y, 4.2, 0.08, 0, 2.3, r, pal('glass_light'));
      break;
    case 'gas_pump':
      g.box(x, y, 1.4, 0.7, 0, 1.7, r, pal('prop_white'));
      break;
    case 'gas_canopy': {
      const w = W ?? 16, d = D ?? 10;
      g.box(x, y, w, d, 5, 0.8, r, pal('prop_white'));
      const c = Math.cos(r), s = Math.sin(r);
      for (const [u, v] of [[-w / 3, 0], [w / 3, 0]]) g.box(x + u * c - v * s, y + u * s + v * c, 0.5, 0.5, 0, 5, r, pal('metal'));
      break;
    }
    case 'parked_car':
      g.box(x, y, 4.4, 1.8, 0.3, 0.9, r, pal('car_silver'));
      g.box(x, y, 2.2, 1.6, 1.2, 0.5, r, pal('car_glass'));
      break;
    case 'ac_unit':
      g.box(x, y, W ?? 1, D ?? 1, 0, 0.8, r, pal('metal'));
      break;
    case 'container':
      g.box(x, y, W ?? 12, D ?? 2.4, 0, 2.6, r, pal(['rust', 'prop_blue', 'prop_red', 'prop_green'][hashStr(p.id) % 4]));
      break;
    case 'road_closed':
      g.box(x, y, W ?? 2, 0.4, 0, 1, r, pal('prop_orange'));
      break;
    case 'lifeguard_tower':
      g.box(x, y, 3, 3, 0, 4, r, pal('prop_red'));
      break;
    case 'umbrella':
      g.column(x, y, 0.05, 0, 2.2, pal('metal'));
      g.blob(x, y, 1.3, 2, 0.5, pal('umbrella_teal'));
      break;
    case 'dumpster':
      g.box(x, y, W ?? 2, D ?? 1.2, 0, 1.3, r, pal('prop_green'));
      break;
    case 'wheelie_bins':
      g.box(x, y, W ?? 1.6, D ?? 0.7, 0, 1.1, r, pal('plastic_black'));
      break;
    case 'food_truck':
      g.box(x, y, W ?? 6, D ?? 2.4, 0.3, 2.6, r, pal('prop_yellow'));
      break;
    case 'pallets':
    case 'crates':
      g.box(x, y, W ?? 1.2, D ?? 1.2, 0, 0.9, r, pal('wood'));
      break;
    case 'barrels':
      g.column(x, y, 0.35, 0, 1, pal('prop_blue'));
      break;
    case 'hay_bale':
      g.column(x, y, 0.7, 0, 1.2, pal('hat_straw'), 8);
      break;
    case 'tractor':
    case 'forklift':
      g.box(x, y, W ?? 3, D ?? 1.6, 0.4, 1.8, r, pal('prop_orange'));
      break;
    case 'lounger':
      g.box(x, y, W ?? 1.9, D ?? 0.7, 0, 0.35, r, pal('cushion'));
      break;
    case 'cafe_set':
    case 'patio_set':
      g.column(x, y, 0.5, 0, 0.75, pal('prop_white'));
      break;
    case 'fountain':
      g.column(x, y, (W ?? 4) / 2, 0, 0.6, pal('travertine'), 10);
      g.column(x, y, (W ?? 4) / 2 - 0.3, 0.6, 0.01, pal('pool'), 10);
      break;
    case 'shed':
      g.box(x, y, W ?? 3, D ?? 2.5, 0, 2.4, r, pal('wood'));
      break;
    case 'tank':
      g.column(x, y, (W ?? 6) / 2, 0, 6, pal('tank'), 10);
      break;
    case 'boat':
      g.box(x, y, W ?? 6, D ?? 2.2, 0, 1.2, r, pal('prop_white'));
      break;
    case 'trampoline':
      g.column(x, y, (W ?? 3.6) / 2, 0, 0.8, pal('black'), 10);
      break;
    case 'bike_rack':
      g.box(x, y, W ?? 2, 0.3, 0, 0.8, r, pal('metal'));
      break;
    case 'extra':
      if (W && D) g.box(x, y, W, D, 0, 0.8, r, pal('prop_grey'));
      break;
    default:
      break;
  }
}

/** A shape's outline cut to the chunk square (flat [x, y, ...]). Concave shapes may gain zero-width seams, which triangulate fine. */
function clip(s: Shape, x0: number, y0: number, x1: number, y1: number): number[] {
  const b = shapeBox(s);
  if (b.x0 >= x0 && b.x1 <= x1 && b.y0 >= y0 && b.y1 <= y1) return s.pts.flatMap((p) => [p[0], p[1]]);
  if (b.x1 < x0 || b.x0 > x1 || b.y1 < y0 || b.y0 > y1) return [];
  let poly: Vec[] = s.pts;
  const edge = (inside: (p: Vec) => boolean, cut: (a: Vec, b: Vec) => Vec) => {
    const out: Vec[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], c = poly[(i + 1) % poly.length];
      const ia = inside(a), ic = inside(c);
      if (ia) out.push(a);
      if (ia !== ic) out.push(cut(a, c));
    }
    poly = out;
  };
  const atX = (X: number) => (a: Vec, c: Vec): Vec => [X, a[1] + ((c[1] - a[1]) * (X - a[0])) / (c[0] - a[0])];
  const atY = (Y: number) => (a: Vec, c: Vec): Vec => [a[0] + ((c[0] - a[0]) * (Y - a[1])) / (c[1] - a[1]), Y];
  edge((p) => p[0] >= x0, atX(x0));
  if (poly.length) edge((p) => p[0] <= x1, atX(x1));
  if (poly.length) edge((p) => p[1] >= y0, atY(y0));
  if (poly.length) edge((p) => p[1] <= y1, atY(y1));
  return poly.length >= 3 ? poly.flatMap((p) => [p[0], p[1]]) : [];
}
