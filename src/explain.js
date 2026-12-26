// Turns numbers into short, plain-English events: what, when, why, what to do, how sure.
const H = 3600e3;
export const fmt = {
  parts: (t, tz) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(t).map(p => [p.type, p.value])),
  dayKey: (t, tz) => { const p = fmt.parts(t, tz); return `${p.year} ${p.month} ${p.day}`; },
  hour: (t, tz) => +fmt.parts(t, tz).hour,
  clock: (t, tz) => { const p = fmt.parts(t, tz), h = +p.hour, m = p.minute; return `${h % 12 || 12}${m === '00' ? '' : ':' + m} ${h < 12 ? 'am' : 'pm'}`; },
  day: (t, tz, now) => { const k = fmt.dayKey(t, tz); return k === fmt.dayKey(now, tz) ? 'Today' : k === fmt.dayKey(now + 24 * H, tz) ? 'Tomorrow' : fmt.parts(t, tz).weekday; },
};
const part = h => h < 5 ? 'night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 21 ? 'evening' : 'night';
// "this evening", "tomorrow morning", "on Friday afternoon"
export function when(t, tz, now) {
  if (t - now < 1.2 * H) return 'now';
  const d = fmt.day(t, tz, now), h = fmt.hour(t, tz), p = part(h);
  if (d === 'Today') return p === 'night' ? (h < 5 ? 'before dawn today' : 'tonight') : `this ${p}`;
  if (h < 5) return `in the early hours of ${d === 'Tomorrow' ? 'tomorrow' : d}`;
  return d === 'Tomorrow' ? `tomorrow ${p}` : `on ${d} ${p}`;
}
const cap = s => s[0].toUpperCase() + s.slice(1);
export const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const compass = d => COMPASS[Math.round(d / 45) % 8];

export function units(us) {
  return {
    us, temp: c => Math.round(us ? c * 1.8 + 32 : c), T: c => `${Math.round(us ? c * 1.8 + 32 : c)}°`,
    dT: c => us ? c * 1.8 : c, wind: k => us ? `${Math.round(k * .6214)} mph` : `${Math.round(k)} km/h`,
    rain: m => us ? (m / 25.4 < .1 ? 'less than 0.1 inch' : `about ${(m / 25.4).toFixed(1)} inches`) : m < 1 ? 'less than 1 mm' : `about ${Math.round(m)} mm`,
    snow: c => us ? `about ${Math.max(.1, c / 2.54).toFixed(1)} inches` : c < 1 ? 'less than 1 cm' : `about ${Math.round(c)} cm`,
    vis: k => us ? `${k * .6214 < 10 ? (k * .6214).toFixed(1) : Math.round(k * .6214)} miles` : k < 1 ? `${Math.round(k * 20) * 50} m` : `${k < 10 ? k.toFixed(1) : Math.round(k)} km`,
  };
}
// Runs of hours where test() is true, joining gaps of up to `gap` hours
export function spells(hours, test, gap = 2, min = 1) {
  const out = []; let s = -1, last = -1;
  hours.forEach((h, i) => { if (!test(h, i)) return; if (s >= 0 && i - last > gap + 1) { out.push([s, last]); s = i; } if (s < 0) s = i; last = i; });
  if (s >= 0) out.push([s, last]);
  return out.filter(([a, b]) => b - a + 1 >= min);
}
const frac = v => v.of ? v.n / v.of : 0;
const maxBy = (a, f) => a.reduce((m, x) => f(x) > f(m) ? x : m);
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
export const aqiWord = a => a <= 50 ? 'Good' : a <= 100 ? 'Fair' : a <= 150 ? 'Poor for sensitive people' : a <= 200 ? 'Unhealthy' : a <= 300 ? 'Very unhealthy' : 'Hazardous';
export const uvWord = u => u < 3 ? 'Low' : u < 6 ? 'Moderate' : u < 8 ? 'High' : u < 11 ? 'Very high' : 'Extreme';
export const windWord = w => w < 6 ? 'Calm' : w < 20 ? 'Light breeze' : w < 39 ? 'Breezy' : w < 62 ? 'Strong wind' : 'Gale';
// How many models show the event at some time inside its window
function modelsAgree(hs, test) {
  const n = hs[0].prModels.length; let of = 0, k = 0;
  for (let m = 0; m < n; m++) { const v = hs.map(h => h.prModels[m]).filter(x => x !== null && x !== undefined); if (!v.length) continue; of++; if (test(v)) k++; }
  return { n: k, of };
}
const sureness = (a) => { const f = frac(a); return f >= .85 ? 'Very likely' : f >= .65 ? 'Likely' : f >= .45 ? 'Could go either way' : 'Possible'; };

