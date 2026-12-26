// Forecast engine: fetches several independent weather models, corrects them against
// the nearest real weather station, and blends them. No UI code here (runs in Node too).
export const MODELS = [
  ['ecmwf_ifs025', 'ECMWF (Europe)'], ['gfs_seamless', 'GFS (USA)'], ['icon_seamless', 'ICON (Germany)'],
  ['gem_seamless', 'GEM (Canada)'], ['meteofrance_seamless', 'ARPEGE (France)'],
  ['ukmo_seamless', 'UKMO (UK)'], ['jma_seamless', 'JMA (Japan)'],
];
const IDS = MODELS.map(m => m[0]);
const ALL = [...IDS, 'best_match'];           // best_match joins the trained blend, never the votes
const H = 3600e3, TRAIN_DAYS = 14, TEST_DAYS = 14, HIST_DAYS = TRAIN_DAYS + TEST_DAYS + 3;

// How much of the current forecast error is still there N hours later (measured, tools/backtest.py)
const NUDGE = [[0, .9], [1, .78], [2, .63], [3, .51], [4, .42], [6, .30], [9, .20], [12, .10], [18, 0]];
// Share of models showing rain in an hour -> how often rain was really reported (measured)
export const RAIN_CAL = [[0, .01], [.14, .08], [.25, .16], [.36, .24], [.45, .32], [.54, .37], [.64, .45], [.74, .52], [.86, .65], [.97, .83], [1, .86]];

export const lerpTable = (tb, x) => {
  if (x <= tb[0][0]) return tb[0][1];
  for (let i = 1; i < tb.length; i++) if (x <= tb[i][0]) {
    const [a, b] = [tb[i - 1], tb[i]]; return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]);
  }
  return tb.at(-1)[1];
};
const ok = v => v !== null && v !== undefined && Number.isFinite(v);
const mean = a => { const b = a.filter(ok); return b.length ? b.reduce((x, y) => x + y, 0) / b.length : null; };
const share = (a, f) => { const b = a.filter(ok); return b.length ? { n: b.filter(f).length, of: b.length } : { n: 0, of: 0 }; };
export const distKm = (a, b, c, d) => {
  const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
};
const rhFrom = (t, d) => Math.min(100, 100 * Math.exp(17.625 * d / (243.04 + d) - 17.625 * t / (243.04 + t)));
// Steadman apparent temperature (shade): warmth/cold as felt with humidity and wind
export const feels = (t, rh, kmh) => t + .33 * (rh / 100 * 6.105 * Math.exp(17.27 * t / (237.7 + t))) - .7 * (kmh / 3.6) - 4;

async function getJSON(url, ms = 20000) {
  for (let k = 0; ; k++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
      if (r.ok) return await r.json();
      const e = new Error(`HTTP ${r.status}`); e.final = r.status < 500 && r.status !== 429; throw e;
    } catch (e) { if (k >= 2 || e.final) throw e; await new Promise(s => setTimeout(s, 900 * 2 ** k)); }
  }
}

