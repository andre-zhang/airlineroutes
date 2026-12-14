// Gates: each airport's flights for a day, given gates so that no two use one at once.
//
// A departure holds its gate from boarding (30, 45 or 60 minutes before, by
// aircraft size) until 15 minutes after pushback; an arrival holds it for 25
// minutes.
//
// The airline's own hubs (or, with no hubs set, any airport with 10 or more
// routes) have domestic piers A–C and international piers D–F. Each
// route leans to a pier of its own, and within a pier the gate that has been
// free longest is used, so the numbers spread out. A pier grows a gate when
// all are busy.
//
// Everywhere else the airline shares the airport with others, so flights get
// whatever gate is free that day: each airport has its own gate naming (piers
// like C32, terminal-numbered like 214, or plain numbers), sized to the
// airport, and the pick changes from day to day.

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

  // With no hubs set, airports with 10 or more routes count as the airline's own.
  const own = airline.hubs.length ? airline.hubs.includes(airport) : airline.routes.filter((r) => r.from === airport || r.to === airport).length >= 10;
  const out = new Map<string, string>();
  const intlOf = (other: string) => !!here && db.byCode.get(other)?.country !== here.country;
  if (!own) {
    const names = outstationGates(airport, here?.size ?? 1);
    const pick = rng(hash(`gate|${airport}|${ymdString(date)}`));
    // until[name] = minute the gate is free again
    const until = new Map<string, number>();
    for (const e of events) {
      const intl = intlOf(e.other);
      const pool = names.pool[intl ? 1 : 0];
      const freeNow = pool.filter((g) => (until.get(g) ?? -Infinity) + BUFFER <= e.start);
      let gate = freeNow.length ? freeNow[Math.floor(pick() * freeNow.length)] : '';
      for (let i = pool.length; !gate; i++) {
        const g = names.name(intl ? 1 : 0, i);
        if ((until.get(g) ?? -Infinity) + BUFFER <= e.start) gate = g;
      }
      until.set(gate, e.end);
      out.set(key(e.kind, e.leg, e.depDate), gate);
    }
    byDay.set(ck, out);
    return out;
  }

  // free[pier][gate] = minute the gate is free again
  const free = new Map<string, number[]>();
  for (const e of events) {
    const intl = intlOf(e.other);
    const piers = intl ? ['D', 'E', 'F'] : ['A', 'B', 'C'];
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

const LETTERS = 'ABCDEFGHJKLM';

/**
 * How an airport the airline doesn't run names its gates, decided by the
 * airport code and its size (2 large, 1 medium, else small). pool[0] holds the
 * domestic gates and pool[1] the international ones; name(half, i) carries on
 * past the pool if a day ever needs more.
 */
export function outstationGates(airport: string, size: number): { style: 'pier' | 'terminal' | 'number'; pool: [string[], string[]]; name: (half: 0 | 1, i: number) => string } {
  const r = rng(hash(`gatestyle|${airport}`));
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const roll = r();
  let style: 'pier' | 'terminal' | 'number';
  let name: (half: 0 | 1, i: number) => string;
  let n: [number, number];
  if (size >= 2 ? roll < 0.5 : size === 1 ? roll < 0.45 : roll < 0.2) {
    style = 'pier';
    const piers = size >= 2 ? int(4, 8) : size === 1 ? int(2, 4) : 1;
    const per = size >= 2 ? int(12, 40) : size === 1 ? int(6, 18) : int(4, 8);
    const first = piers > 1 && r() < 0.3 ? 1 : 0; // some airports have no pier A
    const letters = LETTERS.slice(first, first + piers).split('');
    const split = Math.max(1, Math.ceil(letters.length / 2));
    const sets = [letters.slice(0, split), letters.length > 1 ? letters.slice(split) : letters];
    // With one pier, international flights use its far end.
    const offset = (half: 0 | 1) => (letters.length === 1 && half ? Math.ceil(per / 2) : 0);
    const k = letters.length === 1 ? Math.ceil(per / 2) : per;
    name = (half, i) => {
      const s = sets[half];
      const cap = s.length * k;
      if (i < cap) return `${s[Math.floor(i / k)]}${offset(half) + (i % k) + 1}`;
      return `${s[(i - cap) % s.length]}${(letters.length === 1 ? per : k) + Math.floor((i - cap) / s.length) + 1}`;
    };
    n = [sets[0].length * k, sets[1].length * k];
  } else if (size >= 1 && roll < (size >= 2 ? 0.82 : 0.65)) {
    style = 'terminal';
    const terms = size >= 2 ? int(3, 5) : 2;
    const per = size >= 2 ? int(12, 35) : int(6, 14);
    const split = Math.ceil(terms / 2);
    const sets = [Array.from({ length: split }, (_, i) => i + 1), Array.from({ length: terms - split }, (_, i) => split + i + 1)];
    name = (half, i) => {
      const s = sets[half];
      const t = s[Math.floor(i / per) % s.length];
      const g = (i % per) + 1 + Math.floor(i / (per * s.length)) * per;
      return `${t}${String(g).padStart(2, '0')}`;
    };
    n = [sets[0].length * per, sets[1].length * per];
  } else {
    style = 'number';
    const total = size >= 2 ? int(50, 110) : size === 1 ? int(14, 40) : int(4, 12);
    const dom = Math.ceil(total * (0.45 + r() * 0.25));
    name = (half, i) => String(half ? dom + i + 1 : i < dom ? i + 1 : total + (i - dom) + 1 + 500);
    n = [dom, Math.max(2, total - dom)];
  }
  const pool: [string[], string[]] = [0, 1].map((h) => Array.from({ length: n[h] }, (_, i) => name(h as 0 | 1, i))) as [string[], string[]];
  return { style, pool, name };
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
