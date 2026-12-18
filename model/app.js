'use strict';
/* The 3D watershed of the website. Uses three.js and its MapControls. */
THREE.ColorManagement.legacyMode = false;
const $ = id => document.getElementById(id);
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;
const NC = DATA.cols, NR = DATA.rows, N = NC * NR, RES = DATA.res, F = DATA.fine, FC = NC * F, FR = NR * F;
const VX = 1.5;                                                   // vertical stretch of the terrain
const elev = new Int16Array(bytes(DATA.elev)), inside = new Uint8Array(bytes(DATA.inside));
const fineZ = Float32Array.from(new Uint16Array(bytes(DATA.fineElev)), v => v * 10 / DATA.fineScale);      // decimetres
const fineBits = new Uint8Array(bytes(DATA.fineIn)), fineIn = k => (fineBits[k >> 3] >> (7 - (k & 7))) & 1;      // drawn ground, from the boundary line
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
/* ---------------------------------------------------------------- renderer, sky, light */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
const SITE = window.SITE;                                 // picture tiles, phone or computer (loader)
renderer.setPixelRatio(SITE.phone ? Math.min(devicePixelRatio, 1.75) : clamp(devicePixelRatio, 1.5, 2));      // drawn finer than the screen for crisp detail
renderer.setSize(innerWidth, innerHeight);
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
document.body.prepend(renderer.domElement);
renderer.domElement.addEventListener('webglcontextlost', () => window.modelLost());
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xb9d2ea, 9000, 30000);
const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 8, 80000);
camera.position.set(3100, 4300, 6700);
const controls = new THREE.MapControls(camera, renderer.domElement);
controls.target.set(0, 0, 150);
if (innerWidth < innerHeight) camera.position.set(-.33, .95, 1).setLength(16500).add(controls.target);      // upright screens look along the valley, so that all of it fits
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * .49;
controls.minDistance = 90;
controls.maxDistance = 21000;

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
{ const n = SITE.phone ? 2048 : renderer.capabilities.maxTextureSize >= 16384 ? 8192 : 4096; sun.shadow.mapSize.set(n, n); }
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
const smooth01 = v => { v = clamp(v); return v * v * (3 - 2 * v); };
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
surfaceMat.onBeforeCompile = sh => {               // ground colour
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
/* The land is drawn in tiles. Each starts with the overall picture and changes to its own full-detail picture
   once that has arrived. */
if (SITE.tiles.length) {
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
  // full-detail pictures are held only for the land near the camera: from further off the overall picture is as sharp
  const NEAR = 3200, MOST = 5, wide = NC * RES / tx, deep = NR * RES / ty;
  const tiles = surfaceMats.filter(m => SITE.tiles[m.userData.n]).map(m => {
    const n = m.userData.n; return { own: m.userData.own, pic: SITE.tiles[n], x: X(-.5) + (n % tx + .5) * wide, z: Z(-.5) + ((n / tx | 0) + .5) * deep, held: null };
  });
  const away = q => Math.hypot(Math.max(0, Math.abs(camera.position.x - q.x) - wide / 2), Math.max(0, Math.abs(camera.position.z - q.z) - deep / 2), camera.position.y - controls.target.y)
    + .5 * Math.hypot(controls.target.x - q.x, controls.target.z - q.z);       // the land looked at comes first
  const drop = q => { q.own.uSharp.value = 0; q.own.uTile.value = blank; q.held.dispose(); q.held = null; };
  const next = () => {
    const near = tiles.map(q => [away(q), q]).sort((a, b) => a[0] - b[0]), held = near.filter(q => q[1].held), want = near.find(q => !q[1].held && q[0] < NEAR);
    const far = held[held.length - 1];
    if (!want || (held.length >= MOST && far[0] < want[0] + 300)) { setTimeout(next, 250); return; }
    const q = want[1];
    new THREE.TextureLoader().load(q.pic.src, t => {
      if (held.length >= MOST) drop(far[1]);
      t.encoding = THREE.sRGBEncoding; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
      renderer.initTexture(t);
      q.held = t; q.own.uTile.value = t; q.own.uBox.value.set(...q.pic.box);
      const from = performance.now(), fade = () => { if (q.held !== t) return; q.own.uSharp.value = clamp((performance.now() - from) / 500); if (q.own.uSharp.value < 1) requestAnimationFrame(fade); }; fade();
      setTimeout(next, 60);
    }, undefined, () => setTimeout(next, 3000));
  };
  setTimeout(next, 500);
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
const FLOW = .5;                                          // how full the streams are drawn, 0 to 1 (illustration)
const layers = [[Ys, i => Ys(i) - SOIL, soilTex], [i => Ys(i) - SOIL, i => Ys(i) - SOIL - ROCK, weatherTex], [i => Ys(i) - SOIL - ROCK, () => BASE, basaltTex]]
  .map(([top, bottom, map]) => { const w = walls(top, bottom, { map }, 0); return () => w.fill(top, bottom); });
const tableY = (y, h) => y - SOIL - ROCK + ROCK * clamp(h);
const waterTop = i => tableY(Ys(i), DATA.level), waterFoot = i => Ys(i) - SOIL - ROCK;
const waterWall = walls(waterTop, waterFoot, { color: 0x1d78e8, transparent: true, opacity: .62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }, 1);
const fillWater = () => waterWall.fill(waterTop, waterFoot);
/* ---------------------------------------------------------------- streams: flowing water ribbons */
const flowUni = { uTime: { value: 0 }, uFlow: { value: 0 }, uLight: { value: 1 } };
const streamGroup = new THREE.Group(); scene.add(streamGroup);
const inLake = (c, r) => { let hit = false; for (let i = 0, j = DATA.lake.length - 1; i < DATA.lake.length; j = i++) { const [ax, ay] = DATA.lake[i], [bx, by] = DATA.lake[j]; if ((ay > r) !== (by > r) && c < (bx - ax) * (r - ay) / (by - ay) + ax) hit = !hit; } return hit; };      // streams end where the reservoir begins
[1, 2, 3, 4, 5].forEach(order => {
  const p = [], t = [], idx = [];
  DATA.streams.filter(s => s.o === order).forEach(s => {
    let pts = s.p;
    if (pts.length < 2) return;
    if (heightAt(...pts[0]) < heightAt(...pts[pts.length - 1])) pts = [...pts].reverse();       // run downhill
    const curve = new THREE.CatmullRomCurve3(pts.map(([c, r]) => new THREE.Vector3(c, 0, r)));
    const n = pts.length * 2, wid = (3 + order * order * 1.1) / RES;
    let run = 0, prev = null, wasIn = false, cut = idx.length, from = 0, shore = false;       // the piece being drawn: where it starts, and whether it began at the reservoir
    const scrap = () => { if (run - from < 100) idx.length = cut; };
    const start = p.length / 3;
    for (let i = 0; i <= n; i++) {
      const q = curve.getPoint(i / n), d = curve.getTangent(i / n);
      const sx = -d.z * wid / 2, sz = d.x * wid / 2;
      if (prev) run += q.distanceTo(prev) * RES; prev = q;
      const isIn = inLake(q.x, q.z);
      [-1, 0, 1].forEach(side => {
        const c = q.x + sx * side * 2, r = q.z + sz * side * 2;
        p.push(X(c), heightAt(q.x, q.z) + 2.2, Z(r)); t.push(run / 60, (side + 1) / 2);
      });
      if (i && !isIn && !wasIn) { const a = start + (i - 1) * 3, b = a + 3; idx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2); }
      if (isIn) { if (!wasIn) scrap(); cut = idx.length; from = run; shore = true; }
      wasIn = isIn;
    }
    if (shore) scrap();
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(t, 2));
  g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: Object.assign({ uOrder: { value: order } }, flowUni), transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `uniform float uTime,uFlow,uOrder,uLight; varying vec2 v;
      float h(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      void main(){
        float wet = clamp(uFlow*1.35 - (5.-uOrder)*.12*(1.-uFlow), 0., 1.);
        float half_ = abs(v.y-.5)*2.; float edge = 1. - smoothstep(wet*.85+.08, wet*.85+.16, half_);
        float a = n(vec2(v.x*2.2 - uTime*(1.2+3.*uFlow), v.y*5.)), b = n(vec2(v.x*5.5 - uTime*(2.4+5.*uFlow), v.y*9.+4.));
        vec3 clear = vec3(.002,.030,.075), mud = vec3(.085,.040,.010);
        float silt = smoothstep(.55,1.,uFlow)*.78;
        vec3 c = mix(clear, mud, silt);
        c = mix(c, vec3(.006,.095,.19), clamp((1.-half_)*.45*(1.-uFlow*.7), 0., 1.));
        c += vec3(.030,.085,.15)*pow(a*b,2.)*(.6+1.1*uFlow);
        c += vec3(.22,.23,.22)*smoothstep(.86,.99,a*b*1.25)*smoothstep(.7,1.,uFlow);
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

/* ---------------------------------------------------------------- structures seen on the image
   Places where the stream bed rises in the 2 m DEM and a road, bund, embankment or the dam shows on the Mapbox image.
   A numbered pin on a short stick; the pins keep their size on screen and are hidden by hills in front of them. */
const STICK = 28;                                          // metres, not stretched by the height slider
const markGroup = new THREE.Group(); scene.add(markGroup);
const pin = n => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.fillStyle = '#eeb480'; g.fill(); g.lineWidth = 9; g.strokeStyle = '#34454c'; g.stroke();
  g.fillStyle = '#34454c'; g.font = `bold ${n > 9 ? 54 : 62}px system-ui, Segoe UI, Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(n, 64, 68);
  const t = new THREE.CanvasTexture(cv); t.encoding = THREE.sRGBEncoding; t.anisotropy = 4;
  return t;
};
const marks = (DATA.marks || []).map(m => {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: pin(m.n), sizeAttenuation: false, toneMapped: false, fog: false, transparent: true }));
  s.scale.set(.034, .034, 1); s.center.set(.5, 0); s.renderOrder = 6; s.userData = m;
  const stick = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, STICK, 0)]), new THREE.LineBasicMaterial({ color: 0x34454c, toneMapped: false, fog: false }));
  stick.renderOrder = 5;
  markGroup.add(s, stick);
  return { m, s, stick };
});
function placeMarks() {                                    // the group cancels the vertical stretch so that pins and sticks keep their shape
  markGroup.scale.y = 1 / lift;
  marks.forEach(({ m, s, stick }) => {
    const x = X(m.c), z = Z(m.r), y = heightAt(m.c, m.r) * lift;
    stick.position.set(x, y, z); s.position.set(x, y + STICK, z);
  });
}

