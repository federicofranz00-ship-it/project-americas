/**
 * City overhaul test-spot pictures (docs/city-overhaul-plan.md, Phase 0). Dev server only.
 *
 *   overhaulShots('phase0')            every spot in tools/overhaul-spots.json
 *   overhaulShots('phase1', 'suburb')  one spot
 *
 * For each spot: noon, clear weather, the camera on the spot at the zoom that fits its width, a
 * pause for the map chunks to stream in, then the world (no HUD) rendered at twice the screen
 * resolution and saved through the dev server to docs/review/overhaul/<phase>/<name>.jpg.
 */
import type { Game } from '../game/Game';
import spots from '../../tools/overhaul-spots.json';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function installShots(game: Game): void {
  const w = window as unknown as { overhaulShots: (phase: string, only?: string) => Promise<string[]> };
  w.overhaulShots = async (phase: string, only?: string) => {
    if (!/^[a-z0-9_-]+$/.test(phase)) throw new Error('phase: letters, digits, _ and - only');
    const cam = game.camera;
    const minZoom = cam.minZoom;
    cam.minZoom = 0.02;
    const gfx = game.gfx as unknown as import('../render/pixi/world').PixiWorld;
    if (gfx.lighting) {
      gfx.lighting.forceHour = 12;
      gfx.lighting.setWeather('clear');
    }
    const saved: string[] = [];
    try {
      for (const [name, x, y, width] of spots.spots as [string, number, number, number][]) {
        if (only && name !== only) continue;
        // pixels per metre at zoom 1 (the camera's scale is zoom times this)
        const ppm1 = cam.scale / cam.zoom;
        const z = gfx.app.screen.width / (ppm1 * width);
        game.minimap!.onTeleport!([x, y]);
        cam.userZoom = cam.zoom = z;
        await sleep(6000);
        cam.userZoom = cam.zoom = z;
        await sleep(500);
        gfx.screenLayer.visible = false;
        let blob: Blob | null = null;
        try {
          const canvas = gfx.app.renderer.extract.canvas({ target: gfx.app.stage, frame: gfx.app.screen, resolution: 2 }) as HTMLCanvasElement;
          blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.9));
        } finally {
          gfx.screenLayer.visible = true;
        }
        if (!blob) throw new Error(`no picture for ${name}`);
        const res = await fetch(`/__shot?phase=${phase}&name=${name}`, { method: 'POST', body: blob });
        if (!res.ok) throw new Error(`${name}: ${await res.text()}`);
        saved.push(await res.text());
      }
    } finally {
      cam.minZoom = minZoom;
    }
    return saved;
  };
}
