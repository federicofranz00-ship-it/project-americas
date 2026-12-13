import { Application, Container } from 'pixi.js';
import { inventory } from '../inventory/inventory';
import { Crime } from '../crime/crime';
import { Economy } from '../economy/economy';
import { modal } from '../crime/minigames';
import { ECS } from '../engine/ecs';
import { GameLoop } from '../engine/loop';
import { Input } from '../engine/input';
import { Camera } from '../engine/camera';
import { Physics, PhysicsDebugDraw } from '../engine/physics';
import type { Components } from './components';
import {
  cameraSystem,
  impactSystem,
  physicsSystem,
  playerActionSystem,
  playerControlSystem,
  renderSyncSystem,
} from './systems';
import { MapWorld } from './mapWorld';
import { addPlayer } from './player';
import { Minimap } from './minimap';
import { settings, uiStore } from '../ui/store';
import { Interactions } from './interact';
import { Seating } from '../interior/seating';
import { InteriorManager } from '../interior/manager';
import { VehicleManager } from '../vehicles/manager';
import { npcSystem } from './npc';
import { Traffic } from '../traffic/traffic';
import { Ships } from '../vehicles/ships';
import { Peds } from '../peds/peds';
import { Combat } from '../combat/combat';
import { Police } from '../police/police';
import { respawn } from './respawn';
import { teleport } from './teleport';
import { Walker } from './nav';
import { Levels } from './levels';
import { Lighting } from './lighting';
import { Ambient } from './ambient';
import { WEAPON_ORDER, WEAPONS } from '../combat/weapons';

/** Owns every engine service and runs the systems in order. */
export class Game {
  readonly app = new Application();
  readonly ecs = new ECS<Components>();
  readonly physics = new Physics();
  readonly camera = new Camera();
  input!: Input;
  loop!: GameLoop;

  /** Meter-scaled world. Children are positioned in meters. */
  readonly worldLayer = new Container();
  readonly groundLayer = new Container();
  readonly objectLayer = new Container();
  readonly debugLayer = new Container();
  /** Screen-space layer (pixels) for in-canvas HUD such as the minimap later. */
  readonly screenLayer = new Container();

  map?: MapWorld;
  minimap?: Minimap;
  interiors?: InteriorManager;
  vehicles?: VehicleManager;
  traffic?: Traffic;
  ships?: Ships;
  lighting?: Lighting;
  ambient?: Ambient;
  peds?: Peds;
  combat?: Combat;
  police?: Police;
  crime?: Crime;
  economy?: Economy;
  /** The carried inventory (for the console and tests). */
  readonly inventory = inventory;
  readonly interactions = new Interactions();
  /** The player sitting on furniture indoors. */
  readonly seating = new Seating(this);
  /** Ground or deck, per car and person. */
  readonly levels: Levels = new Levels(this);
  debugDraw!: PhysicsDebugDraw;
  debug = false;
  paused = false;
  /** Fixed steps so far (budgets per-step work such as path planning). */
  frame = 0;
  /** Walking routes for people on foot (nav.ts). */
  readonly walker = new Walker(this);
  private statsTimer = 0;

  async init(mount: HTMLElement): Promise<void> {
    await this.app.init({
      resizeTo: window,
      background: '#15171c',
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      preference: 'webgl',
    });
    mount.appendChild(this.app.canvas);
    this.app.ticker.stop(); // our GameLoop drives rendering

    this.input = new Input(this.app.canvas);
    this.objectLayer.sortableChildren = true;
    this.worldLayer.addChild(this.groundLayer, this.objectLayer, this.debugLayer);
    this.app.stage.addChild(this.worldLayer, this.screenLayer);

    this.debugDraw = new PhysicsDebugDraw(this.physics);
    this.debugLayer.addChild(this.debugDraw.g);

    // Free physics bodies and views when components are removed.
    this.ecs.onRemove = (_e, key, value) => {
      if (key === 'body') this.physics.remove(value as Components['body']);
      if (key === 'view') (value as Components['view']).destroy({ children: true });
      if (key === 'vehicle') (value as Components['vehicle']).view.beams.destroy({ children: true });
    };

    const onResize = () => this.camera.resize(this.app.screen.width, this.app.screen.height);
    window.addEventListener('resize', onResize);
    onResize();

    this.map = await MapWorld.load(this);
    const { spawn } = this.map.geo.data;
    addPlayer(this, spawn.x, spawn.y);
    this.interiors = new InteriorManager(this);
    this.vehicles = await VehicleManager.load(this);
    inventory.onClose = (c) => {
      if (c.vehicle !== undefined) this.vehicles?.boarding.closeCargoLid(c.vehicle, c.lid);
    };
    this.traffic = new Traffic(this);
    this.traffic.prime();
    this.ships = new Ships(this);
    uiStore.set({ density: this.traffic.density });
    settings.setDensity = (d) => {
      this.traffic?.setDensity(d);
      uiStore.set({ density: d });
    };
    this.combat = new Combat(this);
    this.combat.onPlayerDeath = () => respawn(this, 'hospital');
    this.peds = new Peds(this);
    this.lighting = new Lighting(this);
    this.ambient = new Ambient(this);
    this.police = new Police(this);
    this.minimap = new Minimap(mount, this.map.geo, this.traffic.graph);
    this.minimap.onTeleport = (p) => teleport(this, p);
    this.crime = new Crime(this);
    this.economy = new Economy(this);
    this.minimap.setMarkers([...this.crime.markers(), ...this.economy.markers()]);
    const loaded = await this.economy.load();
    if (!loaded) this.interactions.toast('Your safehouse is marked H on the map: sleep there to save.');

    this.loop = new GameLoop({
      fixedUpdate: (dt) => this.fixedUpdate(dt),
      update: (dt, alpha) => this.update(dt, alpha),
    });
    this.loop.start();
  }

