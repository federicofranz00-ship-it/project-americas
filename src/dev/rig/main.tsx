import { render } from 'preact';
import { useEffect, useReducer, useRef, useState } from 'preact/hooks';
import { Application, Container, Graphics } from 'pixi.js';
import { MapArt } from '../../render/pixi/map/art';
import type { Vec } from '../../map/types';
import { VehicleArt } from '../../render/pixi/vehicles/art';
import { collisionShape, wheelPositions, type VehicleModel } from '../../vehicles/model';
import { emptyRig, VehicleView, type RigState } from '../../render/pixi/vehicles/view';
import '../editor/editor.css';
import './rig.css';

/**
 * /dev/rig: edit a vehicle's rig on top of its art. Pick a part, drag its points (polygon
 * vertices, hinge, lamps, seats, axles), double-click an edge to add a vertex, right-click a
 * vertex to delete it. The preview animates doors and lids so the cut lines can be checked.
 * In dev, Save writes public/vehicles/<id>.json; on the deployed build it downloads the file.
 */

const ROOT = new URL('../../', location.href).href;
const IS_DEV = import.meta.env.DEV;
const HANDLE = 9;

type Part =
  | { k: 'door'; i: number }
  | { k: 'hood' }
  | { k: 'trunk' }
  | { k: 'shape' }
  | { k: 'lights' }
  | { k: 'axles' }
  | { k: 'misc' };

interface Handle {
  p: Vec;
  set: (v: Vec) => void;
  color: number;
  del?: () => void;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const rv = (v: Vec): Vec => [r2(v[0]), r2(v[1])];

function partName(m: VehicleModel, p: Part): string {
  if (p.k === 'door') return `door ${m.doors[p.i]?.id ?? p.i}`;
  return p.k;
}

/** The draggable points of the selected part. */
function handles(m: VehicleModel, p: Part): Handle[] {
  const poly = (pts: Vec[], color: number): Handle[] =>
    pts.map((pt, i) => ({
      p: pt,
      color,
      set: (v) => (pts[i] = rv(v)),
      del: pts.length > 3 ? () => pts.splice(i, 1) : undefined,
    }));
  switch (p.k) {
    case 'door': {
      const d = m.doors[p.i];
      if (!d) return [];
      const hs = poly(d.poly, 0xffd34d);
      hs.push({ p: d.hinge, color: 0xff4d4d, set: (v) => (d.hinge = rv(v)) });
      if (d.seat) hs.push({ p: d.seat, color: 0x4dd2ff, set: (v) => (d.seat = rv(v)) });
      return hs;
    }
    case 'hood':
    case 'trunk': {
      const f = m[p.k];
      if (!f) return [];
      const hs = poly(f.poly, 0xffd34d);
      hs.push({ p: [f.hingeX, 0], color: 0xff4d4d, set: (v) => (f.hingeX = r2(v[0])) });
      return hs;
    }
    case 'shape':
      if (!m.shape) m.shape = collisionShape(m).map((v) => rv(v));
      return poly(m.shape, 0x7dff7d);
    case 'lights': {
      const hs: Handle[] = [];
      m.lights.head.forEach((q, i) => hs.push({ p: q, color: 0xfff3c8, set: (v) => (m.lights.head[i] = rv(v)) }));
      m.lights.tail.forEach((q, i) => hs.push({ p: q, color: 0xff3a2a, set: (v) => (m.lights.tail[i] = rv(v)) }));
      if (m.lightbar) {
        const lb = m.lightbar;
        hs.push({ p: lb.red, color: 0xff2020, set: (v) => (lb.red = rv(v)) });
        hs.push({ p: lb.blue, color: 0x2a5cff, set: (v) => (lb.blue = rv(v)) });
      }
      return hs;
    }
    case 'axles': {
      const a = m.axles;
      return [
        { p: [a.front, -a.halfTrack], color: 0x9bb6ff, set: (v) => ((a.front = r2(v[0])), (a.halfTrack = r2(Math.abs(v[1])))) },
        { p: [a.rear, -a.halfTrack], color: 0x9bb6ff, set: (v) => ((a.rear = r2(v[0])), (a.halfTrack = r2(Math.abs(v[1])))) },
      ];
    }
    case 'misc':
      return [
        { p: m.engine, color: 0xff9a3d, set: (v) => (m.engine = rv(v)) },
        { p: m.exhaust, color: 0xaaaaaa, set: (v) => (m.exhaust = rv(v)) },
      ];
  }
}

function polysOf(m: VehicleModel): { pts: Vec[]; color: number }[] {
  const out = m.doors.map((d) => ({ pts: d.poly, color: 0xffd34d }));
  if (m.hood) out.push({ pts: m.hood.poly, color: 0xff9a3d });
  if (m.trunk) out.push({ pts: m.trunk.poly, color: 0xff9a3d });
  out.push({ pts: collisionShape(m), color: 0x7dff7d });
  return out;
}

class Stage {
  app = new Application();
  world = new Container();
  carLayer = new Container();
  overlay = new Graphics();
  view?: VehicleView;
  art?: MapArt;
  ppm = 120;
  rig?: RigState;
  t = 0;

