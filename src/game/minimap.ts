import type { Game } from './Game';
import type { MapGeometry } from '../map/build';
import { LAYER, shapeBox } from '../map/build';
import { bbox } from '../map/geom';
import type { Building, Vec } from '../map/types';
import type { RoadGraph } from '../traffic/graph';
import { uiStore } from '../ui/store';

/** Flat minimap colours per ground material. */
const COLORS: Record<string, string> = {
  grass: '#5d7d3b',
  dirt: '#7d6b4d',
  concrete: '#8f8a80',
  plaza: '#a49883',
  parking: '#4a4a4f',
  sand: '#cdb987',
  water: '#2a6f8c',
  asphalt: '#2b2b30',
  alley: '#3a3735',
  sidewalk: '#9d978b',
  marsh: '#4f6a3f',
  mangrove: '#34502d',
  crops: '#7a8b46',
  shallows: '#2f82a0',
  shoal: '#3f97aa',
  pool: '#4fc3d9',
  lake: '#2f6f7a',
  barrier: '#8f8a80',
  pavers: '#a26a52',
  gravel: '#8f8b80',
  slab: '#86837b',
  asphalt_old: '#3d3d40',
  boardwalk: '#8c7a5f',
  wetsand: '#b3a074',
  foam: '#3f97aa',
};

/** Every kind of building has its own colour, grouped by family (legend on the full map). */
const LEGEND: [string, [Building['type'], string, string][]][] = [
  ['Homes', [['house', '#cdbfa6', 'House'], ['apartment', '#a99579', 'Apartments']]],
  ['Shops', [['store', '#e6a24f', 'Store'], ['minimarket', '#d98424', 'Minimarket'], ['gas_store', '#f07a2a', 'Gas station'], ['electronics', '#eec24b', 'Electronics'], ['laundromat', '#c8a777', 'Laundromat'], ['barber', '#d98f74', 'Barber'], ['mall', '#c98ae0', 'Mall']]],
  ['Food & night', [['restaurant', '#df6a5c', 'Restaurant'], ['fastfood', '#f0503e', 'Fast food'], ['bar', '#c44874', 'Bar'], ['nightclub', '#9b3fc0', 'Nightclub']]],
  ['Money', [['bank', '#33aa62', 'Bank'], ['jewelry', '#ead03c', 'Jeweller'], ['gunshop', '#a82c22', 'Gun shop']]],
  ['Services', [['police', '#3566d6', 'Police'], ['clinic', '#f2eef4', 'Clinic'], ['pharmacy', '#4fc2a2', 'Pharmacy'], ['gym', '#45a6e0', 'Gym']]],
  ['Stay', [['hotel', '#7d8fe0', 'Hotel'], ['motel', '#a69ad6', 'Motel']]],
  ['Work', [['office', '#87a6bf', 'Office'], ['warehouse', '#6f6c68', 'Warehouse'], ['workshop', '#8d7a62', 'Workshop'], ['garage', '#9e9180', 'Garage']]],
];
const BUILDING: Partial<Record<Building['type'], string>> = Object.fromEntries(LEGEND.flatMap(([, l]) => l.map(([t, c]) => [t, c])));

type LegendHit = { type: Building['type']; x0: number; y0: number; x1: number; y1: number };

/**
 * The colour key, top-left of the full map. Each row can be clicked to pick out that kind of
 * building: the picked row is lit and shows how many there are. Returns the rows' click areas.
 */
