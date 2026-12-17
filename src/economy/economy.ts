import { fitted, type ModId } from '../combat/mods';
import type { Game } from '../game/Game';
import type { Entity } from '../engine/ecs';
import type { Building, Vec } from '../map/types';
import { pointInPoly } from '../map/geom';
import { planInterior, toWorld, type FloorPlan } from '../interior/plan';
import { spec } from '../interior/furniture';
import { setHome } from './home';
import { inventory } from '../inventory/inventory';
import { Grid, type GridData } from '../inventory/grid';
import { cashCarried, payCash } from '../game/respawn';
import { spawnVehicle } from '../vehicles/vehicle';
import { ALL_LOOKS } from '../game/npc';
import type { WeaponId } from '../combat/weapons';
import { uiStore, settings, atmActions, outfitActions, type OutfitHud } from '../ui/store';
import { modal, tone } from '../crime/minigames';
import { storeKind } from '../crime/stores';
import { deleteSave, readSave, writeSave } from './save';
import { waterTest } from '../map/water';
import type { MapData } from '../map/types';

/** A map's name plus a fingerprint of its layout: a regenerated map does not take old positions. */
const mapKey = (d: MapData | undefined) => d && `${d.name}:${d.nodes.length}:${d.roads.length}:${d.buildings.length}`;

/**
 * Money and the player's life outside crime (Step 12): cash and the bank (ATMs), the clothing
 * store, the safehouse (bed to sleep and save, a garage that keeps cars), and saving to IndexedDB
 * with autosave. Gun shop purchases are a shop in the crime module. See docs/economy.md.
 */

export interface Outfit {
  top: string;
  head: string;
  feet: string;
  pants: number;
}

interface StoredCar {
  model: string;
  color: number;
  engine: number;
  storage?: GridData;
}

interface Slot {
  p: Vec;
  /** Local (plan) position. */
  l: Vec;
  angle: number;
  car: StoredCar | null;
  e: Entity | null;
}

export interface SaveData {
  v: 1;
  at: number;
  /** Map the position belongs to (saves from before the city have none: they start at the spawn). */
  map?: string;
  player: { x: number; y: number; hp: number; armor: number; weapon: string };
  clock: number;
  bank: number;
  pockets: GridData;
  bag: GridData;
  outfit: Outfit;
  garage: (StoredCar | null)[];
  /** Attachments fitted to the player's guns. */
  mods?: Partial<Record<string, string[]>>;
}

const DEFAULT_OUTFIT: Outfit = { top: 'hero', head: 'hero', feet: 'hero', pants: 0x3b4250 };
const PANTS = [0x3b4250, 0x2a2a2e, 0x5a4a3a, 0x6b7d8f, 0x26324a, 0x7a6a50, 0x8a2b2b, 0x2f5d3a, 0xc9c2b0, 0x1f1f22];
const PRICE = { top: 120, head: 60, feet: 80, pants: 50 } as const;
const AUTOSAVE_S = 120;

export class Economy {
  bank = 0;
  outfit: Outfit = { ...DEFAULT_OUTFIT };
  home: { b: Building; bed: Vec | null; slots: Slot[] } | null = null;
  private looks: string[] = [];
  private atmOpen: Vec | null = null;
  private trying: { at: Vec; was: Outfit } | null = null;
  private saveT = 0;
  private moneyKey = '';
  private sleeping = 0;
  private loaded = false;

  constructor(private game: Game) {
    this.looks = ['hero', ...ALL_LOOKS].filter((id) => game.gfx.hasLook(id));
    if (!this.looks.length) this.looks = ['hero'];
    this.pickHome();
    atmActions.deposit = (n) => this.deposit(n);
    atmActions.withdraw = (n) => this.withdraw(n);
    atmActions.close = () => this.closeAtm();
    outfitActions.cycle = (k, d) => this.cycle(k, d);
    outfitActions.buy = () => this.buyOutfit();
    outfitActions.close = () => this.closeOutfit(true);
    settings.save = () => void this.save(true);
    settings.load = () => void this.load(true);
    settings.newGame = () => void deleteSave().then(() => location.reload());
    game.crime?.atmUse.push((p) => this.openAtm(p));
  }

