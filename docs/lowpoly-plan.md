# Project Americas: low-poly 3D overhaul, step-by-step plan

Written 2026-12-16. Status: proposal, nothing started.

## 0. What changes and what doesn't

**The idea.** Drop the Flow paintings. Draw the whole world as low-poly 3D: flat-shaded meshes
coloured from one shared palette, seen from above by a tilted camera. The game underneath stays
a top-down 2D game: driving, collisions, traffic, pedestrians, police, crime, economy,
inventory and saves all keep working on the flat map as they do today.

| Stays as it is | Gets replaced |
|---|---|
| Map generator (`tools/gen-map.ts`, `src/map/gen/city/*`) and `city.json` | PixiJS world rendering (`src/map/render.ts`, `views.ts`, `art.ts`, `wear.ts`, `groundwear.ts`) |
| Physics (planck), colliders, breakable fence logic (`panels.ts`, `mapWorld.ts`) | Every Flow sprite and texture: `public/assets/sprites` (124 MB), `variants` (351 MB), `atlas` (80 MB), `lots` (28 MB), `wear` (2 MB) |
| ECS, traffic, parking, peds AI, police, combat rules, economy, inventory | The 2D character rig (`game/rig.ts`): becomes skinned 3D characters |
| HUD and menus (Preact, `src/ui/*`) | Car sprites (`vehicles/view.ts`, `art.ts`): become 3D models |
| Interior floor plans (`interior/plan.ts`) | Interior drawing (`interior/instance.ts`): becomes 3D rooms |
| Checks (`check-overlaps`, `check-roads`, `check-interiors`, `check-templates`) | Lighting overlay (`game/lighting.ts`): becomes real 3D lighting |

**What we gain**
- One consistent look everywhere. No more paintings that each lean at a different angle.
- Real height: buildings, bridges and highway decks, trees, cars.
- Real shadows and day/night lighting, with lit windows at night.
- Load size drops from about 585 MB of pictures to an estimated 20–40 MB of models.
- New art costs a Python script plus a Blender render, not a Flow session.
- Anything can be animated, broken or opened: doors, bonnets, fences, damage.

**What it costs**
- The biggest rewrite the project has had.
- Every visual object gets remade: about 25 car and boat models, about 130 prop kinds, about 60
  furniture pieces, trees, characters and weapons.
- Characters with animations are the hardest single part.

## 1. Decisions

**All decided 2026-12-17** (the user took the recommendations).

1. **Camera: tilted, north always up.**
   - Perspective camera, high above the player, leaning back about 25–35° from straight down, with
     a narrow lens (about 30°). Controls, minimap and GPS stay as they are.
   - The 3D feel comes from perspective, shadows, light, height and the tilt. No low camera, no
     rotation with the character: it must stay a top-down game, not a third-person one.
   - **Tilt 25°** (chosen 2026-12-17 from the phase 1 renders of 0°, 25° and 35°; easy to change
     later). Phase 3 adds a dev panel with sliders (tilt, height, lens, rotation mode) to tune it
     while driving.
   - Camera, controls, aiming and minimap are built to handle rotation from the start, so "follow
     the car's direction of travel, smoothed" can be tried as an option in phase 3. It is an
     experiment, off by default.
2. **Art look: flat-shaded faces, colours from a single 256×256 palette texture, no outline.**
   Every mesh uses the same material, which makes drawing very cheap. Pastel Miami palette:
   coral, teal, sand, mint, white stucco, terracotta roofs, deep palm greens.
3. **Models: mostly made by script in Blender, plus free CC0 packs where they help, recoloured
   to the palette.** CC0 means free for any use with no credit required (Kenney, Quaternius).
   Characters start from a CC0 animated pack; missing animations are made by script in Blender.
   Mixamo is used only for a specific gap, and only if the user signs in.
4. **Plot templates: generator first, set pieces later.** The generator fills every lot, the 719
   template plots included, using per-use recipes (farm, junkyard, industrial yard and so on).
   Dedicated 3D set pieces are swapped in for chosen lots later, the same way templates are
   placed today. The old `lot.json` layouts are a starting point for set pieces, not a duty to
   rebuild all 62.
5. **Flow paintings stay during the switch**, behind `?r=2d`, until the 3D version matches
   them; then they are deleted.

## 2. Phases at a glance

| Phase | What | Ends with | Your review |
|---|---|---|---|
| 1 | Style test scene | One street block rendered in Blender and in the browser | **Yes: do we like the look?** |
| 2 | Untangle drawing from game code | Game runs with drawing behind one interface, still PixiJS | — |
| 3 | 3D engine core | three.js world: ground, roads, camera, streaming, flag `?r=3d` | Drive around a grey city |
| 4 | Buildings | 25,018 buildings extruded from footprints, roofs, windows | **Yes** |
| 4b | Building detail | Facade trim, district styles, soft corner shading | **Yes** |
| 5 | Props and vegetation | Prop kits by Blender script; instanced placement of 299,054 props | **Yes** |
| 6 | Vehicles | ~25 models with wheels, lights, doors, bonnet, boot, damage | **Yes** |
| 7 | Characters | Skinned characters with about 25 animations, clothing variety | **Yes** |
| 8 | Lighting, weather, effects | Sun, shadows, night lights, rain, particles | Yes |
| 9 | Interiors | Cutaway roofs; 3D rooms and furniture | Yes |
| 10 | Set pieces and details | Dedicated 3D set pieces swapped into chosen lots; walls, fences, edges | Yes |
| 11 | Switch over and clean up | 3D by default; Pixi world and Flow files deleted | **Yes: final** |
| 12 | Tuning | Performance, low-end settings, load time | — |

Phases 5, 6 and 7 can run at the same time in separate sessions once phase 3 is done and the
look from phase 1 is fixed. Everything else runs in order.

