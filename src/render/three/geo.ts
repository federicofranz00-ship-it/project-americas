/**
 * Triangle soup builder for the 3D renderer, free of three.js so a worker can use it. Takes map
 * coordinates (x, y) and a height; writes three.js order (x, height, y). Colours are linear RGB.
 */
import earcut from 'earcut';

export interface RGB {
  r: number;
  g: number;
  b: number;
}

/** An sRGB hex colour as linear RGB (what vertex colours want). */
export function linear(hex: number): RGB {
  const f = (c: number) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return { r: f((hex >> 16) & 255), g: f((hex >> 8) & 255), b: f(hex & 255) };
}

export function shade(c: RGB, k: number): RGB {
  return { r: c.r * k, g: c.g * k, b: c.b * k };
}

export interface Arrays {
  pos: Float32Array;
  /** Linear RGB, as floats or (compact) bytes 0..255. */
  col: Float32Array | Uint8Array;
  /** As floats or (compact) signed bytes -127..127. */
  nrm: Float32Array | Int8Array;
}

export class Geo {
  pos: number[] = [];
  col: number[] = [];

  get count(): number {
    return this.pos.length / 3;
  }

  tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, c: RGB): void {
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    this.col.push(c.r, c.g, c.b, c.r, c.g, c.b, c.r, c.g, c.b);
  }

  /** A quad from four corners given as [x, height, y] (three.js order), in order around. */
  quad(a: number[], b: number[], c: number[], d: number[], col: RGB): void {
    this.tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], col);
    this.tri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], col);
  }

  /** A flat polygon (map coordinates) at height h, or at heights from `hAt`. */
  flat(pts: number[], h: number, c: RGB, hAt?: (x: number, y: number) => number): void {
    if (pts.length < 6) return;
    const idx = earcut(pts);
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 2, b = idx[i + 1] * 2, d = idx[i + 2] * 2;
      const H = (k: number) => (hAt ? hAt(pts[k], pts[k + 1]) : h);
      this.tri(pts[a], H(a), pts[a + 1], pts[b], H(b), pts[b + 1], pts[d], H(d), pts[d + 1], c);
    }
  }

  /** A vertical face from (ax, ay) to (bx, by), heights z0..z1. */
  wall(ax: number, ay: number, bx: number, by: number, z0: number, z1: number, c: RGB): void {
    this.tri(ax, z0, ay, bx, z0, by, bx, z1, by, c);
    this.tri(ax, z0, ay, bx, z1, by, ax, z1, ay, c);
  }

  /** A polygon raised into a prism from z0 to z1. */
  prism(pts: number[], z0: number, z1: number, top: RGB, side: RGB = top): void {
    const n = pts.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.wall(pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1], z0, z1, side);
    }
    this.flat(pts, z1, top);
  }

  /** A box centred at (x, y), `w` along the heading r, `d` across, from z0 up by h. */
  box(x: number, y: number, w: number, d: number, z0: number, h: number, r: number, c: RGB, side: RGB = c): void {
    const cs = Math.cos(r), sn = Math.sin(r);
    const pts: number[] = [];
    for (const [u, v] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]) pts.push(x + u * cs - v * sn, y + u * sn + v * cs);
    this.prism(pts, z0, z0 + h, c, side);
  }

  /** An upright n-sided column (trunks, poles, tanks). */
  column(x: number, y: number, r: number, z0: number, h: number, c: RGB, n = 6): void {
    const pts: number[] = [];
    for (let i = 0; i < n; i++) pts.push(x + Math.cos((i / n) * Math.PI * 2) * r, y + Math.sin((i / n) * Math.PI * 2) * r);
    this.prism(pts, z0, z0 + h, c);
  }

  /** A faceted blob (tree crowns, bushes): a squashed double pyramid. */
  blob(x: number, y: number, r: number, z0: number, h: number, c: RGB): void {
    const n = 6;
    const zt = z0 + h, zm = z0 + h * 0.45;
    const ring: [number, number][] = [];
    for (let i = 0; i < n; i++) ring.push([x + Math.cos((i / n) * Math.PI * 2 + 0.3) * r, y + Math.sin((i / n) * Math.PI * 2 + 0.3) * r]);
    const dark = shade(c, 0.82);
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n];
      this.tri(a[0], zm, a[1], b[0], zm, b[1], x, zt, y, i % 2 ? c : dark);
      this.tri(a[0], zm, a[1], x, z0, y, b[0], zm, b[1], dark);
    }
  }

  /** Typed arrays with flat (per-face) normals; `compact` stores colours and normals in bytes. */
  arrays(compact = false): Arrays {
    const pos = new Float32Array(this.pos);
    const nrm = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i += 9) {
      const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2];
      const vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      for (let k = 0; k < 9; k += 3) {
        nrm[i + k] = nx;
        nrm[i + k + 1] = ny;
        nrm[i + k + 2] = nz;
      }
    }
    if (!compact) return { pos, col: new Float32Array(this.col), nrm };
    const col = new Uint8Array(this.col.length);
    for (let i = 0; i < col.length; i++) col[i] = Math.round(Math.min(1, Math.max(0, this.col[i])) * 255);
    const n8 = new Int8Array(nrm.length);
    for (let i = 0; i < n8.length; i++) n8[i] = Math.round(nrm[i] * 127);
    return { pos, col, nrm: n8 };
  }
}
