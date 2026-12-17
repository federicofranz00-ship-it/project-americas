import type { Pen } from '../render/api';
import type { Game } from '../game/Game';
import type { Entity } from '../engine/ecs';
import type { Building, Vec } from '../map/types';
import { hashStr, pointInPoly, segDist } from '../map/geom';
import type { InteriorInstance } from '../interior/instance';
import { planInterior, toWorld, type FloorPlan } from '../interior/plan';
import { inventory } from '../inventory/inventory';
import { Grid } from '../inventory/grid';
import { item } from '../inventory/items';
import { cashCarried, payCash } from '../game/respawn';
import { uiStore, shopActions, type ShopHud, type ShopLine, type ShopTab } from '../ui/store';
import { MODS, MOD_ORDER, fit, hasMod, modIcon, type ModId } from '../combat/mods';
import { WEAPONS, WEAPON_ORDER, type WeaponId } from '../combat/weapons';
import type { Ped } from '../peds/peds';
import { canSee } from '../combat/ai';
import { Hotwire, Lockpick, Minigames, modal, RegisterFill, SafeCrack, SkimmerFit, tone } from './minigames';
import { robbable, storeKind, type StoreKind } from './stores';

/**
 * Robberies and the underworld (Step 11): holding up stores (the clerk complies, stalls, presses
 * the silent alarm or fights back), emptying the register, cracking the back-room safe, store
 * cameras (they can be shot out) and casing a store first; lockpicking, hotwiring, ATM skimmers,
 * and selling the loot at pawn shops and to a fence. See docs/robbery.md.
 */

/** One game day in real seconds (a game minute is a real second). */
const DAY = 1440;
const CASE_S = 6;
const CAM_RANGE = 14;
const CAM_FOV = 1.0; // half angle

const REGISTER: Record<string, [number, number]> = {
  convenience: [250, 600], liquor: [350, 800], gas: [200, 500], gun: [500, 1100],
  jewelry: [1500, 4000], pharmacy: [300, 700], bank: [4000, 9000], fastfood: [150, 400], electronics: [600, 1400],
};

interface Cam {
  /** Local (plan) position and facing, world position. */
  l: Vec;
  face: number;
  p: Vec;
  dir: number;
  broken: boolean;
}

interface Hold {
  pd: Ped;
  phase: 'reach' | 'stall' | 'opening' | 'open' | 'done';
  t: number;
  /** Seconds since the player last had the gun on the clerk. */
  aimT: number;
  stall: number;
  alarmAt: number;
  reachAt: number;
}

interface Store {
  b: Building;
  kind: StoreKind;
  plan?: FloorPlan;
  cams?: Cam[];
  counter?: Vec;
  safe?: Vec;
  safeRoom?: string;
  robbedAt: number;
  register: 'closed' | 'open' | 'empty';
  cash: number;
  safeOpen: boolean;
  safeAt: number;
  safeGrid: Grid | null;
  alarm: boolean;
  cased: boolean;
  caseT: number;
  armedDay: number;
  armed: boolean;
  hold: Hold | null;
}

interface Atm {
  p: Vec;
  /** Outward normal (the ATM faces the street). */
  n: Vec;
  b: Building;
  skim: { at: number; cards: number } | null;
}

type ShopKind = 'pawn' | 'fence' | 'gun' | 'store';
/** "pistol", "assault rifle", but "SMG". */
const gunName = (w: WeaponId) => (WEAPONS[w].name === WEAPONS[w].name.toUpperCase() ? WEAPONS[w].name : WEAPONS[w].name.toLowerCase());
/** What each shop sells: item, price, how many for that price. */
const BUY: Record<ShopKind, [string, number, number][]> = {
  pawn: [['lockpick', 60, 1], ['crowbar', 45, 1], ['bolt_cutters', 70, 1], ['drill', 320, 1], ['toolbox', 150, 1], ['gas_can', 40, 1], ['medkit', 90, 1]],
  fence: [['skimmer', 450, 1], ['lockpick', 50, 1], ['drill', 260, 1], ['crowbar', 40, 1]],
  gun: [
    ['pistol', 650, 1], ['smg', 1900, 1], ['shotgun', 1100, 1], ['rifle', 2600, 1], ['knife', 60, 1], ['bat', 40, 1],
    ['ammo_9mm', 45, 30], ['ammo_shells', 40, 12], ['ammo_rifle', 90, 30], ['armor_vest', 350, 1], ['medkit', 90, 1],
  ],
  store: [['snack', 3, 1], ['soda', 2, 1], ['medkit', 90, 1]],
};
const SHOP_TITLE: Record<ShopKind, string> = { pawn: 'Pawn shop', fence: 'The fence', gun: 'Gun shop', store: 'Store' };
const SHOP_SUB: Record<ShopKind, string> = {
  pawn: 'Pays 40 % for jewellery and electronics, less for guns and tools. No questions… mostly.',
  fence: 'Pays 60 % for anything, and buys cloned cards. Cash only, no receipts.',
  gun: 'Handguns, shotguns, rifles, ammunition, body armour and attachments: suppressors, extended magazines, scopes and grips. Cash only.',
  store: 'Snacks, drinks and first aid.',
};

