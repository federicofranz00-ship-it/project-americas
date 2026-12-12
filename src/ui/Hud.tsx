import type { Banner, CombatHud, FocusHud, RadioHud, WantedHud, WheelHud } from './store';

const BASE = import.meta.env.BASE_URL;

/** Health, armour, the weapon in hand and its ammo (bottom right, above the clock). */
export function Vitals({ c }: { c: CombatHud }) {
  const low = c.hp < 0.3;
  return (
    <div class="vitals">
      <div class="vit-weapon">
        {c.weapon !== 'fists' && <img src={`${BASE}assets/sprites/itm_${c.weapon}.png`} onError={(e) => ((e.currentTarget as HTMLImageElement).style.display = 'none')} />}
        <span class="vit-name">{c.name}</span>
        {c.mag >= 0 && (
          <span class={`vit-ammo ${c.mag === 0 ? 'empty' : ''}`}>
            <b>{c.mag}</b> / {c.reserve}
          </span>
        )}
      </div>
      {!!c.mods?.length && (
        <div class="vit-mods">
          {c.mods.map((m) => (
            <img key={m} title={m} src={`${BASE}assets/sprites/${m}.png`} onError={(e) => ((e.currentTarget as HTMLImageElement).style.display = 'none')} />
          ))}
        </div>
      )}
      {c.reload >= 0 && (
        <div class="vit-reload">
          <i style={{ width: `${c.reload * 100}%` }} />
        </div>
      )}
      <div class={`vit-bar hp ${low ? 'low' : ''}`}>
        <i style={{ width: `${c.hp * 100}%` }} />
      </div>
      <div class="vit-bar armor">
        <i style={{ width: `${c.armor * 100}%` }} />
      </div>
    </div>
  );
}

/** Red edge flash when hurt, and a steady red tint when close to death. */
export function HurtFlash({ c }: { c: CombatHud }) {
  const a = Math.max(c.hurt * 0.55, c.hp < 0.25 ? (0.25 - c.hp) * 1.6 : 0);
  if (a <= 0.01) return null;
  return <div class="hurt" style={{ opacity: a }} />;
}

/** The weapon wheel: hold F (or LB) and point at a slot. */
export function Wheel({ w }: { w: WheelHud }) {
  const n = w.items.length;
  const R = 150;
  return (
    <div class="wheel">
      <div class="wheel-ring" />
      {w.items.map((it, i) => {
        const a = (i / n) * Math.PI * 2 - Math.PI / 2;
        return (
          <div key={it.id} class={`wheel-slot ${i === w.sel ? 'sel' : ''}`} style={{ transform: `translate(${Math.cos(a) * R}px, ${Math.sin(a) * R}px)` }}>
            {it.id === 'fists' ? <span class="wheel-fist">✊</span> : <img src={`${BASE}assets/sprites/itm_${it.id}.png`} />}
            <span>{it.name}</span>
            {it.ammo && <em>{it.ammo}</em>}
          </div>
        );
      })}
      <div class="wheel-centre">{w.items[w.sel]?.name ?? ''}</div>
    </div>
  );
}

export function BannerView({ b }: { b: Banner }) {
  return (
    <div class={`banner ${b.tone}`}>
      <h1>{b.title}</h1>
      <p>{b.sub}</p>
    </div>
  );
}

/** Wanted stars (top right); they blink while the police search, with the arrest bar under them. */
export function Stars({ w }: { w: WantedHud }) {
  return (
    <div class={`stars ${w.search ? 'search' : ''}`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} class={i <= w.stars ? 'on' : ''}>
          ★
        </span>
      ))}
      {w.status && <div class="wanted-status">{w.status}</div>}
      {w.arrest > 0 && (
        <div class="arrest">
          <i style={{ width: `${w.arrest * 100}%` }} />
        </div>
      )}
    </div>
  );
}

/** Police radio chatter (left, under the debug corner). */
export function Radio({ lines }: { lines: RadioHud[] }) {
  if (!lines.length) return null;
  return (
    <div class="radio">
      {lines.map((l) => (
        <div key={l.id} class="radio-line">
          <b>{l.who}:</b> {l.text}
        </div>
      ))}
    </div>
  );
}

const MOOD_LABEL: Record<string, string> = { cheerful: 'cheerful', chatty: 'chatty', tired: 'tired', grumpy: 'grumpy', hurried: 'in a hurry', bored: 'bored', nervous: 'nervous', dreamy: 'daydreaming' };

/** Who the player is focused on, and what has been said. */
export function FocusCard({ f }: { f: FocusHud }) {
  return (
    <div class="focus-card">
      <div class="focus-head">
        <b>{f.name}</b>
        <span class="focus-mood">{MOOD_LABEL[f.mood] ?? f.mood}</span>
      </div>
      <div class="focus-bio">{f.bio}</div>
      {f.log.length > 0 && (
        <div class="focus-log">
          {f.log.map((l, i) => (
            <div key={i} class={l.who === 'you' ? 'you' : 'them'}>
              {l.who === 'you' ? 'You: ' : ''}
              {l.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