---

## Phase 1: Style test scene (decide the look before building anything)

Goal: see the art direction on a real piece of our map before committing.

1. **Pick a test block.** A downtown block from `city.json` with one junction, a few shops, an
   apartment block, houses, palms, parked cars, a bus stop and street lights. Export its data
   (nodes, roads, lots, buildings, props, walls) to `assets/lowpoly/test-block.json` with a small
   `tools/export-block.ts`.
2. **Write the palette.** `assets/lowpoly/palette.png`, 256×256, laid out in 16×16 cells of 16 px.
   - Rows 0–5: building walls (stucco, brick, concrete, glass tones);
   - rows 6–7: roofs;
   - rows 8–9: ground (asphalt, sidewalk, grass, sand, dirt);
   - rows 10–11: vegetation;
   - rows 12–13: vehicles;
   - row 14: skin and hair;
   - row 15: lights. The light cells are marked emissive in a sidecar JSON, so they glow at night.

   A model picks a colour by pointing its UVs at a cell. Changing one cell recolours everything
   that uses it.
3. **Set up Blender for scripting.** Blender **5.2.3 LTS** (supported until July 2028) is installed at
   `C:\Program Files\Blender Foundation\Blender 5.2`. Every script targets 5.2; stay on 5.2.x
   patches for the whole project.
   - Make a `tools/blender/` folder with a shared `lp.py`: palette lookup, flat shading, a glTF
     export helper, and a review render (orthographic, tilted like the game camera, 1024 px,
     Eevee, sun from the south-west).
   - Run headless with `blender -b --factory-startup -P tools/blender/<script>.py -- <args>`.
4. **Model the test-block kit by script.** About 15 models:
   - 3 building styles (shop, apartment, house);
   - palm, tree, bush;
   - street light, bench, bin, hydrant, bus shelter;
   - one sedan;
   - one stand-in person (static pose).
5. **Build the scene in Blender** from `test-block.json`:
   - extrude buildings from their footprints;
   - lay roads, sidewalks and kerbs as flat meshes;
   - place the props.

   Render 4 views: day from the game's angle, night, zoomed out, close-up.
6. **The same block in the browser.** A throwaway page (`/dev/lowpoly-test.html`) with three.js
   loading the exported `.glb`. It shows that the in-browser look and speed match Blender.
7. **Review together.** I send the renders and the page link.
   - We adjust palette, camera angle, face count and outline (on or off) until it looks right.
   - Then the rules are written down in `docs/lowpoly-style.md`: palette, budgets, camera numbers,
     what may and may not be modelled.

**Done when:** you have approved the look. Nothing in the game has changed yet.

**Done 2026-12-17.** Look approved, tilt 25°. Rules in `docs/lowpoly-style.md`. Test page:
`/dev/lowpoly/`. Lesson: the ground's overlapping flat shapes z-fight on phones, so the ground is
drawn first in paint order with no depth test (see the style doc).

## Phase 2: Separate drawing from game code (still PixiJS)

28 source files import PixiJS today, including gameplay files (`peds.ts`, `police.ts`,
`combat.ts`, `crime.ts`, `traffic/signals.ts`). Before swapping the renderer, every drawing call
goes behind one interface, so gameplay code never touches the renderer.

1. **Add `src/render/api.ts`**, an interface the game calls. Rough shape:
   - `world.addCar(e, model)`, `world.addPerson(e, look)`, `world.addProp(...)`
   - `world.effect('sparks' | 'dust' | 'debris' | 'blood' | 'muzzle' | ..., at, dir)`
   - `world.decal(kind, at, rot, size)` for skids, blood and bullet holes
   - `world.breakPanel(...)`, `world.setLight(...)`, `world.highlight(e)`, `world.label(...)`
   - `camera.follow(...)`, `camera.shake(...)`, `camera.zoom`
   - `screenToWorld(x, y)` and `worldToScreen(p)`, used for aiming and clicking
2. **Implement that interface with the current Pixi code**, by moving code, not rewriting it, into
   `src/render/pixi/`.
3. **Change the 28 files to call the interface.** Gameplay files then import nothing from `pixi.js`.
4. **Check that nothing changed.**
   - Play through the main loops: drive, carjack, shoot, rob a store, police chase, ram a fence,
     enter an interior, sleep at the safehouse, buy clothes.
   - Run `tsc`.
   - Take the review screenshots and compare them with before.

**Done when:** the game is identical, and `grep pixi.js` hits only `src/render/pixi/` and the dev tools.

**Done 2026-12-17.** What came out of it:
- `src/render/api.ts` is the interface: `Pen` (flat shapes: markers, rings, aim lines, tracers,
  tape, spike strips, debug), `Node` (movable groups), and factories on `WorldRenderer`:
  `mapView`, `character` (with the `Rig` in `src/render/character.ts`), `vehicle` (`VehicleView`,
  fed the `RigState` in `src/vehicles/rigstate.ts`), `effects`, `interior` (`InteriorView`),
  `helicopter`, plus `prepare`, `attach`, `frame`, `setView`, `render`, `hasLook`.
- `src/render/layers.ts` holds the draw-order constants.
- `src/render/pixi/` is the 2D implementation: `world.ts` (the Pixi app and layers, formerly in
  Game), the map renderer, character rig, car views and art, particles, interiors' drawn half,
  lighting and weather, ambient planes and boats, the helicopter.
- Interiors were split: `interior/instance.ts` keeps the plan, walls, doors and their physics;
  `render/pixi/interior.ts` draws. Furniture colliders take their size from
  `InteriorView.itemSize`, so the 3D renderer must report the size it draws.