export class Crime {
  readonly games = new Minigames();
  private stores = new Map<string, Store>();
  private now = 0;
  readonly atms: Atm[] = [];
  private atmView: Pen | null = null;
  private fence: { p: Vec; face: number; pd: Ped | null } | null = null;
  private gfx = new Map<InteriorInstance, { g: Pen; key: string }>();
  private shop: { kind: ShopKind; at: Vec; tab: ShopTab; rev: number } | null = null;
  /** Someone uses an ATM (the economy opens the bank screen). */
  readonly atmUse: ((p: Vec) => void)[] = [];
  private casingShown = -1;
  private dyeT = 0;
  private dyeCash = 0;
  private blink = 0;

  constructor(private game: Game) {
    const peds = game.peds;
    for (const b of game.map?.geo.data.buildings ?? []) {
      const kind = storeKind(b);
      if (!kind) continue;
      this.stores.set(b.id, {
        b, kind, robbedAt: -1e9, register: 'closed', cash: 0, safeOpen: false, safeAt: -1e9, safeGrid: null,
        alarm: false, cased: false, caseT: 0, armedDay: -1, armed: false, hold: null,
      });
    }
    if (peds) {
      peds.onHoldUp = (pd, from, armed) => this.holdUp(pd, from, armed);
      // ATMs on the front wall of about half the corner, liquor and gas station stores
      const seen = new Set<string>();
      for (const d of peds.graph.doors) {
        if (d.kind !== 'front' || seen.has(d.b.id)) continue;
        const st = this.stores.get(d.b.id);
        if (!st || st.kind === 'gun' || st.kind === 'clothing' || st.kind === 'pawn') continue;
        seen.add(d.b.id);
        if (d.b.type === 'store' && hashStr(d.b.id + 'atm') % 2) continue;
        const tan: Vec = [-d.n[1], d.n[0]];
        for (const s of [1.7, -1.7]) {
          const p: Vec = [d.at[0] + tan[0] * s + d.n[0] * 0.18, d.at[1] + tan[1] * s + d.n[1] * 0.18];
          const back: Vec = [p[0] - d.n[0] * 0.5, p[1] - d.n[1] * 0.5];
          if (!pointInPoly(back, d.b.poly)) continue;
          this.atms.push({ p, n: d.n, b: d.b, skim: null });
          break;
        }
      }
      // the fence: behind a warehouse, out of the way
      const spawn = game.map?.geo.data.spawn;
      const cands = peds.graph.doors.filter((d) => d.b.type === 'warehouse' && d.kind !== 'front');
      if (spawn && cands.length) {
        const s: Vec = [spawn.x, spawn.y];
        const far = cands.map((d) => ({ d, k: Math.hypot(d.out[0] - s[0], d.out[1] - s[1]) })).filter((x) => x.k > 140).sort((a, b) => a.k - b.k);
        const d = (far[0] ?? { d: cands[0] }).d;
        const tan: Vec = [-d.n[1], d.n[0]];
        this.fence = { p: [d.out[0] + d.n[0] * 0.6 + tan[0] * 1.2, d.out[1] + d.n[1] * 0.6 + tan[1] * 1.2], face: Math.atan2(d.n[1], d.n[0]), pd: null };
      }
    }
    this.drawAtms();
    game.combat?.bullets.push((a, b) => this.shot(a, b));
    if (game.police) game.police.cameraCheck = (p) => this.cameraSees(p);
    shopActions.sell = (id, all) => this.sell(id, all);
    shopActions.buy = (id) => this.buy(id);
    shopActions.tab = (t) => {
      if (this.shop) (this.shop.tab = t), (this.shop.rev = -1);
    };
    shopActions.close = () => this.closeShop();
  }

  // --- per frame --------------------------------------------------------------------------------

  update(dt: number): void {
    this.now += dt;
    this.blink += dt;
    const { game } = this;
    this.games.update(dt, game.input);
    const pl = this.player();
    for (const st of this.stores.values()) if (st.hold) this.holdStep(st, dt, pl);
    this.dye(dt);
    this.skimmers(dt);
    this.drawStores();
    this.fenceStep(pl);
    if (this.shop) this.shopStep(pl);
    if (!pl || pl.driving || this.games.busy || modal.open || inventory.visible) {
      this.showCasing(-1);
      return;
    }
    const cur = game.interiors?.current ?? null;
    const st = cur && cur.level === 0 ? this.stores.get(cur.b.id) : undefined;
    if (st) {
      this.ensure(st);
      if (robbable(st.b)) {
        this.casing(st, dt);
        this.storeOffers(st, pl.p);
      } else if (st.kind === 'pawn') this.pawnOffer(st, pl.p);
    } else this.showCasing(-1);
    this.atmOffers(pl.p);
    this.fenceOffer(pl.p);
  }

  private player(): { e: Entity; p: Vec; driving: boolean; aiming: boolean } | null {
    const { ecs, input } = this.game;
    const e = ecs.query('player', 'transform')[0];
    if (e === undefined) return null;
    const t = ecs.req(e, 'transform');
    const bd = this.game.vehicles?.boarding;
    return { e, p: [t.x, t.y], driving: !!bd?.driving || !!bd?.busy, aiming: input.held('aim') };
  }

  private toast(t: string): void {
    this.game.interactions.toast(t);
  }

  // --- stores: geometry -------------------------------------------------------------------------

