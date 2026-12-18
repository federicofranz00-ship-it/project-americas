/**
 * Materials for buildings: walls, window glass (glass blue by day, each window's own light at
 * night) and sign boards. All three cut a dithered see-through circle around the player where a
 * building stands between the camera and them (docs/lowpoly-plan.md phase 4.6).
 */
import * as THREE from 'three';
import type { SignQuad } from './buildings';
import { palHex } from './palette';

/** Shared by every building material, set each frame by the world. */
export const cut = {
  /** Player on screen (drawing-buffer pixels, origin bottom left), radius in pixels, strength 0..1. */
  uCut: { value: new THREE.Vector4(0, 0, 1, 0) },
  /** The player's depth (0..1): only what is nearer the camera is cut. */
  uCutDepth: { value: 1 },
  /** Only above this height (m). */
  uCutH: { value: 2.4 },
  /** 0 by day, 1 at night. */
  uNight: { value: 0 },
  /** Camera height (m): buildings flatten above part of it, so a tower never reaches the lens. */
  uCamY: { value: 1000 },
  uSq: { value: new THREE.Vector2(0.35, 0.25) },
  /** Seconds, for the wind in leaves. */
  uTime: { value: 0 },
};

/** Vertex code: heights above a share of the camera's (uSq.x) flatten smoothly towards uSq.x + uSq.y of it. */
const SQUASH = `#include <begin_vertex>
{
  float h0 = uCamY * uSq.x, room = uCamY * uSq.y;
  if (transformed.y > h0) transformed.y = h0 + room * (1.0 - exp(-(transformed.y - h0) / room));
}`;

/** Heights as drawn: tall things are flattened above a share of the camera's height (SQUASH). */
export function squashY(y: number): number {
  const h0 = cut.uCamY.value * cut.uSq.value.x, room = cut.uCamY.value * cut.uSq.value.y;
  return y > h0 ? h0 + room * (1 - Math.exp(-(y - h0) / room)) : y;
}

/** The shadow-map version of the building materials (same flattening). */
export const buildingDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
buildingDepth.onBeforeCompile = (s) => {
  s.uniforms.uCamY = cut.uCamY;
  s.uniforms.uSq = cut.uSq;
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uCamY;\nuniform vec2 uSq;').replace('#include <begin_vertex>', SQUASH);
};
buildingDepth.customProgramCacheKey = () => 'bld-depth';

function patch(m: THREE.Material, key: string, extra?: (s: THREE.WebGLProgramParametersWithUniforms) => void): void {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, cut);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCutW;\nuniform float uCamY;\nuniform vec2 uSq;')
      .replace('#include <begin_vertex>', SQUASH)
      .replace('#include <project_vertex>', '#include <project_vertex>\nvCutW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vCutW;
uniform vec4 uCut;
uniform float uCutDepth;
uniform float uCutH;
uniform float uNight;
float cutBayer(vec2 p) {
  const float m[16] = float[16](0., 8., 2., 10., 12., 4., 14., 6., 3., 11., 1., 9., 15., 7., 13., 5.);
  ivec2 i = ivec2(mod(p, 4.0));
  return (m[i.x + i.y * 4] + 0.5) / 16.0;
}`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
if (uCut.w > 0.0 && vCutW.y > uCutH && gl_FragCoord.z < uCutDepth) {
  float r = length(gl_FragCoord.xy - uCut.xy) / uCut.z;
  float k = (1.0 - smoothstep(0.55, 1.0, r)) * smoothstep(uCutH, uCutH + 1.5, vCutW.y) * uCut.w;
  if (cutBayer(gl_FragCoord.xy) < k * 0.9) discard;
}`,
      );
    extra?.(s);
  };
  m.customProgramCacheKey = () => key;
}

export interface BuildingMaterials {
  walls: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  /** A see-through copy of the walls (a building whose interior is showing); solid below `userData.clip.value` m. */
  ghost(): THREE.MeshStandardMaterial;
}

