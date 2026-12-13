import { Assets, Texture, type Spritesheet } from 'pixi.js';

/**
 * Loads the generated art: atlas pages (sprites) and tiling textures (separate files so they can
 * repeat). Anything missing falls back to flat colours / vector drawings, so the game runs with
 * a partial art set.
 */
export class MapArt {
  private sprites = new Map<string, Texture>();
  private textures = new Map<string, Texture>();

  static async load(base = import.meta.env.BASE_URL): Promise<MapArt> {
    const art = new MapArt();
    const root = `${base}assets/`;
    try {
      const index = (await (await fetch(`${root}atlas/index.json`)).json()) as { pages: string[] };
      const sheets = await Promise.all(index.pages.map((p) => Assets.load<Spritesheet>(`${root}atlas/${p}`)));
      for (const sheet of sheets) for (const [k, t] of Object.entries(sheet.textures)) art.sprites.set(k, t);
    } catch (e) {
      console.warn('atlas not loaded', e);
    }
    try {
      const manifest = (await (await fetch(`${root}manifest.json`)).json()) as {
        assets: Record<string, { kind: string; chosen: number | null }>;
      };
      const ids = Object.entries(manifest.assets)
        .filter(([, e]) => (e.kind === 'texture' || e.kind === 'strip') && e.chosen)
        .map(([id]) => id);
      const loaded = await Promise.all(ids.map((id) => Assets.load<Texture>(`${root}sprites/${id}.png`).catch(() => null)));
      ids.forEach((id, i) => {
        const t = loaded[i];
        if (!t) return;
        // Repeat + mipmaps: ground textures are drawn heavily minified when zoomed out, and
        // without mip levels fine detail (grass blades, gravel) aliases into noise.
        t.source.style.addressMode = 'repeat';
        t.source.style.mipmapFilter = 'linear';
        t.source.style.update();
        t.source.autoGenerateMipmaps = true;
        t.source.updateMipmaps();
        art.textures.set(id, t);
      });
    } catch (e) {
      console.warn('textures not loaded', e);
    }
    return art;
  }

  sprite(id: string): Texture | undefined {
    return this.sprites.get(id);
  }

  texture(id: string): Texture | undefined {
    return this.textures.get(id);
  }
}
