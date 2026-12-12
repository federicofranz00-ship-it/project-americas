# Redo list (world detail overhaul)

Every asset made with Nano Banana 2.1 for docs/world-detail-plan.md. Grade: A = as good as the Gemini references, B = fine but softer or a visible repeat, C = visibly worse. The user decides when C (and maybe B) get redone with Nano Banana 3. Grades below are from the tiling previews; re-grade once seen in the game.

| id | pack | model | grade | note |
|---|---|---|---|---|
| tex_travertine | ground3 | NB2.1 | A | |
| tex_brick_drive | ground3 | NB2.1 | A | |
| tex_paver_drive | ground3 | NB2.1 | B | dark spots repeat visibly |
| tex_cobble | ground3 | NB2.1 | A | |
| tex_terracotta_tile | ground3 | NB2.1 | A | |
| tex_mulch | ground3 | NB2.1 | A | |
| tex_flowerbed | ground3 | NB2.1 | A | |
| tex_lawn_stripe | ground3 | NB2.1 | B | diagonal stripes; check they don't look world-aligned across lots |
| tex_lawn_dry | ground3 | NB2.1 | A | |
| tex_groundcover | ground3 | NB2.1 | A | |
| tex_deck_wood | ground3 | NB2.1 | A | |
| tex_stepping | ground3 | NB2.1 | C | a path can't tile; replace with stepping-stone sprites or a strip in Session 1 |

All ground3 files are 1024 px: Flow offers no 2K for Nano Banana 2.1.

## Edge strips and gates (pack edges, raw only, not processed yet)

Raw files in assets/raw/edges/ (16:9 strips 1376x768, caps 1024x1024). Session 1 adds strip processing and uses the pick below. Grades from the raw images; re-grade in the game.

| id | pack | model | grade | pick | note |
|---|---|---|---|---|---|
| edge_hedge_box | edges | NB2.1 | A | _2 | lighter green; _1 is a thinner band |
| edge_hedge_ficus | edges | NB2.1 | A | _1 | dark glossy |
| edge_hedge_flower | edges | NB2.1 | A | _2 | |
| edge_wall_stucco | edges | NB2.1 | A | _1 | near-white, tintable |
| edge_wall_coral | edges | NB2.1 | A | _1 | _2's blocks are too big |
| edge_fence_wood | edges | NB2.1 | B | _2 | _1 is just a dark rail |
| edge_fence_alu | edges | NB2.1 | B | _2 | very thin, fine for a 8 cm fence |
| edge_chainlink | edges | NB2.1 | B | _1 | |
| edge_curb | edges | NB2.1 | A | _1 | |
| edge_coping | edges | NB2.1 | A | _2 | |
| edge_edging | edges | NB2.1 | A | _1 | |
| edge_bed_strip | edges | NB2.1 | A | _2 | |
| cap_pier_stucco | edges | NB2.1 | A | _2 | |
| cap_pier_coral | edges | NB2.1 | A | _1 | |
| cap_hedge_end | edges | NB2.1 | A | _1 | |
| cap_gate_drive | edges | NB2.1 | B | _2 | reads as a thin rail with end posts; may swap with gate_walk |
| cap_gate_walk | edges | NB2.1 | B | _1 | same look as the drive gate |
| cap_post_wood | edges | NB2.1 | B | _1 | cracked end grain, a bit chunky |
