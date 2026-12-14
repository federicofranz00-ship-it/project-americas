/**
 * Checks the painted lot templates in public/assets/lots (docs/lot-templates.md):
 * - every building, solid, prop, stall, tree and lamp lies inside the painted size;
 * - each door touches its building's outline;
 * - stalls and solids don't sit inside a building;
 * - the picture's shape matches the stated size (within 3%);
 * - index.json lists exactly the template folders.
 * Run: npx tsx tools/check-templates.ts
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import sharp from 'sharp';

type V = [number, number];
const dir = 'public/assets/lots';
const index: string[] = JSON.parse(readFileSync(`${dir}/index.json`, 'utf8')).names;
const folders = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const problems: string[] = [];
for (const f of folders) if (!index.includes(f)) problems.push(`${f}: folder not in index.json`);
for (const n of index) if (!folders.includes(n)) problems.push(`${n}: in index.json but no folder`);

const segDist = (p: V, a: V, b: V) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
const edgeDist = (p: V, poly: V[]) => Math.min(...poly.map((a, i) => segDist(p, a, poly[(i + 1) % poly.length])));
const inside = (p: V, poly: V[]) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};

let n = 0;
for (const name of index) {
  const base = `${dir}/${name}`;
  if (!existsSync(`${base}/lot.json`) || !existsSync(`${base}/ground.webp`)) {
    problems.push(`${name}: lot.json or ground.webp missing`);
    continue;
  }
  n++;
  const t = JSON.parse(readFileSync(`${base}/lot.json`, 'utf8'));
  const [W, D] = t.size as V;
  const out = (p: V, what: string) => {
    if (p[0] < -0.01 || p[1] < -0.01 || p[0] > W + 0.01 || p[1] > D + 0.01) problems.push(`${name}: ${what} at (${p[0]}, ${p[1]}) outside ${W} x ${D}`);
  };
  const blds: V[][] = t.buildings.map((b: { poly: V[] }) => b.poly);
  t.buildings.forEach((b: { poly: V[]; door?: V }, i: number) => {
    b.poly.forEach((p) => out(p, `building ${i}`));
    if (b.door && edgeDist(b.door, b.poly) > 0.6) problems.push(`${name}: building ${i} door (${b.door}) is ${edgeDist(b.door, b.poly).toFixed(1)} m off its outline`);
  });
  (t.solid ?? []).forEach((s: V[], i: number) => {
    s.forEach((p) => out(p, `solid ${i}`));
    if (blds.some((b) => s.some((p) => inside(p, b)))) problems.push(`${name}: solid ${i} reaches into a building`);
  });
  for (const [type, x, y] of t.props ?? []) out([x, y], type);
  for (const [x, y] of t.parking ?? []) {
    out([x, y], 'stall');
    if (blds.some((b) => inside([x, y], b))) problems.push(`${name}: stall (${x}, ${y}) inside a building`);
  }
  for (const [, x, y] of t.trees ?? []) out([x, y], 'tree');
  for (const [x, y] of t.lights ?? []) out([x, y], 'lamp');
  for (const [x0, x1] of t.drives ?? []) if (x0 < 0 || x1 > W || x1 <= x0) problems.push(`${name}: drive ${x0}-${x1} outside the frontage`);
  const m = await sharp(`${base}/ground.webp`).metadata();
  const ar = m.width! / m.height!, want = W / D;
  if (Math.abs(ar / want - 1) > 0.03) problems.push(`${name}: picture ${m.width}x${m.height} (${ar.toFixed(3)}) vs size ${W}x${D} (${want.toFixed(3)})`);
}
console.log(`${n} templates`);
if (problems.length) {
  console.log(problems.join('\n'));
  process.exit(1);
}
console.log('OK: every template fits its lot and every door touches its building');
