import type { Pen } from '../render/api';
import type { Game } from '../game/Game';
import type { Vec } from '../map/types';
import { Z_CHARACTER } from '../game/player';
import { inventory } from '../inventory/inventory';
import { modal } from '../crime/minigames';
import { storeName } from '../crime/stores';
import { uiStore, type FocusHud } from '../ui/store';
import type { Ped, Peds } from './peds';
import { makePersona, PLAYER_TALK, PLAYER_TAUNT, SCARED_OF_WANTED, staffTaunt, talkLine, tauntReply, temperOf, type Persona } from './persona';

/**
 * Focusing on someone (T): they stop and look at you, a card says who they are, and you can
 * talk to them (E, the conversation goes on with each press) or taunt them (Q): hot-headed
 * people square up and fight, cool ones walk off, timid ones run (and may call the police),
 * staff threaten to call the police and then do.
 */

const CALM = new Set(['walk', 'wait', 'idle', 'work', 'hail', 'chat']);
const RANGE = 6;
const KEEP = 9;

const TIPS: Partial<Record<string, string[]>> = {
  jewelry: ['The {name} {where} keeps the good pieces in the back cases. Not that I would know.', 'Ever been in the {name} {where}? The glass is thicker than my apartment walls.'],
  bank: ['The bank {where} has a vault on the ground floor. Everyone in the neighbourhood knows it.', "Don't use the ATM outside the bank {where} at night. Just saying."],
  gunshop: ['If you need protection, the {name} {where} sells everything. Suppressors too, I heard.', 'The {name} {where}: the owner keeps a shotgun under the counter. Be polite.'],
  gas_store: ['The gas station {where} — the night clerk sleeps through half his shift.', 'Cheapest gas is at the station {where}. Coffee tastes like the gas, though.'],
  nightclub: ['The club {where} gets wild after midnight. Bring cash; they don’t take cards at the door.', "If you're going out, the club {where} is the place. Line's long before eleven."],
  mall: ['The mall {where} has a little of everything. Watch out for the security guys, they’re bored.', 'I lose whole afternoons in the mall {where}.'],
  minimarket: ['The {name} {where} is open all night. Owner keeps the cash in a safe out back.'],
  police: ['Police station is {where}. Cops everywhere around there, so drive nice.'],
  clinic: ['If you get hurt, the clinic {where} patches people up. No questions, mostly.'],
};
const GENERIC_TIPS = [
  'Half the ATMs downtown have skimmers glued on. Always wiggle the card slot.',
  'Cops patrol the big avenues more at night. The back streets, not so much.',
  'If the police are on you, get out of sight and lay low. They give up eventually.',
  'You can get a car resprayed at a garage. Ask me how I know. Actually, don’t.',
  'The marina’s full of boats nobody uses. Rich people, right?',
];

export class Focus {
  target: Ped | null = null;
  private ring: Pen;
  private endT = -1;
  private lastSig = '';

  constructor(
    private game: Game,
    private peds: Peds,
  ) {
    this.ring = game.gfx.pen('object');
    this.ring.zIndex = Z_CHARACTER - 1;
  }

  persona(pd: Ped): Persona {
    return (pd.persona ??= makePersona(pd.seed ?? ((pd.e * 0.6180339) % 1), pd.look ?? 'clerk'));
  }

  update(dt: number, pl: { e: number; p: Vec; facing: number; driving: boolean }): void {
    const I = this.game.interactions;
    const blocked = pl.driving || this.game.paused || inventory.visible || modal.open || this.game.input.held('aim');
    const pd = this.target;
    if (pd) {
      const P = this.peds.where(pd);
      const gone = !this.peds.peds.has(pd.e) || !CALM.has(pd.act) || !P || Math.hypot(P[0] - pl.p[0], P[1] - pl.p[1]) > KEEP || pl.driving || (pd.inside && !this.peds.occupantVisible(pd));
      if (gone || (this.endT >= 0 && (this.endT -= dt) <= 0)) return this.end();
      this.drawRing(P!);
      if (blocked) return this.publish();
      const T = (pd.talk ??= { step: 0, taunts: 0, done: false, log: [] });
      I.offer({ id: 'focus-talk', label: T.done ? 'Talk' : `Say: “${PLAYER_TALK[Math.min(T.step, PLAYER_TALK.length - 1)]}”`, button: 'interact', dist: -1, run: () => this.talk(pd, pl.p) });
      I.offer({ id: 'focus-taunt', label: 'Taunt', button: 'interact2', dist: -1, run: () => this.taunt(pd, pl.p) });
      I.offer({ id: 'focus-off', label: 'Stop focusing', button: 'focus', dist: -1, run: () => this.end() });
      return this.publish();
    }
    if (blocked) return;
    const best = this.candidate(pl);
    if (best) I.offer({ id: `focus${best.e}`, label: 'Focus on them', button: 'focus', dist: 0, run: () => this.start(best) });
  }

  /** The person most in front of the player, close enough to talk to. */
  private candidate(pl: { p: Vec; facing: number }): Ped | null {
    let best: Ped | null = null;
    let bs = Infinity;
    for (const pd of this.peds.peds.values()) {
      if (!CALM.has(pd.act) || pd.panic) continue;
      if (pd.inside && !this.peds.occupantVisible(pd)) continue;
      const P = this.peds.where(pd);
      if (!P) continue;
      const d = Math.hypot(P[0] - pl.p[0], P[1] - pl.p[1]);
      if (d > RANGE) continue;
      const a = Math.atan2(P[1] - pl.p[1], P[0] - pl.p[0]);
      const da = Math.abs(Math.atan2(Math.sin(a - pl.facing), Math.cos(a - pl.facing)));
      if (d > 2 && da > 0.7) continue;
      const s = d + da * 2.5;
      if (s < bs && this.peds.rayClear(pl.p, P)) (bs = s), (best = pd);
    }
    return best;
  }

