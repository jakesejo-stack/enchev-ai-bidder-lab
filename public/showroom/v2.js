import * as THREE from './lib/three.module.js';
import { OrbitControls } from './lib/addons/controls/OrbitControls.js';
import { GLTFLoader } from './lib/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from './lib/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from './lib/addons/environments/RoomEnvironment.js';

// Model paths tried in order (put your file in ./models/)
const MODEL_URLS = [];
const CAR_LENGTH = 4.5; // metres, every model is scaled to this

/* ---------- renderer / scene ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.fog = new THREE.Fog(0xffffff, 14, 34);

const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.05, 300);
camera.position.set(5.6, 1.7, 6.6);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 0.6, 0);
controls.minDistance = 3;
controls.maxDistance = 14;
controls.maxPolarAngle = Math.PI * 0.495;
controls.autoRotateSpeed = 0.7;

/* ---------- day / night palettes ---------- */
const C = h => new THREE.Color(h);
const DAY   = { top: C('#8fbbe8'), horizon: C('#eef1f4'), bottom: C('#d6dade'), ground: C('#c9cdd2') };
const NIGHT = { top: C('#01030a'), horizon: C('#101a2e'), bottom: C('#04060b'), ground: C('#0b0d12') };
const mix = (a, b, t) => a + (b - a) * t;

/* ---------- sky ---------- */
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(120, 48, 24),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: DAY.top.clone() }, horizon: { value: DAY.horizon.clone() }, bottom: { value: DAY.bottom.clone() } },
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 bottom; varying vec3 vP;
      void main(){ float h = normalize(vP).y;
        vec3 c = h > 0.0 ? mix(horizon, top, pow(h, 0.55)) : mix(horizon, bottom, pow(-h, 0.35));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
);
scene.add(sky);

/* ---------- stars ---------- */
const starGeo = new THREE.BufferGeometry();
const sp = [];
for (let i = 0; i < 1800; i++) {
  const u = Math.random() * Math.PI * 2, v = Math.random() * 0.9 + 0.08;
  const r = 100;
  sp.push(r * Math.cos(u) * Math.sqrt(1 - v * v), r * v, r * Math.sin(u) * Math.sqrt(1 - v * v));
}
starGeo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.35, transparent: true, opacity: 0, fog: false, depthWrite: false }));
scene.add(stars);

/* ---------- ground + contact shadow ---------- */
const ground = new THREE.Mesh(new THREE.CircleGeometry(60, 96), new THREE.MeshStandardMaterial({ color: DAY.ground.clone(), roughness: 0.85, metalness: 0 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

function radialTexture(stops) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  stops.forEach(([o, col]) => gr.addColorStop(o, col));
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
  map: radialTexture([[0, 'rgba(0,0,0,1)'], [0.55, 'rgba(0,0,0,.6)'], [1, 'rgba(0,0,0,0)']]),
  transparent: true, depthWrite: false, opacity: 0.5
}));
blob.rotation.x = -Math.PI / 2; blob.position.y = 0.003;
scene.add(blob);