export async function searchPlaces(q) {
  const d = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en`, 10000);
  return (d.results || []).map(r => ({ name: r.name, region: [r.admin1 !== r.name && r.admin1, r.country].filter(Boolean).join(', '), lat: r.latitude, lon: r.longitude }));
}

/* ---------- training against the station ---------- */
// rows: hourly arrays per model, y: observed. Returns hour-of-day bias and skill weight per model.
export function train(F, y, hod, from, to) {
  const M = F.length, bias = [], w = [];
  for (let m = 0; m < M; m++) {
    const s = new Float64Array(24), n = new Float64Array(24);
    for (let i = from; i < to; i++) if (ok(F[m][i]) && ok(y[i])) { s[hod[i]] += F[m][i] - y[i]; n[hod[i]]++; }
    const b = new Array(24); let cnt = 0;
    for (let h = 0; h < 24; h++) {
      let a = 0, c = 0; for (const k of [23, 0, 1]) { a += s[(h + k) % 24]; c += n[(h + k) % 24]; }
      b[h] = c ? a / c : 0; cnt += n[h];
    }
    let v = 0; for (let i = from; i < to; i++) if (ok(F[m][i]) && ok(y[i])) v += (F[m][i] - y[i] - b[hod[i]]) ** 2;
    bias.push(b); w.push(cnt > (to - from) * .35 ? 1 / (v / cnt + .05) : 0);
  }
  return w.some(x => x > 0) ? { bias, w } : null;
}
export function blend(vals, hod, tr, rel = 1) {
  let a = 0, c = 0;
  vals.forEach((v, m) => { if (ok(v) && tr.w[m]) { a += (v - tr.bias[m][hod] * rel) * tr.w[m]; c += tr.w[m]; } });
  return c ? a / c : null;
}
// Fair score: every day is predicted using only the days before it.
export function trackRecord(F, y, hod) {
  const n = y.length, e = { blend: [], best: [] };
  for (let d = n - TEST_DAYS * 24; d < n; d += 24) {
    const tr = train(F, y, hod, d - 24 - TRAIN_DAYS * 24, d - 24); if (!tr) continue;
    for (let i = d; i < Math.min(n, d + 24); i++) {
      const b = blend(F.map(f => f[i]), hod[i], tr), s = F.at(-1)[i];
      if (ok(b) && ok(s) && ok(y[i])) { e.blend.push(Math.abs(b - y[i])); e.best.push(Math.abs(s - y[i])); }
    }
  }
  return e.blend.length > 100 ? { blend: mean(e.blend), best: mean(e.best), hours: e.blend.length, days: TEST_DAYS } : null;
}

/* ---------- station ---------- */
let stations;
export async function nearestStations(lat, lon, elev, load) {
  stations ??= await (load ? load() : getJSON('./stations.json'));
  return stations.map(s => ({ id: s[0], name: s[1], lat: s[2], lon: s[3], elev: s[4], km: distKm(lat, lon, s[2], s[3]) }))
    .filter(s => s.km < 60 && Math.abs(s.elev - elev) < 350)
    .sort((a, b) => (a.km + Math.abs(a.elev - elev) / 15) - (b.km + Math.abs(b.elev - elev) / 15)).slice(0, 3);
}
async function stationHistory(st, now) {
  const a = new Date(now - HIST_DAYS * 24 * H), b = new Date(now + 24 * H), p = (d, i) => `&year${i}=${d.getUTCFullYear()}&month${i}=${d.getUTCMonth() + 1}&day${i}=${d.getUTCDate()}`;
  const url = `https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?station=${st.id}&data=tmpc&data=dwpc&data=sknt&data=vsby&data=wxcodes${p(a, 1)}${p(b, 2)}&tz=Etc/UTC&format=onlycomma&missing=empty&trace=empty&report_type=3&report_type=4`;
  let r; // the free station service limits bursts, so wait and retry politely
  for (let k = 0; ; k++) {
    r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (r.ok) break; if (r.status !== 429 || k >= 4) throw new Error('station ' + r.status);
    await new Promise(s => setTimeout(s, 1500 * (k + 1) + Math.random() * 1500));
  }
  const num = s => s === '' || s === undefined ? null : +s;
  return (await r.text()).trim().split('\n').slice(1).map(l => {
    const c = l.split(','); return { t: Date.parse(c[1].replace(' ', 'T') + 'Z'), temp: num(c[2]), dew: num(c[3]), wind: c[4] === '' ? null : c[4] * 1.852, vis: c[5] === '' ? null : c[5] * 1.609, wx: c[6] || '' };
  }).filter(o => Number.isFinite(o.t));
}
export function toHourly(obs, t0, n, key) {
  const y = new Array(n).fill(null), best = new Array(n).fill(20 * 60e3);
  for (const o of obs) {
    if (!ok(o[key])) continue; const i = Math.round((o.t - t0) / H), d = Math.abs(o.t - t0 - i * H);
    if (i >= 0 && i < n && d < best[i]) { best[i] = d; y[i] = o[key]; }
  }
  return y;
}

/* ---------- main ---------- */
const V_MULTI = 'temperature_2m,dew_point_2m,precipitation,snowfall,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m';
const V_BEST = 'temperature_2m,dew_point_2m,precipitation,snowfall,weather_code,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility,uv_index,cape,pressure_msl,snow_depth';

export async function loadForecast(place, { onStage = () => {}, now = Date.now(), stationLoader } = {}) {
  const { lat, lon } = place, q = `latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&timeformat=unixtime`;
  const F = 'https://api.open-meteo.com/v1/forecast?' + q;
  onStage('Reading eight forecasts');
  const soft = p => p.catch(e => (console.warn('optional source failed:', e.message), null));
  const pHist = soft(getJSON(`https://previous-runs-api.open-meteo.com/v1/forecast?${q}&hourly=temperature_2m_previous_day1,wind_speed_10m_previous_day1&models=${ALL.join()}&past_days=${HIST_DAYS}&forecast_days=1`, 30000));
  const pAir = soft(getJSON(`https://air-quality-api.open-meteo.com/v1/air-quality?${q}&hourly=us_aqi,pm2_5&forecast_days=6`));
  const pTz = getJSON(`${F}&daily=sunrise&timezone=auto&forecast_days=1`);
  pTz.catch(() => {}); // reported below, once
  const pMulti = soft(getJSON(`${F}&hourly=${V_MULTI}&models=${IDS.join()}&forecast_days=9`, 30000));
  const best = await getJSON(`${F}&hourly=${V_BEST}&forecast_days=9`);
  const [tz, multi] = await Promise.all([pTz, pMulti]);
  const elev = best.elevation;

  onStage('Checking them against a real weather station');
  const near = await soft(nearestStations(lat, lon, elev, stationLoader)) || [];
  const hist = await pHist;
  let station = null, obs = [];
  for (const s of near) {
    obs = await soft(stationHistory(s, now)) || [];
    if (obs.filter(o => ok(o.temp) && o.t > now - 24 * H).length >= 6) { station = s; break; }
  }
  const air = await pAir;

  // training
  let trT = null, trW = null, record = null;
  if (station && hist) {
    const T = hist.hourly.time, t0 = T[0] * 1000, n = Math.floor((now - t0) / H), hod = T.map(t => Math.floor(t / 3600) % 24);
    const col = v => ALL.map(m => hist.hourly[`${v}_previous_day1_${m}`].slice(0, n));
    const y = toHourly(obs, t0, n, 'temp'), yw = toHourly(obs, t0, n, 'wind');
    trT = train(col('temperature_2m'), y, hod, n - 24 * TRAIN_DAYS, n);
    trW = train(col('wind_speed_10m'), yw, hod, n - 24 * TRAIN_DAYS, n);
    record = trackRecord(col('temperature_2m'), y, hod);
  }
  // Use whichever method has really been more accurate at this place
  const useBest = !!record && record.best < record.blend; if (record) record.used = useBest ? 'best' : 'blend';
  // Far-away or higher/lower stations count for less
  const rel = station ? Math.max(0, Math.min(1, 1 - (station.km - 12) / 45)) * Math.max(0, 1 - Math.abs(station.elev - elev) / 400) : 0;

  const B = best.hourly, M = multi?.hourly, base = B.time[0] * 1000, first = Math.floor((now - base) / H);
  const hours = [];
  const airAt = t => { if (!air) return -1; const i = Math.round((t / 1000 - air.hourly.time[0]) / 3600); return i >= 0 && i < air.hourly.time.length ? i : -1; };
  for (let i = first; i < Math.min(B.time.length, first + 169); i++) {
    const t = B.time[i] * 1000, hod = (t / H) % 24;
    const mv = k => M ? IDS.map(m => M[`${k}_${m}`]?.[i] ?? null) : [B[k][i]];
    const temps = mv('temperature_2m'), b = k => B[k][i];
    const tt = trT ? blend(M ? [...temps, b('temperature_2m')] : [...IDS.map(() => null), b('temperature_2m')], hod, trT, rel) : null;
    const temp = (useBest ? b('temperature_2m') : tt) ?? mean(temps) ?? b('temperature_2m');
    const spreadVals = temps.map((v, m) => ok(v) ? v - (trT ? trT.bias[m][hod] * rel : 0) : null).filter(ok);
    const sd = spreadVals.length > 2 ? Math.sqrt(mean(spreadVals.map(v => (v - temp) ** 2))) : 1.5;
    const winds = mv('wind_speed_10m');
    const wind = Math.max(0, (trW ? blend(M ? [...winds, b('wind_speed_10m')] : [...IDS.map(() => null), b('wind_speed_10m')], hod, trW, rel) : null) ?? mean(winds) ?? b('wind_speed_10m'));
    const dirs = mv('wind_direction_10m').filter(ok).map(d => d * Math.PI / 180);
    const dir = dirs.length ? (Math.atan2(mean(dirs.map(Math.sin)), mean(dirs.map(Math.cos))) * 180 / Math.PI + 360) % 360 : b('wind_direction_10m');
    const pr = mv('precipitation'), wc = mv('weather_code'), sn = mv('snowfall');
    const dewM = (mean(mv('dew_point_2m')) ?? b('dew_point_2m')) , dew = Math.min(temp, dewM), rh = rhFrom(temp, dew);
    const cloud = mean(mv('cloud_cover')) ?? b('cloud_cover');
    const k = Math.min(1.4, (cloud + 4) / (b('cloud_cover') + 4)), lay = v => Math.min(100, (b(v) ?? 0) * k);
    const a = airAt(t);
    hours.push({
      t, temp, sd, dew, rh, wind, dir, feels: 0,
      gust: Math.max(wind, mean(mv('wind_gusts_10m')) ?? b('wind_gusts_10m') ?? wind),
      rain: Math.max(0, mean(pr) ?? 0), vRain: share(pr, v => v >= .1), prModels: pr,
      snow: mean(sn) ?? 0, vSnow: share(sn, v => v >= .1),
      vThunder: share(wc, c => c >= 95), vFog: share(wc, c => c === 45 || c === 48),
      cloud, low: lay('cloud_cover_low'), mid: lay('cloud_cover_mid'), high: lay('cloud_cover_high'),
      // one model alone is a poor judge of fog, so very low visibility needs a second opinion
      vis: ok(b('visibility')) ? Math.max(b('visibility') / 1000, share(wc, c => c === 45 || c === 48).n ? .1 : 2) : 24, uv: b('uv_index') ?? 0, cape: b('cape') ?? 0,
      press: b('pressure_msl'), snowDepth: b('snow_depth') ?? 0,
      aqi: a < 0 ? null : air.hourly.us_aqi[a], pm: a < 0 ? null : air.hourly.pm2_5[a], models: temps,
    });
  }
  // Pull the next few hours towards what the station measures right now
  let live = null;
  if (station) {
    live = obs.filter(o => ok(o.temp) && o.t <= now + 10 * 60e3).at(-1) || null;
    if (live && now - live.t < 2.5 * H && rel > 0) {
      const x = Math.max(0, (live.t - hours[0].t) / H), i = Math.min(hours.length - 2, Math.floor(x)), f = x - i;
      const err = (o, k) => hours[i][k] * (1 - f) + hours[i + 1][k] * f - o;
      const eT = Math.max(-6, Math.min(6, err(live.temp, 'temp'))), eW = ok(live.wind) ? err(live.wind, 'wind') : 0;
      hours.forEach(h => {
        const c = lerpTable(NUDGE, Math.max(0, (h.t - live.t) / H)) * rel; h.temp -= eT * c; h.wind = Math.max(0, h.wind - eW * c * .8); h.gust = Math.max(h.gust, h.wind);
        h.dew = Math.min(h.dew, h.temp); h.rh = rhFrom(h.temp, h.dew);
        if (ok(live.vis) && live.vis < 9.5) h.vis = h.vis * (1 - c) + live.vis * c;
        h.fogSeen = ok(live.vis) && live.vis < 1.5 && c > .4; // the station itself reports fog
      });
    }
  }
  hours.forEach((h, i) => {
    h.feels = feels(h.temp, h.rh, h.wind);
    const v = j => { const s = hours[Math.max(0, Math.min(hours.length - 1, j))].vRain; return s.of ? s.n / s.of : 0; };
    h.pRain = lerpTable(RAIN_CAL, .25 * v(i - 1) + .5 * v(i) + .25 * v(i + 1));
  });
  return { place, tz: tz.timezone, elev, now, hours, station: station && { ...station, rel }, live, record, modelCount: M ? IDS.length : 1, trained: !!trT };
}

/* ---------- helpers for reading a moment ---------- */
export function at(fc, t) {
  const h = fc.hours, x = Math.max(0, Math.min(h.length - 1.001, (t - h[0].t) / H)), i = Math.floor(x), f = x - i, a = h[i], b = h[i + 1], o = { ...(f < .5 ? a : b), t };
  for (const k of ['temp', 'sd', 'dew', 'rh', 'wind', 'gust', 'feels', 'rain', 'snow', 'pRain', 'cloud', 'low', 'mid', 'high', 'vis', 'uv', 'cape', 'press', 'snowDepth', 'aqi', 'pm']) if (ok(a[k]) && ok(b[k])) o[k] = a[k] + (b[k] - a[k]) * f;
  const d = ((b.dir - a.dir + 540) % 360) - 180; o.dir = (a.dir + d * f + 360) % 360;
  for (const k of ['vThunder', 'vFog', 'vSnow', 'vRain']) { const s = v => v.of ? v.n / v.of : 0; o[k + 'S'] = s(a[k]) * (1 - f) + s(b[k]) * f; }
  return o;
}