  /** Plan, counter, safe and camera positions (ground floor), worked out once per store. */
  private ensure(st: Store): void {
    if (st.cams) return;
    const plan = this.game.interiors?.instances().find((i) => i.b.id === st.b.id && i.level === 0)?.plan ?? planInterior(st.b, 0);
    st.plan = plan;
    const f = plan.frame;
    const counter = plan.items.find((i) => i.type === 'store_counter' || i.type === 'teller_counter');
    if (counter) st.counter = toWorld(f, counter.c);
    const safe = plan.items.find((i) => i.type === 'safe');
    if (safe) {
      st.safe = toWorld(f, safe.c);
      st.safeRoom = plan.rooms.find((r) => r.id === safe.room)?.kind;
    }
    const cams: Cam[] = [];
    const corner = (r: [number, number, number, number], cu: number, cv: number) => {
      const l: Vec = [cu ? r[2] - 0.32 : r[0] + 0.32, cv ? r[3] - 0.32 : r[1] + 0.32];
      const c: Vec = [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
      const face = Math.atan2(c[1] - l[1], c[0] - l[0]);
      cams.push({ l, face, p: toWorld(f, l), dir: face + f.angle, broken: false });
    };
    const sales = plan.rooms.filter((r) => r.kind === 'sales');
    for (const r of sales.slice(0, 1)) {
      corner(r.r, 0, 1);
      corner(r.r, 1, 0);
      if ((r.r[2] - r.r[0]) * (r.r[3] - r.r[1]) > 90) corner(r.r, 1, 1);
    }
    if (safe) {
      const r = plan.rooms.find((x) => x.id === safe.room);
      if (r) {
        const lc = safe.c;
        corner(r.r, lc[0] < (r.r[0] + r.r[2]) / 2 ? 1 : 0, lc[1] < (r.r[1] + r.r[3]) / 2 ? 1 : 0);
      }
    }
    st.cams = robbable(st.b) ? cams : [];
  }

  private storeAt(p: Vec): Store | undefined {
    for (const st of this.stores.values()) {
      if (!robbable(st.b)) continue;
      const poly = st.b.poly;
      if (pointInPoly(p, poly)) return st;
    }
    return undefined;
  }

  /** For the police: is this spot inside a store and seen by one of its working cameras? null = not a store with cameras. */
  cameraSees(p: Vec): boolean | null {
    const st = this.storeAt(p);
    if (!st) return null;
    this.ensure(st);
    return st.cams!.some((c) => this.camCovers(c, p));
  }

  private camCovers(c: Cam, p: Vec): boolean {
    if (c.broken) return false;
    const d = Math.hypot(p[0] - c.p[0], p[1] - c.p[1]);
    if (d > CAM_RANGE) return false;
    const a = Math.atan2(p[1] - c.p[1], p[0] - c.p[0]);
    if (Math.abs(Math.atan2(Math.sin(a - c.dir), Math.cos(a - c.dir))) > CAM_FOV) return false;
    if (!this.game.combat) return true;
    return canSee(this.game, c.p, p, []);
  }

  /** Bullets that pass close to a camera break it. */
  private shot(a: Vec, b: Vec): void {
    for (const st of this.stores.values()) {
      if (!st.cams) continue;
      for (const c of st.cams) {
        if (c.broken || segDist(c.p, a, b) > 0.28) continue;
        // the shot has to reach it (not stop at a wall in between)
        const along = (c.p[0] - a[0]) * (b[0] - a[0]) + (c.p[1] - a[1]) * (b[1] - a[1]);
        const len2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
        if (along < 0 || along > len2 + 0.5) continue;
        c.broken = true;
        this.game.vehicles?.effects.emit('spark', c.p[0], c.p[1], 0, 0, 10);
        this.game.vehicles?.audio.hit('glass', 0.5, c.p[0], c.p[1]);
      }
    }
  }

  // --- casing ---------------------------------------------------------------------------------

  private casing(st: Store, dt: number): void {
    if (st.cased || st.hold || this.game.input.held('aim')) {
      this.showCasing(-1);
      return;
    }
    st.caseT += dt;
    if (st.caseT >= CASE_S) {
      st.cased = true;
      this.showCasing(-1);
      this.toast(this.caseSummary(st));
      return;
    }
    this.showCasing(st.caseT / CASE_S);
  }

  private showCasing(k: number): void {
    const v = k < 0 ? -1 : Math.round(k * 20);
    if (v === this.casingShown) return;
    this.casingShown = v;
    uiStore.set({ casing: k < 0 ? null : k });
  }

  private armedToday(st: Store): boolean {
    const day = Math.floor(this.now / DAY);
    if (st.armedDay !== day) {
      st.armedDay = day;
      const alert = this.now - st.robbedAt < DAY;
      st.armed = st.kind === 'gun' || Math.random() < (alert ? 0.6 : 0.22);
    }
    return st.armed;
  }

  private caseSummary(st: Store): string {
    const plan = st.plan!;
    const cams = st.cams!.filter((c) => !c.broken).length;
    const exits = plan.doors.filter((d) => d.exterior);
    const back = exits.filter((d) => !d.locked).length < exits.length ? ', a locked back door' : '';
    const safe = st.safe ? `, a safe in the ${st.safeRoom === 'office' ? 'office' : 'back room'}` : ', no safe';
    const clerk = this.armedToday(st) ? 'The clerk keeps a gun under the counter.' : 'The clerk looks unarmed.';
    return `Cased: ${cams} camera${cams === 1 ? '' : 's'}, ${exits.length} way${exits.length === 1 ? '' : 's'} out${back}${safe}, a silent alarm under the counter. ${clerk}`;
  }

  // --- the hold-up --------------------------------------------------------------------------------

  /** Called by the pedestrians when the player aims at someone; true when it is a clerk being robbed. */
  private holdUp(pd: Ped, from: Vec, armed: boolean): boolean {
    if (!pd.inside || pd.goal !== 'serving at the counter' || !armed) return false;
    const st = this.stores.get(pd.inside);
    if (!st || !robbable(st.b)) return false;
    if (st.hold && st.hold.pd === pd) {
      st.hold.aimT = 0;
      return true;
    }
    if (st.hold || pd.act === 'flee' || pd.act === 'fight' || pd.act === 'dead' || pd.act === 'down') return st.hold !== null;
    this.ensure(st);
    const peds = this.game.peds!;
    const P = peds.posOf(pd.e);
    const repeat = this.now - st.robbedAt < DAY;
    const armedClerk = this.armedToday(st);
    const fight = armedClerk && Math.random() < (st.kind === 'gun' ? 0.7 : 0.25 + pd.brave * 0.5);
    const alarmP = repeat ? 1 : Math.min(0.95, (st.kind === 'gas' ? 0.45 : 0.3) + pd.brave * 0.35);
    const stall = !fight && Math.random() < 0.3 ? 3 + Math.random() * 5 : 0;
    st.alarm = false;
    if (st.register !== 'empty' || !repeat) {
      const [lo, hi] = REGISTER[st.kind] ?? [200, 500];
      st.cash = repeat ? Math.floor(Math.random() * 60) : Math.floor(lo + Math.random() * (hi - lo));
    }
    st.register = 'closed';
    st.hold = {
      pd, phase: fight ? 'reach' : stall > 0 ? 'stall' : 'opening', t: 0, aimT: 0, stall,
      alarmAt: Math.random() < alarmP ? (repeat ? 0.5 : 1 + Math.random() * 6) : -1,
      reachAt: 0.5 + Math.random() * 0.8,
    };
    pd.threatened = true;
    pd.threat = from;
    pd.act = 'hands';
    pd.t = 0;
    pd.handsT = 999;
    const b = this.game.ecs.get(pd.e, 'body');
    if (b && !b.isActive()) b.setActive(true);
    peds.crime('robbery', P, 2, pd.e);
    this.toast(
      fight ? (st.kind === 'gun' ? '"Wrong store, pal."' : '"Easy… easy…"')
        : repeat ? '"Again?! You people cleaned us out already."'
          : stall > 0 ? '"Okay, okay! The drawer sticks, give me a second…"'
            : '"Okay! Don\'t shoot! Take it!"',
    );
    return true;
  }

  private holdStep(st: Store, dt: number, pl: { p: Vec; aiming: boolean } | null): void {
    const h = st.hold!;
    const peds = this.game.peds!;
    h.t += dt;
    h.aimT += dt;
    const gone = !peds.peds.has(h.pd.e) || h.pd.act === 'dead' || h.pd.act === 'down' || h.pd.act === 'flee' || h.pd.act === 'fight';
    const inside = this.game.interiors?.current?.b.id === st.b.id;
    if (gone || !inside || !pl) {
      if (!gone) h.pd.handsT = 1.5;
      if (h.phase !== 'open' && h.phase !== 'done' && st.register === 'closed' && gone) st.register = 'closed';
      st.hold = null;
      return;
    }
    if (h.phase === 'done') {
      st.hold = null;
      h.pd.robbed = true;
      h.pd.handsT = 4;
      return;
    }
    h.pd.act = 'hands';
    h.pd.handsT = 999;
    if (h.alarmAt >= 0 && !st.alarm && h.t >= h.alarmAt && h.phase !== 'reach') this.silentAlarm(st, h.pd);
    switch (h.phase) {
      case 'reach':
        if (h.t >= h.reachAt) {
          peds.fightBack(h.pd, st.kind === 'gun' || Math.random() < 0.5 ? 'shotgun' : 'pistol');
          st.hold = null;
        }
        break;
      case 'stall':
        if (h.aimT < 1.2) h.stall -= dt;
        else if (h.aimT > 3 && !st.alarm) this.silentAlarm(st, h.pd);
        if (h.stall <= 0) (h.phase = 'opening'), (h.t = 0);
        break;
      case 'opening':
        if (h.t > 1.5) {
          h.phase = 'open';
          st.register = 'open';
          tone(1800, 0.12, 0.08, 'square');
          this.toast(st.cash > 0 ? 'The register is open: get to the counter (E).' : 'The register is open… and nearly empty.');
        }
        break;
      case 'open':
        break;
    }
  }

  private silentAlarm(st: Store, pd: Ped): void {
    st.alarm = true;
    this.game.police?.alarm('robbery', this.game.peds!.posOf(pd.e), 18 + Math.random() * 12);
    if (st.cased) this.toast('The clerk pressed the silent alarm.');
  }

  private storeOffers(st: Store, p: Vec): void {
    const I = this.game.interactions;
    // an ordinary customer: the clerk sells
    const sells = st.kind === 'gun' || st.kind === 'convenience' || st.kind === 'liquor' || st.kind === 'gas' || st.kind === 'pharmacy' || st.kind === 'fastfood';
    if (sells && st.counter && !st.hold && st.register !== 'open' && this.clerkAt(st)) {
      const d = Math.hypot(p[0] - st.counter[0], p[1] - st.counter[1]);
      const kind: ShopKind = st.kind === 'gun' ? 'gun' : 'store';
      if (d < 2.2 && !this.game.input.held('aim'))
        I.offer({ id: `buy-${st.b.id}`, label: kind === 'gun' ? 'Gun shop: buy weapons and ammo' : 'Buy snacks and first aid', button: 'interact', dist: d, run: () => this.openShop(kind, st.counter!) });
    }
    if (st.counter && st.register !== 'empty') {
      const d = Math.hypot(p[0] - st.counter[0], p[1] - st.counter[1]);
      if (d < 2) {
        if (st.register === 'open')
          I.offer({ id: `reg-${st.b.id}`, label: 'Empty the register', button: 'interact', dist: d, run: () => this.emptyRegister(st) });
        else if (!st.hold && !this.clerkAt(st)) {
          const bar = inventory.count('crowbar') > 0;
          I.offer({
            id: `force-${st.b.id}`, label: bar ? 'Pry the register open (crowbar)' : 'Force the register open', button: 'interact', dist: d, hold: bar ? 1.2 : 3,
            run: () => this.forceRegister(st),
          });
        }
      }
    }
    if (st.safe) {
      const d = Math.hypot(p[0] - st.safe[0], p[1] - st.safe[1]);
      if (d < 1.4) {
        if (this.now - st.safeAt > DAY * 2 && !st.safeGrid) st.safeOpen = false;
        if (st.safeOpen)
          I.offer({ id: `safe-${st.b.id}`, label: 'Open the safe', button: 'interact', dist: d, run: () => this.openSafe(st) });
        else {
          I.offer({ id: `crack-${st.b.id}`, label: 'Crack the safe', button: 'interact', dist: d, run: () => this.games.start(new SafeCrack((ok) => ok && this.safeCracked(st))) });
          if (inventory.count('drill') > 0)
            I.offer({ id: `drill-${st.b.id}`, label: 'Drill the safe (loud)', button: 'interact2', dist: d, hold: 9, run: () => this.drilled(st) });
        }
      }
    }
  }

  /** Is someone serving at this store's counter? */
  private clerkAt(st: Store): boolean {
    for (const pd of this.game.peds?.peds.values() ?? [])
      if (pd.inside === st.b.id && pd.goal === 'serving at the counter' && (pd.act === 'idle' || pd.act === 'work' || pd.act === 'hands')) return true;
    return false;
  }

  private forceRegister(st: Store): void {
    if (st.register === 'closed' && st.cash <= 0 && this.now - st.robbedAt > DAY) {
      const [lo, hi] = REGISTER[st.kind] ?? [200, 500];
      st.cash = Math.floor(lo + Math.random() * (hi - lo));
    }
    st.register = 'open';
    this.game.vehicles?.audio.hit('door', 0.6, st.counter![0], st.counter![1]);
    this.game.peds?.crime('robbery', st.counter!, 1.5);
    this.emptyRegister(st, 0);
  }

  private emptyRegister(st: Store, dyePacks = st.kind === 'gun' ? 1 : Math.random() < 0.6 ? 1 : 2): void {
    const total = st.cash;
    const mg = new RegisterFill(
      () => {
        const got = mg.taken;
        st.cash -= got;
        st.robbedAt = this.now;
        st.register = st.cash > 0 ? 'open' : 'empty';
        if (st.hold) st.hold.phase = 'done';
        if (got > 0) {
          const left = inventory.give('cash', got);
          this.toast(left ? `+$${got - left} (no room for $${left}: it's on the counter)` : `+$${got}`);
        }
        if (dyed) {
          this.dyeT = 2.5;
          this.dyeCash = Math.floor(got / 2);
        }
      },
      total,
      dyePacks,
      () => (dyed = true),
    );
    let dyed = false;
    this.games.start(mg);
  }

  /** A dye pack in the bag bursts a couple of seconds later. */
  private dye(dt: number): void {
    if (this.dyeT <= 0) return;
    this.dyeT -= dt;
    if (this.dyeT > 0) return;
    const pl = this.player();
    const lost = inventory.use('cash', this.dyeCash);
    inventory.changed();
    if (pl) for (let i = 0; i < 4; i++) this.game.vehicles?.effects.emit('smoke', pl.p[0] + (Math.random() - 0.5), pl.p[1] + (Math.random() - 0.5), 0, -0.6);
    this.game.vehicles?.audio.hit('thud', 0.4, pl?.p[0] ?? 0, pl?.p[1] ?? 0);
    this.toast(`The dye pack burst: $${lost} ruined.`);
  }

  private safeCracked(st: Store): void {
    st.safeOpen = true;
    st.safeAt = this.now;
    const g = new Grid('Safe', 4, 3, 999);
    const k = st.kind;
    const notes = Math.floor((k === 'gun' ? 1500 : 700) + Math.random() * (k === 'gun' ? 2500 : 1600));
    g.add('cash', notes);
    if (Math.random() < 0.5) g.add('cash_stack', 1 + Math.floor(Math.random() * 2));
    if (k === 'gun') {
      g.add('pistol');
      g.add('ammo_9mm', 40);
      if (Math.random() < 0.3) g.add('cash_bag');
    } else if (Math.random() < 0.45) g.add(['watch', 'ring', 'necklace'][Math.floor(Math.random() * 3)]);
    st.safeGrid = g;
    this.openSafe(st);
  }

  private drilled(st: Store): void {
    this.game.peds?.crime('robbery', st.safe!, 2);
    this.game.vehicles?.audio.hit('crash', 0.4, st.safe![0], st.safe![1]);
    this.safeCracked(st);
  }

  private openSafe(st: Store): void {
    if (!st.safeGrid || st.safeGrid.items.length === 0) {
      st.safeGrid = null;
      this.toast('The safe is empty.');
      return;
    }
    inventory.open({ grid: st.safeGrid, title: 'Safe', at: st.safe! });
  }

  // --- the overlay inside stores: cameras, and what casing showed -----------------------------------

  private drawStores(): void {
    const im = this.game.interiors;
    if (!im) return;
    for (const [inst, v] of this.gfx) if (v.g.destroyed || inst.level !== 0 || !im.instances().includes(inst)) this.gfx.delete(inst);
    const cur = im.current;
    if (!cur || cur.level !== 0) return;
    const st = this.stores.get(cur.b.id);
    if (!st || !robbable(st.b)) return;
    this.ensure(st);
    let v = this.gfx.get(cur);
    if (!v) {
      const g = this.game.gfx.pen(cur.view);
      v = { g, key: '' };
      this.gfx.set(cur, v);
    }
    const led = Math.floor(this.blink * 1.5) % 2 === 0;
    const key = `${st.cased}|${st.cams!.map((c) => +c.broken).join('')}|${led}|${st.register}|${st.safeOpen}`;
    if (key === v.key) return;
    v.key = key;
    const g = v.g;
    g.clear();
    const plan = st.plan!;
    if (st.cased) {
      for (const c of st.cams!) {
        if (c.broken) continue;
        g.moveTo(c.l[0], c.l[1]).arc(c.l[0], c.l[1], 5, c.face - CAM_FOV, c.face + CAM_FOV).lineTo(c.l[0], c.l[1]).fill({ color: 0xff3040, alpha: 0.1 });
      }
      for (const d of plan.doors) {
        if (!d.exterior) continue;
        const m: Vec = [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2];
        g.circle(m[0], m[1], 0.32).stroke({ width: 0.06, color: d.locked ? 0xffb020 : 0x40e070, alpha: 0.9 });
      }
      const safe = plan.items.find((i) => i.type === 'safe');
      if (safe) g.rect(safe.c[0] - 0.45, safe.c[1] - 0.45, 0.9, 0.9).stroke({ width: 0.05, color: 0xffd34d, alpha: 0.9 });
    }
    const counter = plan.items.find((i) => i.type === 'store_counter' || i.type === 'teller_counter');
    if (counter && st.register === 'open') g.circle(counter.c[0], counter.c[1], 0.7).fill({ color: 0x40e070, alpha: 0.18 });
    for (const c of st.cams!) {
      g.rect(c.l[0] - 0.12, c.l[1] - 0.12, 0.24, 0.24).fill(c.broken ? 0x3a3a3a : 0x24272d);
      const tip: Vec = [c.l[0] + Math.cos(c.face) * 0.2, c.l[1] + Math.sin(c.face) * 0.2];
      g.moveTo(c.l[0], c.l[1]).lineTo(tip[0], tip[1]).stroke({ width: 0.1, color: c.broken ? 0x555555 : 0x3b4048 });
      if (!c.broken && led) g.circle(c.l[0], c.l[1], 0.045).fill(0xff2a2a);
      if (c.broken) g.moveTo(c.l[0] - 0.14, c.l[1] - 0.14).lineTo(c.l[0] + 0.14, c.l[1] + 0.14).stroke({ width: 0.03, color: 0x999999 });
    }
  }

  // --- ATMs and skimmers ------------------------------------------------------------------------

  private drawAtms(): void {
    const g = (this.atmView ??= this.game.gfx.pen('object'));
    g.zIndex = 9;
    for (const a of this.atms) {
      const ang = Math.atan2(a.n[1], a.n[0]);
      const c = Math.cos(ang), s = Math.sin(ang);
      const q = (u: number, v: number): number[] => [a.p[0] + c * u - s * v, a.p[1] + s * u + c * v];
      g.poly([...q(-0.2, -0.35), ...q(0.2, -0.35), ...q(0.2, 0.35), ...q(-0.2, 0.35)]).fill(0x5d636c).stroke({ width: 0.04, color: 0x2a2d33 });
      g.poly([...q(0.05, -0.22), ...q(0.17, -0.22), ...q(0.17, 0.08), ...q(0.05, 0.08)]).fill(0x3fa7d6);
      g.poly([...q(0.12, 0.16), ...q(0.19, 0.16), ...q(0.19, 0.26), ...q(0.12, 0.26)]).fill(0x1d1f23);
    }
  }

  private atmNear(p: Vec, r = 1.4): Atm | null {
    let best: Atm | null = null, bd = r;
    for (const a of this.atms) {
      const d = Math.hypot(a.p[0] - p[0], a.p[1] - p[1]);
      if (d < bd) (bd = d), (best = a);
    }
    return best;
  }

  private atmOffers(p: Vec): void {
    const a = this.atmNear(p);
    if (!a) return;
    const d = Math.hypot(a.p[0] - p[0], a.p[1] - p[1]);
    const I = this.game.interactions;
    I.offer({ id: `atm-${a.b.id}`, label: 'Use the ATM', button: 'interact', dist: d, run: () => this.atmUse.forEach((f) => f(a.p)) });
    if (a.skim) {
      I.offer({ id: `skim-${a.b.id}`, label: `Take the skimmer back (${Math.floor(a.skim.cards)} card${Math.floor(a.skim.cards) === 1 ? '' : 's'} so far)`, button: 'interact2', dist: d, run: () => this.collectSkimmer(a) });
    } else if (inventory.count('skimmer') > 0) {
      I.offer({
        id: `skim-${a.b.id}`, label: 'Fit a skimmer', button: 'interact2', dist: d,
        run: () =>
          this.games.start(
            new SkimmerFit(
              (ok) => {
                if (!ok) return;
                inventory.use('skimmer');
                inventory.changed();
                a.skim = { at: this.now, cards: 0 };
                this.toast('Skimmer fitted. Come back later for the card data.');
              },
              () => this.game.peds?.crime('tampering', a.p, 0.6),
            ),
          ),
      });
    }
  }

  private skimmers(dt: number): void {
    const h = this.game.peds?.clock.hour ?? 12;
    const busy = h >= 8 && h < 22 ? 1 / 25 : 1 / 70;
    for (const a of this.atms) {
      if (!a.skim) continue;
      a.skim.cards = Math.min(14, a.skim.cards + dt * busy * (0.6 + Math.random() * 0.8));
      // the bank finds it now and then
      if (Math.random() < dt / 900) a.skim = null;
    }
  }

  private collectSkimmer(a: Atm): void {
    const n = Math.floor(a.skim!.cards);
    a.skim = null;
    inventory.give('skimmer');
    if (n > 0) inventory.give('card_data', n);
    this.toast(n > 0 ? `${n} cloned card${n === 1 ? '' : 's'}: the fence pays for these.` : 'No cards on it yet.');
  }

  // --- pawn shops and the fence ------------------------------------------------------------------

  private pawnOffer(st: Store, p: Vec): void {
    if (!st.counter) return;
    const d = Math.hypot(p[0] - st.counter[0], p[1] - st.counter[1]);
    if (d > 2.2 || !this.clerkAt(st)) return;
    this.game.interactions.offer({ id: `pawn-${st.b.id}`, label: 'Pawn shop: sell and buy', button: 'interact', dist: d, run: () => this.openShop('pawn', st.counter!) });
  }

  private fenceStep(pl: { p: Vec } | null): void {
    const f = this.fence;
    if (!f || !pl || !this.game.peds) return;
    const d = Math.hypot(pl.p[0] - f.p[0], pl.p[1] - f.p[1]);
    if (f.pd && !this.game.peds.peds.has(f.pd.e)) f.pd = null;
    if (!f.pd && d < 90 && d > 30) {
      const pd = this.game.peds.make(f.p[0], f.p[1], 'rider', 'hoodie');
      pd.goal = 'fencing stolen goods';
      pd.site = 'fence';
      pd.act = 'idle';
      pd.anchor = { p: f.p, face: f.face, act: 'idle' };
      pd.until = Infinity;
      f.pd = pd;
    }
  }

  private fenceOffer(p: Vec): void {
    const f = this.fence;
    if (!f?.pd || f.pd.act !== 'idle') return;
    const at = this.game.peds!.posOf(f.pd.e);
    const d = Math.hypot(p[0] - at[0], p[1] - at[1]);
    if (d > 2.2) return;
    this.game.interactions.offer({ id: 'fence', label: 'Talk to the fence', button: 'interact', dist: d, run: () => this.openShop('fence', at) });
  }

  markers(): { p: Vec; glyph: string; color: string; big?: boolean }[] {
    const out: { p: Vec; glyph: string; color: string; big?: boolean }[] = [];
    for (const st of this.stores.values()) {
      if (st.kind !== 'pawn') continue;
      const xs = st.b.poly.map((q) => q[0]), ys = st.b.poly.map((q) => q[1]);
      out.push({ p: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2], glyph: 'P', color: '#d9a03a' });
    }
    if (this.fence) out.push({ p: this.fence.p, glyph: 'F', color: '#9b6bd6' });
    for (const a of this.atms) out.push({ p: a.p, glyph: '$', color: '#3fa36b', big: true });
    return out;
  }

