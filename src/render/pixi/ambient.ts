import { Container, Sprite } from 'pixi.js';
import type { Game } from '../../game/Game';
import type { PixiWorld } from './world';
import type { Vec } from '../../map/types';
import { frame } from '../../map/roofkit';
import { dist, polyArea } from '../../map/geom';

/**
 * Things that move on their own, for show (world detail Session 8): airliners landing on and taking
 * off from the main runway, and airboats running loops out on the marsh by the swamp tour. They are
 * drawn sprites with a ground shadow, no physics.
 */

interface Flight {
  kind: 'takeoff' | 'landing';
  t: number;
  plane: Sprite;
  shadow: Sprite;
}

interface Airboat {
  boat: Sprite;
  c: Vec;
  rx: number;
  ry: number;
  phase: number;
  speed: number;
}

const smooth = (x: number) => x * x * (3 - 2 * x);

export class Ambient {
  private layer: Container;
  private runway?: { c: Vec; ax: Vec; len: number };
  private flight: Flight | null = null;
  private wait = 20;
  private boats: Airboat[] = [];
  private shack?: Vec;

  constructor(
    game: Game,
    private world: PixiWorld,
  ) {
    this.layer = world.objectLayer;
    const data = game.map?.geo.data;
    if (!data) return;
    // the main runway: the longest runway lot
    let best = 0;
    for (const l of data.lots) {
      if (l.kind !== 'runway') continue;
      const a = Math.abs(polyArea(l.poly));
      if (a <= best) continue;
      best = a;
      const f = frame(l.poly);
      this.runway = { c: f.c, ax: f.ax, len: f.w };
    }
    const sh = data.props.find((p) => p.type === 'extra' && p.sp === 'swamp_shack');
    if (sh) this.shack = [sh.x, sh.y];
  }

  private sprite(id: string, w: number, z: number): Sprite | null {
    const tex = this.world.art.sprite(id);
    if (!tex) return null;
    const s = new Sprite(tex);
    s.anchor.set(0.5);
    s.scale.set(w / tex.width);
    s.zIndex = z;
    this.layer.addChild(s);
    return s;
  }

  update(dt: number, player: Vec): void {
    this.flights(dt, player);
    this.airboats(dt, player);
  }

  /** One flight at a time: a take-off roll and climb-out, or a descent, touchdown and rollout. */
  private flights(dt: number, player: Vec): void {
    const rw = this.runway;
    if (!rw) return;
    if (!this.flight) {
      this.wait -= dt;
      if (this.wait > 0 || dist(player, rw.c) > 1600) return;
      const plane = this.sprite('prop_airliner', 38, 40);
      const shadow = this.sprite('prop_airliner', 38, 6);
      if (!plane || !shadow) return;
      shadow.tint = 0x000000;
      shadow.alpha = 0.3;
      this.flight = { kind: Math.random() < 0.5 ? 'takeoff' : 'landing', t: 0, plane, shadow };
    }
    const f = this.flight;
    f.t += dt;
    const L = rw.len / 2;
    // position along the runway axis (from its west end) and height above it
    let s: number, alt: number;
    if (f.kind === 'takeoff') {
      // 35 s: roll and lift off at 70% of the runway, then climb away
      const k = f.t / 35;
      s = -L + 30 + smooth(Math.min(1, k * 1.25)) * 0.8 * (2 * L) + Math.max(0, k - 0.8) * 2600;
      alt = Math.max(0, (k - 0.45) / 0.55) ** 2 * 160;
      if (k >= 1) return this.endFlight();
    } else {
      // 40 s: come in low from beyond the east end, touch down at 15%, roll to a stop
      const k = f.t / 40;
      const touch = 0.45;
      s = k < touch ? L + (1 - k / touch) * 1400 - 0.15 * 2 * L : L - 0.15 * 2 * L - smooth((k - touch) / (1 - touch)) * 0.55 * 2 * L;
      alt = k < touch ? (1 - k / touch) ** 1.5 * 140 : 0;
      if (k >= 1) return this.endFlight();
    }
    const dir = f.kind === 'takeoff' ? 1 : -1;
    const x = rw.c[0] + rw.ax[0] * s, y = rw.c[1] + rw.ax[1] * s;
    const rot = Math.atan2(rw.ax[1] * dir, rw.ax[0] * dir);
    const up = 1 + alt / 220;
    f.plane.position.set(x, y);
    f.plane.rotation = rot;
    f.plane.scale.set((38 / f.plane.texture.width) * up);
    // the shadow slides away to the south-east as the plane climbs, and fades
    f.shadow.position.set(x + alt * 0.35, y + alt * 0.5);
    f.shadow.rotation = rot;
    f.shadow.alpha = 0.3 * Math.max(0.15, 1 - alt / 200);
  }

  private endFlight(): void {
    const f = this.flight!;
    f.plane.destroy();
    f.shadow.destroy();
    this.flight = null;
    this.wait = 25 + Math.random() * 50;
  }

  /** Two or three airboats circling out on the marsh by the swamp tour, while the player is near. */
  private airboats(dt: number, player: Vec): void {
    const c = this.shack;
    if (!c) return;
    const near = dist(player, c) < 700;
    if (!near) {
      for (const b of this.boats) b.boat.destroy();
      this.boats = [];
      return;
    }
    if (!this.boats.length)
      for (let i = 0; i < 3; i++) {
        const boat = this.sprite('prop_airboat', 5.5, 8);
        if (!boat) return;
        // loops out west of the shack, over the open marsh
        this.boats.push({ boat, c: [c[0] - 140 - i * 90, c[1] + (i - 1) * 120], rx: 70 + i * 25, ry: 40 + i * 15, phase: i * 2.1, speed: 0.11 + i * 0.03 });
      }
    for (const b of this.boats) {
      b.phase += dt * b.speed;
      const x = b.c[0] + Math.cos(b.phase) * b.rx, y = b.c[1] + Math.sin(b.phase * 2) * b.ry * 0.5 + Math.sin(b.phase) * b.ry * 0.5;
      const dx = -Math.sin(b.phase) * b.rx, dy = Math.cos(b.phase * 2) * b.ry + Math.cos(b.phase) * b.ry * 0.5;
      b.boat.position.set(x, y);
      b.boat.rotation = Math.atan2(dy, dx);
    }
  }
}