/* ---------- lights ---------- */
const hemi = new THREE.HemisphereLight(0xffffff, 0x8d8f94, 1.2);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff4e5, 3);
sun.position.set(5, 9, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 30 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
scene.add(sun);
const moon = new THREE.DirectionalLight(0x8fb0ff, 0);
moon.position.set(-6, 7, -8);
scene.add(moon);

/* car root holds the model + its lamps, so "flip" rotates everything */
const carRoot = new THREE.Group();
scene.add(carRoot);
const lampRig = new THREE.Group();
carRoot.add(lampRig);

const glowTex = radialTexture([[0, 'rgba(255,255,255,1)'], [0.2, 'rgba(255,255,255,.7)'], [1, 'rgba(255,255,255,0)']]);
let heads = [], tails = [], glows = [], lampMats = [];

function buildLampRig(box) {
  lampRig.clear(); heads = []; tails = []; glows = [];
  const w = box.max.x - box.min.x, h = box.max.y - box.min.y;
  const fz = box.max.z, rz = box.min.z;
  for (const s of [-1, 1]) {
    const x = s * w * 0.32, y = box.min.y + h * 0.42;
    const spot = new THREE.SpotLight(0xf4f7ff, 0, 40, 0.5, 0.65, 2);
    spot.position.set(x, y, fz - 0.05);
    spot.target.position.set(x * 1.6, 0, fz + 9);
    lampRig.add(spot, spot.target); heads.push(spot);

    const red = new THREE.PointLight(0xff1a1a, 0, 4, 2);
    red.position.set(s * w * 0.36, box.min.y + h * 0.55, rz - 0.15);
    lampRig.add(red); tails.push(red);

    const gF = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xeef3ff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    gF.position.set(x, y, fz + 0.02); gF.scale.setScalar(0.55);
    const gR = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xff2020, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    gR.position.set(s * w * 0.36, box.min.y + h * 0.55, rz - 0.02); gR.scale.setScalar(0.4);
    lampRig.add(gF, gR); glows.push(gF, gR);
  }
  blob.scale.set(w * 1.35, (fz - rz) * 1.15, 1);
}

/* ---------- demo car (used until a .glb is loaded) ---------- */
function makeDemoCar() {
  const g = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ name: 'paint', color: 0xb5121b, metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.05 });
  const s = new THREE.Shape();
  s.moveTo(-2.2, 0.32); s.lineTo(-2.26, 0.74);
  s.quadraticCurveTo(-2.1, 1.0, -1.5, 1.05);
  s.quadraticCurveTo(-0.6, 1.33, -0.1, 1.3);
  s.quadraticCurveTo(0.5, 1.26, 0.95, 0.93);
  s.lineTo(2.05, 0.73); s.quadraticCurveTo(2.26, 0.69, 2.26, 0.5);
  s.lineTo(2.2, 0.32); s.lineTo(-2.2, 0.32);
  const bodyGeo = new THREE.ExtrudeGeometry(s, { depth: 1.66, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.1, bevelSegments: 5, curveSegments: 32 });
  bodyGeo.rotateY(-Math.PI / 2); bodyGeo.translate(0.83, 0, 0);
  g.add(new THREE.Mesh(bodyGeo, paint));

  const gs = new THREE.Shape();
  gs.moveTo(-1.38, 0.95); gs.quadraticCurveTo(-0.6, 1.25, -0.1, 1.23);
  gs.quadraticCurveTo(0.42, 1.19, 0.84, 0.95); gs.lineTo(-1.38, 0.95);
  const glassGeo = new THREE.ExtrudeGeometry(gs, { depth: 1.9, bevelEnabled: false, curveSegments: 24 });
  glassGeo.rotateY(-Math.PI / 2); glassGeo.translate(0.95, 0, 0);
  g.add(new THREE.Mesh(glassGeo, new THREE.MeshPhysicalMaterial({ color: 0x0b0f14, metalness: 0.2, roughness: 0.05, clearcoat: 1 })));

  const tire = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
  const rim = new THREE.MeshStandardMaterial({ color: 0xcfd3d8, metalness: 1, roughness: 0.25 });
  for (const x of [-0.9, 0.9]) for (const z of [-1.35, 1.38]) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.3, 40), tire);
    t.rotation.z = Math.PI / 2; t.position.set(x, 0.36, z);
    const r = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.31, 24), rim);
    r.rotation.z = Math.PI / 2; r.position.copy(t.position);
    g.add(t, r);
  }
  const headMat = new THREE.MeshStandardMaterial({ color: 0xdde3ea, roughness: 0.1, metalness: 0.3, emissive: 0x000000 });
  for (const x of [-0.62, 0.62]) {
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.14, 24, 16), headMat);
    l.scale.set(1, 0.75, 0.55); l.position.set(x, 0.74, 2.12); l.name = 'headlight'; g.add(l);
  }
  const tl = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.06, 0.05), new THREE.MeshStandardMaterial({ color: 0x400000, roughness: 0.3, emissive: 0x000000 }));
  tl.position.set(0, 0.84, -2.27); tl.name = 'taillight'; g.add(tl);
  g.name = 'Demo 911-style';
  return g;
}

/* ---------- model handling ---------- */
let model = null;
const statusEl = document.getElementById('status');
let statusTimer;
function status(msg, keep) {
  statusEl.textContent = msg; statusEl.classList.remove('hide');
  clearTimeout(statusTimer);
  if (!keep) statusTimer = setTimeout(() => statusEl.classList.add('hide'), 5000);
}