// Rain is worth showing when at least 4 in 10 models have it in this hour, the same rule the event list uses
export const isWet = h => (h.pRain >= .33 || frac(h.vRain) >= .4) && h.rain >= .08;
export function skyWord(h, night) {
  if (frac(h.vThunder) >= .4) return 'Thunderstorms';
  if (isWet(h)) {
    if (h.pRain < .33) return h.temp < .8 ? 'Snow possible' : 'Rain possible';
    if (h.temp < .8 || (h.snow > .05 && h.temp < 2.5)) return h.snow > 1 ? 'Heavy snow' : h.snow < .3 ? 'Light snow' : 'Snow';
    return h.rain < .5 ? 'Light rain' : h.rain < 3 ? 'Rain' : 'Heavy rain';
  }
  if (h.vis < 1 || frac(h.vFog) >= .4) return h.fogSeen || frac(h.vFog) >= .4 ? 'Foggy' : 'Fog possible';
  if (h.vis < 4) return 'Hazy';
  // High thin cloud barely dims the sun, so it counts for less
  const c = Math.max(h.low, h.mid * .9, h.high * .5, h.cloud * .55);
  return c < 15 ? (night ? 'Clear' : 'Sunny') : c < 40 ? (night ? 'Mostly clear' : 'Mostly sunny') : c < 72 ? 'Partly cloudy' : c < 90 ? 'Mostly cloudy' : 'Overcast';
}

