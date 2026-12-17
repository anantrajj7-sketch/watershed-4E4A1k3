'use strict';
/* Realistic 3D animation of the daily pyHELP water balance. Uses three.js and OrbitControls. */
THREE.ColorManagement.legacyMode = false;
const $ = id => document.getElementById(id);
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;
const NC = DATA.cols, NR = DATA.rows, N = NC * NR, RES = DATA.res, F = DATA.fine, FC = NC * F, FR = NR * F;
const VX = 1.5;                                                   // vertical stretch of the terrain
const elev = new Int16Array(bytes(DATA.elev)), inside = new Uint8Array(bytes(DATA.inside));
const unitOf = new Uint8Array(bytes(DATA.unit)), down = new Int32Array(bytes(DATA.down));
const fineZ = Float32Array.from(new Uint16Array(bytes(DATA.fineElev)), v => v * 10 / DATA.fineScale);      // decimetres
const fineBits = new Uint8Array(bytes(DATA.fineIn)), fineIn = k => (fineBits[k >> 3] >> (7 - (k & 7))) & 1;      // drawn ground, from the boundary line
const U = DATA.units.length, ND = DATA.days;
const series = {};
['rain', 'runoff', 'et', 'lateral', 'recharge', 'head'].forEach(k => series[k] = new Uint16Array(bytes(DATA[k])));
const area = DATA.units.map(u => u.area), totalArea = area.reduce((a, b) => a + b, 0);
const value = (k, u, d) => series[k][u * ND + d] / DATA.scale[k];
const mean = { rain: Float32Array.from({ length: ND }, (_, d) => series.rain[d] / DATA.scale.rain) };
['runoff', 'et', 'lateral', 'recharge', 'head'].forEach(k => {
  mean[k] = new Float32Array(ND);
  for (let u = 0; u < U; u++) for (let d = 0; d < ND; d++) mean[k][d] += value(k, u, d) * area[u] / totalArea;
});
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
// smoothed measures of how wet the land is and how much water the channels carry (display only)
const wetness = new Float32Array(ND), channel = new Float32Array(ND);
for (let d = 0, w = 0, q = 0; d < ND; d++) {
  w = w * 0.955 + mean.rain[d] * 0.045; wetness[d] = clamp(w / 6);
  q = q * 0.72 + mean.runoff[d] * 0.8 + mean.lateral[d] * 0.9; channel[d] = clamp(Math.sqrt(q / 3.2));
}

/* process colours are used in the cut-away and "process colours" views */
const PROC = [
  { k: 'rain', label: 'Rain', col: '#bfe3ff', nat: '#cfe4f2' },
  { k: 'runoff', label: 'Surface runoff', col: '#f47230', nat: '#d9f3ff' },
  { k: 'et', label: 'Evapotranspiration', col: '#f2a600', nat: '#ffffff' },
  { k: 'lateral', label: 'Sideways flow in rock', col: '#00d6a4', nat: '#00d6a4' },
  { k: 'recharge', label: 'Deep recharge', col: '#3d8ef0', nat: '#3d8ef0' }
];
const show = { rain: true, runoff: true, et: true, lateral: true, recharge: true };
$('rows').innerHTML = PROC.map(p => `<tr><td><label><input type="checkbox" data-p="${p.k}" checked><span class="sw" id="sw_${p.k}"></span>${p.label}</label></td><td id="t_${p.k}"></td><td id="y_${p.k}"></td></tr>`).join('');
document.querySelectorAll('[data-p]').forEach(c => c.onchange = () => show[c.dataset.p] = c.checked);

/* ---------------------------------------------------------------- renderer, sky, light */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
const SITE = window.SITE || null;                        // set by the website (site/make_site.py): picture tiles, phone or computer
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
if (SITE) renderer.setPixelRatio(SITE.phone ? Math.min(devicePixelRatio, 1.75) : clamp(devicePixelRatio, 1.5, 2));      // drawn finer than the screen for crisp detail
renderer.setSize(innerWidth, innerHeight);
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xb9d2ea, 9000, 30000);
const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 8, 80000);
camera.position.set(3100, 4300, 6700);
const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0, 150);
if (SITE && innerWidth < innerHeight) camera.position.set(-.33, .95, 1).setLength(16500).add(controls.target);      // upright screens look along the valley, so that all of it fits
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.485;
controls.minDistance = 35;
controls.zoomSpeed = 1.7;
controls.maxDistance = 21000;
controls.autoRotateSpeed = 0.3;

const skyUni = { top: { value: new THREE.Color() }, low: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(-.55, .62, .35).normalize() }, clear: { value: 1 } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(45000, 32, 16), new THREE.ShaderMaterial({
  uniforms: skyUni, side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `uniform vec3 top,low,sunDir; uniform float clear; varying vec3 d;
    void main(){ float h = clamp(d.y*1.6+0.12,0.,1.); vec3 c = mix(low, top, pow(h,0.7));
      float s = max(dot(normalize(d),sunDir),0.); c += vec3(1.,.9,.7)*(pow(s,500.)*3.+pow(s,12.)*.18)*clear;
      if(d.y<0.) c = mix(c, low*vec3(.34,.37,.42), clamp(-d.y*2.4,0.,1.));
      gl_FragColor = vec4(c,1.);
      #include <tonemapping_fragment>
      #include <encodings_fragment>
    }`
}));
scene.add(sky);
const hemi = new THREE.HemisphereLight(0xcfe2ff, 0x5a4a38, .62);
const sun = new THREE.DirectionalLight(0xfff0d8, 1.55);
sun.position.copy(skyUni.sunDir.value).multiplyScalar(9000);
sun.castShadow = true;
{ const n = SITE && SITE.phone ? 2048 : SITE && renderer.capabilities.maxTextureSize >= 16384 ? 8192 : 4096; sun.shadow.mapSize.set(n, n); }
Object.assign(sun.shadow.camera, { left: -4800, right: 4800, top: 4800, bottom: -4800, near: 1000, far: 18000 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 6;
scene.add(hemi, sun);

/* ---------------------------------------------------------------- terrain */
let zMin = 1e9, zMax = -1e9;
for (let i = 0; i < N; i++) if (inside[i]) { zMin = Math.min(zMin, elev[i] / 10); zMax = Math.max(zMax, elev[i] / 10); }
const X = c => (c - (NC - 1) / 2) * RES, Z = r => (r - (NR - 1) / 2) * RES;
const fineY = (i, j) => (fineZ[i * FC + j] / 10 - zMin) * VX;
function heightAt(c, r) {                                  // c, r in model-grid cells
  const fj = clamp((c + .5) * F - .5, 0, FC - 1.001), fi = clamp((r + .5) * F - .5, 0, FR - 1.001);
  const j = fj | 0, i = fi | 0, a = fj - j, b = fi - i;
  return (fineY(i, j) * (1 - a) + fineY(i, j + 1) * a) * (1 - b) + (fineY(i + 1, j) * (1 - a) + fineY(i + 1, j + 1) * a) * b;
}
/* ---------------------------------------------------------------- channel carving for the structures
   The stream trough is deepened here so that the works can be seen: behind each wall (stored water) and along the
   nala deepening. Depths are for display. */
const smooth01 = v => { v = clamp(v); return v * v * (3 - 2 * v); };
function along(path, c, r) {                        // nearest distance (cells) and distance along the path (m)
  let best = { d: 1e9, s: 0 }, run = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, ay] = path[i], dx = path[i + 1][0] - ax, dy = path[i + 1][1] - ay, len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const f = clamp(((c - ax) * dx + (r - ay) * dy) / (len * len)), d = Math.hypot(ax + f * dx - c, ay + f * dy - r);
    if (d < best.d) best = { d, s: (run + f * len) * RES };
    run += len;
  }
  return best;
}
const dams = DATA.structures.filter(s => s.up), nalas = DATA.structures.filter(s => s.kind === 'deepening');
const CARVE = { check_dam: 12, gabion: 7, lbs: 4.5 }, CALM = { check_dam: 1, gabion: .9, lbs: .75 };
dams.forEach(s => s.base = heightAt(...s.up[0]));              // ground at each wall before any cutting
const lineLength = p => p.slice(1).reduce((a, q, i) => a + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0) * RES;
const poolWidth = (s, d) => {                       // wall width at the wall, easing to the stream width, rounded at the head
  const L = s.backwater, wall = Math.hypot(s.line[1][0] - s.line[0][0], s.line[1][1] - s.line[0][1]) * RES;
  const w = wall * .9 + (s.channel * 1.05 - wall * .9) * smooth01(d / (.35 * L));
  return d > .75 * L ? w * Math.sqrt(Math.max(0, 1 - ((d - .75 * L) / (.25 * L)) ** 2)) : w;
};
function carve(path, depth, reach) {                 // reach(s) returns [half width in cells, depth factor]
  const cs = path.map(p => p[0]), rs = path.map(p => p[1]);
  const j0 = Math.max(0, Math.floor((Math.min(...cs) - 3) * F)), j1 = Math.min(FC - 1, Math.ceil((Math.max(...cs) + 3) * F));
  const i0 = Math.max(0, Math.floor((Math.min(...rs) - 3) * F)), i1 = Math.min(FR - 1, Math.ceil((Math.max(...rs) + 3) * F));
  const cut = [];
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    const q = along(path, (j + .5) / F - .5, (i + .5) / F - .5), [half, k] = reach(q.s);
    if (half <= 0 || q.d > half * 1.3) continue;
    cut.push([i * FC + j, depth * k * smooth01(1 - (q.d - half * .6) / (half * .7))]);
  }
  cut.forEach(([k, d]) => fineZ[k] -= d / VX * 10);
}
dams.forEach(s => carve(s.up, CARVE[s.kind], d => d > s.backwater * 1.1 ? [0, 0] : [Math.max(poolWidth(s, Math.min(d, s.backwater * .96)), s.channel * .5) / 2 / RES, 1 - smooth01((d - .5 * s.backwater) / (.6 * s.backwater))]));
nalas.forEach(s => s.reach.forEach(path => { const L = lineLength(path); carve(path, 9, d => [s.width / 2 / RES, smooth01(Math.min(d, L - d) / 35 + .15)]); }));

// farm ponds are drawn level: the bed is cut into the slope and a low bank closes the lower side, as they are dug in the field
const pondLevel = new Map();
DATA.water.filter(ring => ring.length !== DATA.lake.length).forEach(ring => {        // all but the reservoir
  const heights = ring.map(([c, r]) => heightAt(c, r)).sort((a, b) => a - b), level = (heights[(heights.length - 1) >> 1] + heights[heights.length >> 1]) / 2;
  pondLevel.set(ring, level);
  const closed = [...ring, ring[0]], raw = (y) => (y / VX + zMin) * 10, bank = 7 / RES;
  const inPond = (c, r) => { let hit = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [ax, ay] = ring[i], [bx, by] = ring[j]; if ((ay > r) !== (by > r) && c < (bx - ax) * (r - ay) / (by - ay) + ax) hit = !hit; } return hit; };
  const cs = ring.map(p => p[0]), rs = ring.map(p => p[1]);
  for (let i = Math.max(0, Math.floor((Math.min(...rs) - 1) * F)); i <= Math.min(FR - 1, Math.ceil((Math.max(...rs) + 2) * F)); i++)
    for (let j = Math.max(0, Math.floor((Math.min(...cs) - 1) * F)); j <= Math.min(FC - 1, Math.ceil((Math.max(...cs) + 2) * F)); j++) {
      const c = (j + .5) / F - .5, r = (i + .5) / F - .5, k = i * FC + j;
      if (inPond(c, r)) fineZ[k] = raw(level - 3);
      else if (along(closed, c, r).d < bank) fineZ[k] = Math.max(fineZ[k], raw(level + 1));
    }
});