/* ---------------------------------------------------------------- terrain height */
let flight = null;
/* Height slider: the whole scene is stretched, then the underground layers and the sky are put back to their own size,
   so only the land and its streams rise. `lift` is the stretch relative to the heights built above. */
let lift = 1;
const sunHeight = sun.position.y;
function stretch(times) {
  const before = lift; lift = times / VX;
  scene.scale.y = lift;
  SOIL = 34 / lift; ROCK = 240 / lift; BASE = -560 / lift;
  layers.forEach(refill => refill()); fillWater(); placeMarks();
  sky.scale.y = 1 / lift; sun.position.y = sunHeight / lift;
  const rise = controls.target.y * (lift / before - 1);      // the point looked at stays on the ground
  controls.target.y += rise; camera.position.y += rise; flight = null;
  renderer.shadowMap.needsUpdate = true;
  $('rise').value = times; $('riseN').textContent = `${(+times).toFixed(1)}\u00d7`;
}
{
  let asked = null;                                         // at most one redraw per frame while the slider is dragged
  $('rise').oninput = e => { if (asked === null) requestAnimationFrame(() => { stretch(asked); asked = null; }); asked = +e.target.value; };
  $('riseT').onclick = () => stretch(1);
}
/* ---------------------------------------------------------------- moving through the watershed
   Mouse: drag moves over the land, right-drag turns, the wheel goes towards the place under the pointer, double-click flies there.
   Touch: one finger moves, two fingers turn and zoom. Keys: arrows or WASD move, Q and E turn, R and F tilt, + and - zoom. */
