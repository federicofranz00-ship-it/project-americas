/**
 * Low-poly style test (docs/lowpoly-plan.md, phase 1): the test block exported by
 * tools/blender/block.py, drawn by three.js with the game camera (north up, tilted, perspective).
 * Not part of the game.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 1, 3000);

const tex = (url: string) => {
  const t = new THREE.TextureLoader().load(url);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  return t;
};
const material = new THREE.MeshStandardMaterial({
  map: tex('/lowpoly/palette.png'),
  emissiveMap: tex('/lowpoly/palette_emit.png'),
  emissive: 0xffffff,
  emissiveIntensity: 0,
  flatShading: true,
  roughness: 0.85,
  metalness: 0,
  side: THREE.DoubleSide,
});

const groundMaterial = material.clone();
groundMaterial.depthFunc = THREE.AlwaysDepth;
groundMaterial.side = THREE.FrontSide;

// light: the same sun as the Blender renders (from the south-west, 52° up)
const hemi = new THREE.HemisphereLight(0xbcd2ec, 0x6e7a5a, 1.1);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff3df, 2.6);
const az = (220 * Math.PI) / 180, el = (52 * Math.PI) / 180;
const sunDir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.camera.left = sun.shadow.camera.bottom = -110;
sun.shadow.camera.right = sun.shadow.camera.top = 110;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 600;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.05;
scene.add(sun, sun.target);
sun.position.copy(sunDir.clone().multiplyScalar(250));

const lamps: THREE.PointLight[] = [];
let tris = 0;
new GLTFLoader().load('/lowpoly/test-block.glb', (g) => {
  g.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    // The ground is many overlapping flat shapes, like the 2D map's paint layers. Drawn first, in
    // their own order and without the depth test, the later shape always wins: no z-fighting
    // (the flicker phones showed, whose depth buffers are coarser).
    const isGround = m.name === 'ground' || m.parent?.name === 'ground';
    m.material = isGround ? groundMaterial : material;
    if (isGround) m.renderOrder = -10;
    m.castShadow = !isGround;
    m.receiveShadow = true;
    tris += (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3;
  });
  scene.add(g.scene);
});
fetch('/lowpoly/test-block.lights.json')
  .then((r) => r.json())
  .then((L: { lamps: number[][] }) => {
    for (const [x, y, z] of L.lamps) {
      const p = new THREE.PointLight(0xffc880, 0, 26, 1.6);
      p.position.set(x, z, -y);
      scene.add(p);
      lamps.push(p);
    }
  });

// --- the game camera ------------------------------------------------------------------------------
const target = new THREE.Vector3(0, 0, 0);
let tilt = 25, view = 70;
const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
function place() {
  const t = (tilt * Math.PI) / 180;
  const vspan = view / camera.aspect;
  const D = vspan / 2 / Math.tan((camera.fov * Math.PI) / 360);
  camera.position.set(target.x, target.y + D * Math.cos(t), target.z + D * Math.sin(t));
  camera.lookAt(target);
  // a tight near/far range keeps the depth buffer fine where the city is
  camera.near = Math.max(1, D * 0.4);
  camera.far = D * 3 + 200;
  camera.updateProjectionMatrix();
  // keep the sun's shadow box on what is seen
  sun.target.position.copy(target);
  sun.position.copy(target).add(sunDir.clone().multiplyScalar(250));
  $('tiltv').textContent = `${tilt}°`;
  $('zoomv').textContent = `${Math.round(view)} m`;
}
$('tilt').oninput = () => ((tilt = Number($('tilt').value)), place());
$('zoom').oninput = () => ((view = Number($('zoom').value)), place());

function setNight(on: boolean) {
  material.emissiveIntensity = groundMaterial.emissiveIntensity = on ? 1.6 : 0;
  hemi.intensity = on ? 0.18 : 1.1;
  hemi.color.set(on ? 0x5a6a9a : 0xbcd2ec);
  sun.color.set(on ? 0x8fa6ff : 0xfff3df);
  sun.intensity = on ? 0.25 : 2.6;
  for (const p of lamps) p.intensity = on ? 60 : 0;
  scene.background = new THREE.Color(on ? 0x0c1020 : 0x9fb4c8);
}
$('day').onclick = () => setNight(false);
$('night').onclick = () => setNight(true);
setNight(false);

// pan by dragging (one finger or mouse), zoom with the wheel or a pinch, WASD to move
const ptrs = new Map<number, { x: number; y: number }>();
let pinch0 = 0, view0 = view;
renderer.domElement.addEventListener('pointerdown', (e) => {
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  renderer.domElement.setPointerCapture(e.pointerId);
  if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
    view0 = view;
  }
});
renderer.domElement.addEventListener('pointermove', (e) => {
  const p = ptrs.get(e.pointerId);
  if (!p) return;
  if (ptrs.size === 1) {
    const k = view / window.innerWidth;
    target.x -= (e.clientX - p.x) * k;
    target.z -= ((e.clientY - p.y) * k) / Math.cos((tilt * Math.PI) / 180);
    place();
  }
  p.x = e.clientX;
  p.y = e.clientY;
  if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    view = Math.max(20, Math.min(260, (view0 * pinch0) / Math.max(1, d)));
    $('zoom').value = String(Math.round(view));
    place();
  }
});
const up = (e: PointerEvent) => ptrs.delete(e.pointerId);
renderer.domElement.addEventListener('pointerup', up);
renderer.domElement.addEventListener('pointercancel', up);
renderer.domElement.addEventListener('wheel', (e) => {
  view = Math.max(20, Math.min(260, view * Math.exp(e.deltaY * 0.001)));
  $('zoom').value = String(Math.round(view));
  place();
});
const keys = new Set<string>();
addEventListener('keydown', (e) => keys.add(e.key.toLowerCase()));
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  place();
});
camera.aspect = window.innerWidth / window.innerHeight;
camera.updateProjectionMatrix();
place();

let last = performance.now(), acc = 0, frames = 0;
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const sp = view * 0.6 * dt;
  if (keys.size) {
    if (keys.has('w')) target.z -= sp;
    if (keys.has('s')) target.z += sp;
    if (keys.has('a')) target.x -= sp;
    if (keys.has('d')) target.x += sp;
    place();
  }
  renderer.render(scene, camera);
  acc += dt;
  frames++;
  if (acc > 0.5) {
    const info = renderer.info.render;
    (document.getElementById('stats') as HTMLElement).textContent = `${Math.round(frames / acc)} fps · ${info.calls} draw calls · ${Math.round(tris / 1000)}k triangles`;
    acc = 0;
    frames = 0;
  }
});
(window as unknown as { lp: unknown }).lp = { scene, camera, renderer, material, setNight };
