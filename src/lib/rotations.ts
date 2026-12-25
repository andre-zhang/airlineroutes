// Aircraft rotations: chain a week of flights onto individual aircraft.
//
// Per aircraft type, any aircraft on the ground at an airport that has finished
// its turnaround can take the next departure, whatever route it flew in on.
// The week repeats, so the chains are built as loops (see successors), and the
// number of aircraft needed is exact: the same as minFleet counts.

import type { AirportDb } from './airports';
import { aircraftById } from './aircraft';
import { fleetKey, parseFleetKey } from './cabins';
import { arrivalSlip, gapFor, hash, homeZone, minTurn, operatesOn, rng, routeLegs, svcKey, timetable, type Leg } from './timetable';
import { addDays, mod, offsetOnDate, weekday, type YMD } from './time';
import type { Airline, Retime, Route, RotationAircraft, RotationSnapshot, RunShift } from './types';

const WEEK = 7 * 1440;

interface Inst {
  id: string;
  leg: Leg;
  day: number;
  dep: number; // UTC minutes from the week's Monday 00:00 UTC
  arr: number;
  /** Extra minutes this arrival can land later in other seasons (see arrivalSlip). */
  slip: number;
}

interface Plane {
  legs: Inst[];
  prev?: Inst;
}

/** Monday of the week containing the 15th of the month, this year. */
export function rotationWeek(month: number, year = new Date().getFullYear()): YMD {
  const mid = { y: year, m: month, d: 15 };
  return addDays(mid, -weekday(mid.y, mid.m, mid.d));
}

/** The week's departures of one leg, in UTC minutes from Monday 00:00 UTC. */
function legInstances(leg: Leg, airline: Airline, db: AirportDb, monday: YMD, out: Inst[] = []): Inst[] {
  const tz = db.byCode.get(leg.from)!.tz;
  const tzTo = db.byCode.get(leg.to)!.tz;
  for (let d = 0; d < 7; d++) {
    const date = addDays(monday, d);
    if (!operatesOn(leg, date, airline.seasons)) continue;
    const dep = d * 1440 + leg.dep - offsetOnDate(tz, date.y, date.m, date.d);
    out.push({ id: `${leg.num}@${d}`, leg, day: d, dep, arr: dep + leg.block, slip: arrivalSlip(tz, tzTo, date) });
  }
  return out;
}

export function weekInstances(airline: Airline, db: AirportDb, monday: YMD): Inst[] {
  const out: Inst[] = [];
  for (const leg of timetable(airline, db).legs) legInstances(leg, airline, db, monday, out);
  return out.sort((a, b) => a.dep - b.dep || a.leg.num - b.leg.num);
}

/**
 * Who flies next: for each flight, the flight its aircraft takes after it.
 *
 * Per airport, walk the week from the moment fewest aircraft are needed on the
 * ground (none are: every one there is about to be used, or left). From there
 * departures always find an aircraft that has landed and turned round, and by
 * the end of the walk every arrival has been used, so the week loops: the
 * aircraft that land on Sunday night are the ones that leave on Monday.
 * A return leg prefers the aircraft that flew out (tidy round trips); otherwise
 * the one that turned round most recently (tightest connection).
 */
function successors(list: Inst[]): Map<Inst, Inst> {
  const events = new Map<string, { t: number; kind: 0 | 1; inst: Inst }[]>();
  const add = (code: string, t: number, kind: 0 | 1, inst: Inst) => {
    let e = events.get(code);
    if (!e) events.set(code, (e = []));
    e.push({ t: mod(t, WEEK), kind, inst });
  };
  for (const i of list) {
    add(i.leg.to, ready(i), 0, i); // aircraft free (kind 0 sorts first in a minute)
    add(i.leg.from, i.dep, 1, i);
  }
  const next = new Map<Inst, Inst>();
  for (const e of events.values()) {
    e.sort((x, y) => x.t - y.t || x.kind - y.kind);
    // Start just after the lowest point of (ready so far − departed so far).
    let run = 0;
    let low = 0;
    let cut = 0;
    for (let k = 0; k < e.length; k++) {
      run += e[k].kind === 0 ? 1 : -1;
      if (run < low) {
        low = run;
        cut = k + 1;
      }
    }
    const pool: Inst[] = [];
    for (let k = 0; k < e.length; k++) {
      const { kind, inst } = e[(cut + k) % e.length];
      if (kind === 0) {
        pool.push(inst);
        continue;
      }
      let pick = pool.length - 1;
      if (inst.leg.dir === 'ret') {
        for (let j = pool.length - 1; j >= 0; j--) {
          if (pool[j].leg.num === inst.leg.pairNum) {
            pick = j;
            break;
          }
        }
      }
      next.set(pool[pick], inst);
      pool.splice(pick, 1);
    }
  }
  return next;
}