  // --- the safehouse --------------------------------------------------------------------------------

  /** The lock-up workshop nearest the start point becomes the safehouse. */
  private pickHome(): void {
    const g = this.game;
    const spawn = g.map?.geo.data.spawn;
    if (!spawn) return;
    const s: Vec = [spawn.x, spawn.y];
    const cands = (g.map?.geo.data.buildings ?? [])
      .filter((b) => b.type === 'garage' && b.entrances.some((x) => x.kind === 'garage'))
      .map((b) => ({ b, d: Math.hypot(b.poly[0][0] - s[0], b.poly[0][1] - s[1]) }))
      .sort((x, y) => x.d - y.d);
    for (const { b } of cands.slice(0, 6)) {
      setHome(b.id);
      const plan = planInterior(b, 0);
      const room = plan.rooms.find((r) => r.kind === 'garage');
      const door = plan.doors.find((d) => d.kind === 'garage');
      if (!room || !door) continue;
      const slots = this.bays(plan, room.r, door);
      if (!slots.length) continue;
      const f = plan.frame;
      const bed = plan.items.find((i) => i.type === 'bed_double');
      this.home = { b, bed: bed ? toWorld(f, bed.c) : null, slots };
      return;
    }
    setHome(null);
  }

  /** Up to three parking bays on the garage floor, nose to the roller door, clear of the benches. */
  private bays(plan: FloorPlan, r: [number, number, number, number], door: { a: Vec; b: Vec }): Slot[] {
    const f = plan.frame;
    const dm: Vec = [(door.a[0] + door.b[0]) / 2, (door.a[1] + door.b[1]) / 2];
    const horiz = Math.abs(door.a[1] - door.b[1]) < Math.abs(door.a[0] - door.b[0]); // door wall runs along u
    const c: Vec = [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
    // inward from the door
    const inw: Vec = horiz ? [0, Math.sign(c[1] - dm[1]) || 1] : [Math.sign(c[0] - dm[0]) || 1, 0];
    const along: Vec = horiz ? [1, 0] : [0, 1];
    const L = 5.2, W = 2.6;
    const rects = plan.items.map((it) => {
      const sp = spec(it.type);
      const [w, d] = it.rot % 2 ? [sp.d, sp.w] : [sp.w, sp.d];
      return [it.c[0] - w / 2 - 0.3, it.c[1] - d / 2 - 0.3, it.c[0] + w / 2 + 0.3, it.c[1] + d / 2 + 0.3];
    });
    const out: Slot[] = [];
    for (const depth of [L / 2 + 0.7, L * 1.5 + 1.4]) {
      for (const k of [0, 1, -1, 2, -2, 3, -3]) {
        if (out.length >= 3) break;
        const p: Vec = [dm[0] + inw[0] * depth + along[0] * k * (W + 0.4), dm[1] + inw[1] * depth + along[1] * k * (W + 0.4)];
        const hx = horiz ? W / 2 : L / 2, hy = horiz ? L / 2 : W / 2;
        const q = [p[0] - hx, p[1] - hy, p[0] + hx, p[1] + hy];
        if (q[0] < r[0] + 0.3 || q[2] > r[2] - 0.3 || q[1] < r[1] + 0.3 || q[3] > r[3] - 0.3) continue;
        if (rects.some((x) => x[0] < q[2] && x[2] > q[0] && x[1] < q[3] && x[3] > q[1])) continue;
        if (out.some((o) => Math.hypot(o.l[0] - p[0], o.l[1] - p[1]) < W)) continue;
        const wp = toWorld(f, p);
        const wd = toWorld(f, dm);
        out.push({ p: wp, l: p, angle: Math.atan2(wd[1] - wp[1], wd[0] - wp[0]), car: null, e: null });
      }
    }
    return out;
  }

  get homeId(): string | null {
    return this.home?.b.id ?? null;
  }

  markers(): { p: Vec; glyph: string; color: string }[] {
    if (!this.home) return [];
    const xs = this.home.b.poly.map((q) => q[0]), ys = this.home.b.poly.map((q) => q[1]);
    return [{ p: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2], glyph: 'H', color: '#2f9e5a' }];
  }

