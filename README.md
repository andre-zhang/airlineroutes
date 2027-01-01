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

  To keep data transfer low (Neon's free plan allows 5 GB a month), a save sends only what changed and the database applies it, so nothing is read back; a load leaves out the aircraft-by-aircraft rotations plan, which each device works out again from the saved times (registrations can differ slightly between devices) and keeps in the browser (IndexedDB) for that schedule, along with each route's generated times, so big airlines open quickly on the next visit. A new deploy starts that cache afresh.

Each airline lives at `/<slug>`; `/<slug>/view` is the network view. Its Filters menu (period, from, to, country, aircraft, length) is the same one the Routes tab opens from its Filters button; a country matches a route at either end.

## Deploying to Vercel

The API runs as a serverless function (`api/index.js`), and `vercel.json` routes `/api/*` to it and every other path to the app. Vercel has no writable disk, so set `DATABASE_URL` (Neon) in the project's environment variables. `/api/health` reports whether storage is reachable.

## Adding routes

- Routes are two-way: `LHR–JFK` covers both directions with the same schedule.
- All editing happens in the side panel (drag its left edge to resize). With nothing selected it shows the New route form: the origin remembers the last one you used; set flights, per-flight aircraft and seasonal extras, then Add route. Enter in To, then Enter again, adds it.
- Click a route in the table or map to edit it in the same panel; "+ New route" goes back to the form. In the panel the route's airports link to their pages; "Change" swaps an end. The open route is kept in the address (`?route=`), so Back or a reload reopens it. A route opened from another page (a flight, an airport, the network view) closes back to that page.
- The ← at the top left (and "← Back" on pages) goes back to the page you were on, like the browser's back button; on a page opened directly it goes up a level instead.
- Click a city on the map to add it to the Cities filter (the same as picking it in Filters); click it again to take it off.
- Above the routes table: the Filters menu, with a search (codes, cities, countries, aircraft) and seats a week each way among its filters.
- Batch edit: tick routes in the table; the panel switches to batch actions.
- Airports tab: every airport you serve, each with a page showing its departures/arrivals board, the routes serving it, and a Rename button for its display name (what boards, the map and the rest of the app show, in place of the city; the real airport name, code and location stay). Old `/board/XXX` links go to the airport page. Boards outside English-speaking places can be shown in the local language (one per place; French in Quebec); city names come from CLDR time-zone cities and @countrystatecity native names (`node scripts/board-names.mjs` rebuilds `public/board-names.json` and `src/lib/boardRegions.json`; see the script for its inputs). Airport names elsewhere (routes table, network view, boards, flight pages, hubs) link to that page, and its routes link to the editor.
- Copy routes: press Copy routes (or "Copy to another origin…" with routes ticked), tick the routes to copy (clicking a row ticks it), and pick a new origin. Each copy keeps its destination (the non-hub end), flights, aircraft per run, seasonal services and cabin; manual times are dropped so the new origin gets its own. The preview flags aircraft that can't make the new distance, and skips routes already flown from there. The new routes are left ticked to adjust together.
- Tables: click any column header to sort by it (again to reverse). Text sorts naturally (A2 before A10), empty cells go last, and ties keep the table's own order. The route timetable sorts whole round trips within each season group.
- Undo/redo: Ctrl+Z / Ctrl+Shift+Z.
- Saving: changes save automatically, and only what changed is sent (`PATCH /api/airlines/:slug`), so two windows or devices editing at once keep each other's changes (the server merges by field, and route by route). Each window picks up changes saved elsewhere when you come back to it, and every 20 seconds while open (from `GET /api/airlines/:slug/rev`). A change made just before closing or leaving the page is still sent, and failed saves retry.

## Schedules

- Each flight on a route is a round trip: an outbound departure from the route's origin and a return after the turnaround (getting off plus boarding: 35 min for aircraft under 100 seats, 50 min for 100–200, 70 min over 200; manual return times too; times stay the same local time all year, so the turnaround allows for the week the outbound lands latest, e.g. Toronto–Whitehorse lands an hour later in winter when Toronto falls back and Yukon doesn't) (or the next morning from 05:00 if that would be in the middle of the night: red-eyes and overnight stops are fine). On short routes flown several times a day, if nothing would leave the far end before 08:30, the day's last flight stays overnight there and flies back first thing. Timetables count return times from the outbound's day: 07:20⁺¹ is the next morning, and an arrival marked ⁺¹ or ⁻¹ lands the day after or before.
- Departure times are generated (`src/lib/timetable.ts`): each time is scored by how popular its local departure hour and local arrival hour are, with a bonus for overnight long-haul (evening out, morning in) and small per-airport "banks". Flights can leave as late as 02:00; nothing leaves between 02:00 and 05:00 local. Flights on one route are kept apart (about 60 min, less on very busy routes), each way. Times are drawn from that score with a seeded random number, and times already used on the route push later ones away, so they're plausible and spread out but not even. The same routes always give the same times.
- Times show only when you open a route (Routes tab panel, Network view, flight pages) and can be edited there; edited times are bold, Reset goes back to generated ones.
- Flight numbers: long haul from 1, medium from 301, short from 601, regional from 1001 (a band that outgrows its block pushes the next one up, so numbers never repeat); odd outbound, even return. They follow route order, so deleting a route renumbers later ones.
- Airport pages open with stats: routes, departures and seats a day (averaged over the year, with the busiest season's departures), countries, aircraft types.
- Boards (on each airport's page): long days show 50 flights (on today's date, from now on) with a View all button; departures/arrivals per date, with gates allocated per airport and day (`src/lib/gates.ts`) so no two flights share a gate at once: a departure holds its gate from boarding (25/35/45 min before, by aircraft size) until 5 min after pushback, an arrival while everyone gets off (10/15/25 min). Your hubs (or, with no hubs set, airports with 10+ routes) use domestic piers A–C and international D–F; each route leans to one pier, and piers grow gates as needed. Other airports are shared with other airlines, so each has its own gate naming, picked from its code and sized to the airport (piers like C32, terminal-numbered like 214, or plain numbers like 47, split domestic/international), and flights take a random free gate that changes day to day. Click a flight for its page. A flight page shows the aircraft flying it on the chosen day (pick a day in Next flights; the address carries it as `?date=`), with its flight before and after, so you can follow one jet through its week. These come from the last rotations Update.
- Cabins: on the Fleet tab, each aircraft type can have a regular and a premium-heavy layout (business / premium economy / economy). Routes are regular unless set to premium heavy in the route editor (or for several at once from the selection panel); a premium-heavy route flies the premium-heavy layout, or the regular one if the type has none. Seat counts use the layout. Premium-heavy aircraft are a separate fleet in rotations and the optimiser: they only fly premium-heavy routes.
- Rotations: aircraft of a type are pooled, so a jet back from one route goes straight out on another (Routes/jet shows how many each flies a week). Trips can be multi-leg, e.g. YYZ–SHA, SHA–YVR, YVR–YYC, YYC–YYZ: a route's return doesn't have to be flown by the jet that flew out, so Update may move a return to before its own outbound has turned round when a jet in from another route is there to take it (the aircraft count decides whether that helps). Update spends about 20 seconds in a background worker moving generated departure times, single flights or whole round trips, by up to the "Adjust times ±" box (default 60 min, 0 to leave times alone, up to 240; never manually set times, always at sensible local hours) to flatten peaks: the fleet a type needs is counted exactly from how many aircraft are away or turning at once at each airport, and a move is kept when it needs no more aircraft and leaves less flying crowded near the peaks (with a small cost for moving at all, for leaving between midnight and 06:30, and for bunching flights on one route together; two flights on a route are never moved to within 45 min of each other). Each type is searched twice: once with the week starting Monday 00:00, then from its quietest minute, so short-haul peaks that straddle midnight are visible too. It then chains the week's flights onto individual aircraft for the chosen month, with fake registrations. Update saves the plan for the chosen month (its times and month; each device chains the aircraft again from them); months with other seasons on (e.g. Winter peak when the plan is for May) get their own plan, worked out from the same times when a page needs it, so every flight on every date has an aircraft. Registration links carry the date (`?date=`) so the aircraft page shows that season's week. Times stay the same local time all year, so a connection made in one week allows for the season the incoming flight lands latest (Toronto–Beijing lands an hour later in winter), and the plan holds every month. The chains loop: at each airport, starting from the moment no aircraft is needed on the ground, every departure takes an aircraft that has landed and turned round, so the jets landing on Sunday night are the ones leaving on Monday. A loop that takes k weeks to come round is flown by k aircraft a week apart, and the Gantt starts each row with the flight that brings that aircraft into the week. Only recalculated when you press Update. Week (marked every 3 hours, scrolls sideways) or single-day view; filter to one aircraft type from the menu or by clicking its row in the Fleet needed table.
- Metro codes (Airports tab only): city codes like NYC, LON and BJS are listed once you fly to two of their airports. Their page is like an airport's, with the airports in the city, and a board that also shows which airport each flight uses. Cities whose real code is also an airport's (SHA is Hongqiao) get a made-up one: SHG Shanghai, BKG Bangkok, ISX Istanbul, TPX Taipei, DBX Dubai, KUX Kuala Lumpur, CDX Chengdu, MXC Mexico City, HOX Houston, DFX Dallas, THX Tehran.
- Aircraft pages (`/:slug/aircraft/:registration`): a jet's cabin layout, block hours, its week at a glance and flight by flight, and a map of where it flies. Registrations link here from Rotations, boards and flight pages, and a route timetable's aircraft links to the jet flying that flight next.
- Local / home time toggle: home is the main hub's zone (Toronto if no hub).

## Tests

```
npm test           # unit tests (search, geo, schedule, storage)
                   # set TEST_DATABASE_URL to also test the Postgres store
npm run e2e        # builds, then drives the app in Chromium via Playwright
```

## Data

Airports: [OurAirports](https://ourairports.com/data/) (public domain), large and medium airports with IATA codes, via the `airports-json` package. Rebuild with `npm run airports`. Map: Natural Earth via `world-atlas`. Aircraft figures are typical published values and are approximate. Block times (listed departure to listed arrival) are flight time plus 20 min taxi and a 10 min buffer; flight time is from great-circle distance and cruise speed, with a climb/descent allowance and a wind adjustment by direction.
