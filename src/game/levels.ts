import type { Game } from './Game';
import type { Entity } from '../engine/ecs';
import { setBodyLevel } from '../engine/physics';
import { Z_DECK } from '../render/layers';
import { Z_VEHICLE } from '../vehicles/vehicle';
import { Z_CHARACTER } from './player';
import type { Lane } from '../map/build';
import { laneLevel } from '../map/levels';

/**
 * Who is on the ground (0) and who is up on an elevated deck (1). Cars and the player change
 * level on ramps (see src/map/levels.ts); people in a car share its level. A level-1 body only
 * collides with railings and other level-1 bodies, and is drawn above the deck.
 */
export class Levels {
  private lv = new Map<Entity, 0 | 1>();
  private sweep = 0;

  constructor(private game: Game) {}

  of(e: Entity): 0 | 1 {
    return this.lv.get(e) ?? 0;
  }

  set(e: Entity, level: 0 | 1): void {
    if (this.of(e) === level && this.lv.has(e)) return;
    if (level) this.lv.set(e, 1);
    else this.lv.delete(e);
    const b = this.game.ecs.get(e, 'body');
    if (b) setBodyLevel(b, level);
    this.applyZ(e);
  }

  /** Level for something placed on a lane at arc length s (traffic and police spawns). */
  static ofLane(lane: Lane, s: number): 0 | 1 {
    return laneLevel(lane, s);
  }

  /** Before each physics step: ramps switch levels, the deck keeps them. */
  fixed(): void {
    const { ecs } = this.game;
    const idx = this.game.map?.geo.levels;
    if (!idx?.any) return;
    for (const e of ecs.query('vehicle', 'transform', 'body')) {
      const t = ecs.req(e, 'transform');
      const cur = this.of(e);
      const n = idx.next(cur, [t.x, t.y]);
      if (n !== cur) this.set(e, n);
      const v = ecs.req(e, 'vehicle');
      for (const o of v.occupants) if (this.of(o) !== n) this.set(o, n);
    }
    for (const e of ecs.query('player', 'transform', 'body')) {
      const t = ecs.req(e, 'transform');
      const cur = this.of(e);
      const n = idx.next(cur, [t.x, t.y]);
      if (n !== cur) this.set(e, n);
    }
    if (++this.sweep % 300 === 0) for (const e of this.lv.keys()) if (!ecs.alive.has(e)) this.lv.delete(e);
  }

  /** After other systems set draw order: lift level-1 cars and people above the deck. */
  update(): void {
    for (const e of this.lv.keys()) if (this.game.ecs.alive.has(e)) this.applyZ(e);
  }

  private applyZ(e: Entity): void {
    const { ecs } = this.game;
    const view = ecs.get(e, 'view');
    const up = this.of(e) === 1;
    const veh = ecs.get(e, 'vehicle');
    if (veh) {
      if (view) view.zIndex = up ? Z_DECK + 1 : Z_VEHICLE;
      veh.view.setRaised(up);
    } else if (view) view.zIndex = up ? Z_DECK + 2 : Z_CHARACTER;
  }
}