const canvas = renderer.domElement, HALF_X = NC * RES / 2, HALF_Z = NR * RES / 2;
const ground = (x, z) => heightAt(x / RES + (NC - 1) / 2, z / RES + (NR - 1) / 2) * lift;
const onLand = (x, z) => { const c = Math.round(x / RES + (NC - 1) / 2), r = Math.round(z / RES + (NR - 1) / 2); return c >= 0 && r >= 0 && c < NC && r < NR && inside[r * NC + c] === 1; };
const reach = () => camera.position.distanceTo(controls.target);
function pick(px, py) {                                   // the place on the land under a screen point
  const d = new THREE.Vector3(px / innerWidth * 2 - 1, 1 - py / innerHeight * 2, .5).unproject(camera).sub(camera.position).normalize(), p = camera.position.clone();
  for (let n = 0, far = 0; n < 500 && far < 40000; n++) {
    const land = onLand(p.x, p.z), above = land ? p.y - ground(p.x, p.z) : 60;
    if (land && above < 1) return p;
    const step = Math.max(2, above * .4); p.addScaledVector(d, step); far += step;
  }
  if (d.y < -.02) return camera.position.clone().addScaledVector(d, (controls.target.y - camera.position.y) / d.y);
  return null;
}
let zoom = 0, anchor = null;
addEventListener('wheel', e => {
  if (e.target !== canvas) return;
  e.preventDefault(); e.stopPropagation(); flight = null;
  anchor = pick(e.clientX, e.clientY) || controls.target.clone();
  zoom = clamp(zoom + clamp(e.deltaY * (e.deltaMode === 1 ? 30 : 1), -240, 240) * .0016, -1.2, 1.2);
}, { capture: true, passive: false });
function zoomBy(amount, at) {
  const f = Math.exp(amount), near = reach() * f;
  if (near > controls.maxDistance) return;
  if (near < 130 && f < 1) {                               // close to the ground the wheel carries you forward
    const move = at.clone().sub(camera.position).multiplyScalar(1 - f); move.y = 0;
    camera.position.add(move); controls.target.add(move); return;
  }
  camera.position.sub(at).multiplyScalar(f).add(at); controls.target.sub(at).multiplyScalar(f).add(at);
}
canvas.addEventListener('dblclick', e => {
  const to = pick(e.clientX, e.clientY); if (!to) return;
  const back = camera.position.clone().sub(controls.target);
  flight = { t: 0, from: camera.position.clone(), fromT: controls.target.clone(), to: to.clone().add(back.setLength(Math.max(180, back.length() * .35))), toT: to };
});
canvas.addEventListener('pointerdown', e => { flight = null; zoom = 0; $('hint').classList.add('gone'); });
canvas.style.cursor = 'grab';
const held = new Set(), KEYS = ['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd', 'q', 'e', 'r', 'f', '+', '=', '-'];
addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (e.target.tagName === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey || !KEYS.includes(k)) return;
  e.preventDefault(); held.add(k); flight = null; $('hint').classList.add('gone');
});
document.querySelectorAll('#pad [data-k]').forEach(b => {         // the buttons act for as long as they are held
  const k = b.dataset.k, off = () => held.delete(k);
  b.addEventListener('pointerdown', e => { b.setPointerCapture(e.pointerId); flight = null; held.add(k); });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(n => b.addEventListener(n, off));
  b.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flight = null; held.add(k); } });
  b.addEventListener('keyup', off); b.addEventListener('blur', off);
  b.addEventListener('contextmenu', e => e.preventDefault());
});
placeMarks();
// a click (not a drag) on a pin flies to it and says what was seen there
const ray = new THREE.Raycaster(); ray.camera = camera;
const pinAt = (px, py) => {
  if (!markGroup.visible) return null;
  ray.setFromCamera(new THREE.Vector2(px / innerWidth * 2 - 1, 1 - py / innerHeight * 2), camera);
  const hit = ray.intersectObjects(marks.map(k => k.s))[0];
  return hit ? hit.object.userData : null;
};
function showMark(m) {
  $('markT').textContent = `${m.n}. ${m.what[0].toUpperCase()}${m.what.slice(1)}`;
  $('markD').textContent = `Stream ${m.stream}: the bed rises ${m.rise.toFixed(1)} m over ${Math.round(m.len)} m in the 2 m terrain. Seen on the Mapbox image; not checked in the field.`;
  $('mark').hidden = false;
  const at = new THREE.Vector3(X(m.c), heightAt(m.c, m.r) * lift, Z(m.r)), back = camera.position.clone().sub(controls.target);
  flight = { t: 0, from: camera.position.clone(), fromT: controls.target.clone(), to: at.clone().add(back.setLength(420)), toT: at };
}
{
  let down = null;
  canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const m = pinAt(e.clientX, e.clientY); if (m) showMark(m);
  });
  canvas.addEventListener('pointermove', e => { if (e.buttons === 0) canvas.style.cursor = pinAt(e.clientX, e.clientY) ? 'pointer' : 'grab'; });
  $('markX').onclick = () => { $('mark').hidden = true; };
  $('marksOn').onchange = e => { markGroup.visible = e.target.checked; if (!e.target.checked) $('mark').hidden = true; };
}
const home = { p: camera.position.clone(), t: controls.target.clone() };
$('home').onclick = () => { held.clear(); zoom = 0; flight = { t: 0, from: camera.position.clone(), fromT: controls.target.clone(), to: home.p.clone(), toT: home.t.clone() }; };
addEventListener('keyup', e => held.delete(e.key.toLowerCase()));
addEventListener('blur', () => held.clear());
const UP = new THREE.Vector3(0, 1, 0);
function travel(dt) {
  const on = (...k) => k.some(q => held.has(q)) ? 1 : 0, ahead = controls.target.clone().sub(camera.position); ahead.y = 0; ahead.normalize();
  const side = new THREE.Vector3(-ahead.z, 0, ahead.x), speed = Math.max(60, reach() * .7) * dt;
  const move = ahead.multiplyScalar(on('w', 'arrowup') - on('s', 'arrowdown')).addScaledVector(side, on('d', 'arrowright') - on('a', 'arrowleft')).multiplyScalar(speed);
  camera.position.add(move); controls.target.add(move);
  const turn = on('q') - on('e'); if (turn) camera.position.sub(controls.target).applyAxisAngle(UP, turn * dt * .9).add(controls.target);
  const tilt = on('r') - on('f');
  if (tilt) { const q = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target)); q.phi = clamp(q.phi - tilt * dt * .7, .02, controls.maxPolarAngle); camera.position.setFromSpherical(q).add(controls.target); }
  const closer = on('-') - on('+', '='); if (closer) zoomBy(closer * dt * 1.4, controls.target.clone());
  if (Math.abs(zoom) > .001) { const part = zoom * Math.min(1, dt * 9); zoom -= part; zoomBy(part, anchor); }
}
function stayOnLand(dt) {                                 // the point looked at follows the ground, and the camera never goes under it
  const c = controls.target, x = clamp(c.x, -HALF_X, HALF_X) - c.x, z = clamp(c.z, -HALF_Z, HALF_Z) - c.z;
  c.x += x; camera.position.x += x; c.z += z; camera.position.z += z;
  if (!flight && onLand(c.x, c.z) && reach() < 6000) { const y = (ground(c.x, c.z) - c.y) * Math.min(1, dt * 5); c.y += y; camera.position.y += y; }
  const p = camera.position;
  if (onLand(p.x, p.z)) { const low = ground(p.x, p.z) + 30; if (p.y < low) { p.y = low; camera.lookAt(c); } }
}

