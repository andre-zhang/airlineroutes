// Aircraft rotations: chain a week of flights onto individual aircraft.
//
// Greedy, per aircraft type: walk the week's flights in departure order and
// give each one to any aircraft of the type that is on the ground at that
// airport and has finished its turnaround, whatever route it flew in on (on a
// return leg preferring the aircraft that flew out, otherwise the one that
// landed most recently). If none is
// free, a new aircraft is added. The week is run twice, the second time
// starting from where the aircraft ended the first week, so the schedule
// repeats week to week. The number of aircraft used is the fleet estimate.

import type { AirportDb } from './airports';
import { aircraftById } from './aircraft';
import { hash, minTurn, operatesOn, rng, routeLegs, svcKey, timetable, type Leg } from './timetable';
import { addDays, mod, offsetOnDate, weekday, type YMD } from './time';
import type { Airline, Retime, Route, RotationAircraft, RotationSnapshot, RunShift } from './types';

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

/** The week's departures of one leg, in UTC minutes from Monday 00:00 UTC. */
function legInstances(leg: Leg, airline: Airline, db: AirportDb, monday: YMD, out: Inst[] = []): Inst[] {
  const tz = db.byCode.get(leg.from)!.tz;
  for (let d = 0; d < 7; d++) {
    const date = addDays(monday, d);
    if (!operatesOn(leg, date, airline.seasons)) continue;
    const dep = d * 1440 + leg.dep - offsetOnDate(tz, date.y, date.m, date.d);
    out.push({ id: `${leg.num}@${d}`, leg, day: d, dep, arr: dep + leg.block });
  }
  return out;
}

export function weekInstances(airline: Airline, db: AirportDb, monday: YMD): Inst[] {
  const out: Inst[] = [];
  for (const leg of timetable(airline, db).legs) legInstances(leg, airline, db, monday, out);
  return out.sort((a, b) => a.dep - b.dep || a.leg.num - b.leg.num);
}

