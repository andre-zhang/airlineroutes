# Airline Routes

Build a fictional airline: fleet, route network, seasonal schedules, and a map of it all.

## Run

```
npm install
npm run dev        # http://localhost:5173
```

Production: `npm run build && npm start`. Airlines are saved as JSON in `data/` (set `DATA_DIR` to change).

Each airline lives at `/<slug>`; `/<slug>/view` is the network view.

## Adding routes quickly

- **Quick add bar**: the origin stays put (defaults to the main hub). Type a destination and press Enter to add it. Press Tab instead to set frequency/aircraft first. Click an airport on the map to make it the origin.
- **Bulk add**: one route per line, e.g. `LHR JFK 3/d 77W`, `LHR-CDG 10/w A320neo`, `London Heathrow > Tokyo Haneda daily 789`. A line with just `DXB` flies from the main hub.
- **Batch edit**: tick routes in the table to set aircraft or frequency, or delete them together.
- Undo/redo: Ctrl+Z / Ctrl+Shift+Z.

## Tests

```
npm test           # unit tests (search, geo, schedule, bulk parser)
npm run e2e        # builds, then drives the app in Chromium via Playwright
```

## Data

Airports: [OurAirports](https://ourairports.com/data/) (public domain), large and medium airports with IATA codes, via the `airports-json` package. Rebuild with `npm run airports`. Map: Natural Earth via `world-atlas`. Aircraft figures are typical published values and are approximate. Block times are estimates from great-circle distance and cruise speed.
