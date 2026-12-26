# Skyview

A 3D weather forecast. It draws the coming sky over the real land around any place and explains the weather in simple English.

## Run it

    npm install
    npm run dev        # open http://localhost:5173

`npm run build` writes a static site to `dist/` that any web host can serve. There is no server, account, API key or AI model, and nothing costs money. Open-Meteo's free service is for non-commercial use, so a commercial app needs its paid plan or your own copy of its open-source server.

`./deploy.sh` publishes a new version to GitHub Pages.

## How the forecast is made

1. Seven independent national weather models are read from Open-Meteo, plus its standard forecast.
2. Each one is compared with a month of real readings from the nearest airport weather station.
3. Its usual error at each hour of the day is removed, and the more accurate models count for more.
4. If the standard forecast has been the more accurate one at that station, the app uses that instead.
5. The next few hours are nudged towards what the station measures right now.
6. Rain chance comes from how many models show rain, adjusted to how often it really rained.

`node tools/backtest.mjs` scores this on real readings from 20 cities. On 26 December 2026 the average day-ahead temperature miss was 0.90 C, against 1.32 C for the standard forecast. It was scored at airports, over one autumn. Places without a station nearby get a plain average of the models.

`node tests/smoke.mjs` prints the live forecast text for eight cities.

## What is real in the picture

Land shape, satellite colour, sun, moon and its phase, stars fading at dusk, city lights, cloud amount at three heights, wind direction, rain, snow, fog and lightning risk all come from data. The exact shape and place of each cloud is invented, because no forecast knows that. Haze is drawn thinner than measured so the land stays visible. Clouds drift faster than in life.

## Files

- `src/engine.js` data, station correction, blending
- `src/explain.js` events and plain-English text
- `src/world.js`, `src/shaders.js`, `src/tiles.js`, `src/noise.js` the 3D view
- `src/main.js`, `src/style.css`, `index.html` the interface
