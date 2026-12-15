# Lot templates

Phase 3 of the city overhaul (see `city-overhaul-plan.md`, section 7). This file covers three things:
- the template format;
- the style block that opens every Flow prompt;
- the prompts for each template.

## Format

Each template lives in `public/assets/lots/<name>/`:

- `ground.webp`: the painted lot, seen from straight above. It covers the whole lot and stops at the street edge, with no sidewalk and no road.
- `lot.json`: the data, in metres measured from the picture's top-left corner. x runs right and y runs down. The street frontage is the bottom edge, and corner lots also front the left edge.

```json
{
  "kind": "gas",
  "size": [48, 36],
  "stretch": [0.12, 0.08],
  "corner": false,
  "mirror": true,
  "buildings": [{ "type": "gas_store", "poly": [[30, 2], [46, 2], [46, 12], [30, 12]], "floors": 1, "door": [38, 12] }],
  "solid": [[[8, 18], [20, 18], [20, 19.2], [8, 19.2]]],
  "props": [["gas_canopy", 14, 20, 0, { "w": 20, "h": 12 }], ["gas_pump", 10, 18.6, 0]],
  "parking": [[32, 16, 0]],
  "trees": [["palm", 2, 4]],
  "lights": [[14, 20]],
  "drives": [[6, 10], [38, 44]]
}
```

The fields:
- **size**: the painted size in metres. **stretch**: how much each axis may stretch to fit a plot.
- **buildings**: real game buildings with interiors, walls and doors. The game draws their roofs, so the painted roof underneath is covered.
- **solid**: low things you cannot walk or drive through, such as pump islands, planters and fountain rims.
- **props**: live props, given as type, x, y, turn (radians, relative to the lot) and extra fields.
- **parking**: stalls given as x, y and turn. The game puts parked cars in some of them.
- **trees**: drawn live, so they sway.
- **lights**: night lamps.
- **drives**: x ranges along the frontage where a driveway crosses the sidewalk.

## Style block

Every template prompt opens with this text:

> Top-down 2D game art: one complete property lot painted from straight overhead, orthographic, looking exactly 90 degrees down, no perspective, no side walls of buildings visible, no horizon. Painterly-realistic premium hand-painted game art for a sunny subtropical Florida-like city, rich material detail, warm midday light from the top-left, soft short shadows falling toward the bottom-right. The image covers exactly W m wide by D m deep and the lot fills the whole frame edge to edge. The bottom edge of the image is the lot's street frontage: the lot ends there in a clean straight edge where the public sidewalk would begin (do not paint the sidewalk or the road). Buildings are shown only as plain flat roofs with clean straight outlines.

Every prompt ends with this text:

> No cars, no vehicles, no people, no animals, no text, no letters, no numbers, no logos, no signs with writing, no brand names, no watermark, no frame, no border, no isometric angle.

Settings: **Nano Banana 3, 2K**, two versions per prompt.

## The first five (proof)

| Name | Aspect | Size (m) |
|---|---|---|
| gas | 4:3 | 48 × 36 |
| stripmall | 16:9 | 64 × 36 |
| plaza | 1:1 | 44 × 44 |
| motel | 4:3 | 52 × 39 |
| corner | 1:1 | 30 × 30 |

**gas:** A small neighbourhood gas station. Along the back (top) of the lot, on the right half, a single-storey convenience store about 16 m wide and 10 m deep, its glass front facing down toward the forecourt. The forecourt fills the rest of the lot: clean light concrete slabs with expansion joints, faint oil stains and tyre marks. In the middle-left of the forecourt, two parallel raised pump islands running left to right, each about 10 m long and 1.2 m wide, with yellow-and-white painted curb ends, and nothing standing on them (no pumps, no canopy). Four parking stalls with white lines in front of the store. Narrow landscaped strips of mulch, low shrubs and tropical grasses along the left and right edges. At the back-left corner, an air-and-water pad and a small dumpster corral of block walls. Two wide driveway openings along the bottom edge.

**stripmall:** A single-storey strip mall. One long building across the back (top) of the lot, about 56 m wide and 13 m deep, divided into five shop units, with a continuous covered walkway of pale pavers along its front. In front of it, down to the bottom edge, an asphalt car park: crisp white stall lines in one row facing the shops, a drive aisle, and a second row of stalls along the bottom. Two small landscaped islands with mulch and low shrubs at the row ends, and a lowered curb entrance on the bottom edge near each end. A narrow strip of tropical planting along the left and right edges. The asphalt has subtle wear, patched cracks and a few oil stains.