  private fixedUpdate(rawDt: number): void {
    if (this.paused || this.minimap?.bigOpen) return;
    const dt = rawDt * (this.combat?.timeScale ?? 1);
    this.frame++;
    playerControlSystem(this, dt);
    this.seating.fixed();
    this.peds?.fixed(dt);
    npcSystem(this, dt);
    this.traffic?.fixed(dt);
    this.police?.fixed(dt);
    this.vehicles?.fixed(dt);
    this.interiors?.fixed();
    this.levels.fixed();
    physicsSystem(this, dt);
    this.vehicles?.afterStep();
    impactSystem(this);
    this.ecs.flush();
  }

  private update(rawDt: number, alpha: number): void {
    this.input.poll();
    const dt = rawDt * (this.combat?.timeScale ?? 1);

    if (this.input.pressed('debug')) {
      this.debug = !this.debug;
      this.debugDraw.g.visible = this.debug;
      uiStore.set({ debug: this.debug });
    }
    if (this.input.pressed('lanes')) this.map?.toggleLanes();
    if (this.input.pressed('map') && !this.paused && !inventory.visible && !modal.open) this.minimap?.toggleBig();
    if (this.input.pressed('pause')) {
      // Esc closes the inventory (or the map) first
      if (this.crime?.escape() || this.economy?.escape()) {
        // closed a shop or stopped a minigame
      } else if (inventory.visible) inventory.close();
      else if (this.minimap?.bigOpen) this.minimap.toggleBig(false);
      else {
        this.paused = !this.paused;
        uiStore.set({ paused: this.paused });
      }
    }
    if (this.input.pressed('inventory') && !this.paused && !this.vehicles?.boarding.busy && !modal.open) inventory.toggle();
    if (this.debug && this.input.pressed('wantedUp')) this.police?.setWanted(Math.min(5, this.police.stars + 1));
    if (this.debug && this.input.pressed('wantedDown')) this.police?.setWanted(0);
    if (this.debug && this.input.pressed('giveWeapons')) {
      // debug: every weapon, a stack of ammo for each, and body armour
      for (const id of WEAPON_ORDER) if (id !== 'fists' && inventory.count(id) === 0) inventory.give(id);
      for (const id of new Set(WEAPON_ORDER.map((w) => WEAPONS[w].ammo).filter((a): a is string => !!a))) inventory.give(id, 120);
      inventory.give('armor_vest');
      this.interactions.toast('Debug: all weapons, ammo and armour');
    }

    if (!this.paused && !this.minimap?.bigOpen) {
      playerActionSystem(this, dt);
      this.combat?.update(dt);
      this.police?.update(dt);
      this.interiors?.update(dt);
      this.peds?.update(dt);
      this.vehicles?.update(dt);
      this.ships?.update(dt);
      this.ambient?.update(dt, [this.camera.x, this.camera.y]);
      this.crime?.update(dt);
      this.economy?.update(dt);
    }
    if (!this.paused && !this.minimap?.bigOpen) this.seating.update();
    this.interactions.update(this.input, dt, !this.paused);
    this.levels.update();
    renderSyncSystem(this, this.paused ? 1 : alpha);
    cameraSystem(this, dt, this.paused ? 1 : alpha);
    this.map?.update(this);
    this.lighting?.update(this.paused ? 0 : dt);
    this.minimap?.update(this, dt);
    if (this.debug) this.debugDraw.draw(this.camera.scale, this.camera.viewRect());

    this.app.renderer.render(this.app.stage);
    this.publishStats(rawDt);
    this.input.endFrame();
  }

  private publishStats(dt: number): void {
    this.statsTimer += dt;
    if (this.statsTimer < 0.25) return;
    this.statsTimer = 0;
    const player = this.ecs.query('player', 'transform')[0];
    const t = player !== undefined ? this.ecs.get(player, 'transform') : undefined;
    const b = player !== undefined ? this.ecs.get(player, 'body') : undefined;
    const c = player !== undefined ? this.ecs.get(player, 'character') : undefined;
    const v = b?.getLinearVelocity();
    uiStore.set({
      stats: {
        fps: Math.round(this.loop.fps),
        steps: this.loop.stepsLastFrame,
        entities: this.ecs.count(),
        bodies: this.physics.bodyCount(),
        x: t?.x ?? 0,
        y: t?.y ?? 0,
        speedKmh: v ? Math.hypot(v.x, v.y) * 3.6 : 0,
        moveState: c?.moveState ?? '-',
        zoom: this.camera.zoom,
        device: this.input.padConnected ? `${this.input.lastDevice} (pad connected)` : this.input.lastDevice,
        renderer: this.app.renderer.name,
        map: this.map ? `${this.map.renderer.stats.chunks} chunks, ${this.map.renderer.stats.objects} objects, ${this.interiors?.liveCount ?? 0} interiors, ${this.vehicles?.count ?? 0} cars (${this.traffic?.agents.size ?? 0} traffic), ${this.peds?.count ?? 0} people (${this.peds?.life.count ?? 0} inside), ${this.vehicles?.effects.count ?? 0} particles` : '-',
      },
    });
  }
}