- Still to settle in phase 3: `Game.gfx` is typed as the Pixi world (pick the renderer by
  `?r=3d`); Pixi lighting also switches traffic headlights on at dusk (move that into game
  code); `src/dev/shots.ts` reaches into Pixi for screenshots.

## Phase 3: 3D engine core

1. **Add `three` (free, MIT licence)** and build `src/render/three/` implementing the same
   interface. Turn it on with `?r=3d`; the default stays 2D.
2. **Coordinates.** Map x maps to three x; map y (down) maps to three z; height is three y. One
   unit is one metre, as now.
3. **Camera.**
   - Perspective camera with the tilt and lens from phase 1.
   - Height follows the existing zoom logic: it pulls out with speed, uses `userZoom`, and keeps
     its minimum and maximum.
   - `screenToWorld` casts a ray onto the ground plane, so aiming and the cursor keep working.
4. **Chunks and streaming.**
   - The world is cut into 128 m chunks, matching the existing streaming cells.
   - A **Web Worker** builds each chunk's meshes from `city.json`, so the main thread doesn't stutter.
   - All static geometry of a chunk is merged into **one mesh per material**, so one chunk is about
     5 draw calls.
   - Chunks load in a ring around the camera and unload behind it, reusing `mapWorld.stream`.
5. **Ground.** Triangulate every ground shape with earcut (already a dependency), using the same
   shape list `build.ts` produces today.
   - Lots: grass, sand, dirt, paving.
   - Roads and junctions, sidewalks, crosswalks.
   - Water: a flat plane with a simple moving-wave shader, shore lines from the coast data, wet sand.
   - The ground is drawn like the 2D map: shapes in paint order, depth test off, before
     everything else (no z-fighting). Only traffic islands and medians stand up as low prisms.
   - Lane markings are thin quads a few mm above the road.
6. **Bridges and highway decks.** 40 nodes have `level` set. Decks become real raised roads
   (6–8 m) on pillars, with ramps sloping between levels. Their physics stays as it is today.
7. **A grey city.** Until phase 4, buildings are plain boxes, with height = floors × 3.2 m.
8. **Minimap.** Check how it is drawn; if it relies on Pixi, rebuild it as a plain canvas from map data.
9. **Performance meter.** A small on-screen panel showing frame time, draw calls, triangles and
   chunks loaded. Budget at 1080p:
   - under 1,000 draw calls;
   - under 1.5 M triangles on screen;
   - frame time under 10 ms on your machine.

**Done when:** with `?r=3d` you can drive across the whole city with grey boxes for buildings, and
all gameplay works (aiming, clicking, interact prompts).

**Done 2026-12-17** (`src/render/three/`). What came out of it:
- `world.ts`: scene, camera, sun and sky light with shadows, day and night, the performance meter
  (bottom left). URL settings: `?r=3d&tilt=25&fov=30&hour=13&shadows=0&perf=0`.
- The game asks the renderer where screen points land (`GameRenderer.projection`), so aiming,
  clicking and what counts as "in view" follow the tilted camera; checked: a point projected to
  the screen and back lands on the same spot.
- `map.ts`: 128 m chunks, each ground shape cut to its chunk and drawn in paint order (one draw call
  of ground per chunk); medians, fences, hedges and garden walls stand up; buildings are coloured
  boxes (floors x 3.2 m) that hide while their interior shows; props are simple stand-ins; decks
  at 7 m on pillars with sloping ramps; people and cars are lifted onto them.
- `scene.ts` (groups and flat overlays), `actors.ts` (stand-in people, cars, helicopter),
  `effects.ts` (particles, skid marks), `interior.ts` (floors, waist-high walls, furniture boxes).
  A big dimming sheet in the object layer splits the frame in two passes, as the 2D draw order does.
- Measured on the laptop (Iris Xe) at 1280x760, by day with shadows: 6-11 ms a frame, 40-250 draw
  calls, 60-120k triangles; driving at 140 km/h: median 11 ms, worst 23 ms. A chunk takes 1.4 ms
  to build (worst 38 ms). Jumping across the map stalls for up to about 1.3 s, as in 2D (the game's
  own loading, not the drawing).
- Left for later: building chunks in a Web Worker (on the main thread, at most 6 ms a frame, is
  smooth so far); the moving-water shader; street lamps and lit windows at night (night is only
  darker); towers in front of the player (phase 4.6).

## Phase 4: Buildings (made in the game from footprints, not in Blender)

25,018 buildings cannot each be modelled by hand. They are built in the chunk worker from
`poly`, `floors`, `type` and `entrances`.

1. **Walls.**
   - Extrude the footprint. Height = floors × 3.2 m, plus a 0.4 m parapet on flat roofs.
   - Walls are split into floors and bays about 3 m wide.
   - Each bay gets a window, a door or a plain panel, chosen from the building type.
   - Windows are recessed quads with dark glass, and pick an emissive cell at night.
2. **Style by type.**

   | Type | Count | Wall | Roof | Ground floor |
   |---|---|---|---|---|
   | house | 13,884 | stucco pastels | hip or gable, terracotta or grey shingle | front door, garage door |
   | apartment | 2,933 | stucco and concrete | flat, parapet | lobby door, balconies on upper floors |
   | store, pharmacy, laundromat, barber | 2,695 | painted render | flat | shopfront glass, awning, sign board |
   | restaurant, fastfood, bar, nightclub | 1,526 | brighter colours | flat | glass, awning, terrace |
   | workshop, garage, warehouse | 2,407 | metal cladding | low gable or flat | roller doors |
   | hotel, office | 1,063 | glass bands | flat with plant rooms | lobby |
   | towers (10+ floors, about 1,300) | — | glass and concrete bands | setbacks, crown | lobby |