// vertices on the fine grid; a quad is drawn when its corners lie inside the watershed
const pos = new Float32Array(FC * FR * 3), uv = new Float32Array(FC * FR * 2), tint = new Float32Array(FC * FR * 3), index = [];
const ramp = [[0, '#3d6b42'], [.35, '#8d9a55'], [.65, '#a5804f'], [1, '#d9cfbd']].map(a => [a[0], new THREE.Color(a[1])]);
for (let i = 0; i < FR; i++) for (let j = 0; j < FC; j++) {
  const k = i * FC + j, c = (j + .5) / F - .5, r = (i + .5) / F - .5;
  pos.set([X(c), fineY(i, j), Z(r)], k * 3);
  uv.set([(j + .5) / FC, 1 - (i + .5) / FR], k * 2);
  const t = clamp((fineZ[k] / 10 - zMin) / (zMax - zMin));
  let m = 1; while (m < ramp.length - 1 && ramp[m][0] < t) m++;
  const col = ramp[m - 1][1].clone().lerp(ramp[m][1], clamp((t - ramp[m - 1][0]) / (ramp[m][0] - ramp[m - 1][0])));
  tint.set([col.r, col.g, col.b], k * 3);
}
const drawn = Uint8Array.from(inside);                 // watershed cells, plus ground under any structure that crosses the edge
DATA.structures.filter(s => s.kind === 'existing_dam').forEach(s => {
  for (let i = 0; i < s.line.length - 1; i++) for (let k = 0; k <= 30; k++) {
    const c = s.line[i][0] + (s.line[i + 1][0] - s.line[i][0]) * k / 30, r = s.line[i][1] + (s.line[i + 1][1] - s.line[i][1]) * k / 30;
    for (let a = -9; a <= 9; a++) for (let b = -9; b <= 9; b++) { const y = Math.round(r) + a, x = Math.round(c) + b; if (x >= 0 && y >= 0 && x < NC && y < NR && a * a + b * b <= 81) drawn[y * NC + x] = 1; }
  }
});
const cellIn = (r, c) => r >= 0 && c >= 0 && r < NR && c < NC && drawn[r * NC + c] === 1;
const corner = k => fineIn(k), quad = (i, j) => i >= 0 && j >= 0 && i < FR - 1 && j < FC - 1 && corner(i * FC + j) + corner(i * FC + j + 1) + corner((i + 1) * FC + j) + corner((i + 1) * FC + j + 1) === 4;
const edges = [];
for (let i = 0; i < FR - 1; i++) for (let j = 0; j < FC - 1; j++) if (quad(i, j)) {
  const a = i * FC + j, b = a + 1, d = a + FC, e = d + 1;
  index.push(a, d, b, b, d, e);
  if (!quad(i - 1, j)) edges.push([a, b]);
  if (!quad(i + 1, j)) edges.push([e, d]);
  if (!quad(i, j - 1)) edges.push([d, a]);
  if (!quad(i, j + 1)) edges.push([b, e]);
}
// smooth the block outline: relax the edge vertices along the boundary loop
(() => {
  const near = new Map();
  edges.forEach(([a, b]) => { (near.get(a) || near.set(a, []).get(a)).push(b); (near.get(b) || near.set(b, []).get(b)).push(a); });
  for (let it = 0; it < 24; it++) {
    const moved = [];
    near.forEach((list, v) => {
      if (list.length !== 2) return;
      moved.push([v, (pos[v * 3] * 2 + pos[list[0] * 3] + pos[list[1] * 3]) / 4, (pos[v * 3 + 2] * 2 + pos[list[0] * 3 + 2] + pos[list[1] * 3 + 2]) / 4]);
    });
    moved.forEach(([v, x, z]) => { pos[v * 3] = x; pos[v * 3 + 2] = z; });
  }
  near.forEach((_, v) => { uv[v * 2] = (pos[v * 3] / RES + (NC - 1) / 2 + .5) / NC; uv[v * 2 + 1] = 1 - (pos[v * 3 + 2] / RES + (NR - 1) / 2 + .5) / NR; });
})();
const geo = new THREE.BufferGeometry();
geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
geo.setAttribute('color', new THREE.BufferAttribute(tint, 3));
geo.setIndex(index);
geo.computeVertexNormals();
const texture = new THREE.TextureLoader().load(DATA.image, () => renderer.shadowMap.needsUpdate = true);
texture.encoding = THREE.sRGBEncoding;
texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
const surfUni = { uDry: { value: 0 }, uWet: { value: 0 } };
const reliefMap = new THREE.TextureLoader().load(DATA.relief);
reliefMap.anisotropy = renderer.capabilities.getMaxAnisotropy();
const surfaceMat = new THREE.MeshStandardMaterial({ map: texture, normalMap: reliefMap, normalMapType: THREE.ObjectSpaceNormalMap, roughness: .96, metalness: 0, side: THREE.DoubleSide });
surfaceMat.onBeforeCompile = sh => {               // seasonal look: parched in dry months, greener after rain, darker when soaked
  Object.assign(sh.uniforms, surfUni);
  sh.vertexShader = 'varying vec3 vW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vW = position;');
  sh.fragmentShader = `uniform float uDry,uWet; varying vec3 vW;
    float h21(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
    float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
  ` + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
    float g = clamp((diffuseColor.g - max(diffuseColor.r, diffuseColor.b))*9. + .35, 0., 1.);
    float lum = dot(diffuseColor.rgb, vec3(.299,.587,.114));
    diffuseColor.rgb = mix(diffuseColor.rgb, lum*vec3(1.42,1.08,.66), uDry*(.30+.45*g));
    diffuseColor.rgb = mix(diffuseColor.rgb, lum*vec3(.62,1.32,.42), (1.-uDry)*(1.-uDry)*.20*(1.-g*.4));
    diffuseColor.rgb *= 1. - .22*uWet;
    diffuseColor.rgb *= .90 + .20*vn(vW.xz*.11) ;`);
};
const surfaceMats = [surfaceMat];
/* Website: the land is drawn in tiles. Each starts with the overall picture and changes to its own full-detail picture
   once that has arrived. */
if (SITE && SITE.tiles.length) {
  const [tx, ty] = SITE.grid, lists = Array.from({ length: tx * ty }, () => []);
  for (let k = 0; k < index.length; k += 3) {
    const a = index[k], b = index[k + 1], c = index[k + 2], x = ((a % FC) + (b % FC) + (c % FC)) / 3 + .5, y = (((a / FC) | 0) + ((b / FC) | 0) + ((c / FC) | 0)) / 3 + .5;
    lists[Math.min(ty - 1, y / FR * ty | 0) * tx + Math.min(tx - 1, x / FC * tx | 0)].push(a, b, c);
  }
  const order = new Uint32Array(index.length); let at = 0;
  surfaceMats.length = 0;
  const base = surfaceMat.onBeforeCompile, blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); blank.needsUpdate = true;
  lists.forEach((list, n) => {
    if (!list.length) return;
    const m = surfaceMat.clone(), own = { uTile: { value: blank }, uBox: { value: new THREE.Vector4(0, 0, 1, 1) }, uSharp: { value: 0 } };
    m.onBeforeCompile = sh => {
      base(sh); Object.assign(sh.uniforms, own);
      sh.fragmentShader = 'uniform sampler2D uTile; uniform vec4 uBox; uniform float uSharp;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        #ifdef USE_MAP
        if (uSharp > 0.) diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(uTile, (vUv - uBox.xy) / uBox.zw).rgb, uSharp);
        #endif`);
    };
    m.customProgramCacheKey = () => 'tile';
    order.set(list, at); geo.addGroup(at, list.length, surfaceMats.length); at += list.length;
    surfaceMats.push(m); m.userData = { own, n };
  });
  geo.setIndex(new THREE.BufferAttribute(order, 1));
  const queue = surfaceMats.filter(m => SITE.tiles[m.userData.n]);
  const next = () => {
    const m = queue.shift(); if (!m) { SITE.done && SITE.done(); return; }
    const { own, n } = m.userData, tile = SITE.tiles[n];
    new THREE.TextureLoader().load(tile.src, t => {
      t.encoding = THREE.sRGBEncoding; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
      renderer.initTexture(t);
      own.uTile.value = t; own.uBox.value.set(...tile.box);
      const from = performance.now(), fade = () => { own.uSharp.value = clamp((performance.now() - from) / 500); if (own.uSharp.value < 1) requestAnimationFrame(fade); }; fade();
      SITE.step && SITE.step(queue.length); setTimeout(next, 60);
    }, undefined, next);
  };
  setTimeout(next, 1500);
}
const surface = new THREE.Mesh(geo, surfaceMats.length > 1 ? surfaceMats : surfaceMat);
surface.receiveShadow = true;
surface.castShadow = true;
surface.renderOrder = 2;
scene.add(surface);

/* ---------------------------------------------------------------- underground block */
function rockTexture(base, draw) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 512;
  const g = cv.getContext('2d'); g.fillStyle = base; g.fillRect(0, 0, 512, 512);
  for (let n = 0; n < 9000; n++) { const v = Math.random(); g.fillStyle = v < .5 ? `rgba(0,0,0,${Math.random() * .22})` : `rgba(255,240,215,${Math.random() * .16})`; const s = 1 + Math.random() * 4; g.fillRect(Math.random() * 512, Math.random() * 512, s, s); }
  draw(g);
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.encoding = THREE.sRGBEncoding; t.anisotropy = 8; return t;
}
const crack = (g, x, y, len, dx, dy, w, col) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < len; k++) { x += dx + (Math.random() - .5) * 14; y += dy + (Math.random() - .5) * 14; g.lineTo(x, y); } g.stroke(); };
const stone = (g, x, y, s, col) => { g.fillStyle = col; g.beginPath(); g.ellipse(x, y, s, s * (.5 + Math.random() * .4), Math.random() * 3, 0, 7); g.fill(); };
const soilTex = rockTexture('#4a2f1d', g => { for (let n = 0; n < 130; n++) stone(g, Math.random() * 512, Math.random() * 512, 3 + Math.random() * 9, '#7b5f45'); });
const weatherTex = rockTexture('#8d7358', g => { for (let n = 0; n < 260; n++) stone(g, Math.random() * 512, Math.random() * 512, 6 + Math.random() * 24, `hsl(${25 + Math.random() * 18},${18 + Math.random() * 22}%,${34 + Math.random() * 24}%)`); for (let n = 0; n < 60; n++) crack(g, Math.random() * 512, Math.random() * 512, 12, (Math.random() - .5) * 14, 8, 1.5, 'rgba(35,22,14,.7)'); });
const basaltTex = rockTexture('#555b63', g => { for (let x = 0; x < 512; x += 30 + Math.random() * 28) crack(g, x, 0, 40, 0, 14, 2.5, 'rgba(0,0,0,.75)'); for (let n = 0; n < 26; n++) crack(g, 0, Math.random() * 512, 36, 15, 0, 1.2, 'rgba(0,0,0,.55)'); });
let SOIL = 34, ROCK = 240, BASE = -560;                // display thickness of soil and weathered rock, base level (changed by the height slider)
function walls(top, bottom, params, order) {
  const p = new Float32Array(edges.length * 18), t = new Float32Array(edges.length * 12);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(t, 2));
  const fill = (tp, bt) => {
    let run = 0;
    edges.forEach(([a, b], n) => {
      const ax = pos[a * 3], az = pos[a * 3 + 2], bx = pos[b * 3], bz = pos[b * 3 + 2];
      const u0 = run / 420, u1 = (run += Math.hypot(bx - ax, bz - az)) / 420;
      const at = tp(a), ab = bt(a), bt_ = tp(b), bb = bt(b);
      p.set([ax, at, az, ax, ab, az, bx, bt_, bz, bx, bt_, bz, ax, ab, az, bx, bb, bz], n * 18);
      t.set([u0, at / 420, u0, ab / 420, u1, bt_ / 420, u1, bt_ / 420, u0, ab / 420, u1, bb / 420], n * 12);
    });
    g.attributes.position.needsUpdate = true; g.attributes.uv.needsUpdate = true;
  };
  fill(top, bottom);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial(Object.assign({ side: THREE.DoubleSide, toneMapped: false }, params)));
  m.renderOrder = order;
  scene.add(m);
  return { mesh: m, fill };
}
const Ys = i => pos[i * 3 + 1];
const layers = [[Ys, i => Ys(i) - SOIL, soilTex], [i => Ys(i) - SOIL, i => Ys(i) - SOIL - ROCK, weatherTex], [i => Ys(i) - SOIL - ROCK, () => BASE, basaltTex]]
  .map(([top, bottom, map]) => { const w = walls(top, bottom, { map }, 0); return () => w.fill(top, bottom); });