  private homeStep(pl: { e: Entity; p: Vec; driving: boolean } | null): void {
    const h = this.home;
    if (!h || !pl) return;
    const { ecs } = this.game;
    // the doors of your own house are never locked to you
    const inst = this.game.interiors?.instances().find((i) => i.b.id === h.b.id && i.level === 0);
    if (inst) for (const leaf of inst.leaves) if (leaf.locked) inst.unlock(leaf);
    const near = Math.hypot(pl.p[0] - h.slots[0].p[0], pl.p[1] - h.slots[0].p[1]) < 90;
    const bd = this.game.vehicles?.boarding;
    for (const s of h.slots) {
      if (s.e !== null && !ecs.has(s.e, 'vehicle')) s.e = null;
      if (s.e !== null) {
        const v = ecs.req(s.e, 'vehicle');
        const t = ecs.req(s.e, 'transform');
        const d = Math.hypot(t.x - s.p[0], t.y - s.p[1]);
        if (d > 6 || v.burnt) {
          // driven out (or wrecked): no longer in the garage
          s.e = null;
          s.car = null;
        } else s.car = { model: v.model.id, color: v.color, engine: v.engine, storage: v.storage?.toJSON() };
        continue;
      }
      if (s.car && near) {
        const m = this.game.vehicles?.model(s.car.model);
        if (!m) continue;
        const e = spawnVehicle(this.game, m, s.p[0], s.p[1], s.angle, { color: s.car.color, slot: `home${h.slots.indexOf(s)}` });
        const v = ecs.req(e, 'vehicle');
        v.owned = true;
        v.hotwired = true;
        v.engine = s.car.engine;
        if (s.car.storage) v.storage = Grid.from(s.car.storage);
        s.e = e;
        continue;
      }
      // park a car in a free bay and get out: it is kept
      if (!s.car && bd && bd.phase === 'none') {
        for (const e of ecs.query('vehicle', 'transform')) {
          const v = ecs.req(e, 'vehicle');
          if (v.driver !== null || v.burnt || h.slots.some((o) => o.e === e)) continue;
          const t = ecs.req(e, 'transform');
          if (Math.hypot(t.x - s.p[0], t.y - s.p[1]) > 2.5 || v.speed > 0.5) continue;
          if (!v.keep) continue; // the one the player drove last
          s.e = e;
          v.owned = true;
          v.hotwired = true;
          s.car = { model: v.model.id, color: v.color, engine: v.engine, storage: v.storage?.toJSON() };
          this.game.interactions.toast(`${v.model.name} stored in the garage.`);
          break;
        }
      }
    }
    // the bed
    if (h.bed && this.game.interiors?.current?.b.id === h.b.id && !pl.driving) {
      const d = Math.hypot(pl.p[0] - h.bed[0], pl.p[1] - h.bed[1]);
      if (d < 1.8) {
        const stars = this.game.police?.stars ?? 0;
        this.game.interactions.offer({
          id: 'sleep', label: stars > 0 ? "Sleep (not while you're wanted)" : 'Sleep and save', button: 'interact', dist: d,
          run: () => (stars > 0 ? this.game.interactions.toast('Lose the police first.') : this.sleep()),
        });
      }
    }
  }

  private sleep(): void {
    const clock = this.game.peds?.clock;
    if (clock) {
      // to 08:00 if that is 2–12 hours away, otherwise eight hours
      const m = clock.minutes;
      let by = (8 * 60 - m + 1440) % 1440;
      if (by < 120 || by > 720) by = 480;
      clock.minutes = (m + by) % 1440;
    }
    const p = this.playerE();
    const hp = p !== undefined ? this.game.ecs.get(p, 'health') : undefined;
    if (hp) hp.hp = hp.max;
    this.sleeping = 2.5;
    uiStore.set({ banner: { title: 'Slept', sub: `It's ${this.game.peds?.clock.label() ?? ''}. Game saved.`, tone: 'blue' } });
    void this.save(false);
  }