**plaza:** The ground-level forecourt of a small office tower. The tower's footprint is a block about 24 m wide and 20 m deep standing in the upper middle of the lot (plain flat roof). In front of it, down to the bottom edge, a formal entrance plaza of large pale stone pavers in a clean grid with a dark accent band. In the plaza's centre, a round fountain basin with clear water. Around it, four square raised planters with clipped shrubs and tropical plants, and two long stone benches. A lawn strip with flowering shrubs along each side of the lot, and a narrow service path along the back.

**motel:** A two-storey roadside motel in a 1960s style. An L-shaped building wraps the top edge and the right edge of the lot, about 9 m deep, with a covered walkway along the inner sides where the room doors face into the lot. The courtyard inside the L is an asphalt parking court with white nose-in stall lines along the building fronts. In the top-left corner, a small kidney-shaped swimming pool of clear turquoise water on a pale concrete deck behind a low white fence. A small lawn with a few tropical shrubs along the left edge, and a driveway opening on the bottom edge. Slightly faded, sun-bleached paint and worn asphalt.

**corner:** A small corner shop on a street corner: the bottom edge and the left edge of the image are both street frontages. A single-storey shop building about 14 m by 11 m sits in the bottom-left corner, close to both edges, with a narrow paved apron along its two street sides. Behind it, in the top and right parts of the lot, a side yard of compacted gravel behind a chain-link fence, with stacked crates, a small dumpster pad and a bench. A strip of scruffy grass, weeds and a few low shrubs along the right and top edges. A side driveway from the bottom edge into the yard on the right.

## Batch 2: commercial and downtown

| Name | Aspect | Size (m) | Building |
|---|---|---|---|
| fastfood | 4:3 | 48 × 36 | fastfood |
| bank | 4:3 | 44 × 33 | bank |
| pharmacy | 4:3 | 48 × 36 | pharmacy |
| minimart | 4:3 | 40 × 30 | minimarket |
| pad | 4:3 | 32 × 24 | any small shop (bar, laundromat, barber, electronics, gym, restaurant, store) |
| cardealer | 16:9 | 64 × 36 | store ("Car dealer") |
| carwash | 4:3 | 40 × 30 | workshop ("Car wash") |
| nightclub | 4:3 | 44 × 33 | nightclub |
| hotel | 1:1 | 48 × 48 | hotel |
| pocket | 1:1 | 24 × 24 | none (pocket plaza) |

**fastfood:** A single-storey fast-food restaurant on its own lot. The building, about 16 m wide and 12 m deep, stands in the upper middle of the lot. A one-lane drive-through lane of asphalt, with painted arrows but no writing, wraps around the left side and back of the building and comes out on its right side past a small pick-up window bay. A short menu-board kiosk pad stands beside the lane. In front of the building, down to the bottom edge, an asphalt car park with about ten white-lined stalls. A small patio of pavers with three round tables by the front door. Planting strips of mulch, low palms and grasses along the edges, and two driveway openings on the bottom edge.

**bank:** A small single-storey bank branch. The building, about 18 m wide and 12 m deep, stands at the back left of the lot, with a pale stone entrance plaza and two planters in front of its door. On its right side, a drive-through: three parallel lanes under a flat canopy roof about 10 m by 8 m, with small teller kiosks on raised islands between the lanes. An asphalt car park with white-lined stalls in front, down to the bottom edge. Neat lawns, clipped hedges and a few royal palms around the edges.

**pharmacy:** A single-storey chain-style pharmacy. A square building about 22 m by 18 m stands at the back right of the lot. A covered drive-through window lane runs down its left side. The rest of the lot, down to the bottom edge, is an asphalt car park with two rows of white-lined stalls and a central drive aisle. Concrete sidewalks with ramps along the building front. Landscaped islands at the row ends with palms and mulch, and a hedge strip along the left and right edges.

**minimart:** A small convenience store lot. A single-storey store about 18 m wide and 10 m deep stands across the back of the lot with a covered entrance walk. Its front has an ice chest pad and a propane cage pad. In front, down to the bottom edge, a concrete forecourt with six white-lined nose-in stalls along the store and room to turn. A small dumpster corral of block walls at one back corner. Thin planting strips with weeds and a couple of scruffy palms along the sides, and a wide driveway opening along most of the bottom edge.