export function events(fc, U) {
  const { hours: hs, tz, now } = fc, E = [], W = t => when(t, tz, now), clock = t => fmt.clock(t, tz);
  const span = (a, b) => { const A = hs[a].t, B = hs[b].t + H; return fmt.dayKey(A, tz) === fmt.dayKey(B - 1, tz) ? `${fmt.day(A, tz, now)}, ${clock(A)} to ${clock(B)}` : `${fmt.day(A, tz, now)} ${clock(A)} to ${fmt.day(B - 1, tz, now).toLowerCase().replace(/^./, c => fmt.day(B - 1, tz, now).match(/^To/) ? c : c.toUpperCase())} ${clock(B)}`; };
  const add = (kind, level, i, title, time, what, why, tip, sure) => E.push({ kind, level, t: hs[i].t, title, time, what, why, tip, sure });

  /* rain, snow and thunder */
  for (const [a, b] of spells(hs, h => frac(h.vRain) >= .4 && h.rain >= .1, 5)) {
    const long = b - a + 1, wide = hs.slice(Math.max(0, a - 2), b + 3); // models differ by an hour or two on timing
    const r = hs.slice(a, b + 1), mm = sum(wide, h => h.rain), cm = sum(wide, h => h.snow), pk = maxBy(r, h => h.rain), pi = hs.indexOf(pk);
    const agree = modelsAgree(wide, v => v.some(x => x >= .1)), thunder = r.filter(h => frac(h.vThunder) >= .4);
    const before = hs[Math.max(0, a - 9)].press, drop = Math.abs(fc.place.lat) > 20 ? before - Math.min(...r.slice(0, 12).map(h => h.press)) : 0, ph = fmt.hour(pk.t, tz);
    const isSnow = pk.temp < .8 || (cm > .3 && pk.temp < 2.5), sure = { word: sureness(agree), ...agree, text: `${agree.n} of ${agree.of} models show it` };
    if (isSnow) {
      add('snow', cm > 8 ? 2 : 1, pi, `${cm > 8 ? 'Heavy snow' : 'Snow'} ${W(hs[a].t)}`, span(a, b), `${cap(U.snow(cm))} of fresh snow may fall.`,
        `The air is cold enough all the way down, so the ice crystals made in the clouds do not melt before they land.`, cm > 3 ? 'Roads and paths will be slippery. Allow extra time to travel.' : 'Watch for slippery paths.', sure); continue;
    }
    const heavy = pk.rain >= 4 || mm / Math.max(1, long / 24) >= 30, light = mm < 2.5;
    if (thunder.length) {
      add('thunder', 2, hs.indexOf(thunder[0]), `Thunderstorms ${W(thunder[0].t)}`, span(a, b), `Lightning and sudden heavy rain are possible, with ${U.rain(mm)} of rain in total.`,
        `Warm, damp air near the ground is shooting upwards very fast. It builds tall clouds where bits of ice rub together and make electricity. That is lightning.`,
        'If you hear thunder, go indoors. Stay away from trees, open fields and water.', { ...sure, text: `${maxBy(thunder, h => frac(h.vThunder)).vThunder.n} of ${thunder[0].vThunder.of} models show thunder` }); continue;
    }
    const why = drop >= 5 ? `Air pressure is falling. Low pressure lets damp air rise. As it rises it cools, and its water turns into cloud and then rain.`
      : pk.cape > 600 && (ph < 11 || ph > 20) ? `The air is warm and very damp. Air like this rises easily and builds shower clouds, even without the sun.`
        : pk.cape > 600 ? `The sun heats the ground, and the ground heats the damp air above it. That warm air rises quickly and makes showers. Showers are patchy, so one area can get wet while the next stays dry.`
        : `Damp air is rising and cooling. Cool air cannot hold as much water, so the extra water falls as rain.`;
    add('rain', heavy ? 2 : light ? 0 : 1, pi, `${heavy ? 'Heavy rain' : light ? 'Light rain' : 'Rain'} ${frac(agree) < .45 ? 'possible ' : ''}${W(hs[a].t)}`, span(a, b),
      `${light ? 'A little rain' : 'Rain'}, ${U.rain(mm)} in total${long > 3 ? `. The wettest time is around ${clock(pk.t)}` : ''}.`, why,
      heavy ? 'Low roads and underpasses can flood. Leave early and avoid standing water.' : light ? 'A light jacket or small umbrella is enough.' : 'Take an umbrella.', sure);
  }
  /* fog and haze */
  for (const [a, b] of spells(hs.slice(0, 96), h => (h.vis < 1 && h.rain < .3) || frac(h.vFog) >= .4, 3, 2).slice(0, 2)) {
    const r = hs.slice(a, b + 1), lo = maxBy(r, h => -h.vis), n = maxBy(r, h => frac(h.vFog)).vFog;
    const seen = r[0].fogSeen, maybe = frac(n) < .4 && !seen, thick = lo.vis < .3 && !maybe;
    add('fog', thick ? 2 : 1, hs.indexOf(lo), `${thick ? 'Thick fog' : maybe ? 'Fog possible' : 'Fog'} ${W(hs[a].t)}`, span(a, b), `You may only see about ${U.vis(Math.max(.05, lo.vis))} ahead.`,
      lo.wind < 12 ? `The ground cools at night and chills the damp air just above it. With almost no wind, tiny water drops hang in the air. Fog is simply a cloud touching the ground.` : `Mild, damp air is moving over a colder surface and cooling into a low cloud that touches the ground.`,
      'Drive slowly with low-beam lights. Check for train and flight delays.', seen ? null : { word: sureness(n), ...n, text: `${n.n} of ${n.of} models show fog` });
  }
  /* wind */
  for (const [a, b] of spells(hs, h => h.gust >= 55, 4).slice(0, 2)) {
    const r = hs.slice(a, b + 1), pk = maxBy(r, h => h.gust);
    add('wind', pk.gust >= 80 ? 2 : 1, hs.indexOf(pk), `${pk.gust >= 80 ? 'Dangerous' : 'Strong'} gusts ${W(hs[a].t)}`, span(a, b), `Sudden bursts of wind can reach ${U.wind(pk.gust)}, from the ${compass(pk.dir)}.`,
      `Air flows from high pressure to low pressure, like air leaving a tyre. The bigger the difference between two places, the harder the wind blows.`, pk.gust >= 80 ? 'Stay away from trees and loose signs. Avoid travel if you can.' : 'Tie down loose things outside. Take care on a bike or scooter.', null);
  }
  /* day by day */
  const days = daily(fc);
  const full = days.filter(d => d.hours.length >= 18 || d === days[0]);
  const hot = full.filter(d => d.feelsMax >= 38);
  if (hot.length) { const p = maxBy(hot, d => d.feelsMax); add('heat', p.feelsMax >= 43 ? 2 : 1, hs.indexOf(p.hotHour), `${p.feelsMax >= 43 ? 'Dangerous heat' : 'Very hot'} ${hot.length > 1 ? `for ${hot.length} days` : W(p.hotHour.t)}`, `Hottest ${p.label}, ${clock(p.hotHour.t)}`, `It can feel like ${U.T(p.feelsMax)}. The air itself will be ${U.T(p.hotHour.temp)}.`,
    p.hotHour.dew > 21 ? `Your body cools itself when sweat dries. The air is already full of water, so sweat dries slowly and you feel hotter than the thermometer says.` : `Strong sun and dry ground heat the air quickly. With little cloud, nothing blocks the sun.`, 'Drink water often. Stay in the shade from noon to 4 pm. Check on older people and children.', null); }
  const cold = full.filter(d => d.min <= 1);
  if (cold.length) { const p = maxBy(cold, d => -d.min); add('cold', p.min <= -10 ? 2 : 1, hs.indexOf(p.coldHour), `${p.min <= -10 ? 'Severe cold' : 'Frost'} ${W(p.coldHour.t)}`, `Coldest ${p.label}, ${clock(p.coldHour.t)}`, `The temperature falls to about ${U.T(p.min)}.`,
    p.coldHour.cloud < 45 ? `Clouds act like a blanket and keep warmth in. The sky will be mostly clear, so the heat of the day escapes to space.` : `Cold air has moved in from elsewhere, so even the cloud cannot keep it warm.`, p.min <= -10 ? 'Cover your skin outside and protect water pipes.' : 'Wear layers. Cover delicate plants. Watch for ice.', null); }
  for (let i = 1; i < full.length; i++) {
    const d = full[i].max - full[i - 1].max; if (Math.abs(d) < 5 || !full[i - 1].complete) continue;
    const u = Math.round(Math.abs(U.dT(d)));
    add('change', 0, hs.indexOf(full[i].hotHour), `${d > 0 ? 'Warmer' : 'Colder'} ${full[i].label === 'Tomorrow' ? 'tomorrow' : `on ${full[i].label}`}`, full[i].label, `The day will be about ${u}° ${d > 0 ? 'warmer' : 'colder'} than the day before, with a high of ${U.T(full[i].max)}.`,
      full[i].hotHour.cloud - full[i - 1].hotHour.cloud > 35 && d < 0 ? `More cloud will block the sun.` : full[i - 1].hotHour.cloud - full[i].hotHour.cloud > 35 && d > 0 ? `The sky clears, so more sunshine reaches the ground.` : `The wind is bringing in ${d > 0 ? 'warmer' : 'colder'} air from the ${compass(full[i].hotHour.dir)}.`, d > 0 ? 'You will need fewer layers.' : 'Keep a warm layer ready.', null); break;
  }
  const uv = full.filter(d => d.uv >= 8);
  if (uv.length) { const p = uv[0], h = maxBy(p.hours, x => x.uv); add('uv', p.uv >= 11 ? 1 : 0, hs.indexOf(h), `Strong sun ${W(h.t)}`, `${p.label}, strongest around ${clock(h.t)}`, `The UV index reaches ${Math.round(p.uv)} (${uvWord(p.uv).toLowerCase()}). Skin can burn in under 25 minutes.`, `The sun is high in the sky, so its rays take a short path through the air and arrive stronger.`, 'Use sunscreen, a hat and sunglasses.', null); }
  const bad = spells(hs, h => h.aqi > 150, 12, 3)[0];
  if (bad) { const r = hs.slice(bad[0], bad[1] + 1), p = maxBy(r, h => h.aqi); add('air', p.aqi > 200 ? 2 : 1, hs.indexOf(p), `${aqiWord(p.aqi)} air ${W(hs[bad[0]].t)}`, `Worst ${fmt.day(p.t, tz, now) === 'Today' ? 'today' : fmt.day(p.t, tz, now)}, ${clock(p.t)}`, `The air quality index may reach ${Math.round(p.aqi)}. Above 150 is unhealthy for everyone.`,
    p.wind < 10 ? `There is very little wind, so smoke and dust are not blown away. They stay near the ground where we breathe.` : `Smoke and dust in the air are building up faster than the wind clears them.`, 'Wear an N95 mask outside. Keep windows shut and avoid hard exercise outdoors.', null); }
  if (!E.some(e => ['rain', 'thunder', 'snow'].includes(e.kind))) {
    const ag = modelsAgree(hs.slice(0, 120), v => v.reduce((x, y) => x + y, 0) < 1);
    add('dry', 0, Math.min(24, hs.length - 1), 'Dry for the next 5 days', 'No rain expected', `Little or no rain is expected.`, hs[24].press > 1017 && fc.elev < 1500 ? `High pressure is sitting over the area. It pushes air gently down, and sinking air dries out instead of making clouds.` : `The air is too dry, or too still, to build rain clouds.`, 'Good for drying clothes, travel and outdoor plans.', { word: sureness(ag), ...ag, text: `${ag.n} of ${ag.of} models stay dry` });
  }
  return E.sort((a, b) => a.t - b.t);
}

