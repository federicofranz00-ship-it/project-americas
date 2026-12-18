import { useEffect, useState } from 'preact/hooks';
import { settings, uiStore, type GfxSettings, type UIState, type VehicleHud } from './store';
import { InventoryScreen } from './Inventory';
import { CasingBar, MinigameView, ShopView } from './Crime';
import { AtmView, Money, OutfitView, SavedMark } from './Economy';
import type { DriftHud } from '../vehicles/drift';
import { BannerView, FocusCard, HurtFlash, Radio, Stars, Vitals, Wheel } from './Hud';

export function App() {
  const [s, setS] = useState<UIState>(uiStore.state);
  useEffect(() => uiStore.subscribe(setS), []);

  return (
    <>
      <div class="brand">PROJECT AMERICAS <span>pre-alpha</span></div>
      <div class="dev-links">
        <a href="dev/editor/index.html">Map editor →</a>
        <a href="dev/gallery/index.html">Asset gallery →</a>
        <a href="dev/rig/index.html">Vehicle rigs →</a>
      </div>
      {s.debug && s.stats && <DebugOverlay s={s.stats} />}
      {s.location && <div class="location">{s.location}</div>}
      {s.casing !== null && <CasingBar k={s.casing} />}
      {s.minigame && <MinigameView m={s.minigame} />}
      {s.shop && <ShopView s={s.shop} />}
      {s.money && <Money m={s.money} />}
      {s.atm && <AtmView a={s.atm} />}
      {s.outfit && <OutfitView o={s.outfit} />}
      <SavedMark at={s.saved} />
      {s.clock && <div class="clock">{s.clock}</div>}
      {s.focus && <FocusCard f={s.focus} />}
      {s.prompts.length > 0 && (
        <div class="prompts">
          {s.prompts.map((p) => (
            <div class="prompt" key={p.key}>
              <kbd>{p.key}</kbd>
              <span>{p.hold ? `Hold · ${p.text}` : p.text}</span>
              {p.hold && <i style={{ width: `${p.progress * 100}%` }} />}
            </div>
          ))}
        </div>
      )}
      {s.combat && <HurtFlash c={s.combat} />}
      {s.combat && <Vitals c={s.combat} />}
      {s.wheel && <Wheel w={s.wheel} />}
      {s.banner && <BannerView b={s.banner} />}
      {s.wanted && <Stars w={s.wanted} />}
      <Radio lines={s.radio} />
      {s.vehicle && <Speedo v={s.vehicle} />}
      {s.drift && <DriftView d={s.drift} />}
      {s.toast && <Toast key={s.toast.id} text={s.toast.text} />}
      <InventoryScreen />
      <Controls driving={!!s.vehicle} />
      {s.paused && (
        <div class="pause">
          <h1>Paused</h1>
          <p>Press Esc or P to resume</p>
          <div class="setting">
            <span>Game</span>
            <button onClick={() => settings.save()}>Save</button>
            <button onClick={() => settings.load()}>Load</button>
            <button onClick={() => confirm('Start a new game? Your save will be deleted.') && settings.newGame()}>New game</button>
          </div>
          <div class="setting">
            <span>Traffic</span>
            {[
              ['Off', 0],
              ['Light', 0.5],
              ['Normal', 1],
              ['Heavy', 1.6],
            ].map(([label, d]) => (
              <button key={label} class={s.density === d ? 'on' : ''} onClick={() => settings.setDensity(d as number)}>
                {label}
              </button>
            ))}
          </div>
          {s.gfx && <GfxMenu g={s.gfx} />}
        </div>
      )}
    </>
  );
}

function GfxMenu({ g }: { g: GfxSettings }) {
  const row = <K extends 'shadows' | 'res' | 'range'>(label: string, k: K, opts: [string, GfxSettings[K]][]) => (
    <div class="setting">
      <span>{label}</span>
      {opts.map(([l, v]) => (
        <button key={l} class={g[k] === v ? 'on' : ''} onClick={() => settings.setGfx({ [k]: v } as Partial<GfxSettings>)}>
          {l}
        </button>
      ))}
    </div>
  );
  return (
    <>
      {row('Shadows', 'shadows', [['Off', 'off'], ['Low', 'low'], ['High', 'high']])}
      {row('Resolution', 'res', [['Low', 'low'], ['Medium', 'medium'], ['High', 'high']])}
      {row('Draw distance', 'range', [['Near', 'near'], ['Normal', 'normal'], ['Far', 'far']])}
      <div class="setting">
        <span>Night glow</span>
        <button class={g.glow ? 'on' : ''} onClick={() => settings.setGfx({ glow: true })}>On</button>
        <button class={!g.glow ? 'on' : ''} onClick={() => settings.setGfx({ glow: false })}>Off</button>
      </div>
    </>
  );
}

function Toast({ text }: { text: string }) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setOn(false), 2600);
    return () => clearTimeout(t);
  }, []);
  return on ? <div class="toast">{text}</div> : null;
}

function DebugOverlay({ s }: { s: NonNullable<UIState['stats']> }) {
  return (
    <div class="debug">
      <div><b>{s.fps}</b> fps · {s.steps} steps/frame · {s.renderer}</div>
      <div>entities {s.entities} · bodies {s.bodies}</div>
      <div>pos {s.x.toFixed(1)}, {s.y.toFixed(1)} m</div>
      <div>speed {s.speedKmh.toFixed(1)} km/h · {s.moveState}</div>
      <div>zoom {s.zoom.toFixed(2)} · input {s.device}</div>
      <div>map {s.map}</div>
      <div class="hint">F3 hides debug · F4 lane graph</div>
    </div>
  );
}

