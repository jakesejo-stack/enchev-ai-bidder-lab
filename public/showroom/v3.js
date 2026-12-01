import * as THREE from './lib/three.module.js';
import { OrbitControls } from './lib/addons/controls/OrbitControls.js';
import { GLTFLoader } from './lib/addons/loaders/GLTFLoader.js';
import { HDRLoader } from './lib/addons/loaders/HDRLoader.js';  // used only for raw .hdr files
import { GroundedSkybox } from './lib/addons/objects/GroundedSkybox.js';

const MODELS = ['./models/gt3-web.glb'];   // first one that loads wins
const CAR_LENGTH = 4.57;                       // 911 GT3 (992) length in metres
const SCENES = [                               // real HDRIs (Poly Haven, CC0, via three.js repo)
  { id: 'city',   name: 'Град',        file: './hdr/pedestrian_overpass_1k.png', h: 15, r: 100, exp: 1.0 },
  { id: 'square', name: 'Площад',      file: './hdr/san_giuseppe_bridge_2k.png', h: 14, r: 90,  exp: 0.95 },
  { id: 'quarry', name: 'Кариера',     file: './hdr/quarry_01_1k.png',           h: 15, r: 100, exp: 0.9 },
  { id: 'sunset', name: 'Залез',       file: './hdr/venice_sunset_1k.png',       h: 15, r: 100, exp: 1.1 }
];
const NIGHT = { name: 'Нощ', file: './hdr/moonless_golf_1k.png', h: 15, r: 100 };
const PAINT_REF = new THREE.Vector3(0.0161, 0.1535, 0.6024); // average linear colour of the scan's original blue paint

/* ---------- renderer ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);

const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.05, 500);
camera.position.set(5.6, 1.45, 6.6);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 0.55, 0);
controls.minDistance = 3.2;
controls.maxDistance = 13;
controls.maxPolarAngle = Math.PI * 0.485;
controls.autoRotateSpeed = 0.7;
controls.enablePan = false;

/* ---------- helpers ---------- */
const mix = (a, b, t) => a + (b - a) * t;
const statusEl = document.getElementById('status');
let stT;
function status(msg, keep) { statusEl.textContent = msg; statusEl.classList.remove('hide'); clearTimeout(stT); if (!keep) stT = setTimeout(() => statusEl.classList.add('hide'), 4000); }
function radialTexture(stops, w = 256, h = 256) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'), gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.min(w, h) / 2);
  stops.forEach(([o, col]) => gr.addColorStop(o, col)); g.fillStyle = gr; g.fillRect(0, 0, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/* ---------- loading with progress ---------- */
const fill = document.getElementById('fill'), loadTxt = document.getElementById('loadTxt');
const progress = {};
function prog(key, e) { if (e && e.total) progress[key] = e.loaded / e.total; const v = Object.values(progress); fill.style.width = (v.reduce((a, b) => a + b, 0) / 3 * 100).toFixed(0) + '%'; }
const hdrLoader = new HDRLoader();
const envCache = {};
async function fetchBytes(url, onProg) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(url + ' → ' + res.status);
  const total = +res.headers.get('content-length') || 0;
  if (!res.body || !total) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onProg && onProg({ loaded: got, total }); }
  const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