3. **Roofs.**
   - Flat roofs get the roof-kit props by seed: AC units, water tanks, vents, stair housings,
     solar panels. This replaces `roofkit.ts`.
   - Houses get hip roofs from a straight-skeleton routine (simple footprints) or a gable fallback.
4. **Signs.** Shop names are drawn as text on a sign mesh. Names come from `b.name`, generated in
   a canvas atlas.
5. **Doors match the game.** Every entrance in `entrances` gets a door mesh at that exact spot,
   because walk-in interiors use them.
6. **Tall buildings blocking the view.** Anything between the camera and the player is cut: walls
   above about 2 floors within a small radius fade out with a dithered pattern. This is a common
   trick for top-down 3D games.
7. **Far away (level of detail).** Beyond about 400 m, buildings drop to plain boxes in their main
   colour, and beyond about 900 m to merged block shapes.

**Done when:** you approve a drive through downtown, the suburbs, the industrial area and Havana.

**Built 2026-12-17, waiting for that drive** (`src/render/three/buildings.ts`, `bworker.ts`, `bmats.ts`):
- Each chunk's buildings are made in a Web Worker and arrive a moment after the ground: walls by
  floor and bay, recessed windows and doors (every entrance in `entrances` gets its door in the
  right place), shopfront glass with an awning and a name board (`b.name`, else the shop type) on
  shops and restaurants, balconies on apartments, glass bands split into panes on offices and
  towers, setbacks and a crown on towers over 14 floors, roller doors on workshops.
- Roofs: houses get hip roofs (30 % gables) over the rectangles that cover their footprint; flat
  roofs get a parapet, a stair housing and AC units, tanks, vents and solar panels by seed; 60 % of
  plain workshops get a low metal gable.
- Night: every window pane is lit or dark on its own (warm, cool or TV blue); by day all glass is
  glass. Sign boards glow at night.
- Tall buildings: the camera at the normal zoom is only about 25 m up, so heights above 35 % of the
  camera's flatten smoothly (never past 60 %): low buildings keep their true height, towers never
  reach the lens, and roofs don't balloon. A dithered see-through circle (7 m) opens in whatever
  building stands between the camera and the player. URL: `cut=0` turns it off, `worker=0` builds
  on the main thread.
- Not done: LOD past 400 m (the view never reaches that far yet); signs use one small canvas per
  chunk instead of a shared atlas.
- Measured, downtown at 140 km/h along an 844 m route (laptop, 1280x760): 3D median 11.7 ms a
  frame, about 545k triangles and 210 draw calls; 2D on the same route median 15.1 ms. Both have
  hitches up to about 0.3 s (25 in 2D, 40 in 3D) from the game's own cell loading; making a
  chunk's buildings costs the main thread under 2 ms.

## Phase 4b: Building detail (added 2026-12-17 at your request)

Phase 4 gives every building windows, doors, awnings, balconies and roof clutter, but the walls
still read as flat low-poly boxes. This phase adds the small shapes and shading that make them
look made by hand, still flat shaded and palette coloured, still built from footprints in the
worker (`buildings.ts`). It comes straight after phase 4 so the building code is fresh, and
before phase 5 puts props in front of the buildings.

1. **Wall trim.**
   - Window sills and thin frames or surrounds; shutters on some houses and old-town windows.
   - A ledge between floors (string course), a cornice or coping at the roof line, a plinth along
     the bottom of the wall in a darker colour.
   - Steps or a small porch at front doors; door canopies on apartments and offices.
   - Corner pilasters or quoins on older buildings.
2. **Wall clutter** (by seed, so every building differs):
   - AC units hanging under windows, drainpipes down corners, gutters on house roofs, meter boxes,
     lamps beside doors, satellite dishes, house numbers.
   - Shops: a door frame, a step, a bin or crate by the service door, roller shutters on some.
3. **A style per district.** The districts in `labels` get their own recipe on top of the base
   per type:
   - **Deco Beach**: Art Deco, rounded corners, horizontal speed bands, vertical fins over the
     entrance, eyebrow ledges over windows, pastel walls with white trim.
   - **Calle Vieja**: old colonial fronts, arcades (covered walkways on pillars) along the street,
     tall shuttered windows, iron balconies, flat roofs with a decorated parapet, faded colours.
   - **Downtown and Financial District**: curtain walls with fins or mullion grids, podiums with
     lobbies, crowns and spires on the tallest towers.
   - **Warehouse Row, Rail Yards, South Works**: sawtooth and barrel roofs, loading docks, ribbed
     cladding, brick with painted signs.
   - **Suburbs** (Coral Gardens, Mango Grove, Sunridge and the rest): garages, porches, chimneys
     on some, gable vents, a mix of hip, gable and flat-roof modern houses.
   - **Resort Strip and Condo Row**: tall condos with balconies on every floor and glass railings.
4. **Silhouettes.** More shapes than a straight prism: L and stepped plans already come from the
   footprint; add stepped roof levels on long buildings, corner towers, roof terraces with
   railings, and pitched roofs on some low shops.
5. **Soft shading.**
   - Darker vertex colour at the base of walls and in inside corners (baked ambient occlusion: no
     cost per frame).
   - Small random shifts in each building's wall and roof colour so a street of the same type
     never looks copy-pasted.
   - (A screen-space ambient occlusion pass, if the frame budget allows, comes in phase 8.)
6. **Budget.** Detail only near the camera: trim and clutter are skipped for buildings beyond
   about 250 m and on floors the camera flattens away. Target: downtown under 1 M triangles at the
   furthest driving zoom (phase 4 uses about 0.55 M).

**Done when:** you approve a before/after set of the same spots (downtown, Deco Beach, Calle Vieja,
a suburb, the industrial area) and a drive through them.

