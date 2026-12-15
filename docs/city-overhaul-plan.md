# City overhaul plan

Written 2026-12-13, after the screenshot review of one downtown junction. That review showed three problems that keep coming back however many detail passes we add:

- **Green: repeating textures.** One small roof or ground tile is stretched over 60–80 m, the same on every building.
- **Red: odd placement of small things.**
  - boxes on the sidewalk and in the parking lane;
  - a box hanging off a roof edge;
  - a big tree on a small paved square;
  - an empty dark pad behind a building.
- **Yellow: odd placement of buildings.**
  - towers crammed together at different angles along a curve;
  - buildings that don't share a line along the street;
  - large leftover grey pads between them.

Earlier passes treated symptoms: detail added on top, checks that flag problems one kind at a time. This plan changes how the city is laid out and drawn, so those problems stop being produced.

---

## 1. Goals and rules

1. **Every lot reads as designed.** A building, its yard, its parking and its planting belong together and line up with their own street.
2. **No visible repetition.** No texture tile, roof or lot is noticeable as a copy at play zoom.
3. **Things stand where they make sense.** Sidewalk furniture sits in a line by the kerb, roof equipment stays inside the roof, and nothing sits in a parking lane, a pool or the sea.
4. **The city is not regular.** Irregularity comes from the curving street network and from variety between plots: widths, depths, setbacks, building types, merged plots, the odd empty or overgrown plot. It never comes from buildings sitting at random angles. Each building is squared to its own street, so curved streets give curved rows. No grid look, no roundabouts (both standing rules).
5. **The map stays generated and editable.** We can still change a street or a district and regenerate. Nothing is frozen into hand-placed pictures of the whole city.
6. **Same tools as now.** Art comes from Flow in Chrome (Nano Banana), with no paid APIs. Load time is not a priority.
7. **Original look.** General ideas only, placeholder names, no copying of any existing game.

---

## 2. What Gemini does in this plan

Gemini (through Flow) is an artist we brief. It never repaints screenshots of the game. It has three jobs:

1. **Lot templates (the main job).** Whole lots painted from straight above at a fixed scale and light direction. Examples: a gas station, a strip mall, a motel, an office plaza, a corner shop with its yard. Each picture is painted once. I add a small data file next to it saying where the walls, doors and live things are. The game reuses the template on every plot of the right kind and size, mirrored, tinted or slightly stretched.
2. **Ground detail.** Ground-only textures (wear, stains, oil, grass patches, cracks) blended faintly over the drawn ground to hide tiling.
3. **Roof textures.** Several variants of each roof material (gravel, membrane, tar, metal) so neighbouring buildings don't share one tile.

Things Gemini never paints into a template:
- **cars, people and trees that sway:** the game adds those live;
- **roads and sidewalks:** the game draws those, so there are no seams between templates.

### Why not repaint every screenshot of the city

We looked at that; it would need about 1,400 to 2,000 images. Gemini moves roads and buildings when it repaints, so collisions would not line up. Neighbouring images would show seams. Shadows and parked cars would be baked in, and any map change would mean repainting. Templates avoid all of this: about 150–300 images, reused, with exact collisions.

---

## 3. Overview of the phases

| Phase | What | Sessions | Map rebuild? |
|---|---|---|---|
| 0 | Test spots, capture script, targets | 1 | no |
| 1 | Roofs and textures | 1–2 | no |
| 2 | Plots-first layout (the core fix) | 3–4 | yes |
| 3 | Painted lot templates | 2–3 + Flow time | yes |
| 4 | Zones and one final check | 1–2 | yes |
| 5 | Painted ground detail | 1 + Flow time | no |
| 6 | Clean-up, tuning, deploy | 1–2 | yes |

That's about 10 to 15 sessions in all. Each phase ends with a **review checkpoint**: you look at the before/after pictures of the test spots and decide whether we go on, adjust, or roll back.

Phases 1 and 5 only change how things are drawn, so they can run at any time. Phase 3 needs the plots from Phase 2. Phase 4 is best done after Phase 2, because the zones depend on the plots.

---

## 4. Phase 0: Groundwork (1 session)

### Step 0.1: Choose the test spots
Pick three spots and record them in `tools/detail-shots.json` (the file and `tools/detail-shots.sh` already exist and render spots with `tools/preview-map.ts`):
- **Downtown:** the junction from the review screenshot (towers on a curve, the fountain square, the domed building).
- **Suburb:** a curved street with houses, yards and a neighbourhood green.
- **Industrial:** warehouses, yards and a tank farm.
- Optionally a fourth: the beach front or Havana.

Each spot is about 330 × 185 m, the size of the review screenshot.

### Step 0.2: A capture script that works in the game
`preview-map.ts` draws the map offline. We also want real in-game pictures (lighting, sprites, shadows). The script will:
1. jump the camera to each spot at a fixed zoom, at noon in clear weather;
2. wait for everything to load;
3. save a screenshot per spot to `docs/review/overhaul/<phase>/<spot>.jpg`.

This runs at the start and end of every phase, so every change is judged on the same views.

### Step 0.3: Target looks
For each spot, keep the Gemini painting from the earlier review as the target, and write three or four lines of plain description: what makes the target look right. Example for downtown: "street wall along the curve, towers set back on a podium, roof equipment in rows, one plaza per block, trees in a line by the kerb".

**Done when:** the spot list, the script and the targets exist, and the "before" pictures are taken.

---

## 5. Phase 1: Roofs and textures (1–2 sessions, no map rebuild)

All of this is in how the map is drawn (`src/map/roofkit.ts`, `src/map/views.ts`, `src/map/render.ts`, `src/map/build.ts`), so changes show on reload without regenerating.

### Step 1.1: No glass tops on towers
From straight above, a tower shows its roof, not glass. Replace the `glass` roof material on towers with:
- a gravel or membrane roof;
- a parapet border drawn around the edge (darker, 0.4–0.6 m);
- a mechanical penthouse or core box in the middle (stairs and lifts), sized to the tower.

The tallest towers keep their helipads. Glass can survive as a thin facade strip along the roof edge, at most.

### Step 1.2: Roof texture variants
- For each flat roof material, generate 4–6 texture variants in Flow: gravel, membrane, tar and metal, in different wear and tone.
- Each building picks a variant by its id, plus a random rotation (0/90/180/270), a random offset and a small tint (±6% brightness, a slight warm or cool shift).
- Neighbouring buildings with the same material now look different.

