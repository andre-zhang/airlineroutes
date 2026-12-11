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
import { hash, minTurn, operatesOn, rng, svcKey, timetable, type Leg } from './timetable';
import type { Airline, Retime, RotationAircraft, RotationSnapshot } from './types';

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

/** A fresh aircraft had to be brought in for `inst`; `soon` lists aircraft at that airport that free up shortly after. */
interface Activation {
  inst: Inst;
  soon: { ready: number; last: Inst }[];
}

function assign(insts: Inst[], planes: Plane[], acts?: Activation[]): Plane[] {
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
    if (acts && !best.legs.length) {
      const soon = planes
        .filter((p) => p !== best && p.legs.length && p.at === inst.leg.from && p.ready > inst.dep && p.ready - inst.dep <= MAX_SHIFT)
        .map((p) => ({ ready: p.ready, last: p.legs[p.legs.length - 1] }));
      if (soon.length) acts.push({ inst, soon });
    }
    best.legs.push(inst);
    best.at = inst.leg.to;
    best.lastNum = inst.leg.num;
    best.ready = inst.arr + minTurn(inst.leg.aircraft, inst.leg.block);
  }
  return planes;
}

/** Rotate one aircraft type over a week, repeating so the week wraps around. */
function rotateType(list: Inst[], acts?: Activation[]): Plane[] {
  const first = assign(list, []);
  const start = first.map((p) => ({ at: p.at, ready: p.ready - WEEK, lastNum: p.lastNum, legs: [] as Inst[] }));
  return assign(list, start, acts).filter((p) => p.legs.length);
}

function typeInstances(airline: Airline, db: AirportDb, monday: YMD, type: string): Inst[] {
  return weekInstances(airline, db, monday).filter((i) => i.leg.aircraft === type);
}

// ---- schedule optimiser --------------------------------------------------
//
// Departure times are first generated per route without looking at aircraft.
// To fly the aircraft harder, look at each place where an extra aircraft had
// to be brought in, and try nudging generated times (up to MAX_SHIFT) so an
// aircraft already on the ground can take the flight instead: either delay
// that departure until the aircraft is ready, or bring the aircraft's previous
// flight forward. Keep a change only if the type then needs fewer aircraft.
// Manually edited times are never moved.

const MAX_SHIFT = 150;
const flexWindow = (leg: Leg) => (leg.block < 240 ? 150 : 120);

function shiftRun(retime: Retime, leg: Leg, delta: number): Retime | null {
  const field = leg.dir === 'out' ? 'dep' : 'ret';
  if (leg.set) return null;
  const key = `${svcKey(leg.route, leg.svc)}|${leg.run}`;
  const cur = retime[leg.route.id]?.[key]?.[field] || 0;
  const next = Math.round((cur + delta) / 5) * 5;
  if (next === cur || Math.abs(next) > MAX_SHIFT) return null;
  return { ...retime, [leg.route.id]: { ...retime[leg.route.id], [key]: { ...retime[leg.route.id]?.[key], [field]: next } } };
}

const legKey = (leg: Leg) => `${leg.route.id}|${svcKey(leg.route, leg.svc)}|${leg.run}|${leg.dir}`;

/** Like assign, but a flight may wait for an aircraft that frees up soon. Returns the waits needed. */
function flexDelays(list: Inst[]): Map<string, { leg: Leg; delay: number }> {
  const out = new Map<string, { leg: Leg; delay: number }>();
  const pass = (planes: Plane[]) => {
    for (const inst of list) {
      let best: Plane | null = null;
      for (const p of planes) {
        if (p.at !== inst.leg.from || p.ready > inst.dep) continue;
        if (!best || p.ready > best.ready) best = p;
      }
      let delay = 0;
      if (!best && !inst.leg.set) {
        for (const p of planes) {
          if (p.at !== inst.leg.from || p.ready - inst.dep > flexWindow(inst.leg)) continue;
          if (!best || p.ready < best.ready) best = p;
        }
        if (best) delay = Math.ceil((best.ready - inst.dep) / 5) * 5;
      }
      if (!best) {
        best = { at: inst.leg.from, ready: -Infinity, lastNum: -1, legs: [] };
        planes.push(best);
      }
      if (delay) {
        const k = legKey(inst.leg);
        out.set(k, { leg: inst.leg, delay: Math.max(delay, out.get(k)?.delay || 0) });
      }
      best.legs.push(inst);
      best.at = inst.leg.to;
      best.ready = inst.arr + delay + minTurn(inst.leg.aircraft, inst.leg.block);
    }
    return planes;
  };
  out.clear();
  const first = pass([]);
  out.clear();
  pass(first.map((p) => ({ ...p, ready: p.ready - WEEK, legs: [] })));
  return out;
}

export function optimiseRetime(airline: Airline, db: AirportDb, month: number, budgetMs = 6000): Retime {
  const monday = rotationWeek(month);
  const t0 = Date.now();
  let retime: Retime = {};
  const types = [...new Set(timetable({ ...airline, retime }, db).legs.map((l) => l.aircraft).filter(Boolean))];
  for (const type of types) {
    const evalType = (r: Retime) => {
      const acts: Activation[] = [];
      const n = rotateType(typeInstances({ ...airline, retime: r }, db, monday, type), acts).length;
      return { n, acts };
    };
    let cur = evalType(retime);
    // 1. Let flights wait for aircraft that are about to free up, a few rounds.
    let trial = retime;
    for (let round = 0; round < 6 && Date.now() - t0 < budgetMs; round++) {
      const delays = flexDelays(typeInstances({ ...airline, retime: trial }, db, monday, type));
      if (!delays.size) break;
      for (const { leg, delay } of delays.values()) trial = shiftRun(trial, leg, delay) || trial;
      const res = evalType(trial);
      if (res.n < cur.n) {
        retime = trial;
        cur = res;
      }
    }
    // 2. Then try single nudges where an extra aircraft is still brought in.
    for (let round = 0; round < 60 && Date.now() - t0 < budgetMs; round++) {
      let better: { r: Retime; res: ReturnType<typeof evalType> } | null = null;
      for (const act of cur.acts.slice(0, 40)) {
        for (const s of act.soon) {
          const delta = Math.ceil((s.ready - act.inst.dep) / 5) * 5;
          for (const r of [shiftRun(retime, act.inst.leg, delta), shiftRun(retime, s.last.leg, -delta)]) {
            if (!r) continue;
            const res = evalType(r);
            if (res.n < cur.n) {
              better = { r, res };
              break;
            }
          }
          if (better || Date.now() - t0 > budgetMs) break;
        }
        if (better || Date.now() - t0 > budgetMs) break;
      }
      if (!better) break;
      retime = better.r;
      cur = better.res;
    }
  }
  return retime;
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
  return String(hash(JSON.stringify([airline.routes, airline.seasons, airline.hubs, airline.iata, airline.retime || {}])));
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
    const planes = rotateType(byType.get(type)!);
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
