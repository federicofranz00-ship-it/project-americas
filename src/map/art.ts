import { Assets, Texture, type Spritesheet } from 'pixi.js';
import { blendVariants, wearTexture } from './wear';
import type { WearPatch } from './groundwear';

/** Suffixes of a texture's extra variants: tex_roof_gravel, tex_roof_gravel_b, _c ... */
const VARIANT_SUFFIX = ['_b', '_c', '_d', '_e', '_f', '_g', '_h'];

/**
 * Loads the generated art: atlas pages (sprites) and tiling textures (separate files so they can
 * repeat). Anything missing falls back to flat colours / vector drawings, so the game runs with
 * a partial art set.
 */
export class MapArt {
  private sprites = new Map<string, Texture>();
  private textures = new Map<string, Texture>();
  private variantLists = new Map<string, Texture[]>();
  private blends = new Map<string, Texture | undefined>();
  private wears = new Map<string, Texture>();
  private lots = new Map<string, Texture>();
  private wearSets = new Map<string, WearPatch[]>();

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
    try {
      // painted lot templates (public/assets/lots/<name>/ground.webp)
      const index = (await (await fetch(`${root}lots/index.json`)).json()) as { names: string[] };
      const loaded = await Promise.all(index.names.map((n) => Assets.load<Texture>(`${root}lots/${n}/ground.webp`).catch(() => null)));
      index.names.forEach((n, i) => {
        const t = loaded[i];
        if (!t) return;
        t.source.style.mipmapFilter = 'linear';
        t.source.style.update();
        t.source.autoGenerateMipmaps = true;
        t.source.updateMipmaps();
        art.lots.set(n, t);
      });
    } catch (e) {
      console.warn('lot templates not loaded', e);
    }
    try {
      // ground wear patches (public/assets/wear/<set>_<n>.webp), city overhaul Phase 5
      const index = (await (await fetch(`${root}wear/index.json`)).json()) as Record<string, { f: string; w: number; h: number }[]>;
      await Promise.all(
        Object.entries(index).map(async ([set, list]) => {
          const loaded = await Promise.all(list.map((e) => Assets.load<Texture>(`${root}wear/${e.f}`).catch(() => null)));
          const out: WearPatch[] = [];
          list.forEach((e, i) => {
            const t = loaded[i];
            if (!t) return;
            // clamped (the default), so a patch fill shows nothing past its transparent rim
            t.source.style.mipmapFilter = 'linear';
            t.source.style.update();
            t.source.autoGenerateMipmaps = true;
            t.source.updateMipmaps();
            out.push({ tex: t, w: e.w, h: e.h });
          });
          art.wearSets.set(set, out);
        }),
      );
    } catch (e) {
      console.warn('ground wear not loaded', e);
    }
    return art;
  }

  /** The ground wear patches of one set (asphalt, sidewalk, concrete, grass, dirt). */
  wearPatches(set: string): WearPatch[] {
    return this.wearSets.get(set) ?? [];
  }

  /** A painted lot template's picture. */
  lot(name: string): Texture | undefined {
    return this.lots.get(name);
  }

  sprite(id: string): Texture | undefined {
    return this.sprites.get(id);
  }

  texture(id: string): Texture | undefined {
    return this.textures.get(id);
  }

  /** A texture and its extra variants (`<id>_b`, `<id>_c` ...), those that loaded. */
  variants(id: string): Texture[] {
    let l = this.variantLists.get(id);
    if (!l) {
      l = [id, ...VARIANT_SUFFIX.map((s) => id + s)].map((v) => this.textures.get(v)).filter((t): t is Texture => !!t);
      this.variantLists.set(id, l);
    }
    return l;
  }

  /**
   * A ground texture with its variants blended in through soft patches (repeats every `reps`
   * tiles instead of every tile); the plain texture when it has no variants.
   */
  blended(id: string, reps = 4): Texture | undefined {
    if (!this.blends.has(id)) {
      const l = this.variants(id);
      let t: Texture | undefined = l[0];
      if (l.length > 1) {
        try {
          t = blendVariants(l, id.length * 7919 + id.charCodeAt(4), reps);
        } catch (e) {
          console.warn('blend failed', id, e);
        }
      }
      this.blends.set(id, t);
    }
    return this.blends.get(id);
  }

  /** The large wear layer (stains, dust, sun-faded patches; mostly transparent). */
  wear(kind: 'ground' | 'roof' = 'ground'): Texture {
    let t = this.wears.get(kind);
    if (!t) {
      t = kind === 'roof' ? wearTexture(7331, 1) : wearTexture(1979, 0.8);
      this.wears.set(kind, t);
    }
    return t;
  }
}