  private rate(kind: ShopKind, id: string): number {
    if (kind === 'gun' || kind === 'store') return 0;
    const d = item(id);
    if (id === 'card_data') return kind === 'fence' ? 1 : 0;
    if (d.kind === 'valuable' || d.kind === 'electronics') return kind === 'pawn' ? 0.4 : 0.6;
    if (d.kind === 'weapon') return kind === 'pawn' ? 0.25 : 0.35;
    if (d.kind === 'tool' && id !== 'skimmer') return kind === 'pawn' ? 0.3 : 0.2;
    return 0;
  }

  private openShop(kind: ShopKind, at: Vec): void {
    if ((kind === 'pawn' || kind === 'gun') && (this.game.police?.stars ?? 0) > 0) {
      this.toast('"Not with the police on you. Come back when it\'s quiet."');
      return;
    }
    if (modal.open) return;
    this.shop = { kind, at, tab: kind === 'gun' || kind === 'store' ? 'buy' : 'sell', rev: -1 };
    modal.open = true;
  }

  private closeShop(): void {
    this.shop = null;
    modal.open = false;
    uiStore.set({ shop: null });
  }

  get shopOpen(): boolean {
    return this.shop !== null;
  }

  /** Esc: closes a shop or stops a minigame. */
  escape(): boolean {
    if (this.games.busy) {
      this.games.stop();
      return true;
    }
    if (this.shop) {
      this.closeShop();
      return true;
    }
    return false;
  }

