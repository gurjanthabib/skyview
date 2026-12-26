// Tileable 3D noise for the clouds, made once at start-up.
import * as THREE from 'three';
function rng(s) { return () => ((s = Math.imul(s ^ s >>> 15, 2246822519) + 0x9e3779b9 | 0) >>> 0) / 4294967296; }
function perlin(size, freq, seed, out, amp) {
  const r = rng(seed), g = new Float32Array(freq ** 3 * 3);
  for (let i = 0; i < freq ** 3; i++) { const z = r() * 2 - 1, a = r() * 6.2832, q = Math.sqrt(1 - z * z); g[i * 3] = q * Math.cos(a); g[i * 3 + 1] = q * Math.sin(a); g[i * 3 + 2] = z; }
  const S = freq / size, f = t => t * t * t * (t * (t * 6 - 15) + 10);
  let o = 0;
  for (let z = 0; z < size; z++) { const pz = z * S, z0 = pz | 0, fz = pz - z0, wz = f(fz), z1 = (z0 + 1) % freq;
    for (let y = 0; y < size; y++) { const py = y * S, y0 = py | 0, fy = py - y0, wy = f(fy), y1 = (y0 + 1) % freq;
      for (let x = 0; x < size; x++, o++) { const px = x * S, x0 = px | 0, fx = px - x0, wx = f(fx), x1 = (x0 + 1) % freq;
        const d = (X, Y, Z, a, b, c) => { const i = (X + freq * (Y + freq * Z)) * 3; return g[i] * a + g[i + 1] * b + g[i + 2] * c; };
        const l = (a, b, t) => a + (b - a) * t;
        out[o] += amp * l(l(l(d(x0, y0, z0, fx, fy, fz), d(x1, y0, z0, fx - 1, fy, fz), wx), l(d(x0, y1, z0, fx, fy - 1, fz), d(x1, y1, z0, fx - 1, fy - 1, fz), wx), wy),
          l(l(d(x0, y0, z1, fx, fy, fz - 1), d(x1, y0, z1, fx - 1, fy, fz - 1), wx), l(d(x0, y1, z1, fx, fy - 1, fz - 1), d(x1, y1, z1, fx - 1, fy - 1, fz - 1), wx), wy), wz);
      } } }
}
function worley(size, freq, seed, out, amp) {
  const r = rng(seed), p = new Float32Array(freq ** 3 * 3).map(() => r()), S = freq / size; let o = 0;
  for (let z = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++, o++) {
    const px = x * S, py = y * S, pz = z * S, cx = px | 0, cy = py | 0, cz = pz | 0; let m = 9;
    for (let k = -1; k < 2; k++) for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
      const n = ((cx + i + freq) % freq + freq * ((cy + j + freq) % freq + freq * ((cz + k + freq) % freq))) * 3;
      const a = cx + i + p[n] - px, b = cy + j + p[n + 1] - py, c = cz + k + p[n + 2] - pz, d = a * a + b * b + c * c; if (d < m) m = d;
    }
    out[o] += amp * Math.max(0, 1 - Math.sqrt(m));
  }
}
const stretch = a => { let lo = 9, hi = -9; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; } return a.map(v => (v - lo) / (hi - lo)); };
export function cloudNoise(size = 64) {
  const n = size ** 3, L = () => new Float32Array(n);
  let p = L(); perlin(size, 4, 1, p, 1); perlin(size, 8, 2, p, .5); perlin(size, 16, 3, p, .25); p = stretch(p);
  let w1 = L(); worley(size, 4, 11, w1, .6); worley(size, 8, 12, w1, .28); worley(size, 16, 13, w1, .12); w1 = stretch(w1);
  let w2 = L(); worley(size, 8, 21, w2, .6); worley(size, 16, 22, w2, .4); w2 = stretch(w2);
  let q = L(); perlin(size, 3, 31, q, 1); perlin(size, 6, 32, q, .5); q = stretch(q);
  // The weather channel is spread evenly over 0..1, so "40% cloud" really covers about 40% of the sky
  const rank = Uint32Array.from(q.keys()).sort((a, b) => q[a] - q[b]), eq = L(); rank.forEach((i, k) => { eq[i] = k / n; });
  const d = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) { const pw = p[i] + (1 - p[i]) * w1[i] * .75; d[i * 4] = 255 * Math.min(1, pw); d[i * 4 + 1] = 255 * w1[i]; d[i * 4 + 2] = 255 * w2[i]; d[i * 4 + 3] = 255 * eq[i]; }
  const t = new THREE.Data3DTexture(d, size, size, size);
  t.format = THREE.RGBAFormat; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}
