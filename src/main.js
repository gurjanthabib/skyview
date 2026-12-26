import '@fontsource-variable/hanken-grotesk';
import './style.css';
import { loadForecast, searchPlaces, at, MODELS } from './engine.js';
import { fmt, units, events, daily, describe, skyWord, isWet, surenessText, compass, aqiWord, uvWord, windWord } from './explain.js';
import { World, sunPos } from './world.js';
import SunCalc from 'suncalc';

const $ = id => document.getElementById(id), H = 3600e3, esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const store = { get: k => { try { return JSON.parse(localStorage.getItem('skyview.' + k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem('skyview.' + k, JSON.stringify(v)); } catch { /* private mode */ } } };
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let fc = null, evs = [], days = [], T = Date.now(), U = units(store.get('us') ?? /^en-(US|LR)/.test(navigator.language)), playing = false, world = null, seq = 0, following = true;

/* ---------- icons ---------- */
const P = {
  sun: '<circle cx="12" cy="12" r="4.200"/><path d="M12 2.500v2.200M12 19.300v2.200M2.500 12h2.200M19.300 12h2.200M5.300 5.300l1.500 1.500M17.200 17.200l1.500 1.500M18.700 5.300l-1.500 1.500M6.800 17.200l-1.500 1.500"/>',
  moon: '<path d="M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10z"/>', cloud: '<path d="M7 18.500a4.200 4.200 0 0 1-.3-8.400 5.600 5.600 0 0 1 10.700 1.300 3.600 3.600 0 0 1-.2 7.100z"/>',
  part: '<path d="M8.500 19.500a3.700 3.700 0 0 1-.2-7.400 4.900 4.900 0 0 1 9.400 1.200 3.100 3.100 0 0 1-.2 6.200z"/><path d="M6 9.700a4 4 0 0 1 6.500-3.300M8.800 2.300v1.300M3.300 4.600l1 .9M1.800 10h1.300"/>',
  rain: '<path d="M7 14.500a4 4 0 0 1-.3-8 5.600 5.600 0 0 1 10.700 1.300 3.400 3.400 0 0 1-.2 6.700z"/><path d="M8.500 17.500l-1 3M12.500 17.500l-1 3M16.500 17.500l-1 3"/>',
  snow: '<path d="M7 14.500a4 4 0 0 1-.3-8 5.600 5.600 0 0 1 10.700 1.300 3.400 3.400 0 0 1-.2 6.700z"/><path d="M8 18v.01M12 18v.01M16 18v.01M10 21v.01M14 21v.01" stroke-width="2.600"/>',
  thunder: '<path d="M7 14.500a4 4 0 0 1-.3-8 5.600 5.600 0 0 1 10.700 1.300 3.400 3.400 0 0 1-.2 6.700"/><path d="M13 11.500l-3 5h4l-3 5"/>', fog: '<path d="M4 8h13M7 12h13M4 16h11M9 20h9M8 4h9"/>',
  wind: '<path d="M3 9h11a2.700 2.700 0 1 0-2.600-3.500M3 13h15.500a2.700 2.700 0 1 1-2.600 3.500M3 17h7a2.300 2.300 0 1 1-2.200 3"/>', heat: '<path d="M10 14V5a2.200 2.200 0 0 1 4.400 0v9a4 4 0 1 1-4.400 0zM12.200 9v7"/>', cold: '<path d="M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9M9.500 4.500L12 7l2.500-2.500M9.500 19.500L12 17l2.500 2.500"/>',
  change: '<path d="M7 20V5M3.500 8.500L7 5l3.500 3.500M17 4v15M13.5 15.500L17 19l3.500-3.500"/>', air: '<path d="M4 7h9M16 7h.01M4 12h.01M8 12h12M4 17h7M14.500 17h.01M18.500 17h.01"/>', dry: '<circle cx="12" cy="12" r="4.200"/><path d="M12 2.500v2.200M12 19.300v2.200M2.500 12h2.200M19.300 12h2.200M5.300 5.300l1.500 1.500M17.200 17.200l1.500 1.500M18.700 5.300l-1.500 1.500M6.800 17.200l-1.500 1.500"/>',
}; P.uv = P.sun;
for (const k in P) P[k] = P[k].replace(/(\.\d)00/g, '$1');
const icon = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${P[k] || P.cloud}</svg>`;
const wordIcon = (w, night) => /Thunder/.test(w) ? 'thunder' : /snow/i.test(w) ? 'snow' : /rain/i.test(w) ? 'rain' : /Fog|Haz/.test(w) ? 'fog' : /^(Sunny|Clear)$/.test(w) ? (night ? 'moon' : 'sun') : /Mostly (sunny|clear)|Partly/.test(w) ? 'part' : 'cloud';
const isNight = t => sunPos(t, fc.place.lat, fc.place.lon).altitude < -.0145;

/* ---------- the moment on screen ---------- */
let lastText = '';
function show(t, { snap, quiet } = {}) {
  if (!fc) return; const a = fc.hours[0].t, b = fc.hours.at(-1).t - H; T = Math.min(b, Math.max(a, t));
  const h = at(fc, T), n = isNight(T), w = skyWord(h, n), wet = isWet(h), snowy = wet && (h.temp < .8 || (h.snow > .05 && h.temp < 2.5));
  h.rainVis = wet ? Math.min(1, .25 + Math.sqrt(h.rain) * .33) : 0; h.snowVis = snowy ? h.rainVis : 0; if (snowy) h.rainVis = h.snowVis; world?.setWeather(h, T, snap);
  const nowish = Math.abs(T - Date.now()) < .75 * H, head = nowish ? `Now, ${fmt.clock(Date.now(), fc.tz)}` : `${fmt.day(T, fc.tz, fc.now)}, ${fmt.clock(Math.round(T / 9e5) * 9e5, fc.tz)}`;
  $('moment').textContent = head; cursor(); $('track').setAttribute('aria-valuenow', Math.round((T - a) / H)); $('track').setAttribute('aria-valuetext', `${head}, ${U.T(h.temp)}, ${w}`);
  const text = [U.T(h.temp), w, describe(h, fc, U, n)]; if (text.join() !== lastText) { lastText = text.join(); $('temp').textContent = text[0]; $('word').textContent = text[1]; $('say').textContent = text[2]; }
  if (!quiet) { details(h, nowish, head, n); trust(h); }
}
const HOLD = { t: 0 }; // heavy panel parts are redrawn at most ~8 times a second while time is moving
function details(h, nowish, head, night) {
  if (playing && performance.now() - HOLD.t < 120) return; HOLD.t = performance.now();
  $('detailH').textContent = nowish ? 'Right now in detail' : `${head} in detail`;
  const s = SunCalc.getTimes(new Date(T), fc.place.lat, fc.place.lon), up = Number.isFinite(+s.sunrise), day = up ? (s.sunset - s.sunrise) / 6e4 : 0, moon = SunCalc.getMoonIllumination(new Date(T)), ph = moon.phase;
  const moonWord = ph < .03 || ph > .97 ? 'New moon' : ph < .22 ? 'Thin, growing' : ph < .28 ? 'Half, growing' : ph < .47 ? 'Growing' : ph < .53 ? 'Full moon' : ph < .72 ? 'Shrinking' : ph < .78 ? 'Half, shrinking' : 'Thin, shrinking';
  const rows = [
    ['Feels like', U.T(h.feels), Math.abs(h.feels - h.temp) < 2.5 ? 'Close to the real temperature' : h.feels > h.temp ? 'Damp air makes it feel warmer' : h.wind > 14 ? `Wind makes it feel ${h.temp > 18 ? 'cooler' : 'colder'}` : `Dry air makes it feel ${h.temp > 18 ? 'cooler' : 'colder'}`],
    ['Chance of rain', `${Math.round(h.pRain * 100 / 5) * 5}%`, h.pRain < .08 ? 'Rain is very unlikely' : h.pRain < .33 ? 'Probably dry' : h.pRain < .6 ? 'Keep an umbrella close' : 'Expect to get wet'],
    ['Wind', U.wind(h.wind), `${windWord(h.wind)} from the ${compass(h.dir)}`],
    ['Humidity', `${Math.round(h.rh)}%`, h.dew > 23 ? 'Very sticky air' : h.dew > 18 ? 'A little sticky' : h.rh < 30 ? 'Very dry air' : 'Comfortable'],
    ['Air quality', h.aqi == null ? 'No data' : Math.round(h.aqi), h.aqi == null ? 'Only available for 5 days' : `${aqiWord(h.aqi)} (US index)`],
    ['UV index', Math.round(h.uv), night ? 'No sun' : h.uv < 3 ? 'Low, no protection needed' : `${uvWord(h.uv)}, use sunscreen`],
    ['You can see', U.vis(h.vis), h.vis < 1 ? 'Dangerous for driving' : h.vis < 4 ? 'Hazy' : h.vis < 10 ? 'Slightly hazy' : 'Clear view'],
    ['Cloud cover', `${Math.round(h.cloud)}%`, h.cloud < 20 ? 'Almost none' : h.cloud < 60 ? 'Some cloud' : 'Mostly covered'],
    ['Sun', up ? `${fmt.clock(+s.sunrise, fc.tz)} to ${fmt.clock(+s.sunset, fc.tz)}` : sunPos(+s.solarNoon, fc.place.lat, fc.place.lon).altitude > 0 ? 'Up all day' : 'Does not rise', up ? `${Math.floor(day / 60)} h ${Math.round(day % 60)} min of daylight` : ''],
    ['Moon', `${Math.round(moon.fraction * 100)}% lit`, moonWord],
  ];
  $('details').innerHTML = rows.map(r => `<div><dt>${r[0]}</dt><dd>${esc(r[1])}<small>${esc(r[2])}</small></dd></div>`).join('');
}
function trust(h) {
  if (playing) return; const v = h.models.map((x, i) => [MODELS[i]?.[1], x]).filter(x => x[1] != null), all = [...v.map(x => x[1]), h.temp], lo = Math.min(...all) - .5, hi = Math.max(...all) + .5, X = x => (x - lo) / (hi - lo) * 100;
  const r = fc.record, st = fc.station, corrected = r?.used === 'blend' && st;
  const words = surenessText(h); $('sure').textContent = `${corrected ? `With each model's usual error here removed, ${words[0].toLowerCase()}${words.slice(1).replace(/^he models/, 'hey')}` : words}. The true temperature should usually be within about ${Math.max(1, Math.round(U.dT(Math.max(h.sd * 1.4, r ? r[r.used] * 1.6 : 1.5))))}° of our number.`;
  $('models').innerHTML = `<div class="m us"><span>Our forecast</span><div><i style="left:${X(h.temp)}%"></i></div><b>${U.T(h.temp)}</b></div>` + v.sort((a, b) => a[1] - b[1]).map(([n, x]) => `<div class="m"><span>${n}</span><div><i style="left:${X(x)}%"></i></div><b>${U.T(x)}</b></div>`).join('');
  if (r) { const A = U.dT(r[r.used]), B = U.dT(r.best), m = Math.max(A, B), f = x => x.toFixed(1) + '°', better = r.used === 'blend';
    $('record').innerHTML = `<p>${better ? `We compared day-ahead forecasts with real readings from the ${esc(st.name)} station, ${Math.round(st.km)} km away, over the last ${r.days} days. This is how far off they were on average:` : `Over the last ${r.days} days the standard forecast was the most accurate one at the ${esc(st.name)} station, ${Math.round(st.km)} km away, so we use it here. It was off by ${f(A)} on average, one day ahead.`}</p>` + (better ? `<div class="rec"><span>Our forecast</span><b>${f(A)}</b><div style="width:${A / m * 100}%;background:var(--warm)"></div><span>Standard forecast</span><b>${f(B)}</b><div style="width:${B / m * 100}%;background:#7f95a6"></div></div>` : '');
  } else $('record').innerHTML = `<p>${st ? 'There is not enough station history here to score the forecast yet.' : 'No weather station close by is reporting, so this forecast is an average of the models without a local check.'}</p>`;
  if (corrected && st.rel < .5) $('record').insertAdjacentHTML('beforeend', '<p style="margin-top:8px">The station is some way off or at a different height, so we rely on it less.</p>');
}

/* ---------- lists ---------- */
function lists() {
  $('events').innerHTML = evs.map((e, i) => `<li class="ev l${e.level}"><button type="button" data-i="${i}" title="Show this moment in the 3D view">${icon(e.kind)}<h3>${esc(e.title)}</h3><time>${esc(e.time)}</time></button><div class="body"><p>${esc(e.what)}</p><p class="why">${esc(e.why)}</p><p class="tip">${esc(e.tip)}</p>${e.sure ? `<p class="odds"><span class="pips" aria-hidden="true">${Array.from({ length: e.sure.of }, (_, k) => `<i class="${k < e.sure.n ? 'on' : ''}"></i>`).join('')}</span>${esc(e.sure.word)}. ${esc(e.sure.text)}</p>` : ''}</div></li>`).join('');
  const lo = Math.min(...days.map(d => d.min)), hi = Math.max(...days.map(d => d.max)), X = v => (v - lo) / (hi - lo || 1) * 100;
  $('days').innerHTML = days.map((d, i) => `<li class="day"><button type="button" data-i="${i}" title="Show this day in the 3D view"><span><b>${d.label === 'Today' || d.label === 'Tomorrow' ? d.label : d.label.slice(0, 3) + ' ' + fmt.parts(d.t, fc.tz).day}</b></span>${icon(wordIcon(d.word))}<span><span class="rng"><span>${U.T(d.min)}</span><div><i style="left:${X(d.min)}%;right:${100 - X(d.max)}%"></i></div><span>${U.T(d.max)}</span></span><small style="padding-left:40px">${d.word}${/Snow/.test(d.word) ? `, ${U.snow(d.snow)}` : d.rain >= .2 ? `, ${U.rain(d.rain)}` : ''}</small></span></button></li>`).join('');
  $('table').innerHTML = '<tr><th scope="col">Time</th><th scope="col">Temp</th><th scope="col">Rain</th><th scope="col">Chance</th><th scope="col">Wind</th></tr>' + fc.hours.filter((_, i) => i < 48 || i % 3 === 0).map(h => `<tr><td>${fmt.day(h.t, fc.tz, fc.now).slice(0, 3)} ${fmt.clock(h.t, fc.tz)}</td><td>${U.T(h.temp)}</td><td>${h.rain < .05 ? '0' : U.us ? (h.rain / 25.4).toFixed(2) + ' in' : h.rain.toFixed(1) + ' mm'}</td><td>${Math.round(h.pRain * 20) * 5}%</td><td>${U.wind(h.wind)}</td></tr>`).join('');
  document.querySelectorAll('#unitRow button').forEach(b => b.setAttribute('aria-pressed', String(!!+b.dataset.u === U.us)));
}

/* ---------- timeline: temperature line above, rain bars below, one shared time axis ---------- */
let geo = null;
function chart() {
  const svg = $('chart'), W = svg.clientWidth, Hh = svg.clientHeight; if (!fc || !W) return; const hs = fc.hours, t0 = hs[0].t, t1 = hs.at(-1).t - H, pr = 14, X = t => (t - t0) / (t1 - t0) * (W - pr), narrow = W < 560;
  const ty = [narrow ? 24 : 30, Hh - 48], ry = [Hh - 40, Hh - 20], ts = hs.map(h => h.temp), lo = Math.min(...ts), hi = Math.max(...ts), Y = v => ty[1] - (v - lo) / (hi - lo || 1) * (ty[1] - ty[0]);
  let g = '', nights = '', a = null; // night bands follow the real sunset and sunrise
  for (let t = t0; t <= t1 + 1; t += H / 4) { const n = isNight(t); if (n && a === null) a = t; if ((!n || t + H / 4 > t1) && a !== null) { nights += `<rect x="${X(a).toFixed(1)}" y="0" width="${Math.max(0, X(t) - X(a)).toFixed(1)}" height="${Hh - 18}" fill="#101f2c" stroke="none"/>`; a = null; } }
  g += nights;
  const line = hs.slice(0, -1).map((h, i) => `${i ? 'L' : 'M'}${X(h.t).toFixed(1)} ${Y(h.temp).toFixed(1)}`).join('');
  g += `<path d="M0 ${ry[1] + .5}H${W - pr}" stroke="#25394a" stroke-width="1"/>`;
  const bw = Math.max(1.5, (W - pr) / 168 - 1), mx = Math.max(4, ...hs.map(h => h.rain));
  g += hs.slice(0, -1).map(h => h.rain >= .1 && h.pRain >= .1 ? (v => `<rect x="${X(h.t).toFixed(1)}" y="${(ry[1] - v).toFixed(1)}" width="${bw.toFixed(1)}" height="${v.toFixed(1)}" rx="${Math.min(1, bw / 3)}" fill="#338ced" stroke="none"/>`)(Math.max(2, Math.sqrt(h.rain / mx) * (ry[1] - ry[0]))) : '').join('');
  g += `<path d="${line}" stroke="#e76624" stroke-width="2"/>`;
  const dayW = (W - pr) / 7; daily(fc, 9).forEach(d => { const s = Math.max(d.t, t0), e = Math.min(d.hours.at(-1).t + H, t1), w = X(e) - X(s); if (s > t0) g += `<path d="M${X(s).toFixed(1)} 0V${Hh - 18}" stroke="#25394a" stroke-width="1"/>`;
    if (w > 34) g += `<text class="d" x="${(X(s) + 4).toFixed(1)}" y="${Hh - 4}">${d.label === 'Today' ? 'Today' : narrow || dayW < 90 ? fmt.parts(d.t, fc.tz).weekday.slice(0, 3) : d.label === 'Tomorrow' ? 'Tomorrow' : fmt.parts(d.t, fc.tz).weekday}</text>`;
    if (d.complete && w > 30) { const x = Math.min(W - pr - 12, Math.max(12, X(d.hotHour.t))); g += `<text class="v" x="${x.toFixed(1)}" y="${(Y(d.max) - 8).toFixed(1)}" text-anchor="middle">${U.T(d.max)}</text>`; } });
  g += '<g id="cur"><path d="" stroke="#eef4f8" stroke-width="2"/><circle r="6" fill="#e76624" stroke="#0c1822" stroke-width="2"/></g>'; svg.innerHTML = g; geo = { X, Y, W, Hh, t0, t1, pr }; cursor();
}
function cursor() { const c = document.getElementById('cur'); if (!c || !geo) return; const x = geo.X(T).toFixed(1), h = at(fc, T); c.children[0].setAttribute('d', `M${x} 0V${geo.Hh - 18}`); c.children[1].setAttribute('cx', x); c.children[1].setAttribute('cy', geo.Y(h.temp).toFixed(1)); }
new ResizeObserver(chart).observe($('track'));
{
  const tr = $('track'); let down = false; const time = e => { const r = tr.getBoundingClientRect(); return geo.t0 + Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width - geo.pr))) * (geo.t1 - geo.t0); };
  const tip = (t, x) => { const h = at(fc, t), el = $('tip'); el.hidden = false; el.innerHTML = `<b>${U.T(h.temp)}</b> ${fmt.day(t, fc.tz, fc.now)}, ${fmt.clock(Math.round(t / H) * H, fc.tz)}<br>${skyWord(h, isNight(t))}, ${Math.round(h.pRain * 20) * 5}% chance of rain`; const w = el.offsetWidth / 2; el.style.left = Math.min(geo.W - w, Math.max(w - 60, x)) + 'px'; };
  tr.addEventListener('pointerdown', e => { if (!geo) return; down = true; tr.setPointerCapture(e.pointerId); stop(); following = false; show(time(e)); });
  tr.addEventListener('pointermove', e => { if (!geo) return; const t = time(e); if (down) show(t, { quiet: true }); tip(t, e.clientX - tr.getBoundingClientRect().left); });
  const end = () => { if (down) { down = false; show(T); } }; tr.addEventListener('pointerup', end); tr.addEventListener('pointercancel', end); tr.addEventListener('pointerleave', () => { if (!down) $('tip').hidden = true; });
  tr.addEventListener('keydown', e => { const s = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 24, PageDown: -24 }[e.key]; if (s) { stop(); following = false; show(T + s * H); e.preventDefault(); } else if (e.key === 'Home') { goNow(); e.preventDefault(); } else if (e.key === 'End') { stop(); following = false; show(geo.t1); e.preventDefault(); } });
}
/* ---------- moving through time ---------- */
let raf = 0, glide = 0;
function stop() { if (playing) { playing = false; cancelAnimationFrame(raf); icons(); show(T); } cancelAnimationFrame(glide); }
const icons = () => { $('playIcon').setAttribute('d', playing ? 'M7 5h4v14H7zM13.5 5h4v14h-4z' : 'M8 5l11 7-11 7z'); $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play the week'); };
$('play').onclick = () => { if (!fc) return; if (playing) return stop(); cancelAnimationFrame(glide); playing = true; following = false; icons(); if (T >= geo.t1 - H) T = geo.t0; let l = performance.now(); const f = n => { if (!playing) return; const d = Math.min(100, n - l); l = n; show(T + d * 1.7 * H / 1000); if (T >= geo.t1 - 1) return stop(); raf = requestAnimationFrame(f); }; raf = requestAnimationFrame(f); };
function go(t) { stop(); following = false; const a = T, s = performance.now(), dur = reduced ? 0 : Math.min(1800, 500 + Math.abs(t - a) / H * 14); const f = n => { const k = dur ? Math.min(1, (n - s) / dur) : 1, e = k * k * (3 - 2 * k); show(a + (t - a) * e, { quiet: k < 1 }); if (k < 1) glide = requestAnimationFrame(f); }; glide = requestAnimationFrame(f); if (innerWidth <= 900) scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' }); }
function goNow() { go(Date.now()); following = true; }
$('goNow').onclick = () => fc && goNow();
$('events').onclick = e => { const b = e.target.closest('button'); if (b) go(evs[b.dataset.i].t); };
$('days').onclick = e => { const b = e.target.closest('button'); if (b) { const d = days[b.dataset.i]; go(d.label === 'Today' ? Math.max(Date.now(), d.mid) : d.mid); } };
$('unitRow').onclick = e => { const b = e.target.closest('button'); if (!b) return; U = units(!!+b.dataset.u); store.set('us', U.us); lastText = ''; if (fc) { evs = events(fc, U); lists(); chart(); show(T); } };
setInterval(() => { if (fc && following && !document.hidden) show(Date.now()); if (fc && !document.hidden && Date.now() - fc.now > 45 * 60e3) load(fc.place, true); }, 60e3);

/* ---------- 3D view ---------- */
try { world = new World($('sky'), { reduced }); world.onFrame = frame; if (import.meta.env.DEV) window.world = world; world.onLost = () => message('The 3D view stopped. Reload the page to start it again.'); } catch (e) { console.error(e); message('This browser cannot draw the 3D view. The forecast still works.'); }
let lk = '';
function frame() {
  const p = world.project(0, 0), el = $('pin'), W = $('sky').clientWidth, on = p.front && p.x > 0 && p.x < W && p.y > 0 && p.y < $('sky').clientHeight && fc; el.hidden = !on; if (on) el.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px)`;
  const s = `Looking ${compass(world.heading())}`; if (s !== lk) $('look').textContent = lk = s;
}
$('in').onclick = () => world?.zoom(.62); $('out').onclick = () => world?.zoom(1.6); $('home').onclick = () => { if (world) { world.resetView(); world.view.tAz = world.bestAz ?? 0; } };

/* ---------- loading ---------- */
function message(t) { $('alert').hidden = !t; $('alert').textContent = t || ''; }
const prog = { data: 0, land: 0 }; let label = '';
function progress(t) { if (t) label = t; const done = prog.data >= 1 && prog.land >= 1; $('stageText').textContent = prog.data >= 1 ? 'Loading the land around you' : label; $('bar').firstElementChild.style.width = (prog.data * 40 + prog.land * 60) + '%'; $('busy').classList.toggle('done', done); }
async function load(place, silent) {
  const id = ++seq; message(''); if (!silent) { stop(); following = true; prog.data = .1; prog.land = world ? 0 : 1; progress('Reading the forecast'); $('place').textContent = place.name; $('moment').textContent = 'Loading'; $('temp').textContent = ''; $('word').textContent = ''; $('say').textContent = ''; lastText = ''; document.title = `${place.name} weather, Skyview`;
    $('events').innerHTML = $('days').innerHTML = $('details').innerHTML = $('models').innerHTML = $('record').innerHTML = $('chart').innerHTML = $('table').innerHTML = ''; $('sure').textContent = ''; fc = null; geo = null; }
  const land = !silent && world ? world.setPlace(place.lat, place.lon, p => { if (id === seq) { prog.land = Math.max(prog.land, p); progress(); } }).then(ok => { if (ok && id === seq) { prog.land = 1; progress(); if (fc) show(T, { snap: true }); } }) : null;
  land?.catch(e => { console.warn(e); if (id === seq) { prog.land = 1; progress(); } });
  try {
    const f = await loadForecast(place, { onStage: s => { if (id === seq && !silent) { prog.data = Math.min(.9, prog.data + .3); progress(s); } } }); if (id !== seq) return;
    fc = f; evs = events(fc, U); days = daily(fc); store.set('place', place); prog.data = 1; progress(); $('pin').firstElementChild.textContent = place.name; $('place').textContent = place.name; lists(); chart(); show(following ? Date.now() : T, { snap: !silent });
    if (fc.modelCount < 3) message('Some forecast models did not answer, so this forecast is less certain than usual.');
  } catch (e) {
    console.error(e); if (id !== seq || silent) return; prog.data = 1; prog.land = 1; progress(); $('moment').textContent = 'No forecast loaded';
    $('alert').hidden = false; $('alert').innerHTML = `${navigator.onLine ? 'The forecast service did not answer.' : 'You are offline.'} <button type="button" style="text-decoration:underline;min-height:44px">Try again</button>`; $('alert').lastElementChild.onclick = () => load(place);
  }
}

/* ---------- search ---------- */
{
  const q = $('q'), ul = $('results'); let list = [], sel = -1, tm = 0, n = 0;
  const draw = msg => { ul.hidden = !(list.length || msg); q.setAttribute('aria-expanded', String(!ul.hidden)); ul.innerHTML = msg ? `<li>${msg}</li>` : list.map((r, i) => `<li role="option" id="r${i}" aria-selected="${i === sel}" data-i="${i}">${esc(r.name)}<small>${esc(r.region)}</small></li>`).join(''); sel >= 0 ? q.setAttribute('aria-activedescendant', 'r' + sel) : q.removeAttribute('aria-activedescendant'); };
  const close = () => { list = []; sel = -1; draw(); }, pick = r => { q.value = ''; close(); q.blur(); load(r); };
  const find = async () => { const s = q.value.trim(), k = ++n; if (s.length < 2) return close(); try { const r = await searchPlaces(s); if (k !== n) return; list = r; sel = r.length ? 0 : -1; draw(r.length ? '' : 'No place found. Check the spelling.'); } catch { if (k === n) { list = []; draw('Search is not working right now.'); } } };
  q.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(find, 260); });
  q.addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (list.length) { sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length; draw(); } e.preventDefault(); } else if (e.key === 'Escape') { n++; close(); } });
  $('search').addEventListener('submit', async e => { e.preventDefault(); clearTimeout(tm); if (!list.length) await find(); if (list[Math.max(0, sel)]) pick(list[Math.max(0, sel)]); });
  ul.addEventListener('pointerdown', e => { const li = e.target.closest('[data-i]'); if (li) { e.preventDefault(); pick(list[li.dataset.i]); } }); q.addEventListener('blur', () => setTimeout(close, 150));
  $('locate').onclick = () => { if (!navigator.geolocation) return message('This browser cannot find your location. Search for your city instead.'); $('locate').disabled = true; navigator.geolocation.getCurrentPosition(p => { $('locate').disabled = false; load({ name: 'Your location', region: '', lat: +p.coords.latitude.toFixed(3), lon: +p.coords.longitude.toFixed(3) }); }, () => { $('locate').disabled = false; message('Location is turned off for this page. Search for your city instead.'); }, { timeout: 12000, maximumAge: 6e5 }); };
}
addEventListener('online', () => { if (!fc) load(store.get('place') || HOME); });
const HOME = { name: 'New Delhi', region: 'Delhi, India', lat: 28.614, lon: 77.209 };
load(store.get('place') || HOME);