**Built 2026-12-17, waiting for that review** (all in `buildings.ts`; `?detail=0` shows the phase 4
look for comparison):
- Each building takes the style of the nearest district label (within 900 m): Deco Beach → deco,
  Calle Vieja → colonial, Downtown / Financial District / Midtown → downtown, Warehouse Row / Rail
  Yards / South Works → industrial, the residential labels → suburb, Resort Strip / Condo Row →
  resort, the rest → base.
- Trim: sills on every window, eyebrows (deco) and hoods (colonial, half the apartments), ledges
  between floors, deco speed bands under the roof, a cornice on every flat roof (terracotta in
  Calle Vieja), a dark plinth, corner pilasters, steps at front doors, canopies over apartment and
  office doors, lamps beside doors, gutters and some chimneys on house roofs.
- Clutter: AC units under some windows, drainpipes, shutters (most of Calle Vieja, some houses),
  porches on suburban houses, bins and crates at shop back doors, loading docks at warehouse
  doors, satellite dishes and roof terraces with loungers and a parasol.
- Districts: rounded street corners and pastel walls with white trim in Deco Beach; arcades on
  pillars, iron balconies, tall shuttered windows, a stepped parapet and faded colours in Calle
  Vieja; podiums, fins and spires on towers; brick, ribbed cladding, sawtooth and barrel roofs in
  the industrial areas; porches, chimneys and some flat-roofed modern houses in the suburbs; a
  balcony with a glass rail on every condo floor in the resort areas. Some low shops get tiled
  hip roofs; corner lookouts on some deco, colonial and apartment roofs.
- Shading: walls darken towards the ground and in inside corners (baked into the vertex colours),
  and every building's colour shifts a little.
- Cost: 330k-440k triangles and 2-3 ms to draw a frame at the furthest driving zoom (laptop GPU,
  timed to completion); buildings are still made in the worker. Not done: the extra detail is
  not yet skipped for far buildings (not needed so far).

## Phase 5: Props and vegetation (Blender, by script)

1. **Make the list.** Write `assets/lowpoly/props.csv` with every prop kind and its typical size,
   taken from `city.json` and the sprite names:
   - 38 prop types;
   - 94 "extra" kinds;
   - roof kit items;
   - decals.

   Biggest by count: tree 29,079; palm 26,935; bush 56,174; parked_car 23,500 (cars, phase 6);
   streetlight 13,068; patio_set 10,558.
2. **One Python builder per family** in `tools/blender/props/`:
   - street: lights, poles, hydrants, benches, bins, bus shelters, signs, traffic lights, barriers;
   - yard: patio sets, umbrellas, sheds, wheelie bins, trampolines, pools;
   - industrial: pallets, barrels, crates, dumpsters, containers, tanks, pipes;
   - beach: loungers, umbrellas, lifeguard towers, boats on trailers;
   - farm: hay bales, troughs, fences.

   Each prop is about 50–600 triangles with palette colours, and 2–4 variants by colour or shape.
3. **Vegetation.**
   - 6 tree kinds × 3 variants, 4 palm kinds × 3 variants, 5 bush kinds, mangrove, hedge pieces,
     flower beds.
   - Leaves sway gently in the vertex shader (wind).
4. **Export.** One `.glb` per family. `gltf-transform` (free, npm) merges duplicates, quantizes
   and compresses (meshopt). A `manifest.json` maps prop kind to mesh name and size.
5. **Review sheet.** Blender renders a labelled contact sheet of every prop. I check it and send it to you.
6. **Placement in game.** Props are drawn with **instancing** (one draw call per prop kind per
   chunk), keeping position, rotation and seed-based variant from `city.json`.
7. **Ground decals** (oil, cracks, manholes, drains, leaves; 35,779 of them): flat quads with small
   palette shapes, plus the wear spots as low-poly stains. No grids this time.

**Built 2026-12-17, waiting for your review.** What came out, and where it differs from the steps:
- The kit: 176 prop kinds, 352 models (2–8 variants each), 44,306 triangles in all, made by
  `tools/blender/build_props.py` from one builder per family in `tools/blender/props/` (street,
  yard, industry, vehicles, beach, vegetation, decals). Every one of the city's 304k props and
  road items finds a model. Review sheets: `docs/review/overhaul/lowpoly5/sheet_*.png`.
- Vegetation: 6 palm kinds, 7 tree kinds, mangrove, 12 bush kinds (sea oats and dune grass among
  them), planters and potted palms; each gets a random turn, size (±14%) and shade. Leaves sway
  in the wind in the vertex shader, more towards the top.
- **Changed, export:** no `.glb` files. The kit is one small binary (`public/lowpoly/props.bin`,
  840 KB: positions at 1/128 m and one palette colour per triangle) plus `props.json` (where each
  model starts). The building worker reads it directly, so no glTF loader or gltf-transform.
- **Changed, placement:** no instancing. The worker copies every prop of a 128 m chunk into two
  merged meshes (standing props that cast shadows; flat ones such as decals and stepping
  stones), so a chunk costs 2 draw calls whatever it holds. Knocked-over props lie on the
  ground; power lines hang between poles with a little sag; lamps and signals glow at night.
  If the kit can't load, the old simple stand-ins are drawn instead.
- Shop awnings are drawn by the buildings (now striped), so the map's own awning props are skipped.
- Cost: props add 50k–75k triangles around the view; whole frames 350k–530k triangles and 1–5 ms
  to draw at the furthest driving zoom. Merging the busiest chunk (557 props) takes 9 ms in the worker.
- Cars and boats got simple low-poly models here; phase 6 still makes the real driven cars.

## Phase 6: Vehicles

1. **Model list** (keep the real-name base trims):
   - cars: BMW 330i, BMW X3, Cayenne, Charger, Civic, Corolla, Elantra, Huracán, Malibu, Mirage
     and the rest of the 15;
   - work and public: bus, box truck, cargo van, taxi version;
   - two wheels: motorbike;
   - water and air: boats (fishing, ferry, jet ski) and the helicopter.

   No badges or logos.