const LAMP_RE = /light|lamp|led|drl|scheinwerfer|leuchte|фар|стоп/i;
function setModel(obj, label) {
  if (model) carRoot.remove(model);
  model = obj;
  // normalise: length along Z, CAR_LENGTH long, sitting on the ground, centred
  let box = new THREE.Box3().setFromObject(obj);
  let size = box.getSize(new THREE.Vector3());
  if (size.x > size.z * 1.2) { obj.rotation.y -= Math.PI / 2; obj.updateMatrixWorld(true); box.setFromObject(obj); size = box.getSize(new THREE.Vector3()); }
  const k = CAR_LENGTH / Math.max(size.x, size.z);
  obj.scale.multiplyScalar(k); obj.updateMatrixWorld(true);
  box.setFromObject(obj);
  const c = box.getCenter(new THREE.Vector3());
  obj.position.x -= c.x; obj.position.z -= c.z; obj.position.y -= box.min.y;
  obj.updateMatrixWorld(true);
  box.setFromObject(obj);

  lampMats = [];
  obj.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true;
    const names = (o.name || '') + ' ' + [].concat(o.material).map(m => m && m.name || '').join(' ');
    if (LAMP_RE.test(names)) {
      const mats = [].concat(o.material).map(m => { const n = m.clone(); n.emissive = n.emissive || new THREE.Color(); return n; });
      o.material = Array.isArray(o.material) ? mats : mats[0];
      const ctr = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
      const front = /tail|rear|brake|rück|стоп/i.test(names) ? false : /head|front|drl|фар/i.test(names) ? true : ctr.z > 0;
      mats.forEach(m => { if ('emissive' in m) lampMats.push({ m, front }); });
    }
  });
  findPaint(obj);
  carRoot.add(obj);
  buildLampRig(box);
  carRoot.rotation.y = 0;
  document.getElementById('carName').textContent = label;
  setPaint(paintId || 'original', true);
  apply(t);
}

/* ---------- paint ---------- */
const PAINTS = [
  { id: 'original', name: 'Оригинален цвят', hex: null },
  { id: 'guards-red', name: 'Guards Red', hex: '#b5121b' },
  { id: 'shark-blue', name: 'Shark Blue', hex: '#1f4fa8' },
  { id: 'python-green', name: 'Python Green', hex: '#3f9a3a' },
  { id: 'lava-orange', name: 'Lava Orange', hex: '#e0541a' },
  { id: 'gt-silver', name: 'GT Silver', hex: '#a9adb2' },
  { id: 'carrara-white', name: 'Carrara White', hex: '#eceae4' },
  { id: 'jet-black', name: 'Jet Black', hex: '#121316' }
];
const PAINT_RE = /paint|body|lack|karosser|exterior|shell|кузов|боя/i;
const NOT_PAINT_RE = /glass|window|tire|tyre|rubber|rim|wheel|chrome|interior|seat|light|lamp/i;
let paintMats = [], paintBaked = false, paintId = null, paintAnim = null;
function findPaint(obj) {
  paintMats = []; paintBaked = false;
  const seen = new Set();
  obj.traverse(o => {
    if (!o.isMesh) return;
    [].concat(o.material).forEach(m => {
      if (!m || seen.has(m)) return;
      const n = (m.name || '') + ' ' + (o.name || '');
      if (PAINT_RE.test(n) && !NOT_PAINT_RE.test(n)) { seen.add(m); paintMats.push(m); }
    });
  });
  if (!paintMats.length) {
    // fallback: material of the biggest mesh (e.g. a single baked scan mesh)
    let best = null, bestV = 0;
    obj.traverse(o => {
      if (!o.isMesh) return;
      const s = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
      const v = s.x * s.y * s.z;
      if (v > bestV) { bestV = v; best = o; }
    });
    if (best) {
      const m = [].concat(best.material)[0];
      if (m && m.color) { paintMats.push(m); paintBaked = !!m.map; }
    }
  }
  paintMats.forEach(m => { m.userData.orig = m.color.clone(); });
}
function setPaint(id, instant) {
  const p = PAINTS.find(x => x.id === id) || PAINTS[0];
  paintId = p.id;
  document.querySelectorAll('.sw').forEach(b => b.classList.toggle('on', b.dataset.id === p.id));
  const label = document.getElementById('paintName');
  label.textContent = p.name + (paintBaked && p.hex ? ' (тониране върху текстура)' : '');
  if (!instant) label.classList.add('show'); clearTimeout(label._t); label._t = setTimeout(() => label.classList.remove('show'), 1800);
  paintAnim = paintMats.map(m => {
    let to = p.hex ? new THREE.Color(p.hex) : m.userData.orig.clone();
    if (paintBaked && p.hex) to.lerp(new THREE.Color(1, 1, 1), 0.35); // keep scan detail visible
    return { m, from: m.color.clone(), to };
  });
  paintAnim.k = instant ? 1 : 0;
  if (instant) paintAnim.forEach(a => a.m.color.copy(a.to));
  updateHash();
}
const paintsEl = document.getElementById('paints');
PAINTS.forEach(p => {
  const b = document.createElement('button');
  b.className = 'sw'; b.dataset.id = p.id; b.title = p.name;
  b.style.background = p.hex || 'conic-gradient(#b5121b,#1f4fa8,#3f9a3a,#e0541a,#b5121b)';
  b.onclick = () => setPaint(p.id);
  paintsEl.appendChild(b);
});

