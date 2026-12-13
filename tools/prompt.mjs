#!/usr/bin/env node
// Prints the full prompt for an asset, ready to paste into Google Flow.
// Usage: node tools/prompt.mjs <pack> <assetId>    (or: node tools/prompt.mjs <pack> --all)
import { readFileSync } from 'node:fs';

export const STYLE_PREFIX =
  'Top-down 2D game asset, straight overhead orthographic view looking directly down (90 degrees), ' +
  'no perspective, no side faces visible. Painterly-realistic premium hand-painted game art, crisp clean ' +
  'silhouette, rich material detail, warm subtropical midday light from the top-left, soft form shading, ' +
  'no cast shadow on the ground.';
/** Ground photos (asset.photo): a real aerial photograph rather than painted art. */
export const PHOTO_PREFIX =
  'Photorealistic aerial drone photograph looking straight down at the ground (exactly 90 degrees, orthographic), ' +
  'flat even soft daylight with no cast shadows, no perspective, nothing standing up out of the ground, ' +
  'sharp natural detail, true-to-life colors.';
export const BG_SPRITE =
  'Isolated on a perfectly flat solid pure magenta (#FF00FF) background, nothing else in the image.';
export const BG_TEXTURE =
  'Seamless tileable texture filling the entire square frame edge to edge, uniform lighting, no vignette.';
export const NEGATIVE =
  'No text, no letters, no logos, no watermark, no brand names, no UI, no frame, no border, ' +
  'no isometric angle, no 3/4 view, no drop shadow, no ground plane.';

export function loadPack(pack) {
  return JSON.parse(readFileSync(new URL(`../assets/prompts/${pack}.json`, import.meta.url), 'utf8'));
}

export function buildPrompt(asset) {
  if (asset.kind === 'reference') return `${asset.prompt} No text, no logos, no watermark.`;
  if (asset.kind === 'strip')
    return `${STYLE_PREFIX} A perfectly straight horizontal strip of ${asset.prompt}, seen from directly above, running the full width of the image from the left edge to the right edge, ${asset.stripW} m wide and about ${asset.stripLen ?? 8} m long, centred vertically. The left and right ends must continue seamlessly into each other so the strip tiles endlessly. No end caps, no corners, no gaps. Flat solid pure magenta (#FF00FF) above and below the strip, nothing else in the image. ${NEGATIVE}`;
  // landmark roofs fill the whole frame; the code cuts them to the footprint
  if (asset.kind === 'hero') return `${STYLE_PREFIX} ${asset.prompt} ${NEGATIVE}`;
  if (asset.editOf) return `${asset.prompt} Keep the flat pure magenta (#FF00FF) background. ${NEGATIVE}`;
  const bg = asset.kind === 'texture' ? BG_TEXTURE : BG_SPRITE;
  return `${asset.photo ? PHOTO_PREFIX : STYLE_PREFIX} ${asset.prompt} ${bg} ${NEGATIVE}`;
}

if (process.argv[1]?.endsWith('prompt.mjs')) {
  const [pack, id] = process.argv.slice(2);
  if (!pack) {
    console.error('Usage: node tools/prompt.mjs <pack> <assetId|--all>');
    process.exit(1);
  }
  const data = loadPack(pack);
  const list = id === '--all' || !id ? data.assets : data.assets.filter((a) => a.id === id);
  for (const a of list) {
    console.log(`### ${a.id}  [${a.kind}, ${a.aspect}${a.editOf ? `, edit of ${a.editOf}` : ''}${a.refs ? `, refs ${a.refs.join(',')}` : ''}]`);
    console.log(buildPrompt(a));
    console.log();
  }
}