2. **Each car is about 800–2,000 triangles,** split into parts:
   - body;
   - 4 wheels (they spin and steer from `sim`);
   - bonnet and boot (they open, for the existing engine and trunk interaction);
   - doors (they open while getting in and out);
   - glass, headlights and tail lights (emissive, brake lights brighten when braking);
   - indicators (they blink).
3. **Paint.** One colour cell is swapped per car, so traffic gets varied colours with no new models.
4. **Damage.**
   - Impact points push nearby vertices in (soft dents).
   - Bumpers can hang off.
   - A burnt car switches to a charred palette.
   - Smoke above 70% damage.
5. **Wheel geometry from physics.** Wheel positions and sizes come from `model.axles` in the
   vehicle model, so the visuals match the physics.
6. **Boats** bob on the water; the helicopter rotor spins.

**Built 2026-12-17, waiting for your review.** What came out, and where it differs from the steps:
- `tools/blender/build_vehicles.py` makes all 30 vehicles of `public/vehicles/*.json` plus the
  police helicopter: the 15 cars, police car and SUV, taxi, van, box truck, bus, motorbike, scooter
  and 7 boats. Car bodies are lofted from cross-sections along the car (bonnet, windscreen, roof,
  rear window, boot, wheel arches) from a short profile per model, so a Huracán, an X3 and a Mirage
  have their own shapes; sizes, axles, tyres, doors, bonnet, boot and lamps come from the game's
  own vehicle files, so the drawing matches the physics. 1,300–1,500 triangles per car, 29,904 in
  all (630 KB). Review sheet: `docs/review/overhaul/lowpoly6/sheet_vehicles.png`.
- **Changed, parts:** a car is one mesh, not separate part meshes. Every triangle is tagged with
  its part and the vertex shader turns the parts: wheels roll with the distance driven and the
  front ones steer, doors swing on their hinges, bonnet and boot (or tailgate) lift, rotors spin.
  Lamps (head, tail and brake, indicators, reversing, light bar) are lit in the shader. One draw
  call per car.
- Paint is a colour per car (no colour cell swapping needed); police, taxi and bus keep their
  livery. Damage: the dented side is pushed in, flat tyres sag, a burnt car turns charred, an
  impact flashes. Not done: bumpers hanging off, smoke above 70% (the existing smoke effect stays).
- Boats bob and roll on the water. The phase 5 boat models are reused, stretched to the game's sizes.
- No glass see-through or people inside yet (phase 7, with the characters).
- If the kit can't load, the old box cars are drawn; cars made before it arrives switch over.
- Cost: well under 1 ms a frame for ~50 cars around the view.

## Phase 7: Characters (the hardest part)

1. **Base body.** One low-poly unisex body, about 800–1,500 triangles, with a simple skeleton of
   about 20 bones. If you pick option 3A, start from a CC0 character pack (Quaternius has free
   animated low-poly characters) and recolour it to the palette. Otherwise I model and rig it in
   Blender by script.
2. **Variety without many models.**
   - Swappable heads and hair.
   - Clothing by palette swap: shirt, trousers and shoes are separate colour cells.
   - Accessories: cap, sunglasses, backpack, bag.
   - Police, paramedic, worker and beach outfits.

   That gives thousands of looks from about 10 meshes.
3. **Animations (about 25):**
   - moving: idle, walk, jog, sprint, crouch walk;
   - fighting: aim pistol, aim rifle, shoot, punch, melee swing, hands up, taunt;
   - falling: fall, get up, dead;
   - in and around cars: enter car, exit car, sit;
   - activities: phone, filming, carry box, work with hands, jackhammer, wave, sleep.

   These match the poses `rig.ts` already has. They are exported as glTF animation clips and played
   through three.js's animation mixer.
4. **Speed.** Hundreds of people on screen: skinned meshes are expensive.
   - Characters near the camera are fully animated.
   - Characters far away animate at a lower rate, or become baked "imposters" (pre-rendered
     sprites from Blender) beyond about 120 m.
5. **Weapons** (6) and items (31) as small models, held in the hand bone. Inventory icons are
   rendered from those models by Blender, so the HUD matches.

**Built 2026-12-18, waiting for your review.** What came out, and where it differs from the steps:
- `tools/blender/build_people.py` models the body by script (no CC0 pack needed): a man's and a
  woman's build on one 11-bone skeleton (pelvis, spine, head, upper arms, forearms, thighs, shins),
  516 triangles each, plus 30 pieces that go on it: 5 haircuts, 7 hats (cap, helmet, hard hat,
  straw hat, sun hat, chef's hat, beanie), hood, tie, suit shirt, vest, hi-vis, backpack, courier
  bag, apron, badge, belt, bikini, the hero's chest stripe, sunglasses, collar, and 4 held weapons
  (pistol, rifle, knife, bat). 2,054 triangles in all (43 KB). Review sheet:
  `docs/review/overhaul/lowpoly7/sheet_people.png`.
- **Variety:** every triangle has a colour slot (skin, top, upper and lower sleeve, trousers, lower
  legs, shoes, hair, hat, accent). `src/render/three/people.ts` dresses the game's 18 looks (hero,
  hoodie, tourist, elder, suit, jogger, clerk, delivery, worker, gardener, chef, beach, farmhand,
  angler, party, cop, SWAT) from those pieces and colours, with each person's build, skin, hair
  and colours picked at random. The player's clothes shop mixes the top, head and feet of any look.
