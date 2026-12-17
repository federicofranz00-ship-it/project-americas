/**
 * Interiors in 3D (phase 3 stand-in): floors, waist-high walls (a cut-away view, so the camera sees
 * in), and furniture as boxes the size of their colliders. Real models come with phase 8. An upper
 * floor is drawn at its height in the building (the building below it stays, cut at that height),
 * the roof on the building's roof.
 */
import * as THREE from 'three';
import type { Drawable, InteriorView } from '../api';
import type { Building } from '../../map/types';
import type { FloorMat, FloorPlan } from '../../interior/plan';
import { WALL_EXT, WALL_INT } from '../../interior/plan';
import { spec, type ItemType } from '../../interior/furniture';
import { Geo, type RGB } from './geo';
import { TNode, toGeometry } from './scene';
import { pal, palHex } from './palette';
import { solid } from './actors';
import { levelHeight } from './buildings';

const WALL_H = 1.2;
const FLOORS: Record<FloorMat, string> = {
  wood: 'wood',
  tile: 'travertine',
  carpet: 'cloth_grey',
  linoleum: 'slab',
  concrete: 'concrete',
  bath: 'stucco_sky',
  checker: 'mark_white',
  roof: 'membrane',
};

export class ThreeInterior implements InteriorView {
  readonly node: TNode;
  private mesh?: THREE.Mesh;
  private mat: THREE.MeshStandardMaterial;
  /** Height of the floor shown (m, before the flattening of tall things), and whether it is the roof. */
  h = 0;
  onRoof = false;
  /** Door leaves of this floor (lifted with it). */
  private parts = new Set<TNode>();

  constructor(
    readonly b: Building,
    private add: (d: TNode) => void,
  ) {
    this.node = new TNode('object');
    this.node.visible = false;
    // (the same draw order as the 2D interior: above the dimming of the outside)
    this.node.zIndex = 35;
    this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85, side: THREE.DoubleSide });
  }

  draw(plan: FloorPlan, level: number, onRoof: boolean): void {
    this.clear();
    this.h = levelHeight(this.b, level);
    this.onRoof = onRoof;
    const f = plan.frame;
    this.node.position.set(f.o[0], f.o[1]);
    this.node.rotation = f.angle;
    const g = new Geo();
    const rect = (r: [number, number, number, number]) => [r[0], r[1], r[2], r[1], r[2], r[3], r[0], r[3]];
    // (on the roof the building's own roof is the floor)
    for (const room of plan.rooms) g.flat(rect(room.r), 0.05, pal(FLOORS[room.floor] ?? 'slab'));
    for (const s of plan.stairs) g.flat(rect(s.r), 0.08, pal(s.kind === 'elevator' ? 'metal' : 'concrete_dark'));
    const wall = pal('stucco_white'), ext = pal('stucco_grey');
    for (const w of plan.walls) this.slab(g, w.a, w.b, w.exterior ? WALL_EXT : WALL_INT, WALL_H, w.exterior ? ext : wall);
    for (const w of plan.windows) this.slab(g, w.a, w.b, WALL_EXT * 0.6, WALL_H, pal('glass_light'));
    const c = new THREE.Color();
    for (const it of plan.items) {
      const s = spec(it.type);
      if (s.hidden) continue;
      const [w, d] = it.rot % 2 ? [s.d, s.w] : [s.w, s.d];
      const h = s.floor ? 0.03 : s.tall ? 1.9 : 0.8;
      g.box(it.c[0], it.c[1], w, d, 0.05, h, 0, c.set(s.color));
    }
    if (g.count) {
      this.mesh = new THREE.Mesh(toGeometry(g), this.mat);
      this.mesh.receiveShadow = true;
      this.mesh.userData.shared = true;
      // (in the same draw pass as the node: over the dimming of the outside)
      this.mesh.layers.mask = this.node.obj.layers.mask;
      this.node.obj.add(this.mesh);
    }
  }

  private slab(g: Geo, a: [number, number], b: [number, number], t: number, h: number, c: RGB): void {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
    if (l < 0.01) return;
    g.box((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, l, t, 0.05, h, Math.atan2(dy, dx), c);
  }

  /** Puts this floor (and its doors) at height y. */
  lift(y: number): void {
    if (this.mesh) this.mesh.position.y = y;
    for (const p of this.parts) {
      if (p.destroyed) this.parts.delete(p);
      else p.obj.position.y = y;
    }
  }

  clear(): void {
    if (this.mesh) {
      this.mesh.geometry.dispose();
      this.mesh.removeFromParent();
      this.mesh = undefined;
    }
  }

  destroy(): void {
    this.clear();
    this.mat.dispose();
    this.node.destroy({ children: true });
  }

  itemSize(type: ItemType): [number, number] {
    const s = spec(type);
    return [s.w, s.d];
  }

  doorLeaf(len: number, glass: boolean): Drawable {
    const n = new TNode('object');
    n.zIndex = 9;
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, WALL_H + 0.4, 0.08), solid(palHex(glass ? 'glass_light' : 'door_wood')));
    m.position.y = (WALL_H + 0.4) / 2;
    m.castShadow = true;
    n.obj.add(m);
    this.add(n);
    this.parts.add(n);
    return n;
  }

  garageDoor(len: number): Drawable {
    const n = new TNode('object');
    n.zIndex = 9;
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, 2.5, 0.12), solid(palHex('garage_door')));
    m.position.y = 1.25;
    m.castShadow = true;
    n.obj.add(m);
    this.add(n);
    return n;
  }

  setGarageOpen(d: Drawable, open: boolean): void {
    const m = (d as TNode).obj.children[0];
    if (m) m.position.y = open ? 2.5 + 1.25 : 1.25;
    if (m) m.scale.y = open ? 0.15 : 1;
  }

  show(k: number): void {
    this.node.visible = k > 0.01;
  }
}