**pad:** A small standalone shop on its own little lot. A single-storey building about 14 m wide and 10 m deep stands at the back of the lot, its front door facing down. In front, down to the bottom edge, a small asphalt car park with five white-lined stalls in one row. A narrow concrete walk along the shop front with two planters. Planting strips with low shrubs and one palm on each side, and one driveway opening on the bottom edge.

**cardealer:** A car dealership lot. A modern single-storey showroom about 24 m wide and 14 m deep, with a glass front, stands at the back left of the lot. A covered service drop-off lane runs along its right side to a small service garage. The rest of the lot, down to the bottom edge, is a smooth display forecourt of pale concrete, marked out in neat rows of white-lined display stalls angled at 45 degrees, all empty. Thin flagpoles with plain coloured pennants (no writing) line the bottom edge. Small lawn islands with palms break up the rows.

**carwash:** An automatic car wash. A long narrow single-storey wash tunnel building about 24 m long and 6 m wide runs left to right across the upper middle of the lot. An entrance lane with guide rails and an exit lane lead in and out of its two ends. Along the bottom part of the lot, a row of six vacuum bays with white lines and small vacuum post pads. A pay-station island stands at the tunnel entrance. Wet concrete with water streaks and soap puddles near the tunnel exit, and planting strips with palms along the edges.

**nightclub:** A nightclub lot. A windowless single-storey club building about 26 m wide and 16 m deep stands across the back of the lot. In front of its entrance, a drop-off lane of dark pavers loops in from the bottom edge for valet parking. A roped queue area with stanchions runs along the building front, and up-lit royal palms in square planters flank the door. A small asphalt car park with white-lined stalls fills the right part of the lot. Glossy dark paving and neon-tinted reflections in puddles, still in daylight.

**hotel:** The ground level of a mid-rise hotel. The tower footprint, a block about 30 m wide and 20 m deep, stands at the top of the lot (plain flat roof). In front of it, a porte-cochère: a flat canopy roof about 14 m by 8 m over a one-way drop-off loop of patterned pavers that enters and leaves at the bottom edge. In the centre of the loop, an oval island with a low fountain and flowering plants. Lawns with lines of royal palms and clipped hedges fill the sides, with a few white-lined guest stalls on the right.

**pocket:** A small urban pocket plaza with no building. Warm patterned pavers fill the lot, with a small round central planter holding one shade tree, four long benches around it, two smaller raised planters with tropical plants, a tiny coffee kiosk pad, and a strip of lawn with flowers along the back edge. Clean and inviting, with fallen leaves in places.

## Batch 3: Havana, homes and industrial

| Name | Aspect | Size (m) | Building | Where |
|---|---|---|---|---|
| hcourt | 1:1 | 28 × 28 | apartment walk-up at the front, a cottage at the back | Havana first rows |
| cafe | 1:1 | 24 × 24 | restaurant ("Café") | Havana, deco and midtown first rows |
| hsquare | 1:1 | 32 × 32 | none (small square) | Havana first rows |
| aptcourt | 1:1 | 48 × 48 | apartment | condo, resort and midtown rows; uptown and westside apartments |
| villa | 1:1 | 40 × 40 | house | villas, island and gables homes |
| townhouse | 16:9 | 48 × 27 | five houses | suburb, westside, northside, tilted and uptown homes |
| truckcourt | 16:9 | 64 × 36 | warehouse | industrial, port and mixed |
| workyard | 4:3 | 40 × 30 | workshop | industrial, port and mixed |
| junkyard | 4:3 | 48 × 36 | workshop ("Scrap yard") | industrial and mixed |
| tankfarm | 1:1 | 40 × 40 | none | industrial |
| containeryard | 16:9 | 64 × 36 | none | port and industrial |

**hcourt:** A Havana-style walk-up on a narrow city lot. A three-storey apartment building about 24 m wide and 10 m deep stands right along the bottom edge, with a flat roof of weathered terracotta tiles and a small roof terrace with potted plants. Behind it, a private courtyard garden of old patterned cement tiles with a small tiled fountain in the middle, potted palms, a mango tree, bougainvillea on the walls and laundry lines. Across the top of the lot, a small two-storey cottage about 10 m wide and 7 m deep with a pale roof. High plastered walls painted in faded pastel colours enclose the courtyard on the left and right edges.