function assign(insts: Inst[], planes: Plane[]): Plane[] {
  for (const inst of insts) {
    // Any aircraft of the type on the ground here and turned around can take the flight, whatever
    // route it came in on. On the way home prefer the one that flew out (tidy round trips); otherwise
    // take the one that landed most recently (tightest connection).
    const home = inst.leg.dir === 'ret';
    let best: Plane | null = null;
    for (const p of planes) {
      if (p.at !== inst.leg.from || p.ready > inst.dep) continue;
      if (!best) best = p;
      else if (home && (p.lastNum === inst.leg.pairNum) !== (best.lastNum === inst.leg.pairNum)) {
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

/** Rotate one aircraft type over a week, repeating so the week wraps around. */
function rotateType(list: Inst[]): Plane[] {
  const first = assign(list, []);
  const start = first.map((p) => ({ at: p.at, ready: p.ready - WEEK, lastNum: p.lastNum, legs: [] as Inst[] }));
  return assign(list, start).filter((p) => p.legs.length);
}


// ---- fleet count ---------------------------------------------------------
//
// With times fixed and no empty positioning flights, the fewest aircraft a type
// needs is exact and cheap to count: at each airport, walk the week adding one
// for every departure and taking one away whenever an arriving aircraft has
// finished its turnaround; the highest the count climbs is how many aircraft
// must be sitting there at the start of the week. Add the aircraft that are in
// the air (or turning) as the week starts. Aircraft are pooled across routes,
// so a jet back from London can go straight out to Miami.

const ready = (i: Inst) => i.arr + minTurn(i.leg.aircraft, i.leg.block);

/**
 * The count is the same whenever the week is taken to start, but the search
 * only sees peaks that fall inside it: aircraft in the air at the start are a
 * bare number with no shape. So count each type from its quietest minute.
 */
function quietest(insts: Inst[]): number {
  const d = new Int32Array(WEEK);
  let start = 0;
  for (const i of insts) {
    const a = mod(i.dep, WEEK);
    const b = mod(ready(i), WEEK);
    d[a]++;
    d[b]--;
    if (b < a) start++;
  }
  let run = start;
  let best = run;
  let at = 0;
  for (let t = 0; t < WEEK; t++) {
    run += d[t];
    if (run < best) {
      best = run;
      at = t + 1;
    }
  }
  return at;
}

class FleetCounter {
  constructor(private origin = 0) {}
  private diff = new Map<string, Int32Array>();
  private score = new Map<string, { n: number; peak: number }>();
  airborne = 0;
  fleet = 0;
  /** Aircraft-minutes near each airport's peak, summed: the tie-breaker that steers the search. */
  peakMinutes = 0;
  private arr(code: string) {
    let d = this.diff.get(code);
    if (!d) this.diff.set(code, (d = new Int32Array(WEEK)));
    return d;
  }
  edit(i: Inst, sign: 1 | -1) {
    const dep = i.dep - this.origin;
    const rd = ready(i) - this.origin;
    this.arr(i.leg.from)[mod(dep, WEEK)] += sign;
    this.arr(i.leg.to)[mod(rd, WEEK)] -= sign;
    this.airborne += sign * (Math.floor(rd / WEEK) - Math.floor(dep / WEEK));
  }
  /** Recount the given airports (all when omitted). */
  recount(codes: Iterable<string> = this.diff.keys()) {
    for (const code of codes) {
      const d = this.diff.get(code);
      if (!d) continue;
      let run = 0;
      let max = 0;
      for (let t = 0; t < WEEK; t++) {
        run += d[t];
        if (run > max) max = run;
      }
      // Aircraft-minutes within BAND of the peak: roughly how much flying would
      // have to move to lower it. A smooth guide where the count alone is flat.
      let at = 0;
      const floor = max - BAND;
      run = 0;
      for (let t = 0; t < WEEK; t++) {
        run += d[t];
        if (run > floor) at += run - floor;
      }
      const old = this.score.get(code);
      if (old) {
        this.fleet -= old.n;
        this.peakMinutes -= old.peak;
      }
      const peak = max > 0 ? at : 0;
      this.score.set(code, { n: max, peak });
      this.fleet += max;
      this.peakMinutes += peak;
    }
    return this.fleet + this.airborne;
  }
  get total() {
    return this.fleet + this.airborne;
  }
}

/** The fewest aircraft that can fly these flights (one type). */
export function minFleet(insts: Inst[]): number {
  const c = new FleetCounter(quietest(insts));
  for (const i of insts) c.edit(i, 1);
  return c.recount();
}

// ---- schedule optimiser --------------------------------------------------
//
// Departure times are first generated per route without looking at aircraft,
// so busy hours (the evening transatlantic bank, say) set the fleet size while
// jets sit idle the rest of the day. Local search: move a flight, or a whole
// round trip, by up to MAX_SHIFT minutes, keeping the move when the type needs
// no more aircraft and has less flying crowded near its peaks. Flights stay at
// sensible local hours and manually set times are never moved.

const MAX_SHIFT = 240;
const BAND = 8; // aircraft below the peak that still count towards it (tuned on a 291-route network)
const SHIFT_COST = 0.5; // per minute moved, in the same aircraft-minutes as BAND's area
// Per minute a departure leaves before 06:30 local: without it ties drift to the 05:00 limit.
const EARLY_COST = 6;
const early = (dep: number, ret: number) =>
  [dep, ret].reduce((n, t) => {
    const m = mod(t, 1440);
    return n + (m >= 300 && m < 390 ? 390 - m : 0);
  }, 0);
const STEPS = [5, 10, 15, 20, 30, 45, 60, 90, 120, 150, 180, 240];

interface Unit {
  route: Route;
  svc: number;
  run: number;
  key: string;
  set: { dep: boolean; ret: boolean };
  insts: Inst[];
  /** Current planned outbound departure and return (local minutes, as planned). */
  dep: number;
  ret: number;
}

export function optimiseRetime(
  airline: Airline,
  db: AirportDb,
  month: number,
  budgetMs = 6000,
  onProgress?: (done: number, aircraft: number) => void,
): Retime {
  const t0 = Date.now();
  const monday = rotationWeek(month);
  let retime: Retime = {};
  const tt = timetable({ ...airline, retime }, db);
  const byType = new Map<string, Unit[]>();
  let all = 0;
  for (const runs of tt.byRoute.values()) {
    for (const { plan, out, ret } of runs) {
      if (!plan.aircraft) continue;
      const insts = legInstances(ret, airline, db, monday, legInstances(out, airline, db, monday));
      if (!insts.length) continue;
      const list = byType.get(plan.aircraft) || [];
      list.push({ route: out.route, svc: plan.svc, run: plan.run, key: `${svcKey(out.route, plan.svc)}|${plan.run}`, set: { dep: plan.set.dep, ret: plan.set.ret }, insts, dep: plan.dep, ret: plan.ret});
      byType.set(plan.aircraft, list);
      all += insts.length;
    }
  }

  const counters = new Map<string, FleetCounter>();
  const count = (type: string, origin: number) => {
    const c = new FleetCounter(origin);
    for (const u of byType.get(type)!) for (const i of u.insts) c.edit(i, 1);
    c.recount();
    counters.set(type, c);
    return c;
  };
  for (const type of byType.keys()) count(type, 0);
  const fleet = () => [...counters.values()].reduce((n, c) => n + c.total, 0);
  let lastReport = 0;

  let share = 0;
  for (const [type, units] of byType) {
    // Time is shared out by how many flights each type flies.
    share += units.reduce((n, u) => n + u.insts.length, 0) / all;
    const end = t0 + budgetMs * share;
    if (units.every((u) => u.set.dep && u.set.ret)) continue;
    const r = rng(hash(`opt|${type}|${month}`));
    // The count is the same whatever minute the week starts at, but the search
    // only sees the peaks inside it: aircraft in the air at the start are a bare
    // number. So search from Monday 00:00, then again from the type's quietest
    // minute, which shows peaks that straddle midnight (short-haul fleets mostly).
    for (const pass of [0, 1]) {
      const c = pass ? count(type, quietest(units.flatMap((u) => u.insts))) : counters.get(type)!;
      const deadline = pass ? end : Date.now() + (end - Date.now()) / 2;
      // Stop early once a long run of tries finds nothing better.
      let stale = 0;
      const patience = 2000 + 25 * units.length;
      for (let iter = 0; stale < patience; iter++, stale++) {
        if ((iter & 15) === 0) {
          const now = Date.now();
          if (now > deadline) break;
          if (onProgress && now - lastReport > 250) {
            lastReport = now;
            onProgress(Math.min(1, (now - t0) / budgetMs), fleet());
          }
        }
        const u = units[Math.floor(r() * units.length)];
        const rid = u.route.id;
        const old = retime[rid]?.[u.key] || {};
        const step = STEPS[Math.floor(r() * STEPS.length)] * (r() < 0.5 ? -1 : 1);
        const clamp = (v: number) => Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, v));
        const plan = (shift: RunShift) =>
          routeLegs({ ...airline, retime: { [rid]: { ...retime[rid], [u.key]: shift } } }, db, u.route).find((x) => x.plan.svc === u.svc && x.plan.run === u.run);
        let shift: RunShift;
        const kind = r();
        if (kind < 0.4 && !u.set.dep && !u.set.ret) {
          // Move the whole round trip, keeping the turnaround at the far end.
          const dep = clamp((old.dep || 0) + step);
          const base = plan({ dep, ret: 0 });
          if (!base) continue;
          const want = u.ret + (base.plan.dep - u.dep);
          shift = { ...old, dep, ret: clamp(want - base.plan.ret) };
        } else {
          let field: 'dep' | 'ret' = kind < 0.7 ? 'dep' : 'ret';
          if (u.set[field]) field = field === 'dep' ? 'ret' : 'dep';
          if (u.set[field]) continue;
          shift = { ...old, [field]: clamp((old[field] || 0) + step) };
        }
        if ((shift.dep || 0) === (old.dep || 0) && (shift.ret || 0) === (old.ret || 0) && shift.night === old.night) continue;
        const run = plan(shift);
        if (!run) continue;
        const adj = { ...retime[rid], [u.key]: shift };
        const insts = legInstances(run.ret, airline, db, monday, legInstances(run.out, airline, db, monday));
        if (insts.length === u.insts.length && insts.every((x, k) => x.dep === u.insts[k].dep && x.arr === u.insts[k].arr)) continue;
        const before = { n: c.total, peak: c.peakMinutes };
        const codes = [u.route.from, u.route.to];
        for (const i of u.insts) c.edit(i, -1);
        for (const i of insts) c.edit(i, 1);
        const n = c.recount(codes);
        // Moving a flight costs a little, so times only drift from their natural slot when it helps.
        const moved = (x: RunShift) => Math.abs(x.dep || 0) + Math.abs(x.ret || 0);
        const pull = SHIFT_COST * (moved(shift) - moved(old)) + EARLY_COST * (early(run.plan.dep, run.plan.ret) - early(u.dep, u.ret));
        if (n < before.n || (n === before.n && c.peakMinutes + pull <= before.peak)) {
          if (n < before.n || c.peakMinutes + pull < before.peak) stale = 0;
          retime = { ...retime, [rid]: adj };
          u.insts = insts;
          u.dep = run.plan.dep;
          u.ret = run.plan.ret;
        } else {
          for (const i of insts) c.edit(i, -1);
          for (const i of u.insts) c.edit(i, 1);
          c.recount(codes);
        }
      }
    }
  }
  onProgress?.(1, fleet());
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

/** Bump when generated times change, so saved rotations show as out of date. */
const SCHEDULE_VERSION = 3;

export function rotationSignature(airline: Airline): string {
  return String(hash(JSON.stringify([SCHEDULE_VERSION, airline.routes, airline.seasons, airline.hubs, airline.iata, airline.retime || {}])));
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