/* ---------- lot card (demo) ---------- */
let bid = 184500, bids = 23;
const lotEnd = Date.now() + (2 * 3600 + 14 * 60) * 1000;
const fmt = n => '€ ' + n.toLocaleString('bg-BG').replace(/ |,/g, ' ');
function tickLot() {
  const s = Math.max(0, Math.round((lotEnd - Date.now()) / 1000));
  document.getElementById('lotTime').textContent =
    `${Math.floor(s / 3600)}ч ${String(Math.floor(s / 60) % 60).padStart(2, '0')}м ${String(s % 60).padStart(2, '0')}с`;
}
setInterval(tickLot, 1000); tickLot();
document.getElementById('lotBtn').onclick = e => {
  e.preventDefault();
  bid += 500; bids += 1;
  const el = document.getElementById('lotBid');
  el.textContent = fmt(bid); document.getElementById('lotBids').textContent = bids;
  el.animate([{ color: '#4ade80', transform: 'scale(1.08)' }, { color: '', transform: 'none' }], { duration: 700, easing: 'ease-out' });
};
document.getElementById('lotBid').textContent = fmt(bid);

const gltf = new GLTFLoader();
const draco = new DRACOLoader();


async function loadUrl(url, label) {
  const g = await gltf.loadAsync(url, e => { if (e.total) status(`Зареждане ${label}… ${Math.round(e.loaded / e.total * 100)}%`, true); });
  setModel(g.scene, label);
  status(`Зареден: ${label}`);
}

async function boot() {
  setModel(makeDemoCar(), 'Демо кола');
  if (location.protocol === 'file:') {
    status('Отвори през start.bat (localhost), за да се зареди models/gt3-web.glb. Или натисни „Зареди .glb“.', true);
    return;
  }
  for (const url of MODEL_URLS) {
    try { await loadUrl(url, url.split('/').pop()); return; } catch (e) { /* try next */ }
  }
  status('Демо кола. Вашият GT3 е във v3.', true);
}

/* ---------- day / night ---------- */
const hashParams = new URLSearchParams(location.hash.slice(1).replace(/^(day|night)&?/, (m, a) => 'mode=' + a + '&'));
let t = hashParams.get('mode') === 'night' ? 1 : 0, target = t;
let lampMode = 'auto';            // auto = on at night, on, off
let lamp = t ? 1 : 0;             // animated 0..1
const lampTarget = () => lampMode === 'on' ? 1 : lampMode === 'off' ? 0 : target;
paintId = hashParams.get('color');
function updateHash() {
  let h = target ? 'night' : 'day';
  if (paintId && paintId !== 'original') h += '&color=' + paintId;
  try { history.replaceState(null, '', '#' + h); } catch (e) {}
}
function apply(t) {
  const u = sky.material.uniforms;
  u.top.value.lerpColors(DAY.top, NIGHT.top, t);
  u.horizon.value.lerpColors(DAY.horizon, NIGHT.horizon, t);
  u.bottom.value.lerpColors(DAY.bottom, NIGHT.bottom, t);
  scene.fog.color.copy(u.horizon.value);
  ground.material.color.lerpColors(DAY.ground, NIGHT.ground, t);
  ground.material.roughness = mix(0.85, 0.28, t);
  ground.material.metalness = mix(0, 0.35, t);
  hemi.intensity = mix(1.2, 0.04, t);
  sun.intensity = mix(3, 0, t);
  moon.intensity = mix(0, 0.9, t);
  scene.environmentIntensity = mix(1, 0.16, t);
  renderer.toneMappingExposure = mix(1, 1.15, t);
  const e = lamp;
  heads.forEach(l => l.intensity = mix(60, 160, t) * e);
  tails.forEach(l => l.intensity = mix(0.8, 2.5, t) * e);
  glows.forEach(s => s.material.opacity = mix(0.45, 0.95, t) * e);
  lampMats.forEach(({ m, front }) => { m.emissive.set(front ? 0xeef3ff : 0xff1010); m.emissiveIntensity = front ? mix(0.05, 4, e) : mix(0.1, 3, e); });
  stars.material.opacity = Math.max(0, t * 1.2 - 0.2);
  blob.material.opacity = mix(0.45, 0.85, t);
  document.body.classList.toggle('day', t < 0.5);
}
function setMode(night) {
  target = night ? 1 : 0;
  const tg = document.getElementById('toggle');
  tg.classList.toggle('night', night);
  document.getElementById('btnDay').setAttribute('aria-pressed', !night);
  document.getElementById('btnNight').setAttribute('aria-pressed', night);
  updateHash();
}
const LAMP_LABEL = { auto: 'Фарове: авто', on: 'Фарове: вкл', off: 'Фарове: изкл' };
const btnLights = document.getElementById('btnLights');
btnLights.textContent = LAMP_LABEL.auto;
btnLights.onclick = () => {
  lampMode = { auto: 'on', on: 'off', off: 'auto' }[lampMode];
  btnLights.textContent = LAMP_LABEL[lampMode];
  btnLights.classList.toggle('on', lampMode !== 'auto');
};
addEventListener('keydown', e => { if (e.key === 'l' || e.key === 'L') btnLights.click(); });
document.getElementById('btnDay').onclick = () => setMode(false);
document.getElementById('btnNight').onclick = () => setMode(true);
addEventListener('keydown', e => { if (e.key === 'n' || e.key === 'N') setMode(target === 0); });
setMode(t === 1);