  private start(pd: Ped): void {
    this.target = pd;
    this.endT = -1;
    this.persona(pd);
    if (pd.act === 'walk' || pd.act === 'wait' || pd.act === 'hail') {
      pd.chatPrev = pd.act;
      pd.act = 'chat';
    }
    pd.t = 0;
    this.lastSig = '';
  }

  end(): void {
    const pd = this.target;
    this.target = null;
    this.ring.clear();
    if (pd && pd.act === 'chat') pd.act = pd.chatPrev ?? 'walk';
    uiStore.set({ focus: null });
    this.lastSig = '';
  }

  private say(pd: Ped, who: 'you' | 'them', text: string): void {
    const T = pd.talk!;
    T.log.push({ who, text });
    if (T.log.length > 6) T.log.shift();
    pd.t = 0;
  }

  private talk(pd: Ped, from: Vec): void {
    const T = pd.talk!;
    if ((this.game.police?.stars ?? 0) > 0) {
      this.say(pd, 'them', SCARED_OF_WANTED[Math.floor(Math.random() * SCARED_OF_WANTED.length)]);
      this.endT = 0.1;
      this.peds.flee(pd, from, true, 0.8);
      return;
    }
    if (T.done) {
      this.say(pd, 'you', 'Hey again.');
      this.say(pd, 'them', ['We already talked. I really have to go.', 'Oh — hi again. Can’t stop, sorry.', 'You again? Bye.'][T.step++ % 3]);
      this.endT = 2.5;
      return;
    }
    const p = this.persona(pd);
    this.say(pd, 'you', PLAYER_TALK[Math.min(T.step, PLAYER_TALK.length - 1)]);
    const r = talkLine(p, T.step, this.tip(from, pd.seed ?? 0.5), pd.seed ?? 0.5);
    this.say(pd, 'them', r.text);
    T.step++;
    if (r.done) {
      T.done = true;
      this.endT = 3.5;
    }
  }

  private taunt(pd: Ped, from: Vec): void {
    const T = pd.talk!;
    const seed = pd.seed ?? 0.5;
    this.say(pd, 'you', PLAYER_TAUNT[Math.floor(Math.random() * PLAYER_TAUNT.length)]);
    if (pd.inside && pd.act === 'work') {
      const r = staffTaunt(T.taunts++, seed);
      this.say(pd, 'them', r.text);
      if (r.then === 'call') {
        this.endT = 0.1;
        this.peds.callCops(pd, from);
      }
      return;
    }
    const r = tauntReply(temperOf(pd.brave), T.taunts++, seed);
    this.say(pd, 'them', r.text);
    T.done = true;
    if (r.then === 'stay') return;
    this.endT = 0.1;
    if (r.then === 'fight') this.peds.provoke(pd, from);
    else if (r.then === 'flee') this.peds.flee(pd, from, false, 0.3 + pd.dutiful * 0.6);
    else this.peds.walkOff(pd);
  }

  /** Something useful about a place nearby. */
  private tip(at: Vec, seed: number): string {
    const blds = this.game.map?.geo.data.buildings ?? [];
    let best: { b: (typeof blds)[number]; d: number } | null = null;
    for (const b of blds) {
      if (!TIPS[b.type]) continue;
      const c = b.poly.reduce((s, q) => [s[0] + q[0] / b.poly.length, s[1] + q[1] / b.poly.length], [0, 0]);
      const d = Math.hypot(c[0] - at[0], c[1] - at[1]);
      if (d > 40 && d < 700 && (!best || d < best.d)) best = { b, d };
    }
    if (!best || seed > 0.85) return GENERIC_TIPS[Math.floor(seed * 1000) % GENERIC_TIPS.length];
    const c = best.b.poly.reduce((s, q) => [s[0] + q[0] / best!.b.poly.length, s[1] + q[1] / best!.b.poly.length], [0, 0]);
    const ang = Math.atan2(-(c[1] - at[1]), c[0] - at[0]);
    const dirs = ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'];
    const dir = dirs[((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8];
    const far = best.d < 160 ? 'just' : best.d < 350 ? 'a few blocks' : 'a good way';
    const where = `${far} ${dir} of here`;
    const lines = TIPS[best.b.type]!;
    const name = (storeName(best.b) ?? best.b.name ?? 'place').toLowerCase().replace(/^the /, '');
    return lines[Math.floor(seed * 997) % lines.length].replace('{where}', where).replace('{name}', name);
  }

  private drawRing(P: Vec): void {
    const g = this.ring;
    g.clear();
    const t = performance.now() / 1000;
    g.circle(P[0], P[1], 0.62 + Math.sin(t * 4) * 0.04).stroke({ width: 0.07, color: 0xffd166, alpha: 0.9 });
  }

  private publish(): void {
    const pd = this.target;
    if (!pd) return;
    const p = this.persona(pd);
    const T = pd.talk;
    const hud: FocusHud = { name: `${p.first} ${p.last}`, bio: p.bio, mood: p.mood, log: T ? T.log.slice(-4) : [] };
    const sig = JSON.stringify(hud);
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    uiStore.set({ focus: hud });
  }
}