export function daily(fc, count = 7) {
  const { hours, tz, now } = fc, map = new Map();
  for (const h of hours) { const k = fmt.dayKey(h.t, tz); map.has(k) || map.set(k, []); map.get(k).push(h); }
  return [...map.values()].filter((d, i) => d.length >= 12 || (i === 0 && d.length >= 3)).slice(0, count).map(d => {
    const hot = maxBy(d, h => h.temp), cold = maxBy(d, h => -h.temp), rain = sum(d, h => h.rain), ag = modelsAgree(d, v => v.reduce((x, y) => x + y, 0) >= .2);
    const lit = d.filter(h => { const x = fmt.hour(h.t, tz); return x >= 8 && x <= 18; }), use = lit.length ? lit : d, avg = k => sum(use, h => h[k]) / use.length;
    const wet = maxBy(d, h => h.rain), thunder = d.some(h => frac(h.vThunder) >= .4);
    // Day summary: rain if most models give rain, else the typical daytime sky
    const typical = { ...use[use.length >> 1], low: avg('low'), mid: avg('mid'), high: avg('high'), cloud: avg('cloud'), vis: avg('vis'), rain: 0, pRain: 0, vRain: { n: 0, of: 1 }, vThunder: { n: 0, of: 1 }, vFog: { n: 0, of: 1 } };
    const word = thunder ? 'Thunderstorms' : frac(ag) >= .5 && rain >= .3 ? (wet.temp < .8 || (sum(d, h => h.snow) > .3 && wet.temp < 2.5) ? 'Snow' : rain < 2.5 ? 'Light rain' : rain < 25 ? 'Rain' : 'Heavy rain') : skyWord(typical, !lit.length);
    return { t: d[0].t, mid: use[use.length >> 1].t, label: fmt.day(d[0].t, tz, now), hours: d, complete: d.length >= 18, max: hot.temp, min: cold.temp, hotHour: hot, coldHour: cold, feelsMax: Math.max(...d.map(h => h.feels)), rain, snow: sum(d, h => h.snow), chance: frac(ag), uv: Math.max(...d.map(h => h.uv)), word };
  });
}