**cafe:** A Cuban-style corner café lot. A two-storey building about 14 m wide and 12 m deep stands at the back left of the lot, with a flat roof of terracotta tiles. In front of it and along its right side, a terrace of patterned cement tiles with small round tables, folding chairs and a few square market umbrellas in faded colours seen from above. A takeaway window counter on the building front with a short awning. Planters with crotons and a small palm, and a low wrought-iron rail along the right edge.

**hsquare:** A small public square in an old Latin quarter. Paved in worn herringbone brick and pale limestone, with a raised round planter in the centre holding one large spreading shade tree. A small stone monument pedestal (no statue text) near the top edge. Wooden and iron benches around the tree, two concrete domino tables with stools, a few old iron street lamps, flower beds with hibiscus at the corners. No buildings.

**aptcourt:** A mid-rise apartment block lot. A four-storey L-shaped apartment building with a flat pale roof stands along the top edge and down the left side, its arms about 12 m deep. In the corner it wraps, an amenity court: a rectangular swimming pool with a sun deck and loungers, a covered BBQ pavilion, a small fenced playground with rubber matting and a patch of lawn with palms. Along the right edge, a narrow asphalt car park with one row of white-lined stalls entered from the bottom edge. Neat hedges, palms and walkways.

**villa:** A luxury tropical villa on a large walled lot. A modern two-storey villa with a flat white roof and a large roof terrace stands in the middle of the lot, about 20 m wide and 14 m deep. Behind it, toward the top edge, a long infinity pool with a stone deck, loungers and a cabana. In front of it, toward the bottom edge, a paver motor court with a round fountain in the middle and a curved drive to a gate on the bottom edge. Clipped lawns, royal palms, tall hedges and a white perimeter wall around all four edges.

**townhouse:** A row of five attached two-storey townhouses, each about 8 m wide and 11 m deep, side by side across the middle of the lot, with their front doors facing down. Pitched roofs of grey and terracotta tiles, slightly different shades per unit. In front of each, toward the bottom edge, a short concrete driveway and a small front lawn with a path to the door. Behind them, toward the top edge, five small fenced back gardens with patios and a tree or two.

**truckcourt:** A distribution warehouse lot. A large single-storey warehouse about 40 m wide and 18 m deep, with a flat grey metal roof and roof vents, stands across the back of the lot. Along its front wall, a row of eight loading dock doors with dock bumpers and yellow-striped dock aprons. In front, down to the bottom edge, a wide worn concrete truck court with oil stains and tyre marks, with two parked trailer boxes nosed into docks. A small car park strip with stalls at the left edge, a guard booth by the gate and a chain-link fence along the left and right edges.

**workyard:** A small industrial workshop on its own yard. A single-storey metal-roofed workshop building about 20 m wide and 12 m deep stands across the back of the lot, with three roll-up doors facing down. In front, a cracked concrete yard with stacks of pallets, steel pipes on racks, oil drums, a small skip and a parked forklift seen from above. A narrow car park strip along the right edge with four stalls. A chain-link fence with barbed wire along the left and right edges and a sliding gate on the bottom edge.

**junkyard:** A scrap and salvage yard. A small single-storey office shack about 10 m wide and 6 m deep with a tin roof stands near the bottom left corner by the gate. Most of the lot is packed dirt with rows of wrecked and crushed cars in heaps, piles of tyres, scrap metal heaps, a small crane pad and engine blocks on pallets, with dirt lanes between the rows. A tall corrugated metal fence along the left, right and top edges and a chain-link gate on the bottom edge.

**tankfarm:** A small fuel storage depot. Four large round white storage tanks with flat tops and ladders, seen from straight above, stand inside a low rectangular concrete bund wall in the upper part of the lot. Pipe racks with silver pipes run from the tanks to a small loading bay of hazard-striped concrete near the bottom edge. Gravel ground, a small control hut pad, fire hydrant posts and a chain-link fence with barbed wire around all four edges and a gate on the bottom edge.

**containeryard:** A container storage yard. Rows of stacked shipping containers in faded red, blue, green and white, seen from straight above as flat ribbed rectangles, in four long rows with wide lanes between them. A worn concrete surface with painted lane lines and oil stains. A small portable site office near the bottom right corner and a gatehouse barrier on the bottom edge. A chain-link fence around the left, right and top edges.