const tableY = (y, h) => y - SOIL - ROCK + ROCK * clamp(h);
const waterWall = walls(i => tableY(Ys(i), .5), i => Ys(i) - SOIL - ROCK, { color: 0x1d78e8, transparent: true, opacity: .62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }, 1);
// water table sheet below the whole watershed (model grid)
const sPos = new Float32Array(N * 3), sIdx = [];
for (let r = 0; r < NR; r++) for (let c = 0; c < NC; c++) sPos.set([X(c), 0, Z(r)], (r * NC + c) * 3);
for (let r = 0; r < NR - 1; r++) for (let c = 0; c < NC - 1; c++) if (cellIn(r, c) && cellIn(r + 1, c) && cellIn(r, c + 1) && cellIn(r + 1, c + 1)) { const a = r * NC + c; sIdx.push(a, a + NC, a + 1, a + 1, a + NC, a + NC + 1); }
const base30 = Float32Array.from({ length: N }, (_, i) => heightAt(i % NC, (i / NC) | 0));
const sGeo = new THREE.BufferGeometry(); sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3)); sGeo.setIndex(sIdx);
const sheet = new THREE.Mesh(sGeo, new THREE.MeshBasicMaterial({ color: 0x2f8cff, transparent: true, opacity: .3, depthWrite: false, side: THREE.DoubleSide }));
sheet.renderOrder = 1;
scene.add(sheet);

/* ---------------------------------------------------------------- buildings, trees, water bodies */
const village = new THREE.Group(); scene.add(village);
let houses = null;                                        // walls and roofs with the ground height under each corner
(() => {
  const p = [], col = [], foot = [];
  const creams = ['#efe3c8', '#e6d3ae', '#f4ead7', '#d9c7a3', '#e9dcc0'];
  const tri = (a, b, c, k) => { p.push(...a, ...b, ...c); for (let n = 0; n < 3; n++) col.push(k.r, k.g, k.b); };
  DATA.buildings.forEach((b, n) => {
    const pts = b.p.map(([c, r]) => new THREE.Vector2(X(c), Z(r)));
    const base = Math.min(...b.p.map(([c, r]) => heightAt(c, r))) - 2, top = base + 2 + b.h * 2.4;
    const roof = new THREE.Color(b.blue ? '#4f83c4' : creams[n % creams.length]);
    const wall = new THREE.Color(creams[(n + 2) % creams.length]).multiplyScalar(.78);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], c = pts[(i + 1) % pts.length];
      tri([a.x, base, a.y], [c.x, base, c.y], [c.x, top, c.y], wall); tri([a.x, base, a.y], [c.x, top, c.y], [a.x, top, a.y], wall);
    }
    THREE.ShapeUtils.triangulateShape(pts, []).forEach(f => tri(...f.map(i => [pts[i].x, top, pts[i].y]), roof));
    while (foot.length < p.length / 3) foot.push(base);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .8, side: THREE.DoubleSide, flatShading: true }));
  m.castShadow = m.receiveShadow = true; village.add(m);
  houses = { at: g.attributes.position, foot, rise: foot.map((y, i) => p[i * 3 + 1] - y) };
})();
const inWater = (c, r) => nalas.some(s => s.reach.some(path => along(path, c, r).d * RES < s.width / 2 + 7)) ||
  dams.some(s => { const q = along(s.up, c, r), reach = s.kind === 'gabion' ? 45 : s.backwater; return q.s < reach && q.d * RES < poolWidth(s, Math.min(q.s, s.backwater * .8)) / 2 + 6; });
const TREES = DATA.trees.filter(([c, r]) => !inWater(c, r));
let crowns;
(() => {
  const crown = new THREE.IcosahedronGeometry(.5, 1), v = crown.attributes.position;
  for (let i = 0; i < v.count; i++) {                      // irregular canopy
    const x = v.getX(i), y = v.getY(i), z = v.getZ(i), k = .82 + .36 * Math.abs(Math.sin(x * 23.1 + y * 17.7 + z * 31.3));
    v.setXYZ(i, x * k, y * k, z * k);
  }
  crown.computeVertexNormals();
  crowns = new THREE.InstancedMesh(crown, new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }), TREES.length);
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(.5, .7, 1, 5), new THREE.MeshStandardMaterial({ color: 0x4b3523, roughness: 1 }), TREES.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), colr = new THREE.Color();
  TREES.forEach(([c, r, d, g], n) => {
    const x = X(c), z = Z(r), y = heightAt(c, r), size = d * 1.25, h = size * 1.15;
    q.setFromEuler(e.set(0, Math.random() * 6.28, 0));
    crowns.setMatrixAt(n, m.compose(new THREE.Vector3(x, y + h * .75, z), q, new THREE.Vector3(size, h, size)));
    trunks.setMatrixAt(n, m.compose(new THREE.Vector3(x, y + h * .2, z), q, new THREE.Vector3(size * .13, h * .6, size * .13)));
    crowns.setColorAt(n, colr.setHSL(.24 + Math.random() * .07, .38 + Math.random() * .22, .14 + (g / 255) * .14 + Math.random() * .05));
  });
  crowns.castShadow = trunks.castShadow = true; crowns.receiveShadow = true;
  village.add(crowns, trunks);
  crowns.visible = trunks.visible = false;          // 3D trees are switched off; the satellite image shows the vegetation
})();
// ripple normal map shared by all open water
const ripple = (() => {
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d'), im = g.createImageData(S, S);
  const h = (x, y) => Math.sin((x * 3 + y) * 6.283 / S) + .6 * Math.sin((x * 2 - y * 5) * 6.283 / S) + .35 * Math.sin((x * 9 + y * 7) * 6.283 / S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = h(x + 1, y) - h(x - 1, y), dy = h(x, y + 1) - h(x, y - 1), n = new THREE.Vector3(-dx * 5, -dy * 5, 1).normalize(), k = (y * S + x) * 4;
    im.data.set([(n.x * .5 + .5) * 255, (n.y * .5 + .5) * 255, (n.z * .5 + .5) * 255, 255], k);
  }
  g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
})();
const envCanvas = document.createElement('canvas'); envCanvas.width = 64; envCanvas.height = 128;
(() => { const g = envCanvas.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, '#6fa6df'); gr.addColorStop(.48, '#dceaf5'); gr.addColorStop(.52, '#6b6a55'); gr.addColorStop(1, '#2b2a22'); g.fillStyle = gr; g.fillRect(0, 0, 64, 128); })();
const env = new THREE.CanvasTexture(envCanvas); env.mapping = THREE.EquirectangularReflectionMapping; env.encoding = THREE.sRGBEncoding;
const pondMat = new THREE.MeshStandardMaterial({ color: 0x1f5d6e, roughness: .08, metalness: .35, envMap: env, envMapIntensity: 1.1, normalMap: ripple, normalScale: new THREE.Vector2(.35, .35), transparent: true, opacity: .93 });
DATA.water.forEach(ring => {
  const pts = ring.map(([c, r]) => new THREE.Vector2(X(c), Z(r)));
  if (pts.length < 3) return;
  const level = pondLevel.has(ring) ? pondLevel.get(ring) : Math.min(...ring.map(([c, r]) => heightAt(c, r))) + .8;
  const p = [], t = [];
  THREE.ShapeUtils.triangulateShape(pts, []).forEach(f => f.forEach(i => { p.push(pts[i].x, level, pts[i].y); t.push(pts[i].x / 160, pts[i].y / 160); }));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(t, 2));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, pondMat); m.material.side = THREE.DoubleSide; village.add(m);
});

