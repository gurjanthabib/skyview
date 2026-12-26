// Live check: loads real cities and prints what the app would say. Usage: node tests/smoke.mjs
import { readFile } from 'node:fs/promises';
import { loadForecast } from '../src/engine.js'; import { events, daily, describe, units } from '../src/explain.js';
const L = async () => JSON.parse(await readFile(new URL('../public/stations.json', import.meta.url)));
const C = { Delhi: [28.65, 77.23], Mumbai: [19.07, 72.88], Singapore: [1.29, 103.85], London: [51.51, -.13], Denver: [39.74, -104.98], Sydney: [-33.87, 151.21], Tromso: [69.65, 18.96], Leh: [34.16, 77.58] };
const U = units(false);
await Promise.all(Object.entries(C).map(async ([n, [lat, lon]], k) => {
  await new Promise(r => setTimeout(r, k * 2500));
  try {
    const f = await loadForecast({ name: n, lat, lon }, { stationLoader: L }), h = f.hours[0]; const o = [];
    const bad = f.hours.filter(h => Object.entries(h).some(([k, v]) => typeof v === 'number' && !Number.isFinite(v))).length;
    o.push(`\n=== ${n} ${f.tz} hours ${f.hours.length} bad ${bad} | station ${f.station?.id} ${f.station?.km.toFixed(0)}km rel ${f.station?.rel.toFixed(2)} live ${f.live?.temp} | now ${h.temp.toFixed(1)} vis ${h.vis.toFixed(1)} | record`, JSON.stringify(f.record));
    o.push(describe(h, f, U, false)); daily(f).forEach(d => o.push(`  ${d.label}: ${d.word} ${d.min.toFixed(0)}..${d.max.toFixed(0)} rain ${d.rain.toFixed(1)} chance ${(d.chance * 100).toFixed(0)}%`));
    events(f, U).forEach(e => o.push(`  * [${e.kind}/${e.level}] ${e.title} | ${e.time} | ${e.what} ${e.why} ${e.tip} | ${e.sure?.word ?? ''} ${e.sure?.text ?? ''}`));
    console.log(o.join('\n'));
  } catch (e) { console.log('FAIL', n, e.message); process.exitCode = 1; }
}));
