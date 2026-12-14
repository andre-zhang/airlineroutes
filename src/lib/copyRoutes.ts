// Copy routes to another origin: keep each route's destination, schedule
// (frequency, aircraft per run, seasonal services) and cabin, change the origin.
// Manually set times are dropped: they were picked for the old origin, and the
// new route gets its own generated times.

import type { AirportDb } from './airports';
import type { AircraftType } from './aircraft';
import { routeKey as pairKey, routeStats, uid } from './schedule';
import type { Airline, Route, Service } from './types';

export type CopyStatus = 'ok' | 'same' | 'exists' | 'repeat';

export interface CopyItem {
  source: Route;
  /** The end of the source route that is kept. */
  dest: string;
  /** The new route (also for skipped ones, so the preview can show it). */
  route: Route;
  status: CopyStatus;
  /** For 'exists': the route already flying from the new origin there. */
  existingId?: string;
  km: number;
  outOfRange: AircraftType[];
}

/**
 * The destination of a route: the end that isn't the hub. Routes are usually
 * stored hub first, but a route entered the other way round still copies its
 * non-hub end.
 */
export function destinationOf(r: Route, hubs: string[]): string {
  const fromHub = hubs.includes(r.from);
  const toHub = hubs.includes(r.to);
  if (toHub && !fromHub) return r.from;
  return r.to;
}

const stripTimes = <T extends Service>(s: T): T => {
  const { times: _t, ...rest } = s;
  return { ...rest, runs: [...s.runs] } as T;
};

export function planCopy(airline: Airline, db: AirportDb, sources: Route[], origin: string): CopyItem[] {
  const existing = new Map(airline.routes.map((r) => [pairKey(r.from, r.to), r.id]));
  const seen = new Set<string>();
  return sources.map((source) => {
    const dest = destinationOf(source, airline.hubs);
    const route: Route = {
      id: uid(),
      from: origin,
      to: dest,
      base: stripTimes(source.base),
      supplements: source.supplements.map((s) => ({ ...stripTimes(s), id: uid() })),
      ...(source.cabin ? { cabin: source.cabin } : {}),
    };
    const key = pairKey(origin, dest);
    let status: CopyStatus = 'ok';
    let existingId: string | undefined;
    if (!origin || dest === origin) status = 'same';
    else if (existing.has(key)) {
      status = 'exists';
      existingId = existing.get(key);
    } else if (seen.has(key)) status = 'repeat';
    seen.add(key);
    const st = status === 'same' ? null : routeStats(route, db);
    return { source, dest, route, status, existingId, km: st?.km ?? 0, outOfRange: st?.outOfRange ?? [] };
  });
}
