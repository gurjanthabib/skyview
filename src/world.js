import * as THREE from 'three';
import SunCalc from 'suncalc';
import { cloudNoise } from './noise.js';
import { loadGround } from './tiles.js';
import * as S from './shaders.js';

const V3 = THREE.Vector3, clamp = (x, a, b) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
// SunCalc azimuth is measured from south towards west
const toDir = ({ azimuth: a, altitude: h }) => new V3(-Math.sin(a) * Math.cos(h), Math.sin(h), Math.cos(a) * Math.cos(h));
export const sunPos = (t, lat, lon) => SunCalc.getPosition(new Date(t), lat, lon);

// Same air model as the sky shader, used on the CPU for the colour of sunlight
function sunlight(alt, mie) {
  const R = 6371, A = 6451, px = 0, py = R + .3, dx = Math.cos(alt), dy = Math.sin(alt), b = py * dy, L = -b + Math.sqrt(b * b - py * py + A * A); let r = 0, m = 0, o = 0;
  for (let i = 0; i < 32; i++) { const a = ((i + 1) / 32) ** 2 * L, c = (i / 32) ** 2 * L, t = (a + c) / 2, d = a - c, h = Math.max(0, Math.hypot(px + dx * t, py + dy * t) - R); r += Math.exp(-h / 8) * d; m += Math.exp(-h / 1.2) * d; o += Math.max(0, 1 - Math.abs(h - 25) / 15) * d; }
  return [[5.8, .65], [13.5, 1.88], [33.1, .085]].map(([br, bo]) => Math.exp(-(br * 1e-3 * r + mie * 1.1 * m + bo * 1e-3 * o)));
}
const quadGeo = () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); return g; };