export function buildingMaterials(): BuildingMaterials {
  const walls = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
  patch(walls, 'bld-walls');
  // glass: the vertex colour is the window's light at night; by day all windows are glass
  const glass = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.18, metalness: 0.35, side: THREE.DoubleSide });
  const day = new THREE.Color(palHex('glass'));
  patch(glass, 'bld-glass', (s) => {
    s.uniforms.uGlass = { value: day };
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uGlass;')
      .replace('#include <color_fragment>', 'vec3 nightLight = vColor.rgb;\ndiffuseColor.rgb = uGlass * (1.0 - uNight * 0.75);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += nightLight * uNight * 0.75;');
  });
  const ghost = () => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide, transparent: true, depthWrite: false });
    const clip = { value: 0 };
    patch(m, 'bld-ghost', (s) => {
      s.uniforms.uClipH = clip;
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uClipH;\nuniform float uCamY;\nuniform vec2 uSq;')
        .replace(
          '#include <opaque_fragment>',
          `{
  float c = uClipH, h0 = uCamY * uSq.x, room = uCamY * uSq.y;
  if (c > h0) c = h0 + room * (1.0 - exp(-(c - h0) / room));
  if (vCutW.y < c - 0.02) diffuseColor.a = 1.0;
}
#include <opaque_fragment>`,
        );
    });
    m.userData.clip = clip;
    return m;
  };
  return { walls, glass, ghost };
}

/** One chunk's sign boards: their names drawn on a canvas, one board per row. */
export function signMesh(signs: SignQuad[]): THREE.Mesh | undefined {
  if (!signs.length) return undefined;
  const W = 256, H = 40;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H * signs.length;
  const g = cv.getContext('2d')!;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  signs.forEach((s, i) => {
    const y = i * H;
    g.fillStyle = '#' + s.bg.toString(16).padStart(6, '0');
    g.fillRect(0, y, W, H);
    const light = ((s.bg >> 16) & 255) * 0.3 + ((s.bg >> 8) & 255) * 0.59 + (s.bg & 255) * 0.11 > 150;
    g.fillStyle = light ? '#1c1c22' : '#fffaf0';
    let size = 26;
    g.font = `800 ${size}px system-ui, sans-serif`;
    const w = g.measureText(s.text).width;
    if (w > W - 16) size = Math.max(11, Math.floor((size * (W - 16)) / w));
    g.font = `800 ${size}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(s.text, W / 2, y + H / 2 + 1);
    const v0 = 1 - (y + H) / cv.height, v1 = 1 - y / cv.height;
    const n = pos.length / 3;
    pos.push(...s.pts);
    uv.push(0, v0, 1, v0, 1, v1, 0, v1);
    idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.6, side: THREE.DoubleSide });
  patch(m, 'bld-sign', (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= uNight * 0.9;');
  });
  m.emissiveIntensity = 1;
  const mesh = new THREE.Mesh(geo, m);
  mesh.userData.ownMaterial = true;
  return mesh;
}

/**
 * Props from the kit (propkit.ts): vertex colours, flat shading, the same flattening near the camera,
 * leaves swaying in the wind (attribute fx.x, more towards the top) and lamps glowing at night (fx.y).
 */
export function propMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.88, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    s.uniforms.uCamY = cut.uCamY;
    s.uniforms.uSq = cut.uSq;
    s.uniforms.uTime = cut.uTime;
    s.uniforms.uNight = cut.uNight;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uCamY;\nuniform vec2 uSq;\nuniform float uTime;\nattribute vec2 fx;\nvarying float vGlow;')
      .replace(
        '#include <begin_vertex>',
        `${SQUASH}
vGlow = fx.y;
if (fx.x > 0.0) {
  float ph = transformed.x * 0.21 + transformed.z * 0.17;
  float gust = 0.75 + 0.25 * sin(uTime * 0.31 + transformed.x * 0.013);
  transformed.x += sin(uTime * 1.3 + ph) * fx.x * 0.2 * gust;
  transformed.z += cos(uTime * 1.07 + ph * 1.3) * fx.x * 0.14 * gust;
}`,
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;\nvarying float vGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * vGlow * (0.18 + uNight * 1.6);');
  };
  m.customProgramCacheKey = () => 'props';
  return m;
}

/**
 * Interiors (phase 9): like the props (vertex colours, flat shading, screens and lamps glowing at
 * night through attribute fx.y), plus the room's own light: `room` is added in proportion to each
 * surface's colour, so a lit interior stays readable at night where no real lamp reaches.
 */
export function interiorMaterial(room: { value: THREE.Color }): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    s.uniforms.uNight = cut.uNight;
    s.uniforms.uRoom = room;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 fx;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = fx.y;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;\nuniform vec3 uRoom;\nvarying float vGlow;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * (vGlow * (0.2 + uNight * 0.55) + uRoom);',
      );
  };
  m.customProgramCacheKey = () => 'interior';
  return m;
}
