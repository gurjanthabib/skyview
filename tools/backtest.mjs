// Scores the app's own blending code against real airport readings in 20 cities (day-ahead forecasts, last ~8 weeks).
// Usage: node tools/backtest.mjs          Downloads are cached in tools/.cache; delete that folder to refresh.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { MODELS, train, blend, trackRecord, toHourly } from '../src/engine.js';
const S = { VIDP: ['Delhi', 28.5665, 77.1031], VIAR: ['Amritsar', 31.7096, 74.7973], VABB: ['Mumbai', 19.0887, 72.8679], VOMM: ['Chennai', 12.99, 80.1693], VECC: ['Kolkata', 22.6547, 88.4467], VOBL: ['Bengaluru', 13.1979, 77.7063], EGLL: ['London', 51.4775, -.4614], JFK: ['New York', 40.6398, -73.7789], DEN: ['Denver', 39.8617, -104.6732], ORD: ['Chicago', 41.9786, -87.9048], LFPG: ['Paris', 49.0097, 2.5478], EDDB: ['Berlin', 52.3514, 13.4939], RJTT: ['Tokyo', 35.5523, 139.78], YSSY: ['Sydney', -33.9461, 151.1772], SBGR: ['Sao Paulo', -23.4356, -46.4731], FAOR: ['Johannesburg', -26.1392, 28.246], CYYZ: ['Toronto', 43.6772, -79.6306], OMDB: ['Dubai', 25.2528, 55.3644], WSSS: ['Singapore', 1.3502, 103.9944], LEMD: ['Madrid', 40.4719, -3.5626] };
const ids = [...MODELS.map(m => m[0]), 'best_match'], dir = new URL('./.cache/', import.meta.url), H = 3600e3, wait = ms => new Promise(r => setTimeout(r, ms));
mkdirSync(dir, { recursive: true });
const day = d => new Date(Date.now() - d * 24 * H).toISOString().slice(0, 10);
async function cached(name, url) {
  const f = new URL(name, dir); if (existsSync(f)) return readFileSync(f, 'utf8');
  for (let k = 0; ; k++) { const r = await fetch(url); if (r.ok) { const t = await r.text(); writeFileSync(f, t); return t; } if (k > 5) throw new Error(url + ' ' + r.status); await wait(5000 * (k + 1)); }
}
const rows = []; let inside = 0, total = 0;
for (const [id, [name, lat, lon]] of Object.entries(S)) {
  const [a, b] = [day(91), day(2)], [y1, m1, d1] = a.split('-'), [y2, m2, d2] = day(1).split('-');
  const fc = JSON.parse(await cached(`${id}.fc.json`, `https://previous-runs-api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&start_date=${a}&end_date=${b}&models=best_match,${MODELS.map(m => m[0])}&hourly=temperature_2m_previous_day1`)).hourly;
  const csv = await cached(`${id}.ob.csv`, `https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?station=${id}&data=tmpc&data=sknt&data=wxcodes&year1=${y1}&month1=${+m1}&day1=${+d1}&year2=${y2}&month2=${+m2}&day2=${+d2}&tz=Etc/UTC&format=onlycomma&missing=empty&trace=empty&report_type=3&report_type=4`);
  const obs = csv.trim().split('\n').slice(1).map(l => l.split(',')).map(c => ({ t: Date.parse(c[1].replace(' ', 'T') + 'Z'), temp: c[2] === '' ? null : +c[2] }));
  const n = fc.time.length, t0 = Date.parse(fc.time[0] + 'Z'), hod = fc.time.map((_, i) => (t0 / H + i) % 24), F = ids.map(m => fc[`temperature_2m_previous_day1_${m}`]), y = toHourly(obs, t0, n, 'temp');
  const e = { best: 0, app: 0, n: 0 };
  for (let d = 31 * 24; d + 24 <= n; d += 24) { // each day uses only information available the day before
    const c = d - 24, tr = train(F, y, hod, c - 14 * 24, c), past = trackRecord(F.map(f => f.slice(0, c)), y.slice(0, c), hod); if (!tr) continue; const useBest = past && past.best < past.blend, mae = past ? past[useBest ? 'best' : 'blend'] : 1;
    for (let i = d; i < d + 24; i++) { const v = F.map(f => f[i]), s = v.at(-1), p = useBest ? s : blend(v, hod[i], tr); if (y[i] === null || p === null || s === null) continue; e.best += Math.abs(s - y[i]); e.app += Math.abs(p - y[i]); e.n++;
      const z = v.slice(0, 7).map((x, m) => x === null ? null : x - tr.bias[m][hod[i]]).filter(x => x !== null), sd = Math.sqrt(z.reduce((q, x) => q + (x - p) ** 2, 0) / z.length); total++; if (Math.abs(p - y[i]) <= Math.max(1, 1.4 * sd, 1.6 * mae)) inside++; }
  }
  rows.push({ city: name, 'standard forecast': +(e.best / e.n).toFixed(2), 'this app': +(e.app / e.n).toFixed(2), hours: e.n });
}
console.table(rows); const m = k => rows.reduce((a, r) => a + r[k], 0) / rows.length;
console.log(`Average miss, one day ahead: standard ${m('standard forecast').toFixed(2)} C, this app ${m('this app').toFixed(2)} C (${Math.round((1 - m('this app') / m('standard forecast')) * 100)}% smaller). Stated range held ${(inside / total * 100).toFixed(0)}% of the time.`);