  private shopStep(pl: { p: Vec } | null): void {
    const s = this.shop!;
    if (!pl || Math.hypot(pl.p[0] - s.at[0], pl.p[1] - s.at[1]) > 3.5) return this.closeShop();
    if (s.rev === inventory.rev) return;
    s.rev = inventory.rev;
    const sell: ShopLine[] = [];
    const seen = new Set<string>();
    for (const st of [...inventory.pockets.items, ...inventory.bag.items]) {
      if (seen.has(st.id)) continue;
      const r = this.rate(s.kind, st.id);
      if (r <= 0) continue;
      seen.add(st.id);
      const d = item(st.id);
      sell.push({ id: st.id, name: d.name, qty: inventory.count(st.id), price: Math.max(1, Math.round(d.value * r)), desc: d.desc });
    }
    const buy: ShopLine[] = BUY[s.kind].map(([id, price, n]) => ({ id, name: n > 1 ? `${item(id).name} ×${n}` : item(id).name, qty: inventory.count(id), price, desc: item(id).desc }));
    const selling = s.kind === 'pawn' || s.kind === 'fence';
    const mods: ShopLine[] = [];
    if (s.kind === 'gun')
      for (const w of WEAPON_ORDER)
        for (const m of MOD_ORDER) {
          const price = MODS[m].fits[w];
          if (price === undefined) continue;
          const on = hasMod(w, m), own = inventory.count(w) > 0;
          mods.push({ id: `mod:${w}:${m}`, name: `${MODS[m].name}: ${gunName(w)}`, qty: 0, price, desc: MODS[m].desc, note: on ? 'fitted' : own ? '' : 'need the gun', off: on || !own, icon: modIcon(w, m) });
        }
    const tabs: ShopTab[] = selling ? ['sell', 'buy'] : s.kind === 'gun' ? ['buy', 'mods'] : ['buy'];
    const hud: ShopHud = {
      title: SHOP_TITLE[s.kind], sub: SHOP_SUB[s.kind],
      tab: s.tab, tabs, sell, buy, mods, cash: cashCarried(),
    };
    uiStore.set({ shop: hud });
  }

