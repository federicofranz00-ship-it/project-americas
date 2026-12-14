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
