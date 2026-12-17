/**
 * The vehicle kit (phase 6 of docs/lowpoly-plan.md): low-poly cars, bikes, boats and the helicopter
 * made by tools/blender/build_vehicles.py from the game's own vehicle files.
 *
 * A vehicle is one mesh. Each triangle carries its part (body, wheels, doors, bonnet, boot, rotors)
 * and its kind (paint, glass, a lamp); the vertex shader turns the parts about their pivots (wheels
 * roll and steer, doors swing open, bonnet and boot lift, rotors spin) and pushes dents in, the
 * fragment shader paints, lights the lamps and chars a burnt car. Each car has its own material
 * (its uniforms); all of them share one shader program.
 */
import * as THREE from 'three';
import index from '../../../assets/lowpoly/palette.index.json';
import { linear } from './geo';

interface ModelEntry {
  first: number;
  count: number;
  parts: Record<string, [number, number, number]>;
  size: [number, number, number];
}

interface Kit {
  pos: Int16Array;
  meta: Uint8Array;
  scale: number;
  models: Record<string, ModelEntry>;
  rgb: Uint8Array;
}

let kit: Kit | null = null;
let loading: Promise<Kit | null> | null = null;
const geos = new Map<string, THREE.BufferGeometry>();

/** Starts loading the kit (once); resolves to null if it can't be had (the old stand-ins stay). */
export function loadVehicleKit(base = import.meta.env.BASE_URL): Promise<Kit | null> {
  loading ??= (async () => {
    try {
      const [bin, meta] = await Promise.all([
        fetch(`${base}lowpoly/vehicles.bin`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status))))),
        fetch(`${base}lowpoly/vehicles.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))),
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
      kit = { pos: new Int16Array(bin, 0, tris * 9), meta: new Uint8Array(bin, tris * 18, tris * 3), scale: meta.scale, models: meta.models, rgb };
      return kit;
    } catch (err) {
      console.warn('[3d] vehicle kit failed to load, drawing stand-ins:', err);
      return null;
    }
  })();
  return loading;
}

export function hasVehicle(id: string): boolean {
  return !!kit?.models[id];
}

/** Pivot of each part in the car's frame (x forward, y up, z right) and how it turns. */
export interface VehicleShape {
  geo: THREE.BufferGeometry;
  /** Per part: pivot x, y, z and the turn: 0 none, 1 about the across axis, 2 about the up axis, 3 both (steered wheels). */
  piv: THREE.Vector4[];
  /** Wheel radius (m), height (m). */
  r: number;
  h: number;
}

const PARTS = 13;

export function vehicleShape(id: string): VehicleShape | null {
  const k = kit;
  const e = k?.models[id];
  if (!k || !e) return null;
  let geo = geos.get(id);
  if (!geo) {
    const n = e.count * 3;
    const pos = new Float32Array(n * 3);
    const col = new Uint8Array(n * 3);
    const fx = new Uint8Array(n * 2);
    const q = 1 / k.scale;
    for (let t = 0; t < e.count; t++) {
      const ti = e.first + t;
      const cell = k.meta[ti * 3], part = k.meta[ti * 3 + 1], kind = k.meta[ti * 3 + 2];
      for (let j = 0; j < 3; j++) {
        const s = (ti * 3 + j) * 3, d = (t * 3 + j) * 3;
        // kit (x forward, y right, height) -> three (x, up, z = right)
        pos[d] = k.pos[s] * q;
        pos[d + 1] = k.pos[s + 2] * q;
        pos[d + 2] = k.pos[s + 1] * q;
        col[d] = k.rgb[cell * 3];
        col[d + 1] = k.rgb[cell * 3 + 1];
        col[d + 2] = k.rgb[cell * 3 + 2];
        fx[(t * 3 + j) * 2] = part;
        fx[(t * 3 + j) * 2 + 1] = kind;
      }
    }
    geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    geo.setAttribute('vfx', new THREE.BufferAttribute(fx, 2));
    geo.computeBoundingSphere();
    geos.set(id, geo);
  }
  const piv: THREE.Vector4[] = [];
  for (let p = 0; p < PARTS; p++) {
    const v = e.parts[String(p)];
    const turn = !v ? 0 : p === 1 || p === 2 ? 3 : p <= 4 || p === 9 || p === 10 || p === 12 ? 1 : 2;
    piv.push(v ? new THREE.Vector4(v[0], v[2], v[1], turn) : new THREE.Vector4(0, 0, 0, 0));
  }
  return { geo, piv, r: e.parts['1']?.[2] ?? e.parts['3']?.[2] ?? 0.33, h: e.size[2] };
}

/** One vehicle's uniforms. */
export interface VehicleUniforms {
  uPaint: { value: THREE.Color };
  uPiv: { value: THREE.Vector4[] };
  uAng: { value: number[] };
  uSteer: { value: number };
  /** Dents front, rear, left, right (0..1). */
  uDent: { value: THREE.Vector4 };
  uHalf: { value: THREE.Vector2 };
  uPop: { value: THREE.Vector4 };
  /** Lamps lit (0..1): head, tail, left indicator, right indicator. */
  uLa: { value: THREE.Vector4 };
  /** Light bar red, blue, reversing lamps, impact flash. */
  uLb: { value: THREE.Vector4 };
  uBurnt: { value: number };
}

export function vehicleUniforms(shape: VehicleShape, halfL: number, halfW: number, paint: number): VehicleUniforms {
  return {
    uPaint: { value: new THREE.Color(paint) },
    uPiv: { value: shape.piv },
    uAng: { value: new Array(PARTS).fill(0) },
    uSteer: { value: 0 },
    uDent: { value: new THREE.Vector4() },
    uHalf: { value: new THREE.Vector2(halfL, halfW) },
    uPop: { value: new THREE.Vector4() },
    uLa: { value: new THREE.Vector4() },
    uLb: { value: new THREE.Vector4() },
    uBurnt: { value: 0 },
  };
}

const VERT_HEAD = `
attribute vec2 vfx;
uniform vec4 uPiv[${PARTS}];
uniform float uAng[${PARTS}];
uniform float uSteer;
uniform vec4 uDent;
uniform vec2 uHalf;
uniform vec4 uPop;
varying float vKind;`;

const VERT_BODY = `#include <begin_vertex>
{
  int part = int(vfx.x + 0.5);
  vKind = vfx.y;
  if (part == 0 || (part >= 5 && part <= 10)) {
    // dents: the ends and sides pushed in where the car was hit
    float f = smoothstep(uHalf.x - 1.1, uHalf.x, transformed.x) * uDent.x;
    float b = smoothstep(uHalf.x - 1.1, uHalf.x, -transformed.x) * uDent.y;
    float l = smoothstep(uHalf.y - 0.55, uHalf.y, -transformed.z) * uDent.z;
    float r = smoothstep(uHalf.y - 0.55, uHalf.y, transformed.z) * uDent.w;
    transformed.x += (b - f) * 0.3;
    transformed.z += (l - r) * 0.2;
    transformed.y -= (f + b + l + r) * 0.06 * transformed.y;
  }
  if (part > 0) {
    vec4 pv = uPiv[part];
    vec3 q = transformed - pv.xyz;
    float a = uAng[part];
    if (pv.w == 1.0 || pv.w == 3.0) {
      float c = cos(a), s = sin(a);
      q.xy = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
      if (part <= 4 && uPop[part - 1] > 0.5) q.y = max(q.y, -0.62 * pv.y);
    }
    if (pv.w == 2.0 || pv.w == 3.0) {
      float t = pv.w == 3.0 ? uSteer : a;
      float c = cos(t), s = sin(t);
      q.xz = vec2(c * q.x - s * q.z, s * q.x + c * q.z);
    }
    transformed = pv.xyz + q;
  }
}`;

const FRAG_HEAD = `
uniform vec3 uPaint;
uniform vec4 uLa;
uniform vec4 uLb;
uniform float uBurnt;
varying float vKind;`;

const FRAG_COLOR = `#include <color_fragment>
int vk = int(vKind + 0.5);
if (vk == 1) diffuseColor.rgb = uPaint;
float lampK = vk == 2 ? uLa.x : vk == 3 ? uLa.y : vk == 4 ? uLa.z : vk == 5 ? uLa.w : vk == 6 ? uLb.x : vk == 7 ? uLb.y : vk == 8 ? uLb.z : 0.0;
vec3 lampC = diffuseColor.rgb;
if (vk >= 2 && vk <= 8) diffuseColor.rgb *= 0.55 + 0.45 * lampK;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.022, 0.02, 0.018), uBurnt * (vk == 9 ? 0.55 : 0.88));`;

/** A vehicle's material: the shared shader with this vehicle's uniforms. */
export function vehicleMaterial(u: VehicleUniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.55, metalness: 0.08, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT_HEAD}`).replace('#include <begin_vertex>', VERT_BODY);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_HEAD}`)
      .replace('#include <color_fragment>', FRAG_COLOR)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += lampC * lampK * 2.2 + vec3(uLb.w);');
  };
  m.customProgramCacheKey = () => 'vehicle';
  return m;
}