function drawLegend(ctx: CanvasRenderingContext2D, s: number, picked: Building['type'] | null, count: number): LegendHit[] {
  const hits: LegendHit[] = [];
  const row = 15 * s, pad = 10 * s, colW = 118 * s;
  const cols = [LEGEND.slice(0, 3), LEGEND.slice(3)];
  const rows = Math.max(...cols.map((c) => c.reduce((n, [, l]) => n + l.length + 1, 0)));
  ctx.fillStyle = 'rgba(12,14,18,0.82)';
  ctx.fillRect(pad, pad, colW * 2 + pad * 2, rows * row + pad * 2);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  cols.forEach((col, ci) => {
    let y = pad * 2 + row / 2 - 2 * s;
    const x = pad * 2 + ci * colW;
    for (const [head, list] of col) {
      ctx.font = `600 ${10.5 * s}px system-ui, sans-serif`;
      ctx.fillStyle = '#8f96a3';
      ctx.fillText(head.toUpperCase(), x, y);
      y += row;
      ctx.font = `${12 * s}px system-ui, sans-serif`;
      for (const [type, c, name] of list) {
        const on = type === picked;
        if (on) {
          ctx.fillStyle = 'rgba(255,255,255,0.16)';
          ctx.fillRect(x - 4 * s, y - row / 2, colW - 4 * s, row);
        }
        ctx.fillStyle = c;
        ctx.fillRect(x, y - 5 * s, 11 * s, 10 * s);
        ctx.fillStyle = on ? '#ffffff' : picked ? '#9aa0aa' : '#d8dce3';
        ctx.font = `${on ? '700 ' : ''}${12 * s}px system-ui, sans-serif`;
        ctx.fillText(on ? `${name} (${count})` : name, x + 17 * s, y);
        hits.push({ type, x0: x - 4 * s, y0: y - row / 2, x1: x - 8 * s + colW, y1: y + row / 2 });
        y += row;
      }
    }
  });
  return hits;
}

/** Overview pixels per meter (the whole map is pre-rendered once). */
const MAP_PPM = 0.32;
/** The sharper local map around the player: size (m) and resolution. */
const LOCAL_M = 1000;
const LOCAL_PPM = 1.4;
/** On-screen meters shown across the minimap diameter (the wheel over the minimap zooms it). */
const VIEW_M = 260;
const VIEW_MIN = 110, VIEW_MAX = 1800;
/** Past this, the minimap draws from the overview instead of the sharper local map. */
const LOCAL_VIEW_MAX = 560;
/** CSS size of the minimap. */
const SIZE = 190;

const ROUTE = '#c77dff';

/**
 * North-up circular minimap in the bottom-right corner. The whole district is drawn once into an
 * offscreen canvas; each frame copies the window around the player and draws a facing arrow.
 * M opens the full map, where a click sets a GPS waypoint (the route is drawn on both) and a
 * double-click teleports. The wheel
 * zooms either map; the full map also pans by dragging.
 */