/* ---------------------------------------------------------------- light and drawing */
const SKY_TOP = new THREE.Color('#3f7fd0'), SKY_LOW = new THREE.Color('#c5dcef');
skyUni.top.value.copy(SKY_TOP); skyUni.low.value.copy(SKY_LOW); scene.fog.color.copy(SKY_LOW);
sun.intensity = 1.65; surfUni.uDry.value = 0; surfUni.uWet.value = .3;
flowUni.uFlow.value = FLOW; flowUni.uLight.value = 1.15;
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
renderer.shadowMap.needsUpdate = true;

// if the computer cannot keep up, draw a little less finely until it can
let timed = 0, since = 0;
document.addEventListener('visibilitychange', () => { since = 0; });
function keepSmooth(now) {
  if (!since) { since = now; timed = 0; return; }
  if (++timed < 60 && now - since < 3000) return;
  const ratio = renderer.getPixelRatio(), least = Math.min(1, devicePixelRatio);
  if (timed * 1000 / (now - since) < 40 && ratio > least) renderer.setPixelRatio(Math.max(least, ratio - .25));
  since = 0;
}
let last = performance.now(), lastView = '', moved = 0, drawn = 0;
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, .08); last = now;
  keepSmooth(now);
  flowUni.uTime.value = now / 1000;
  if (flight) {
    flight.t = Math.min(1, flight.t + dt / 1.6);
    const k = smooth01(flight.t);
    camera.position.lerpVectors(flight.from, flight.to, k); controls.target.lerpVectors(flight.fromT, flight.toT, k);
    if (flight.t >= 1) flight = null;
  }
  travel(dt);
  controls.update();
  stayOnLand(dt);
  const range = Math.max(8000, reach()); scene.fog.near = range * 1.18; scene.fog.far = range * 4;      // haze scales with viewing distance
  // when the view is still only the streams move, so it is drawn less often and the graphics card can rest
  const view = [...camera.position.toArray(), ...camera.quaternion.toArray(), scene.scale.y, innerWidth, innerHeight].join();
  if (view !== lastView) { lastView = view; moved = now; }
  if (now - moved < 400 || now - drawn > 48) { drawn = now; renderer.render(scene, camera); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.modelReady = true;