/**
 * Rotate one aircraft type over a week that repeats. Following each flight to
 * the next gives loops; a loop taking k weeks to come round is flown by k
 * aircraft, each a week apart in it, so every aircraft's week ends where its
 * next one begins. Weeks start on Monday 00:00 home time (`off` from UTC), as
 * the Gantt shows them.
 */
function rotateType(list: Inst[], off: number): Plane[] {
  const next = successors(list);
  const seen = new Set<Inst>();
  const planes: Plane[] = [];
  for (const first of list) {
    if (seen.has(first)) continue;
    // Unroll the loop: u is each flight's departure (home time) counted on from the first.
    const loop: { inst: Inst; u: number }[] = [];
    let u = mod(first.dep + off, WEEK);
    for (let i: Inst | undefined = first; i && !seen.has(i); i = next.get(i)) {
      seen.add(i);
      loop.push({ inst: i, u });
      const n = next.get(i);
      if (n) u += ready(i) - i.dep + mod(n.dep - ready(i), WEEK);
    }
    const weeks = Math.max(1, Math.round((u - loop[0].u) / WEEK));
    const mine: Plane[] = Array.from({ length: weeks }, () => ({ legs: [] }));
    for (const x of loop) mine[Math.floor(x.u / WEEK) % weeks].legs.push(x.inst);
    for (const p of mine) {
      p.legs.sort((x, y) => mod(x.dep + off, WEEK) - mod(y.dep + off, WEEK));
      // The flight that brings this aircraft into the week: the one before its first.
      const firstLeg = p.legs[0];
      if (firstLeg) p.prev = loop[(loop.findIndex((x) => x.inst === firstLeg) - 1 + loop.length) % loop.length].inst;
    }
    planes.push(...mine.filter((p) => p.legs.length));
  }
  return planes;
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

// Turned round and ready to go, in the latest-landing week of the year.
const ready = (i: Inst) => i.arr + i.slip + minTurn(i.leg.aircraft);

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
// round trip, by up to the airline's window (retimeWindow, default an hour), keeping the move when the type needs
// no more aircraft and has less flying crowded near its peaks. Flights stay at
// sensible local hours and manually set times are never moved.

/** Largest move Update may make to a generated time, either way, in minutes. */
export const MAX_WINDOW = 240;
export const DEFAULT_WINDOW = 60;
export const retimeWindow = (a: Airline) => Math.max(0, Math.min(MAX_WINDOW, Math.round(a.retimeWindow ?? DEFAULT_WINDOW)));
const BAND = 8; // aircraft below the peak that still count towards it (tuned on a 291-route network)
const SHIFT_COST = 0.5; // per minute moved, in the same aircraft-minutes as BAND's area
// Runs of a route on the same day: never closer than MIN_GAP, and a cost per minute closer than SPREAD.
const MIN_GAP = 45;
const SPREAD = 90;
const SPREAD_COST = 3;
const circ = (a: number, b: number) => {
  const d = mod(a - b, 1440);
  return Math.min(d, 1440 - d);
};
// Per minute a departure leaves before 06:30 local: without it ties drift to the 05:00 limit.
const EARLY_COST = 6;
const early = (dep: number, ret: number) =>
  [dep, ret].reduce((n, t) => {
    const m = mod(t, 1440);
    // Before 06:30, and after midnight (more the nearer 02:00): ties don't drift to the limits.
    return n + (m >= 300 && m < 390 ? 390 - m : m < 120 ? m : 0);
  }, 0);
const STEPS = [5, 10, 15, 20, 30, 45, 60, 90, 120, 150, 180, 240];

interface Unit {
  route: Route;
  /** Weekdays the outbound flies (bit per day), to tell which runs share a day. */
  days: number;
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
  const maxShift = retimeWindow(airline);
  if (maxShift < 5) return retime;
  const steps = STEPS.filter((x) => x <= maxShift);
  const tt = timetable({ ...airline, retime }, db);
  const byType = new Map<string, Unit[]>();
  let all = 0;
  for (const runs of tt.byRoute.values()) {
    for (const { plan, out, ret } of runs) {
      if (!plan.aircraft) continue;
      const insts = legInstances(ret, airline, db, monday, legInstances(out, airline, db, monday));
      if (!insts.length) continue;
      const fk = fleetKey(airline, plan.aircraft, out.route);
      const list = byType.get(fk) || [];
      const days = insts.filter((i) => i.leg.dir === 'out').reduce((m, i) => m | (1 << i.day), 0);
      list.push({ route: out.route, days, svc: plan.svc, run: plan.run, key: `${svcKey(out.route, plan.svc)}|${plan.run}`, set: { dep: plan.set.dep, ret: plan.set.ret }, insts, dep: plan.dep, ret: plan.ret });
      byType.set(fk, list);
      all += insts.length;
    }
  }

  // Runs of the same route flying on the same day: kept apart so a route's flights stay spread out.
  const siblings = new Map<Unit, Unit[]>();
  {
    const byRoute = new Map<string, Unit[]>();
    for (const units of byType.values()) for (const u of units) byRoute.set(u.route.id, [...(byRoute.get(u.route.id) || []), u]);
    for (const list of byRoute.values()) for (const u of list) siblings.set(u, list.filter((v) => v !== u && v.days & u.days));
  }
  const gaps = (u: Unit, dep: number, ret: number) => {
    let min = Infinity;
    let cost = 0;
    for (const v of siblings.get(u)!) {
      for (const d of [circ(dep, v.dep), circ(ret, v.ret)]) {
        min = Math.min(min, d);
        cost += Math.max(0, SPREAD - d);
      }
    }
    return { min, cost };
  };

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
        const step = steps[Math.floor(r() * steps.length)] * (r() < 0.5 ? -1 : 1);
        const clamp = (v: number) => Math.max(-maxShift, Math.min(maxShift, v));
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
        // Never bring two runs of the route within MIN_GAP of each other (unless they already were).
        const g0 = gaps(u, u.dep, u.ret);
        const g1 = gaps(u, run.plan.dep, run.plan.ret);
        if (g1.min < Math.min(MIN_GAP, gapFor(siblings.get(u)!.length + 1)) && g1.min < g0.min) continue;
        const before = { n: c.total, peak: c.peakMinutes };
        const codes = [u.route.from, u.route.to];
        for (const i of u.insts) c.edit(i, -1);
        for (const i of insts) c.edit(i, 1);
        const n = c.recount(codes);
        // Moving a flight costs a little, so times only drift from their natural slot when it helps.
        const moved = (x: RunShift) => Math.abs(x.dep || 0) + Math.abs(x.ret || 0);
        const pull =
          SHIFT_COST * (moved(shift) - moved(old)) +
          EARLY_COST * (early(run.plan.dep, run.plan.ret) - early(u.dep, u.ret)) +
          SPREAD_COST * (g1.cost - g0.cost);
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
const SCHEDULE_VERSION = 9;

/** JSON with object keys sorted, so the same data gives the same text whatever order the database returns keys in. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonical(x))).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

const sigCache = new WeakMap<Airline, string>();
export function rotationSignature(airline: Airline): string {
  let s = sigCache.get(airline);
  if (s === undefined) sigCache.set(airline, (s = signatureOf(airline)));
  return s;
}
function signatureOf(airline: Airline): string {
  return String(hash(canonical([SCHEDULE_VERSION, retimeWindow(airline), airline.cabins || {}, airline.routes, airline.seasons, airline.hubs, airline.iata, airline.retime || {}])));
}

export function buildRotations(airline: Airline, db: AirportDb, month: number): RotationSnapshot {
  const monday = rotationWeek(month);
  const insts = weekInstances(airline, db, monday);
  const mid = addDays(monday, 3);
  const off = offsetOnDate(homeZone(airline, db).tz, mid.y, mid.m, mid.d);
  const byType = new Map<string, Inst[]>();
  let unassigned = 0;
  for (const i of insts) {
    if (!i.leg.aircraft) {
      unassigned++;
      continue;
    }
    // Same type in a different cabin layout is a different fleet.
    const key = fleetKey(airline, i.leg.aircraft, i.leg.route);
    const list = byType.get(key) || [];
    list.push(i);
    byType.set(key, list);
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
  const types = [...byType.keys()].sort(
    (a, b) => (aircraftById(parseFleetKey(b).type)?.seats || 0) - (aircraftById(parseFleetKey(a).type)?.seats || 0) || a.localeCompare(b),
  );
  for (const key of types) {
    const { type, kind } = parseFleetKey(key);
    const planes = rotateType(byType.get(key)!, off);
    planes.sort((a, b) => mod(a.legs[0].dep + off, WEEK) - mod(b.legs[0].dep + off, WEEK));
    for (const p of planes) {
      aircraft.push({
        tail: tail(),
        type,
        ...(kind === 'premium' ? { cabin: kind } : {}),
        legs: p.legs.map((i) => i.id),
        prev: p.prev?.id,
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

const tailIndex = new WeakMap<RotationSnapshot, { at: Map<string, [RotationAircraft, number]>; byPrev: Map<string, RotationAircraft> }>();

/**
 * The aircraft flying a leg (`${num}@${weekday}`) and the flights it takes
 * just before and after. Rows loop: a jet's last flight of the week leads to
 * the row whose week begins on that flight (or its own first, if none does).
 */
export function tailNeighbours(snapshot: RotationSnapshot | undefined, num: number, day: number): { tail: string; type: string; prev?: string; next?: string } | undefined {
  if (!snapshot) return undefined;
  let ix = tailIndex.get(snapshot);
  if (!ix) {
    ix = { at: new Map(), byPrev: new Map() };
    for (const a of snapshot.aircraft) {
      a.legs.forEach((id, i) => ix!.at.set(id, [a, i]));
      if (a.prev) ix.byPrev.set(a.prev, a);
    }
    tailIndex.set(snapshot, ix);
  }
  const id = `${num}@${day}`;
  const hit = ix.at.get(id);
  if (!hit) return undefined;
  const [a, i] = hit;
  const next = i + 1 < a.legs.length ? a.legs[i + 1] : (ix.byPrev.get(id)?.legs[0] ?? a.legs[0]);
  const prev = i > 0 ? a.legs[i - 1] : (a.prev ?? a.legs[a.legs.length - 1]);
  return { tail: a.tail, type: a.type, prev: prev === id ? undefined : prev, next: next === id ? undefined : next };
}

/** The aircraft with a registration, if the snapshot has it. */
export function aircraftByTail(snapshot: RotationSnapshot | undefined, tail: string): RotationAircraft | undefined {
  return snapshot?.aircraft.find((a) => a.tail === tail);
}

/** Which seasons are on in a month: months with the same set fly the same flights. */
function seasonsIn(airline: Airline, month: number): string {
  return airline.seasons
    .filter((s) => s.months.includes(month))
    .map((s) => s.id)
    .sort()
    .join(',');
}

// Plans by what they are worked out from (airline, schedule signature, month), not
// by airline object: edits that leave the schedule alone keep them. The app can
// keep them between visits (seedPlan, setPlanListener).
const built = new Map<string, RotationSnapshot>();
let onBuilt: ((key: string, plan: RotationSnapshot) => void) | null = null;
export function setPlanListener(f: (key: string, plan: RotationSnapshot) => void) {
  onBuilt = f;
}
export function seedPlan(key: string, plan: RotationSnapshot) {
  if (!built.has(key)) built.set(key, plan);
}
function builtPlan(airline: Airline, db: AirportDb, month: number): RotationSnapshot {
  const key = `${airline.slug}|${rotationSignature(airline)}|${month}`;
  let plan = built.get(key);
  if (!plan) {
    built.set(key, (plan = buildRotations(airline, db, month)));
    onBuilt?.(key, plan);
  }
  return plan;
}

/**
 * The aircraft plan for a month. Update saves the plan for one month; other
 * months with the same seasons on share it, and months with other seasons on
 * get their own, worked out from the same times when first asked for.
 * Undefined if there is no plan yet or the saved one is out of date.
 */
export function planFor(airline: Airline, db: AirportDb, month: number): RotationSnapshot | undefined {
  const snap = airline.rotations;
  if (!snap || snap.signature !== rotationSignature(airline)) return undefined;
  const key = seasonsIn(airline, month);
  if (key === seasonsIn(airline, snap.month)) return savedPlan(airline, db);
  // The first month with these seasons on, so every month that shares them gets the same plan.
  let first = month;
  for (let m = 1; m <= 12; m++) if (seasonsIn(airline, m) === key) { first = m; break; }
  return builtPlan(airline, db, first);
}

const savedCache = new WeakMap<RotationSnapshot, RotationSnapshot>();
/**
 * The plan for the month Update was run for, with every aircraft's week.
 * Only the header is stored (the full list is most of an airline's size);
 * the aircraft are rebuilt from the schedule, which gives the same plan, tails
 * included. If the schedule has changed since, it is today's schedule's plan.
 */
export function savedPlan(airline: Airline, db: AirportDb): RotationSnapshot | undefined {
  const snap = airline.rotations;
  if (!snap) return undefined;
  if (snap.aircraft) return snap as RotationSnapshot;
  const base = builtPlan(airline, db, snap.month);
  let plan = savedCache.get(base);
  // Same object while the plan is the same, so lookups indexed by it stay warm.
  if (!plan || plan.generatedAt !== snap.generatedAt || plan.signature !== snap.signature) {
    savedCache.set(base, (plan = { ...base, generatedAt: snap.generatedAt, signature: snap.signature }));
  }
  return plan;
}

/** True when there is a saved plan but it no longer matches the schedule. */
export function plansStale(airline: Airline): boolean {
  return !!airline.rotations && airline.rotations.signature !== rotationSignature(airline);
}