// HDR stored losslessly as PNG: top half = RGB mantissas, bottom half = shared exponent (RGBE)
async function loadRGBEPng(url, onProg) {
  const bytes = await fetchBytes(url, onProg);
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const W = bmp.width, H = bmp.height / 2;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H * 2;
  const ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.drawImage(bmp, 0, 0);
  const d = ctx.getImageData(0, 0, W, H * 2).data, n = W * H, out = new Uint16Array(n * 4), toH = THREE.DataUtils.toHalfFloat;
  const one = toH(1);
  for (let i = 0; i < n; i++) {
    const e = d[(n + i) * 4], f = e ? Math.pow(2, e - 128) / 255 : 0, j = i * 4, cl = v => toH(Math.min(v, 65000));
    out[j] = cl(d[j] * f); out[j + 1] = cl(d[j + 1] * f); out[j + 2] = cl(d[j + 2] * f); out[j + 3] = one;
  }
  const tex = new THREE.DataTexture(out, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.colorSpace = THREE.LinearSRGBColorSpace; tex.flipY = true;
  tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.needsUpdate = true;
  return tex;
}
async function loadEnv(def, key) {
  if (envCache[def.file]) return envCache[def.file];
  const onP = e => key && prog(key, e);
  const tex = def.file.endsWith('.png') ? await loadRGBEPng(def.file, onP) : await hdrLoader.loadAsync(def.file, onP);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  const env = pmrem.fromEquirectangular(tex).texture;
  const sky = new GroundedSkybox(tex, def.h, def.r);
  sky.position.y = def.h - 0.005;
  sky.material.transparent = true; sky.material.depthWrite = false; sky.material.fog = false;
  sky.renderOrder = -10;
  return (envCache[def.file] = { tex, env, sky });
}

/* ---------- ground: shadow catcher + contact shadow + headlight pools ---------- */
const shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.ShadowMaterial({ opacity: 0.45 }));
shadowCatcher.rotation.x = -Math.PI / 2; shadowCatcher.position.y = 0.002; shadowCatcher.receiveShadow = true;
scene.add(shadowCatcher);
const blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
  map: radialTexture([[0, 'rgba(0,0,0,.95)'], [0.5, 'rgba(0,0,0,.6)'], [1, 'rgba(0,0,0,0)']]), transparent: true, depthWrite: false }));
blob.rotation.x = -Math.PI / 2; blob.position.y = 0.004; blob.renderOrder = 1;
scene.add(blob);

const sun = new THREE.DirectionalLight(0xfff2e0, 2.2);
sun.position.set(4, 10, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 25 });
sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.03; sun.shadow.radius = 4;
scene.add(sun);
const nightKey = new THREE.DirectionalLight(0xa9c0ff, 0);   // soft cool "street light" so the body reads at night
nightKey.position.set(-5, 8, 4);
scene.add(nightKey);

const carRoot = new THREE.Group(); scene.add(carRoot);
const lampRig = new THREE.Group(); carRoot.add(lampRig);
const glowTex = radialTexture([[0, 'rgba(255,255,255,1)'], [0.18, 'rgba(255,255,255,.75)'], [1, 'rgba(255,255,255,0)']]);
const poolTex = radialTexture([[0, 'rgba(255,255,255,.9)'], [0.45, 'rgba(255,255,255,.35)'], [1, 'rgba(255,255,255,0)']]);
let lampSprites = [], pools = [], headSpots = [];