  // --- cash and the bank (ATMs) -----------------------------------------------------------------

  private openAtm(p: Vec): void {
    if (modal.open) return;
    this.atmOpen = p;
    modal.open = true;
    this.publishAtm();
  }

  private publishAtm(): void {
    uiStore.set({ atm: this.atmOpen ? { bank: this.bank, cash: cashCarried() } : null });
  }

  private closeAtm(): void {
    if (!this.atmOpen) return;
    this.atmOpen = null;
    modal.open = false;
    this.publishAtm();
  }

  /** Puts cash in the bank (0 = all of it). */
  private deposit(n: number): void {
    const have = cashCarried();
    const amt = n <= 0 ? have : Math.min(n, have);
    if (amt <= 0) return;
    const paid = payCash(amt);
    this.bank += paid;
    tone(880, 0.06, 0.05, 'square');
    this.publishAtm();
  }

  private withdraw(n: number): void {
    const amt = Math.min(n, this.bank);
    if (amt <= 0) return;
    const left = inventory.give('cash', amt);
    this.bank -= amt - left;
    tone(660, 0.06, 0.05, 'square');
    this.publishAtm();
  }

  // --- clothing store ---------------------------------------------------------------------------

  private outfitOffer(p: Vec): void {
    const cur = this.game.interiors?.current;
    if (!cur || cur.level !== 0 || storeKind(cur.b) !== 'clothing') return;
    const plan = cur.plan;
    const counter = plan.items.find((i) => i.type === 'store_counter');
    if (!counter) return;
    const c = toWorld(plan.frame, counter.c);
    const d = Math.hypot(p[0] - c[0], p[1] - c[1]);
    if (d > 2.4 || !this.clerkIn(cur.b.id)) return;
    this.game.interactions.offer({ id: 'clothes', label: 'Clothing store: try things on', button: 'interact', dist: d, run: () => this.openOutfit(c) });
  }

  private clerkIn(id: string): boolean {
    for (const pd of this.game.peds?.peds.values() ?? []) if (pd.inside === id && pd.goal === 'serving at the counter' && (pd.act === 'idle' || pd.act === 'work')) return true;
    return false;
  }

  private openOutfit(at: Vec): void {
    if (modal.open) return;
    this.trying = { at, was: { ...this.outfit } };
    modal.open = true;
    this.publishOutfit();
  }

  private cycle(k: keyof Outfit, dir: number): void {
    if (!this.trying) return;
    if (k === 'pants') {
      const i = PANTS.indexOf(this.outfit.pants);
      this.outfit.pants = PANTS[(i + dir + PANTS.length) % PANTS.length];
    } else {
      const i = this.looks.indexOf(this.outfit[k]);
      this.outfit[k] = this.looks[(i + dir + this.looks.length) % this.looks.length];
    }
    this.applyOutfit();
    this.publishOutfit();
  }

  private cost(): number {
    const w = this.trying?.was;
    if (!w) return 0;
    let c = 0;
    for (const k of ['top', 'head', 'feet', 'pants'] as const) if (this.outfit[k] !== w[k]) c += PRICE[k];
    return c;
  }