/* ---------- camera views ---------- */
const VIEWS = {
  threeq: [5.6, 1.7, 6.6], front: [0, 1.15, 7.4], side: [8, 1.0, 0.01],
  rear: [0, 1.3, -7.4], top: [0.01, 9.5, 0.6]
};
let fly = null;
function flyTo(name) {
  const p = VIEWS[name];
  fly = { from: camera.position.clone(), to: new THREE.Vector3(...p).applyAxisAngle(new THREE.Vector3(0, 1, 0), carRoot.rotation.y), t: 0 };
  document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === name));
}
document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => flyTo(b.dataset.view));
controls.addEventListener('start', () => { fly = null; document.querySelectorAll('[data-view]').forEach(b => b.classList.remove('on')); });

document.getElementById('btnSpin').onclick = e => { controls.autoRotate = !controls.autoRotate; e.currentTarget.classList.toggle('on', controls.autoRotate); };
document.getElementById('btnFlip').onclick = () => { carRoot.rotation.y += Math.PI; };

/* ---------- load your own file ---------- */
async function loadFile(file) {
  const url = URL.createObjectURL(file);
  try { await loadUrl(url, file.name); } catch (e) { status('Неуспешно зареждане: ' + (e.message || e), true); }
  finally { URL.revokeObjectURL(url); }
}
document.getElementById('file').onchange = e => e.target.files[0] && loadFile(e.target.files[0]);
const drop = document.getElementById('drop');
addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('show'); });
addEventListener('dragleave', e => { if (e.target === drop || e.clientX <= 0) drop.classList.remove('show'); });
addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('show'); const f = e.dataTransfer.files[0]; if (f) loadFile(f); });

/* ---------- screenshot ---------- */
const shot = document.getElementById('shot'), shotImg = shot.querySelector('img');
document.getElementById('btnShot').onclick = () => {
  renderer.render(scene, camera);
  const a = document.createElement('a');
  a.href = renderer.domElement.toDataURL('image/png');
  a.download = `enchev-${target ? 'night' : 'day'}.png`;
  try { a.click(); } catch (e) {}
  shotImg.src = a.href; shot.classList.add('show');
};
document.getElementById('shotClose').onclick = () => shot.classList.remove('show');

/* ---------- loop ---------- */
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  const lt = lampTarget();
  if (Math.abs(target - t) > 0.0005 || Math.abs(lt - lamp) > 0.001) {
    t += (target - t) * Math.min(1, dt * 2.8);
    lamp += (lt - lamp) * Math.min(1, dt * (lt > lamp ? 6 : 4));
    apply(t);
  }
  if (paintAnim && paintAnim.k < 1) {
    paintAnim.k = Math.min(1, paintAnim.k + dt / 0.6);
    const k = 1 - (1 - paintAnim.k) ** 3;
    paintAnim.forEach(a => a.m.color.lerpColors(a.from, a.to, k));
  }
  if (fly) {
    fly.t = Math.min(1, fly.t + dt / 1.1);
    const k = fly.t < 0.5 ? 4 * fly.t ** 3 : 1 - (-2 * fly.t + 2) ** 3 / 2;
    camera.position.lerpVectors(fly.from, fly.to, k);
    controls.target.lerp(new THREE.Vector3(0, 0.6, 0), k);
    if (fly.t >= 1) fly = null;
  }
  controls.update();
  renderer.render(scene, camera);
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

boot();
