# World Detail Overhaul — master prompt

> **How to use this file.** Start each new session with one line:
> **"Read docs/world-detail-plan.md and do Session N."**
> Each session reads sections 1–6 (the shared rules) and then only its own section in part 7.
> When a session ends, it ticks its boxes in part 9 and writes what it left undone, so the next session
> picks up from there.

---

## 1. Goal

Every place on the 6 × 6 km map should look as finished as the 20 Gemini "overhaul" paintings the user
shared on 12 December 2026. The paintings show:

- pools on travertine decks with loungers and umbrellas;
- hedges and stucco walls on lot lines;
- driveways that always reach the road;
- curbed pocket parks and cobbled courtyards;
- stone seawalls, riprap, finger piers with moored boats;
- fuel tanks inside containment walls, with pipe racks;
- split farm fields with dirt tracks and ditches;
- landmark roofs that read as what they are (mall glass vault, bank dome, police helipad);
- no bare rectangles pasted onto grass, and no empty block centres.

The paintings are **style and layout references only**. They never go into the game as backgrounds:
their roads, buildings and shorelines don't match our map, colliders, traffic lanes or interiors.

Everything has to come from a **kit of parts plus placement rules**. That way all 36 km² look dressed by
hand, and new districts get the same quality for free.

## 2. Hard rules (from the user — never break them)

- **Original game.** Take general ideas only, never copy GTA or any other game. Placeholder names only.
  No real brands, logos or readable text in any art.
- **Streets:** no visible grid look, no patchwork, no roundabouts. Streets curve and jog
  (see memory `street-look-feedback`).
- **Images:** generated in Google Flow through the user's Chrome ("Claude in Chrome"), never the built-in
  browser pane. No paid APIs, ever. Download art automatically; don't ask per batch.
- **Model for this overhaul: Nano Banana 2.1.** The kit is too big for Nano Banana 3's daily limit.
  Log every asset in the redo list (section 5.6). Anything that looks low quality gets redone later with
  Nano Banana 3 at the user's request. If Flow doesn't offer Nano Banana 2.1, stop and tell the user
  rather than using another model.
- **Resolution:** 1K for sprites and strips; 2K for ground textures and the landmark hero roofs.
- **Flow accounts:**
  - "Account 1" is the Plus account, in Chrome profile "Browser 2". Use it first.
  - "Account 2" is the free tier, in "Browser 1". Use it when account 1 runs out.
  - Only one agent drives the browser at a time.
- **Load time is not a priority**: about 16 s and 940 MB is OK. Content first, but don't make the
  per-frame cost worse (section 6).
- **After code work, every session:**
  1. `rm -f public/_t.js`
  2. Commit everything except `docs/review/`, ending the message with
     `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  3. `git push origin main`
  4. `vercel deploy --prod --yes`
  5. Check the live hash: `curl -s https://project-americas.vercel.app/ | grep -o 'assets/main-[^"]*\.js'`
     must equal `ls dist/assets | grep main-`.

## 3. Reference images

The 20 Gemini paintings are in `C:\Users\masfr\Downloads` as `Gemini_Generated_Image_pit1bl…*.jpeg` and
`Gemini_Generated_Image_ptgrta…*.jpeg`, 10 of each. Gemini's notes are in
`C:\Users\masfr\Downloads\Game Map Review & Generator Fix Notes.pdf`.

**First task of Session 1:** look at each painting and copy it to `assets/refs/overhaul/` with a
descriptive name. Then record the name list in part 9:

| Name | Shows |
|---|---|
| `villa_dock.jpg` | villa with a boat dock |
| `villa_street_fountain.jpg` | villa street with a fountain |
| `nightclub_corner.jpg` | nightclub corner with neon |
| `police_hq.jpg` | police HQ with helipad and lot |
| `bank_plaza.jpg` | bank with dome and plaza |
| `mall_vault.jpg` | mall with glass barrel vault |
| `calle_vieja_block.jpg` | Calle Vieja mixed block |
| `farmland.jpg` | farmland with ditches and barns |
| `fuel_depot.jpg` | fuel depot with walls and pipes |
| `causeway_marina.jpg` | causeway marina with riprap |
| `beach_boardwalk_1.jpg`, `beach_boardwalk_2.jpg` | two boardwalk beaches |
| `stadium.jpg` | stadium |
| `runway.jpg` | runway |
| `waterfront_villa_1.jpg` to `_3.jpg` | three waterfront villas |
| `downtown_waterfront.jpg` | downtown waterfront |
| `tower_helipad.jpg` | tower with helipad |
| `beach_culdesac.jpg` | beach cul-de-sac |
| `condo_pool_deck.jpg` | condo pool deck |
| `villa_pools.jpg` | villa neighbourhood with pools |

These files are local references and are never shipped (keep `assets/refs` out of `public/`).

**What to copy and what not to copy from them:**
- Copy: materials, how parts touch (deck around the pool, hedge along the lot line, coping on the
  seawall), how dense the props are, and the colours.
- Don't copy:
  - their text (garbled bank names, "LANE 1");
  - flags;
  - grid-perfect umbrella rows;
  - the planted circle in the villa cul-de-sac, which reads as a roundabout;
  - pure straight grids.

The original screenshots Gemini reviewed are in `docs/review/` (density, screens, map2 folders).

## 4. Where things live in the code (read before changing anything)

- **Generator:** `src/map/gen/city/`.
  - `geo.ts` (583 lines): coast, islands, river, canals, lakes, marsh, farm fields.
  - `streets.ts` (1593): district street networks.
  - `highway.ts`: expressways.
  - `blocks.ts` (1467): `populate()` places every building, lot, yard, pool, driveway, fence, hedge
    and prop.
  - `split.ts`: block splitting.
  - `shapes.ts`, `roads.ts`, `index.ts`.
- **Map data types:** `src/map/types.ts`.
  - `Surface`: grass, dirt, concrete, plaza, parking, sand, water, asphalt, marsh, mangrove, crops,
    shallows, shoal, pavers, gravel, slab, asphalt_old, boardwalk, wetsand, foam.
  - `LotKind`, `Wall.kind`: fence, wall, barrier, hedge, chainlink.
  - `PropType` (about 45 types, plus `decal` and `extra` with a sprite name).
  - `RoofMaterial`, `Building`, `Entrance`.
- **Geometry to drawing:**
  - `src/map/build.ts` (1002 lines) turns map data into layered shapes. Walls are drawn at around
    line 351 as flat coloured strips, which is part of why they look cheap. Water lots under 400 m²
    become pools.
  - `src/map/render.ts` bakes the ground into chunk `RenderTexture`s, so ground detail costs almost
    nothing per frame.
  - Also relevant: `views.ts` (sprites for props, roofs), `roof.ts`, `water.ts`, `art.ts`.
- **Art pipeline:**
  - Prompt packs live in `assets/prompts/<pack>.json`. `node tools/prompt.mjs <pack> <id>` prints the
    full prompt: `STYLE_PREFIX` (painted sprites) or `PHOTO_PREFIX` (aerial-photo ground), plus the
    asset prompt, the background rule and `NEGATIVE`.
  - Raw downloads go to `assets/raw/<pack>/`. `node tools/process.mjs add <pack> <id> <files…>` does the
    magenta key, trim, rotation and scale to 64 px/m, writes variants, and seam-blends textures.
    `node tools/process.mjs choose <id> <n>` publishes to `public/assets/sprites/`.
  - `tools/atlas.mjs` builds the atlas.
  - The style bible is `docs/style.md`. Read sections 1–6 and 9.
- **Map tools:**
  - `npm run gen:map -- --force` regenerates `public/maps/city.json` (about 20 s).
  - `npx tsx tools/preview-map.ts out.png x0 y0 x1 y1 ppm` renders any area to a PNG. Use it for
    before/after shots without starting the game.
  - Other checks: `npm run check:interiors`, `tools/check-roads.ts`.
- **Gameplay systems that read the map**, so don't break them:
  - pedestrian and police A* navigation (`src/game/nav.ts`);
  - traffic lanes (`src/traffic/traffic.ts`);
  - the police tree-cover check (`covered()` in `src/police/police.ts`, which uses tree, palm,
    mangrove and gas-canopy radii);
  - interiors (`planInterior`), whose doors must stay reachable;
  - physics colliders for walls and props.
- **Game in the browser:** the Vite dev server is the "seed" tab on localhost:5173, and `window.game` is
  available. Step the game by hand with `window.sim(s)` (redefine it after each reload; wait about
  30 s for the load).

## 5. Art production rules for this overhaul

### 5.1 Prompt formats (add these to `tools/prompt.mjs` in Session 1)

There are four kinds of asset. Add the new kinds `strip` and `hero` next to `sprite` and `texture`.

1. **Texture** (`kind: "texture"`, ground, 2K, 1:1):
   - `PHOTO_PREFIX` + description + `BG_TEXTURE` + `NEGATIVE`.
   - Always say the real size of the patch ("a 4 m by 4 m area of…"), so the scale matches 64 px/m.
2. **Sprite** (`kind: "sprite"`, 1K, 1:1 or 16:9):
   - `STYLE_PREFIX` + description + `BG_SPRITE` + `NEGATIVE`.
   - Always give the real size ("a 3 m by 2 m pergola").