  private sell(id: string, all: boolean): void {
    const s = this.shop;
    if (!s) return;
    const r = this.rate(s.kind, id);
    if (r <= 0) return;
    const n = all ? inventory.count(id) : 1;
    const got = inventory.use(id, n);
    const price = Math.max(1, Math.round(item(id).value * r)) * got;
    inventory.give('cash', price);
    tone(880, 0.08, 0.06, 'triangle', 1.4);
  }

  private buy(id: string): void {
    const s = this.shop;
    if (!s) return;
    if (id.startsWith('mod:')) {
      const [, w, m] = id.split(':') as [string, WeaponId, ModId];
      const price = MODS[m]?.fits[w];
      if (price === undefined || hasMod(w, m)) return;
      if (inventory.count(w) <= 0) return this.toast(`You need a ${gunName(w)} for that.`);
      if (cashCarried() < price) return this.toast(`That's ${price}. You don't have it.`);
      payCash(price);
      fit(w, m);
      s.rev = -1;
      tone(520, 0.12, 0.07, 'square', 1.5);
      return this.toast(`${MODS[m].name} fitted to your ${gunName(w)}`);
    }
    const line = BUY[s.kind].find((l) => l[0] === id);
    if (!line) return;
    if (cashCarried() < line[1]) return this.toast(`That's ${line[1]}. You don't have it.`);
    const left = inventory.give(id, line[2]);
    if (left >= line[2]) return this.toast('No room to carry it.');
    if (left > 0) inventory.use(id, line[2] - left); // all or nothing
    if (left > 0) return this.toast('No room to carry it.');
    payCash(line[1]);
    tone(660, 0.08, 0.06, 'triangle', 1.2);
  }