  private publishOutfit(): void {
    if (!this.trying) return uiStore.set({ outfit: null });
    const w = this.trying.was;
    const name = (id: string) => (id === 'hero' ? 'Your own' : id[0].toUpperCase() + id.slice(1));
    const hud: OutfitHud = {
      rows: [
        { key: 'top', label: 'Top', value: name(this.outfit.top), price: PRICE.top, changed: this.outfit.top !== w.top },
        { key: 'head', label: 'Hair and hat', value: name(this.outfit.head), price: PRICE.head, changed: this.outfit.head !== w.head },
        { key: 'pants', label: 'Trousers', value: `#${this.outfit.pants.toString(16).padStart(6, '0')}`, price: PRICE.pants, changed: this.outfit.pants !== w.pants },
        { key: 'feet', label: 'Shoes', value: name(this.outfit.feet), price: PRICE.feet, changed: this.outfit.feet !== w.feet },
      ],
      total: this.cost(),
      cash: cashCarried(),
    };
    uiStore.set({ outfit: hud });
  }

  private buyOutfit(): void {
    if (!this.trying) return;
    const c = this.cost();
    if (c > cashCarried()) return this.game.interactions.toast(`That comes to $${c}. You don't have it.`);
    if (c > 0) payCash(c);
    tone(660, 0.1, 0.06, 'triangle', 1.3);
    this.trying = null;
    modal.open = false;
    this.publishOutfit();
    if (c > 0) this.game.interactions.toast(`New clothes: $${c}.`);
  }

  private closeOutfit(revert: boolean): void {
    if (!this.trying) return;
    if (revert) {
      this.outfit = { ...this.trying.was };
      this.applyOutfit();
    }
    this.trying = null;
    modal.open = false;
    this.publishOutfit();
  }

  applyOutfit(): void {
    const e = this.playerE();
    if (e === undefined) return;
    this.game.ecs.get(e, 'rig')?.setOutfit(this.outfit);
  }

  /** Esc: closes the ATM or the clothing screen (without buying). */
  escape(): boolean {
    if (this.atmOpen) {
      this.closeAtm();
      return true;
    }
    if (this.trying) {
      this.closeOutfit(true);
      return true;
    }
    return false;
  }

  // --- per frame ------------------------------------------------------------------------------------

  private playerE(): Entity | undefined {
    return this.game.ecs.query('player', 'transform')[0];
  }

  private player(): { e: Entity; p: Vec; driving: boolean } | null {
    const e = this.playerE();
    if (e === undefined) return null;
    const t = this.game.ecs.req(e, 'transform');
    const bd = this.game.vehicles?.boarding;
    return { e, p: [t.x, t.y], driving: !!bd?.driving || !!bd?.busy };
  }

  update(dt: number): void {
    const pl = this.player();
    this.homeStep(pl);
    if (this.sleeping > 0 && (this.sleeping -= dt) <= 0) uiStore.set({ banner: null });
    if (this.atmOpen && pl && Math.hypot(pl.p[0] - this.atmOpen[0], pl.p[1] - this.atmOpen[1]) > 2.5) this.closeAtm();
    if (this.trying && pl && Math.hypot(pl.p[0] - this.trying.at[0], pl.p[1] - this.trying.at[1]) > 3.5) this.closeOutfit(true);
    if (pl && !pl.driving && !modal.open && !inventory.visible) this.outfitOffer(pl.p);
    // the money HUD
    const key = `${cashCarried()}|${this.bank}`;
    if (key !== this.moneyKey) {
      this.moneyKey = key;
      uiStore.set({ money: { cash: cashCarried(), bank: this.bank } });
      if (this.atmOpen) this.publishAtm();
      if (this.trying) this.publishOutfit();
    }
    // autosave: on foot, not wanted, nothing open
    this.saveT += dt;
    if (this.saveT > AUTOSAVE_S && this.loaded && pl && !pl.driving && !modal.open && !inventory.visible && (this.game.police?.stars ?? 0) === 0) {
      this.saveT = 0;
      void this.save(false, true);
    }
  }

  // --- save and load ------------------------------------------------------------------------------