// Two or three short sentences for the moment on screen
export function describe(h, fc, U, night) {
  const s = [], w = skyWord(h, night), d = h.feels - h.temp;
  s.push({ Thunderstorms: 'Thunder and lightning are likely', 'Rain possible': 'Rain is possible, but this hour may stay dry', 'Snow possible': 'Snow is possible, but this hour may stay dry', 'Light rain': 'Light rain is likely', Rain: 'It is likely to be raining', 'Heavy rain': 'Heavy rain is likely', Snow: 'Snow is likely', 'Light snow': 'Light snow is likely', 'Heavy snow': 'Heavy snow is likely', 'Fog possible': 'Fog is possible, but most models keep it clear', Foggy: `Fog hides everything beyond ${U.vis(Math.max(.05, h.vis))}`, Hazy: `The air is hazy. You can see about ${U.vis(h.vis)}`, Clear: 'The sky is clear', Sunny: 'Sunny with almost no cloud', 'Mostly clear': 'Mostly clear with a few clouds', 'Mostly sunny': 'Mostly sunny with a few clouds', 'Partly cloudy': night ? 'Some cloud with clear gaps' : 'A mix of sun and cloud', 'Mostly cloudy': 'More cloud than clear sky', Overcast: 'Cloud covers the whole sky' }[w]);
  if (d >= 2.5) s.push(`It feels warmer, about ${U.T(h.feels)}, because the air is humid`);
  else if (d <= -2.5) s.push(`It feels ${h.temp > 18 ? 'cooler' : 'colder'}, about ${U.T(h.feels)}, because ${h.wind > 14 ? 'the wind takes heat from your skin' : 'the air is dry'}`);
  if (h.wind >= 20) s.push(`A ${h.wind >= 39 ? 'strong wind' : 'breeze'} blows from the ${compass(h.dir)}`);
  return s.slice(0, 3).join('. ') + '.';
}
export const surenessText = h => h.sd < 1 ? 'The models agree closely' : h.sd < 2 ? 'The models mostly agree' : 'The models disagree, so expect changes';