  // --- vehicles and doors: lockpicking and hotwiring ----------------------------------------------

  /** The lockpicking minigame (car doors, back doors). Picks snap and are used up. */
  pickLock(pins: number, hard: number, title: string, ok: () => void): void {
    if (inventory.count('lockpick') <= 0) return this.toast('You need a lockpick set.');
    this.games.start(
      new Lockpick(
        (done) => done && ok(),
        pins,
        hard,
        () => inventory.count('lockpick'),
        () => {
          inventory.use('lockpick');
          inventory.changed();
        },
        title,
      ),
    );
  }

  /** No keys: hotwire the car the player sits in. */
  hotwire(e: Entity): void {
    const v = this.game.ecs.get(e, 'vehicle');
    const t = this.game.ecs.get(e, 'transform');
    if (!v || !t || this.games.busy) return;
    this.games.start(
      new Hotwire(
        (ok) => {
          if (!ok) {
            if (Math.random() < 0.5) this.alarm(e);
            return;
          }
          v.hotwire = false;
          v.hotwired = true;
          v.sim.engineOn = !v.burnt;
        },
        v.model.bike ? 3 : 4,
        v.model.bike ? 8 : 10,
        () => {
          if (Math.random() < 0.25) this.alarm(e);
        },
      ),
    );
  }

  private alarm(e: Entity): void {
    const v = this.game.ecs.get(e, 'vehicle');
    const t = this.game.ecs.get(e, 'transform');
    if (!v || !t || v.alarm > 0) return;
    v.alarm = 14;
    this.game.peds?.crime('car_theft', [t.x, t.y], 1.5);
    this.toast('The alarm went off!');
  }
}