  private snapshot(): SaveData | null {
    const e = this.playerE();
    if (e === undefined) return null;
    const { ecs } = this.game;
    const t = ecs.req(e, 'transform');
    const h = ecs.get(e, 'health');
    return {
      v: 1, at: Date.now(), map: mapKey(this.game.map?.geo.data),
      player: { x: t.x, y: t.y, hp: h?.hp ?? 100, armor: h?.armor ?? 0, weapon: this.game.combat?.arms.get(e)?.weapon ?? 'fists' },
      clock: this.game.peds?.clock.minutes ?? 570,
      bank: this.bank,
      pockets: inventory.pockets.toJSON(),
      bag: inventory.bag.toJSON(),
      outfit: { ...this.outfit },
      garage: this.home?.slots.map((s) => s.car) ?? [],
      mods: JSON.parse(JSON.stringify(fitted)),
    };
  }

  async save(manual: boolean, quiet = false): Promise<void> {
    if (this.game.vehicles?.boarding.driving) {
      if (manual) this.game.interactions.toast('Get out of the car to save.');
      return;
    }
    const d = this.snapshot();
    if (!d) return;
    try {
      await writeSave(d);
      if (!quiet) this.game.interactions.toast(manual ? 'Game saved.' : 'Saved.');
      else uiStore.set({ saved: Date.now() });
    } catch {
      this.game.interactions.toast('Could not save (storage blocked?).');
    }
  }

  /** Loads the save if there is one (at start, or from the pause menu). */
  async load(manual = false): Promise<boolean> {
    const d = await readSave<SaveData>();
    this.loaded = true;
    if (!d || d.v !== 1) {
      if (manual) this.game.interactions.toast('No saved game.');
      return false;
    }
    const { ecs } = this.game;
    const e = this.playerE();
    if (e === undefined) return false;
    if (this.game.vehicles?.boarding.driving) this.game.vehicles.boarding.eject(false);
    // a save from another map keeps money, things and garage cars, but not the position
    const data = this.game.map?.geo.data;
    const sameMap = !!data && d.map === mapKey(data);
    // (and never into the sea, whatever the save says)
    if (sameMap && !waterTest(data)([d.player.x, d.player.y])) {
      const b = ecs.req(e, 'body');
      const t = ecs.req(e, 'transform');
      b.setPosition({ x: d.player.x, y: d.player.y });
      b.setLinearVelocity({ x: 0, y: 0 });
      t.x = t.px = d.player.x;
      t.y = t.py = d.player.y;
      this.game.camera.snapTo(d.player.x, d.player.y);
    }
    const h = ecs.get(e, 'health');
    if (h) {
      h.hp = Math.max(1, d.player.hp);
      h.armor = d.player.armor;
      h.dead = false;
    }
    if (this.game.peds) this.game.peds.clock.minutes = d.clock;
    this.bank = d.bank;
    inventory.pockets.items = Grid.from(d.pockets).items;
    inventory.bag.items = Grid.from(d.bag).items;
    inventory.pockets.version++;
    inventory.bag.version++;
    inventory.changed();
    for (const k of Object.keys(fitted)) delete fitted[k as WeaponId];
    for (const [w, l] of Object.entries(d.mods ?? {})) if (l) fitted[w as WeaponId] = [...l] as ModId[];
    this.outfit = { ...DEFAULT_OUTFIT, ...d.outfit };
    this.applyOutfit();
    if (this.home)
      this.home.slots.forEach((s, i) => {
        if (s.e !== null) this.game.vehicles?.despawn(s.e);
        s.e = null;
        s.car = d.garage[i] ?? null;
      });
    this.game.police?.setWanted(0);
    const w = d.player.weapon as WeaponId;
    if (w && w !== 'fists' && inventory.count(w) > 0) this.game.combat?.equip(e, w);
    const when = new Date(d.at);
    this.game.interactions.toast(`Game loaded (saved ${when.toLocaleDateString()} ${when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}).`);
    return true;
  }

  /** The house the game starts in on a new game. */
  get homeDoor(): Vec | null {
    const h = this.home;
    if (!h) return null;
    const d = this.game.peds?.graph.doors.find((x) => x.b.id === h.b.id && x.kind === 'front');
    return d ? d.out : null;
  }

  inHome(p: Vec): boolean {
    return !!this.home && pointInPoly(p, this.home.b.poly);
  }
}
