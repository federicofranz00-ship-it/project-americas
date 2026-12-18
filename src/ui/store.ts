import type { MgHud } from '../crime/minigames';
import type { DriftHud } from '../vehicles/drift';
/** Tiny observable store shared by the game (writer) and the Preact UI (reader). */
export interface Stats {
  fps: number;
  steps: number;
  entities: number;
  bodies: number;
  x: number;
  y: number;
  speedKmh: number;
  moveState: string;
  zoom: number;
  device: string;
  renderer: string;
  map: string;
}

/** A context action shown at the bottom of the screen ("E  Pick lock"). */
export interface Prompt {
  key: string;
  text: string;
  hold: boolean;
  /** 0..1 while a hold action is in progress. */
  progress: number;
}

/** The car the player is driving. */
export interface VehicleHud {
  name: string;
  kmh: number;
  gear: string;
  /** rpm as a fraction of the redline */
  rpm: number;
  health: number;
  lights: boolean;
  siren: boolean;
  indicator: string;
  police: boolean;
}

/** The player's health, armour and weapon. */
export interface CombatHud {
  hp: number;
  armor: number;
  weapon: string;
  name: string;
  /** Rounds in the magazine (-1 for melee). */
  mag: number;
  magSize: number;
  reserve: number;
  /** 0..1 while reloading, else -1. */
  reload: number;
  /** 0..1 red flash after a hit. */
  hurt: number;
  /** Sprites of the attachments on the gun in hand. */
  mods?: string[];
}

export interface WheelHud {
  sel: number;
  items: { id: string; name: string; ammo: string }[];
}

/** Big centre-screen message (hospital, arrest). */
export interface WantedHud {
  stars: number;
  /** The police lost sight and are searching. */
  search: boolean;
  /** Arrest in progress, 0..1. */
  arrest: number;
  /** What the police are doing (pursuit, investigating, building surrounded…). */
  status?: string;
}

export interface RadioHud {
  id: number;
  who: string;
  text: string;
}

export interface Banner {
  title: string;
  sub: string;
  tone: 'red' | 'blue';
}

export interface ShopLine {
  id: string;
  name: string;
  qty: number;
  price: number;
  desc: string;
  /** Shown instead of the count (e.g. "fitted"), and the line can't be bought. */
  note?: string;
  off?: boolean;
  /** Sprite to picture it (assets/sprites/<icon>.png). */
  icon?: string;
}

export type ShopTab = 'sell' | 'buy' | 'mods';

export interface ShopHud {
  title: string;
  sub: string;
  tab: ShopTab;
  tabs: ShopTab[];
  sell: ShopLine[];
  buy: ShopLine[];
  /** Gun attachments (gun shops). */
  mods: ShopLine[];
  cash: number;
}

export interface OutfitHud {
  rows: { key: 'top' | 'head' | 'feet' | 'pants'; label: string; value: string; price: number; changed: boolean }[];
  total: number;
  cash: number;
}

export const atmActions = {
  deposit: (_n: number): void => {},
  withdraw: (_n: number): void => {},
  close: (): void => {},
};

export const outfitActions = {
  cycle: (_k: 'top' | 'head' | 'feet' | 'pants', _dir: number): void => {},
  buy: (): void => {},
  close: (): void => {},
};

/** What the shop screen's buttons do (the game installs these). */
export const shopActions = {
  sell: (_id: string, _all: boolean): void => {},
  buy: (_id: string): void => {},
  tab: (_t: ShopTab): void => {},
  close: (): void => {},
};

/** The person the player is focused on (peds/focus.ts). */
export interface FocusHud {
  name: string;
  bio: string;
  mood: string;
  log: { who: 'you' | 'them'; text: string }[];
}

export interface UIState {
  debug: boolean;
  paused: boolean;
  stats: Stats | null;
  prompts: Prompt[];
  /** Where the player is, e.g. "Mini-market · ground floor" (empty outdoors). */
  location: string;
  vehicle: VehicleHud | null;
  toast: { text: string; id: number } | null;
  /** Traffic density 0..2 (pause menu). */
  density: number;
  /** Time of day, "HH:MM". */
  clock: string;
  combat: CombatHud | null;
  wheel: WheelHud | null;
  banner: Banner | null;
  wanted: WantedHud | null;
  radio: RadioHud[];
  minigame: MgHud | null;
  shop: ShopHud | null;
  focus: FocusHud | null;
  /** Casing a store, 0..1 (null when not). */
  casing: number | null;
  money: { cash: number; bank: number } | null;
  atm: { bank: number; cash: number } | null;
  outfit: OutfitHud | null;
  drift: DriftHud | null;
  /** Time of the last autosave (the HUD shows a small "Saved"). */
  saved: number;
  /** Graphics settings (3D only; null in 2D). */
  gfx: GfxSettings | null;
}

/** 3D graphics settings (pause menu), kept in localStorage. */
export interface GfxSettings {
  shadows: 'off' | 'low' | 'high';
  /** Rendering resolution. */
  res: 'low' | 'medium' | 'high';
  /** How far around the view the city is kept loaded. */
  range: 'near' | 'normal' | 'far';
  /** Night glow (bloom). */
  glow: boolean;
}

/** Settings the pause menu can change; the game installs the handlers. */
export const settings = {
  setDensity: (_d: number): void => {},
  save: (): void => {},
  load: (): void => {},
  newGame: (): void => {},
  setGfx: (_g: Partial<GfxSettings>): void => {},
};

type Listener = (s: UIState) => void;

class Store {
  state: UIState = { debug: false, paused: false, stats: null, prompts: [], location: '', vehicle: null, toast: null, density: 1, clock: '', combat: null, wheel: null, banner: null, wanted: null, radio: [], minigame: null, shop: null, focus: null, casing: null, money: null, atm: null, outfit: null, saved: 0, drift: null, gfx: null };
  private listeners = new Set<Listener>();

  set(patch: Partial<UIState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

export const uiStore = new Store();
