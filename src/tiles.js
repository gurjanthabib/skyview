// Real ground: open elevation tiles for the shape, Sentinel-2 satellite tiles for the colour, NASA night lights.
import * as THREE from 'three';
const EARTH = 40075.017;
export const merc = (lat, lon, z) => { const n = 2 ** z, r = lat * Math.PI / 180; return [(lon + 180) / 360 * n, (1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n]; };
function img(url, signal) {
  return new Promise((res) => { const i = new Image(); i.crossOrigin = 'anonymous'; const done = v => { clearTimeout(tm); res(v); }, tm = setTimeout(() => done(null), 25000); i.onload = () => done(i); i.onerror = () => done(null); signal?.addEventListener('abort', () => { i.src = ''; res(null); }); i.src = url; });
}
// A square mosaic of N x N tiles around the place, and how to map km offsets into it
async function mosaic(url, lat, lon, z, N, tick, signal, read) {
  const [px, py] = merc(lat, lon, z), n = 2 ** z, sx = Math.round(px) - N / 2, sy = Math.round(py) - N / 2, S = 256;
  const c = document.createElement('canvas'); c.width = c.height = N * S;
  const g = c.getContext('2d', { willReadFrequently: !!read }); g.fillStyle = read ? 'rgb(128,0,0)' : '#3a4030'; g.fillRect(0, 0, c.width, c.height);
  let got = 0;
  await Promise.all(Array.from({ length: N * N }, async (_, k) => {
    const x = sx + k % N, y = sy + (k / N | 0); if (y < 0 || y >= n) return tick();
    const i = await img(url(z, ((x % n) + n) % n, y), signal); if (i) { g.drawImage(i, (k % N) * S, (k / N | 0) * S, S, S); got++; } tick();
  }));
  const km = EARTH * Math.cos(lat * Math.PI / 180) / n;
  return { canvas: c, ctx: g, got, size: N * S, off: [(px - sx) / N, (py - sy) / N], scale: 1 / (km * N), kmPerPx: km / S };
}
const elevUrl = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const satUrl = (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/${z}/${y}/${x}.jpg`;
const nightUrl = (z, x, y) => `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_CityLights_2012/default/2012-01-01/GoogleMapsCompatible_Level8/${z}/${y}/${x}.jpg`;

function tex(m, aniso, srgb) {
  const t = new THREE.CanvasTexture(m.canvas); t.flipY = false; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = aniso; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return { tex: t, off: m.off, scale: m.scale };
}
function heights(m) {
  const d = m.ctx.getImageData(0, 0, m.size, m.size).data, n = m.size, h = new Float32Array(n * n);
  for (let i = 0; i < h.length; i++) h[i] = (d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768) / 1000;
  const sample = (x, z) => {
    const u = Math.min(n - 1.001, Math.max(0, (m.off[0] + x * m.scale) * n - .5)), v = Math.min(n - 1.001, Math.max(0, (m.off[1] + z * m.scale) * n - .5)), i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * n + i;
    return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + n] * (1 - a) + h[k + n + 1] * a) * b;
  };
  // Normals in a texture so slopes stay sharp even where the mesh is coarse. Alpha marks sea level.
  const o = new Uint8Array(n * n * 4), s = 1 / (2 * m.kmPerPx), sea = v => Math.max(0, v);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, l = sea(h[i ? k - 1 : k]), r = sea(h[i < n - 1 ? k + 1 : k]), u = sea(h[j ? k - n : k]), w = sea(h[j < n - 1 ? k + n : k]), x = (l - r) * s, z = (u - w) * s, q = 127.5 / Math.sqrt(x * x + 1 + z * z);
    o[k * 4] = x * q + 127.5; o[k * 4 + 1] = q + 127.5; o[k * 4 + 2] = z * q + 127.5; o[k * 4 + 3] = 255 * Math.max(0, Math.min(1, 1 - h[k] / .008));
  }
  const t = new THREE.DataTexture(o, n, n, THREE.RGBAFormat); t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return { sample, half: Math.min(m.off[0], 1 - m.off[0], m.off[1], 1 - m.off[1]) / m.scale, tex: { tex: t, off: m.off, scale: m.scale } };
}
export async function loadGround(lat, lon, aniso, onProgress, signal, small) {
  const N0 = small ? 6 : 8, total = 16 + 16 + N0 * N0 + 36 + 16 + 16; let done = 0; const tick = () => onProgress?.(++done / total);
  // The shape and the wide picture come first, so the land appears early; the sharp close-up follows
  const sharp = Promise.all([mosaic(satUrl, lat, lon, 14, N0, tick, signal), mosaic(nightUrl, lat, lon, 8, 4, tick, signal)]);
  const [e0, e1, s1, s2] = await Promise.all([
    mosaic(elevUrl, lat, lon, 12, 4, tick, signal, true), mosaic(elevUrl, lat, lon, 9, 4, tick, signal, true),
    mosaic(satUrl, lat, lon, 11, 6, tick, signal), mosaic(satUrl, lat, lon, 8, 4, tick, signal)]);
  const h0 = heights(e0), h1 = heights(e1);
  const height = (x, z) => { const r = Math.max(Math.abs(x), Math.abs(z)), k = Math.min(1, Math.max(0, (h0.half - r) / (h0.half * .15))); return Math.max(0, k <= 0 ? h1.sample(x, z) : k >= 1 ? h0.sample(x, z) : h0.sample(x, z) * k + h1.sample(x, z) * (1 - k)); };
  return { height, normals: [h0.tex, h1.tex], sat: [tex(s1, aniso, true), tex(s2, aniso, true)], sharp: sharp.then(([s0, nl]) => ({ near: tex(s0, aniso, true), lights: tex(nl, 1, true) })) };
}
