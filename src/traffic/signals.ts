import type { Pen } from '../render/api';
import type { Connector, MapGeometry } from '../map/build';
import { hashStr } from '../map/geom';

/**
 * Traffic-light controllers. Every signal junction cycles through its phase groups (the road ends
 * of one axis share a group). Where a group has a multi-lane approach it first gets a protected
 * left-turn phase (green arrow), then the main phase in which left turns may go only on a gap.
 *
 * Lamps register themselves here when their prop view is built (see map/views.ts) and are
 * repainted whenever their state changes.
 */

export type Light = 'green' | 'yellow' | 'red';
/** What a connector may do right now. `yield` = permissive left: go only on a gap. */
export type Go = 'go' | 'yellow' | 'yield' | 'stop';

interface Phase {
  group: number;
  left: boolean;
  green: number;
}

interface Controller {
  phases: Phase[];
  /** Seconds into the whole cycle. */
  t: number;
  cycle: number;
}

const YELLOW = 3;
const ALLRED = 1.5;

export interface Lamp {
  g: Pen;
  node: string;
  group: number;
  key: string;
}

/** Live traffic-light lamps, filled by the prop views. */
export const signalLamps = new Set<Lamp>();

/** Paints a three-light head plus a small arrow lamp. Coordinates match the prop view. */
export function paintLamp(g: Pen, light: Light, arrow: boolean): void {
  g.clear();
  g.circle(4.17, -0.32, 0.15).fill(light === 'red' ? 0xff4b3a : 0x3a1e1a);
  g.circle(4.17, 0, 0.15).fill(light === 'yellow' ? 0xffc42e : 0x3a3220);
  g.circle(4.17, 0.32, 0.15).fill(light === 'green' ? 0x3dff7a : 0x1f3a26);
  if (arrow) {
    // green left arrow next to the head
    g.poly([3.72, -0.32, 3.9, -0.47, 3.9, -0.17]).fill(0x3dff7a);
    g.rect(3.88, -0.36, 0.14, 0.08).fill(0x3dff7a);
  }
  if (light === 'red') g.circle(4.17, -0.32, 0.4).fill({ color: 0xff4b3a, alpha: 0.18 });
  else if (light === 'green') g.circle(4.17, 0.32, 0.4).fill({ color: 0x3dff7a, alpha: 0.18 });
  else g.circle(4.17, 0, 0.4).fill({ color: 0xffc42e, alpha: 0.18 });
}

export class Signals {
  private ctl = new Map<string, Controller>();
  /** Phase group of each signalled road end, by `node|endKey`. */
  private groupOf = new Map<string, number>();

  constructor(geo: MapGeometry) {
    for (const ng of geo.nodes.values()) {
      if (ng.control !== 'signal' || !ng.signalGroups) continue;
      const phases: Phase[] = [];
      ng.signalGroups.forEach((keys, group) => {
        for (const k of keys) this.groupOf.set(`${ng.node.id}|${k}`, group);
        const ends = ng.ends.filter((e) => keys.includes(e.key));
        const incoming = (e: (typeof ends)[number]) => (e.atA ? e.rg.road.lanesB : e.rg.road.lanesF);
        const big = ends.some((e) => incoming(e) >= 2);
        const major = ends.some((e) => e.rg.road.kind === 'avenue' || e.rg.road.kind === 'coastal');
        if (big) phases.push({ group, left: true, green: 6 });
        phases.push({ group, left: false, green: major ? 20 : big ? 16 : 12 });
      });
      const cycle = phases.reduce((s, p) => s + p.green + YELLOW + ALLRED, 0);
      // offset each junction so the city is not in lockstep
      this.ctl.set(ng.node.id, { phases, cycle, t: (hashStr(ng.node.id) % 1000) / 1000 * cycle });
    }
  }

  /** Current phase and how far into it (stage = green / yellow / allred). */
  private now(node: string): { p: Phase; stage: 'green' | 'yellow' | 'allred'; left: number } | null {
    const c = this.ctl.get(node);
    if (!c) return null;
    let t = c.t;
    for (const p of c.phases) {
      const len = p.green + YELLOW + ALLRED;
      if (t < len) {
        if (t < p.green) return { p, stage: 'green', left: p.green - t };
        if (t < p.green + YELLOW) return { p, stage: 'yellow', left: p.green + YELLOW - t };
        return { p, stage: 'allred', left: len - t };
      }
      t -= len;
    }
    return null;
  }

  has(node: string): boolean {
    return this.ctl.has(node);
  }

  /** May a car take this connector now? */
  go(c: Connector): Go {
    const n = this.now(c.node);
    if (!n || c.group === undefined) return 'go';
    const { p, stage } = n;
    if (stage === 'allred' || c.group !== p.group) return 'stop';
    const isLeft = c.turn === 'left' || c.turn === 'uturn';
    if (p.left) {
      if (!isLeft) return 'stop';
      return stage === 'yellow' ? 'yellow' : 'go';
    }
    if (stage === 'yellow') return 'yellow';
    return isLeft ? 'yield' : 'go';
  }

  /**
   * May a pedestrian start across the crosswalk over this road end? Yes while another group has a
   * main (not left-arrow) green with at least `margin` seconds left: the cars of this road end are
   * held at red, and turning cars yield to people on the crossing.
   */
  pedWalk(node: string, key: string, margin = 5): boolean {
    const n = this.now(node);
    const g = this.groupOf.get(`${node}|${key}`);
    if (!n || g === undefined) return true;
    return n.stage === 'green' && !n.p.left && n.p.group !== g && n.left > margin;
  }

  /** Lamp colour and arrow for one approach group. */
  light(node: string, group: number): { light: Light; arrow: boolean } {
    const n = this.now(node);
    if (!n || n.stage === 'allred' || n.p.group !== group) return { light: 'red', arrow: false };
    if (n.p.left) return { light: 'red', arrow: n.stage === 'green' };
    return { light: n.stage === 'yellow' ? 'yellow' : 'green', arrow: false };
  }

  update(dt: number): void {
    for (const c of this.ctl.values()) c.t = (c.t + dt) % c.cycle;
    for (const l of signalLamps) {
      const { light, arrow } = this.light(l.node, l.group);
      const key = light + (arrow ? '+' : '');
      if (key === l.key) continue;
      l.key = key;
      paintLamp(l.g, light, arrow);
    }
  }
}
