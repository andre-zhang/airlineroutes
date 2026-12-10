import { aircraftById, matchAircraft, AIRCRAFT, type AircraftType } from './aircraft';
import type { AirportDb, Airport } from './airports';
import { resolveAirport } from './airports';
import { blockMinutes, distanceKm, DEFAULT_CRUISE_KMH } from './geo';
import type { Airline, Per, Route, Season, Service } from './types';

export const MAX_RUNS = 99;

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function clampCount(n: number): number {
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(MAX_RUNS, Math.round(n)));
}

/** Change the number of runs, keeping existing assignments and filling new runs with the last aircraft used. */
export function resizeService<T extends Service>(s: T, count: number): T {
  const n = clampCount(count);
  const runs = s.runs.slice(0, n);
  const fill = s.runs.length ? s.runs[s.runs.length - 1] : '';
  while (runs.length < n) runs.push(fill);
  return { ...s, count: n, runs };
}

export function makeService(count: number, per: Per, aircraft = ''): Service {
  const n = clampCount(count);
  return { count: n, per, runs: Array(n).fill(aircraft) };
}

export function weeklyFlights(s: Service): number {
  return s.per === 'day' ? s.count * 7 : s.count;
}

export function weeklySeats(s: Service): number {
  const mult = s.per === 'day' ? 7 : 1;
  return s.runs.reduce((sum, id) => sum + (aircraftById(id)?.seats || 0), 0) * mult;
}

export function formatService(s: Service): string {
  return `${s.count}/${s.per === 'day' ? 'day' : 'wk'}`;
}

/** Aircraft ids used in a service, most frequent first. */
export function aircraftMix(s: Service): { id: string; n: number }[] {
  const counts = new Map<string, number>();
  for (const id of s.runs) if (id) counts.set(id, (counts.get(id) || 0) + 1);
  return [...counts.entries()].map(([id, n]) => ({ id, n })).sort((a, b) => b.n - a.n);
}

export function seasonActive(season: Season | undefined, month: number): boolean {
  return !!season && season.months.includes(month);
}

/** Services operating in a given month (1-12), or base only when month is 0. */
export function servicesFor(route: Route, seasons: Season[], month: number): Service[] {
  const out: Service[] = [route.base];
  if (month) {
    for (const sup of route.supplements) {
      if (seasonActive(seasons.find((s) => s.id === sup.seasonId), month)) out.push(sup);
    }
  }
  return out;
}

/** Every aircraft id assigned anywhere on the route (base + supplements). */
export function routeAircraft(route: Route): Set<string> {
  const ids = new Set<string>();
  for (const s of [route.base, ...route.supplements]) for (const id of s.runs) if (id) ids.add(id);
  return ids;
}

export interface RouteStats {
  km: number;
  minutes: number;
  primary?: AircraftType;
  outOfRange: AircraftType[];
}

export function routeStats(route: Route, db: AirportDb): RouteStats | null {
  const a = db.byCode.get(route.from);
  const b = db.byCode.get(route.to);
  if (!a || !b) return null;
  const km = distanceKm(a.lat, a.lon, b.lat, b.lon);
  const primary = aircraftById(aircraftMix(route.base)[0]?.id);
  const minutes = blockMinutes(km, primary?.cruiseKmh || DEFAULT_CRUISE_KMH);
  const outOfRange = [...routeAircraft(route)]
    .map((id) => aircraftById(id))
    .filter((t): t is AircraftType => !!t && t.rangeKm < km);
  return { km, minutes, primary, outOfRange };
}

/** Routes are two-way: A–B and B–A are the same route. */
export function routeKey(from: string, to: string): string {
  return pairKey(from, to);
}

