// Aircraft rotations: chain a week of flights onto individual aircraft.
//
// Greedy, per aircraft type: walk the week's flights in departure order and
// give each one to an aircraft that is on the ground at that airport and has
// finished its turnaround (preferring the aircraft that flew the other half of
// the round trip, then the one that became free most recently). If none is
// free, a new aircraft is added. The week is run twice, the second time
// starting from where the aircraft ended the first week, so the schedule
// repeats week to week. The number of aircraft used is the fleet estimate.

import type { AirportDb } from './airports';
import { aircraftById } from './aircraft';
import { addDays, offsetOnDate, weekday, type YMD } from './time';
import { hash, minTurn, operatesOn, rng, timetable, type Leg } from './timetable';
import type { Airline, RotationAircraft, RotationSnapshot } from './types';

const WEEK = 7 * 1440;

interface Inst {
  id: string;
  leg: Leg;
  day: number;
  dep: number; // UTC minutes from the week's Monday 00:00 UTC
  arr: number;
}

interface Plane {
  at: string;
  ready: number;
  lastNum: number;
  legs: Inst[];
}

/** Monday of the week containing the 15th of the month, this year. */
export function rotationWeek(month: number, year = new Date().getFullYear()): YMD {
  const mid = { y: year, m: month, d: 15 };
  return addDays(mid, -weekday(mid.y, mid.m, mid.d));
}

export function weekInstances(airline: Airline, db: AirportDb, monday: YMD): Inst[] {
  const tt = timetable(airline, db);
  const out: Inst[] = [];
  for (const leg of tt.legs) {
    const tz = db.byCode.get(leg.from)!.tz;
    for (let d = 0; d < 7; d++) {
      const date = addDays(monday, d);
      if (!operatesOn(leg, date, airline.seasons)) continue;
      const dep = d * 1440 + leg.dep - offsetOnDate(tz, date.y, date.m, date.d);
      out.push({ id: `${leg.num}@${d}`, leg, day: d, dep, arr: dep + leg.block });
    }
  }
  return out.sort((a, b) => a.dep - b.dep || a.leg.num - b.leg.num);
}

function assign(insts: Inst[], planes: Plane[]): Plane[] {
  for (const inst of insts) {
    let best: Plane | null = null;
    for (const p of planes) {
      if (p.at !== inst.leg.from || p.ready > inst.dep) continue;
      if (!best) best = p;
      else if ((p.lastNum === inst.leg.pairNum) !== (best.lastNum === inst.leg.pairNum)) {
        if (p.lastNum === inst.leg.pairNum) best = p;
      } else if (p.ready > best.ready) best = p;
    }
    if (!best) {
      best = { at: inst.leg.from, ready: -Infinity, lastNum: -1, legs: [] };
      planes.push(best);
    }
    best.legs.push(inst);
    best.at = inst.leg.to;
    best.lastNum = inst.leg.num;
    best.ready = inst.arr + minTurn(inst.leg.aircraft, inst.leg.block);
  }
  return planes;
}

const REG: Record<string, (r: () => number) => string> = {
  CA: (r) => `C-${r() < 0.5 ? 'F' : 'G'}${letters(r, 3)}`,
  US: (r) => `N${100 + Math.floor(r() * 900)}${letters(r, 2)}`,
  GB: (r) => `G-${letters(r, 4)}`,
  DE: (r) => `D-A${letters(r, 3)}`,
  FR: (r) => `F-H${letters(r, 3)}`,
  NL: (r) => `PH-${letters(r, 3)}`,
  IE: (r) => `EI-${letters(r, 3)}`,
  AU: (r) => `VH-${letters(r, 3)}`,
  JP: (r) => `JA${100 + Math.floor(r() * 900)}${letters(r, 1)}`,
  CN: (r) => `B-${1000 + Math.floor(r() * 9000)}`,
  HK: (r) => `B-H${letters(r, 2)}`,
  MX: (r) => `XA-${letters(r, 3)}`,
  BR: (r) => `PR-${letters(r, 3)}`,
  AE: (r) => `A6-${letters(r, 3)}`,
  SG: (r) => `9V-${letters(r, 3)}`,
};
function letters(r: () => number, n: number) {
  let s = '';
  for (let i = 0; i < n; i++) s += String.fromCharCode(65 + Math.floor(r() * 26));
  return s;
}

export function registrationCountry(airline: Airline, db: AirportDb): string {
  return db.byCode.get(airline.hubs[0] || '')?.country || db.byCode.get(airline.routes[0]?.from || '')?.country || 'CA';
}

export function rotationSignature(airline: Airline): string {
  return String(hash(JSON.stringify([airline.routes, airline.seasons, airline.hubs, airline.iata])));
}

export function buildRotations(airline: Airline, db: AirportDb, month: number): RotationSnapshot {
  const monday = rotationWeek(month);
  const insts = weekInstances(airline, db, monday);
  const byType = new Map<string, Inst[]>();
  let unassigned = 0;
  for (const i of insts) {
    if (!i.leg.aircraft) {
      unassigned++;
      continue;
    }
    const list = byType.get(i.leg.aircraft) || [];
    list.push(i);
    byType.set(i.leg.aircraft, list);
  }
  const country = registrationCountry(airline, db);
  const gen = REG[country] || REG.US;
  const r = rng(hash(`tails|${airline.slug}`));
  const used = new Set<string>();
  const tail = () => {
    for (;;) {
      const t = gen(r);
      if (!used.has(t)) {
        used.add(t);
        return t;
      }
    }
  };

  const aircraft: RotationAircraft[] = [];
  const types = [...byType.keys()].sort((a, b) => (aircraftById(b)?.seats || 0) - (aircraftById(a)?.seats || 0));
  for (const type of types) {
    const list = byType.get(type)!;
    const first = assign(list, []);
    const start = first.map((p) => ({ at: p.at, ready: p.ready - WEEK, lastNum: p.lastNum, legs: [] as Inst[] }));
    const planes = assign(list, start).filter((p) => p.legs.length);
    planes.sort((a, b) => a.legs[0].dep - b.legs[0].dep);
    for (const p of planes) {
      aircraft.push({
        tail: tail(),
        type,
        legs: p.legs.map((i) => i.id),
        blockMinutes: p.legs.reduce((n, i) => n + i.leg.block, 0),
      });
    }
  }
  return { generatedAt: new Date().toISOString(), month, signature: rotationSignature(airline), aircraft, unassigned };
}

/** Peak month: the one with the most weekly flights. */
export function peakMonth(airline: Airline): number {
  let best = 1;
  let bestN = -1;
  for (let m = 1; m <= 12; m++) {
    let n = 0;
    for (const r of airline.routes) {
      n += r.base.per === 'day' ? r.base.count * 7 : r.base.count;
      for (const s of r.supplements) {
        if (airline.seasons.find((x) => x.id === s.seasonId)?.months.includes(m)) n += s.per === 'day' ? s.count * 7 : s.count;
      }
    }
    if (n > bestN) {
      bestN = n;
      best = m;
    }
  }
  return best;
}

export function parseLegId(id: string): { num: number; day: number } {
  const [n, d] = id.split('@');
  return { num: Number(n), day: Number(d) };
}

/** Tail flying a flight on a weekday, if a rotation has been built. */
export function tailFor(snapshot: RotationSnapshot | undefined, num: number, day: number): string | undefined {
  if (!snapshot) return undefined;
  const id = `${num}@${day}`;
  return snapshot.aircraft.find((a) => a.legs.includes(id))?.tail;
}