function buildLamps(box) {
  lampRig.clear(); lampSprites = []; pools = []; headSpots = [];
  const w = box.max.x - box.min.x, h = box.max.y - box.min.y, fz = box.max.z, rz = box.min.z;
  const add = (color, x, y, z, sx, sy, k) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    s.position.set(x, y, z); s.scale.set(sx, sy, 1); s.userData.k = k; lampRig.add(s); lampSprites.push(s);
  };
  for (const sd of [-1, 1]) {
    add(0xf2f6ff, sd * w * 0.36, box.min.y + h * 0.5, fz - 0.3, 0.38, 0.3, 0.8);     // headlights
    add(0xffffff, sd * w * 0.36, box.min.y + h * 0.5, fz - 0.27, 0.12, 0.1, 1.2);   // hot core
    const spot = new THREE.SpotLight(0xf2f6ff, 0, 30, 0.55, 0.7, 2);
    spot.position.set(sd * w * 0.36, box.min.y + h * 0.5, fz - 0.1);
    spot.target.position.set(sd * w * 0.7, 0, fz + 8);
    lampRig.add(spot, spot.target); headSpots.push(spot);
  }
  const barTex = radialTexture([[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,.55)'], [1, 'rgba(255,255,255,0)']], 512, 64);
  const bar = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.86, 0.09), new THREE.MeshBasicMaterial({ map: barTex, color: 0xff1a1a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
  bar.position.set(0, box.min.y + h * 0.66, rz + 0.06); bar.userData.k = 1; lampRig.add(bar); lampSprites.push(bar);   // 992 full-width tail light bar
  for (const sd of [-1, 1]) add(0xff2020, sd * w * 0.4, box.min.y + h * 0.66, rz + 0.08, 0.22, 0.14, 0.9);
  // light pools on the ground in front of the car
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: poolTex, color: 0xdfe8ff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  pool.rotation.x = -Math.PI / 2; pool.scale.set(w * 1.9, 7.5, 1); pool.position.set(0, 0.006, fz + 3.6); lampRig.add(pool); pools.push(pool);
  const redPool = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: poolTex, color: 0xff2a2a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  redPool.rotation.x = -Math.PI / 2; redPool.scale.set(w * 1.4, 1.8, 1); redPool.position.set(0, 0.006, rz - 0.8); lampRig.add(redPool); pools.push(redPool);
  blob.scale.set(w * 1.25, (fz - rz) * 1.08, 1);
}

/* ---------- paint: recolour only the paint pixels of the scan, keep reflections & detail ---------- */
const paintU = { uPaint: { value: new THREE.Color(0x1f4fa8) }, uPaintAmt: { value: 0 }, uRef: { value: PAINT_REF } };
function patchPaint(mat) {
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, paintU);
    sh.fragmentShader = 'uniform vec3 uPaint; uniform float uPaintAmt; uniform vec3 uRef;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      {
        vec3 c = diffuseColor.rgb;
        float mx = max(max(c.r, c.g), c.b), mn = min(min(c.r, c.g), c.b);
        float sat = (mx - mn) / max(mx, 1e-4);
        float m = smoothstep(0.35, 0.6, sat) * smoothstep(1.2, 1.8, c.b / max(c.r, 0.003)) * smoothstep(1.05, 1.4, c.b / max(c.g, 0.003));
        float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
        float refLum = dot(uRef, vec3(0.2126, 0.7152, 0.0722));
        vec3 rep = uPaint * clamp(lum / refLum, 0.0, 3.0);
        diffuseColor.rgb = mix(c, rep, m * uPaintAmt);
      }`);
  };
  mat.customProgramCacheKey = () => 'enchevPaint';
  mat.needsUpdate = true;
}
const PAINTS = [
  { id: 'original', name: 'Оригинален (Shark Blue)', hex: null },
  { id: 'guards-red', name: 'Guards Red', hex: '#a80d14' },
  { id: 'python-green', name: 'Python Green', hex: '#2f8a2c' },
  { id: 'lava-orange', name: 'Lava Orange', hex: '#d9480f' },
  { id: 'racing-yellow', name: 'Racing Yellow', hex: '#e8b400' },
  { id: 'gt-silver', name: 'GT Silver', hex: '#9da1a6' },
  { id: 'carrara-white', name: 'Carrara White', hex: '#e4e2dc' },
  { id: 'jet-black', name: 'Jet Black', hex: '#0e0f12' }
];
let paintId = 'original', paintAnim = null;
function setPaint(id, instant) {
  const p = PAINTS.find(x => x.id === id) || PAINTS[0]; paintId = p.id;
  document.querySelectorAll('.sw').forEach(b => b.classList.toggle('on', b.dataset.id === p.id));
  const toAmt = p.hex ? 1 : 0, toCol = p.hex ? new THREE.Color(p.hex) : paintU.uPaint.value.clone();
  // fade through the colour: amount and colour blend together
  paintAnim = { k: instant ? 1 : 0, fromAmt: paintU.uPaintAmt.value, toAmt, fromCol: paintU.uPaint.value.clone(), toCol };
  if (paintU.uPaintAmt.value === 0) paintAnim.fromCol = toCol.clone();
  if (instant) { paintU.uPaintAmt.value = toAmt; paintU.uPaint.value.copy(toCol); }
  if (!instant) { const l = document.getElementById('paintName'); l.textContent = p.name; l.classList.add('show'); clearTimeout(l._t); l._t = setTimeout(() => l.classList.remove('show'), 1800); }
}
const paintsEl = document.getElementById('paints');
PAINTS.forEach(p => {
  const b = document.createElement('button'); b.className = 'sw'; b.dataset.id = p.id; b.title = p.name;
  b.style.background = p.hex || '#1f5fbf'; b.onclick = () => setPaint(p.id); paintsEl.appendChild(b);
});

/* ---------- model ---------- */
let model = null;
function robustBox(obj) {
  const xs = [], ys = [], zs = [], v = new THREE.Vector3();
  obj.updateMatrixWorld(true);
  obj.traverse(o => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position, step = Math.max(1, Math.floor(pos.count / 40000));
    for (let i = 0; i < pos.count; i += step) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); xs.push(v.x); ys.push(v.y); zs.push(v.z); }
  });
  const q = (a, p) => { a.sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.max(0, Math.round(p * (a.length - 1))))]; };
  return new THREE.Box3(new THREE.Vector3(q(xs, 0.004), q(ys, 0.002), q(zs, 0.004)), new THREE.Vector3(q(xs, 0.996), q(ys, 0.998), q(zs, 0.996)));
}
function setModel(obj, label) {
  if (model) carRoot.remove(model);
  model = obj;
  let box = robustBox(obj), size = box.getSize(new THREE.Vector3());
  if (size.x > size.z * 1.2) { obj.rotation.y += Math.PI / 2; box = robustBox(obj); size = box.getSize(new THREE.Vector3()); }
  obj.scale.multiplyScalar(CAR_LENGTH / Math.max(size.x, size.z));
  box = robustBox(obj); const c = box.getCenter(new THREE.Vector3());
  obj.position.x -= c.x; obj.position.z -= c.z; obj.position.y -= box.min.y;
  box = robustBox(obj);
  obj.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; [].concat(o.material).forEach(m => m && m.map && patchPaint(m)); } });
  carRoot.add(obj); carRoot.rotation.y = 0;
  buildLamps(box);
  document.getElementById('carName').textContent = label;
  setPaint(paintId, true);
  apply();
}
const gltf = new GLTFLoader();

/* ---------- day / night + locations ---------- */
let dayDef = SCENES[0], day = null, night = null;
let t = 0, target = 0, lampMode = 'auto', lamp = 0;
const lampTarget = () => lampMode === 'on' ? 1 : lampMode === 'off' ? 0 : target;
function apply() {
  if (!day || !night) return;
  day.sky.visible = t < 0.999; night.sky.visible = t > 0.001;
  day.sky.material.opacity = 1; night.sky.material.opacity = t;   // night fades in over day
  night.sky.renderOrder = -9;
  scene.environment = t < 0.5 ? day.env : night.env;
  // exposure dips in the middle so the environment swap is invisible
  const dip = 1 - 0.55 * Math.sin(Math.PI * t);
  renderer.toneMappingExposure = mix(dayDef.exp, 1.25, t) * dip;
  scene.environmentIntensity = t < 0.5 ? 1 : 2.6;
  sun.intensity = 2.2 * (1 - t);
  nightKey.intensity = 0.55 * t;
  shadowCatcher.material.opacity = 0.42 * (1 - t);
  blob.material.opacity = mix(0.55, 0.9, t);
  const e = lamp, n = t;
  lampSprites.forEach(s => s.material.opacity = Math.min(1, e * mix(0.35, 1, n) * s.userData.k));
  pools.forEach(p => p.material.opacity = e * n * 0.55);
  headSpots.forEach(s => s.intensity = e * mix(20, 90, n));
}
function setMode(isNight) {
  target = isNight ? 1 : 0;
  document.getElementById('toggle').classList.toggle('night', isNight);
  document.getElementById('btnDay').setAttribute('aria-pressed', !isNight);
  document.getElementById('btnNight').setAttribute('aria-pressed', isNight);
  try { history.replaceState(null, '', isNight ? '#night' : '#day'); } catch (e) {}
}
document.getElementById('btnDay').onclick = () => setMode(false);
document.getElementById('btnNight').onclick = () => setMode(true);
addEventListener('keydown', e => { if (e.key === 'n' || e.key === 'N') setMode(target === 0); if (e.key === 'l' || e.key === 'L') btnLights.click(); });

const scenesEl = document.getElementById('scenes');
SCENES.forEach(s => {
  const b = document.createElement('button'); b.textContent = s.name; b.dataset.id = s.id;
  b.onclick = async () => {
    status('Зареждане на „' + s.name + '“…', true);
    const d = await loadEnv(s);
    if (day) scene.remove(day.sky);
    dayDef = s; day = d; scene.add(day.sky);
    scenesEl.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    setMode(false); apply(); status(s.name);
  };
  scenesEl.appendChild(b);
});

const LAMP_LABEL = { auto: 'Фарове: авто', on: 'Фарове: вкл', off: 'Фарове: изкл' };
const btnLights = document.getElementById('btnLights');
btnLights.onclick = () => { lampMode = { auto: 'on', on: 'off', off: 'auto' }[lampMode]; btnLights.textContent = LAMP_LABEL[lampMode]; btnLights.classList.toggle('on', lampMode !== 'auto'); };

/* ---------- camera views ---------- */
const VIEWS = { threeq: [5.6, 1.45, 6.6], front: [0.01, 1.0, 7.6], side: [8.2, 0.95, 0.01], rear: [0.01, 1.25, -7.6], top: [0.01, 10, 0.8] };
let fly = null;
const TGT = new THREE.Vector3(0, 0.55, 0);
function flyTo(name, instant) {
  const p = VIEWS[name];
  const to = new THREE.Vector3(...p).applyAxisAngle(new THREE.Vector3(0, 1, 0), carRoot.rotation.y);
  const a = new THREE.Spherical().setFromVector3(camera.position.clone().sub(TGT));
  const b = new THREE.Spherical().setFromVector3(to.clone().sub(TGT));
  let dth = b.theta - a.theta; dth = Math.atan2(Math.sin(dth), Math.cos(dth));
  fly = { a, b, dth, tgt0: controls.target.clone(), t: instant ? 1 : 0 };
  if (instant) { camera.position.copy(to); controls.target.copy(TGT); fly = null; }
  document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === name));
}
document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => flyTo(b.dataset.view));
controls.addEventListener('start', () => { fly = null; document.querySelectorAll('[data-view]').forEach(b => b.classList.remove('on')); });
document.getElementById('btnSpin').onclick = e => { controls.autoRotate = !controls.autoRotate; e.currentTarget.classList.toggle('on', controls.autoRotate); };
document.getElementById('btnFlip').onclick = () => { carRoot.rotation.y += Math.PI; };

/* ---------- other model ---------- */
document.getElementById('file').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  const url = URL.createObjectURL(f);
  try { status('Зареждане на ' + f.name + '…', true); const g = await gltf.loadAsync(url); setModel(g.scene, f.name); status('Зареден: ' + f.name); }
  catch (err) { status('Не може да се отвори: ' + (err.message || err), true); }
  finally { URL.revokeObjectURL(url); }
};

/* ---------- screenshot ---------- */
const shot = document.getElementById('shot');
document.getElementById('btnShot').onclick = () => {
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL('image/png');
  try { const a = document.createElement('a'); a.href = url; a.download = `enchev-gt3-${target ? 'night' : 'day'}.png`; a.click(); } catch (e) {}
  shot.querySelector('img').src = url; shot.classList.add('show');
};
document.getElementById('shotClose').onclick = () => shot.classList.remove('show');

/* ---------- lot card (demo) ---------- */
let bid = 184500, bids = 23;
const lotEnd = Date.now() + (2 * 3600 + 14 * 60) * 1000;
const fmt = n => '€ ' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
function tickLot() { const s = Math.max(0, Math.round((lotEnd - Date.now()) / 1000)); document.getElementById('lotTime').textContent = `${Math.floor(s / 3600)}ч ${String(Math.floor(s / 60) % 60).padStart(2, '0')}м ${String(s % 60).padStart(2, '0')}с`; }
setInterval(tickLot, 1000); tickLot();
document.getElementById('lotBtn').onclick = e => {
  e.preventDefault(); bid += 500; bids += 1;
  const el = document.getElementById('lotBid'); el.textContent = fmt(bid); document.getElementById('lotBids').textContent = bids;
  el.animate([{ color: '#4ade80', transform: 'scale(1.08)' }, { color: '', transform: 'none' }], { duration: 700, easing: 'ease-out' });
};
document.getElementById('lotBid').textContent = fmt(bid);

/* ---------- loop ---------- */
const timer = new THREE.Timer();
function frame() {
  timer.update(); const dt = Math.min(timer.getDelta(), 0.05);
  const lt = lampTarget();
  if (Math.abs(target - t) > 0.0005 || Math.abs(lt - lamp) > 0.001) {
    t += (target - t) * Math.min(1, dt * 2.4); if (Math.abs(target - t) < 0.001) t = target;
    lamp += (lt - lamp) * Math.min(1, dt * (lt > lamp ? 6 : 4));
    apply();
  }
  if (paintAnim && paintAnim.k < 1) {
    paintAnim.k = Math.min(1, paintAnim.k + dt / 0.7);
    const k = 1 - (1 - paintAnim.k) ** 3;
    paintU.uPaintAmt.value = mix(paintAnim.fromAmt, paintAnim.toAmt, k);
    paintU.uPaint.value.lerpColors(paintAnim.fromCol, paintAnim.toCol, k);
  }
  if (fly) {
    fly.t = Math.min(1, fly.t + dt / 1.1);
    const k = fly.t < 0.5 ? 4 * fly.t ** 3 : 1 - (-2 * fly.t + 2) ** 3 / 2;
    const sp = new THREE.Spherical(mix(fly.a.radius, fly.b.radius, k), mix(fly.a.phi, fly.b.phi, k), fly.a.theta + fly.dth * k);
    controls.target.lerpVectors(fly.tgt0, TGT, k);
    camera.position.setFromSpherical(sp).add(controls.target);
    if (fly.t >= 1) fly = null;
  }
  controls.update();
  renderer.render(scene, camera);
}
function fitCamera() {
  camera.aspect = innerWidth / innerHeight;
  camera.fov = camera.aspect < 1 ? 2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(16)) / camera.aspect * 0.68)) : 32;
  camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', fitCamera); fitCamera();

/* ---------- boot ---------- */
(async () => {
  try {
    if (location.protocol === 'file:') throw new Error('Отвори през start.bat (http://localhost:3002), не директно като файл.');
    const loadModel = async () => {
      let last;
      for (const u of MODELS) { try { return await gltf.loadAsync(u, e => prog('model', e)); } catch (e) { last = e; } }
      throw last;
    };
    const [d, n, g] = await Promise.all([loadEnv(SCENES[0], 'day'), loadEnv(NIGHT, 'night'), loadModel()]);
    day = d; night = n;
    scene.add(day.sky, night.sky);
    scenesEl.querySelector('button').classList.add('on');
    setModel(g.scene, 'Porsche 911 GT3 · 3D скан');
    if (location.hash === '#night') { setMode(true); t = 1; lamp = 1; apply(); }
    renderer.setAnimationLoop(frame);
    document.getElementById('loader').classList.add('done');
    window.__ready = true;
  } catch (err) {
    loadTxt.textContent = 'Грешка: ' + (err.message || err);
    console.error(err);
  }
})();
window.__api = { setMode, setPaint, flyTo, get t() { return t; }, set lampMode(v) { lampMode = v; }, jump(v) { t = target = v; lamp = lampTarget(); apply(); } };
