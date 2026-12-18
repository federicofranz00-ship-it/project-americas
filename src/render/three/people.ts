/**
 * The people kit (phase 7 of docs/lowpoly-plan.md): one low-poly body (a man's and a woman's build on
 * the same eleven-bone skeleton) and pieces that go on it (hair, hats, hoods, ties, vests, bags, the
 * held weapons), made by tools/blender/build_people.py.
 *
 * A person is one mesh built from their pieces. Each triangle carries its bone and its colour slot
 * (skin, top, sleeves, trousers, shoes, hair, hat, accent); the vertex shader moves every vertex by
 * its bone's matrix (rigid skinning) and the fragment shader paints the slots with the person's
 * colours, so a thousand looks share one shader program. Poses are made in code from the game's
 * movement (see `poseBones`), not from recorded clips.
 */
import * as THREE from 'three';
import index from '../../../assets/lowpoly/palette.index.json';
import { linear } from './geo';
import { palHex } from './palette';

export const BONES = 11;
/** Bones: pelvis, spine, head, left upper arm and forearm, right upper arm and forearm, left thigh and shin, right thigh and shin. */
export const PELVIS = 0, SPINE = 1, HEAD = 2, UAL = 3, FAL = 4, UAR = 5, FAR = 6, THL = 7, SHL = 8, THR = 9, SHR = 10;
const SLOTS = 11;
const enum S {
  FIX,
  SKIN,
  TOP,
  SLV1,
  SLV2,
  PANTS,
  LEG2,
  SHOE,
  HAIR,
  HAT,
  ACC,
}

interface Kit {
  pos: Int16Array;
  meta: Uint8Array;
  scale: number;
  /** Joint of each bone in the person's frame (x forward, y up, z right) and its parent. */
  joints: THREE.Vector3[];
  parents: number[];
  pieces: Record<string, [number, number]>;
  rgb: Uint8Array;
}

let kit: Kit | null = null;
let loading: Promise<Kit | null> | null = null;
const geos = new Map<string, THREE.BufferGeometry>();