export class Minimap {
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private overview: HTMLCanvasElement;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);
  private timer = 0;
  waypoint: Vec | null = null;
  route: Vec[][] | null = null;
  private routeT = 0;
  private bigT = 0;
  private big = document.createElement('canvas');
  bigOpen = false;
  private player: Vec = [0, 0];
  private index: ShapeGrid;
  private local: { cv: HTMLCanvasElement; x0: number; y0: number } | null = null;
  /** Meters across the minimap. */
  private viewM = VIEW_M;
  /** Full map: zoom over the fitted view, and the world point at the window centre. */
  private bigZoom = 1;
  private bigCenter: Vec | null = null;
  private drag: { x: number; y: number; c: Vec; moved: boolean } | null = null;
  private detail: { cv: HTMLCanvasElement; x0: number; y0: number; x1: number; y1: number; ppm: number } | null = null;
  private detailTimer = 0;
  /** Double-click on the full map: called with the world point (the game moves the player). */
  onTeleport: ((p: Vec) => void) | null = null;
  private lastClick: { t: number; x: number; y: number; prev: Vec | null } | null = null;
  /** The kind of building picked in the legend (shown lit on the full map), and the legend's rows. */
  highlight: Building['type'] | null = null;
  private legendHits: LegendHit[] = [];
  private legendAt(e: MouseEvent): LegendHit | undefined {
    const x = e.offsetX * this.dpr, y = e.offsetY * this.dpr;
    return this.legendHits.find((h) => x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1);
  }

  /** A sharper map of the area around the player, redrawn when they get near its edge. */
  private localAround(x: number, y: number): { cv: HTMLCanvasElement; x0: number; y0: number } | null {
    const L = this.local;
    const margin = Math.max(VIEW_M, this.viewM * 0.6);
    if (L && Math.abs(x - (L.x0 + LOCAL_M / 2)) < LOCAL_M / 2 - margin && Math.abs(y - (L.y0 + LOCAL_M / 2)) < LOCAL_M / 2 - margin) return L;
    const x0 = x - LOCAL_M / 2, y0 = y - LOCAL_M / 2;
    this.local = { cv: renderArea(this.geo, this.index, x0, y0, x0 + LOCAL_M, y0 + LOCAL_M, LOCAL_PPM, L?.cv), x0, y0 };
    return this.local;
  }
  /** Police search circle and police car positions (from game.police), for both maps. */
  private cops: { zone: { c: Vec; r: number } | null; lostK: number; cars: Vec[]; heli: Vec | null } = { zone: null, lostK: 0, cars: [], heli: null };
  private facing = 0;

  constructor(
    mount: HTMLElement,
    private geo: MapGeometry,
    private graph: RoadGraph,
  ) {
    this.canvas.className = 'minimap';
    this.canvas.width = this.canvas.height = Math.round(SIZE * this.dpr);
    this.canvas.style.width = this.canvas.style.height = `${SIZE}px`;
    mount.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.index = new ShapeGrid(geo);
    this.overview = renderOverview(geo, this.index);
    this.big.className = 'bigmap';
    this.big.style.display = 'none';
    mount.appendChild(this.big);
    this.big.addEventListener('contextmenu', (e) => e.preventDefault());
    this.big.addEventListener('mousedown', (e) => {
      if (e.button === 2) {
        this.setWaypoint(null);
        this.drawBig();
        return;
      }
      // a row of the legend: pick out (or stop picking out) that kind of building
      const hit = this.legendAt(e);
      if (hit) {
        this.highlight = this.highlight === hit.type ? null : hit.type;
        this.drawBig();
        return;
      }
      // left button: a click sets the waypoint, a drag pans the map
      this.drag = { x: e.clientX, y: e.clientY, c: this.bigCentre(), moved: false };
    });
    this.big.addEventListener('mousemove', (e) => {
      if (!this.drag) this.big.style.cursor = this.legendAt(e) ? 'pointer' : '';
    });
    window.addEventListener('mousemove', (e) => {
      const d = this.drag;
      if (!d || !this.bigOpen) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 5) return;
      d.moved = true;
      const k = this.bigFit().k / this.dpr;
      this.bigCenter = [d.c[0] - dx / k, d.c[1] - dy / k];
      this.drawBig();
    });
    window.addEventListener('mouseup', (e) => {
      const d = this.drag;
      this.drag = null;
      if (!d || d.moved || !this.bigOpen || e.button !== 0) return;
      const w = this.fromBig(e.offsetX * this.dpr, e.offsetY * this.dpr);
      if (e.target !== this.big) return;
      // a second click on the same spot: teleport there (and undo what the first click did)
      const lc = this.lastClick;
      const now = performance.now();
      if (lc && now - lc.t < 400 && Math.hypot(e.clientX - lc.x, e.clientY - lc.y) < 8 && this.onTeleport) {
        this.lastClick = null;
        this.setWaypoint(lc.prev);
        this.toggleBig(false);
        this.onTeleport(w);
        return;
      }
      this.lastClick = { t: now, x: e.clientX, y: e.clientY, prev: this.waypoint };
      if (this.waypoint && Math.hypot(w[0] - this.waypoint[0], w[1] - this.waypoint[1]) < 12 / Math.sqrt(this.bigZoom)) this.setWaypoint(null);
      else this.setWaypoint(w);
      this.drawBig();
    });
    this.big.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        // zoom about the point under the cursor
        const sx = e.offsetX * this.dpr, sy = e.offsetY * this.dpr;
        const before = this.fromBig(sx, sy);
        this.bigCenter = this.bigCentre();
        this.bigZoom = Math.min(24, Math.max(1, this.bigZoom * Math.pow(1.25, -Math.sign(e.deltaY))));
        const after = this.fromBig(sx, sy);
        this.bigCenter = [this.bigCenter[0] + before[0] - after[0], this.bigCenter[1] + before[1] - after[1]];
        this.drawBig();
      },
      { passive: false },
    );
    this.canvas.title = 'Scroll to zoom the minimap';
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.viewM = Math.min(VIEW_MAX, Math.max(VIEW_MIN, this.viewM * Math.pow(1.2, Math.sign(e.deltaY))));
        this.timer = 1;
      },
      { passive: false },
    );
  }

  setWaypoint(p: Vec | null): void {
    this.waypoint = p;
    this.route = null;
    this.routeT = 0;
    if (p) this.findRoute();
  }

  toggleBig(open = !this.bigOpen): void {
    this.bigOpen = open;
    // (it opens on the player, at the zoom it was left at)
    if (open && this.bigZoom > 1) this.bigCenter = [...this.player];
    this.big.style.display = open ? 'block' : 'none';
    if (open) this.drawBig();
  }

  /** Shortest drive from the player to the waypoint over the lane graph. */
  private findRoute(): void {
    if (!this.waypoint) return;
    const from = this.graph.nearest(this.player, this.facing, 40) ?? this.graph.nearest(this.player, undefined, 80);
    const to = this.graph.nearest(this.waypoint, undefined, 80);
    this.route = from && to ? this.graph.route(from, to) : null;
  }

  // full map: the district fitted to the window
  private bigFit(): { k: number; ox: number; oy: number } {
    const { x0, y0, x1, y1 } = this.geo.data.bounds;
    const W = this.big.width, H = this.big.height;
    const k = Math.min(W / (x1 - x0), (H - 40 * this.dpr) / (y1 - y0)) * 0.94 * this.bigZoom;
    const c = this.bigCentre();
    return { k, ox: W / 2 - c[0] * k, oy: (H - 40 * this.dpr) / 2 - c[1] * k };
  }

  /** The world point at the full map's centre (the whole map's centre until zoomed or dragged). */
  private bigCentre(): Vec {
    const { x0, y0, x1, y1 } = this.geo.data.bounds;
    if (this.bigZoom <= 1.001) return [(x0 + x1) / 2, (y0 + y1) / 2];
    const c = this.bigCenter ?? [(x0 + x1) / 2, (y0 + y1) / 2];
    return [Math.min(x1, Math.max(x0, c[0])), Math.min(y1, Math.max(y0, c[1]))];
  }

  private fromBig(x: number, y: number): Vec {
    const f = this.bigFit();
    return [(x - f.ox) / f.k, (y - f.oy) / f.k];
  }

  private drawBig(): void {
    const cv = this.big;
    cv.width = Math.round(window.innerWidth * this.dpr);
    cv.height = Math.round(window.innerHeight * this.dpr);
    const ctx = cv.getContext('2d')!;
    const f = this.bigFit();
    const { x0, y0, x1, y1 } = this.geo.data.bounds;
    ctx.fillStyle = 'rgba(8,10,14,0.92)';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.overview, f.ox + x0 * f.k, f.oy + y0 * f.k, (x1 - x0) * f.k, (y1 - y0) * f.k);
    // zoomed in: a sharper drawing of what is on screen, made once the view settles
    if (f.k > MAP_PPM * 1.4) {
      const vx0 = -f.ox / f.k, vy0 = -f.oy / f.k, vx1 = (cv.width - f.ox) / f.k, vy1 = (cv.height - f.oy) / f.k;
      const D = this.detail;
      if (D && D.x0 <= vx0 && D.y0 <= vy0 && D.x1 >= vx1 && D.y1 >= vy1 && D.ppm >= Math.min(f.k, 2.5) * 0.7)
        ctx.drawImage(D.cv, f.ox + D.x0 * f.k, f.oy + D.y0 * f.k, (D.x1 - D.x0) * f.k, (D.y1 - D.y0) * f.k);
      else {
        if (D) ctx.drawImage(D.cv, f.ox + D.x0 * f.k, f.oy + D.y0 * f.k, (D.x1 - D.x0) * f.k, (D.y1 - D.y0) * f.k);
        clearTimeout(this.detailTimer);
        this.detailTimer = window.setTimeout(() => {
          const pad = 0.25 * (vx1 - vx0), ppm = Math.min(f.k, 2.5);
          const bx0 = Math.max(x0, vx0 - pad), by0 = Math.max(y0, vy0 - pad), bx1 = Math.min(x1, vx1 + pad), by1 = Math.min(y1, vy1 + pad);
          this.detail = { cv: renderArea(this.geo, this.index, bx0, by0, bx1, by1, ppm, this.detail?.cv), x0: bx0, y0: by0, x1: bx1, y1: by1, ppm };
          if (this.bigOpen) this.drawBig();
        }, 150);
      }
    }
    const lit = this.highlight ? this.geo.data.buildings.filter((b) => b.type === this.highlight) : [];
    if (this.highlight) this.drawHighlight(ctx, f, lit);
    ctx.save();
    ctx.setTransform(f.k, 0, 0, f.k, f.ox, f.oy);
    this.drawRoute(ctx, 5 * this.dpr / f.k);
    // (a kind of building picked: the icons would bury it)
    if (!this.highlight) this.drawMarkers(ctx, f.k, true);
    this.drawPolice(ctx, f.k, performance.now() / 1000);
    ctx.restore();
    const toS = (p: Vec): Vec => [f.ox + p[0] * f.k, f.oy + p[1] * f.k];
    if (this.waypoint) drawPin(ctx, toS(this.waypoint), this.dpr * 1.3);
    // neighbourhood names, fading out once zoomed right in
    const la = f.k < 0.9 ? 1 : Math.max(0, 1 - (f.k - 0.9) / 0.6);
    if (la > 0) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${Math.round(12 * this.dpr)}px system-ui, sans-serif`;
      ctx.lineJoin = 'round';
      const used: number[][] = [];
      const lh = 14 * this.dpr;
      for (const l of this.geo.data.labels ?? []) {
        const [sx, sy] = toS([l.x, l.y]);
        if (sx < -100 || sy < -20 || sx > cv.width + 100 || sy > cv.height + 20) continue;
        const txt = l.name.toUpperCase().split('').join('\u200A');
        // names that would run into one already drawn wait until the map is zoomed in further
        const hw = ctx.measureText(txt).width / 2 + 4 * this.dpr;
        if (used.some(([x0, y0, x1, y1]) => sx + hw > x0 && sx - hw < x1 && sy + lh / 2 > y0 && sy - lh / 2 < y1)) continue;
        used.push([sx - hw, sy - lh / 2, sx + hw, sy + lh / 2]);
        ctx.globalAlpha = la;
        ctx.lineWidth = 3.5 * this.dpr;
        ctx.strokeStyle = 'rgba(10,12,16,0.85)';
        ctx.strokeText(txt, sx, sy);
        ctx.fillStyle = '#f2ead8';
        ctx.fillText(txt, sx, sy);
      }
      ctx.globalAlpha = 1;
    }
    drawArrow(ctx, toS(this.player), this.facing, 8 * this.dpr);
    this.legendHits = drawLegend(ctx, this.dpr, this.highlight, lit.length);
    ctx.font = `${13 * this.dpr}px system-ui, sans-serif`;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#c8ccd4';
    ctx.textAlign = 'center';
    ctx.fillText('Click to set a waypoint  ·  double-click to teleport  ·  right-click or click the pin to clear  ·  scroll to zoom, drag to move  ·  M or Esc to close', cv.width / 2, cv.height - 16 * this.dpr);
  }

  /**
   * The picked kind of building: the rest of the map dimmed, each one filled in its colour with a
   * white outline, and a ring round it so the small ones still show on the zoomed-out map.
   */
  private drawHighlight(ctx: CanvasRenderingContext2D, f: { k: number; ox: number; oy: number }, lit: Building[]): void {
    const cv = this.big;
    const col = BUILDING[this.highlight!] ?? '#ffffff';
    ctx.fillStyle = 'rgba(8,10,14,0.6)';
    ctx.fillRect(0, 0, cv.width, cv.height);
    const pulse = 0.6 + 0.4 * Math.sin(performance.now() / 250);
    for (const b of lit) {
      let cx = 0, cy = 0;
      ctx.beginPath();
      b.poly.forEach(([x, y], i) => {
        const sx = f.ox + x * f.k, sy = f.oy + y * f.k;
        cx += sx;
        cy += sy;
        if (i) ctx.lineTo(sx, sy);
        else ctx.moveTo(sx, sy);
      });
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
      ctx.lineWidth = 1.5 * this.dpr;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      cx /= b.poly.length;
      cy /= b.poly.length;
      let r = 0;
      for (const [x, y] of b.poly) r = Math.max(r, Math.hypot(f.ox + x * f.k - cx, f.oy + y * f.k - cy));
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(r + 3 * this.dpr, 8 * this.dpr), 0, Math.PI * 2);
      ctx.lineWidth = 2.5 * this.dpr;
      ctx.strokeStyle = col;
      ctx.globalAlpha = pulse;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  /**
   * The police search area: a circle flashing red and blue (it fades as the police are about to
   * give up), and a blip for every police car. Drawn in world coordinates; `k` is px per metre.
   */
  private markers: { p: Vec; glyph: string; color: string; big?: boolean }[] = [];

  /** Map icons: pawn shops, the fence, ATMs (`big`: full map only). */
  setMarkers(m: { p: Vec; glyph: string; color: string; big?: boolean }[]): void {
    this.markers = m;
  }

  private drawMarkers(ctx: CanvasRenderingContext2D, k: number, big: boolean): void {
    const r = ((big ? 6.5 : 5.5) * this.dpr) / k;
    ctx.font = `bold ${(big ? 9 : 8) * this.dpr / k}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const m of this.markers) {
      // (ATMs: only once zoomed in, or they bury the map)
      if (m.big && (!big || k < 0.8)) continue;
      ctx.beginPath();
      ctx.arc(m.p[0], m.p[1], m.big ? r * 0.75 : r, 0, Math.PI * 2);
      ctx.fillStyle = m.color;
      ctx.fill();
      ctx.lineWidth = (1.2 * this.dpr) / k;
      ctx.strokeStyle = '#0b0d12';
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.fillText(m.glyph, m.p[0], m.p[1] + 0.3 / k);
    }
  }

  private drawPolice(ctx: CanvasRenderingContext2D, k: number, time: number): void {
    const { zone, lostK, cars, heli } = this.cops;
    const red = Math.floor(time * 2.5) % 2 === 0;
    if (zone) {
      const a = 1 - lostK * 0.6;
      ctx.beginPath();
      ctx.arc(zone.c[0], zone.c[1], zone.r, 0, Math.PI * 2);
      ctx.fillStyle = red ? `rgba(230,57,70,${0.2 * a})` : `rgba(69,123,227,${0.2 * a})`;
      ctx.fill();
      ctx.lineWidth = (2.5 * this.dpr) / k;
      ctx.setLineDash([(7 * this.dpr) / k, (5 * this.dpr) / k]);
      ctx.strokeStyle = red ? `rgba(255,90,100,${0.95 * a})` : `rgba(110,160,255,${0.95 * a})`;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const dot = (p: Vec, r: number, fill: string) => {
      ctx.beginPath();
      ctx.arc(p[0], p[1], (r * this.dpr) / k, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = (1.5 * this.dpr) / k;
      ctx.strokeStyle = '#0b0d12';
      ctx.stroke();
    };
    cars.forEach((p, i) => dot(p, 4, (Math.floor(time * 4) + i) % 2 ? '#ff4d5a' : '#4d8dff'));
    if (heli) dot(heli, 5.5, '#ffffff');
  }

  private drawRoute(ctx: CanvasRenderingContext2D, w: number): void {
    if (!this.route) return;
    ctx.lineJoin = ctx.lineCap = 'round';
    for (const [col, lw] of [
      ['rgba(20,10,30,0.8)', w * 1.7],
      [ROUTE, w],
    ] as const) {
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.beginPath();
      for (const piece of this.route) piece.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
  }

  update(game: Game, dt: number): void {
    this.timer += dt;
    if (this.timer < 1 / 30) return;
    this.timer = 0;
    const player = game.ecs.query('player', 'transform')[0];
    if (player === undefined) return;
    const t = game.ecs.get(player, 'transform')!;
    const c = game.ecs.get(player, 'character');
    const bd = game.vehicles?.boarding;
    const car = bd?.driving && bd.vehicle !== null ? game.ecs.get(bd.vehicle, 'transform') : undefined;
    this.player = [t.x, t.y];
    const pol = game.police;
    this.cops.zone = pol && pol.stars > 0 && pol.searching ? pol.zone : null;
    this.cops.lostK = pol?.lostK ?? 0;
    this.cops.cars = [];
    if (pol && pol.stars > 0)
      for (const u of pol.units) {
        if (u.mode === 'leave') continue;
        const ct = game.ecs.get(u.car, 'transform');
        if (ct) this.cops.cars.push([ct.x, ct.y]);
      }
    this.cops.heli = pol?.stars ? pol.heliPos : null;
    this.facing = car ? car.angle : (c?.facing ?? t.angle);
    // GPS: re-route now and then, and clear the waypoint on arrival
    if (this.waypoint) {
      if (Math.hypot(this.waypoint[0] - t.x, this.waypoint[1] - t.y) < 18) {
        this.setWaypoint(null);
        uiStore.set({ toast: { text: 'You have arrived', id: Date.now() } });
      } else if ((this.routeT -= 1 / 30) <= 0) {
        this.routeT = 1;
        this.findRoute();
      }
    }
    if (this.bigOpen) {
      // keep the police circle and blips moving while the full map is open
      if (this.cops.zone || this.cops.cars.length) {
        if ((this.bigT -= 1 / 30) <= 0) (this.bigT = 0.25), this.drawBig();
      }
      return;
    }
    const ctx = this.ctx;
    const px = this.canvas.width;
    const scale = px / this.viewM; // canvas px per meter
    const { x0, y0 } = this.geo.data.bounds;
    ctx.save();
    ctx.clearRect(0, 0, px, px);
    ctx.beginPath();
    ctx.arc(px / 2, px / 2, px / 2 - 2 * this.dpr, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#1d3f52';
    ctx.fillRect(0, 0, px, px);
    // Copy the detailed local window (redrawn as the player moves on), else the overview.
    ctx.imageSmoothingEnabled = true;
    const loc = this.viewM <= LOCAL_VIEW_MAX ? this.localAround(t.x, t.y) : null;
    if (loc) {
      const k = scale / LOCAL_PPM;
      ctx.drawImage(loc.cv, px / 2 - (t.x - loc.x0) * scale, px / 2 - (t.y - loc.y0) * scale, loc.cv.width * k, loc.cv.height * k);
    } else {
      const k = scale / MAP_PPM;
      ctx.drawImage(this.overview, px / 2 - (t.x - x0) * MAP_PPM * k, px / 2 - (t.y - y0) * MAP_PPM * k, this.overview.width * k, this.overview.height * k);
    }
    // GPS route and waypoint.
    ctx.save();
    ctx.translate(px / 2, px / 2);
    ctx.scale(scale, scale);
    ctx.translate(-t.x, -t.y);
    this.drawRoute(ctx, 4.5 * this.dpr / scale);
    this.drawMarkers(ctx, scale, false);
    this.drawPolice(ctx, scale, performance.now() / 1000);
    ctx.restore();
    if (this.waypoint) {
      let wx = (this.waypoint[0] - t.x) * scale, wy = (this.waypoint[1] - t.y) * scale;
      const r = px / 2 - 12 * this.dpr;
      const d = Math.hypot(wx, wy);
      if (d > r) (wx *= r / d), (wy *= r / d);
      drawPin(ctx, [px / 2 + wx, px / 2 + wy], this.dpr);
    }
    // Facing arrow.
    ctx.translate(px / 2, px / 2);
    ctx.rotate(this.facing);
    const a = 7 * this.dpr;
    ctx.beginPath();
    ctx.moveTo(a * 1.3, 0);
    ctx.lineTo(-a * 0.8, a * 0.8);
    ctx.lineTo(-a * 0.4, 0);
    ctx.lineTo(-a * 0.8, -a * 0.8);
    ctx.closePath();
    ctx.fillStyle = '#ffd34d';
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 1.5 * this.dpr;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    // Rim and north marker.
    ctx.beginPath();
    ctx.arc(px / 2, px / 2, px / 2 - 2 * this.dpr, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(10,10,14,0.85)';
    ctx.lineWidth = 4 * this.dpr;
    ctx.stroke();
    ctx.font = `bold ${11 * this.dpr}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.arc(px / 2, 9 * this.dpr, 8 * this.dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText('N', px / 2, 9.5 * this.dpr);
  }

  destroy(): void {
    this.canvas.remove();
    this.big.remove();
  }
}

function drawPin(ctx: CanvasRenderingContext2D, [x, y]: Vec, k: number): void {
  ctx.beginPath();
  ctx.arc(x, y - 9 * k, 6 * k, Math.PI * 0.85, Math.PI * 0.15, false);
  ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fillStyle = ROUTE;
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 1.5 * k;
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y - 9 * k, 2.3 * k, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
}

function drawArrow(ctx: CanvasRenderingContext2D, [x, y]: Vec, rot: number, a: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  ctx.moveTo(a * 1.3, 0);
  ctx.lineTo(-a * 0.8, a * 0.8);
  ctx.lineTo(-a * 0.4, 0);
  ctx.lineTo(-a * 0.8, -a * 0.8);
  ctx.closePath();
  ctx.fillStyle = '#ffd34d';
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** Draws ground, lots, roads and buildings of the whole map into one canvas. */
function renderOverview(geo: MapGeometry, index: ShapeGrid): HTMLCanvasElement {
  const { x0, y0, x1, y1 } = geo.data.bounds;
  return renderArea(geo, index, x0, y0, x1, y1, MAP_PPM);
}

/** Shapes and buildings bucketed in coarse cells, for drawing parts of the map. */
class ShapeGrid {
  static CELL = 256;
  shapes = new Map<string, number[]>();
  buildings = new Map<string, number[]>();
  constructor(geo: MapGeometry) {
    const C = ShapeGrid.CELL;
    const put = (m: Map<string, number[]>, i: number, b: { x0: number; y0: number; x1: number; y1: number }) => {
      for (let x = Math.floor(b.x0 / C); x <= Math.floor(b.x1 / C); x++)
        for (let y = Math.floor(b.y0 / C); y <= Math.floor(b.y1 / C); y++) {
          const k = `${x},${y}`;
          const l = m.get(k);
          if (!l) m.set(k, [i]);
          else l.push(i);
        }
    };
    geo.shapes.forEach((s, i) => {
      if (s.layer > LAYER.ISLAND || s.layer === LAYER.CURB || !COLORS[s.mat]) return;
      put(this.shapes, i, shapeBox(s));
    });
    geo.data.buildings.forEach((b, i) => put(this.buildings, i, bbox(b.poly)));
  }
  /** Indices in draw order (a shape spanning several cells appears once). */
  query(m: Map<string, number[]>, x0: number, y0: number, x1: number, y1: number): number[] {
    const C = ShapeGrid.CELL;
    const out = new Set<number>();
    for (let x = Math.floor(x0 / C); x <= Math.floor(x1 / C); x++)
      for (let y = Math.floor(y0 / C); y <= Math.floor(y1 / C); y++) for (const i of m.get(`${x},${y}`) ?? []) out.add(i);
    return [...out].sort((a, b) => a - b);
  }
}

function renderArea(geo: MapGeometry, index: ShapeGrid, x0: number, y0: number, x1: number, y1: number, ppm: number, reuse?: HTMLCanvasElement): HTMLCanvasElement {
  const cv = reuse ?? document.createElement('canvas');
  cv.width = Math.ceil((x1 - x0) * ppm);
  cv.height = Math.ceil((y1 - y0) * ppm);
  const ctx = cv.getContext('2d')!;
  ctx.setTransform(ppm, 0, 0, ppm, -x0 * ppm, -y0 * ppm);
  ctx.fillStyle = COLORS[geo.data.ground] ?? COLORS.grass;
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  const poly = (pts: [number, number][]) => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  };
  for (const i of index.query(index.shapes, x0, y0, x1, y1)) {
    const s = geo.shapes[i];
    if (s.layer === LAYER.GROUND && s.mat === geo.data.ground) continue;
    poly(s.pts);
    ctx.fillStyle = COLORS[s.mat];
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 0.8;
  for (const i of index.query(index.buildings, x0, y0, x1, y1)) {
    const b = geo.data.buildings[i];
    poly(b.poly);
    ctx.fillStyle = BUILDING[b.type] ?? '#b9b2a6';
    ctx.fill();
    if (ppm > 0.6) ctx.stroke();
  }
  return cv;
}
