# Airline Routes

Build a fictional airline: fleet, route network, seasonal schedules, and a map of it all.

## Run

```
npm install
npm run dev        # http://localhost:5173
```

Production: `npm run build && npm start`.

## Storage

- Default: one JSON file per airline in `data/` (set `DATA_DIR` to change).
- Postgres (e.g. Neon): put the connection string in `.env` or the environment and restart:

  ```
  DATABASE_URL=postgresql://user:pass@ep-xxx.neon.tech/neondb?sslmode=require
  ```

  The `airlines` table is created automatically. Existing JSON files are not imported.

Each airline lives at `/<slug>`; `/<slug>/view` is the network view.

## Deploying to Vercel

The API runs as a serverless function (`api/index.js`), and `vercel.json` routes `/api/*` to it and every other path to the app. Vercel has no writable disk, so set `DATABASE_URL` (Neon) in the project's environment variables. `/api/health` reports whether storage is reachable.

## Adding routes

- Routes are two-way: `LHR–JFK` covers both directions with the same schedule.
- Quick add bar: the origin remembers the last one you used. Type a destination and press Enter to add it; press Tab instead to set frequency/aircraft first.
- A new or clicked route opens in the side panel (drag its left edge to resize). Each flight gets its own aircraft, with "Apply to all".
- Seasonal extra flights are set per route in the panel, using the seasons from the Seasons tab.
- Click a city on the map to highlight its routes; click it again or the map background to clear.
- Batch edit: tick routes in the table to set aircraft or frequency, or delete them together.
- Undo/redo: Ctrl+Z / Ctrl+Shift+Z.

## Tests

```
npm test           # unit tests (search, geo, schedule, storage)
                   # set TEST_DATABASE_URL to also test the Postgres store
npm run e2e        # builds, then drives the app in Chromium via Playwright
```

## Data

Airports: [OurAirports](https://ourairports.com/data/) (public domain), large and medium airports with IATA codes, via the `airports-json` package. Rebuild with `npm run airports`. Map: Natural Earth via `world-atlas`. Aircraft figures are typical published values and are approximate. Block times are estimates from great-circle distance and cruise speed.