### Step 1.3: A large wear layer
- A soft, large-scale overlay (about 40–80 m across) multiplies over roofs and ground: water stains, dust, sun fading.
- Because it is much larger than the tile, it hides the repeat.
- Each building gets its own offset into the overlay.

### Step 1.4: Roof layout in sections
Today equipment is scattered by rules. Instead:
1. The roof is inset by the parapet; nothing may cross that line.
2. The core box goes in the middle (or in line with the building's long axis).
3. HVAC units and fans go in rows parallel to the long side, on a regular spacing, grouped in one or two clusters.
4. Walkway pads (lighter strips) link the roof hatch to the equipment.
5. Skylights go in rows on big-box stores and warehouses, never mixed into the HVAC rows.

### Step 1.5: Anti-repeat for the ground
- Asphalt, sidewalk, grass and concrete tiles get the same treatment as roofs: several variants, random rotation per patch, and the large wear layer.
- Road paint and crossings stay as they are.

**Checks:** `npx tsc --noEmit`, `npm run build`, `npx tsx tools/check-detail.ts` (flat roofs with no equipment must stay at 0).

**Review checkpoint:** before/after pictures of the three spots. The green problem should be gone.

---

## 6. Phase 2: Plots-first layout (3–4 sessions, the core fix)

Today `populate()` in `src/map/gen/city/blocks.ts` walks along each road and drops a rectangle every few metres, turned to the road's direction at that spot. Infill stamps then fill the middle of each block. Phase 2 replaces that with: **block → plots → one building per plot → the rest of the plot becomes its yard.**

The blocks themselves already exist: `net.blocks` from `streets.ts`, as polygons whose edges know whether they are a road, the shore, a corridor or the map edge (`split.ts`). We keep the street network exactly as it is.

### Step 2.1: Split each block into plots
Done in a new file, `src/map/gen/city/plots.ts`:
1. **Frontage.** Find each block's road edges (edges tagged `road`). Plots are laid out along these, so every plot touches a street.
2. **Cut along the frontage.** Walk along each road edge and cut the block with lines that run perpendicular to the edge at that point (not to a global axis), so plots along a curve fan out with the curve.
3. **Varied widths.** Plot widths are drawn per district (for example suburbs 16–26 m, downtown 20–60 m), with no fixed rhythm.
4. **Depth.** Plots run back from the street to a depth drawn per district. Where two frontages meet at the back of a deep block, they share a back line. A wide block can get an alley down the middle (downtown and Havana) or keep a shared green or car park (suburbs and midtown).
5. **Corners.** Where two road edges meet, the corner plot is cut on both sides, gets frontage on both streets and can take an L-shaped or chamfered building.
6. **Variety.**
   - About 10–15% of neighbouring plots merge into one wide plot (big buildings, car parks).
   - About 3–5% stay empty or overgrown, or become a small park.
   - Every block is split on its own lines, so neighbouring blocks never line up into a grid.
7. **Shore and corridor edges** are not frontage. Plots that back onto water become waterfront plots (docks, seawall gardens).

Each plot records:
- its polygon;
- its frontage edge (the line it is squared to);
- its district;
- whether it is a corner plot;
- its width and depth.

### Step 2.2: Plot types by district
Each district gets a recipe of plot types with weights, replacing today's `pick(z)` per building:

| District | Plot types |
|---|---|
| Downtown, financial | Street-wall blocks (buildings fill the frontage, 0–2 m setback), towers on podiums set back above, one plaza per block, service yards behind |
| Midtown, uptown | Mixed: mid-rise apartments, offices, shops with parking beside or behind |
| Deco, resort, condo | Hotels and condos along the beach roads; small shops |
| Havana | Narrow plots, buildings to the sidewalk, courtyards behind, alleys |
| Suburbs, westside, gables, grove | House lots with varied setbacks; a corner shop or small strip mall at bigger junctions |
| Villas, island | Large waterfront lots with deep gardens and docks |
| Industrial, port | Big yards, warehouses with truck courts at the front, tank farms |
| Farms | Large parcels with a farmhouse and barns near the road, fields behind |

The special places keep being placed by the same "near a target" logic, but now into suitable plots: police stations, banks, gas stations, the safehouse, malls and others.

### Step 2.3: One building per plot, squared to its own street
- The footprint comes from the plot: plot width minus side gaps, depth by building type, pushed to the district's setback line.
- The existing footprint shapes (`shapes.ts`: L-shapes, courts, garages) are reused, fitted to the plot rather than to a road rectangle.
- Corner plots get corner shapes (L, chamfer, or a building that wraps the corner).
- Downtown street-wall plots: neighbouring buildings touch side to side, varying in height and roof material, so the frontage reads as one wall with variety.
- The building is turned to its plot's frontage edge, never to the road tangent at a single point. That is what stops the fanning and tilting.

### Step 2.4: The rest of the plot becomes its yard
Everything that today is placed into free space gets placed into the plot it belongs to:
- house front yards, drives, back yards, pools and sheds;
- shop service sides (bins, AC), loading docks, car parks;
- warehouse truck courts and work yards;
- planting strips along the side lines.

The old infill stamps (tree stands, greens, pocket parks and paved service yards dropped into gaps) are **removed**. The only greens left are plots the recipe chose to keep green, laid out as parks.

### Step 2.5: Keep everything downstream working
These depend on buildings and must keep passing:
- doors and entrances on the street side;
- interiors: `npm run check:interiors` must say OK;
- parked cars and kerb parking (traffic system);
- the shop and crime systems that look up buildings by type;
- the spawn point at the safehouse;
- road checks unchanged (the streets don't change): `npx tsx tools/check-roads.ts` at baseline;
- all the world detail from earlier sessions (yards, roofs, docks, beach), which moves into the plot-based placement.

### Step 2.6: Roll out district by district, behind a switch
1. A generator option (`plots: true`) switches between the old and new placement. The old one stays until the new one is better on the test spots.
2. Order: downtown and midtown first, because that's where the review problems are worst. Then suburbs, then industrial and port, then farms, villas and islands.
3. After each district: regenerate, run all checks, take the test-spot pictures.

**Checks:**
- `check-detail` and `check-overlaps` at or near zero;
- interiors OK;
- roads at baseline;
- a new plot check in `tools/check-plots.ts`, which flags:
  - plots with no street frontage;
  - buildings not squared to their plot (more than 2°);
  - empty paved areas over 300 m² that belong to no plot;
  - neighbouring buildings overlapping;
  - setbacks that differ by more than the district allows along one street.

**Review checkpoint:** after downtown and midtown, then after each further district. The yellow problem should be gone.

---

## 7. Phase 3: Painted lot templates (2–3 sessions plus Flow time)

### Step 3.1: The template format
Each template is a folder in `public/assets/lots/<name>/`:
- `ground.webp`: the painted lot from straight above at a fixed scale (for example 8 px per metre), covering the whole plot with no roads or sidewalks.
- `lot.json`, the data file I write.

What `lot.json` holds:
- size in metres and how far it may stretch (for example ±12% width, ±8% depth);
- frontage side (which edge faces the street);
- building footprints: outlines, building type, floors, roof (painted into the picture or drawn by the game);
- collision outlines for walls, fences, planters and kiosks;
- doors: position and which building they open;
- live slots: parking stalls, where pedestrians wander, the cashier, ATM, pumps;
- light points for night (lamps, canopy lights, signs);
- whether it may be mirrored, and the tint range.

Example (gas station):
```json
{
  "size": [46, 36], "stretch": [0.12, 0.08], "front": "south", "mirror": true,
  "buildings": [{ "type": "gas_store", "poly": [[24,2],[38,2],[38,12],[24,12]], "floors": 1, "roof": "painted" }],
  "solid": [[[6,14],[30,14],[30,26],[6,26]]],
  "doors": [{ "building": 0, "at": [31, 12] }],
  "slots": { "pumps": [[10,18],[16,18],[22,18],[10,22],[16,22],[22,22]], "parking": [[40,6,90],[40,9,90]] },
  "lights": [[18,20,"canopy"]]
}
```
`solid` is the canopy pillars and islands. The parking entries are x, y and angle.

### Step 3.2: The style guide for prompts
One fixed block of text opens every template prompt, so all templates match:
- straight top-down orthographic view, no perspective, no horizon;
- sun from the upper left, soft short shadows; the same direction the game uses;
- fixed scale stated in metres ("this image covers 46 m by 36 m");
- no cars, no people, no text, no logos, no real brands;
- the same palette and painterly finish as the existing world-detail art;
- the lot ends with a clean straight edge on the street side; no road or sidewalk.

Model choice follows the current notes: Nano Banana 3 at 2K for large pieces, Nano Banana 2.1 for the small world-detail kit.

### Step 3.3: The first five templates (proof)
1. Gas station
2. Strip mall (four or five units, car park in front)
3. Office plaza (forecourt with planters and a fountain, tower footprint)
4. Motel (L-shaped, parking court, small pool)
5. Corner shop with a side yard

For each: generate 3–4 versions in Flow, pick one, clean the edges, write `lot.json`, place it in the game on one test spot.

**Review checkpoint:** you see the five in the game and decide whether to go on.

### Step 3.4: The full set (about 30 kinds, 150–300 images)
Grouped by district, each with 3–6 variants:
- **Commercial:** gas station, strip mall, mini-mart, fast food with drive-through, car dealer, car wash, bank with drive-through, pharmacy, laundromat, bar, nightclub with valet, mall entrance plaza.
- **Downtown:** office plaza, tower podium, hotel forecourt, parking garage, pocket plaza.
- **Havana:** courtyard block, café corner, small square.
- **Residential:** apartment block with amenity court, villa with pool garden, townhouse row.
- **Industrial:** warehouse with truck court, workshop yard, junkyard, tank farm, container yard.
- **Rural:** farmyard with barn and silos, roadside fruit stand, RV park, rest stop.

### Step 3.5: The template fitter
In the generator:
1. For each plot, find templates whose type suits the plot and whose size fits within the stretch limits.
2. Choose among them by weight, avoiding the same template within about 400 m, and mirroring at random.
3. If none fits, the plot stays procedural (Phase 2). Templates are never forced, and the mix of templated and procedural lots also keeps the city from looking regular.
4. Ordinary houses and plain shops mostly stay procedural; templates are for lots with a strong identity.

### Step 3.6: Drawing templates in the game
- The template picture is drawn as the plot's ground layer, scaled and turned to the plot.
- The game adds the live layer on top: cars in the slots, people, sway on trees, night lights from the light points.
- Collisions and doors come from `lot.json`, transformed into place.

**Checks:**
- interiors OK, with template buildings getting interiors like any other;
- check-overlaps at zero for templated plots;
- a new template check flags templates whose collision outlines leave the plot, and doors that don't touch their building's outline.

**Review checkpoint:** the three test spots plus a few templated lots in other districts.

---

## 8. Phase 4: Zones and one final check (1–2 sessions)

### Step 4.1: Street zones
Each sidewalk is split into:
1. **Kerb strip** (0.5 m): nothing but kerb.
2. **Furniture strip** (1–1.5 m): trees, lamps, bins, benches, hydrants, newspaper boxes, utility cabinets, bike racks. They stand in one line, on a rhythm per street (for example a tree every 9–12 m, lamps between), with gaps at crossings, drives and bus stops.
3. **Walking strip:** always clear.
4. **Frontage strip** (shop side, where wide enough): café tables, planters, A-boards.

The parking lane and the road carry nothing but cars and road markings.

### Step 4.2: Roof zones and yard zones
- **Roofs:** the parapet inset, the core box, the equipment rows (Phase 1.4).
- **Yards:** front yard, drive, back yard, service side and pool deck, each as its own area of the plot.

### Step 4.3: Every prop type declares where it may stand
A table in the generator, one line per prop type, giving:
- the zones it may stand in (example: `utility_cabinet: furniture strip or against a building wall`);
- its footprint (from the sprite size);
- whether it may touch water (boats, buoys, pilings) or must stay on land.

### Step 4.4: One final check replaces the patchwork
1. A last pass removes any prop whose whole footprint is not inside one of its allowed zones.
2. This replaces `tidy()`, most of `finishHomes()` and several one-off fixes from earlier sessions.
3. `tools/check-overlaps.ts` becomes the report for this pass: how many props were removed by type and where. A high count means a rule upstream needs fixing.

**Review checkpoint:** the red problem should be gone.

---

## 9. Phase 5: Painted ground detail (1 session plus Flow time)

1. In Flow, generate ground-only layers: asphalt wear and oil, sidewalk stains and gum spots, concrete cracks and patches, grass with worn paths and dry patches, dirt yards. Use 6–10 variants per kind, seamless, at a stated scale.
2. Blend them faintly (multiply or overlay at low strength) over the drawn ground. Each patch gets a random variant, rotation and offset.
3. Heavier wear where it belongs: at junctions, in front of shop doors, in truck courts and car-park aisles. The generator already knows those spots.

**Review checkpoint:** the test spots at play zoom and zoomed in.

---

## 10. Phase 6: Clean-up, tuning and deploy (1–2 sessions)

1. Remove the old placement and the code paths the new system replaced: the infill stamps, the road-walking building placer, and the one-off fix passes made redundant by zones.
2. Regenerate the whole map and run every check (tsc, build, check-detail, check-overlaps, check-plots, check-interiors, check-roads).
3. Measure map generation time, load time and memory, and note them in the log (not a priority, but tracked).
4. Update `docs/world-detail-plan.md` and this file with what was done.
5. Commit, push, deploy, check the live build against the local one, and send the final before/after pictures of the test spots.

---

## 11. Risks and how we handle them

| Risk | How we handle it |
|---|---|
| Phase 2 touches everything that depends on buildings | District-by-district rollout behind a switch; all checks after each district; the old placement stays until the new one wins |
| Plots look too regular | Varied widths and depths, merged and empty plots, splits along each block's own lines, mixed templated and procedural lots; judged on the test spots at every checkpoint |
| Templates repeat visibly | Only for lots with a strong identity; 3–6 variants each; mirroring and tints; no repeat within about 400 m |
| Gemini output doesn't match the game's style | One fixed style block in every prompt; a five-template proof before the full set; you approve at the checkpoint |
| Painted shadows clash with the game's lighting | Same sun direction in every prompt as in the game; short soft shadows only; tall shadows come from the game |
| Flow limits slow the art | Art in batches across sessions; Phase 1 and 2 work doesn't wait on art |
| Map generation gets slower | Measured each phase; not a priority but tracked |

---

## 12. Decisions for you along the way

1. **Before Phase 0:** which three (or four) test spots.
2. **After Phase 1:** whether the roof look is right, before we touch the layout.
3. **After downtown and midtown in Phase 2:** whether plots-first beats the old layout enough to continue to the other districts.
4. **After the five proof templates:** whether templates are worth the full set, and which ones first.
5. **At the end:** whether to drop the old generator entirely.

---

## 13. Log

### 2026-12-13: Phase 0 done

**Test spots** (`tools/overhaul-spots.json`, as name, centre and width):
- `downtown` (3480, 3700), 240 m, and `downtown_wide`, 480 m. Towers along a diagonal avenue, the domed bank, paved squares with a lone tree. The same kind of junction as the review screenshot, which itself was taken on an earlier map.
- `suburb` (1080, 6150), 240 m. Curved and straight streets of houses with pools.
- `industrial` (1950, 1950), 240 m, and `industrial_wide`, 480 m. Sheds, warehouses and a tank yard.

**Capture:** on the dev server, run `overhaulShots('<phase>')` in the browser console (`src/dev/shots.ts`). For each spot it:
- sets noon and clear weather;
- moves the camera to fit the spot's width and waits for the map to stream in;
- renders the world without the HUD at twice the screen size (2048 × 1536);
- saves it through the dev-server endpoint `/__shot` to `docs/review/overhaul/<phase>/<spot>.jpg`.

`overhaulShots('<phase>', '<spot>')` takes one spot. The "before" set is in `docs/review/overhaul/phase0/` (not committed, like the rest of `docs/review`).

**What the before pictures show:**
- **Downtown:**
  - most towers share one blue tiled roof, with equipment scattered evenly over it;
  - buildings sit at their own angles to the diagonal avenue, with wide bare concrete between them;
  - paved squares with a single tree float in that concrete;
  - an empty dark pad sits behind a building;
  - plazas appear where gaps happened to be.
- **Suburb:**
  - every house has the same red tile;
  - the middle of each block is an empty lawn;
  - fences close some yards and not others;
  - setbacks wander along one street;
  - a long, narrow green with only an outline floats in a block middle.
- **Industrial:**
  - small sheds are turned at random angles;
  - a tank stands alone in open concrete;
  - most of the ground is bare concrete with no yards, fences or truck courts that belong to a building.

**Target looks.** What each spot should look like when the overhaul is done:
- **Downtown:**
  - a continuous street wall along each avenue, following the diagonal;
  - towers set back on podiums;
  - each roof with a parapet, a core box and equipment in rows, no two neighbouring roofs alike;
  - one designed plaza per block at most, opening onto a street;
  - service yards and car parks behind the buildings, reached by a drive or alley;
  - trees, lamps and bins in a line by the kerb.
- **Suburb:**
  - houses in a row along each street with a steady setback (varied by a metre or two, not ten);
  - each lot fenced or hedged along its side and back lines, the back yards meeting at a shared back line;
  - no empty block middles;
  - roofs in several tile colours and wear;
  - greens only where a plot was left on purpose, laid out as a small park.
- **Industrial:**
  - big plots, each with a warehouse or workshop squared to its street;
  - a truck court in front with a curb cut;
  - a fenced work yard behind;
  - tanks inside a bunded, fenced tank farm;
  - concrete only where a plot uses it, scrub and grass along the edges.

### 2026-12-13: Phase 1 done (roofs and textures)

**Textures:** 22 new ones from Flow (Nano Banana 3, 2K), prompts in `assets/raw/roofs2/` and pack `assets/prompts/roofs2.json`:
- roofs: gravel `_b`–`_d`, membrane `_b`–`_e`, tar `_b`–`_d`, metal `_b`–`_d`;
- house tiles: terracotta `_b`–`_f` (brown S-tile, grey concrete, sand barrel, charcoal shingle, white concrete);
- ground: concrete `_e` and `_f`, grass `_e` and `_f`.

Three spare ground variants already on disk are published too (`tex_asphalt_b`, `tex_sidewalk_b`, `tex_grass_b`). Variants are any loaded texture named `<id>_b` … `<id>_h` (`MapArt.variants`).

**Roofs** (`src/map/views.ts`, `src/map/roofkit.ts`):
- **1.1, glass tops:** gone. `roofMaterial` turns `glass` into gravel (3 in 4) or membrane. Towers (12+ floors) get a wider, darker parapet.
- **1.2, variants:** each building picks a variant (the orange clay tile counts twice among house tiles, and the other tile colours come untinted). Each also gets the building's own axis plus a quarter or half turn, a random offset and the old tint and shade.
- **1.3, wear:** a procedural wear layer (`src/map/wear.ts`) at 44 m, each roof at its own offset.
- **1.4, layout:**
  - mid- and high-rise roofs over 14 × 10 m get a core box (stairs and lifts) in the middle, with the lift overrun and the mast on it;
  - HVAC packages go in a row along the long edge facing away from the AC units, with exhaust fans in a row inside them and a cooling tower at the end of the row;
  - walkway pads run along the plant row and from the core or hatch out to it;
  - skylights sit in a grid in the middle band (never on cored roofs), solar in blocks;
  - the roof AC units from the floor plan (`src/interior/plan.ts`) now go in one row along a long edge, a second on the far edge if needed.

**1.5, ground** (`src/map/render.ts`):
- asphalt, alley, parking, sidewalk, concrete, grass and lawn draw a blend of their variants through soft noise patches (repeating every 4 tiles instead of every tile);
- most paved and grass surfaces get the ground wear layer at 72 m, continuous in world space so there are no seams.

**Checks:** tsc and build pass. check-detail is unchanged (flat roofs with no equipment: 0). check:interiors is OK.

**Pictures:** `docs/review/overhaul/phase1/` has the after pictures plus `compare_<spot>.jpg` (before left, after right).

### 2026-12-14: Phase 2 (plots first) done for downtown, financial and midtown

**What changed** (`src/map/gen/city/plots.ts`, the plot pass in `blocks.ts`):
- **Plots:** each block in these three districts is split into plots before any building is placed. The split is recursive and follows the block's own shape, with off-centre cuts. Every plot keeps a street frontage. Target sizes:
  - downtown: 1300–3900 m²
  - financial: 1500–4300 m²
  - midtown: 650–1950 m²
- **Rows:** each plot gets a row of buildings squared to its street, standing on the district's setback line and kept clear of every road's carriageway and sidewalks.
  - Downtown and financial: shoulder to shoulder, nearly to the plot's back line, so they form a street wall. Some 14+ floor towers stand further back.
  - Midtown: small gaps between buildings. Most run deep into the plot; the rest leave a back yard or car park.
  - Corner plots: rows on both streets, so the corner is built.
- **Specials:** at most one plaza per block (downtown and financial), and the odd car park on a plot.
- **Block middles:** the interior pass (parks, patios, service yards) now runs on plotted blocks too.
- **Car parks:** a town car park with no drive is removed and its space goes back to the block, instead of becoming a bare green rectangle.
- **Other districts:** they still use the frontage walk. `npx tsx tools/gen-map.ts --no-plots` gives the old placement everywhere.

**Counts:**
- 1,400 plots in 163 blocks.
- Buildings: downtown 258 → about 440; financial 234 → about 330; midtown about 990.
- The map has 26,421 buildings in all.

**Checks:**
- New `tools/check-plots.ts`: 86 overlapping buildings, map-wide (85 before). About 200 plot buildings are more than 3° off their nearest street; most are corner buildings measured against the other street, or buildings on curved streets.
- `check-roads`: same as the baseline.
- `check-detail`: no new problems.
- `check-overlaps`: OK.
- `check:interiors`: OK.

**Pictures:** `docs/review/overhaul/phase2/` and `compare2_*.jpg` (before on the left).

**Still open for this phase:** the suburbs (house plots), the industrial districts (yards with truck courts) and the other town districts (havana, deco, resort and so on).

### 2026-12-14: Phase 2, home districts (suburb, westside, northside, tilted, grove, gables)

**First try, dropped:** I first split the home blocks with the same plot splitter as downtown. In deep blocks it made long strips running through the middle, and about a third of the plots stayed empty.

**What the generator does now:** houses still go along each street, and each house gets its own lot.
- **Setback:** one setback per street side, varied by about a metre from house to house.
- **Back line:** a lot runs back from the street to the line where another road is just as near, so back yards on opposite streets meet halfway. Near a corner that line runs on a diagonal.
- **Side lines:** halfway between neighbouring houses.
- **Yard:** the house's back yard (pool, patio, playset and so on) fills the lot back to its back line. A pool that doesn't fit is left out.
- **Fences:** the side and back lines are fenced, hedged or walled, starting just behind the drive. Each line is fenced once, so neighbours don't get double fences.
- **Shallow places:** where a lot is too shallow for a yard of its own, the house goes in the old way. House counts are about the same as before (suburb 6,132 against 6,148).
- **Block middles:** the interior pass now leaves the house lots alone, so it only fills ground no lot covers.

**Checks:**
- `check-detail`: no new problems; houses with no lot line went to 0.
- `check-overlaps`: 1 item, as before.
- `check-roads`: same as the baseline.
- `check:interiors`: OK.

**Pictures:** `docs/review/overhaul/phase2s/` and `compare2_suburb.jpg` (before on the left).

### 2026-12-14: Phase 2, industrial districts (industrial, port, mixed)

**What changed:**
- **Lots:** each warehouse, workshop or garage gets a lot the same way houses do. The lot runs back to the line where another street is just as near, and its side lines sit halfway between neighbours.
  - **Front court:** paved from the sidewalk to the back of the building, side to side. Warehouses get slab, the rest concrete.
  - **Work yard:** fills the lot behind the building, in gravel, concrete or old asphalt, with a chain-link fence along the lot's side and back lines. It holds the existing yard dressing: pallets, crates, a forklift, a generator, a transformer.
- **Shallow lots:** where a lot is too shallow for a 6 m yard, the building goes in the old way. If a yard hits something, its ground goes back to the block for the interior pass.
- **Tank farms:** gravel, with a low concrete bund wall round the tanks inside the chain-link fence.
- **Ground:** industrial districts are no longer paved from street to street. The ground is dry scrub (`lawn_dry`), and concrete appears only where a lot uses it. Block middles that no lot reaches get the interior pass's tree stands and yards. `--no-plots` keeps the old concrete.

**Counts:** 810 of 1,344 buildings in the industrial district stand on lots, and 184 of 738 in the mixed district.

**Checks:**
- `check-detail`: no new problems.
- `check-overlaps`: 1 item, as before.
- `check-roads`: same as the baseline.
- `check:interiors`: OK.

**Pictures:** `docs/review/overhaul/phase2i/` and `compare2_industrial*.jpg` (before on the left).

**Phase 2 still open:** farms, villas and islands, and the other town districts (havana, deco, resort, condo, uptown).

### 2026-12-14: Phase 2, villas and islands

**What changed:** villas and island houses get house lots, the same way as the suburbs.
- **Setbacks:** one setback per street side. Villas sit 8–13 m back, which leaves room for a forecourt and fountain. Island houses sit 6–9 m back.
- **Waterfront lots:** they run down to the water. Their side lines are hedged or walled to just short of the shore, and the shore itself stays open. The private dock, the boat on a lift or alongside, and the kayak all sit within the lot.
- **Shallow lots:** a villa lot needs at least 12 m of garden behind the house, so the pool and its deck fit. Otherwise the villa goes in the old way.
- **Gardens:** palms down the side lines, more often than not, and one to three palms or trees on the lawn.

**Test spots:** I added two to `tools/overhaul-spots.json`:
- `villas` (4375, 4875), 300 m: inland villas.
- `island` (4125, 1875), 300 m: a bay island with a causeway, which is in the villas district.

**Counts:** about the same number of villas as before (741 against 705). 433 of 746 villa-district buildings stand on lots.

**Checks:**
- `check-detail`: no new problems.
- `check-overlaps`: OK, nothing on top of anything else.
- `check-roads`: same as the baseline.
- `check:interiors`: OK.

**Pictures:** `docs/review/overhaul/phase2v/` and `compare2_villas.jpg`, `compare2_island.jpg` (before on the left).

**Phase 2 still open:** farms, and the other town districts (havana, deco, resort, condo, uptown).

### 2026-12-14: Phase 2, the other town districts

**What changed:** Havana, the beach quarter (deco), resort and condo blocks are now split into plots, the same way as downtown. Uptown houses get house lots, the same way as the suburbs.
- **Havana:** narrow plots with walk-ups built to the sidewalk. Behind each row is an open courtyard with pavers, a shade tree or palm, and tables.
- **Deco:** hotels and apartments built to the street line, with a courtyard behind.
- **Resort and condo:** big plots. Behind each tower is a travertine pool deck with a long pool, loungers along it, palms at the corners and a patio umbrella.

**Test spots:** I added five to `tools/overhaul-spots.json`: havana, deco, resort, condo and uptown.

**Counts (buildings on plots):** condo 2,024 of 2,026; resort 536 of 540; deco 689 of 762; havana 1,229 of 1,494; uptown 400 of 1,357.

**Checks:**
- `check-detail`: no new problems.
- `check-overlaps`: OK, nothing on top of anything else.
- `check-roads`: same as the baseline.
- `check:interiors`: OK.

**Pictures:** `docs/review/overhaul/phase2t/` and `compare2_<district>.jpg` (before on the left).

**Phase 2 still open:** farms.

### 2026-12-14: Phase 2, farms

**Before:** the farm district used the suburb spacing. Houses stood 3–6 m apart along every road, with big L-shaped sheds between them that had flat roofs and rooftop units.

**What changed:**
- **Farmsteads:** a lot 70–120 m wide, fenced post-and-rail.
  - The farmhouse sits 12–24 m back, in a fenced garden with a shade tree.
  - Behind it, to one side, a barn: a plain long box under the red tin roof.
  - A gravel or dirt farmyard sits in front of the barn, with a pickup and hay bales. A gravel lane runs from the road to the barn doors. The work yard behind the barn has silos, a coop, hay and a tractor.
  - About half the farmsteads have a windbreak row of trees along the back fence.
  - Crops run up to the yards.
  - The lot reaches up to 170 m back, so there is room for the barn.
- **Between farmsteads:** 25–115 m of open field in the farm district, and 70–230 m in the countryside west of town.
- **Other buildings:** the farm district's remaining houses and barns are spaced like the countryside. Every country barn now gets the red tin roof, whether or not there is room for its yard.

**Counts:** farm-district houses went from 878 to about 300. This is deliberate: it is farmland now, not a suburb. The city has 413 red barns (106 before).

**Test spots:** I added four to `tools/overhaul-spots.json`: farm (2625, -1875), farm_south (875, 7375), rural (375, 2375) and farmstead (3520, -2800).

**Checks:**
- `check-detail`: no new problems.
- `check-overlaps`: OK, nothing on top of anything else.
- `check-roads`: same as the baseline.
- `check:interiors`: OK.

**Pictures:** `docs/review/overhaul/phase2f/` and `compare2_farm*.jpg`, `compare2_rural.jpg` (before on the left).

**Phase 2 is done.**

### 2026-12-14: Phase 3 started (templates: format, drawing and placement)

**Written:**
- **The format and the style guide.** `docs/lot-templates.md` holds the template format, the style block that opens every Flow prompt, and the prompts for the first five templates (gas, stripmall, plaza, motel, corner).
- **The map format.** A lot can now carry a painted picture (`Lot.tpl`). The ground drawing maps that picture onto the lot. If the picture is missing, the lot's own surface shows instead.
- **Loading.** The game loads `public/assets/lots/<name>/ground.webp` for every name in `public/assets/lots/index.json`. The generator reads each `lot.json` (switch it off with `--no-templates`).
- **Placement** (`placeTpl`, in `blocks.ts`). It lays a lot's buildings (with interiors, as usual), props, parked cars, trees, lamps and driveways. It does not reuse a template within 400 m. The picture keeps its handedness unless the template may be mirrored. A corner template turns so its side street edge meets the cross street.
- **Where templates go.**
  - Gas stations: always, when a template exists.
  - Strip malls: 65% of them.
  - Motels: 75%.
  - Corner shops: the first lot of a street side, 10% of the time, in the suburbs, westside, Havana and mixed.
  - Office plazas: 12% of the first plots in downtown, financial and midtown.

**Tested:** a stand-in gas picture (a grid with marked edges) put on all 17 gas stations. The picture lands the right way round on the lot, with the store over its footprint, a canopy over the pump islands, cars, palms and driveways.

**With no templates the map is byte-for-byte the same as before.**

**Waiting on:** the Flow art for the five proof templates. Claude in Chrome was not connected when the batch was sent.

### 2026-12-14: Phase 3, the first five templates (review checkpoint)

**Painted in Flow** (Nano Banana 3, 2K, two versions each; raw files in `assets/raw/lots/`). The picks:
- gas station: version 2;
- strip mall: version 2;
- office plaza: version 1;
- motel: version 1;
- corner shop: version 2, with the road sliver on its left edge cropped off.

They are saved as `public/assets/lots/<kind>_1/ground.webp` (1600 px). Each `lot.json` was measured against a metre grid over the painting:
- the building footprints sit on the painted roofs;
- parked cars sit in the painted stalls;
- the canopy and pumps sit over the painted islands;
- live palms sit on the painted ones;
- driveway aprons sit at the painted kerb gaps.

**Placed:** 17 gas stations, 19 strip malls, 12 motels, 34 corner shops and 2 office plazas.

**Fix:** the corner test took the same avenue going on past a junction, or a side street on the far side of the avenue, for the cross street. A cross street must now run across the frontage and into the lot's side.

**Checks:** nothing overlaps, every building has an interior, and roads are at the baseline.

**Not yet:** painted crates, dumpsters, benches and fountains have no collision (the `solid` outlines are not wired in). With one template per kind, repeats are only kept 400 m apart.

### 2026-12-14: Phase 3, batch 2 (commercial and downtown)

**Templates:** there are 20 now, placed on 195 lots.
- **Second versions** of the first five: gas_2, stripmall_2, plaza_2, motel_2, corner_2.
- **New kinds** (prompts in `docs/lot-templates.md`, "Batch 2"):
  - fast food with a drive-through (2);
  - bank with drive-through lanes (1; the painting was cropped to remove a white margin);
  - pharmacy (1);
  - car dealer (2);
  - hotel with a porte-cochère (2);
  - pocket plaza (2).
- **Failed in Flow:** mini-mart, small-shop pad, car wash and nightclub ("failed to generate"). The resubmit was then stopped by the permission check. Their placement hooks are in, so they only need paintings.

**Placement:**
- **Building types.** A table maps building types to a kind and a chance:
  - motel 75%;
  - fast food, bank, pharmacy, mini-mart 60%;
  - nightclub 50%;
  - hotel 40%;
  - laundromat and electronics 40%; bar and barber 35%; gym 25%; restaurant 20%; store 10%. All of these use the small-shop pad (`"type": "*"` takes the type the generator was about to place).
- **Main roads.** The strip mall branch now also places car dealers and car washes.
- **Rows.** First rows place office plazas, hotels and pocket plazas: downtown, financial and midtown get all three; resort and deco get hotels and pocket plazas.
- **Parked cars.** `fill` sets how full the stalls are. Dealers use 0.9, with cars in every other painted stall, because the painted display stalls are narrower than a car.

**Solids:** painted pump islands, planters, fountain rims, benches, kiosks, crates, dumpsters and the corner shop's chain-link fence are now collision outlines (`Lot.solid`). They are physics only and are not drawn.

**New check:** `npm run check:templates` flags anything outside the painted size, doors off their building, stalls or solids inside a building, a picture whose shape doesn't match its size, and an `index.json` out of step with the folders.

**Fixes along the way:**
- The bank's entrance bump broke its interior; the footprint is now a plain rectangle.
- A villa boat lift that a later marina pier ran over is now dropped.
- Private villa docks now keep clear of each other.

**Checks:** nothing overlaps, every building has an interior, and roads are at the baseline.

### 2026-12-15: Phase 3, batch 2 completed (the four missing kinds)

The four kinds that failed in Flow were painted on a one-at-a-time retry, two versions each: mini-mart, small-shop pad, car wash and nightclub. There are now 28 templates on 283 lots.

| Template | Lots | Notes |
|---|---|---|
| minimart_1, minimart_2 | 4 + 8 | The story mini-markets (the 12 key places) now use the painted lot where one fits near their target and fall back to the plain store elsewhere. Only those 12 are key, as before. |
| pad_1, pad_2 | 35 + 35 | The building takes the type the generator picked: laundromat, electronics, bar, barber, gym, restaurant or store. |
| carwash_1, carwash_2 | 11 + 11 | On main roads, with strip malls and car dealers. The tunnel is a workshop named "Car wash". |
| nightclub_1, nightclub_2 | 3 + 4 | Nightclubs are 44 × 33 m, too deep for most downtown lots, so they now also take first-row slots: downtown, financial and midtown alongside plazas and hotels; deco and resort at double weight. |

**Fixes:**
- The mini-mart's entrance bump made its storeroom too small, so the footprint is now a plain rectangle.
- A villa's private dock was built over a marina's boat slips. Private docks now also keep off marina walks and slips.

**Checks:** nothing overlaps, every building has an interior, roads are at the baseline, and the template check passes.

### 2026-12-15: Phase 3, batch 3 (Havana, homes, industrial)

Eleven new kinds were painted in Flow, two versions each, prompts in `docs/lot-templates.md` under "Batch 3". There are now 50 templates on 603 lots.

| Kind | Lots | Where |
|---|---|---|
| townhouse (a row of five) | 69 | suburb, westside, northside, tilted and uptown homes |
| workyard (workshop and fenced yard) | 47 | industrial, port, mixed, northside and tilted workshops |
| villa (walled, with pool and motor court) | 38 | villas, island and gables homes |
| aptcourt (L-shaped block, pool court, car park) | 35 | condo, resort and midtown rows; uptown, westside, northside, tilted and island apartments |
| truckcourt (warehouse with loading docks) | 22 | industrial, port and mixed |
| junkyard | 21 | industrial and mixed |
| containeryard | 14 | port and industrial |
| tankfarm | 13 | industrial |
| cafe (Cuban café terrace) | 10 | Havana and deco rows, plus midtown |
| hcourt (Havana walk-up with a courtyard) | 4 | Havana rows |
| hsquare (small square) | 1 | Havana rows, scaled to 28 m |

**Placement:**
- District hooks come ahead of the building-type table: by district and building type, a set of kinds to pick from and a chance.
- First-row kinds are now set per district.
- Havana plots are deep and narrow (7–14 m of frontage), so about 12% of them are now made much wider. Havana first rows try a template half the time. The courtyard and square kinds are still rare.

**Paintings:**
- Some Flow images came with white margins. They are cut off and the lot data shifts with them: hcourt_1, cafe_2, aptcourt_1, aptcourt_2, townhouse_1, truckcourt_1, workyard_1 and both villas.
- One villa's L-shaped house is now two wings.
- The earlier hotel_2 and fastfood_2 footprints lost their small bumps, which had broken their interiors on some placements.

**Fix:** a randomly turned play set in an apartment amenity court now keeps a wider gap from the pool.

**Checks:** nothing overlaps, every building has an interior, roads are at the baseline, and the template check passes.

**Still to do:** a rural batch (farmyard, fruit stand, RV park, rest stop) and downtown leftovers (tower podium, parking garage, mall entrance).

### 2026-12-15: Phase 3, batch 4 (rural and downtown leftovers), and roomier stalls

Six new kinds, two versions each, prompts in `docs/lot-templates.md` under "Batch 4". There are now 62 templates on 705 lots.

| Kind | Lots | Where |
|---|---|---|
| farmyard (farmhouse, red barn, silos) | 78 | about 3 in 10 farmsteads on farm and rural roads |
| carpark (surface car park) | 11 | the downtown and midtown car-park slots |
| podium (office tower on a plaza) | 3 | downtown and financial first rows, scaled to 40 m |
| fruitstand | 3 | the country fruit-stand spots (only three ever find room) |
| rvpark | 1 | the RV park |
| reststop | 1 | the highway rest stop |

The mall entrance is left out: the mall already has its own roof and car park.

**First rows:** when the kind picked at random doesn't fit a plot, the district's other kinds are tried before giving up. Downtown has few big plots, and a miss wasted them. Plazas, podiums and nightclubs now show up downtown.

**Stalls:** cars are real size, and ten paintings had stalls only 2.0–2.4 m wide. Eight were scaled up 7–30% so their stalls are about 2.5 m wide (the list is in `docs/lot-templates.md`, "Stall size check"). The two hotels keep their size but park no cars, since bigger hotels would never fit downtown.

**Checks:** nothing overlaps, every building has an interior, roads are at the baseline, and the template check passes.

That completes the templates planned in section 3.4.

### 2026-12-15: Phase 4 done (zones and one final check)

**Street zones.** Every sidewalk is now a kerb strip (0.5 m), a furniture strip (0.8–1.5 m by sidewalk width), the walk (kept clear), and a frontage strip by the buildings where the sidewalk leaves at least 1.6 m of walk. The strip widths are in `src/map/gen/city/zones.ts`.
- **One furniture pass** (`placeDressing` in blocks.ts) puts lamps, hydrants, street trees, tree grates, benches, bins and news boxes in one line down the furniture strip, on a rhythm per street.
  - **Town quarters:** a tree every 9–12 m, with every third slot a lamp, the two sides out of step.
  - **Elsewhere:** lamps every 26–34 m from side to side, with a hydrant now and then.
  - **Gaps:** corners, curb cuts and anything already standing there leave a gap, and the rhythm carries on past it.
- **Lamps at the kerb.** Street lamps used to stand at the back of the sidewalk and came from the map builder. They are now generator props at the kerb, with the arm over the road. The night lights follow the arm head.
- **Retired:** the builder's lamp-and-hydrant pass, the old random benches and bins at the back of the sidewalk, and the old news boxes.
- **Bus stops** look for a gap in the furniture near the middle of the lane: 609 now, against 559 before.
- **Café tables** go only on a forecourt or a frontage strip, so the walk stays clear. Most sidewalks are 3–4 m wide and have no frontage, so there are 1,560 café sets, down from about 3,600. Most of the lost ones lined the deco and resort sidewalks.

**Final pass.** `zones.ts` has a rule per prop kind: the zones it may stand in, and how far its footprint reaches. `zonePass()` runs last in `generateCity` and removes any prop that breaks its rule. `gen-map` prints what was removed, and with `--zones` where. The check-overlaps tool flags anything left over, which should be nothing.
- **Replaced:** the props half of `tidy()` (yard things on pools, boats near roads) and the boat-lift-under-pier fix. `tidy()` now only cuts walls standing in water.
- **Upstream fixes the first report pointed to:**
  - Park and city-park planting and the marsh tree islands now keep off roads. 990 palms and trees had stood on roads crossing parks and the marsh.
  - Walk-on dressing never stands in a building. Loungers, dining terraces, dumpster enclosures, play sets, dog runs and barbecue pavilions had been landing under neighbouring buildings.
- **What the pass still removes**, about 1,000 props per build: trees in water, pool furniture in a neighbour's pool, café tables pushed onto the walk, and a few boats under bridges.

**Checks:** nothing overlaps, every building has an interior, roads are at the baseline, the template check passes, and tsc is clean. The street close-ups before and after are in `docs/review/overhaul/phase4_before` and `phase4` (spots `zone_*`).

**Not done:** "most of finishHomes" from step 4.4 stays. It plants bare lawns and hedges yards, which adds things rather than fixing them, so it isn't patchwork.

### 2026-12-15: Phase 5 done (ground wear)

**Art:** four Flow sheets (Nano Banana 3, 2K, two each), with nine wear patches each on a plain background, in `assets/raw/wear/`:
- **asphalt:** oil drips and stains, tyre scuffs, sealed cracks, repair patches, crazing, faded and damp spots, grit;
- **sidewalk:** water marks, gum, a coffee spill, rust drips, footfall grime, leaf prints, efflorescence;
- **concrete:** hairline cracks, spalling, repairs, skid marks, oil, efflorescence, rust;
- **grass:** worn paths, dead and dry patches, bare sand, lush clumps, scorch, mud, clover.

The dirt sheet hit Flow's usage limit and is still to do. Dirt, gravel and fallow fields get no patches until it's painted, and the code picks it up automatically.

**Cutting:** `tools/wear-cut.ts` cuts the sheets into 72 transparent patches in `public/assets/wear/`, with `index.json` giving each patch's size in metres.
- **Background:** the median of the sheet's outer band. A pixel's alpha comes from its colour distance to it, above the sheet's own grain, plus a weaker smooth pass for faint broad stains.
- **Holes:** solid patches have their enclosed holes filled. Sparse ones, such as gum and crack networks, keep their gaps.
- **Colour:** each sheet is shifted so its background matches the game texture's mean colour. The asphalt sheet was about 30 levels lighter than the road.

**Drawing** (`src/map/groundwear.ts`, used by the ground baker in `render.ts`):
- **Placement:** patches are dealt on a 5 m grid. A pure hash of the cell decides whether one is there, so chunks agree at their edges.
- **Density:** a chance per material, raised up to ×4 near junctions (asphalt, 16 m) and near the front and service doors of non-house buildings (sidewalk and concrete, 7 m). It's scaled by 45 m noise, so wear gathers in some stretches and leaves others clean.
- **Variation:** random patch, size ×0.75–1.25, rotation, and alpha 0.45–0.8. A patch is cut at its shape's edge when it crosses it.
- **Layering:** patches are held until their layer is drawn. Overlapping road pieces at a junction no longer cover them, and they stay under markings and shadows.
- **Cost:** a ground chunk bakes in about 0.9 ms. No map rebuild was needed.

**First try:** it was 3–4 times denser. The car parks were covered and the concrete forecourts showed a lattice of the same rust stain, so the rates were cut and the noise added.

**Pictures:** `docs/review/overhaul/phase5_before` and `phase5`. The close-ups are the `zone_*` spots plus the new `zone_junction` and `zone_parking`. The play-zoom spots are downtown, midtown, suburb and industrial.