/** Collapse reverse duplicates (from data saved before routes were two-way). Keeps the first of each pair. */
export function dedupeRoutes(routes: Route[]): Route[] {
  const seen = new Set<string>();
  return routes.filter((r) => {
    const k = pairKey(r.from, r.to);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function pairKey(from: string, to: string): string {
  return from < to ? `${from}-${to}` : `${to}-${from}`;
}

// ---- Bulk entry ---------------------------------------------------------

export interface ParsedLine {
  line: number;
  text: string;
  from?: Airport;
  to?: Airport;
  count: number;
  per: Per;
  aircraft: string;
  error?: string;
}

/**
 * One route per line. Examples:
 *   LHR JFK 3/d 77W
 *   LHR-JFK 10/w A350-900
 *   LHR JFK            (defaults: 1/day, default aircraft)
 *   LHR > Paris CDG 2/day
 * Airports may be IATA codes or names when separated by "-", ">", "→" or ",".
 */
export function parseBulk(
  text: string,
  db: AirportDb,
  opts: { fleet: string[]; defaultAircraft: string; defaultOrigin?: string },
): ParsedLine[] {
  const pool = opts.fleet.map((id) => aircraftById(id)).filter((a): a is AircraftType => !!a);
  const out: ParsedLine[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const textLine = raw.trim();
    if (!textLine || textLine.startsWith('#')) return;
    const res: ParsedLine = { line: i + 1, text: textLine, count: 1, per: 'day', aircraft: opts.defaultAircraft };
    let rest = textLine;

    // frequency: "3/d", "3/day", "10/w", "10/wk", "10/week", "3x daily", "daily", "weekly"
    const freq = rest.match(/(?:^|\s)(\d{1,2})\s*(?:\/|x|×)\s*(d|day|daily|w|wk|week|weekly)\b/i);
    if (freq) {
      res.count = clampCount(Number(freq[1]));
      res.per = freq[2].toLowerCase().startsWith('d') ? 'day' : 'week';
      rest = rest.replace(freq[0], ' ');
    } else {
      const word = rest.match(/(?:^|\s)(daily|weekly)\b/i);
      if (word) {
        res.per = word[1].toLowerCase() === 'daily' ? 'day' : 'week';
        rest = rest.replace(word[0], ' ');
      }
    }

    let parts: string[];
    rest = rest.trim().replace(/^([A-Za-z]{3})-([A-Za-z]{3})\b/, '$1 > $2'); // "LHR-JFK"
    if (/[>→⇄,]|\s-\s/.test(rest)) {
      parts = rest.split(/\s*(?:>|→|⇄|,|\s-\s)\s*/).map((p) => p.trim()).filter(Boolean);
      // The last segment may contain the aircraft after the destination: "JFK 77W"
      if (parts.length === 2) {
        const tail = parts[1].split(/\s+/);
        if (tail.length > 1) {
          const ac = matchAircraft(tail[tail.length - 1], pool) || matchAircraft(tail[tail.length - 1]);
          if (ac) {
            parts[1] = tail.slice(0, -1).join(' ');
            parts.push(tail[tail.length - 1]);
          }
        }
      }
    } else {
      parts = rest.split(/\s+/).filter(Boolean);
    }

    let [fromT, toT, ...acT] = parts;
    if (parts.length === 1 && opts.defaultOrigin) {
      toT = fromT;
      fromT = opts.defaultOrigin;
    }
    if (!fromT || !toT) {
      res.error = 'Need an origin and a destination';
      out.push(res);
      return;
    }
    res.from = resolveAirport(db, fromT);
    res.to = resolveAirport(db, toT);
    if (acT.length) {
      const q = acT.join(' ');
      const ac = matchAircraft(q, pool) || matchAircraft(q);
      if (!ac) res.error = `Unknown aircraft "${q}"`;
      else if (!opts.fleet.includes(ac.id)) res.error = `${ac.model} is not in the fleet`;
      else res.aircraft = ac.id;
    }
    if (!res.from) res.error = `Unknown airport "${fromT}"`;
    else if (!res.to) res.error = `Unknown airport "${toT}"`;
    else if (res.from.iata === res.to.iata) res.error = 'Origin and destination are the same';
    out.push(res);
  });
  return out;
}

export function newRoute(from: string, to: string, service: Service): Route {
  return { id: uid(), from, to, base: { ...service, runs: [...service.runs] }, supplements: [] };
}

/** Remove references to aircraft no longer in the fleet. Returns how many runs were cleared. */
export function clearAircraft(airline: Airline, id: string): { airline: Airline; cleared: number } {
  let cleared = 0;
  const fix = <T extends Service>(s: T): T => {
    if (!s.runs.includes(id)) return s;
    return {
      ...s,
      runs: s.runs.map((r) => {
        if (r === id) {
          cleared++;
          return '';
        }
        return r;
      }),
    };
  };
  const routes = airline.routes.map((r) => ({ ...r, base: fix(r.base), supplements: r.supplements.map(fix) }));
  return { airline: { ...airline, routes }, cleared };
}

export function countAircraftUse(airline: Airline, id: string): number {
  let n = 0;
  for (const r of airline.routes) for (const s of [r.base, ...r.supplements]) for (const x of s.runs) if (x === id) n++;
  return n;
}

export function countSeasonUse(airline: Airline, seasonId: string): number {
  return airline.routes.reduce((n, r) => n + r.supplements.filter((s) => s.seasonId === seasonId).length, 0);
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatMonths(months: number[]): string {
  if (!months.length) return '—';
  // Show as ranges in calendar order, wrapping Dec→Jan.
  const set = new Set(months);
  if (set.size === 12) return 'All year';
  let start = 1;
  while (set.has(start) && set.has(((start + 10) % 12) + 1)) start = (start % 12) + 1;
  // start is now a month whose predecessor is not in the set (or the first month)
  const order = Array.from({ length: 12 }, (_, i) => ((start - 1 + i) % 12) + 1);
  const ranges: string[] = [];
  let i = 0;
  while (i < 12) {
    if (!set.has(order[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < 12 && set.has(order[j + 1])) j++;
    ranges.push(i === j ? MONTHS[order[i] - 1] : `${MONTHS[order[i] - 1]}–${MONTHS[order[j] - 1]}`);
    i = j + 1;
  }
  return ranges.join(', ');
}

export { AIRCRAFT };