export class World {
  constructor(canvas, { reduced = false } = {}) {
    this.reduced = reduced; this.canvas = canvas;
    const r = this.r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', depth: false });
    r.autoClear = false; r.outputColorSpace = THREE.LinearSRGBColorSpace; this.small = Math.min(screen.width, screen.height) < 700;
    this.cam = new THREE.PerspectiveCamera(48, 1, .05, 900); this.pcam = new THREE.PerspectiveCamera(48, 1, .1, 60);
    this.view = { az: 0, alt: .85, pitch: .09, tAz: 0, tAlt: .85, tPitch: .09 }; this.pad = 0;
    const u = this.u = {}; const U = o => { for (const k in o) u[k] = { value: o[k] }; };
    U({ uSun: new V3(0, 1, 0), uMoon: new V3(0, -1, 0), uSunCol: new THREE.Color(), uMoonCol: new THREE.Color(), uAmb: new THREE.Color(), uFogCol: new THREE.Color(), uFogB: .05, uFogH: 1.2, uGround: 0, uTime: 0, uNight: 0, uShade: 1, uSky: null, uNoise: cloudNoise(64),
      uCover: 0, uBase: 1.5, uTop: 2.6, uDens: 1, uFlash: 0, uWind: new V3(), uFlashPos: new V3(0, 2, 0), uCam: new V3(), uInv: new THREE.Matrix4(), uPrev: new THREE.Matrix4(), uHigh: 0, uMid: 0, uPhase: 0, uStar: 0, uMie: .004, uMoonI: 0,
      uWet: 0, uSnow: 0, uCity: 0, uDepth: null, uHist: null, uFrame: 0, uBlend: 1, uRes: new THREE.Vector2(), uSteps: this.small ? 64 : 110, uScene: null, uCloud: null, uExp: 1, uGrey: 0,
      uS0: null, uS1: null, uS2: null, uN0: null, uN1: null, uL: null, uS0m: new V3(), uS1m: new V3(), uS2m: new V3(), uN0m: new V3(), uN1m: new V3(), uLm: new V3(), uKind: 0, uAmount: 0, uVel: new V3(), uBox: new V3(26, 20, 26), uOff: new V3(), uCol: new THREE.Color(), uAlpha: .3 });
    const M = (v, f, o = {}) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: v, fragmentShader: f, uniforms: u, depthTest: false, depthWrite: false, ...o });
    const geo = quadGeo(); this.full = new THREE.Mesh(geo); this.full.frustumCulled = false; this.fs = new THREE.Scene(); this.fs.add(this.full); this.oc = new THREE.Camera();
    this.m = { lut: M(S.QUAD, S.SKY_LUT), clouds: M(S.QUAD, S.CLOUDS), final: M(S.QUAD, S.FINAL) };
    const HF = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.lut = new THREE.WebGLRenderTarget(256, 128, { ...HF, wrapS: THREE.RepeatWrapping }); u.uSky.value = this.lut.texture;
    this.main = new THREE.WebGLRenderTarget(4, 4, { ...HF, depthBuffer: true, samples: this.small ? 0 : 2 }); this.main.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.cl = [0, 1].map(() => new THREE.WebGLRenderTarget(4, 4, HF));
    this.scene = new THREE.Scene(); const sky = new THREE.Mesh(geo, M(S.QUAD, S.SKY)); sky.frustumCulled = false; sky.renderOrder = -1; this.scene.add(sky);
    this.ground = new THREE.Mesh(this.grid(), M(S.GROUND_V, S.GROUND_F, { depthTest: true, depthWrite: true })); this.ground.frustumCulled = false; this.ground.visible = false; this.scene.add(this.ground);
    this.bolt = new THREE.Mesh(new THREE.BufferGeometry(), M(S.BOLT_V, S.BOLT_F, { depthTest: true, blending: THREE.AdditiveBlending, transparent: true, side: THREE.DoubleSide })); this.bolt.frustumCulled = false; this.bolt.visible = false; this.scene.add(this.bolt);
    // precipitation
    const n = this.small ? 3500 : 9000, g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(n * 3).map(Math.random), 3)); g.setAttribute('aR', new THREE.InstancedBufferAttribute(new Float32Array(n).map(Math.random), 1)); g.instanceCount = n;
    this.pr = new THREE.Mesh(g, M(S.PRECIP_V, S.PRECIP_F, { transparent: true, side: THREE.DoubleSide })); this.pr.frustumCulled = false; this.ps = new THREE.Scene(); this.ps.add(this.pr);
    this.floor = 0; this.height = () => 0; this.cur = null; this.tgt = null; this.scale = 1; this.ft = 16; this.frame = 0; this.last = performance.now(); this.pt = 0; this.nextFlash = 2; this.off = new V3();
    this.controls(); canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.dead = true; this.onLost?.(); });
    this.loop = this.loop.bind(this); requestAnimationFrame(this.loop);
  }
  // Rings that get wider with distance: fine detail nearby, reaching 300 km to the horizon
  grid() {
    const NR = this.small ? 220 : 340, NA = this.small ? 320 : 540, p = new Float32Array((NR + 1) * NA * 3), ix = new Uint32Array(NR * NA * 6); let k = 0;
    for (let i = 0; i <= NR; i++) { const r = 300 * (Math.exp(6.2 * i / NR) - 1) / (Math.exp(6.2) - 1); for (let j = 0; j < NA; j++) { const a = j / NA * 6.283185; p[k++] = r * Math.cos(a); p[k++] = 0; p[k++] = r * Math.sin(a); } }
    k = 0; for (let i = 0; i < NR; i++) for (let j = 0; j < NA; j++) { const a = i * NA + j, b = i * NA + (j + 1) % NA, c = a + NA, d = b + NA; ix[k++] = a; ix[k++] = b; ix[k++] = c; ix[k++] = b; ix[k++] = d; ix[k++] = c; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setIndex(new THREE.BufferAttribute(ix, 1)); return g;
  }
  controls() {
    const c = this.canvas, v = this.view, pts = new Map(); let pinch = 0; const page = () => innerWidth <= 900; // on phones, up and down scrolls the page
    const ta = () => { c.style.touchAction = page() ? 'pan-y' : 'none'; }; ta(); addEventListener('resize', ta);
    c.addEventListener('pointerdown', e => { pts.set(e.pointerId, e); c.setPointerCapture(e.pointerId); c.classList.add('drag'); });
    c.addEventListener('pointermove', e => { const p = pts.get(e.pointerId); if (!p) return; const dx = e.clientX - p.clientX, dy = e.clientY - p.clientY; pts.set(e.pointerId, e);
      if (pts.size === 1) { v.tAz -= dx * .0042; if (!(page() && e.pointerType === 'touch')) v.tPitch = clamp(v.tPitch + dy * .0028, -.9, 1.1); }
      else { const [a, b] = [...pts.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); if (pinch) this.zoom(pinch / d); pinch = d; } });
    const up = e => { pts.delete(e.pointerId); pinch = 0; if (!pts.size) c.classList.remove('drag'); }; c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', e => { if (page() && !e.ctrlKey) return; e.preventDefault(); this.zoom(Math.exp(e.deltaY * .0012)); }, { passive: false });
    c.addEventListener('keydown', e => { const k = { ArrowLeft: () => v.tAz += .15, ArrowRight: () => v.tAz -= .15, ArrowUp: () => v.tPitch = clamp(v.tPitch + .08, -.9, 1.1), ArrowDown: () => v.tPitch = clamp(v.tPitch - .08, -.9, 1.1), '+': () => this.zoom(.8), '=': () => this.zoom(.8), '-': () => this.zoom(1.25) }[e.key]; if (k) { k(); e.preventDefault(); } });
  }
  zoom(f) { const v = this.view, a = v.tAlt; v.tAlt = clamp(a * f, .35, 16); v.tPitch = clamp(v.tPitch - (Math.log(v.tAlt / a)) * .13, -.9, 1.1); }
  resetView() { Object.assign(this.view, { tAlt: .85, tPitch: .09 }); }
  heading() { const d = new V3(); this.cam.getWorldDirection(d); return (Math.atan2(d.x, -d.z) * 180 / Math.PI + 360) % 360; }

  async setPlace(lat, lon, onProgress) {
    this.abort?.abort(); const ab = this.abort = new AbortController(); this.lat = lat; this.lon = lon; this.ground.visible = false; this.height = () => 0; this.floor = 0; this.u.uGround.value = 0; this.fresh = this.sky = true;
    const g = await loadGround(lat, lon, Math.min(8, this.r.capabilities.getMaxAnisotropy()), onProgress, ab.signal, this.small); if (ab.signal.aborted) return false;
    const u = this.u, old = ['uS0', 'uS1', 'uS2', 'uN0', 'uN1', 'uL'].map(k => u[k].value), set = (k, t) => { u[k].value = t.tex; u[k + 'm'].value.set(t.off[0], t.off[1], t.scale); };
    u.uS0.value = u.uL.value = null; u.uS0m.value.set(-1, -1, 0); u.uLm.value.set(-1, -1, 0); g.sat.forEach((t, i) => set('uS' + (i + 1), t)); g.normals.forEach((t, i) => set('uN' + i, t)); old.forEach(t => t?.dispose());
    const p = this.ground.geometry.attributes.position; for (let i = 0; i < p.count; i++) p.array[i * 3 + 1] = g.height(p.array[i * 3], p.array[i * 3 + 2]); p.needsUpdate = true;
    this.height = g.height; u.uGround.value = g.height(0, 0); this.ground.visible = true; this.fresh = true;
    // Clouds clear the hills around the place, and the first view starts from low ground looking towards the most interesting terrain
    const hs = []; for (let i = 0; i < 400; i++) { const a = i * 2.39996, q = Math.sqrt(i / 400) * 9; hs.push(g.height(q * Math.cos(a), q * Math.sin(a))); } this.floor = hs.sort((a, b) => a - b)[330];
    let top = -1e9; for (let i = 0; i < 36; i++) { const a = i / 36 * 6.2832, dx = Math.sin(a), dz = -Math.cos(a); let near = 0, far = 0, sea = 0; for (let q = -6.4; q < 0; q += .4) near = Math.max(near, g.height(dx * q, dz * q)); for (let q = 2; q < 45; q += 1.5) { const y = g.height(dx * q, dz * q); far = Math.max(far, y - q * .01); if (y <= 0) sea++; }
      const score = -(near - u.uGround.value) * 2.2 + Math.min(far, 5) + Math.min(sea, 14) * .02; if (score > top) { top = score; this.bestAz = a; } }
    this.view.tAz = this.view.az = this.bestAz; this.resetView();
    const s = await g.sharp; if (ab.signal.aborted) { s.near.tex.dispose(); s.lights.tex.dispose(); return false; } set('uS0', s.near); set('uL', s.lights); return true;
  }
  // w: values from engine.at(); t: moment shown
  setWeather(w, t, snap) {
    const c = w.cloud / 100, rainy = w.rainVis > 0, thunder = w.vThunderS >= .35 ? smooth(.3, .7, w.vThunderS) : 0, low = clamp(Math.max(w.low / 100, rainy ? .82 : 0, thunder ? .85 : 0), 0, 1);
    const base = clamp((w.temp - w.dew) * .125, .6, 2.4) + .7, thick = mix(mix(.55, 1.25, smooth(.1, .55, low)), 1.1, smooth(.75, 1, low)) + (rainy ? .9 : 0) + thunder * 4 + clamp(w.cape / 1500, 0, 1) * .8;
    // Haze is drawn thinner than measured between 1 and 15 km so the land stays recognisable; real fog stays thick
    const see = v => v >= 15 ? v : v < .8 ? v * 1.2 : mix(Math.min(15, 8.5 * Math.pow(v, .3)), v, smooth(11, 15, v)) * mix(.4, 1, smooth(.8, 2, v));
    this.tgt = { low: clamp(low * .98, 0, 1), mid: w.mid / 100, high: w.high / 100, base, top: base + thick, dens: .8 + (rainy ? .5 : 0) + thunder * .7, rain: w.rainVis, snow: w.snowVis, vis: see(rainy ? Math.min(w.vis, 26 / (1 + w.rain * .8)) : w.vis), fog: w.vis < 1.5 ? 1 : 0, wx: Math.sin(w.dir * Math.PI / 180) * w.wind, wz: -Math.cos(w.dir * Math.PI / 180) * w.wind, wet: rainy && !w.snowVis ? 1 : 0, snowDepth: Math.max(smooth(.005, .06, w.snowDepth), w.snowVis > .3 ? .35 : 0), thunder, cloud: c, sm: smooth(25, 160, w.pm ?? 0) };
    if (this.t !== undefined && Number.isFinite(t)) { const h = clamp((t - this.t) / 3600e3, -2, 2); this.off.x += this.tgt.wx * h * .22; this.off.z += this.tgt.wz * h * .22; }
    this.t = t; if (snap || !this.cur) { this.cur = { ...this.tgt }; this.fresh = true; } this.sky = true;
  }
  updateSky() {
    const u = this.u, w = this.cur, d = new Date(this.t), sp = SunCalc.getPosition(d, this.lat, this.lon), mp = SunCalc.getMoonPosition(d, this.lat, this.lon), ph = SunCalc.getMoonIllumination(d).fraction;
    const mie = u.uMie.value = .0035 + clamp(.9 / Math.max(w.vis, 1) - .02, 0, .09) * .35; u.uSun.value.copy(toDir(sp)); u.uMoon.value.copy(toDir(mp));
    const s = sunlight(Math.max(sp.altitude, -.012), mie), on = smooth(-.018, .012, sp.altitude), m = sunlight(Math.max(mp.altitude, 0), mie), night = smooth(-.07, -.17, sp.altitude), mi = .016 * ph * smooth(-.02, .1, mp.altitude);
    u.uSunCol.value.setRGB(...s.map(x => x * 20 * on)); u.uMoonCol.value.setRGB(m[0] * mi * .8, m[1] * mi * .92, m[2] * mi * 1.15); u.uMoonI.value = mi * 1.2; u.uNight.value = sp.altitude < -.1 ? 1 : 0;
    // average skylight, fitted to the sky shader's own brightness for each sun height
    const a = sp.altitude, day = smooth(-.12, .35, a), k = day * day * 1.05 + smooth(-.2, .02, a) * .055, warm = smooth(.35, 0, a) * smooth(-.12, -.02, a), base = .0010 + u.uMoonI.value * .035;
    const oc = Math.max(w.low, w.mid * .7), grey = smooth(.35, 1, oc), A = [mix(.40, .60, warm), mix(.62, .56, warm), mix(1.0, .62, warm)], G = [.70, .74, .80].map(x => x * mix(1, .62, clamp(w.dens - .9, 0, 1)));
    const amb = A.map((x, i) => (mix(x, G[i], grey) * k * 2.1 + [.55, .75, 1.1][i] * base)); u.uAmb.value.setRGB(...amb);
    const haze = [1, mix(1, .94, w.sm), mix(1, .80, w.sm)]; u.uFogCol.value.setRGB(...amb.map((x, i) => (x * .95 + s[i] * on * .55 * smooth(0, .5, a) * (1 - grey * .7)) * haze[i]));
    u.uShade.value = 1 - smooth(.55, 1, oc) * .93; u.uStar.value = night * (1 - smooth(.3, .95, Math.max(w.low, w.mid, w.high * .6))) * smooth(2, 12, w.vis); u.uCity.value = smooth(.02, -.09, a) * .035;
    const lum = (amb[0] * .25 + amb[1] * .6 + amb[2] * .15) + .055 * (s[1] * 20 * on * Math.max(0, u.uSun.value.y)) * u.uShade.value; this.exp = mix(.62, .86, smooth(-.02, .3, a)) / (Math.pow(lum, .86) + .0065);
    u.uFogB.value = 3.2 / Math.max(w.vis, .12); u.uFogH.value = mix(clamp(.5 + w.vis * .03, .5, 1.6), .16, w.fog); if (w.fog > .01) u.uFogB.value = Math.min(u.uFogB.value, 14); u.uGrey.value = grey * .12;
    this.full.material = this.m.lut; this.r.setRenderTarget(this.lut); this.r.render(this.fs, this.oc);
  }
  strike() {
    const u = this.u, a = this.view.az + (Math.random() - .5) * 1.1, r = 7 + Math.random() * 12, d = new V3(); this.cam.getWorldDirection(d); const h = Math.atan2(d.x, -d.z) + (Math.random() - .5) * .9;
    const x0 = this.cam.position.x + Math.sin(h) * r, z0 = this.cam.position.z - Math.cos(h) * r, top = u.uBase.value + .3, P = [], Q = [];
    u.uFlashPos.value.set(x0, u.uBase.value + .6, z0);
    const branch = (x, y, z, end, w, n) => { let p = [x, y, z]; for (let i = 0; i < n; i++) { const q = [p[0] + (Math.random() - .5) * .11, mix(y, end, (i + 1) / n), p[2] + (Math.random() - .5) * .11]; P.push(...p, ...p, ...q, ...p, ...q, ...q); Q.push(-w, w, w, -w, w, -w); if (w === 1 && Math.random() < .16) branch(...q, q[1] - .35 - Math.random() * .4, .5, 6); p = q; } };
    branch(x0, top, z0, this.height(x0, z0), 1, 22); const g = this.bolt.geometry; g.dispose(); this.bolt.geometry = new THREE.BufferGeometry(); this.bolt.geometry.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); this.bolt.geometry.setAttribute('aS', new THREE.Float32BufferAttribute(Q, 1)); this.flashT = 0;
  }
  resize() {
    const c = this.canvas, W = c.clientWidth, Hh = c.clientHeight; if (!W || !Hh) return false; const dpr = Math.min(devicePixelRatio || 1, 1.6) * this.scale, w = Math.round(W * dpr), h = Math.round(Hh * dpr);
    if (w !== this.w || h !== this.h || this.pad !== this.pad0 || W !== this.cw) {
      this.w = w; this.h = h; this.pad0 = this.pad; this.cw = W; this.r.setSize(w, h, false); this.main.setSize(w, h); const q = [Math.max(2, w >> 1), Math.max(2, h >> 1)]; this.cl.forEach(t => t.setSize(...q)); this.u.uRes.value.set(...q); this.fresh = true;
      const p = this.pad * dpr; for (const k of [this.cam, this.pcam]) { k.fov = W / Hh < .8 ? 62 : 48; k.aspect = (w + p) / h; p ? k.setViewOffset(w + p, h, p, 0, w, h) : k.clearViewOffset(); k.updateProjectionMatrix(); }
    } return true;
  }
  loop(now) {
    if (this.dead) return; requestAnimationFrame(this.loop); const raw = (now - this.last) / 1000, dt = Math.min(.1, raw); this.last = now; if (document.hidden || !this.tgt || this.lat === undefined || !this.resize()) return;
    // Keep it smooth: lower or raise the resolution to suit this computer
    if (raw < .2) this.ft = mix(this.ft, raw * 1000, .05); if (raw < .2 && this.frame % 60 === 59) { // slower than that means a background tab, not a slow computer
       if (this.ft > 30 && this.scale > .5) { this.scale = Math.max(.5, this.scale * .85); this.ft = 20; } else if (this.ft < 17.5 && this.scale < 1 && !this.lock) { this.scale = Math.min(1, this.scale * 1.08); this.lock = this.scale > .9; } }
    this.step(dt);
  }
  step(dt) {
    const u = this.u, w = this.cur, r = this.r, k = 1 - Math.exp(-dt * 5); let moving = false;
    for (const i in w) { const d = this.tgt[i] - w[i]; if (Math.abs(d) > 1e-4) { w[i] += d * k; moving = true; } else w[i] = this.tgt[i]; }
    const v = this.view, e = this.fresh ? 1 : 1 - Math.exp(-dt * 7); v.az += (v.tAz - v.az) * e; v.alt += (v.tAlt - v.alt) * e; v.pitch += (v.tPitch - v.pitch) * e;
    const R = 5.2 + v.alt * .9, cx = -Math.sin(v.az) * R, cz = Math.cos(v.az) * R; let g = 0; for (const [a, b] of [[0, 0], [.4, 0], [-.4, 0], [0, .4], [0, -.4]]) g = Math.max(g, this.height(cx + a, cz + b));
    const y = Math.max(u.uGround.value + v.alt, g + .22); this.cy = this.fresh || this.cy === undefined ? y : mix(this.cy, y, e); this.cam.position.set(cx, this.cy, cz);
    this.cam.quaternion.setFromEuler(new THREE.Euler(v.pitch, -v.az, 0, 'YXZ')); this.cam.updateMatrixWorld(); u.uCam.value.copy(this.cam.position);
    const vp = new THREE.Matrix4().multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse); u.uInv.value.copy(vp).invert();
    if (moving || this.sky || this.fresh) { this.updateSky(); this.sky = false; }
    if (!this.reduced) { this.pt += dt; u.uTime.value += dt; this.off.x += w.wx * dt / 3600 * 7; this.off.z += w.wz * dt / 3600 * 7; }
    u.uWind.value.copy(this.off); u.uCover.value = w.low; u.uBase.value = Math.max(u.uGround.value + w.base, this.floor + .75); u.uTop.value = u.uBase.value + w.top - w.base; u.uDens.value = w.dens; u.uMid.value = w.mid; u.uHigh.value = w.high; u.uWet.value = w.wet; u.uSnow.value = w.snowDepth;
    // Like an eye, the picture darkens when you look towards a low sun
    const vd = new V3(); this.cam.getWorldDirection(vd); const sy = u.uSun.value.y; u.uExp.value = this.exp * mix(1, .3, smooth(.45, .97, vd.dot(u.uSun.value)) * smooth(-.12, .0, sy) * smooth(.65, .25, sy) * (1 - smooth(.6, 1, w.low) * .9));
    // Lightning, kept slow and soft: at most one flash every few seconds
    if (w.thunder > .3 && !this.reduced) { this.nextFlash -= dt; if (this.nextFlash < 0) { this.strike(); this.nextFlash = 3.5 + Math.random() * 7 / w.thunder; } }
    if (this.flashT !== undefined) { this.flashT += dt; u.uFlash.value = Math.exp(-this.flashT * 5.5) * Math.max(.05, u.uAmb.value.g * 1.6); this.bolt.visible = this.flashT < .28; if (this.flashT > 1.2) { this.flashT = undefined; u.uFlash.value = 0; } }
    const [A, B] = this.cl; u.uFrame.value = this.frame++ % 64; u.uBlend.value = this.fresh ? 1 : this.flashT !== undefined ? .6 : moving ? .22 : .1;
    r.setRenderTarget(this.main); r.clear(true, true, false); r.render(this.scene, this.cam);
    u.uDepth.value = this.main.depthTexture; u.uHist.value = A.texture; this.full.material = this.m.clouds; r.setRenderTarget(B); r.render(this.fs, this.oc); this.cl.reverse();
    u.uScene.value = this.main.texture; u.uCloud.value = B.texture; this.full.material = this.m.final; r.setRenderTarget(null); r.render(this.fs, this.oc); u.uPrev.value.copy(vp);
    const am = Math.max(w.rain, w.snow); if (am > .01 && v.alt + u.uGround.value < u.uTop.value) {
      const sn = w.snow > w.rain * .4, vw = [w.wx / 3.6, w.wz / 3.6]; u.uKind.value = sn ? 1 : 0; u.uAmount.value = clamp(.25 + am * .8, 0, 1); u.uVel.value.set(vw[0] * (sn ? .5 : .55), sn ? -1.3 : -9, vw[1] * (sn ? .5 : .55)); u.uAlpha.value = sn ? .85 : .42;
      const e = u.uExp.value, a = u.uAmb.value, f = x => Math.pow(clamp(x * e * .95, .035, .95), 1 / 2.2); u.uCol.value.setRGB(f(a.r), f(a.g), f(a.b)); this.pcam.quaternion.copy(this.cam.quaternion); this.pcam.updateMatrixWorld();
      const t0 = u.uTime.value; u.uTime.value = this.pt; r.render(this.ps, this.pcam); u.uTime.value = t0; }
    this.fresh = false; this.onFrame?.();
  }
  project(x, z) { const p = new V3(x, this.height(x, z), z).project(this.cam); return { x: (p.x + 1) / 2 * this.canvas.clientWidth, y: (1 - p.y) / 2 * this.canvas.clientHeight, front: p.z < 1 }; }
}
