/**
 * Draw order of things in the world (higher on top). The 2D renderer sorts by these; the 3D
 * renderer uses them only where height can't decide (flat overlays, decks seen from below).
 */
/** Car headlight beams, under the cars. */
export const Z_BEAMS = 4;
export const Z_VEHICLE = 8;
export const Z_CHARACTER = 20;
/** Highway decks and bridges, over the ground traffic. */
export const Z_DECK = 22;