  async init(host: HTMLElement) {
    await this.app.init({ resizeTo: host, background: 0x3b3f46, antialias: true });
    host.appendChild(this.app.canvas);
    this.app.stage.addChild(this.world);
    this.world.addChild(this.carLayer, this.overlay);
    this.art = await MapArt.load(import.meta.env.BASE_URL);
  }

  layout() {
    const s = this.app.screen;
    this.world.position.set(s.width / 2, s.height / 2);
    this.world.scale.set(this.ppm);
  }

  rebuild(m: VehicleModel, color: number) {
    this.carLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    const tex = new VehicleArt(this.art).get(m);
    this.view = new VehicleView(m, tex, color);
    this.carLayer.addChild(this.view.beams, this.view.root);
    this.rig = emptyRig(m);
  }

  toLocal(sx: number, sy: number): Vec {
    const s = this.app.screen;
    return [(sx - s.width / 2) / this.ppm, (sy - s.height / 2) / this.ppm];
  }
}

interface Anim {
  doors: boolean;
  hood: boolean;
  trunk: boolean;
  lights: boolean;
  bar: boolean;
  steer: boolean;
  overlay: boolean;
}

function App({ stage, ids }: { stage: Stage; ids: string[] }) {
  const host = useRef<HTMLDivElement>(null);
  const [, bump] = useReducer((n: number, _a: void) => n + 1, 0);
  const refresh = () => bump();
  const [id, setId] = useState(new URLSearchParams(location.search).get('id') ?? ids[0]);
  const [model, setModel] = useState<VehicleModel | null>(null);
  const [part, setPart] = useState<Part>({ k: 'door', i: 0 });
  const [anim, setAnim] = useState<Anim>({ doors: false, hood: false, trunk: false, lights: true, bar: true, steer: false, overlay: true });
  const [color, setColor] = useState('#c8102e');
  const [status, setStatus] = useState('');
  const [dirty, setDirty] = useState(false);
  const st = useRef({ drag: null as Handle | null, ready: false });
  const animRef = useRef(anim);
  animRef.current = anim;
  const partRef = useRef(part);
  partRef.current = part;
  const modelRef = useRef(model);
  modelRef.current = model;
  const drawRef = useRef(() => {});

  // stage boot
  useEffect(() => {
    let dead = false;
    stage.init(host.current!).then(() => {
      if (dead) return;
      st.current.ready = true;
      stage.app.ticker.add((tk) => {
        const dt = tk.deltaMS / 1000;
        stage.t += dt;
        stage.layout();
        const v = stage.view, rig = stage.rig;
        if (!v || !rig) return;
        const a = animRef.current;
        const wave = (k: number) => 0.5 - 0.5 * Math.cos(stage.t * k);
        rig.doors = rig.doors.map(() => (a.doors ? wave(1.6) : 0));
        rig.hood = a.hood ? wave(1.3) : 0;
        rig.trunk = a.trunk ? wave(1.3) : 0;
        rig.headlights = a.lights;
        rig.brake = a.lights && Math.sin(stage.t * 1.1) > 0.3;
        rig.indL = a.lights && Math.floor(stage.t * 2.4) % 2 === 0;
        rig.lightbar = a.bar ? stage.t : 0;
        rig.steer = a.steer ? Math.sin(stage.t * 1.4) * 0.55 : 0;
        v.update(rig, dt);
        drawRef.current();
      });
      refresh();
    });
    return () => {
      dead = true;
    };
  }, []);

  // load model
  useEffect(() => {
    fetch(`${ROOT}vehicles/${id}.json?t=${Date.now()}`)
      .then((r) => r.json())
      .then((m: VehicleModel) => {
        setModel(m);
        setDirty(false);
        setPart(m.doors.length ? { k: 'door', i: 0 } : { k: 'hood' });
        history.replaceState(null, '', `?id=${id}`);
      });
  }, [id]);

  useEffect(() => {
    if (model && st.current.ready) stage.rebuild(model, parseInt(color.slice(1), 16));
  }, [model, color, st.current.ready]);

  const drawOverlay = () => {
    const g = stage.overlay;
    g.clear();
    const m = modelRef.current;
    if (!m || !animRef.current.overlay) return;
    const w = 1.5 / stage.ppm;
    for (const { pts, color } of polysOf(m)) g.poly(pts.flatMap((p) => [p[0], p[1]])).stroke({ color, width: w, alpha: 0.55 });
    for (const p of wheelPositions(m)) g.rect(p[0] - m.tire.d / 2, p[1] - m.tire.w / 2, m.tire.d, m.tire.w).stroke({ color: 0x9bb6ff, width: w, alpha: 0.6 });
    const sel = partRef.current;
    const hs = handles(m, sel);
    if (sel.k === 'door' || sel.k === 'hood' || sel.k === 'trunk' || sel.k === 'shape') {
      const poly = hs.filter((h) => h.del !== undefined || h.color === 0xffd34d || h.color === 0x7dff7d).map((h) => h.p);
      if (poly.length >= 3) g.poly(poly.flatMap((p) => [p[0], p[1]])).fill({ color: 0xffd34d, alpha: 0.12 }).stroke({ color: 0xffffff, width: w * 1.6 });
    }
    if (sel.k === 'hood' || sel.k === 'trunk') {
      const f = m[sel.k];
      if (f) g.moveTo(f.hingeX, -m.width / 2 - 0.2).lineTo(f.hingeX, m.width / 2 + 0.2).stroke({ color: 0xff4d4d, width: w * 1.4 });
    }
    for (const h of hs) g.circle(h.p[0], h.p[1], 5 / stage.ppm).fill(h.color).stroke({ color: 0x000000, width: w });
  };

  drawRef.current = drawOverlay;

  const changed = () => {
    setDirty(true);
    refresh();
  };
  const rebuildArt = () => model && stage.rebuild(model, parseInt(color.slice(1), 16));

  // pointer editing
  const onDown = (e: PointerEvent) => {
    if (!model) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const hs = handles(model, part);
    let best: Handle | null = null, bd = HANDLE;
    for (const h of hs) {
      const [hx, hy] = [h.p[0] * stage.ppm + stage.app.screen.width / 2, h.p[1] * stage.ppm + stage.app.screen.height / 2];
      const d = Math.hypot(hx - sx, hy - sy);
      if (d < bd) (bd = d), (best = h);
    }
    if (e.button === 2 && best?.del) {
      best.del();
      rebuildArt();
      changed();
      return;
    }
    if (best) {
      st.current.drag = best;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
  };
  const onMove = (e: PointerEvent) => {
    const h = st.current.drag;
    if (!h) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const v = stage.toLocal(e.clientX - r.left, e.clientY - r.top);
    if (e.shiftKey) (v[0] = Math.round(v[0] * 20) / 20), (v[1] = Math.round(v[1] * 20) / 20);
    h.set(v);
    h.p = v;
    setDirty(true);
  };
  const onUp = () => {
    if (st.current.drag) {
      st.current.drag = null;
      rebuildArt();
      refresh();
    }
  };
  const onDbl = (e: MouseEvent) => {
    if (!model) return;
    const pts = part.k === 'door' ? model.doors[part.i]?.poly : part.k === 'hood' || part.k === 'trunk' ? model[part.k]?.poly : part.k === 'shape' ? model.shape : undefined;
    if (!pts) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const q = stage.toLocal(e.clientX - r.left, e.clientY - r.top);
    // insert into the nearest edge
    let bi = 0, bd = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(a[0] + dx * t - q[0], a[1] + dy * t - q[1]);
      if (d < bd) (bd = d), (bi = i);
    }
    pts.splice(bi + 1, 0, rv(q));
    rebuildArt();
    changed();
  };

  const mirror = () => {
    if (!model || part.k !== 'door') return;
    const d = model.doors[part.i];
    const other = model.doors.find((o) => o !== d && o.side === -d.side && Math.abs(o.hinge[0] - d.hinge[0]) < 0.4);
    if (!other) return setStatus('no opposite door');
    other.poly = d.poly.map(([x, y]) => [x, -y] as Vec);
    other.hinge = [d.hinge[0], -d.hinge[1]];
    other.open = -d.open;
    if (d.seat) other.seat = [d.seat[0], -d.seat[1]];
    rebuildArt();
    changed();
    setStatus(`mirrored to ${other.id}`);
  };

  const save = async () => {
    if (!model) return;
    const json = JSON.stringify(model, null, 2) + '\n';
    if (IS_DEV) {
      const r = await fetch(`/__rig/save?id=${model.id}`, { method: 'POST', body: json });
      setStatus(r.ok ? `saved vehicles/${model.id}.json` : `save failed: ${await r.text()}`);
      if (r.ok) setDirty(false);
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      a.download = `${model.id}.json`;
      a.click();
      setStatus('downloaded (saving to disk needs the dev server)');
    }
  };

  const parts: Part[] = model
    ? [...model.doors.map((_, i) => ({ k: 'door', i }) as Part), ...(model.hood ? [{ k: 'hood' } as Part] : []), ...(model.trunk ? [{ k: 'trunk' } as Part] : []), { k: 'lights' }, { k: 'axles' }, { k: 'misc' }, { k: 'shape' }]
    : [];
  const same = (a: Part, b: Part) => a.k === b.k && (a.k !== 'door' || (b.k === 'door' && a.i === b.i));
  const tog = (k: keyof Anim) => setAnim((a) => ({ ...a, [k]: !a[k] }));
  const door = model && part.k === 'door' ? model.doors[part.i] : undefined;
  const flap = model && (part.k === 'hood' || part.k === 'trunk') ? model[part.k] : undefined;

  return (
    <div class="ed">
      <div class="bar">
        <a class="home" href={`${ROOT}`}>← Game</a>
        <span class="name">Rig editor</span>
        <select value={id} onChange={(e) => setId((e.target as HTMLSelectElement).value)}>
          {ids.map((i) => (
            <option value={i}>{i}</option>
          ))}
        </select>
        <div class="tools">
          {parts.map((p) => (
            <button class={same(p, part) ? 'on' : ''} onClick={() => setPart(p)}>
              {model ? partName(model, p) : ''}
            </button>
          ))}
        </div>
        <span class="spacer" />
        <button class="primary" onClick={save} disabled={!model}>
          Save{dirty ? ' *' : ''}
        </button>
      </div>
      <main>
        <div
          class="rig-stage"
          ref={host}
          onPointerDown={onDown as never}
          onPointerMove={onMove as never}
          onPointerUp={onUp}
          onDblClick={onDbl as never}
          onContextMenu={(e) => e.preventDefault()}
          onWheel={(e) => {
            stage.ppm = Math.max(40, Math.min(400, stage.ppm * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
            refresh();
          }}
        />
        <div class="inspector">
          <h3>{model ? `${model.name} (${model.class})` : 'loading…'}</h3>
          <h4>Preview</h4>
          <div class="row">
            {(['doors', 'hood', 'trunk', 'lights', 'bar', 'steer', 'overlay'] as (keyof Anim)[]).map((k) => (
              <button class={anim[k] ? 'on' : ''} onClick={() => tog(k)}>
                {k}
              </button>
            ))}
          </div>
          <div class="f">
            <span>Paint</span>
            <input type="color" value={color} onInput={(e) => setColor((e.target as HTMLInputElement).value)} />
          </div>
          {door && (
            <>
              <h4>Door {door.id}</h4>
              <div class="f">
                <span>Open (rad)</span>
                <input type="number" step="0.05" value={door.open} onChange={(e) => ((door.open = +(e.target as HTMLInputElement).value), changed())} />
              </div>
              <div class="f">
                <span>Side</span>
                <span>{door.side < 0 ? 'left (driver)' : 'right'}</span>
              </div>
              <button onClick={mirror}>Mirror to the other side</button>
            </>
          )}
          {flap && (
            <>
              <h4>{part.k} lid</h4>
              <div class="f">
                <span>Hinge x</span>
                <input type="number" step="0.01" value={flap.hingeX} onChange={(e) => ((flap.hingeX = +(e.target as HTMLInputElement).value), rebuildArt(), changed())} />
              </div>
            </>
          )}
          {model && (
            <>
              <h4>Body</h4>
              <div class="f">
                <span>Length</span>
                <input type="number" step="0.01" value={model.length} onChange={(e) => ((model.length = +(e.target as HTMLInputElement).value), rebuildArt(), changed())} />
              </div>
              <div class="f">
                <span>Width</span>
                <input type="number" step="0.01" value={model.width} onChange={(e) => ((model.width = +(e.target as HTMLInputElement).value), rebuildArt(), changed())} />
              </div>
              <div class="f">
                <span>Tyre w × d</span>
                <span>
                  <input type="number" step="0.01" style="width:60px" value={model.tire.w} onChange={(e) => ((model.tire.w = +(e.target as HTMLInputElement).value), rebuildArt(), changed())} />
                  <input type="number" step="0.01" style="width:60px" value={model.tire.d} onChange={(e) => ((model.tire.d = +(e.target as HTMLInputElement).value), rebuildArt(), changed())} />
                </span>
              </div>
              <p class="dim">Handling numbers live in the JSON file; tune them with tools/test-vehicles.ts.</p>
            </>
          )}
          <div class="help">
            <p>
              <b>Drag</b> a point to move it (<b>Shift</b> snaps to 5 cm).
            </p>
            <p>
              <b>Double-click</b> near an edge adds a vertex, <b>right-click</b> a vertex deletes it.
            </p>
            <p>Yellow = polygon, red = hinge, cyan = seat. Wheel zooms.</p>
          </div>
        </div>
      </main>
      <div class="bar status">
        <span class="msg">{status}</span>
      </div>
    </div>
  );
}

const stage = new Stage();
fetch(`${ROOT}vehicles/index.json?t=${Date.now()}`)
  .then((r) => r.json())
  .then((ix: { models: string[] }) => render(<App stage={stage} ids={ix.models} />, document.getElementById('app')!));