export function loadPeopleKit(base = import.meta.env.BASE_URL): Promise<Kit | null> {
  loading ??= (async () => {
    try {
      const [bin, meta] = await Promise.all([
        fetch(`${base}lowpoly/people.bin`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status))))),
        fetch(`${base}lowpoly/people.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))),
      ]);
      const tris = meta.tris as number;
      const rgb = new Uint8Array(256 * 3);
      for (const e of Object.values(index as Record<string, { r: number; c: number; hex: string }>)) {
        const i = e.r * 16 + e.c;
        const c = linear(parseInt(e.hex.slice(1), 16));
        rgb[i * 3] = Math.round(c.r * 255);
        rgb[i * 3 + 1] = Math.round(c.g * 255);
        rgb[i * 3 + 2] = Math.round(c.b * 255);
      }
      const bones = meta.bones as [number, number, number, number][];
      kit = {
        pos: new Int16Array(bin, 0, tris * 9),
        meta: new Uint8Array(bin, tris * 18, tris * 3),
        scale: meta.scale,
        joints: bones.map(([x, y, h]) => new THREE.Vector3(x, h, y)),
        parents: bones.map((b) => b[3]),
        pieces: meta.pieces,
        rgb,
      };
      return kit;
    } catch (err) {
      console.warn('[3d] people kit failed to load, drawing stand-ins:', err);
      return null;
    }
  })();
  return loading;
}

export function peopleKit(): Kit | null {
  return kit;
}

/** The merged mesh of these pieces (cached by the list). */
export function personGeometry(pieces: readonly string[]): THREE.BufferGeometry | null {
  const k = kit;
  if (!k) return null;
  const key = pieces.join('+');
  let geo = geos.get(key);
  if (geo) return geo;
  const list = pieces.map((p) => k.pieces[p]).filter(Boolean);
  const n = list.reduce((a, [, c]) => a + c, 0) * 3;
  const pos = new Float32Array(n * 3);
  const col = new Uint8Array(n * 3);
  const fx = new Uint8Array(n * 2);
  const q = 1 / k.scale;
  let v = 0;
  for (const [first, count] of list)
    for (let ti = first; ti < first + count; ti++) {
      const cell = k.meta[ti * 3], bone = k.meta[ti * 3 + 1], slot = k.meta[ti * 3 + 2];
      for (let j = 0; j < 3; j++, v++) {
        const s = (ti * 3 + j) * 3;
        // kit (x forward, y right, height) -> three (x, up, z = right)
        pos[v * 3] = k.pos[s] * q;
        pos[v * 3 + 1] = k.pos[s + 2] * q;
        pos[v * 3 + 2] = k.pos[s + 1] * q;
        col[v * 3] = k.rgb[cell * 3];
        col[v * 3 + 1] = k.rgb[cell * 3 + 1];
        col[v * 3 + 2] = k.rgb[cell * 3 + 2];
        fx[v * 2] = bone;
        fx[v * 2 + 1] = slot;
      }
    }
  geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
  geo.setAttribute('pfx', new THREE.BufferAttribute(fx, 2));
  // room for lying down and reaching out, around the standing body
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.6, 0), 1.6);
  geos.set(key, geo);
  return geo;
}

// --- looks ---------------------------------------------------------------------------------------

type C = string | number;
const hex = (c: C) => (typeof c === 'number' ? c : palHex(c));

interface Top {
  pieces?: string[];
  top: C[];
  /** Sleeves: short (bare forearms), long, or none (bare arms). */
  sleeve?: 'short' | 'long' | 'none';
  acc?: C[];
  /** Bare chest (beachwear). */
  bare?: boolean;
  /** Trousers the outfit comes with (suits, uniforms), for people the game didn't give a colour. */
  pants?: C[];
}
interface Head {
  /** Hats to pick from (null: none). */
  hats?: (string | null)[];
  hatCol?: C[];
  shades?: number;
  /** Hair colours for this look (elders go grey). */
  hairCol?: C[];
}
interface Feet {
  shoes: C[];
  /** Shorts: bare lower legs. */
  shorts?: boolean;
  /** Barefoot. */
  bare?: boolean;
}
interface Look {
  sex?: 'm' | 'f';
  top: Top;
  head: Head;
  feet: Feet;
}

const BRIGHT = ['cloth_red', 'cloth_blue', 'cloth_yellow', 'cloth_green', 'cloth_pink', 'cloth_orange', 'cloth_teal', 'cloth_purple', 'cloth_white'];
const SNEAKERS = ['shoe_white', 'shoe_white', 'shoe_black', 'cloth_grey'];

export const LOOKS: Record<string, Look> = {
  hero: {
    sex: 'm',
    top: { pieces: ['stripe', 'belt', 'collar'], top: [0x86bde6], sleeve: 'short', acc: [0xe8806a] },
    head: { hats: [null] },
    feet: { shoes: ['shoe_white'] },
  },
  hoodie: {
    top: { pieces: ['hood'], top: ['cloth_grey', 'cloth_black', 'cloth_red', 'navy', 'cloth_green', 0x5a3e6e], sleeve: 'long' },
    head: { hats: [null, null, 'hat_beanie'], hatCol: ['cloth_black', 'cloth_red', 'cloth_grey'] },
    feet: { shoes: SNEAKERS },
  },
  tourist: {
    top: { top: ['cloth_pink', 'cloth_white', 'cloth_yellow', 'cloth_teal', 'cloth_orange', 0x9fd3e8], sleeve: 'short', pieces: ['backpack'], acc: ['cloth_black', 'cloth_red', 'navy'] },
    head: { hats: ['hat_sunhat', 'hat_cap', null], hatCol: ['hat_straw', 'cloth_white', 'cloth_red'], shades: 0.6 },
    feet: { shoes: ['shoe_brown', 'shoe_white'], shorts: true },
  },
  elder: {
    top: { top: ['cloth_khaki', 'cloth_grey', 0x7a5a48, 'cloth_white', 0x5d6f5a], sleeve: 'long', pants: ['cloth_grey', 'cloth_khaki', 0x5a4a3a] },
    head: { hats: [null, null, 'hat_straw'], hatCol: ['hat_straw'], hairCol: ['hair_grey', 'hair_grey', 0xdedede] },
    feet: { shoes: ['shoe_brown', 'shoe_black'] },
  },
  suit: {
    top: { pieces: ['shirtfront', 'tie'], top: ['cloth_black', 'navy', 'cloth_grey', 0x2e2e3a], sleeve: 'long', acc: ['cloth_red', 'navy', 'cloth_black', 'cloth_purple'], pants: ['same'] },
    head: { hats: [null], shades: 0.3 },
    feet: { shoes: ['shoe_black', 'shoe_brown'] },
  },
  jogger: {
    top: { top: BRIGHT, sleeve: 'none' },
    head: { hats: [null, 'hat_cap'], hatCol: ['cloth_white', 'cloth_black', 'cloth_red'] },
    feet: { shoes: SNEAKERS, shorts: true },
  },
  clerk: {
    top: { pieces: ['collar', 'apron'], top: ['cloth_white', 0x9fd3e8, 'cloth_grey'], sleeve: 'short', acc: ['cloth_green', 'cloth_red', 'navy', 'cloth_orange'] },
    head: { hats: [null] },
    feet: { shoes: ['shoe_black', 'shoe_white'] },
  },
  delivery: {
    top: { pieces: ['courier'], top: ['cloth_green', 'cloth_orange', 'cloth_red', 'cloth_yellow'], sleeve: 'short', acc: ['same'] },
    head: { hats: ['hat_cap', 'hat_helmet'], hatCol: ['same'] },
    feet: { shoes: SNEAKERS },
  },
  worker: {
    top: { pieces: ['hivis'], top: ['cloth_grey', 'cloth_white', 'navy', 'cloth_khaki'], sleeve: 'short', acc: ['prop_orange', 'cloth_yellow'], pants: ['cloth_denim', 'cloth_khaki', 'navy'] },
    head: { hats: ['hat_hardhat'], hatCol: ['cloth_yellow', 'cloth_white', 'prop_orange'] },
    feet: { shoes: ['shoe_brown', 0x5a4a32] },
  },
  gardener: {
    top: { top: ['cloth_green', 'cloth_khaki', 0x4a6a3a], sleeve: 'short', pants: ['cloth_khaki', 'cloth_denim', 0x4a5a3a] },
    head: { hats: ['hat_straw', 'hat_cap'], hatCol: ['hat_straw', 'cloth_green'] },
    feet: { shoes: ['shoe_brown'] },
  },
  chef: {
    top: { pieces: ['apron'], top: ['cloth_white'], sleeve: 'long', acc: ['cloth_white', 'cloth_black'], pants: ['cloth_black', 0x3a3a44] },
    head: { hats: ['hat_chef'], hatCol: ['cloth_white'] },
    feet: { shoes: ['shoe_black'] },
  },
  beach_m: {
    sex: 'm',
    top: { top: ['skin'], bare: true, sleeve: 'none', pants: ['cloth_teal', 'cloth_red', 'cloth_orange', 'cloth_blue', 'cloth_yellow'] },
    head: { hats: [null, null, 'hat_cap'], hatCol: ['cloth_white', 'cloth_red'], shades: 0.6 },
    feet: { shoes: [], shorts: true, bare: true },
  },
  beach_f: {
    sex: 'f',
    top: { pieces: ['bikini'], top: ['skin'], bare: true, sleeve: 'none', acc: ['cloth_teal', 'cloth_red', 'cloth_pink', 'cloth_yellow', 'cloth_black'], pants: ['acc'] },
    head: { hats: [null, 'hat_sunhat'], hatCol: ['hat_straw', 'cloth_white'], shades: 0.5 },
    feet: { shoes: [], shorts: true, bare: true },
  },
  farmhand: {
    top: { top: ['cloth_red', 0x8a2b2b, 'cloth_blue', 'cloth_khaki'], sleeve: 'long', pants: ['cloth_denim'] },
    head: { hats: ['hat_straw', 'hat_cap'], hatCol: ['hat_straw', 'cloth_red', 'cloth_green'] },
    feet: { shoes: ['shoe_brown', 0x5a4a32] },
  },
  angler: {
    top: { pieces: ['vest'], top: ['cloth_white', 'cloth_grey', 'cloth_khaki', 0x9fd3e8], sleeve: 'long', acc: ['cloth_khaki', 0x5d6f5a, 'cloth_green'], pants: ['cloth_khaki', 0x5d6f5a] },
    head: { hats: ['hat_sunhat', 'hat_cap', 'hat_beanie'], hatCol: ['cloth_khaki', 'hat_straw', 'cloth_green'], shades: 0.4 },
    feet: { shoes: ['shoe_brown'], shorts: false },
  },
  party: {
    top: { top: ['cloth_purple', 'cloth_pink', 'cloth_teal', 'cloth_yellow', 'cloth_black', 'cloth_white', 'cloth_red'], sleeve: 'none', pants: ['cloth_black', 'cloth_white', 'cloth_denim'] },
    head: { hats: [null], shades: 0.5 },
    feet: { shoes: ['shoe_white', 'shoe_black', 'cloth_red'] },
  },
  cop: {
    top: { pieces: ['badge', 'collar'], top: ['police_blue'], sleeve: 'short', pants: ['navy'] },
    head: { hats: ['hat_cap'], hatCol: ['police_blue'], shades: 0.3 },
    feet: { shoes: ['shoe_black'] },
  },
  swat: {
    sex: 'm',
    top: { pieces: ['vest'], top: ['cloth_black'], sleeve: 'long', acc: [0x2a3040], pants: ['cloth_black'] },
    head: { hats: ['hat_helmet'], hatCol: ['cloth_black'], shades: 1 },
    feet: { shoes: ['shoe_black'] },
  },
};

const SKINS = ['skin_1', 'skin_2', 'skin_3', 'skin_4', 'skin_5', 'skin_6'];
const HAIRS = ['hair_black', 'hair_black', 'hair_brown', 'hair_brown', 'hair_blonde', 'hair_red', 'hair_grey'];
const HAIR_M = ['hair_short', 'hair_short', 'hair_buzz', 'hair_buzz', 'hair_curly', 'hair_long'];
const HAIR_F = ['hair_long', 'hair_long', 'hair_bun', 'hair_curly', 'hair_short'];

/** Who a person is under their clothes: picked once, kept when they change outfit. */
export interface Traits {
  sex: 'm' | 'f';
  skin: number;
  hair: string;
  hairCol: number;
  r: number;
}

function rnd(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s ^ (s << 13)) >>> 0;
    s = (s ^ (s >>> 17)) >>> 0;
    s = (s ^ (s << 5)) >>> 0;
    return s / 4294967296;
  };
}
const pickOf = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length) % xs.length];

export function traits(look: string, seed: number): Traits {
  const r = rnd(seed * 2654435761 + 7);
  const l = LOOKS[look] ?? LOOKS.hoodie;
  const sex = l.sex ?? (r() < 0.5 ? 'm' : 'f');
  if (look === 'hero') return { sex: 'm', skin: palHex('skin_5'), hair: 'hair_buzz', hairCol: palHex('hair_black'), r: seed };
  return {
    sex,
    skin: palHex(pickOf(r, SKINS)),
    hair: pickOf(r, sex === 'm' ? HAIR_M : HAIR_F),
    hairCol: hex(pickOf(r, l.head.hairCol ?? HAIRS)),
    r: seed,
  };
}

export interface Dress {
  pieces: string[];
  /** Colour of each slot (sRGB hex). */
  cols: number[];
}

/** Puts together a person: the top of one look, the head of another, the feet of a third. */
export function dress(t: Traits, top: string, head: string, feet: string, pants?: number): Dress {
  const r = rnd(t.r * 40503 + 11);
  const T = (LOOKS[top] ?? LOOKS.hoodie).top, H = (LOOKS[head] ?? LOOKS.hoodie).head, F = (LOOKS[feet] ?? LOOKS.hoodie).feet;
  const cols = new Array<number>(SLOTS).fill(0xffffff);
  const pieces = [t.sex === 'f' ? 'body_f' : 'body_m'];
  cols[S.SKIN] = t.skin;
  const topCol = T.bare ? t.skin : hex(pickOf(r, T.top));
  cols[S.TOP] = topCol;
  const sl = T.sleeve ?? 'short';
  cols[S.SLV1] = sl === 'none' ? t.skin : topCol;
  cols[S.SLV2] = sl === 'long' ? topCol : t.skin;
  const acc = T.acc ? pickOf(r, T.acc) : 'cloth_black';
  cols[S.ACC] = acc === 'same' ? topCol : hex(acc);
  if (T.pieces) pieces.push(...T.pieces);
  if (pants === undefined && T.pants) {
    const p = pickOf(r, T.pants);
    pants = p === 'same' ? topCol : p === 'acc' ? cols[S.ACC] : hex(p);
  }
  cols[S.PANTS] = pants ?? palHex('cloth_denim');
  cols[S.LEG2] = F.shorts ? t.skin : cols[S.PANTS];
  cols[S.SHOE] = F.bare || !F.shoes.length ? t.skin : hex(pickOf(r, F.shoes));
  // head: a hat (hair cut short under it), or the person's own hair
  const hat = H.hats ? pickOf(r, H.hats) : null;
  if (hat) {
    pieces.push(hat);
    const hc = H.hatCol ? pickOf(r, H.hatCol) : 'cloth_black';
    cols[S.HAT] = hc === 'same' ? topCol : hex(hc);
    if (hat !== 'hat_helmet' && hat !== 'hat_beanie') pieces.push(t.sex === 'f' && t.hair === 'hair_long' ? 'hair_long' : 'hair_buzz');
  } else pieces.push(t.hair);
  cols[S.HAIR] = t.hairCol;
  if (H.shades && r() < H.shades) pieces.push('shades');
  return { pieces, cols };
}

// --- the shader ---------------------------------------------------------------------------------

export interface PersonUniforms {
  uBone: { value: THREE.Matrix4[] };
  uSlot: { value: THREE.Color[] };
}

export function personUniforms(): PersonUniforms {
  return {
    uBone: { value: Array.from({ length: BONES }, () => new THREE.Matrix4()) },
    uSlot: { value: Array.from({ length: SLOTS }, () => new THREE.Color()) },
  };
}

export function setSlots(u: PersonUniforms, cols: readonly number[]): void {
  for (let i = 0; i < SLOTS; i++) u.uSlot.value[i].setHex(cols[i] ?? 0xffffff);
}

const VERT_HEAD = `
attribute vec2 pfx;
uniform mat4 uBone[${BONES}];
varying float vSlot;`;
const VERT_BODY = `#include <begin_vertex>
transformed = (uBone[int(pfx.x + 0.5)] * vec4(transformed, 1.0)).xyz;
vSlot = pfx.y;`;

export function personMaterial(u: PersonUniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85, metalness: 0 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT_HEAD}`).replace('#include <begin_vertex>', VERT_BODY);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uSlot[${SLOTS}];\nvarying float vSlot;`)
      .replace('#include <color_fragment>', '#include <color_fragment>\nint ps = int(vSlot + 0.5);\nif (ps > 0) diffuseColor.rgb = uSlot[ps];');
  };
  m.customProgramCacheKey = () => 'person';
  return m;
}

/** The shadow pass moves the bones too, so the shadow walks with the body. */
export function personDepthMaterial(u: PersonUniforms): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT_HEAD}`).replace('#include <begin_vertex>', VERT_BODY);
  };
  m.customProgramCacheKey = () => 'person-depth';
  return m;
}

// --- posing ---------------------------------------------------------------------------------------

const _r = new THREE.Matrix4();
const _t = new THREE.Matrix4();
const _e = new THREE.Euler(0, 0, 0, 'YZX');

/**
 * Bone matrices from joint angles (rad, Euler x/y/z per bone in its parent's frame: z swings a limb
 * forward, x out to the side, y twists) and the whole body's placement (`root`).
 */
export function poseBones(u: PersonUniforms, ang: Float32Array, root: THREE.Matrix4): void {
  const k = kit;
  if (!k) return;
  const out = u.uBone.value;
  for (let b = 0; b < BONES; b++) {
    const p = k.joints[b];
    const parent = k.parents[b];
    const m = out[b];
    m.copy(parent < 0 ? root : out[parent]);
    _e.set(ang[b * 3], ang[b * 3 + 1], ang[b * 3 + 2]);
    _r.makeRotationFromEuler(_e);
    m.multiply(_t.makeTranslation(p.x, p.y, p.z)).multiply(_r).multiply(_t.makeTranslation(-p.x, -p.y, -p.z));
  }
}
