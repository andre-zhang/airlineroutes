// Gates: each airport's flights for a day, given gates so that no two use one at once.
//
// A departure holds its gate from boarding (30, 45 or 60 minutes before, by
// aircraft size) until 15 minutes after pushback; an arrival holds it for 25
// minutes. Busy airports have domestic piers A–C and international piers D–F;
// quieter ones use A (domestic) and B (international). Each route leans to a
// pier of its own, and within a pier the gate that has been free longest is
// used, so the numbers spread out. A pier grows a gate when all are busy.

import type { AirportDb } from './airports';
import { aircraftById } from './aircraft';
import { addDays, ymdString, type YMD } from './time';
import { arrivalLocal, hash, operatesOn, rng, timetable, type Leg } from './timetable';
import type { Airline } from './types';

export type Kind = 'dep' | 'arr';

export interface Row {
  leg: Leg;
  depDate: YMD;
  /** Local minutes at the board's airport on the board's date. */
  time: number;
  other: string;
}

/** The day's departures or arrivals at an airport, in time order. */
export function boardRows(airline: Airline, db: AirportDb, airport: string, date: YMD, kind: Kind): Row[] {
  const tt = timetable(airline, db);
  const rows: Row[] = [];
  for (const leg of tt.legs) {
    if (kind === 'dep') {
      if (leg.from !== airport || !operatesOn(leg, date, airline.seasons)) continue;
      rows.push({ leg, depDate: date, time: leg.dep, other: leg.to });
    } else {
      if (leg.to !== airport) continue;
      // Arrivals today may have left up to two days earlier (or the next day, crossing the date line).
      for (const k of [-1, 0, 1, 2]) {
        const depDate = addDays(date, -k);
        if (!operatesOn(leg, depDate, airline.seasons)) continue;
        const arr = arrivalLocal(leg, db, depDate);
        if (Math.floor(arr / 1440) !== k) continue;
        rows.push({ leg, depDate, time: arr - k * 1440, other: leg.from });
      }
    }
  }
  return rows.sort((a, b) => a.time - b.time || a.leg.num - b.leg.num);
}

const boarding = (aircraft: string) => {
  const seats = aircraftById(aircraft)?.seats ?? 150;
  return seats < 100 ? 30 : seats <= 200 ? 45 : 60;
};
const BUFFER = 5; // minutes a gate stands empty between users

const key = (kind: Kind, leg: Leg, depDate: YMD) => `${kind}|${leg.num}|${ymdString(depDate)}`;

const cache = new WeakMap<object, Map<string, Map<string, string>>>();

/** Gates for every departure and arrival at an airport on a date. */
export function gatePlan(airline: Airline, db: AirportDb, airport: string, date: YMD): Map<string, string> {
  const tt = timetable(airline, db);
  let byDay = cache.get(tt);
  if (!byDay) cache.set(tt, (byDay = new Map()));
  const ck = `${airport}|${ymdString(date)}|${airline.hubs.join(',')}`;
  const hit = byDay.get(ck);
  if (hit) return hit;

  const here = db.byCode.get(airport);
  const events = [
    ...boardRows(airline, db, airport, date, 'dep').map((r) => ({ ...r, kind: 'dep' as Kind, start: r.time - boarding(r.leg.aircraft), end: r.time + 15 })),
    ...boardRows(airline, db, airport, date, 'arr').map((r) => ({ ...r, kind: 'arr' as Kind, start: r.time, end: r.time + 25 })),
  ].sort((a, b) => a.start - b.start || a.leg.num - b.leg.num);

  const busy = airline.hubs.includes(airport) || events.length > 40;
  // free[pier][gate] = minute the gate is free again
  const free = new Map<string, number[]>();
  const out = new Map<string, string>();
  for (const e of events) {
    const intl = !!here && db.byCode.get(e.other)?.country !== here.country;
    const piers = busy ? (intl ? ['D', 'E', 'F'] : ['A', 'B', 'C']) : intl ? ['B'] : ['A'];
    // Each route leans to one pier, then any other that has room.
    const lean = Math.floor(rng(hash(`pier|${airport}|${e.leg.route.id}`))() * piers.length);
    const order = piers.map((_, i) => piers[(lean + i) % piers.length]);
    let gate = '';
    for (const p of order) {
      const g = free.get(p) || [];
      let best = -1;
      for (let i = 0; i < g.length; i++) if (g[i] + BUFFER <= e.start && (best < 0 || g[i] < g[best])) best = i;
      if (best >= 0) {
        g[best] = e.end;
        gate = `${p}${best + 1}`;
        break;
      }
    }
    if (!gate) {
      // All busy: open a gate on the leaning pier, or the smallest one if it is much bigger.
      let p = order[0];
      for (const q of order) if ((free.get(q)?.length || 0) + 4 < (free.get(p)?.length || 0)) p = q;
      const g = free.get(p) || [];
      g.push(e.end);
      free.set(p, g);
      gate = `${p}${g.length}`;
    }
    out.set(key(e.kind, e.leg, e.depDate), gate);
  }
  byDay.set(ck, out);
  return out;
}

/** Departure gate of a flight leaving on depDate. */
export function depGate(airline: Airline, db: AirportDb, leg: Leg, depDate: YMD): string {
  return gatePlan(airline, db, leg.from, depDate).get(key('dep', leg, depDate)) || '';
}

/** Arrival gate of a flight that left on depDate. */
export function arrGate(airline: Airline, db: AirportDb, leg: Leg, depDate: YMD): string {
  const day = Math.floor(arrivalLocal(leg, db, depDate) / 1440);
  return gatePlan(airline, db, leg.to, addDays(depDate, day)).get(key('arr', leg, depDate)) || '';
}