## Batch 4: rural and downtown leftovers

| Name | Aspect | Size (m) | Building | Where |
|---|---|---|---|---|
| farmyard | 4:3 | 64 × 48 | farmhouse (house) and barn (warehouse) | farm and rural roads, about 3 in 10 farmsteads |
| fruitstand | 4:3 | 20 × 15 | none | the country fruit-stand spots |
| rvpark | 16:9 | 64 × 36 | store ("RV park office") | the RV park |
| reststop | 16:9 | 64 × 36 | minimarket ("Rest stop") | the highway rest stop |
| podium | 1:1 | 48 × 48 (placed at 40 × 40) | office tower | downtown and financial first rows |
| carpark | 4:3 | 40 × 30 | none | the downtown and midtown car-park slots |

The mall entrance from the plan is left out: the mall already has its own hero roof and car park.

**farmyard:** A working farmstead lot in subtropical countryside. A single-storey farmhouse about 14 m wide and 10 m deep with a pitched tin roof stands near the bottom left, with a small lawn garden, a porch and a gravel drive from the bottom edge. Behind it to the right, a big barn about 26 m wide and 16 m deep with a red corrugated tin roof, a gravel farmyard in front of it with a few hay bales and a water trough, and two round grain silos with conical metal tops beside the barn. A small equipment shed, a chicken coop, a vegetable patch and a few shade trees and palms. A post-and-rail wooden fence around the lot with a gate on the bottom edge, and pasture grass in the corners.

**fruitstand:** A roadside fruit stand on a small dirt lot. An open wooden stall about 6 m wide and 3 m deep with a striped canvas canopy seen from above stands in the middle of the lot, with crates of oranges, mangoes, watermelons and coconuts on tables around it, a blank chalkboard easel, a few hay bales and one shade tree. A gravel pull-off area for cars runs in front of the stall down to the bottom edge.

**rvpark:** A small RV park. A gravel loop drive enters from the bottom edge and runs around the lot. Along it, eight empty gravel RV pads with small concrete patios, each with a picnic table, a fire ring and a utility hookup post, separated by strips of lawn and palms. A small single-storey office about 10 m wide and 7 m deep with a flat roof near the bottom left by the entrance, a small laundry hut and a fenced dog run. Live oaks with hanging moss and palms around the edges.

**reststop:** A highway rest stop. A single-storey rest stop building about 20 m wide and 10 m deep with restrooms and a small shop, with a flat roof and a covered front walk, stands near the top middle of the lot. In front of it, down to the bottom edge, an asphalt car park with two rows of white-lined stalls, and on the right side long angled bays for trucks. A picnic area of covered picnic shelters on concrete pads on the left, a grass pet-walking area, a vending alcove, and palms and shade trees on lawn islands.

**podium:** A downtown office tower site. A tall office tower with a square plan about 26 m by 26 m stands in the upper middle of the lot; only its flat roof is visible, with rooftop mechanical units and a glass crown edge, no markings. Around its base, a stepped granite plaza with a long reflecting pool, rows of planters with clipped trees, benches, a wide entrance stair and a drop-off loop of pale pavers coming in from the bottom edge.

**carpark:** A downtown surface car park. Smooth dark asphalt with crisp white-lined stalls in three rows and two drive aisles, all stalls empty. Landscaped islands with a shade tree at the end of each row, a small attendant booth with a barrier arm by the entrance on the bottom edge, a pay station, light poles, and a low hedge with a strip of palms along the left, right and top edges.

## Stall size check (2026-12-15)

Cars are real size (1.8–2.0 m wide, 4.4–5.4 m long), so a painted stall must be about 2.5 m wide. Measure the spacing of the parking spots you take from a painting. If it is under 2.45 m, scale the whole template up (picture, size, buildings, solids, parking, trees, lights, drives) until it is about 2.55 m. Scaled so far: bank_1 ×1.3, carpark_1 ×1.25, workyard_2 ×1.17, fastfood_1 ×1.15, pharmacy_1 ×1.12, aptcourt_1 ×1.12, aptcourt_2 ×1.08, fastfood_2 ×1.07. The hotels stay 48 m (bigger never fits downtown) and park no cars in their narrow stalls. The podiums are scaled down to 40 m so they fit downtown plots.
