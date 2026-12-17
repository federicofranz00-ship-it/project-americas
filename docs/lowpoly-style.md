# Low-poly style rules

The look approved in phase 1 (2026-12-17) of `docs/lowpoly-plan.md`. Every model, script and
shader in the 3D overhaul follows these rules. Reference: the test block, at `/dev/lowpoly/` in the
browser and `docs/review/lowpoly/phase1/` as Blender renders.

## Camera

- Perspective, **lens 30°** (vertical), **tilt 25°** from straight down, leaning back so building
  fronts on the south side of a street show. North is always up.
- Distance comes from the width of the view: `D = (viewWidth / aspect) / 2 / tan(fov / 2)`.
  Game zoom is about 60–70 m wide on foot, out to about 200 m at speed.
- Near plane `0.4 D`, far plane `3 D + 200 m`. Keep the depth range tight; phones have coarse
  depth buffers.
- Tilt, lens and rotation mode are settings, not constants: the phase 3 dev panel changes them.

## Colour

- One material for everything: `MeshStandardMaterial`, flat shading, roughness 0.85, metalness 0,
  base colour from `palette.png`, emission from `palette_emit.png`. No outline.
- `palette.png` is 256×256 with 16×16 cells of 16 px. A face picks a colour by pointing all its UVs at
  the centre of a cell: `u = (col + 0.5) / 16`, `v = 1 - (row + 0.5) / 16`. Nearest filtering, no
  mipmaps.
- The colours are named in `assets/lowpoly/palette.json`; `tools/lowpoly-palette.ts` paints the
  textures and `palette.index.json` (name → cell). Scripts use names, never cell numbers. Unused
  cells are magenta, so a wrong lookup shows up at once.
- Rows:

  | Row | Group |
  |---|---|
  | 0 | stucco walls (white, cream, sand, peach, coral, salmon, pink, lilac, mint…) |
  | 1 | brick, concrete, metal, wood, trim, black, navy |
  | 2 | glass, window frames, doors, garage and roller doors |
  | 3 | roofs (terracotta, shingle, gravel, tar, membrane, solar) |
  | 4 | paving (asphalt, sidewalk, kerb, slab, pavers, travertine…) |
  | 5 | ground (grass, dry lawn, sand, wet sand, dirt, gravel, water, pool, mulch) |
  | 6 | vegetation (leaves, palm fronds, trunks, hedges, flowers) |
  | 7 | car paints |
  | 8 | prop colours and awning canvas |
  | 9 | skin and hair |
  | 10 | clothes and uniforms |
  | 11 | lights (all glow): lamps, neon, signs, head and tail lights, indicators, windows at night |

- Names ending in `*` glow: their cell is also painted in `palette_emit.png`. At night the
  material's emissive intensity goes up; by day it is 0.
- New colours go into an empty cell of the right row. Changing a cell recolours everything that
  uses it, which is the point.
- Mood: pastel Miami. Light warm stucco, terracotta and grey roofs, saturated palm greens, dark
  blue-grey asphalt (`#4B4E53`), off-white markings.

## Light

- Day: hemisphere sky light (sky `#BCD2EC`, ground `#6E7A5A`) and one sun from the south-west,
  52° up, with soft shadows. Night: the sky light drops to about 15%, a cool moon replaces the sun,
  glow cells light up, and street lamps are warm point lights at their heads.
- Shadows come from the sun only. Ground receives but doesn't cast. Shadow cost is the biggest
  item in the frame (7 of 13 ms on the laptop's Iris Xe at a 220 m box with a 4096 map), so the
  game keeps the shadow box tight around the view.

## Ground

- Ground is flat shapes taken from the map's ground layers (the same shapes the 2D renderer
  draws), triangulated as they are.
- **Drawn like the 2D map:** in paint order, before everything else, with the depth test off
  (`depthFunc = Always`). Overlapping shapes then never fight, which they do on phones however
  far apart their heights are. Within a layer, the later shape wins, as in 2D.
- Only traffic islands and medians (layer 5 grass and beds) stand up, as 0.2 m prisms. Props on
  sidewalks and lots stand at 0.04 m, props on roads at 0.08 m.

## Shapes

- Low-poly means few faces, not boxes: 6–8 sides for trunks and poles, 5–7 fronds per palm, faceted
  blobs for tree crowns and bushes. No smooth shading, no bevels smaller than about 10 cm.
- Every prop is modelled with its base at the origin and local **+X forward**. Blender's Z is up;
  map `(x, y)` is Blender `(x, -y)` and three.js `(x, z)`. A map rotation `r` is Blender
  Z-rotation `-r`.
- Face budgets, rough guide:

  | Kind | Faces |
  |---|---|
  | small prop (bin, hydrant, AC unit) | 20–80 |
  | street furniture (light, traffic light, bench, bus stop) | 60–250 |
  | palm, tree, bush | 60–300 |
  | car | 300–900 |
  | person | 150–400 |
  | house or shop (made in game from the footprint) | 100–600 |

- Buildings: storeys are 3.2 m. They get a plinth band, window bays about 3 m wide with frames, doors
  at their entrances, shopfront glass and a sign band for shops, a flat roof with parapet and
  clutter (AC units, stair housing, tank). Houses get eaves and a hip roof instead.
- Walls: hedges are boxes, masonry walls 1.5 m, fences as boards, chain-link as thin panels.
- What is not modelled: interiors behind windows (glass only, lit cells at night), cabins of cars
  (dark glass), small ground clutter below about 20 cm (it becomes a decal or nothing).

## Tools

- `tools/export-block.ts x y [size] [out]`: a square of the generated map to JSON
  (`--find` lists good junction squares).
- `tools/blender/lp.py`: shared library (mesh builder, palette UVs, material, camera, lights,
  render, glTF export). `kit.py`: props by code. `block.py`: builds the test block, renders review
  views, exports `.glb` with `--glb`.
- Blender 5.2.x, headless:
  `"C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" -b --factory-startup -P tools/blender/<script>.py -- <args>`.