- **Changed, animations:** posed in code from the game's movement instead of recorded clips: walk,
  run and sprint cycles with bending knees and arm swing, turning on the spot, idle breathing,
  crouch and crouch-walk, sit, hands up, pushing a door, phone, filming, carrying, working with the
  hands, jackhammer, waving, aiming a pistol, rifle held low and raised, punches with a guard,
  bat/knife swings, flinch, knocked down, getting up, dead, asleep. Not done: getting in and out
  of cars and taunts (the game has no hook for them yet).
- **Speed:** one mesh per person, bones moved in the vertex shader, shadows move with the body. No
  measurable draw cost with the people downtown on screen; posing 80 people takes about 0.3 ms a
  frame, so no far-away stand-ins were needed.
- Not done: the 31 items as models and the inventory icons from them.

## Phase 8: Lighting, weather and effects

1. **Day and night.**
   - Port `lighting.ts`'s hour logic to a sun direction and colour, plus a hemisphere sky light and fog.
   - Shadows from the sun use a shadow map that follows the camera, covering what's on screen.
2. **Night lights.**
   - Windows, lamps and signs glow (emissive palette cells), plus a bloom pass.
   - Screen-space ambient occlusion (soft contact shadows), on a settings switch, if the frame
     budget allows (baked corner shading already comes in phase 4b).
   - Street lights (13,068) each draw a soft light pool on the ground: an additive quad, so no
     real light is needed.
   - Only about 16 real point lights, the ones nearest the player, light up cars and walls.
   - Cars get headlight cones (a quad plus a spotlight on the player's car).
3. **Weather.**
   - Clouds dim the sun.
   - Rain falls as instanced streaks; the ground darkens, shines and gets puddles.
   - Storms bring lightning flashes.
4. **Effects.**
   - Particles: dust, debris, sparks, smoke, splashes, muzzle flash, blood.
   - Decals: skid marks, bullet holes, blood, scorch marks.
   - Fences knocked down (from the breakable fence work) become physical panels that fall over.
5. **Settings menu:** shadows (off / low / high), draw distance, and pixel ratio, for slower machines.

**Built 2026-12-18, waiting for your review.** What came out, and where it differs from the steps:
- **Shared with 2D:** the street-light and puddle lists and the weather clock moved to
  `src/render/nightlights.ts`, so both renderers use them. The 3D side is `src/render/three/sky.ts`.
- **Day and night:** the sun swings east to west with the hour (never lower than about 17°, so
  dusk shadows don't run across the whole screen), warm at dawn and dusk; a blue moon light at
  night; sky, ground light and fog blend between day, dusk, night and overcast. Lightning flashes
  brighten everything for a moment.
- **Night lights:** windows and lamps glow, with a soft bloom at night only (worked out at half
  the screen's size). The street lights near the view each lay a warm pool on the ground; the 6
  nearest the camera are real lights that also light cars and walls. **Changed:** 6 real lights,
  not 16; more cost more than they added from this high camera. Cars with their lights on throw
  headlight cones; the player's car has a real spotlight.
- **Weather:** clear, cloudy, rain and storm change every few minutes. Clouds dim the sun; rain
  falls as streaks around the camera; while it rains the ground darkens and turns shinier, and
  puddles (tinted by the sky) fill in, then dry over about a minute and a half.
- **Effects:** soft particles (smoke, dust, fire, flash, spray) face the camera and darken at
  night; sparks and muzzle flashes glow; glass, debris and blood are small tumbling bits. Ground
  marks: skids, bullet holes, blood and a new scorch mark under exploded cars. Knocked-down
  fences tip over and land, then turn into the lying wreck.
- **Settings menu** (pause menu): shadows off/low/high, resolution low/medium/high, draw distance
  near/normal/far, night glow on/off. Saved in the browser.
- **Speed** (1280×760, downtown): about 9.8 ms a frame by day; night with glow about 12.4 ms (glow
  off, the same as day). Rain adds nothing measurable.
- **Not done:** screen-space ambient occlusion (the corner shading from phase 4b covers most of
  it, and it would cost several ms); reflections in puddles (they take the sky's colour instead).

## Phase 9: Interiors

1. **Entering.** When the player goes inside, that building's roof and the floors above fade out
   (cutaway) and the interior is shown in place.
2. **Building the rooms.** The interior plans from `interior/plan.ts` become meshes: floors,
   2.6 m walls with door openings, and stairs between levels.
3. **Furniture.** About 60 low-poly pieces (beds, sofas, kitchens, counters, shelves, tills,
   tables, bar, safes), made like the props in phase 5. Placement keeps today's furniture rules
   (`furniture.ts`, `handmade.ts`, `seating.ts`).
4. **Lighting.** Ceiling lights become point lights, since there are only a few per interior.

**Built 2026-12-18, waiting for your review.** What came out, and where it differs from the steps:
- **Furniture:** `tools/blender/build_furniture.py` models all 103 item types the game places
  (not 60), each at that item's own size read from `interior/furniture.ts`, so placement rules
  are untouched. 14,750 triangles, 280 KB (`public/lowpoly/furniture.bin/.json`). Upholstery is
  one marker colour that each building tints with its fabric colour (flats room by room); TVs,
  screens, lamps and neon glow. Ceiling fans turn. Sheet: `docs/review/overhaul/lowpoly9/sheet_furniture.png`.
- **Walls:** not all at 2.6 m, or the camera could not see into rooms. Walls running along the
  view and the building's back wall stand at 2.6 m; walls across the view stand 1 m high
  (cutaway). Windows are cut into the outer walls (sill, glass, frame, lintel), doors leave
  openings with a lintel over them in tall walls, and door leaves match the wall they are in.
- **Floors:** each building's own floor materials (now in the shared `interior/style.ts`, used by
  the 2D game too): planks for wood, laid tiles for tile, bath, linoleum and checker floors.
- **Stairs:** steps rising on the way up, darker steps on the way down, landings, a handrail
  on posts; lifts as a cage; on the roof a hatch.
- **Lights:** the 6 real lamps from phase 8 move to the ceiling lights nearest the view while you
  are inside (always on, stronger at night), hung just under the fans. Every surface also gets a
  touch of the building's light colour so rooms read at night.
- **Speed:** about 6 ms a frame inside the 80-table restaurant against 5 ms outside (1280×760).

## Phase 10: Set pieces and the remaining map detail

0. **Generator first (done in phases 4–5, not here).** In 3D mode the generator fills every lot,
   including the 719 that hold painted templates today. It dresses each lot by what it is used for:
   - farm: crop rows, barn, silos, hay bales;
   - junkyard: car stacks, tyre piles, scrap heaps, a fence;
   - industrial yard: pallets, containers, a forklift;
   - and so on for each use.

   So the 3D city never waits on hand-made pieces, and the paintings can go at switch-over.
1. **Set pieces swapped in on top.** Same mechanism as today's templates: after the generator, a
   set piece replaces a lot of matching size, frontage and zone (rotated with the existing `tpl.m`
   matrix).
   - A set piece is a `lot.json` with buildings, solids, fences and a new `layout:
     [{ kind, x, y, rot, variant }]` list of models and ground patches.
   - Sources: the 62 old layouts where they were good (their solids already give positions and
     sizes; I label what each one is), plus new places worth hand-designing (marina, gas station,
     drive-in, stadium car park...).
   - Which ones and how many is chosen by you from the review of the generated city.
2. **Walls, fences and hedges (42,930):**
   - fences, chain-link and masonry walls become posts plus panels, instanced;
   - hedges become box hedges with a leafy palette;
   - they still break per panel, with a falling animation.
3. **Edges (26,015):** coping, garden beds, kerbs, seawalls, riprap, wrack lines, boardwalks and
   dock edges, each a strip mesh along its points.
4. **Parks and plazas:** fountains, planters, playgrounds and pergolas, using the phase 5 kits.

## Phase 11: Switch over and clean up

1. **Make 3D the default.** `?r=2d` stays available for one release as a fallback.
2. **Full parity checklist**, by playing through every system:
   - driving every vehicle;
   - boarding, carjacking and hotwiring;
   - combat with each weapon;
   - store robbery, ATM, safehouse, clothes shop and garage respray;
   - police chase and losing the wanted level;
   - taxis and buses;
   - interiors, ramming fences, beach and water, highway decks, day and night, rain.
3. **Delete** the Pixi world renderer, `pixi.js` (unless the map editor still needs it), and the
   Flow folders (`sprites`, `variants`, `atlas`, `lots/*/ground.webp`, `wear`).
4. **Update the dev tools.**
   - The asset gallery becomes a 3D model viewer.
   - `/dev/editor` keeps its 2D view of the map data.
   - The review-screenshot tool (`/__shot`) works with the new renderer.
5. **Update memory and docs.** The old "Flow art" and "world detail like Gemini paintings" goals
   are retired; the style guide replaces them.

## Phase 12: Tuning

1. **Profile on your PC and on a weaker laptop setting:** draw calls, triangles, shadow cost,
   worker build time per chunk, memory.
2. **Fix the hot spots,** typically:
   - more instancing;
   - fewer shadow casters (props under 1 m cast none);
   - lower detail for far chunks;
   - smaller textures for text signs.
3. **Load time.** Compressed `.glb` files and a compressed `city.json`. Measure the cold start
   against today's 16 s.

---

## How the work runs

**Order and parallel work**
- Phases 1 → 2 → 3 run in order, in this session or one session.
- After phase 3, three sessions can run side by side, each in its own folder copy:
  - props and vegetation (phase 5);
  - vehicles (phase 6);
  - characters (phase 7).

  They share only the palette and `tools/blender/lp.py`, which are fixed after phase 1.
- Phase 4 (buildings) runs alongside them in the main session, because it touches the chunk worker.
- Phases 8–12 run in order after that.

**Rough size,** in working sessions like today's:

| Phase | Sessions |
|---|---|
| 1 | 1–2 |
| 2 | 1–2 |
| 3 | 2–3 |
| 4 | 2–3 |
| 5 | 2–3 |
| 6 | 2 |
| 7 | 3–4 |
| 8 | 2 |
| 9 | 1–2 |
| 10 | 2–3 |
| 11–12 | 1–2 |

About 20–30 sessions in total. The game stays playable on the live site throughout, because 3D
stays behind the `?r=3d` switch until phase 11.

**How Blender is used.** Headless scripts run by me, with no clicking:
- every model is a Python function, so changing a style rule re-makes the whole kit in minutes;
- every kit gets a review render, which I look at before sending it on.

A live link to Blender's window isn't needed for this; it's useful only if you want to sculpt
something by hand together later.

**What I'll show you at each checkpoint**
- Blender review renders.
- Screenshots from the game.
- A link to the live site with `?r=3d`.

## Risks and how each is handled

| Risk | Handling |
|---|---|
| The look doesn't work at game scale | Phase 1 tests it on a real block before any engine work |
| Too slow with 25k buildings and 300k props | Merged chunk meshes, instancing, worker builds, far-away detail levels; budgets checked from phase 3 on |
| Tall towers hide the player | Fade walls between camera and player (phase 4.6); camera tilt kept steep |
| Characters look stiff or cost too much | Start from a CC0 animated pack; fewer animation updates and pre-rendered stand-ins far away |
| Gameplay breaks during the switch | Phase 2 separates drawing first; `?r=2d` fallback until the end; parity checklist |
| Mixed styles while half-done | 3D only behind the switch; nothing mixed on the default site |
| Real car names | Shapes only, no badges or logos (same as now) |
