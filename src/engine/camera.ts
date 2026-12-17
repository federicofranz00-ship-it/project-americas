import type { GameRenderer, Projection } from '../render/api';
import { PPM } from './units';

/**
 * Top-down camera in world meters.
 * Follows a target smoothly, leads toward where the target is heading,
 * and zooms out as the target moves faster.
 */
export class Camera {
  x = 0;
  y = 0;
  /** Current effective zoom (1 = 32 px per meter). */
  zoom = 1.6;
  /** Zoom the player picked with the wheel / keys. */
  userZoom = 1.6;
  minZoom = 0.32; // (0.35 / 1.1: 10% further out)
  maxZoom = 2.5;
  /** How strongly speed pulls the zoom out. */
  speedZoomFactor = 0.012;
  /** Seconds of velocity look-ahead. */
  lookAhead = 0.35;
  /** Follow stiffness (higher = snappier). */
  followRate = 6;
  zoomRate = 2.5;

  private shakeAmp = 0;
  /** Steady road rumble at high speed (m). */
  private rumble = 0;
  private rumbleT = 0;
  private shakeT = 0;
  viewW = 1;
  viewH = 1;
  /** Set by a tilted 3D renderer: screen points and the view are found by casting onto the ground. */
  private proj?: Projection;

  resize(w: number, h: number): void {
    this.viewW = w;
    this.viewH = h;
  }

  snapTo(x: number, y: number): void {
    this.x = x;
    this.y = y;
  }

  /**
   * @param tx,ty target position (m)
   * @param vx,vy target velocity (m/s)
   * @param aimX,aimY optional extra offset (m), e.g. toward the mouse
   */
  follow(
    dt: number,
    tx: number,
    ty: number,
    vx: number,
    vy: number,
    aimX = 0,
    aimY = 0,
  ): void {
    const speed = Math.hypot(vx, vy);
    const goalX = tx + vx * this.lookAhead + aimX;
    const goalY = ty + vy * this.lookAhead + aimY;
    const k = 1 - Math.exp(-this.followRate * dt);
    this.x += (goalX - this.x) * k;
    this.y += (goalY - this.y) * k;

    const goalZoom = clamp(this.userZoom / (1 + speed * this.speedZoomFactor), this.minZoom, this.maxZoom);
    const kz = 1 - Math.exp(-this.zoomRate * dt);
    this.zoom += (goalZoom - this.zoom) * kz;

    // past ~110 km/h the view trembles a little, more the faster you go
    this.rumble = clamp((speed - 30) / 50, 0, 1) * 0.06;
    this.rumbleT += dt;
    if (this.shakeAmp > 0) {
      this.shakeT += dt;
      this.shakeAmp = Math.max(0, this.shakeAmp - dt * 2.5);
    }
  }

  shake(amount: number): void {
    this.shakeAmp = Math.min(1.5, this.shakeAmp + amount);
  }

  zoomBy(steps: number): void {
    this.userZoom = clamp(this.userZoom * Math.pow(0.9, steps), this.minZoom, this.maxZoom);
  }

  /** Pixels per meter on screen right now. */
  get scale(): number {
    return PPM * this.zoom;
  }

  apply(gfx: GameRenderer): void {
    this.proj = gfx.projection;
    const s = this.scale;
    const ru = this.rumble, rt = this.rumbleT;
    const sx = (this.shakeAmp > 0 ? Math.sin(this.shakeT * 53) * this.shakeAmp * 0.25 : 0) + ru * (Math.sin(rt * 37) + 0.5 * Math.sin(rt * 91));
    const sy = (this.shakeAmp > 0 ? Math.cos(this.shakeT * 47) * this.shakeAmp * 0.25 : 0) + ru * (Math.cos(rt * 41) + 0.5 * Math.sin(rt * 83));
    gfx.setView(this.x + sx, this.y + sy, s, this.viewW, this.viewH);
  }

  screenToWorld(px: number, py: number): { x: number; y: number } {
    if (this.proj) return this.proj.screenToWorld(px, py);
    const s = this.scale;
    return { x: (px - this.viewW / 2) / s + this.x, y: (py - this.viewH / 2) / s + this.y };
  }

  /** Visible world rectangle in meters (for culling and streaming). */
  viewRect(margin = 0): { x0: number; y0: number; x1: number; y1: number } {
    if (this.proj) return this.proj.viewRect(margin);
    const hw = this.viewW / 2 / this.scale + margin;
    const hh = this.viewH / 2 / this.scale + margin;
    return { x0: this.x - hw, y0: this.y - hh, x1: this.x + hw, y1: this.y + hh };
  }
}

function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}
