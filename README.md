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

## Adding routes quickly

- Routes are two-way: `LHR–JFK` covers both directions with the same schedule.
- **Quick add bar**: the origin stays put (defaults to the main hub). Type a destination and press Enter to add it. Press Tab instead to set frequency/aircraft first. Click an airport on the map to make it the origin.
- **Bulk add**: one route per line, e.g. `LHR JFK 3/d 77W`, `LHR-CDG 10/w A320neo`, `London Heathrow > Tokyo Haneda daily 789`. A line with just `DXB` flies from the main hub.
- **Batch edit**: tick routes in the table to set aircraft or frequency, or delete them together.
- Undo/redo: Ctrl+Z / Ctrl+Shift+Z.

## Tests

```
npm test           # unit tests (search, geo, schedule, bulk parser, storage)
                   # set TEST_DATABASE_URL to also test the Postgres store
npm run e2e        # builds, then drives the app in Chromium via Playwright
```

## Data

Airports: [OurAirports](https://ourairports.com/data/) (public domain), large and medium airports with IATA codes, via the `airports-json` package. Rebuild with `npm run airports`. Map: Natural Earth via `world-atlas`. Aircraft figures are typical published values and are approximate. Block times are estimates from great-circle distance and cruise speed.