function DriftView({ d }: { d: DriftHud }) {
  const n = (x: number) => x.toLocaleString('en-US');
  return (
    <div class={`drift ${d.state}`}>
      {d.state === 'live' && (
        <>
          <div class="drift-label">
            DRIFT {d.mult > 1 && <b class="mult">×{d.mult}</b>}
          </div>
          <div class="drift-score">{n(d.score)}</div>
          <div class="drift-meter">
            <i style={{ width: `${Math.round(d.angle * 100)}%` }} />
          </div>
        </>
      )}
      {d.state === 'banked' && (
        <>
          <div class="drift-score">+{n(d.score)}</div>
          <div class="drift-label">{d.newBest ? 'New best drift!' : `best ${n(d.best)}`}</div>
        </>
      )}
      {d.state === 'lost' && <div class="drift-label lost">Crashed: drift lost</div>}
    </div>
  );
}

function Speedo({ v }: { v: VehicleHud }) {
  const bars = 14;
  const lit = Math.round(v.rpm * bars);
  return (
    <div class="speedo">
      <div class="speedo-name">{v.name}</div>
      <div class="speedo-main">
        <b>{v.kmh}</b>
        <span>km/h</span>
        <i class="gear">{v.gear}</i>
      </div>
      <div class="revs">
        {Array.from({ length: bars }, (_, i) => (
          <s key={i} class={i < lit ? (i >= bars - 2 ? 'on red' : i >= bars - 4 ? 'on amber' : 'on') : ''} />
        ))}
      </div>
      <div class="speedo-row">
        <span class={`ind ${v.indicator === 'left' || v.indicator === 'hazard' ? 'on' : ''}`}>◀</span>
        <span class={`lamp ${v.lights ? 'on' : ''}`}>●</span>
        {v.police && <span class={`siren ${v.siren ? 'on' : ''}`}>◆</span>}
        <span class={`ind ${v.indicator === 'right' || v.indicator === 'hazard' ? 'on' : ''}`}>▶</span>
        <span class="health"><i style={{ width: `${v.health * 100}%`, background: v.health > 0.5 ? '#6fd36f' : v.health > 0.25 ? '#e8b53a' : '#e0453a' }} /></span>
      </div>
    </div>
  );
}

function Controls({ driving }: { driving: boolean }) {
  const [open, setOpen] = useState(true);
  if (!open)
    return (
      <button class="controls-toggle" onClick={() => setOpen(true)}>
        Controls
      </button>
    );
  if (driving)
    return (
      <div class="controls">
        <button class="close" onClick={() => setOpen(false)} aria-label="Hide controls">×</button>
        <div><kbd>W</kbd><kbd>S</kbd> throttle · brake / reverse</div>
        <div><kbd>A</kbd><kbd>D</kbd> steer · <kbd>Space</kbd> handbrake</div>
        <div><kbd>E</kbd> get out (at speed: bail out)</div>
        <div><kbd>H</kbd> horn · <kbd>L</kbd> lights · <kbd>G</kbd> siren</div>
        <div><kbd>Z</kbd><kbd>C</kbd> indicators · <kbd>X</kbd> hazards</div>
        <div><kbd>Right mouse</kbd> + <kbd>Click</kbd> shoot out of a side window</div>
        <div><kbd>M</kbd> map · click to set a GPS waypoint</div>
        <div class="muted">Pad: RT / LT throttle and brake, A handbrake</div>
      </div>
    );
  return (
    <div class="controls">
      <button class="close" onClick={() => setOpen(false)} aria-label="Hide controls">×</button>
      <div><kbd>WASD</kbd> move</div>
      <div><kbd>Shift</kbd> sprint · <kbd>Alt</kbd> walk</div>
      <div><kbd>Right mouse</kbd> aim · <kbd>Click</kbd> shoot / punch / swing</div>
      <div><kbd>T</kbd> focus on someone · then <kbd>E</kbd> talk · <kbd>Q</kbd> taunt</div>
      <div><kbd>R</kbd> reload · hold <kbd>F</kbd> weapon wheel · <kbd>1</kbd>–<kbd>7</kbd> pick</div>
      <div><kbd>Wheel</kbd> / <kbd>+</kbd><kbd>-</kbd> zoom</div>
      <div><kbd>E</kbd> / <kbd>Q</kbd> interact, get in cars</div>
      <div><kbd>Tab</kbd> / <kbd>I</kbd> inventory · <kbd>Q</kbd> at the back: trunk</div>
      <div><kbd>C</kbd> crouch (cover) · <kbd>X</kbd> hands up</div>
      <div>Double-click a medkit or armour in the inventory to use it</div>
      <div><kbd>Right mouse</kbd> at someone: threaten · <kbd>E</kbd> take wallet</div>
      <div>Gun on a store clerk: hold-up · <kbd>E</kbd> register, safe · <kbd>Q</kbd> at an ATM: skimmer · <kbd>W</kbd> in a parked car: hotwire</div>
      <div><kbd>E</kbd> at an ATM: bank · at a store counter: buy, try on clothes · safehouse (H): sleep to save, park cars in its garage</div>
      <div>Wanted: break line of sight and leave the search zone, or respray at a garage (<kbd>Q</kbd>)</div>
      <div><kbd>M</kbd> map and GPS (double-click to teleport) · <kbd>Esc</kbd> pause · <kbd>F3</kbd> debug (<kbd>F7</kbd> weapons, <kbd>F8</kbd>/<kbd>F9</kbd> wanted)</div>
      <div class="muted">Gamepad supported</div>
    </div>
  );
}