3. **Strip** (`kind: "strip"`, edges that repeat along a line, 1K, 16:9). Use this text:
   > `STYLE_PREFIX` A perfectly straight horizontal strip of {thing}, seen from directly above,
   > running the full width of the image from the left edge to the right edge, {width} m wide and about
   > {length} m long, centred vertically. The left and right ends must continue seamlessly into each
   > other so the strip tiles endlessly. No end caps, no corners, no gaps. Magenta (#FF00FF) above and
   > below the strip, nothing else in the image. `NEGATIVE`
   - `process.mjs` crops it to the strip's bounding rows, blends the left and right ends together so it
     tiles, and stores it at 64 px/m.
   - **End caps and posts** are separate small sprites.
4. **Hero roof** (`kind: "hero"`, landmark roofs, 2K, aspect closest to the footprint):
   - `STYLE_PREFIX` + "the complete roof of {building}, {w} m by {h} m, seen straight down, filling the
     whole frame edge to edge" + specific features + `NEGATIVE`.
   - No magenta: the roof is cut to the footprint polygon by code.

### 5.2 Style lock (keep 2.1 consistent)

- **First batch of every session:** attach 2–3 of the matching Gemini references as Flow ingredients and
  generate 2 test assets. Compare them with the existing sprites in the game (put both in the same
  preview PNG) before running the rest.
- Keep the palette from `docs/style.md` §4.
- Light from the top-left, no cast shadows. The engine adds drop shadows.
- Ask for 2 outputs per prompt. Keep the better one and note the other as a variant.

### 5.3 Using the flow-artist agent

- The agent is `.claude/agents/flow-artist.md`. Its default model is Nano Banana 3. **Tell it
  "Model: Nano Banana 2.1" in every brief.**
- Give it the exact prompts, the aspect ratio, the resolution, the file names and the target folder
  (`assets/raw/<pack>/`).
- Run it in the background **at the very start of the session**, so art arrives while you write code.
- Split big lists into batches of about 20 prompts per brief.
- If Flow's daily limit hits:
  1. switch to account 2;
  2. if account 2 also runs out, carry on with code using placeholder art (flat coloured shapes with
     the right footprint);
  3. list the missing prompts in part 9.

### 5.4 Processing and naming

- Packs for this overhaul: `ground3` (textures), `edges` (strips and caps), `yard` (lot props),
  `water2`, `roofkit`, `commercial`, `landmark`, `farm2`.
- Asset ids:
  - `tex_<name>` for textures;
  - `edge_<name>` for strips;
  - `cap_<name>` for caps and posts;
  - `prop_<name>` for props;
  - `veg_<name>` for plants;
  - `roof_<name>` for roof kit pieces;
  - `hero_<name>` for hero roofs.
- Run `process.mjs`, look at the variants, choose one and rebuild the atlas.
- Check that a texture tiles by looking at the 2×2 preview `process.mjs` writes.

### 5.5 Variation without more images

Get variety from code before asking Flow for more images:

- tint (stucco walls in 4 pastel tints, hedge greens ±10%);
- random rotation for round things (plants, umbrellas);
- mirroring;
- scale ±10%;
- combining parts (a pergola over a dining set, a cabana next to loungers).

One good hedge strip used everywhere beats five average ones.

### 5.6 The redo list

Keep `assets/redo.md` as a table:

| id | pack | model | grade | note |
|---|---|---|---|---|

- **model** is "NB2.1".
- **grade** is A, B or C:
  - A: looks as good as the Gemini references;
  - B: fine in the game but softer;
  - C: visibly worse: blurry, wrong angle, wrong scale, a seam, perspective.
- Grade every asset once it has been seen **in the game**, not just in Flow.
- **Never redo anything yourself.** The user decides when to redo C (and maybe B) assets with
  Nano Banana 3.
- At the end of each session, tell the user how many A, B and C assets there are.

## 6. Engineering rules for the overhaul

1. **Ground goes into the chunk bake.** Paving, decks, lawns, beds, driveways, strips and flat decals are
   drawn into the baked ground chunks (`render.ts`), not as live sprites. Only things that stand up get
   sprites: plants, furniture, vehicles, roof equipment.
2. **Textured strips along lines.** Add a "strip along polyline" draw to `build.ts` and the renderer.
   It repeats an `edge_*` texture along a line with mitred joins at corners and puts a cap sprite at each
   open end. Use it for hedges, walls, fences, curbs, pool coping, seawalls, riprap, field edges and
   ditches.
3. **Shapes from offsets.** Pool deck = the pool outline offset outward by 1.2–3 m (travertine), plus
   a coping strip on the pool edge. Patios, paths and garden beds are offsets or strips of the lot plan.
   Keep the `geom.ts` helpers and add `offsetPoly` if it's missing.
4. **Natural outlines.** Coasts, islands, ponds and lakes go through domain-warped noise (2–3 octaves,
   amplitude scaled to the size of the shape) before their shallows rings are made. They must stay
   simple polygons, and roads, bridges and buildings must still fit. Re-run the road checks.
5. **Gameplay stays correct.**
   - Hedges, walls and fences keep physics colliders and block navigation.
   - Driveways, paths and gates must leave every entrance reachable from the street on foot, and every
     garage reachable by car.
   - Low things (loungers, beds, planters under 0.5 m) don't block cars visually, but they do have
     small colliders.
   - Big trees count for `covered()`.
   - Run `npm run check:interiors` and `tools/check-roads.ts` after every generator change.
6. **Per-frame cost.**
   - Count the live sprites in view at the busiest spots (downtown, villa streets, beach) before and
     after each session.
   - Keep the frame time in the same range, and cull or merge if it gets worse.
   - Load time may grow.
7. **New checks script: `tools/check-detail.ts`**, added in Session 1 and grown each session. It prints
   counts and flags rule breaks:
   - a pad, parking area or yard with no driveway reaching a road;
   - a pool with no deck;
   - a dock or pier with no boat within 10 m (most of them should have one);
   - a lot boundary between two private lots with no hedge, wall or fence;
   - a bare grass area over 600 m² inside a block with nothing in it;
   - a perfectly axis-aligned water or pond rectangle;
   - a road dead end with no turning circle;
   - a landmark building using the generic roof.

   The target is 0 breaks in the districts the session covered.
8. **Before/after shots.**
   - Keep a fixed camera list in `tools/detail-shots.json`: one spot for each of the 20 references,
     plus downtown, a suburb street, Calle Vieja, the beach and the marsh.
   - At the start and end of each session, render them with `preview-map.ts`, and in the game for the
     5 most important ones.
   - Save them in `docs/review/detail/sN-before/` and `docs/review/detail/sN-after/`.
   - Send the user the side-by-side pairs with SendUserFile, and offer them for review in Gemini.
9. **Determinism.** Everything is seeded by the map seed, so the same map always looks the same.

---

## 7. Sessions

Each session has the same shape:

1. Start the art batch in the background (flow-artist, Nano Banana 2.1).
2. Take the before shots.
3. Write the code with placeholder art.
4. Drop in the real art as it arrives.
5. Run the checks.
6. Take the after shots.
7. Grade the art in the redo list.
8. Commit and deploy.
9. Report to the user.

Sizes in the lists are real-world metres. "×2" means two variants are worth keeping.

### Session 1 — Ground, edges, houses and villas (the biggest part of the map)

**Code**
1. Add the prompt kinds `strip` and `hero` to `prompt.mjs`, and strip processing to `process.mjs`.
2. Add the strip-along-polyline renderer and cap sprites (rule 6.2). Switch every existing `Wall` from a
   flat coloured strip to the textured strip:
   - hedge → `edge_hedge_box` or `edge_hedge_ficus`;
   - wall → `edge_wall_stucco`, tinted;
   - fence → `edge_fence_wood`;
   - chainlink → `edge_chainlink`.
3. Write the **lot planner** for house and villa lots in `blocks.ts`. Every lot is zoned in order:
   - **Frontage:**
     - lawn strip or front garden;
     - a footpath from the sidewalk to the front door (stepping stones, pavers or concrete);
     - a driveway from the garage door to the street, always connected, with brick, concrete or
       pavers by district;
     - a gate in the street wall or hedge where the path and the drive cross it.
   - **Lot lines:**
     - side and back boundaries get a hedge, a stucco wall or a wood fence by district (villas mostly
       hedges and walls, suburbs fences and hedges);
     - no more thin dark lines.
   - **Back yard:**
     - patio slab by the back door;
     - a pool, if present, gets a travertine deck (offset 1.2–3 m) with coping, 2–6 loungers along the
       deck's long side, an umbrella or shade sail, and the pool equipment pad by the side fence;
     - add 1–3 of: pergola with dining set, outdoor kitchen, hot tub, fire pit circle, playset or
       trampoline, garden shed, raised beds, hammock between two palms;
     - mulch and flower beds along the house walls and lot edges;
     - trees and palms in the corners.
   - **Side yards:** AC units, bins, a narrow gravel or grass strip.

   Weight by district:
   - villas and the key: big decks, cabanas, fountains, gates;
   - leafy suburbs: playsets, sheds, fences;
   - grove district: fruit trees;
   - Calle Vieja: tiled courtyards, potted plants.
4. **Block centres.** When the space between back fences inside a block is over 600 m², fill it with one
   of these templates, chosen by district and seed:
   - shared pocket park (paths, benches, trees, a small playground);
   - tree grove;
   - backyard pool cluster (split into the neighbours' yards);
   - community garden (raised beds, shed);
   - pedestrian cut-through path linking two streets.
5. **Turning circles.** Rounded cul-de-sac bulbs at every dead end: an asphalt circle with a curb strip.
   A landscaped island is allowed only when the bulb is over 22 m across. It's a planted bed, not a
   roundabout: no circulating lane markings, and traffic just U-turns. If in doubt, leave it plain.
6. **Soft lawn edges.** Lawns meet paving through a curb or edging strip, never a raw texture edge. Grass
   gets a subtle mowing-stripe variant and darker patches under trees (a bake-time decal).
7. Write `tools/check-detail.ts` with the first rules (driveway, pool deck, lot lines, empty centres,
   dead ends) and `tools/detail-shots.json`.

**Art (Nano Banana 2.1)**

Textures, pack `ground3`, 2K, `PHOTO_PREFIX`:

| id | prompt body |
|---|---|
| `tex_travertine` | A 4 m by 4 m area of ivory travertine pool-deck pavers in a French pattern (mixed rectangles and squares 40–60 cm), soft honed surface, small natural pits, thin pale grout lines, slight warm colour variation. |
| `tex_brick_drive` | A 4 m by 4 m area of red-brown clay brick driveway pavers in a herringbone pattern, sand-filled joints, light tyre wear in two faint bands. |
| `tex_paver_drive` | A 4 m by 4 m area of grey and tan concrete driveway pavers in a random ashlar pattern, sand joints, a few oil spots. |
| `tex_cobble` | A 4 m by 4 m area of old warm-grey granite cobblestones about 12 cm, rounded tops, dark joints with a little moss, Old Havana courtyard feel. |
| `tex_terracotta_tile` | A 4 m by 4 m area of square terracotta courtyard floor tiles 30 cm, hand-made colour variation, cream grout, light wear. |
| `tex_mulch` | A 4 m by 4 m patch of dark red-brown shredded hardwood mulch garden bed, even coverage, a few tiny weeds. |
| `tex_flowerbed` | A 4 m by 4 m planted flower bed seen from above: low dense tropical bedding plants (pink impatiens, purple and yellow lantana, red pentas) in loose drifts on dark mulch. |
| `tex_lawn_stripe` | An 8 m by 8 m lush St. Augustine lawn freshly mowed with broad alternating light and dark stripes running across the frame, even coverage. |
| `tex_lawn_dry` | An 8 m by 8 m patchy sun-dried lawn: green grass with straw-coloured dry patches and a little sandy soil showing, even coverage. |
| `tex_groundcover` | A 6 m by 6 m area of dense tropical ground cover (asiatic jasmine and liriope) under trees, dark glossy greens with fallen leaves. |
| `tex_deck_wood` | A 4 m by 4 m outdoor deck of weathered teak-coloured hardwood boards 14 cm wide running across the frame, thin gaps, visible screws in rows. |
| `tex_stepping` | A 4 m by 4 m area of lawn with irregular natural flagstone stepping stones in a loose path across it. |

Strips, pack `edges`, 1K, 16:9, strip format:

| id | thing / width / length |
|---|---|
| `edge_hedge_box` | a clipped dense boxwood-style hedge with a flat top, rich green, slightly irregular leafy edges / 1.0 m / 8 m |
| `edge_hedge_ficus` | a tall clipped ficus privacy hedge, glossy dark green small leaves, flat top / 1.4 m / 8 m |
| `edge_hedge_flower` | an informal flowering bougainvillea hedge, green with magenta and orange flowers spilling over / 1.3 m / 8 m |
| `edge_wall_stucco` | the flat top of a low white stucco garden wall with a slightly wider smooth concrete cap (paint it near-white so code can tint it) / 0.35 m / 8 m |
| `edge_wall_coral` | the top of a rough coral-stone garden wall with a flat cap stone / 0.45 m / 8 m |
| `edge_fence_wood` | a privacy fence of vertical cedar boards seen from directly above (only the top edges of the boards and the top rail visible) / 0.15 m / 8 m |
| `edge_fence_alu` | a black aluminium pool safety fence seen from directly above: a thin top rail with picket tops / 0.08 m / 8 m |
| `edge_chainlink` | a galvanised chain-link fence seen from directly above: a thin top rail with a faint mesh line / 0.06 m / 8 m |
| `edge_curb` | a light grey concrete street curb with a gutter: the narrow curb top and the slightly darker sloped gutter / 0.6 m / 8 m |
| `edge_coping` | travertine bullnose pool coping stones 30 cm wide in a row with thin grout joints / 0.3 m / 6 m |
| `edge_edging` | garden bed edging of red clay bricks laid end to end in a slightly curved bed line / 0.12 m / 6 m |
| `edge_bed_strip` | a narrow planted border along a house wall: mulch with clipped shrubs and small flowering plants / 1.0 m / 8 m |

Caps, posts and gates, pack `edges`, 1K, 1:1 sprites:

| id | prompt body |
|---|---|
| `cap_pier_stucco` | a square white stucco gate pier 0.6 m with a pyramid concrete cap |
| `cap_pier_coral` | a square coral-stone gate pier 0.6 m with a flat cap |
| `cap_hedge_end` | the rounded end of a clipped green hedge, 1.2 m wide |
| `cap_gate_drive` | a closed black wrought-iron double driveway gate 4 m wide seen from directly above (thin bars and a top rail only) |
| `cap_gate_walk` | a closed black wrought-iron pedestrian gate 1.2 m |
| `cap_post_wood` | a square wooden fence post top 12 cm |

Yard props, pack `yard`, 1K sprites (size in brackets):

| id | prompt body |
|---|---|
| `prop_pergola` | a white wooden pergola with flat slatted roof beams partly covered by a green flowering vine, a teak outdoor dining table with 6 chairs visible through the slats (4 × 3 m) |
| `prop_cabana` | a poolside cabana with a cream canvas peaked roof seen from above, tie-backs, a cushion daybed edge showing (3 × 3 m) |
| `prop_outdoor_kitchen` | an L-shaped outdoor kitchen island with a stone counter, a stainless grill, sink and two bar stools (3 × 2 m) |
| `prop_hot_tub` | a round in-ground spa with turquoise bubbling water and a travertine rim (2.4 m) |
| `prop_fire_pit` | a round stone fire pit with ash and logs, four cushioned lounge chairs around it on pavers (4 m) |
| `prop_lounger_pair` | two white sun loungers with teal cushions side by side, a small side table between them (2 × 2 m) |
| `prop_umbrella_patio` | an open square patio umbrella in cream canvas seen from directly above (2.7 m) |
| `prop_umbrella_patio_teal` | the same umbrella in teal and white stripes (2.7 m) |
| `prop_shade_sail` | a triangular off-white shade sail stretched between three posts (5 m) |
| `prop_outdoor_sofa` | a wicker outdoor sofa set: an L sofa, two chairs and a coffee table with cushions (3.5 × 3 m) |
| `prop_pool_equip` | a pool equipment pad: a pump, a round blue filter tank, a heater box and pipes on a small concrete slab (1.5 × 1 m) |
| `prop_playset` | a backyard wooden swing set and slide fort with a green canopy roof (4 × 3 m) |
| `prop_raised_beds` | three raised wooden vegetable beds with leafy crops, tomatoes on stakes (3 × 2.5 m) |
| `prop_hammock` | a striped rope hammock hanging between two short posts (3.5 m) |
| `prop_kayak_rack` | two kayaks (yellow and red) on a wooden rack (3.5 × 1 m) |
| `prop_potted_palm` | a large terracotta pot with a small areca palm (1.2 m) |
| `prop_pot_cluster` | a cluster of 4 glazed pots with tropical plants of different sizes (1.5 m) |
| `prop_birdbath` | a round stone birdbath with water (0.7 m) |
| `prop_koi_pond` | a small kidney-shaped garden pond with lily pads, two orange koi and a stone rim (3 × 2 m) |
| `prop_golf_cart` | a white golf cart with a canopy roof, facing up (2.4 × 1.2 m) |
| `prop_ac_pair` | two residential AC condenser units side by side with fan grilles (1.6 × 0.8 m) |
| `prop_sandbox` | a small square kids' sandbox with toys (1.8 m) |

Plants, pack `yard`, 1K sprites:

| id | prompt body |
|---|---|
| `veg_foxtail_palm` | a foxtail palm crown seen from directly above, bushy plume fronds (4 m) |
| `veg_travelers_palm` | a traveler's palm fan seen from above, broad paddle leaves in a flat fan (4 m) |
| `veg_frangipani` | a frangipani tree canopy with clusters of white and yellow flowers (4 m) |
| `veg_mango` | a dense mango tree canopy, dark green with a few orange fruits (6 m) |
| `veg_citrus` | a small round citrus tree with oranges (3 m) |
| `veg_bird_paradise` | a clump of bird-of-paradise plants, big paddle leaves and orange flowers (1.8 m) |
| `veg_agave` | a blue-grey agave rosette (1.2 m) |
| `veg_fern` | a lush boston fern clump (1.2 m) |
| `veg_saw_palmetto` | a low saw palmetto clump with spiky green fan fronds (2.5 m) |
| `veg_ornamental_grass` | a clump of pink muhly grass (1.2 m) |

That's 12 textures + 12 strips + 6 caps + 22 props + 10 plants = **62 prompts, about 124 images**.
If the daily cap runs out, do the strips and textures first: they change the most pixels.

**Done when:**
- every house and villa lot in the suburbs, villas, the key and the grove has a connected driveway,
  textured lot lines and a pool deck where there's a pool;
- block centres are filled;
- dead ends have turning circles;
- `check-detail` shows 0 breaks for those rules in those districts;
- the after shots of `villa_pools`, `villa_street_fountain`, `beach_culdesac` and the waterfront
  villas read close to the references.

### Session 2 — Water edges, beaches, docks and boats

**Code**
1. **Noise-warped outlines** for every bay island, pond, lake and marsh pond (rule 6.4). Give the islands
   different silhouettes: one long and bent, one with a lagoon notch, one lobed. Remove the stray square
   islet east of the southern oval island, or reshape it into a proper key.
2. **Shoreline kits.** Every land–water edge is classified and dressed:
   - **Seawall** (urban, villas): a concrete cap strip along the edge, with water stains.
   - **Riprap** (causeways, bridges, port, exposed points): a rock strip.
   - **Natural**: mangrove fringe or sand with wrack.
   - **Beach**: see step 4.

   Bridges get parapet strips where the road leaves the land.
3. **Docks and marinas.**
   - Every waterfront villa with a seawall gets a private dock: a straight walk from the yard to a T or
     L head, with a boat on a lift or moored alongside about 70% of the time.
   - Causeway and marina spots get finger piers (a main walk with fingers every 4 m) with boats in about
     60% of the slips, linked to the sidewalk by a footpath.
   - Add fuel docks at 2 marinas.
4. **Beach.**
   - Vary the sand width along the barrier island with a noise offset, with 3–5 gentle headlands or
     coves.
   - A dune strip with dune grass between the beach and the street, with boardwalk crossovers every
     150–250 m.
   - 2–3 fishing piers and 4–6 rock groins.
   - Umbrellas, towels and chairs in **loose clusters** around access points, thinning out away from
     them; never in rows.
   - Lifeguard towers every 250 m or so.
   - A wet-sand band and foam already exist; keep them.
5. **The middle causeway island:** finish its road across to the beach island as a full marina causeway
   (preferred), or end it at a harbour loop with a boatyard, a lighthouse park and a marina. Pick the one
   that fits the road network; no dead end into a lawn.
6. **Boats on the water.** Anchored boats in the bay near marinas and off the beach. They're static props
   unless the boats system already supports them.
7. Extend `check-detail`: docks without boats, shore edges without a kit, axis-aligned ponds.

**Art (Nano Banana 2.1)**

Textures, pack `water2`, 2K: `tex_riprap` (granite boulders 0.5–1.2 m, grey and tan, wet lower
edges), `tex_boat_ramp` (grooved concrete ramp with algae lines), `tex_dune` (sand with sparse dune
grass and sea-oats tufts).

Strips, 1K 16:9:
- `edge_seawall`: a concrete seawall cap 0.6 m with dark water staining on the outer edge;
- `edge_riprap`: a rock revetment 3 m, boulders, with the waterline on one side;
- `edge_wrack`: a beach wrack line 0.8 m, seaweed and shells on sand;
- `edge_parapet`: a bridge parapet top 0.5 m, concrete with drain slots;
- `edge_dune_fence`: a sand fence 0.1 m, slatted wood and wire;
- `edge_dock_plank`: a timber dock walk 2 m, boards across with pilings at the edges every 3 m.

Sprites:
- dock pieces: `prop_dock_t` (T head 6 × 3 m), `prop_dock_finger` (finger pier 8 × 1 m with cleats),
  `prop_piling` (0.3 m), `prop_boat_lift` (lift frame 4 × 3 m);
- boats, facing up, white hulls:
  - `prop_boat_console` (centre console 7 m);
  - `prop_boat_cruiser` (cabin cruiser 11 m);
  - `prop_boat_sail` (sailboat 9 m, sails furled);
  - `prop_boat_yacht` (motor yacht 22 m, **2K**);
  - `prop_boat_pontoon` (pontoon 7 m with canopy);
  - `prop_jetski` (3 m);
  - `prop_kayak_single` (3 m);
  - `prop_boat_fishing` (shrimp or fishing boat 14 m);
- `prop_buoy` (mooring buoy), `prop_channel_marker` (red and green post markers);
- `prop_pier_end` (fishing pier end platform with benches 10 × 8 m), `prop_dune_crossover` (boardwalk
  steps over a dune 3 × 12 m);
- `prop_beach_chairs` (rental chairs and an umbrella stack), `prop_beach_cabana` (white cabana with a
  daybed), `prop_beach_mat` (roll-out access mat);
- `prop_lighthouse` (white and red lighthouse top 6 m, round gallery), `prop_fuel_dock` (fuel pumps
  on a pier 2 × 2 m).

About **33 prompts**.

**Done when:**
- no pill-shaped islands or rectangular ponds remain;
- every shore edge has a kit;
- most docks have boats;
- the middle causeway has a destination;
- the beach is wavy with piers and groins;
- the after shots match `causeway_marina`, the two beach boardwalks, `waterfront_villa_*` and
  `villa_dock`.

### Session 3 — Shops, apartments, industry, and every roof

**Code**
1. **Lot planners for the other building types:**
   - **Shops and restaurants:** front sidewalk dressing (awnings in district colours, café sets on the
     sidewalk, planters, bike racks); a rear service alley or yard with dumpsters in a walled enclosure,
     grease bins, AC units and a delivery van; a parking lot linked to the road, with striped stalls,
     tree islands every 8–10 stalls, cart corrals and light poles.
   - **Apartments and condos:** a courtyard or pool deck (reuse the Session 1 deck), barbecue pavilion,
     playground, dog run, covered parking rows, mailbox kiosk, gated entry.
   - **Offices and towers:** an entry plaza (pavers, planters, benches, a fountain or water feature),
     a drop-off loop (not circular), a garage ramp.
   - **Industrial and warehouses:** loading dock bays with truck positions and dock bumpers, a truck
     apron, pallet stacks, propane cages, a generator, transformer pads, chain-link around storage, a
     guard booth at the gate.
   - **Gas stations:** they exist; add an air and vacuum pad, a propane cage, an ice box.
2. **Roof dressing kit.** Every non-landmark roof gets placed equipment by size and type:
   - HVAC packages in rows with service paths;
   - exhaust fans, vents, a roof hatch;
   - a stair or elevator bulkhead on 4+ floors;
   - water tanks on older buildings;
   - solar arrays aligned to the roof edges on houses and warehouses;
   - satellite dishes on apartments;
   - parapet strips on flat roofs;
   - rooftop pool decks and gardens on some condos and hotels (`condo_pool_deck` reference);
   - helipads on the tallest towers (they exist; check the look against `tower_helipad`).
3. Nightlife: neon strips along the nightclub façade roof edges (glow at night if lighting supports it),
   string lights over courtyard decks, valet drop-off lanes.
4. Calle Vieja: rear service alleys, cobbled courtyards, curbed pocket parks, rounded curbs at corners.
5. Extend `check-detail`: parking lots without stalls or islands, roofs without equipment, shops without
   a service side.

**Art (Nano Banana 2.1)**

Roof kit, pack `roofkit`, 1K sprites:
- HVAC units (small 1.5 m, large package 3 × 2 m, a rooftop unit row);
- exhaust fan, vent cluster, roof hatch;
- stair bulkhead (3 × 4 m), elevator overrun;
- wooden water tank (3 m);
- solar panel block (4 × 2 m, tileable in a row);
- satellite dish cluster;
- cooling tower (4 m);
- skylight row;
- rooftop garden planter block;
- rooftop pool deck furniture set;
- antenna mast;
- a parapet strip and a gravel-stop strip (strips).

Commercial, pack `commercial`, 1K sprites:
- awning tops in 4 colours (striped canvas, 4 × 1.5 m);
- outdoor dining terrace (6 tables with umbrellas, 6 × 4 m);
- dumpster enclosure (walled, gate, 4 × 3 m);
- grease bin, delivery van (facing up), box truck (facing up);
- cart corral, EV charger pair;
- parking tree island (planter with palm, 2 × 5 m);
- bus shelter, mailbox kiosk;
- covered parking canopy row (strip);
- playground set, dog run with agility parts;
- BBQ pavilion (6 × 4 m);
- loading dock bumpers and door edge (strip);
- propane cage, generator, transformer pad, guard booth;
- string lights (strip of bulbs on wire), neon roof-edge strip in pink and in teal (strips).

About **40 prompts**.

**Done when:** the shop, apartment and industrial districts pass `check-detail`, no generic bare roof is
left, and the after shots of `calle_vieja_block`, `nightclub_corner`, `downtown_waterfront` and
`condo_pool_deck` read close to the references.

### Session 4 — Landmark set pieces

**Code**
1. A hand-authored layout for each landmark, as a data file per landmark
   (`src/map/gen/city/landmarks/<id>.ts`). Each one gives the footprint, the hero roof, the ground plan
   (plazas, lots, beds, walls, fences, props) and the entrances, placed relative to the building and
   rotated to fit its lot.
2. Landmarks and what each needs:
   - **Mall:** glass barrel-vault atrium hero roof, loading docks at the back, striped lot with palm
     islands, a walkway from the cul-de-sac.
   - **Bank (midtown):** limestone roof trim with a domed skylight, a stone forecourt plaza, a
     drive-through canopy, a curbed fountain park, an armoured-van bay.
   - **Police HQ (and the 4 stations):**
     - the HQ gets a rooftop helipad with lights, an antenna mast, and a fenced striped patrol lot full
       of cruisers;
     - the stations get a smaller kit.
     - Tie the helipad into the police helicopter if it's cheap: the heli could take off from there.
   - **Nightclubs:** neon roofs, courtyard decks, a valet lane.
   - **Fuel depot:** tank tops, concrete containment walls, pipe racks with catwalks between the tank
     groups, a tanker loading bay, hazard-painted aprons.
   - **Hospitals (2):** a roof helipad, an ambulance bay canopy.
   - **Airport terminal:** check against `runway.jpg`; add jet-bridge roofs and an apron.
   - **Stadium:** the roof sprite exists; check the plaza and the parking.
   - **City hall or courthouse:** a plaza with a fountain.
   - **Cathedral or old church** in Calle Vieja.
   - **Cruise or ferry terminal** at the port.
   - **One big hotel pool complex** on the resort strip.
3. Extend `check-detail`: landmarks without a hero roof.

**Art (Nano Banana 2.1, hero roofs at 2K)**

One hero roof per landmark, sized to its footprint (read the footprint from the map first):
`hero_mall`, `hero_bank`, `hero_police_hq`, `hero_police_station`, `hero_hospital`, `hero_terminal`,
`hero_city_hall`, `hero_cathedral`, `hero_cruise_terminal`, `hero_hotel_resort`, `hero_nightclub_1`,
`hero_nightclub_2`.

Plus sprites:
- fuel tank top (white, 20 m, with a roof ladder and a vent);
- pipe rack segment (strip);
- catwalk segment (strip);
- tanker truck (facing up);
- drive-through canopy;
- helipad with lights (`H` markings are allowed: they're symbols, not text);
- ambulance canopy;
- armoured van;
- jet bridge.

About **22 prompts**.

**Done when:** each landmark is recognisable from above without a label, and the after shots match
`mall_vault`, `bank_plaza`, `police_hq`, `fuel_depot` and `stadium`.

### Session 5 — Farms, marsh and the outer map

**Code**
1. **Fields.**
   - Split big crop areas into parcels of different sizes and slightly different row angles.
   - Crop types: vegetables, sugarcane, citrus grove rows, tomato stakes, fallow, pasture.
   - Parcels are separated by dirt tracks and irrigation ditches, with hedgerows or tree lines on some
     edges.
   - Farmsteads get a driveway apron to the road, a barn and yard, silos, sheds, a tractor and a truck,
     with a fence around the house.
2. **Marsh.** Natural pond outlines (Session 2 noise), soft blending between marsh tones instead of one
   sine stripe, tree islands (hammocks), boardwalk trails.
3. **Places worth visiting at the edges:**
   - an airboat dock and swamp tour shack;
   - a fishing camp with stilt cabins;
   - a highway rest stop;
   - an RV park;
   - a junkyard;
   - a radio tower;
   - a roadside fruit stand;
   - marina slips on the mid-bay islands;
   - an abandoned motel.

   They're map dressing now, and can become mission spots later.
4. Fill the empty ocean strip on the east with something:
   - offshore reef shallows (texture);
   - a few anchored ships, a buoy line, a sandbar island;
   - or bring the map frame in.

   **Ask the user** which one before doing it.
5. Extend `check-detail`: fields without tracks, farmyards without a road link.

**Art (Nano Banana 2.1)**

Textures, 2K:
- `tex_sugarcane`;
- `tex_citrus_rows` (rows of round citrus trees on sandy soil);
- `tex_tomato_rows`;
- `tex_pasture`;
- `tex_fallow` (ploughed soil);
- `tex_marsh_open` (sawgrass prairie, lighter);
- `tex_reef` (shallow turquoise water over coral and sand).

Strips:
- `edge_ditch` (an irrigation ditch 2 m, water with grassy banks);
- `edge_dirt_track` (a farm track 3 m, two wheel ruts with grass in the middle);
- `edge_hedgerow` (a tree line hedge 3 m);
- `edge_boardwalk_marsh` (a narrow boardwalk 1.5 m).

Sprites:
- barn roof (corrugated metal 20 × 12 m);
- grain silos pair;
- greenhouse row (strip or sprite);
- chicken coop;
- cattle group;
- fruit stand with a tent;
- airboat (facing up);
- swamp shack on stilts;
- stilt cabin;
- RV, RV hookup pad;
- junk car pile;
- radio tower base;
- rest stop pavilion;
- abandoned motel roof (worn).

About **30 prompts**.

**Done when:** the farmland and marsh after shots read like `farmland.jpg`, and the outer edges each have
at least one place worth exploring.

### Session 6 — Leftovers from Sessions 1–5

Added 2026-12-13 at the user's request ("do every option in the order you think is best"): four more
sessions, in this order: leftovers, night and weather, people and traffic life, interiors.

Finish what the earlier sessions left open, so the outside is complete before it gets lit and peopled:
- **Airport:** the terminal roof as a repeating roof strip along its 300 m; parked airliners at the jet
  bridges and a regional jet by the hangars; baggage carts and a fuel truck on the apron.
- **Cruise terminal:** a cruise ship moored on the quay beside it.
- **Villas:** drive gates at the drive gaps in villa street walls (cap_gate_drive / cap_gate_walk are processed).
- **Marinas:** slips on the mid-bay islands.
- **Hotels and clubs:** a valet stand and a painted drop-off lane in front of resort hotels and big clubs.
- **Calle Vieja:** cobbled courtyards with a fountain and pocket parks in the block centres.
- **Restaurants:** dining terraces where a restaurant has a side yard (none had a 5 m forecourt).
- **Roofs:** new rooftop water tank and dish sprites.
- **Redo:** the flowering hedge strip (its magenta flowers were lost to the chroma key: ask for red, orange and white).
- **Fix:** the car park at 2540,-644 with no way to a street.

Art, about 10 prompts (NB2.1): cruise ship, airliner, regional jet, baggage cart train, airport fuel
truck, terminal roof strip, valet stand, rooftop water tank, satellite dish, flowering hedge strip.

**Done when:** every leftover above is placed or written up as not possible, and check-detail is no worse.

### Session 7 — Night and weather

- Day and night lighting: a darkening tint over the world after sunset, street lights and car park lights
  as soft glow sprites, lit windows on buildings, headlights and tail lights on cars, neon strips that
  glow at night (they read dark red by day).
- Weather: rain with puddles and a wet sheen on roads, overcast tint, now and then a storm.
- Art: light glow sprites (round, cone), a window-light overlay, puddle sprites, a rain streak texture.

**Done when:** a night shot of downtown and the beach reads lit and warm, and rain is visible on roads.

### Session 8 — People and traffic life

- Pedestrians where the places are: beach-goers on the sand and the boardwalk, diners at terraces,
  shoppers by malls, joggers on the promenade, farm workers in fields, anglers on piers and fishing camps.
- Moving traffic beyond cars: boats crossing the bay, airboats in the marsh, planes landing and taxiing,
  trains if the rail yard has track.
- Art: walker sprites by type (beach, office, worker), a few idle poses.

**Done when:** each district shows people that fit it, and the bay, airport and marsh have something moving.

### Session 9 — Interiors

- Dress the walk-in interiors like the outside: shop shelves and counters, restaurant tables and kitchens,
  home rooms (living, kitchen, bedroom), offices with desks, warehouses with racking, bars and clubs.
- Art: furniture and fittings sprites by room type, floor textures (tile, wood, carpet, concrete).

**Done when:** check:interiors still passes and a sample of each building type has a furnished interior.

---

## 8. What to tell the user at the end of each session

- What changed, with 3–5 before/after pairs sent as files.
- `check-detail` numbers, before and after.
- Art produced: how many prompts, and the A, B and C grades from `assets/redo.md`.
- What didn't get done, and what the next session will start with.
- End with one question and choices, for example "Next session: continue with Session N+1, or fix
  something here first?"

## 9. Progress log (each session updates this)

- [x] Session 1 — Ground, edges, houses and villas (2026-12-13)
- [x] Session 2 — Water edges, beaches, docks and boats (2026-12-13)
- [x] Session 3 — Shops, apartments, industry, roofs (2026-12-13)
- [x] Session 4 — Landmark set pieces (2026-12-13)
- [x] Session 5 — Farms, marsh, outer map (2026-12-13)
- [x] Session 6 — Leftovers from Sessions 1–5 (2026-12-13)
- [x] Session 7 — Night and weather (2026-12-13)
- [x] Session 8 — People and traffic life (2026-12-13)
- [x] Session 9 — Interiors (2026-12-13)

Reference file names (filled in by Session 1), in assets/refs/overhaul/ (gitignored):
villa_pools, condo_pool_deck, beach_culdesac, tower_helipad, downtown_waterfront, waterfront_villa, runway, stadium,
beach_boardwalk_1, beach_boardwalk_2, causeway_marina, fuel_depot, farmland, calle_vieja_block, mall_vault, bank_plaza,
police_hq, nightclub_corner, villa_street_fountain, villa_dock (.png each).

Notes and leftovers:

- 2026-12-12 (before Session 1): the 12 Session 1 ground textures are made (pack ground3, Nano Banana 2.1, 1024 px because Flow has no 2K for 2.1), processed and chosen, graded in assets/redo.md. Not used in the game yet. tex_stepping is a C: do stepping stones as sprites or a strip instead. Session 1 can skip the texture batch.
- 2026-12-12: the 12 edge strips and 6 caps/gates are generated too (raw only, assets/raw/edges/, picks and grades in assets/redo.md). Session 1 adds strip processing, then processes them with those picks; its only remaining art batch is the 22 yard props and 10 plants (plus stepping-stone sprites to replace tex_stepping).
- 2026-12-13, Session 1 done:
  - **Art:** pack yard (34 sprites, NB2.1: 24 yard props incl. 2 stepping stones, 10 plants), edges processed as repeating strips (tools/process.mjs processStrip; strips stay out of the atlas). Grades in assets/redo.md.
  - **Renderer:** strip materials drawn along a line (build.ts stripShapes, Shape.uv); walls take Wall.style (hedge box/ficus/flower, wall stucco/peach/mint/sky/coral, fence wood/pool); MapData.edges (bed, edging, coping, curb); pool coping is a strip now; 11 new ground surfaces.
  - **Generator (blocks.ts):** house drives in brick/pavers/concrete by district; every back-yard pool sits on a travertine deck with loungers, umbrella, pump, sometimes a cabana; no pool means a patio with a table, sofa or pergola; 1-3 yard pieces by district; beds along the front wall and the back fence; styled lot lines; villa street walls with piers; AC units; stepping-stone paths; suburban block centres get groves, greens (path, trees, benches, play area) and community gardens; car parks no street can reach turn back to lawn; turnarounds on wider dead ends and slid back off the water.
  - **tools/check-detail.ts** baseline: pools without deck 0, car parks with no way in 1, houses with no lot line 75, bare patches 55 (city edge excluded), dead ends without turnaround 0.
  - **Leftovers:** cap_gate_drive, cap_gate_walk, cap_hedge_end and cap_post_wood are registered as extras but not placed yet (gates at drive gaps); edge_hedge_flower lost its magenta flowers to the chroma key (redo with a green key or NB3); golf_cart and kayak_rack wait for Session 2 (docks, island drives). Before/after shots: docs/review/detail/s1-before, s1-after (not committed).
- 2026-12-13, Session 2 done:
  - **Art:** pack water2 (28 images, NB2.1): 3 textures (riprap, boat ramp, dune), 7 strips (seawall, riprap, wrack, parapet, dune fence, dock planks, beach mat), 18 sprites (dock pieces, 4 boats, kayak, buoy, channel markers, pier end, dune crossover, beach chairs and cabana, lighthouse, fuel dock, sea oats). The yacht, jet ski and fishing boat reuse the drivable veh_* bodies instead of new art.
  - **Islands (geo.ts isleShape):** every man-made island is bent, tapered, lobed or notched and noise-roughened (mostly outward, so causeways stay on land); the four Venetian islands all differ; the port has a harbour basin cut into its east end; the square islet off Fisher Point is now a natural mangrove key with a thicket. The bay islands are no longer paved street to street.
  - **Shores:** seawall cap strips on walled shores, riprap on causeway fills, round the port and where roads leave the land; bridge decks get parapet strips; a wrack line along the beach. check-detail: 21 pieces of 10 m without a kit (where the walled shore meets the mangroves).
  - **Docks:** waterfront villas get a private dock (walk, T head, pilings) with a boat on a lift, a boat alongside (drivable) or a moored cruiser/sailboat about 85% of the time, sometimes a kayak. 9 marinas (main walk, fingers every 5 m, boats in about 60% of the slips, a big boat across the ends, a channel marker, boats at anchor beyond), fuel docks at 2. Moored boats no longer tie up to the open beach.
  - **Beach:** a dune band of varying depth (6 to 34 m) behind the sand with sea oats and dune grass and a sand fence; access points every 150–250 m with a boardwalk crossover, a beach mat, a shower and sometimes a kiosk; umbrellas, chairs and cabanas in loose clusters thinning out from the access points; lifeguard towers about every 250 m; 3 fishing piers; rock groins; boats at anchor offshore, all swinging the same way; gentler headlands on the ocean shore.
  - **Middle causeway:** the port road ends in a harbour: the turnaround, a boatyard with boats on stands, the basin marina with a fuel dock, palms over the point and a lighthouse park on the tip (no road was added: a bridge to the beach island would cut into its street grid).
  - **check-detail** adds docks without a boat (8 of 80, fine), shore without a kit (21), axis-aligned ponds (0).
  - **Leftovers:** prop_dock_t, prop_dock_finger, prop_dune_crossover and tex_boat_ramp are processed but not placed (the docks and crossovers are drawn with the plank strip); the marina footpath to the sidewalk is only a paved landing; the port's car park didn't fit (the boatyard did); check-roads now flags one eaten road (Quail Road at 2631,4958, two junctions that merge into one wide crossing).
- 2026-12-13, Session 3 done:
  - **Art:** packs roofkit (16: 14 roof pieces, parapet and gravel-stop strips) and commercial (24: 4 striped awnings, dining terrace, dumpster enclosure, grease bin, delivery van, box truck, cart corral, EV chargers, tree island, mailbox kiosk, dog run, barbecue pavilion, propane cage, generator, transformer, guard booth, and strips for covered parking, dock bumpers, string lights, pink and teal neon), NB2.1, account 1. Grades in assets/redo.md.
  - **Roof kit (src/map/roofkit.ts, shared by views.ts and check-detail):** every flat roof gets stair bulkheads (4+ floors), lift overruns (8+), antennas (25+), cooling towers on big offices and hotels, HVAC packages and condenser rows by roof area, exhaust fans, vent clusters and a hatch; solar blocks on warehouses, big shops and some houses, skylight rows on other shops; hotels and tall apartments keep the pool deck and add a lounger set and garden planters; the biggest glass towers get the helipad sprite. Flat roofs get the parapet strip, nightclubs and some bars a neon strip along the front. Roof material and frame moved from views.ts to roofkit.ts.
  - **Car parks (build.ts parkingLayout):** one layout for the stall lines, the parked cars and the dressing: rows along both long sides plus double rows across deep lots, 6.5 m aisles; every 10th stall in a long row is a tree island (a light pole on about half), a cart corral near shops, sometimes an EV charger pair.
  - **Lots (blocks.ts):** shops and eateries get a service side (concrete pad with a dumpster enclosure, a grease bin at kitchens, condensers, sometimes the delivery van; dumpster or wheelie bins where no pad fits); festoon lights over cafe tables; apartments outside downtown get an amenity court out back (lawn, often a pool on travertine with loungers, plus two of barbecue pavilion, playground, dog run) or a back car park whose far row has a solar canopy, and a mailbox kiosk; warehouse truck yards get dock bumpers, a box truck at a bay and a guard booth on big lots; work yards add propane cages, generators and transformers; gas stations a propane cage and EV chargers; shop awnings use the 4 striped sprites.
  - **check-detail** adds car parks without stall lines (0), long rows without a tree island (0), flat roofs with no equipment (0; pitched tile roofs are skipped) and shops with no service side (36 of 5480).
  - **Note:** the extra random draws reshuffle the generated city (as in earlier sessions), so before/after preview shots show different buildings.
  - **Leftovers:** office drop-off loops and garage ramps, valet lanes and Calle Vieja's service alleys, cobbled courtyards and pocket parks are not done; the dining terrace sprite is placed only on forecourts 5 m deep or more, which no restaurant has yet (0 placed); roof_garden, edge_gravel_stop are processed (gravel stop not placed); neon reads as a dark red line in daylight (glow needs night lighting); rooftop water tanks and dishes are still the old sprites.
- 2026-12-13, Session 4 part 1 done (short on usage, so only part of it):
  - **Art:** pack landmarks1 (5, NB2.1, 1K): hero roofs for the mall (glass barrel vault, HVAC banks), the police station (helipad, antenna mast), the hospital (round helipad, lift rooms, light well) and the clinic, plus the ambulance bay canopy.
  - **Generator (blocks.ts withParking now takes a kit):** all 5 malls, 4 police stations, 2 hospitals and 5 clinics use their hero roofs; malls get a loading dock at the back (dock bumpers, a slab yard, box trucks, a dumpster enclosure); police lots are patrol lots: cruisers and police SUVs in about 75% of the stalls, a chain-link fence round three sides; hospitals get the ambulance canopy over the car park corner by the street with a van under it. Parked-car stalls can now name their model (Prop.variant, read by vehicles/manager.ts).
  - **check-detail** adds landmarks without a hero roof (0 of 16).
  - **Still to do in Session 4:** the bank (forecourt, drive-through, armoured-van bay; banks vary in size, so its hero roof needs a size rule), nightclub hero roofs and valet lanes, the fuel depot, the airport terminal, the stadium plaza check, city hall, the old-town church, the cruise terminal, the resort hotel pool complex; the police HQ is the same as the stations for now, and the police helicopter does not use the roof helipads yet.
- 2026-12-13, Session 4 part 2 done (Session 4 complete):
  - **Art:** pack landmarks2 (12, NB2.1): hero roofs for the bank, two nightclubs, city hall, the old church and the cruise terminal; fuel tank, pipe rack strip, tanker truck, drive-through canopy, armoured van, jet bridge. Grades in assets/redo.md.
  - **New landmarks (blocks.ts PLACES):** the fuel depot in the industrial west (two walled bunds of four 20 m tanks, pipe racks to a concrete loading bay with tankers, a depot office, a chain-link fence with a gate and guard booth); city hall in midtown (domed roof behind a stone plaza with a fountain, palms, planters, benches); the old church in Calle Vieja (nave back from a cobbled square with two trees); the cruise terminal by the port (sail-canopy roof, its own car park); the resort hotel on the resort strip (14 floors, a travertine deck with a kidney pool, loungers, umbrellas, cabanas, palms, a dining terrace).
  - **Banks** that are 4-sided and 12 m+ wide take the limestone dome roof; banks get a drive-through canopy down a free side and an armoured van out back. **Nightclubs** that are 4-sided take one of the two rooftop-lounge roofs (113 of 191). **Airport:** six jet bridges on a concrete strip along the terminal's airside face.
  - **blockedBig** in blocks.ts probes every 8 m inside big landmark lots: corner and mid-edge probes had let the depot straddle a side street.
  - **Leftovers:** the airport terminal (300 × 50 m) keeps the generic roof kit (one image can't stretch that far), and there are no parked planes; the stadium plaza and parking were not re-checked; valet lanes are not done; the police HQ is not set apart from the stations, and the helicopter does not use the roof helipads; the cruise terminal has no ship and sits by the port road rather than on a quay; L-shaped banks and clubs keep the procedural roof.
  - **Tooling note:** gen:map sometimes fails to open public/maps/city.json for writing while the dev server has it (EUNKNOWN); write with --out to a temp file and copy it over.
- 2026-12-13, Session 5 done:
  - **Art:** pack rural (26, NB2.1, account 1): textures for sugarcane, citrus rows, tomato beds, pasture, fallow, open sawgrass and reef; strips for the irrigation ditch, dirt track, hedgerow and marsh boardwalk; barn roof, grain silos, greenhouse, chicken coop, cattle group, fruit stand, airboat, swamp shack, stilt cabin, RV, RV pad, junk pile, radio tower, rest pavilion, abandoned motel roof. Grades in assets/redo.md.
  - **Fields (index.ts parcels):** farm and country blocks split into parcels along the block's long axis, each its own crop (crops, sugarcane, citrus, tomatoes, pasture, fallow, a little bare dirt) with its rows turned a few degrees (Lot.rot turns the texture); dirt tracks, ditches and hedgerows on the lines between parcels, cut where a building, yard or pond sits on them. In the huge outer blocks the fields keep to a belt about 420 m (± 160) deep along the roads, so the open marsh fills the middle again.
  - **Farmsteads:** barns (4-sided farm warehouses) take the red tin roof; silos, a chicken coop and hay bales round the yard; farmhouses get a wood fence round the house yard and sometimes a tractor. Pastures get cattle, tomato fields sometimes a row of greenhouses.
  - **Marsh:** patches of open sawgrass and hammocks (tree islands of oaks and palms) across the wetland; six boardwalk trails wander west into the open marsh from the edge roads (a dirt path in, a shelter and a bench on the trail); a swamp tour (shack, dock, three airboats) at the marsh edge; two fishing camps of four stilt cabins with docks and skiffs on marsh lakes.
  - **The edges:** a highway rest stop (pavilion, shop, parking, palms) on the far south road; an RV park (two rows of pads, motorhomes on most, an office); a junkyard (nine heaps of crushed cars behind a chain-link fence, an office); a radio tower on a fenced gravel pad in a big pasture; three fruit stands on country roads; an abandoned motel with a weedy lot and two dead cars.
  - **East ocean:** reef patches of turquoise shallows off both ocean beaches (each swells in the middle and closes to a point), a sandbar island 600 m offshore (it picks up beach dressing like the main beach), a buoy line past the reef, freighters and a tug at anchor further out.
  - **check-detail** adds fields with no track, ditch or hedgerow (1 of 1336) and farmyards with no road link (0 of 238).
  - **Leftovers:** marina slips on the mid-bay islands were not added; the motel and junkyard sit on the north and south country roads, not on a highway; the sandbar's umbrellas and volleyball court come from the generic beach code; open marsh at far zoom is still mostly one tone; one car park (2540,-644) shows as having no way to a street after the reshuffle.
- 2026-12-13, Session 6 done (leftovers):
  - **Art:** pack leftovers (10, NB2.1, account 1): cruise ship, airliner, regional jet, baggage train, airport fuel truck, terminal roof strip, valet stand, rooftop water tank, satellite dish, and the flowering hedge redone in red, orange and white (it is version 2 of edge_hedge_flower). Grades in assets/redo.md.
  - **Airport:** the terminal roof is the roof strip repeated four times along the building (views.ts: a roofSprite whose id starts with edge_ repeats instead of stretching); airliners nosed in at four of the six jet bridges with baggage trains beside them, a fuel truck, two regional jets by the hangars.
  - **Cruise terminal:** the cruise ship moors alongside the nearest water that fits all 200 m of it, with a gangway.
  - **Villas:** walled villa frontages get an iron gate across the drive and a small gate at the path (520 gates).
  - **Calle Vieja:** block centres are cobbled courtyards with a fountain (a tree in the small ones), palms at the corners, planters, benches, sometimes a café table.
  - **Hotels and clubs:** valet stands by the doors of the bigger clubs and hotels; the resort hotel adds waiting cars at the kerb. **Restaurants** with a shallow front get the dining terrace at the side (354 terraces now). **Marinas:** up to 13 (was 9), closer together, which reaches the bay islands. **Roofs:** the new water tank and dish sprites replace the old ones.
  - **Not a fault:** the "car park with no way to a street" flag (one, at a different spot each run) is a curved road the check misreads; the lot has its kerb cuts.
  - **check-detail:** shops with no service side 40 → 50 (side terraces take the space), docks with no boat 6 → 9 (more marinas); the rest unchanged.
  - **Not done:** painted valet drop-off lanes (only the stands); the police helicopter still doesn't use roof helipads (gameplay, not dressing).
- 2026-12-13, Session 7 done (night and weather):
  - **New src/game/lighting.ts:** a screen-size multiply overlay tints the world by the clock (dawn, day, dusk, night) and the weather; lights are drawn into it additively: streetlights, car park lamps, lit windows that switch on between 18:00 and 22:00, club neon, pool glow, pier and boardwalk lamps, pavilion and cabin lights, the cruise ship and airliners, buoys. Traffic switches headlights on at dusk or in rain; cars draw beams and tail lights.
  - **Weather:** clear, cloudy, rain or storm, changing every 2–7 game hours; rain streaks, lightning in storms, roads wet up in rain and dry over about 90 s, with puddles toward the kerb on a third of the roads.
  - **Art:** pack life (8, NB2.1, account 1): three puddles and five character sheets (Session 8). The puddles have a dark rim that reads as a pothole, so they are drawn bigger, tinted and half see-through (grade B).
  - **Cost:** no measurable frame-rate drop in the test pane (30.7 fps day and night).
- 2026-12-13, Session 8 done (people and traffic life):
  - **Scenes (peds.ts):** people are placed where the places are, by the hour: sunbathers and friends by beach towels (8:30–18:30), people on pool loungers (a quarter of them), diners at café terraces (lunch and evening), anglers at pier ends and stilt cabins (5:30–20:00), farmhands crouched in one field in four (7:00–17:30), queues at nightclub doors (21:30–3:00). They only appear out of view and leave when their time is up.
  - **New skins:** beach man, beach woman, farmhand, angler, partygoer (rigged parts, A).
  - **New src/game/ambient.ts:** airliners take off from and land on the main runway one at a time (the shadow slides off as they climb); three airboats loop over the marsh by the swamp tour.
  - **Not done:** anglers on the long beach piers (their geometry isn't in the props); more joggers on the promenade.
- 2026-12-13, Session 9 done (interiors):
  - **Audit (new tools/check-interior-detail.ts):** samples 60 buildings of each type and counts bare rooms (over 10 m² with less than one piece per 14 m²): 485 bare of 14,856 rooms (3%) → 188 (1%).
  - **Fuller rooms:** public restrooms get a row of toilets and basins sized to the room; clinic exam rooms get extra beds, a basin, chairs; workshops get parts racks, more benches, car lifts and tool cabinets; stockrooms get stock and shelving; small shops get tighter aisles, coolers, magazine racks, baskets and vending machines; gas station and minimarket shops get a second row of aisles, impulse racks and more coolers.
  - **No new art:** the furniture catalogue (about 100 items with sprites) already covered every room; the gap was layout, not art.
  - **Still bare by the audit's measure:** big workshops (44 of 60, warehouse-sized floors), a few hotel rooms and apartments (2% and 8%), and the big bank, mall, electronics and jewelry sales floors (about 20%).
  - check:interiors passes.
- 2026-12-13, leftovers polish (Sessions 8–9):
  - **Anglers on piers and long docks:** a fishing spot every 14 m along both rails of every dock line over 40 m (62 spots, about one in five taken, 5:30–20:00), standing at the rail facing the water. (The "pier_coral"/"pier_stucco" props are gate pillars, not piers.)
  - **Beachfront joggers:** within about 150 m of a beach, three times as many joggers; about a third of them in beach clothes.
  - **Interiors:** big jewelry and electronics floors get case and table grids that scale with the floor, more wall cases, TV walls and shelves; mall food units get booths and tables in front; bank halls get advisers' desks, more seats, a brochure rack, a water cooler and a runner rug; hotel rooms and apartments over 20 m² get a wardrobe, a second nightstand and a plant (apartments a stove and fridge), over 30 m² a sofa corner with a rug and coffee table, over 50 m² a bookshelf and a second armchair.
  - **Audit rule changed:** check-interior-detail now counts a big piece by its footprint (a car lift is about five benches), since workshops held 7 lifts and 15 other pieces but showed as bare. With the same rule: 137 bare rooms before this pass, 18 after (of 14,856 sampled).
  - check:interiors passes.
- 2026-12-13, Nano Banana 3 redo of the B and C art:
  - **Art:** 30 pieces (every B, plus tex_stepping, the last C) regenerated with Nano Banana 3, thinking High, x2, textures at 2K, each prompt with one sentence aimed at what was wrong (prompts in the scratchpad file redo_final.txt; raw in assets/raw/redo3).
  - **Taken (25):** paver drive, lawn stripe (straight stripes now), stepping stones (an even scatter that tiles), wood, aluminium and chain-link fences, drive gate, wood post, playset, hammock, boat ramp (grooved), wrack line (lighter), dock finger, roof parapet, helipad (no net), ambulance and drive-through canopies (no baked-in pad), church (fills its footprint), RV pad (clean rectangle), pasture (no cow paths), reef (calmer), roof water tank, the three puddles (no pothole rim). The puddles are now drawn less see-through (alpha 0.75, 1.3× size).
  - **Kept the old (5):** walk gate (new ones lost the pillars), dune fence (thinner), both neon tubes (pink still lost to the magenta key; teal glow thinner), golf cart (both new ones were SUVs).
  - **Bug fixed:** puddles and window lights used a hash that could go negative, so some puddles were drawn almost zero-sized or off the road and some windows lit up mid-afternoon.
  - **Grades:** 186 A, 6 B, 0 C (the edges-pack hedge_flower C row was already replaced in Session 6).
- 2026-12-13, last six B fixed:
  - **Neon:** one new white neon tube (edge_neon_white, NB3) tinted pink or teal per club in views.ts; the colour comes from the building id, the same pick as the club's night glow in lighting.ts, so tube and glow now match (they could differ before).
  - **Walk gate:** NB3 v3, a white wooden picket gate with pillar ends and a latch, no longer a copy of the iron drive gate.
  - **Golf cart:** NB3 v2 with open sides and golf bags on the back (the first NB3 try gave SUVs). It isn't placed on the map yet.
  - **Dune fence:** drawn 0.3 m wide instead of 0.12 m (build.ts), with the same art.
  - **Roof water tank:** drawn 2.2 m instead of 3 m (views.ts). Not seen in game after the change.
  - **Grades:** 191 A, 0 B, 0 C.
- 2026-12-13, golf carts placed:
  - **Golf course:** a row of carts parked across the course edge nearest a street, and up to seven out on the fairways, kept clear of the bunkers, trees and pond (11 in all). blocked() can't be used inside the course (its own lot blocks everything), so the course keeps its own list of bunkers and trees.
  - **Resort hotel:** two of the hotel's carts beside the front door.
  - **Driveways:** in the island, villa, grove and gables districts about one side drive in seven has a golf cart instead of the car (about 225).
  - **check-detail:** houses with no hedge, wall or fence 57 → 71 and bare ground 53 → 62; the drive carts change the generator's random sequence, so later choices come out differently. One car park flagged before is now 0. Roads and interiors unchanged.
- 2026-12-13, map flags fixed: a last pass in the generator, `finishHomes()` in blocks.ts, runs over the home districts after everything else is placed. It uses its own free-ground test, because blocked() counts every house's whole plot as taken.
  - **Houses with no lot line:** get a hedge 2.5 m out from the walls, piece by piece where the ground is free, open in front of each door. Flags 71 → 1.
  - **Open lawn with nothing for 11 m:** gets a tree, palm or shrub. This includes the park islands inside home districts. Flags 62 → 5.
  - **Shops and eateries with no bins:** get wheelie bins on whichever side has room, kept off the sidewalk. Flags 39 → 3.
  - **Grass shore with no edge:** gets riprap. Flags 21 → 0.
  - **check-detail fix:** the bare-ground rule now skips open water; it had been counting lakes and sea as bare ground.
  - **Bug found:** the spatial Hash query hands back whole grid cells, so callers must measure distance themselves.
  - **Left as is:** docks with no boat (11, some are fine) and one field.
  - **Map generation:** now takes about 3 minutes (it was about 1.5).
- 2026-12-13, screenshot review fixes (the user's 20 screenshots and Gemini's notes):
  - **Bugs:**
    - The thin line across the beach and sea was a reef patch whose last corner came out as NaN (sin π is a hair below 0) and was saved at x = 0, drawing a sliver across the map. Clamped in index.ts.
    - No volleyball court within 30 m of a pier.
    - Private docks take speedboats and jet skis only; an 18 m yacht at a canal dock lay across the bridge.
    - New last pass `tidy()` in blocks.ts, built on a fresh water test (the generator's own test predates the pools and docks):
      - removes trees, shrubs, trampolines and yard things standing in water (pools, lakes, sea);
      - cuts fences and hedges where they run through water;
      - drops moored boats whose hull reaches a road or bridge.
    - Parks placed trees by bounding box: they now stay inside the park and off the water.
    - New `tools/check-overlaps.ts` finds all of these. Flags 427 → 1.
  - **Ground stamps:**
    - Infill yards square up with the longest block side that runs along a street, not a shoreline or a chord.
    - Tree stands are ragged ovals; greens and pocket parks have rounded corners, and pocket parks get a kerb.
    - Paved yards (service, gravel, truck) get a drive to the nearest street within 40 m. If there is none, they become a tree stand or a pocket park instead.
  - **Lakes:** riprap on most of the shore, grass clumps in the gaps, a bench looking out, a fishing dock on the bigger ones.
  - **Oval parks:** a loop path, two paths across, a fountain plaza with beds, benches and lamps along the paths, a playground and picnic tables.
  - **Farms and junkyard:**
    - Farmhouses, barns and sheds get gravel drives from the road.
    - The junkyard has gravel lanes in from a gate, wrecks in rows, and a chain-link fence that is actually drawn: laid piece by piece, it fell inside the yard's own lot and never showed.
  - **Trampolines and fences:** trampolines are about three times rarer (1158 → about 390). Fences are drawn wider (wood 0.38 m, pool 0.26 m, chain-link 0.22 m) with a ground shadow, as are walls.
  - **Beach:**
    - The waterline ripples on a shorter swing; roads, dunes and the promenade keep the smooth line.
    - Dead-end streets near the beach get paving, a boardwalk over the dunes and a mat to the sand.
    - Mats run down to the damp sand, with no umbrellas on them.
    - Piers have railings and lamps.
    - The wet-sand edge is found to 0.25 m, so the wrack line no longer zigzags.
  - **Havana courtyards:** cut, planted corners, paved paths across, benches by the paths, planters at the path mouths.
  - **Map generation:** 2.5 to 5.5 minutes (it varies with machine load).
  - **Left as is:** a pontoon boat at a dry spot and one playset at a pool edge (check-overlaps), docks with no boat 10.
- 2026-12-13, neighbourhood greens: the straight path edge to edge across a green the colour of the lawns round it read as a stray grey strip. Greens now have:
  - an edging line round them;
  - a path loop 3.4 to 5 m in from the edge;
  - trees just outside the loop and benches on its inner side;
  - a playground in the middle of the bigger ones, shrubs along the edge.
  Greens under 18 m wide get no path, only a row of trees and a bench at each end. Checks unchanged.