/* ---------------------------------------------------------------- streams: flowing water ribbons */
const flowUni = { uTime: { value: 0 }, uFlow: { value: 0 }, uLight: { value: 1 }, uSed: { value: .3 } };
const streamGroup = new THREE.Group(); scene.add(streamGroup);
const inLake = (c, r) => { let hit = false; for (let i = 0, j = DATA.lake.length - 1; i < DATA.lake.length; j = i++) { const [ax, ay] = DATA.lake[i], [bx, by] = DATA.lake[j]; if ((ay > r) !== (by > r) && c < (bx - ax) * (r - ay) / (by - ay) + ax) hit = !hit; } return hit; };      // streams are hidden under the reservoir
// how the structures change the water at one point of a stream: slowed upstream, cleared and spilling downstream
function effect(c, r) {
  let calm = 0, clear = 0, froth = 0, wide = 1, deposit = 0;
  dams.forEach(s => {
    const u = along(s.up, c, r);
    if (u.d < .4 && s.kind !== 'check_dam') deposit = Math.max(deposit, 1 - smooth01((u.s - (s.kind === 'gabion' ? 30 : 12)) / (s.kind === 'gabion' ? 55 : 30)));
    if (u.d < .4) calm = Math.max(calm, CALM[s.kind] * (1 - smooth01((u.s - .55 * s.backwater) / (.6 * s.backwater))));
    const v = along(s.down, c, r);
    if (v.d < .4 && v.s > 3) { clear = Math.max(clear, s.trap * (1 - smooth01((v.s - 40) / 90))); froth = Math.max(froth, 1 - smooth01((v.s - 6) / 18)); }
  });
  nalas.forEach(s => s.reach.forEach(path => {
    const q = along(path, c, r), k = 1 - smooth01((q.d - .25) / 1.1);
    wide = Math.max(wide, 1 + (s.width / s.channel - 1) * k); calm = Math.max(calm, .65 * k);
  }));
  return [calm, clear, froth, wide, deposit];
}
[1, 2, 3, 4, 5].forEach(order => {
  const p = [], t = [], fx = [], idx = [];
  DATA.streams.filter(s => s.o === order).forEach(s => {
    let pts = s.p;
    if (pts.length < 2) return;
    if (heightAt(...pts[0]) < heightAt(...pts[pts.length - 1])) pts = [...pts].reverse();       // run downhill
    const curve = new THREE.CatmullRomCurve3(pts.map(([c, r]) => new THREE.Vector3(c, 0, r)));
    const n = pts.length * 2, wid = (3 + order * order * 1.1) / RES;
    let run = 0, prev = null;
    const start = p.length / 3;
    for (let i = 0; i <= n; i++) {
      const q = curve.getPoint(i / n), d = curve.getTangent(i / n), [calm, clear, froth, wide, deposit] = effect(q.x, q.z);
      const sx = -d.z * wid * wide / 2, sz = d.x * wid * wide / 2;
      if (prev) run += q.distanceTo(prev) * RES * (1 + 2.6 * calm); prev = q;       // slowed water: tighter, slower ripples
      [-1, 0, 1].forEach(side => {
        const c = q.x + sx * side * 2, r = q.z + sz * side * 2;
        p.push(X(c), heightAt(q.x, q.z) + (inLake(q.x, q.z) ? -6 : 2.2), Z(r)); t.push(run / 60, (side + 1) / 2); fx.push(calm, clear, froth, deposit);
      });
      if (i) { const a = start + (i - 1) * 3, b = a + 3; idx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2); }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(t, 2));
  g.setAttribute('fx', new THREE.Float32BufferAttribute(fx, 4));
  g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: Object.assign({ uOrder: { value: order } }, flowUni), transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'attribute vec4 fx; varying vec2 v; varying vec4 e; void main(){ v=uv; e=fx; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `uniform float uTime,uFlow,uOrder,uLight,uSed; varying vec2 v; varying vec4 e;
      float h(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      void main(){
        float calm = e.x, clr = e.y, froth = e.z;
        float wet = clamp(uFlow*1.35 - (5.-uOrder)*.12*(1.-uFlow) + calm*.35, 0., 1.);
        float half_ = abs(v.y-.5)*2.; float edge = 1. - smoothstep(wet*.85+.08, wet*.85+.16, half_);
        float a = n(vec2(v.x*2.2 - uTime*(1.2+3.*uFlow), v.y*5.)), b = n(vec2(v.x*5.5 - uTime*(2.4+5.*uFlow), v.y*9.+4.));
        vec3 clear = vec3(.002,.030,.075), mud = vec3(.085,.040,.010);
        float silt = smoothstep(.55,1.,uFlow)*.78*(1.-clr)*(1.-calm*.35);
        vec3 c = mix(clear, mud, silt);
        c = mix(c, vec3(.006,.095,.19), clamp((1.-half_)*.45*(1.-uFlow*.7) + clr*.5, 0., 1.));
        c += vec3(.030,.085,.15)*pow(a*b,2.)*(.6+1.1*uFlow)*(1.-calm*.75);
        c += vec3(.22,.23,.22)*smoothstep(.86,.99,a*b*1.25)*smoothstep(.7,1.,uFlow)*(1.-calm);
        c = mix(c, vec3(.75,.80,.82), froth*smoothstep(.25,.75,a*b*1.7)*smoothstep(.2,.7,uFlow));
        c = mix(c, vec3(.235,.115,.030)*(.85+.3*b), e.w*(.45+.55*uSed));
        vec3 bed = vec3(.36,.29,.20)*(.8+.4*n(v*vec2(3.,8.)));
        float water = smoothstep(.02,.14,wet)*edge;
        float bedA = (1.-smoothstep(.6,1.,half_))*.55;
        gl_FragColor = vec4(mix(bed, c, water)*uLight, max(water*.94, bedA*(1.-water)));
        #include <tonemapping_fragment>
        #include <encodings_fragment>
      }`
  }));
  m.renderOrder = 3; streamGroup.add(m);
});

/* ---------------------------------------------------------------- suggested structures */
const works = new THREE.Group(); scene.add(works);
const pools = [], spots = [];
let sediment = () => {};
const markerTex = (() => {                               // round dot with a white rim, marks where a structure can be clicked
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d'); g.beginPath(); g.arc(32, 32, 26, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 8; g.strokeStyle = 'rgba(255,255,255,.95)'; g.stroke(); g.beginPath(); g.arc(32, 32, 30, 0, 7); g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,.55)'; g.stroke();
  return new THREE.CanvasTexture(cv);
})();
(() => {
  const std = (color, extra) => new THREE.MeshStandardMaterial(Object.assign({ color, roughness: .92, side: THREE.DoubleSide }, extra));
  const masonry = std(0xcbbfa8, { map: weatherTex }), concrete = std(0xd9d4c8), stoneMat = std(0x9a948a, { flatShading: true }),
    gabionMat = std(0xb7b0a2, { map: weatherTex }), wire = new THREE.LineBasicMaterial({ color: 0x3c3f42 }),
    earth = std(0x8a6b45, { map: soilTex, color: 0xd9b98a }), grass = std(0x68803f), trenchMat = std(0x3a2615), bermMat = std(0xa4804f);
  const poolMat = new THREE.MeshStandardMaterial({ color: 0x1e6d86, roughness: .08, metalness: .3, envMap: env, normalMap: ripple, normalScale: new THREE.Vector2(.3, .3), transparent: true, opacity: .88, side: THREE.DoubleSide });
  const solid = m => { m.castShadow = m.receiveShadow = true; works.add(m); return m; };
  const toW = ([c, r]) => new THREE.Vector2(X(c), Z(r));
  const hAt = (x, z) => heightAt(x / RES + (NC - 1) / 2, z / RES + (NR - 1) / 2);
  // oriented box between two points on the ground, from y0 to y1
  function block(a, b, thick, y0, y1, mat, shift = 0) {
    const d = b.clone().sub(a), len = d.length(), n = new THREE.Vector2(-d.y, d.x).normalize(), mid = a.clone().add(b).multiplyScalar(.5).addScaledVector(n, shift);
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, y1 - y0, thick), mat);
    m.position.set(mid.x, (y0 + y1) / 2, mid.y); m.rotation.y = -Math.atan2(d.y, d.x);
    return solid(m);
  }
  function rocks(a, b, spread, lift, count, size) {
    const geo = new THREE.DodecahedronGeometry(1, 0), mesh = new THREE.InstancedMesh(geo, stoneMat, count);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), d = b.clone().sub(a), n = new THREE.Vector2(-d.y, d.x).normalize();
    for (let i = 0; i < count; i++) {
      const f = Math.random(), o = (Math.random() - .5) * spread, p = a.clone().addScaledVector(d, f).addScaledVector(n, o);
      const s = size * (.6 + Math.random() * .8), up = lift * Math.random() * (1 - Math.abs(o) / spread * 1.6);
      m.compose(new THREE.Vector3(p.x, hAt(p.x, p.y) + Math.max(.4, up), p.y), q.setFromEuler(e.set(Math.random() * 6, Math.random() * 6, Math.random() * 6)), new THREE.Vector3(s, s * .7, s));
      mesh.setMatrixAt(i, m);
    }
    solid(mesh);
  }
  // water held behind a wall: a level sheet reaching upstream, hidden by the ground where the ground is higher
  function pool(a, b, bed, height, reach) {
    const d = b.clone().sub(a), mid = a.clone().add(b).multiplyScalar(.5), n = new THREE.Vector2(-d.y, d.x).normalize();
    if (hAt(mid.x + n.x * 70, mid.y + n.y * 70) < hAt(mid.x - n.x * 70, mid.y - n.y * 70)) n.negate();      // point upstream
    const p0 = a, p1 = b, p2 = b.clone().addScaledVector(n, reach).addScaledVector(d, -.28), p3 = a.clone().addScaledVector(n, reach).addScaledVector(d, .28);
    const g = new THREE.BufferGeometry(), pts = [p0, p1, p2, p0, p2, p3];
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap(p => [p.x, 0, p.y]), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(pts.flatMap(p => [p.x / 60, p.y / 60]), 2));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, poolMat); works.add(m); pools.push({ mesh: m, bed, height });
    return n;
  }
  function label(text, x, y, z, colour) {
    const cv = document.createElement('canvas'), g = cv.getContext('2d'); g.font = '600 34px system-ui';
    cv.width = Math.ceil(g.measureText(text).width) + 36; cv.height = 56; g.font = '600 34px system-ui';
    g.fillStyle = 'rgba(12,18,26,.82)'; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = colour; g.fillRect(0, 50, cv.width, 6);
    g.fillStyle = '#fff'; g.fillText(text, 18, 38);
    const t = new THREE.CanvasTexture(cv); t.encoding = THREE.sRGBEncoding;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, sizeAttenuation: false, toneMapped: false }));
    s.scale.set(cv.width / cv.height * .028, .028, 1); s.center.set(.5, 0); s.position.set(x, y, z); s.renderOrder = 10;
    const tag = new THREE.Group(); tag.add(s); tag.visible = false; works.add(tag);
    const pin = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, y, z), new THREE.Vector3(x, hAt(x, z) + 8, z)]), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .7 }));
    tag.add(pin);
    return tag;
  }
  const ribbon = (line, offset, width, lift, mat) => {
    const p = [], pts = [];
    for (let i = 0; i < line.length - 1; i++) {
      const a = toW(line[i]), b = toW(line[i + 1]), k = Math.max(1, Math.ceil(a.distanceTo(b) / 8));
      for (let j = 0; j < k; j++) pts.push(a.clone().lerp(b, j / k));
    }
    pts.push(toW(line[line.length - 1]));
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], d = b.clone().sub(a).normalize(), n = new THREE.Vector2(-d.y, d.x);
      if (hAt(a.x + n.x * 20, a.y + n.y * 20) > hAt(a.x - n.x * 20, a.y - n.y * 20)) n.negate();             // offsets go downhill
      const q = (v, s) => { const x = v.x + n.x * (offset + s * width / 2), z = v.y + n.y * (offset + s * width / 2); return [x, hAt(x, z) + lift, z]; };
      p.push(...q(a, -1), ...q(a, 1), ...q(b, 1), ...q(a, -1), ...q(b, 1), ...q(b, -1));
    }
    return p;
  };
  const meshFrom = (p, mat) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; works.add(m); };

  // a point `d` metres along a path of grid coordinates, with the direction there (world axes)
  const pointAt = (path, d) => {
    let run = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const a = toW(path[i]), b = toW(path[i + 1]), len = a.distanceTo(b);
      if (run + len >= d || i === path.length - 2) { const dir = b.clone().sub(a).normalize(); return { p: a.clone().addScaledVector(dir, d - run), dir }; }
      run += len;
    }
  };
  // a flat sheet that follows the shape of the stream upstream of a wall (a grid, so bends never overlap)
  const storedMat = new THREE.MeshStandardMaterial({ color: 0x0f5a7c, roughness: .16, metalness: .1, envMap: env, envMapIntensity: .35, normalMap: ripple, normalScale: new THREE.Vector2(.16, .16), transparent: true, opacity: .9 });
  function streamSheet(s, reach, widthScale, mat) {
    const step = Math.min(1.4, s.channel / 6), p = [], uvs = [];
    const pts = s.up.map(toW), half = Math.max(...[0, .2, .4].map(f => poolWidth(s, f * s.backwater))) / 2 + step;
    const xs = pts.map(q => q.x), zs = pts.map(q => q.y), x0 = Math.min(...xs) - half, z0 = Math.min(...zs) - half;
    const nx = Math.ceil((Math.max(...xs) + half - x0) / step), nz = Math.ceil((Math.max(...zs) + half - z0) / step);
    const wallA = toW(s.line[0]), wallB = toW(s.line[1]), mid = wallA.clone().add(wallB).multiplyScalar(.5), upDir = pointAt(s.up, 10).p.sub(mid).normalize();
    const inShape = (x, z) => {
      if ((x - mid.x) * upDir.x + (z - mid.y) * upDir.y < 0 && Math.hypot(x - mid.x, z - mid.y) < half * 2) return false;     // nothing downstream of the wall
      const q = along(s.up, x / RES + (NC - 1) / 2, z / RES + (NR - 1) / 2);
      return q.s <= reach && q.d * RES <= poolWidth(s, Math.min(q.s, s.backwater)) * widthScale / 2;
    };
    for (let a = 0; a < nx; a++) for (let b = 0; b < nz; b++) {
      const x = x0 + a * step, z = z0 + b * step;
      if (!inShape(x + step / 2, z + step / 2)) continue;
      [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]].forEach(([u, v]) => { p.push(x + u * step, 0, z + v * step); uvs.push((x + u * step) / 60, (z + v * step) / 60); });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => i % 3 === 1 ? 1 : 0), 3));
    mat.side = THREE.DoubleSide;
    const m = new THREE.Mesh(g, mat); m.renderOrder = 4; works.add(m); return m;
  }
  const traps = [];
  function stored(s) {                                       // stored water, silt deposit and drifting sediment of one wall
    const level = s.base + 1, height = s.kind === 'check_dam' ? 4 : s.kind === 'gabion' ? 3 : 2.2;
    if (s.kind === 'gabion') {                              // holds no water: only a mud ramp that builds up behind it
      const mat = new THREE.MeshBasicMaterial({ color: 0xc8955a, transparent: true, opacity: .5, depthWrite: false });   // light brown, see-through
      const ramp = streamSheet(s, RAMP_M, .95, mat); ramp.renderOrder = 5;
      traps.push({ s, ramp, fill: .35 });
      return;
    }
    const water = streamSheet(s, s.backwater, 1, storedMat);
    pools.push({ mesh: water, bed: level, height });
    const silt = streamSheet(s, Math.max(10, s.backwater * .34), .8, new THREE.MeshBasicMaterial({ color: 0x8a6234, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    silt.renderOrder = 5;
    traps.push({ s, water, silt, fill: .15 });
  }
  const RAMP_M = 35;
  // the ramp is highest against the gabion and thins out upstream; it rises as silt collects through the season
  function shapeRamp(t) {
    const s = t.s, g = t.ramp.geometry, p = g.attributes.position;
    if (!t.verts) t.verts = Array.from({ length: p.count }, (_, i) => {
      const x = p.getX(i), z = p.getZ(i);
      const d = along(s.up, x / RES + (NC - 1) / 2, z / RES + (NR - 1) / 2).s, bed = pointAt(s.up, d).p;
      return [d, hAt(bed.x, bed.y)];                        // level from bank to bank: the height of the stream bed, not of the banks
    });
    const top = s.base + 4.6;
    t.verts.forEach(([d, ground], i) => {
      const low = ground + 4.7, k = clamp(1 - d / RAMP_M);
      p.setY(i, low + Math.max(0, top - low) * k * (.25 + .75 * t.fill) + .25 * k);
    });
    p.needsUpdate = true; g.computeVertexNormals();
    const n = g.attributes.normal;
    for (let i = 0; i < n.count; i++) if (n.getY(i) < 0) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  }
  let siltYear = null, ticks = 0;
  sediment = (dt, flow, d) => {
    const year = dateOf(d).getUTCFullYear(), fresh = year !== siltYear; siltYear = year; ticks++;
    traps.forEach(t => {
      if (fresh) t.fill = Math.max(.15, wetness[d] * .9);       // restart with what the season so far would have left
      if (flow > .35) t.fill = Math.min(1, t.fill + dt * flow * t.s.trap * .07);
      if (t.ramp) { if (fresh || ticks % 8 === 0) shapeRamp(t); }
      else { t.silt.position.y = t.water.position.y + .35; t.silt.material.opacity = .72 * t.fill; }
    });
    flowUni.uSed.value = traps.length ? traps[0].fill : 0;
  };

  DATA.structures.forEach(s => {
    const colour = { check_dam: '#c2187a', gabion: '#7b61d9', lbs: '#2d8fd5', deepening: '#26c6da', trench: '#ff9b2f' }[s.kind];
    let centre, top, view = 260;
    if (s.kind === 'trench') {
      const dug = [], berm = [];
      const w = s.staggered ? 3.6 : 2.2;                       // separate staggered trenches are drawn wider so each one reads
      s.lines.forEach(l => { dug.push(...ribbon(l, 0, w, 3.2)); berm.push(...ribbon(l, w * 1.1, w, 4.4)); });
      meshFrom(dug, trenchMat); meshFrom(berm, bermMat);
      const main = s.rings.reduce((a, r) => r.length > a.length ? r : a);
      const mean_ = main.map(toW).reduce((a, p) => a.add(p), new THREE.Vector2()).divideScalar(main.length);
      centre = s.lines.map(l => toW(l[l.length >> 1])).reduce((a, p) => p.distanceTo(mean_) < a.distanceTo(mean_) ? p : a);
      top = hAt(centre.x, centre.y) + 110; view = s.staggered ? 480 : 900;
    } else if (s.kind === 'deepening') {                       // the channel itself is cut and widened; spoil banks mark the edge
      s.rings.forEach(r => meshFrom(ribbon(r, 0, 4.5, 3.5), bermMat));
      const path = s.reach.reduce((a, r) => r.length > a.length ? r : a);
      centre = pointAt(path, lineLength(path) / 2).p; top = hAt(centre.x, centre.y) + 60; view = 420;
    } else {
      const a = toW(s.line[0]), b = toW(s.line[1]), along_ = f => a.clone().lerp(b, f);
      centre = a.clone().add(b).multiplyScalar(.5);
      const floor = hAt(centre.x, centre.y) - 4, q = pointAt(s.up, 14), up = new THREE.Vector2(q.p.x - centre.x, q.p.y - centre.y).normalize();
      if (s.kind === 'check_dam') {                            // masonry wall with lowered spillway, wing walls and stone apron
        const crest = s.base + 10, spill = s.base + 5.6;
        block(a, along_(.32), 6, floor - 4, crest, masonry); block(along_(.68), b, 6, floor - 4, crest, masonry);
        block(along_(.32), along_(.68), 6, floor - 4, spill, masonry);
        block(a, along_(.32), 7.4, crest, crest + 1.4, concrete); block(along_(.68), b, 7.4, crest, crest + 1.4, concrete);
        block(along_(.32), along_(.68), 7.4, spill, spill + 1, concrete);
        [a, b].forEach(p => block(p, p.clone().addScaledVector(up, -18), 3.5, floor - 4, crest - 2, masonry));
        block(along_(.28).addScaledVector(up, -10), along_(.72).addScaledVector(up, -10), 15, floor - 6, floor + 3, concrete);
        rocks(along_(.28).addScaledVector(up, -22), along_(.72).addScaledVector(up, -22), 12, 2, 110, 1.8);
        top = crest + 45;
      } else if (s.kind === 'gabion') {                        // two tiers of wire-bound stone boxes
        [[0, 8, floor - 3, s.base + 2.5], [1, 5, s.base + 2.5, s.base + 6]].forEach(([, thick, y0, y1]) => {
          const n = Math.max(3, Math.round(a.distanceTo(b) / 4.5));
          for (let i = 0; i < n; i++) {
            const m = block(along_(i / n + .004), along_((i + 1) / n - .004), thick, y0, y1, gabionMat);
            const mesh = new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.BoxGeometry(m.geometry.parameters.width * 1.01, (y1 - y0) * 1.01, thick * 1.01, 3, 3, 3)), wire);
            mesh.position.copy(m.position); mesh.rotation.copy(m.rotation); works.add(mesh);
          }
        });
        rocks(a.clone().addScaledVector(up, -9), b.clone().addScaledVector(up, -9), 9, 2, 80, 1.4);
        top = s.base + 45; view = 210;
      } else {                                                 // loose boulders piled across the channel
        rocks(a, b, 9, Math.max(7, s.base - floor + 1), 380, 1.5); top = s.base + 38; view = 150;
      }
      stored(s);
    }
    const tag = label(`${s.code}  ${s.id.replace(' ' + s.code, '')}`, centre.x, top, centre.y, colour);
    // outlines on the ground: used for clicking and for highlighting the selection
    const isArea = !!s.rings, loops = [], glow = [];
    (isArea ? s.rings : [s.line]).forEach(path => {
      const outline = [];
      for (let i = 0; i < path.length - 1; i++) { const a = toW(path[i]), b = toW(path[i + 1]), n = Math.max(2, Math.ceil(a.distanceTo(b) / 6)); for (let k = 0; k <= n; k++) { const p = a.clone().lerp(b, k / n); outline.push(new THREE.Vector3(p.x, hAt(p.x, p.y) + (isArea ? 9 : 13), p.y)); } }
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(outline), new THREE.LineBasicMaterial({ color: 0xffff3d, depthTest: false, transparent: true }));
      loops.push(outline);                                  // kept for clicking inside the area
      if (s.kind !== 'trench') { line.renderOrder = 9; line.visible = false; works.add(line); glow.push(line); }   // trench areas have no border line
    });
    const dotMat = new THREE.SpriteMaterial({ map: markerTex, color: colour, depthTest: false, sizeAttenuation: false, toneMapped: false });
    const marker = new THREE.Sprite(dotMat); marker.scale.set(.017, .017, 1); marker.position.set(centre.x, hAt(centre.x, centre.y) + 16, centre.y); marker.renderOrder = 8; works.add(marker);
    spots.push({ id: s.id.replace(' ' + s.code, ''), code: s.code, x: centre.x, y: hAt(centre.x, centre.y), z: centre.y, view, info: s.info, tag, glow, marker, loops, isArea, steep: !!s.staggered });
  });
})();
spots.forEach((s, i) => $('goto').add(new Option(`${s.code}  ${s.id}`, i)));
const NAMES = { your_name: 'Your comment', type: 'Type', length_m: 'Length (m)', stream_width_m: 'Stream width in model (m)', water_pushed_back_m: 'Water slowed upstream (m)', silt_ramp_m: 'Silt ramp upstream (m)', gap_along_contour_m: 'Gap along contour (m)', area_steeper_than_33_pct: 'Area steeper than 33 % (%)', moved_to_stream_m: 'Moved onto stream (m)', vertical_interval_m: 'Vertical interval (m)', trench_count: 'Number of trenches', each_length_m: 'Length of each (m)', reach_length_m: 'Reach length (m)', drawn_width_m: 'Width in model (m)', average_width_you_drew_m: 'Average width you drew (m)', area_ha: 'Area (ha)', median_slope_pct: 'Slope (%)', spacing_m: 'Spacing (m)', excavation_m3: 'Excavation (m³)', catchment_ha: 'Catchment (ha)', runoff_m3_per_year: 'Runoff arriving (m³/yr, modelled)', stream_order: 'Stream order', rule_table_suggests: 'Rule table suggests', distance_to_mapped_stream_m: 'Off mapped stream (m)' };
let flight = null, chosen = -1;
/* Height slider: the whole scene is stretched, then buildings, underground layers, labels and the sky are put back to their
   own size, so only the land and what lies on it rises. `lift` is the stretch relative to the heights built above. */
let lift = 1;
const sprites = []; scene.traverse(o => { if (o.isSprite) sprites.push([o, o.scale.y]); });
const sunHeight = sun.position.y;
function stretch(times) {
  const before = lift; lift = times / VX;
  scene.scale.y = lift;
  SOIL = 34 / lift; ROCK = 240 / lift; BASE = -560 / lift;
  layers.forEach(refill => refill());
  houses.foot.forEach((y, i) => houses.at.setY(i, y + houses.rise[i] / lift)); houses.at.needsUpdate = true;
  scene.traverse(o => { if (o.isSprite && !sprites.some(q => q[0] === o)) sprites.push([o, o.scale.y * before]); });
  sprites.forEach(([o, y]) => { o.scale.y = y / lift; });
  sky.scale.y = 1 / lift; sun.position.y = sunHeight / lift;
  const rise = controls.target.y * (lift / before - 1);      // the point looked at stays on the ground
  controls.target.y += rise; camera.position.y += rise; flight = null;
  renderer.shadowMap.needsUpdate = true;
  if ($('rise')) { $('rise').value = times; $('riseN').textContent = `${(+times).toFixed(1)}\u00d7`; }
}
if ($('rise')) {
  let asked = null;                                         // at most one redraw per frame while the slider is dragged
  $('rise').oninput = e => { if (asked === null) requestAnimationFrame(() => { stretch(asked); asked = null; }); asked = +e.target.value; };
  $('riseT').onclick = () => stretch(1);
}
const store = { get: k => { try { return localStorage.getItem(k) || ''; } catch (e) { return notes[k] || ''; } }, set: (k, v) => { notes[k] = v; try { localStorage.setItem(k, v); } catch (e) { /* kept for this session only */ } } };
const notes = {};
const noteKey = s => `4E4A1k3-edit3-${s.code}`;          // new key: earlier edits have been applied
const reference = s => `${s.code} (${s.id}, ${s.info.lat} N ${s.info.lon} E)`;
const allEdits = () => spots.map(s => [s, store.get(noteKey(s)).trim()]).filter(([, n]) => n).map(([s, n]) => `${reference(s)}: ${n}`).join('\n');
function copy(text, button) {
  const done = () => { const old = button.textContent; button.textContent = 'Copied'; setTimeout(() => button.textContent = old, 1400); };
  const fallback = () => { const a = document.createElement('textarea'); a.value = text; document.body.append(a); a.select(); document.execCommand('copy'); a.remove(); done(); };
  navigator.clipboard ? navigator.clipboard.writeText(text).then(done, fallback) : fallback();
}
function select(i) {
  chosen = i;
  spots.forEach((s, k) => { s.tag.visible = k === i || $('names').checked; s.glow.forEach(g => g.visible = k === i); });
  $('goto').value = i < 0 ? '' : i;
  const card = $('card');
  if (i < 0) { card.hidden = true; return; }
  const s = spots[i];
  const rows = Object.entries(NAMES).filter(([k]) => s.info[k] !== undefined && k !== 'your_name' && k !== 'type' && !(k === 'distance_to_mapped_stream_m' && s.info[k] < 30))
    .map(([k, n]) => `<div><span>${n}</span><b>${typeof s.info[k] === 'number' ? s.info[k].toLocaleString('en-IN') : String(s.info[k]).replace(' above the 25-200 ha', '')}</b></div>`).join('');
  if (SITE) {                                        // the public page: no working notes and no edit box
    card.innerHTML = `<h2>${s.id.replace(/ [A-Z]{2}-\d$/, '')} ${s.code}</h2>${rows}<p>Draft suggestion, not yet checked in the field.</p><div class="acts"><button id="shut">Close</button></div>`;
    $('shut').onclick = () => select(-1); card.hidden = false; return;
  }
  card.innerHTML = `<h2>${s.code} &nbsp;${s.id}</h2><div><span>Location</span><b>${s.info.lat} N, ${s.info.lon} E</b></div>${rows}${s.info.note ? `<p>${s.info.note}</p>` : ''}
    <textarea id="edit" aria-label="Your edit for ${s.code}" placeholder="Type your edit for ${s.code}: move, turn, longer, shorter, change type, remove…"></textarea>
    <div class="acts"><button id="copyOne">Copy this</button><button id="copyAll">Copy all edits</button><button id="shut">Close</button></div>`;
  $('edit').value = store.get(noteKey(s));
  $('edit').oninput = e => store.set(noteKey(s), e.target.value);
  $('copyOne').onclick = e => copy(`${reference(s)}: ${$('edit').value.trim()}`, e.target);
  $('copyAll').onclick = e => copy(allEdits() || `${reference(s)}: `, e.target);
  $('shut').onclick = () => select(-1);
  card.hidden = false;
}
function goTo(i) {
  if (i === '' || !spots[i]) { select(-1); return; }
  const s = spots[i];
  $('works').checked = true; $('spin').checked = false; applyView(); select(+i);
  const dir = new THREE.Vector3(.35, s.steep ? 1.15 : .62, .7).normalize();       // trench layouts are seen from higher up
  flight = { t: 0, from: camera.position.clone(), fromT: controls.target.clone(), to: new THREE.Vector3(s.x, s.y * lift, s.z).addScaledVector(dir, s.view), toT: new THREE.Vector3(s.x, s.y * lift + 6, s.z) };
}
$('goto').onchange = e => goTo(e.target.value);
$('names').onchange = () => select(chosen);
// which structure is under a screen point: near its marker or outline, or inside its area
function structureAt(px, py) {
  if (!$('works').checked) return -1;
  const screen = v => { const q = v.clone(); q.y *= lift; q.project(camera); return q.z > 1 ? null : [(q.x + 1) / 2 * innerWidth, (1 - q.y) / 2 * innerHeight]; };
  let best = -1, score = 16, inArea = -1;
  spots.forEach((s, i) => {
    const m = screen(s.marker.position);
    if (m) { const d = Math.hypot(m[0] - px, m[1] - py); if (d < score) { score = d; best = i; } }
    s.loops.forEach(loop => {
    const pts = loop.map(screen).filter(Boolean);
    for (let k = 0; k < pts.length - 1; k++) {
      const [ax, ay] = pts[k], [bx, by] = pts[k + 1], dx = bx - ax, dy = by - ay, f = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(ax + f * dx - px, ay + f * dy - py);
      if (d < score) { score = d; best = i; }
    }
    if (s.isArea) {
      let hit = false;
      for (let k = 0, j = pts.length - 1; k < pts.length; j = k++) { const [ax, ay] = pts[k], [bx, by] = pts[j]; if ((ay > py) !== (by > py) && px < (bx - ax) * (py - ay) / (by - ay) + ax) hit = !hit; }
      if (hit) inArea = i;
    }
    });
  });
  return best >= 0 ? best : inArea;
}
// move the camera to look at a ground point from a given distance
function flyTo(point, distance, direction) {
  flight = { t: 0, from: camera.position.clone(), fromT: controls.target.clone(), to: point.clone().addScaledVector(direction, distance), toT: point.clone() };
}
const home = { p: camera.position.clone(), t: controls.target.clone() };
$('overview').onclick = () => { select(-1); const d = home.p.clone().sub(home.t); flyTo(home.t, d.length(), d.normalize()); };
// double-click any spot on the ground to zoom in on it
const ray = new THREE.Raycaster();
renderer.domElement.addEventListener('dblclick', e => {
  if (structureAt(e.clientX, e.clientY) >= 0) return;
  ray.setFromCamera({ x: e.clientX / innerWidth * 2 - 1, y: 1 - e.clientY / innerHeight * 2 }, camera);
  const hit = ray.intersectObject(surface)[0];
  if (!hit) return;
  $('spin').checked = false; controls.autoRotate = false;
  const from = camera.position.clone().sub(controls.target);
  flyTo(hit.point, Math.max(220, Math.min(from.length() * .4, 1600)), from.normalize());
});
renderer.domElement.addEventListener('wheel', () => flight = null, { passive: true });
let press = null;
renderer.domElement.addEventListener('pointerdown', e => { press = e.button === 0 ? [e.clientX, e.clientY] : null; flight = null; });
renderer.domElement.addEventListener('pointerup', e => { if (press && Math.hypot(e.clientX - press[0], e.clientY - press[1]) < 6) { const i = structureAt(e.clientX, e.clientY); if (i >= 0 && i !== chosen) goTo(i); else select(i); } press = null; });
renderer.domElement.addEventListener('pointermove', e => { if (!press) renderer.domElement.style.cursor = structureAt(e.clientX, e.clientY) >= 0 ? 'pointer' : 'grab'; });
addEventListener('keydown', e => { if (e.key === 'Escape') select(-1); });
const toggleMenus = () => $('menus').setAttribute('aria-pressed', document.body.classList.toggle('menus'));
$('menus').onclick = toggleMenus;
addEventListener('keydown', e => { if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.matches('textarea, input[type=text]')) toggleMenus(); });

/* ---------------------------------------------------------------- particles and weather */
function soft(inner) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d'), gr = g.createRadialGradient(32, 32, inner, 32, 32, 31);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
}
const dot = soft(14), mist = soft(0);
class Pool {
  constructor(max, size, map) {
    this.max = max; this.items = [];
    this.arr = new Float32Array(max * 3);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.arr, 3));
    this.mat = new THREE.PointsMaterial({ size, map, transparent: true, depthWrite: false });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false; this.points.renderOrder = 4;
    scene.add(this.points);
  }
  add(p) { if (this.items.length < this.max) this.items.push(p); }
  step(fn) {
    let n = 0; const keep = [];
    for (const p of this.items) { const v = fn(p); if (v) { this.arr.set(v, n * 3); n++; keep.push(p); } }
    this.items = keep; this.geo.setDrawRange(0, n); this.geo.attributes.position.needsUpdate = true;
  }
}
const runoffP = new Pool(9000, 16, dot), etP = new Pool(5000, 60, mist), latP = new Pool(7000, 30, dot), rechP = new Pool(5000, 30, dot);
const rainMax = 5000, rainArr = new Float32Array(rainMax * 6), rainGeo = new THREE.BufferGeometry();
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainArr, 3));
const rainLines = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0xd6e6f5, transparent: true, opacity: .42, depthWrite: false }));
rainLines.frustumCulled = false; rainLines.renderOrder = 5; scene.add(rainLines);
let drops = [];
const cloudTex = (() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const g = cv.getContext('2d');
  for (let n = 0; n < 70; n++) {
    const a = Math.random() * 6.28, d = Math.random() ** .6 * 80, x = 128 + Math.cos(a) * d, y = 128 + Math.sin(a) * d * .55, r = 22 + Math.random() * 34;
    const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,.22)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  return new THREE.CanvasTexture(cv);
})();
const clouds = Array.from({ length: 46 }, () => {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, transparent: true, depthWrite: false, opacity: 0 }));
  s.position.set((Math.random() - .5) * 9000, 1850 + Math.random() * 650, (Math.random() - .5) * 8500);
  const k = 1100 + Math.random() * 1500; s.scale.set(k, k * .55, 1); s.renderOrder = 6; scene.add(s); return s;
});

const cells = Array.from({ length: U }, () => []), all = [];
for (let i = 0; i < N; i++) if (inside[i]) { all.push(i); if (unitOf[i]) cells[unitOf[i] - 1].push(i); }
const pick = a => a[(Math.random() * a.length) | 0];
const cum = new Float32Array(U);
function sourceCell(k, d) {
  let s = 0;
  for (let u = 0; u < U; u++) { s += value(k, u, d) * area[u]; cum[u] = s; }
  if (s <= 0) return -1;
  const r = Math.random() * s; let u = 0; while (cum[u] < r) u++;
  return cells[u].length ? pick(cells[u]) : -1;
}
const PER_MM = 150;                                   // particles born per mm of watershed mean, same for all processes
const carry = { runoff: 0, et: 0, lateral: 0, recharge: 0 };
function emit(k, d, days, fn) {
  carry[k] += mean[k][d] * days * PER_MM;
  let n = Math.min(900, Math.floor(carry[k]));
  carry[k] -= Math.floor(carry[k]);
  while (n-- > 0) { const i = sourceCell(k, d); if (i >= 0) fn(i); }
}
const jit = () => (Math.random() - .5) * .8;
const born = i => ({ i, next: down[i], jx: jit(), jz: jit() });
const calmCell = Float32Array.from({ length: N }, (_, i) => inside[i] ? effect(i % NC, (i / NC) | 0)[0] : 0);
const flowStep = (p, dt) => { p.f += dt * p.v * (1 - .88 * calmCell[p.i]); while (p.f >= 1) { if (p.next < 0) return false; p.i = p.next; p.next = down[p.i]; p.f -= 1; if (--p.life <= 0) return false; } return true; };
function flowPos(p, lift) {
  const j = p.next < 0 ? p.i : p.next, c0 = p.i % NC, r0 = (p.i / NC) | 0;
  const c = c0 + (j % NC - c0) * p.f + p.jx * .5, r = r0 + (((j / NC) | 0) - r0) * p.f + p.jz * .5;
  return [X(c), heightAt(c, r) + lift(p), Z(r)];
}
/* Along a deepened nala the circles leave the 30 m flow grid and ride the same curve as the water ribbon, so they
   follow its bends and spread over its widened bed. They return to the grid below the works. */
const TAIL = 14;                                              // cells of ordinary channel followed below the works
const routes = nalas.map(s => {
  const dist = (c, r) => Math.min(...s.reach.map(path => along(path, c, r).d));
  const curves = DATA.streams.filter(q => q.p.length > 1).map(q => {
    let pts = q.p;
    if (heightAt(...pts[0]) < heightAt(...pts[pts.length - 1])) pts = [...pts].reverse();       // run downhill
    const curve = new THREE.CatmullRomCurve3(pts.map(([c, r]) => new THREE.Vector3(c, 0, r)));
    return { o: q.o, pts: Array.from({ length: pts.length * 7 + 1 }, (_, i) => { const v = curve.getPoint(i / (pts.length * 7)); return [v.x, v.z]; }) };
  });
  const touching = curves.filter(q => q.pts.some(([c, r]) => dist(c, r) < .5));
  const order = Math.max(...touching.map(q => q.o)), main = touching.filter(q => q.o === order);   // the nala, not its side streams
  // join the pieces from the top: the first is the one no other piece flows into
  const meets = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < .3;
  let next = main.find(q => !main.some(o => o !== q && meets(o.pts[o.pts.length - 1], q.pts[0])));
  const line = [];
  while (next) {
    main.splice(main.indexOf(next), 1);
    line.push(...next.pts);
    next = main.find(q => meets(line[line.length - 1], q.pts[0])) ||
      (!main.length && line.length < 1500 && curves.find(q => q.o >= order && meets(line[line.length - 1], q.pts[0])));   // carry on downstream
  }
  const near = line.map(([c, r]) => dist(c, r) < 1);
  let last = near.lastIndexOf(true);
  for (let tail = 0; last < line.length - 1 && tail < TAIL; last++) tail += Math.hypot(line[last + 1][0] - line[last][0], line[last + 1][1] - line[last][1]);
  const pts = line.slice(near.indexOf(true), last + 1);
  const run = [0];
  for (let i = 1; i < pts.length; i++) run.push(run[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  // the flow-grid cell where circles rejoin below the works: the one near the end that drains the most land
  const drains = new Float32Array(N);
  all.forEach(i => { for (let j = i, k = 0; j >= 0 && k < 2000; j = down[j], k++) drains[j]++; });
  const [ec, er] = pts[pts.length - 1];
  const exit = all.filter(i => Math.hypot(i % NC - ec, ((i / NC) | 0) - er) < 2).reduce((a, b) => drains[b] > drains[a] ? b : a);
  const half = pts.map(([c, r]) => (3 + order * order * 1.1) / RES * (1 + (s.width / s.channel - 1) * (1 - smooth01((dist(c, r) - .25) / 1.1))));
  return { pts, run, exit, half };
});
// flow-grid cells beside a route: a circle reaching one joins the nala at the nearest point
const joins = new Map();
routes.forEach(route => all.forEach(i => {
  const c = i % NC, r = (i / NC) | 0;
  let best = 2.5, at = -1;
  route.pts.forEach(([x, y], k) => { const d = Math.hypot(x - c, y - r); if (d < best) { best = d; at = k; } });
  if (at >= 0 && route.run[at] < route.run[route.run.length - 1] - .6) joins.set(i, { route, s: route.run[at] });
}));
function ride(p, dt) {
  const { route } = p.ride, { pts, run } = route, end = run[run.length - 1];
  p.ride.s += dt * p.v * .45;
  p.ride.t += dt;
  if (p.ride.s >= end) {                                    // hand back to the flow grid
    p.i = route.exit; p.next = down[p.i]; p.f = 0; p.left = flowPos(p, () => 6);
    p.from = p.ride.last; p.blend = 0; p.ride = null; p.rode = true; p.life = Math.max(p.life, 40);
    return p.from;
  }
  let k = p.ride.k;
  while (run[k + 1] < p.ride.s) k++;
  p.ride.k = k;
  const [ax, ay] = pts[k], [bx, by] = pts[k + 1], len = run[k + 1] - run[k] || 1, f = (p.ride.s - run[k]) / len;
  const x = ax + (bx - ax) * f, y = ay + (by - ay) * f, off = p.ride.across * route.half[k];
  const c = x - (by - ay) / len * off, r = y + (bx - ax) / len * off;
  const to = [X(c), Math.max(heightAt(c, r), heightAt(x, y)) + 8, Z(r)];
  const w = smooth01(p.ride.t / .7);                        // ease from the hillslope into the channel
  return p.ride.last = p.ride.from.map((v, n) => v + (to[n] - v) * w);
}
function runoffMove(p, dt) {
  if (p.ride) return ride(p, dt);
  const join = !p.rode && joins.get(p.i);
  if (join) {
    const from = flowPos(p, () => 6);
    p.ride = { route: join.route, s: join.s, k: 0, t: 0, across: (Math.random() - .5) * 1.5, from, last: from };
    return ride(p, dt);
  }
  if (!flowStep(p, dt)) return null;
  const to = flowPos(p, () => 6);
  if (p.from) {                                             // ease from the channel back onto the grid
    const w = smooth01((p.blend += dt) / .7);
    if (w < 1) return p.from.map((v, n) => v + (to[n] - v) * w);
    p.from = null;
  }
  return to;
}
const cellPos = (p, dy) => { const c = p.i % NC + p.jx, r = ((p.i / NC) | 0) + p.jz; return [X(c), heightAt(c, r) + dy, Z(r)]; };

function update(dt, dayStep, d, level, raining) {
  if (dayStep > 0) {
    if (show.runoff) emit('runoff', d, dayStep, i => runoffP.add(Object.assign(born(i), { f: Math.random(), v: 7 + Math.random() * 5, life: 60 + Math.random() * 220 })));
    if (show.lateral) emit('lateral', d, dayStep, i => latP.add(Object.assign(born(i), { f: Math.random(), v: 1.6 + Math.random() * 1.6, life: 8 + Math.random() * 22, h: Math.random() })));
    if (show.et) emit('et', d, dayStep, i => etP.add(Object.assign(born(i), { t: 0, T: 1.4 + Math.random() })));
    if (show.recharge) emit('recharge', d, dayStep, i => rechP.add(Object.assign(born(i), { t: 0, T: 2.2 + Math.random() })));
  }
  const move = dayStep > 0 ? dt : 0, xr = $('xray').checked;
  runoffP.step(p => runoffMove(p, move));
  latP.step(p => flowStep(p, move) ? flowPos(p, q => -SOIL - ROCK + 10 + q.h * Math.max(15, ROCK * level - 10)) : null);
  etP.step(p => (p.t += move) < p.T ? cellPos(p, 15 + 300 * p.t / p.T) : null);
  rechP.step(p => (p.t += move) < p.T ? cellPos(p, -(SOIL + ROCK + 200) * p.t / p.T) : null);
  runoffP.points.visible = show.runoff; etP.points.visible = show.et;
  latP.points.visible = show.lateral && xr; rechP.points.visible = show.recharge && xr;

  const want = show.rain ? Math.min(rainMax, Math.round(Math.sqrt(raining) * 620)) : 0;
  while (drops.length < want) drops.push({ i: pick(all), h: Math.random() * 1500, jx: jit(), jz: jit(), v: 2100 + Math.random() * 700 });
  let n = 0; const keep = [];
  for (const q of drops) {
    q.h -= q.v * move;
    if (q.h < 0) { if (keep.length >= want) continue; q.i = pick(all); q.h = 1250 + Math.random() * 350; }
    const [x, y, z] = cellPos(q, q.h);
    rainArr.set([x, y, z, x + 14, y + 85, z + 6], n * 6); n++; keep.push(q);
  }
  drops = keep; rainGeo.setDrawRange(0, n * 2); rainGeo.attributes.position.needsUpdate = true;
}
const C = h => new THREE.Color(h);
const SKY = { clearTop: C('#3f7fd0'), clearLow: C('#c5dcef'), dryLow: C('#ecd9ba'), greyTop: C('#4d5a68'), greyLow: C('#8e9aa4') };
function weather(storm, dry, wet, flow, dt, now) {
  skyUni.top.value.copy(SKY.clearTop).lerp(SKY.greyTop, storm);
  skyUni.low.value.copy(SKY.clearLow).lerp(SKY.dryLow, dry * .75).lerp(SKY.greyLow, storm);
  skyUni.clear.value = 1 - storm;
  scene.fog.color.copy(skyUni.low.value);
  const range = Math.max(8000, camera.position.distanceTo(controls.target));   // haze scales with viewing distance
  scene.fog.near = range * (1.18 - .55 * storm); scene.fog.far = range * (4 - 1.6 * storm);
  sun.intensity = 1.65 - 1.2 * storm;
  hemi.intensity = .62 + .18 * storm;
  surfUni.uDry.value = dry; surfUni.uWet.value = Math.max(storm * .75, wet * .35);
  flowUni.uFlow.value = flow; flowUni.uTime.value = now / 1000; flowUni.uLight.value = 1.15 - .45 * storm;
  ripple.offset.set(now / 26000, now / 41000);
  clouds.forEach((s, k) => {
    s.position.x += dt * (35 + (k % 7) * 6); if (s.position.x > 5200) s.position.x = -5200;
    s.material.opacity = ($('clouds').checked ? 1 : 0) * clamp(storm * .95 - (k % 11) * .05 + .03, 0, .5);
    s.material.color.setScalar(1 - storm * .62);
  });
}

/* ---------------------------------------------------------------- time and controls */
const start = new Date(DATA.start + 'T00:00:00Z'), DAY = 864e5;
const dateOf = d => new Date(start.getTime() + d * DAY);
const indexOf = s => Math.round((new Date(s + 'T00:00:00Z') - start) / DAY);
const yearStart = y => Math.max(0, indexOf(`${y}-01-01`)), yearEnd = y => Math.min(ND - 1, indexOf(`${y}-12-31`));
for (let y = start.getUTCFullYear(); y <= dateOf(ND - 1).getUTCFullYear(); y++) $('year').add(new Option(y, y));
const MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
let t = indexOf('2025-06-01'), playing = true, shown = -1;
const view = {};
function snap() { const d = Math.floor(t); Object.assign(view, { level: mean.head[d] / DATA.layer_cm, storm: clamp(Math.sqrt(mean.rain[d] / 25)), wet: wetness[d], flow: channel[d] }); }
snap();
const charts = [$('c1').getContext('2d'), $('c2').getContext('2d')];
function drawCharts(d, y) {
  const a = yearStart(y), b = yearEnd(y), n = b - a + 1, W = 704, H = 148, w = W / n;
  const peak = Math.max(40, ...mean.rain.subarray(a, b + 1));
  charts.forEach(g => g.clearRect(0, 0, W, H));
  let g = charts[0];
  for (let i = a; i <= b; i++) {
    g.fillStyle = '#7f93a6'; const h = mean.rain[i] / peak * (H - 16); g.fillRect((i - a) * w, H - h, Math.max(1, w - .4), h);
    g.fillStyle = '#f47230'; const q = mean.runoff[i] / peak * (H - 16); g.fillRect((i - a) * w, H - q, Math.max(1, w - .4), q);
  }
  g.fillStyle = '#9fb0bd'; g.font = '18px system-ui'; g.fillText(`${Math.round(peak)} mm`, 4, 16);
  g = charts[1]; g.strokeStyle = 'rgba(255,255,255,.15)'; g.lineWidth = 1;
  [0, 1, 2, 3].forEach(m => { const yy = H - 4 - m / 3 * (H - 12); g.beginPath(); g.moveTo(0, yy); g.lineTo(W, yy); g.stroke(); });
  g.strokeStyle = '#3d8ef0'; g.lineWidth = 4; g.beginPath();
  for (let i = a; i <= b; i++) { const yy = H - 4 - mean.head[i] / DATA.layer_cm * (H - 12); i === a ? g.moveTo(0, yy) : g.lineTo((i - a) * w, yy); }
  g.stroke();
  charts.forEach(c => { c.fillStyle = '#fff'; c.fillRect((d - a) * w, 0, 2.5, H); });
}
function readout() {
  const d = Math.floor(t), dt = dateOf(d), y = dt.getUTCFullYear();
  if (d === shown) return;
  shown = d;
  $('date').textContent = `${dt.getUTCDate()} ${MON[dt.getUTCMonth()]} ${y}`;
  PROC.forEach(p => {
    let s = 0; for (let i = yearStart(y); i <= d; i++) s += mean[p.k][i];
    $('t_' + p.k).textContent = mean[p.k][d].toFixed(p.k === 'rain' ? 1 : 2);
    $('y_' + p.k).textContent = s.toFixed(0);
  });
  $('wl').textContent = `${(mean.head[d] / 100).toFixed(2)} m above massive rock`;
  $('year').value = y; $('day').max = yearEnd(y) - yearStart(y); $('day').value = d - yearStart(y);
  drawCharts(d, y);
}
function jump(d) { t = clamp(d, 0, ND - 1); shown = -1; snap(); }
function setPlaying(v) { playing = v; $('play').textContent = v ? 'Pause' : 'Play'; }
$('play').onclick = () => setPlaying(!playing);
$('year').onchange = e => jump(indexOf(`${e.target.value}-06-01`));
$('day').oninput = e => jump(yearStart(+$('year').value) + +e.target.value);
document.querySelectorAll('[data-jump]').forEach(b => b.onclick = () => { jump(indexOf(b.dataset.jump)); setPlaying(true); });
['c1', 'c2'].forEach(id => $(id).onclick = e => { const r = e.target.getBoundingClientRect(), y = +$('year').value; jump(Math.round(yearStart(y) + (e.clientX - r.left) / r.width * (yearEnd(y) - yearStart(y)))); });
function applyView() {
  const x = $('xray').checked, coded = x || $('codes').checked;
  surfaceMats.forEach(m => { m.transparent = x; m.opacity = x ? .5 : 1; m.depthWrite = !x; }); surface.castShadow = !x;
  sheet.visible = x;
  [latP, rechP].forEach(p => { p.mat.depthTest = !x; });
  const map = $('sat').checked ? texture : null;
  surfaceMats.forEach(m => { if (m.map !== map || m.vertexColors === !!map) { m.map = map; m.vertexColors = !map; } m.needsUpdate = true; });
  const paint = { runoff: runoffP, et: etP, lateral: latP, recharge: rechP };
  PROC.forEach(p => {
    const col = coded ? p.col : p.nat; $('sw_' + p.k).style.background = col;
    if (paint[p.k]) paint[p.k].mat.color.set(col);
  });
  runoffP.mat.size = coded ? 20 : 7; runoffP.mat.opacity = coded ? .95 : .5;
  etP.mat.size = coded ? 34 : 85; etP.mat.opacity = coded ? .9 : .11;
  controls.autoRotate = $('spin').checked;
  streamGroup.visible = $('str').checked; village.visible = $('obj').checked; works.visible = $('works').checked;
  renderer.shadowMap.needsUpdate = true;
}
['xray', 'spin', 'sat', 'str', 'obj', 'codes', 'clouds', 'works'].forEach(id => $(id).onchange = applyView);
addEventListener('keydown', e => {
  if (['SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;                 // typing must not trigger shortcuts
  const k = e.key.toLowerCase();
  if (k === ' ') { e.preventDefault(); setPlaying(!playing); }
  else if (k === 'arrowright' || k === 'arrowleft') { e.preventDefault(); jump(Math.floor(t) + (k === 'arrowright' ? 1 : -1) * (e.shiftKey ? 30 : 1)); }
  else if (k === 'x' || k === 'r') { const c = $(k === 'x' ? 'xray' : 'spin'); c.checked = !c.checked; applyView(); }
});
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

// link parameters, e.g. #date=2025-09-15&paused=1&xray=1&spin=0&zoom=0.4
const hash = new URLSearchParams(location.hash.slice(1));
if (hash.has('date')) jump(indexOf(hash.get('date')));
if (hash.get('xray') === '1') $('xray').checked = true;
if (hash.get('spin') === '0') $('spin').checked = false;
if (!SITE && innerWidth < innerHeight) camera.position.sub(controls.target).multiplyScalar(Math.min(2.2, 1.15 * innerHeight / innerWidth)).add(controls.target);
if (hash.has('zoom')) camera.position.sub(controls.target).multiplyScalar(+hash.get('zoom')).add(controls.target);
applyView();
for (let k = 0; k < 90; k++) update(1 / 30, 0.1, Math.floor(t), view.level, mean.rain[Math.floor(t)]);   // water already in motion
if (hash.get('paused') === '1') setPlaying(false);
if (hash.has('height')) stretch(clamp(+hash.get('height') || VX, 1, 5));
if (hash.has('goto')) { $('goto').value = hash.get('goto'); goTo(hash.get('goto')); flight.t = 1; }

let last = performance.now(), tick = 0;
// website: if the computer cannot keep up, draw a little less finely until it can
let timed = 0, since = 0;
function keepSmooth(now) {
  if (now < 6000 || document.hidden) { since = 0; return; }
  if (!since || now - since > 8000) { since = now; timed = 0; return; }
  if (++timed < 60) return;
  const ratio = renderer.getPixelRatio(), least = Math.min(1, devicePixelRatio);
  if (timed * 1000 / (now - since) < 40 && ratio > least) renderer.setPixelRatio(Math.max(least, ratio - .25));
  since = 0;
}
function frame(now) {
  if (SITE) keepSmooth(now);
  const dt = clamp((now - last) / 1000, 0, .08); last = now;      // never negative on the first frame
  let dayStep = 0;
  if (playing) {
    dayStep = dt * +$('speed').value; t += dayStep;
    const y = +($('year').value || 2025);
    if (Math.floor(t) > yearEnd(y)) { if (!$('follow').checked) t = yearStart(y); else if (t >= ND - 1) t = 0; }
    if (t >= ND) t = 0;
  }
  const d = Math.floor(t), ease = Math.min(1, dt * 3);
  view.level += (mean.head[d] / DATA.layer_cm - view.level) * ease;
  view.storm += (clamp(Math.sqrt(mean.rain[d] / 25)) - view.storm) * Math.min(1, dt * 1.6);
  view.wet += (wetness[d] - view.wet) * ease;
  view.flow += (channel[d] - view.flow) * ease;
  if (tick++ % 2 === 0) {
    waterWall.fill(i => tableY(Ys(i), view.level), i => Ys(i) - SOIL - ROCK);
    if (sheet.visible) { for (let i = 0; i < N; i++) sPos[i * 3 + 1] = tableY(base30[i], view.level); sGeo.attributes.position.needsUpdate = true; }
  }
  weather(view.storm, clamp(1 - view.wet * 1.5), view.wet, view.flow, dt, now);
  update(dt, playing ? dayStep : 0, d, view.level, mean.rain[d]);
  pools.forEach(p => p.mesh.position.y = p.bed + p.height * (.15 + .85 * view.flow));      // illustrative water level
  sediment(playing ? dt : 0, view.flow, d);
  if (flight) {
    flight.t = Math.min(1, flight.t + dt / 1.8);
    const k = flight.t * flight.t * (3 - 2 * flight.t);
    camera.position.lerpVectors(flight.from, flight.to, k); controls.target.lerpVectors(flight.fromT, flight.toT, k);
    if (flight.t >= 1) flight = null;
  }
  readout();
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.__marker = i => { const q = spots[i].marker.position.clone().project(camera); return [(q.x + 1) / 2 * innerWidth, (1 - q.y) / 2 * innerHeight]; };
window.__dist = () => camera.position.distanceTo(controls.target);
window.__trees = () => [DATA.trees.length, TREES.length];
window.__nala = () => ({ routes: routes.map(q => ({ points: q.pts.length, metres: Math.round(q.run[q.run.length - 1] * RES), first: q.pts[0], last: q.pts[q.pts.length - 1], exit: [q.exit % NC, (q.exit / NC) | 0] })),
  joinCells: joins.size, riding: runoffP.items.filter(p => p.ride).length, rejoined: runoffP.items.filter(p => p.rode).length });
window.__state = () => ({ day: Math.floor(t), runoff: runoffP.items.length, et: etP.items.length, lateral: latP.items.length, recharge: rechP.items.length, rain: drops.length, flow: +view.flow.toFixed(2), level: +view.level.toFixed(2), calls: renderer.info.render.calls, triangles: renderer.info.render.triangles });
