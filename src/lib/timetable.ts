// Generated timetables: departure times, flight numbers, gates.
//
// Every run on a route is a round trip: an outbound flight from route.from and
// a return flight from route.to after the aircraft has turned around.
//
// Outbound times are drawn from a daily "desirability" curve rather than spread
// evenly or picked at random. A departure time scores well when both its local
// departure hour and the local arrival hour at the other end are popular
// (morning and evening peaks, nothing in the small hours). Long flights that
// leave in the evening and land in the morning get a red-eye bonus, which is why
// e.g. Toronto–London mostly leaves late evening with the odd daytime flight.
// Each airport also has its own slightly shifted "banks" so departures cluster
// a little the way they do at real hubs. Times already taken on the route push
// later picks away, so multiple daily flights spread out, but unevenly. All
// randomness is seeded from the route, so the same input gives the same times.

import { aircraftById } from './aircraft';
import type { Airport, AirportDb } from './airports';
import { airMinutes, bearing, BLOCK_BUFFER, climbAllowance, distanceKm, DEFAULT_CRUISE_KMH, TAXI_IN, TAXI_OUT } from './geo';
import { aircraftMix, pairKey } from './schedule';
import { mod, offsetOnDate, weekday, weeklyOffsets, type YMD } from './time';
import type { Airline, Retime, Route, RunTime, Season, Service } from './types';

// Reference date for choosing times (offsets matter only for the arrival hour).
const PLAN: YMD = { y: 2026, m: 7, d: 15 };

// ---- seeded randomness ---------------------------------------------------

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- preference curves ---------------------------------------------------

type Curve = [number, number][];
const DEP: Curve = [
  [0, 0.15], [1, 0.1], [2, 0.04], [4.5, 0.02], [5, 0.2], [5.5, 0.4], [6.5, 0.95], [7.5, 1], [8.5, 0.9], [10, 0.7], [12, 0.6],
  [14, 0.65], [16, 0.8], [17.5, 0.95], [19, 0.85], [20.5, 0.65], [22, 0.5], [23, 0.3], [24, 0.15],
];
const ARR: Curve = [
  [0, 0.04], [4.5, 0.04], [5.5, 0.3], [6.5, 0.75], [8, 1], [10, 0.85], [12, 0.65], [14, 0.6],
  [16, 0.7], [18, 0.9], [20, 0.85], [22, 0.6], [23, 0.3], [24, 0.04],
];

function curveAt(c: Curve, hour: number): number {
  const h = mod(hour, 24);
  for (let i = 1; i < c.length; i++) {
    if (h <= c[i][0]) {
      const [x0, y0] = c[i - 1];
      const [x1, y1] = c[i];
      return y0 + ((y1 - y0) * (h - x0)) / (x1 - x0);
    }
  }
  return c[c.length - 1][1];
}

// Curves and banks are looked up many thousands of times when planning a big
// network, so they're tabulated per minute once.
const table = (c: Curve) => Float64Array.from({ length: 1440 }, (_, m) => curveAt(c, m / 60));
const DEP_T = table(DEP);
const ARR_T = table(ARR);
function curve(c: Curve, hour: number): number {
  const t = c === DEP ? DEP_T : c === ARR ? ARR_T : null;
  return t ? t[mod(Math.floor(hour * 60), 1440)] : curveAt(c, hour);
}

const bankCache = new Map<string, Float64Array>();
/** Each airport gets bank centres shifted by up to ±40 minutes. */
function bankBonus(code: string, min: number): number {
  let t = bankCache.get(code);
  if (!t) {
    const shift = ((hash(`bank:${code}`) % 81) - 40) / 60;
    t = Float64Array.from({ length: 1440 }, (_, m) => {
      const h = m / 60;
      let best = 0;
      for (const c of [7, 10.5, 13.5, 16.5, 19.5, 22]) {
        const d = Math.min(Math.abs(h - (c + shift)), 24 - Math.abs(h - (c + shift)));
        best = Math.max(best, Math.exp(-((d / 0.7) ** 2)));
      }
      return 1 + 0.35 * best;
    });
    bankCache.set(code, t);
  }
  return t[mod(Math.floor(min), 1440)];
}

// ---- block and turn times -----------------------------------------------

/** Block time with a simple jet-stream effect: eastbound faster, westbound slower. Rounded to 5 min. */
export function directionalBlock(km: number, aircraftId: string, brg: number): number {
  const ac = aircraftById(aircraftId);
  const cruise = ac?.cruiseKmh || DEFAULT_CRUISE_KMH;
  const wind = 1 - 0.06 * Math.sin((brg * Math.PI) / 180) * Math.min(1, km / 2000);
  const cruiseAir = airMinutes(km, cruise) - climbAllowance(cruise);
  const air = cruiseAir * wind + climbAllowance(cruise);
  return Math.max(35, Math.round((TAXI_OUT + air + TAXI_IN + BLOCK_BUFFER) / 5) * 5);
}

/**
 * Time at the gate either side of a flight, by size (seats): deplaning after
 * arrival and boarding before departure. Together they are the turnaround:
 *   under 100: 35 min · 100–200: 50 min · over 200: 70 min
 */
export function groundTimes(aircraftId: string): { board: number; deplane: number } {
  const seats = aircraftById(aircraftId)?.seats ?? 150;
  if (seats < 100) return { board: 25, deplane: 10 };
  if (seats <= 200) return { board: 35, deplane: 15 };
  return { board: 45, deplane: 25 };
}

/** Minimum turnaround: everyone off, then everyone on. */
export function minTurn(aircraftId: string): number {
  const g = groundTimes(aircraftId);
  return g.deplane + g.board;
}

// ---- planning ------------------------------------------------------------

export interface PlannedRun {
  /** 0 = year-round, k = route.supplements[k - 1]. */
  svc: number;
  run: number;
  aircraft: string;
  /** Outbound departure weekdays (Mon = 0), local at route.from. */
  days: number[];
  /** Outbound departure, local minutes at route.from. */
  dep: number;
  outBlock: number;
  /** Return departure, local minutes at route.to counted from the outbound departure day (can exceed 1440). */
  ret: number;
  retBlock: number;
  set: { dep: boolean; ret: boolean; day: boolean };
}

const circ = (a: number, b: number) => {
  const d = Math.abs(mod(a, 1440) - mod(b, 1440));
  return Math.min(d, 1440 - d);
};

function spreadDays(n: number, seed: number): number[] {
  if (n >= 7) return [0, 1, 2, 3, 4, 5, 6];
  const off = seed % 7;
  const step = 7 / n;
  const out = new Set<number>();
  for (let i = 0; i < n; i++) out.add(Math.round(off + i * step) % 7);
  let k = 0;
  while (out.size < n) out.add(k++ % 7);
  return [...out].sort((a, b) => a - b);
}

interface Ctx {
  a: Airport;
  b: Airport;
  km: number;
  brgOut: number;
  brgRet: number;
  offA: number;
  offB: number;
  /**
   * Times are kept in local time all year, so when the two ends change their
   * clocks differently an arrival lands later in some weeks than in July (e.g.
   * Toronto–Whitehorse in winter: an hour later). Turnarounds allow for the
   * latest it lands.
   */
  skew: number;
}

const diffCache = new Map<string, number>();
/** The most B's clock is ever ahead of A's over the year, in minutes. */
function maxClockDiff(tzA: string, tzB: string): number {
  const key = `${tzA}|${tzB}`;
  let s = diffCache.get(key);
  if (s === undefined) {
    s = -Infinity;
    const a = weeklyOffsets(tzA, PLAN.y);
    const b = weeklyOffsets(tzB, PLAN.y);
    for (let w = 0; w < 53; w++) s = Math.max(s, b[w] - a[w]);
    diffCache.set(key, s);
  }
  return s;
}

/**
 * How much later (local at B) an A→B flight with fixed local times can land
 * at some point in the year than it does on `date`: Toronto–Beijing lands an
 * hour later in winter. Connections out of B allow for it, so an aircraft
 * plan made for one week holds all year.
 */
export function arrivalSlip(tzA: string, tzB: string, date: YMD): number {
  return maxClockDiff(tzA, tzB) - (offsetOnDate(tzB, date.y, date.m, date.d) - offsetOnDate(tzA, date.y, date.m, date.d));
}

const skewCache = new Map<string, number>();
/** How much later than on the planning date (July) an A→B arrival can land, local at B, over the year. */
function clockSkew(tzA: string, tzB: string): number {
  const key = `${tzA}|${tzB}`;
  let s = skewCache.get(key);
  if (s === undefined) {
    const base = offsetOnDate(tzB, PLAN.y, PLAN.m, PLAN.d) - offsetOnDate(tzA, PLAN.y, PLAN.m, PLAN.d);
    s = 0;
    const a = weeklyOffsets(tzA, PLAN.y);
    const b = weeklyOffsets(tzB, PLAN.y);
    for (let w = 0; w < 53; w++) s = Math.max(s, b[w] - a[w] - base);
    skewCache.set(key, s);
  }
  return s;
}

function routeCtx(route: Route, db: AirportDb): Ctx | null {
  const a = db.byCode.get(route.from);
  const b = db.byCode.get(route.to);
  if (!a || !b) return null;
  return {
    a,
    b,
    km: distanceKm(a.lat, a.lon, b.lat, b.lon),
    brgOut: bearing(a.lat, a.lon, b.lat, b.lon),
    brgRet: bearing(b.lat, b.lon, a.lat, a.lon),
    offA: offsetOnDate(a.tz, PLAN.y, PLAN.m, PLAN.d),
    offB: offsetOnDate(b.tz, PLAN.y, PLAN.m, PLAN.d),
    skew: clockSkew(a.tz, b.tz),
  };
}

function depScore(ctx: Ctx, t: number, block: number): number {
  const arr = t - ctx.offA + ctx.offB + block;
  const depH = mod(t, 1440) / 60;
  const arrH = mod(arr, 1440) / 60;
  let s = curve(DEP, depH) * curve(ARR, arrH) * bankBonus(ctx.a.iata, t);
  if (block >= 270 && depH >= 16.5 && arrH >= 5 && arrH <= 11) s *= 2.2;
  return s * s;
}

/** Pick n departure slots; later picks are pushed away from times already taken. */
/** Least gap between two flights of a route the same day: an hour, less when there are many (19 usable hours). */
export const gapFor = (n: number) => Math.max(15, Math.min(60, Math.floor(1140 / Math.max(1, n) / 1.5 / 5) * 5));

function pickSlots(ctx: Ctx, n: number, block: number, seed: string, taken: number[]): number[] {
  const chosen: number[] = [];
  const sigma = Math.max(45, Math.min(170, 1440 / (n + 2) / 1.6));
  const gap = gapFor(n + taken.length);
  const SLOTS = 288;
  // Weights start from how good each 5-minute slot is, then every flight already
  // placed pushes them down near it. Applied one flight at a time, in the same
  // order as multiplying them all out for each pick, so the picks are identical.
  const w = new Float64Array(SLOTS);
  // Nobody leaves between 02:00 and 05:00 local, however many runs there are.
  for (let i = 0; i < SLOTS; i++) w[i] = quiet(i * 5) ? 0 : depScore(ctx, i * 5, block);
  // Never right on top of another flight of the route: at least an hour apart (less on very busy routes).
  const blocked = new Uint8Array(SLOTS);
  const push = new Map<number, number>(); // by distance
  const place = (c: number) => {
    const cm = mod(c, 1440);
    for (let i = 0; i < SLOTS; i++) {
      const dd = Math.abs(i * 5 - cm); // as circ(i * 5, c)
      const d = dd < 1440 - dd ? dd : 1440 - dd;
      let f = push.get(d);
      if (f === undefined) push.set(d, (f = 1 - 0.95 * Math.exp(-((d / sigma) ** 2))));
      w[i] *= f;
      if (d < gap) blocked[i] = 1;
    }
  };
  for (const c of taken) place(c);
  for (let k = 0; k < n; k++) {
    const r = rng(hash(`${seed}|${k}`));
    let hardTotal = 0;
    for (let i = 0; i < SLOTS; i++) hardTotal += blocked[i] ? 0 : w[i];
    const useHard = hardTotal > 0;
    let total = 0;
    if (useHard) total = hardTotal;
    else for (let i = 0; i < SLOTS; i++) total += w[i];
    let pick = r() * total;
    let idx = 0;
    const at = (i: number) => (useHard && blocked[i] ? 0 : w[i]);
    while (idx < SLOTS - 1 && pick > at(idx)) pick -= at(idx++);
    chosen.push(idx * 5);
    place(idx * 5);
  }
  return chosen.sort((a, b) => a - b);
}

/** Return departure: soon after the turnaround if that's a sensible hour, else first thing next morning. */
function pickReturn(ctx: Ctx, arrAbs: number, turn: number, retBlock: number, seed: string, nightStop = false): number {
  const r = rng(hash(`ret|${seed}`));
  const earliest = Math.ceil((arrAbs + ctx.skew + turn) / 5) * 5;
  const score = (t: number) => {
    const rArr = t - ctx.offB + ctx.offA + retBlock;
    return curve(DEP, mod(t, 1440) / 60) * curve(ARR, mod(rArr, 1440) / 60) * bankBonus(ctx.a.iata, rArr);
  };
  let best = earliest;
  let bestS = -1;
  if (!nightStop) {
    for (let t = earliest; t <= earliest + 180; t += 5) {
      // Nobody leaves between 02:00 and 05:00 local (red-eyes go before 02:00).
      if (quiet(t)) continue;
      // Short turns keep aircraft flying; long-haul can wait a bit more for a good slot.
      const s = score(t) * Math.exp(-(t - earliest) / (retBlock < 240 ? 45 : 100)) * (0.9 + 0.2 * r());
      if (s > bestS) {
        bestS = s;
        best = t;
      }
    }
    // Long-haul happily leaves late at night (red-eye); short-haul stays overnight instead.
    if (bestS >= 0 && score(best) >= (retBlock >= 270 ? 0.05 : 0.1)) return best;
  }
  // Night stop: sit on the ground overnight and leave from 05:00 the next morning.
  let day = Math.floor(earliest / 1440) * 1440;
  if (mod(earliest, 1440) > 12 * 60) day += 1440;
  bestS = -1;
  for (let t = day + 300; t <= day + 570; t += 5) {
    if (t < earliest) continue;
    const s = score(t) * (0.85 + 0.3 * r());
    if (s > bestS) {
      bestS = s;
      best = t;
    }
  }
  return Math.max(best, earliest);
}

function primaryAircraft(s: Service): string {
  return aircraftMix(s)[0]?.id || '';
}

/** Plan every run of a route (year-round and seasonal). */
/** Is a departure at a sensible local hour, landing at a sensible hour (overnight long-haul excepted)? */
function sane(dep: number, block: number, offFrom: number, offTo: number): boolean {
  if (dep < 0 || dep >= 1440 || quiet(dep)) return false;
  const arrH = mod(dep - offFrom + offTo + block, 1440) / 60;
  return block >= 270 || arrH < 2.5 || arrH >= 5;
}

/** 02:00–05:00 local: no departures (flights may leave until 02:00 and from 05:00). */
const quiet = (t: number) => {
  const m = mod(t, 1440);
  return m >= 120 && m < 300;
};

const planCache = new WeakMap<Route, Map<string, PlannedRun[]>>();

/** Plans kept between visits by the app (by the route's content), so a big network isn't planned on every load. */
export interface RoutePlanStore {
  get(key: string): PlannedRun[] | undefined;
  set(key: string, plan: PlannedRun[]): void;
}
let kept: RoutePlanStore | null = null;
export function setRoutePlanStore(store: RoutePlanStore | null) {
  kept = store;
}

/** Plan every run of a route (year-round and seasonal). `adjust` holds optimiser shifts keyed `${svcKey}|${run}`. */
export function planRoute(route: Route, db: AirportDb, adjust?: Retime[string]): PlannedRun[] {
  const ck = adjust ? JSON.stringify(adjust) : '';
  let byAdj = planCache.get(route);
  const hit = byAdj?.get(ck);
  if (hit) return hit;
  const key = kept ? `${JSON.stringify(route)}|${ck}` : '';
  let res = kept?.get(key);
  if (!res) {
    res = planRouteUncached(route, db, adjust);
    kept?.set(key, res);
  }
  if (!byAdj) planCache.set(route, (byAdj = new Map()));
  if (byAdj.size > 50) byAdj.clear();
  byAdj.set(ck, res);
  return res;
}

export function svcKey(route: Route, si: number): string {
  return si === 0 ? 'base' : route.supplements[si - 1].id;
}

// Generated slots don't depend on optimiser shifts, so the optimiser can replan a route cheaply.
// Alongside each service's slots: which slot (if any) stays overnight at the far end.
interface ServiceSlots {
  slots: number[];
  nightStop: number;
}
const slotCache = new WeakMap<Route, ServiceSlots[]>();
function routeSlots(route: Route, ctx: Ctx): ServiceSlots[] {
  const hit = slotCache.get(route);
  if (hit) return hit;
  const taken: number[] = [];
  const pk = pairKey(route.from, route.to);
  const res = [route.base, ...route.supplements].map((svc, si) => {
    const key = si === 0 ? 'base' : route.supplements[si - 1].id;
    const nSlots = svc.per === 'day' ? svc.count : Math.ceil(svc.count / 7);
    const seed = `${pk}|${route.from}|${key}|${svc.per}`;
    const ac = primaryAircraft(svc);
    const outBlock = directionalBlock(ctx.km, ac, ctx.brgOut);
    const slots = pickSlots(ctx, nSlots, outBlock, seed, taken);
    taken.push(...slots);
    return { slots, nightStop: svc.per === 'day' ? nightStopSlot(ctx, slots, ac, outBlock, seed) : -1 };
  });
  slotCache.set(route, res);
  return res;
}

/**
 * A spoke served several times a day should see its first departure early in the
 * morning, as at real airports: if every return would leave after 08:30 there,
 * the day's last flight in (landing after 17:00) stays overnight and flies back
 * first thing next morning instead of turning round late at night.
 */
function nightStopSlot(ctx: Ctx, slots: number[], ac: string, outBlock: number, seed: string): number {
  const retBlock = directionalBlock(ctx.km, ac, ctx.brgRet);
  if (slots.length < 2 || retBlock >= 270) return -1;
  const turn = minTurn(ac);
  const arrs = slots.map((dep) => dep - ctx.offA + ctx.offB + outBlock);
  const rets = arrs.map((arr, i) => pickReturn(ctx, arr, turn, retBlock, `${seed}|${i}|${slots[i]}`));
  if (rets.some((t) => t >= 1440 || mod(t, 1440) <= 8.5 * 60)) return -1;
  let last = 0;
  for (let i = 1; i < arrs.length; i++) if (arrs[i] > arrs[last]) last = i;
  return mod(arrs[last], 1440) >= 17 * 60 ? last : -1;
}

function planRouteUncached(route: Route, db: AirportDb, adjust?: Retime[string]): PlannedRun[] {
  const ctx = routeCtx(route, db);
  if (!ctx) return [];
  const out: PlannedRun[] = [];
  const services: Service[] = [route.base, ...route.supplements];
  const pk = pairKey(route.from, route.to);
  const allSlots = routeSlots(route, ctx);
  // Returns already planned, so two don't leave the far end together on the same days.
  const rets: { days: number[]; ret: number }[] = [];
  const nRuns = services.reduce((n, s) => n + (s.per === 'day' ? s.count : Math.ceil(s.count / 7)), 0);
  const retGap = gapFor(nRuns);
  services.forEach((svc, si) => {
    const key = si === 0 ? 'base' : route.supplements[si - 1].id;
    const seed = `${pk}|${route.from}|${key}|${svc.per}`;
    const { slots, nightStop } = allSlots[si];
    for (let i = 0; i < svc.count; i++) {
      const ov: RunTime = svc.times?.[i] || {};
      const aircraft = svc.runs[i] || '';
      const slot = svc.per === 'day' ? i : Math.floor(i / 7);
      let days: number[];
      if (svc.per === 'day') days = [0, 1, 2, 3, 4, 5, 6];
      else {
        const inSlot = Math.min(7, svc.count - slot * 7);
        days = [ov.day ?? spreadDays(inSlot, hash(`${seed}|days|${slot}`))[i % 7]];
      }
      const adj = adjust?.[`${key}|${i}`];
      const outBlock = directionalBlock(ctx.km, aircraft, ctx.brgOut);
      const retBlock = directionalBlock(ctx.km, aircraft, ctx.brgRet);
      let dep = ov.dep ?? slots[slot];
      if (ov.dep === undefined && adj?.dep && sane(dep + adj.dep, outBlock, ctx.offA, ctx.offB)) dep += adj.dep;
      const arrAbs = dep - ctx.offA + ctx.offB + outBlock;
      let ret: number;
      const turn = minTurn(aircraft);
      if (ov.ret !== undefined) {
        // A manual return still needs the turnaround: too soon means the next day.
        ret = ov.ret;
        while (ret < arrAbs + ctx.skew + turn) ret += 1440;
        while (ret - 1440 >= arrAbs + ctx.skew + turn) ret -= 1440;
      } else {
        ret = pickReturn(ctx, arrAbs, turn, retBlock, `${seed}|${i}|${dep}`, adj?.night ?? slot === nightStop);
        for (let k = 0; k < 228 && rets.some((x) => x.days.some((d) => days.includes(d)) && circ(mod(x.ret, 1440), mod(ret, 1440)) < retGap); k++) {
          ret += 5;
          if (quiet(ret)) ret += 300 - mod(ret, 1440);
        }
        if (adj?.ret) {
          // The optimiser may move a return even before its own outbound has
          // landed and turned round: another aircraft at the far end (in from
          // another route) can fly it, so trips like YYZ–SHA, SHA–YVR, YVR–YYZ
          // work. Rotations count the aircraft each airport needs either way.
          const r2 = ret + adj.ret;
          const day = Math.floor(r2 / 1440) * 1440;
          if (sane(r2 - day, retBlock, ctx.offB, ctx.offA)) ret = r2;
        }
      }
      rets.push({ days, ret });
      out.push({
        svc: si,
        run: i,
        aircraft,
        days: [...new Set(days)].sort(),
        dep,
        outBlock,
        ret,
        retBlock,
        set: { dep: ov.dep !== undefined, ret: ov.ret !== undefined, day: ov.day !== undefined },
      });
    }
  });
  return out;
}

// ---- flight numbers ------------------------------------------------------

export type Band = 'long' | 'medium' | 'short' | 'regional';
const BAND_START: Record<Band, number> = { long: 1, medium: 301, short: 601, regional: 1001 };

function band(km: number, aircraft: string): Band {
  if (km >= 4000) return 'long';
  const cat = aircraftById(aircraft)?.category;
  if (cat === 'Turboprop' || cat === 'Regional jet') return 'regional';
  return km >= 1500 ? 'medium' : 'short';
}

export function airlineCode(airline: Airline): string {
  return airline.iata || airline.icao || 'XX';
}

// ---- legs ----------------------------------------------------------------

export interface Leg {
  num: number;
  route: Route;
  svc: number;
  run: number;
  dir: 'out' | 'ret';
  from: string;
  to: string;
  aircraft: string;
  /** Local departure minute at `from`. */
  dep: number;
  block: number;
  /** Departure weekdays local at `from` (Mon = 0). */
  days: number[];
  seasonId?: string;
  set: boolean;
  /** The other half of the round trip. */
  pairNum: number;
}

export interface Timetable {
  legs: Leg[];
  byNum: Map<number, Leg>;
  byRoute: Map<string, { plan: PlannedRun; out: Leg; ret: Leg }[]>;
}

// Flight numbers only depend on route order, lengths and run counts, so they can be
// worked out for the whole airline without planning any times.
interface Numbering {
  /** Outbound flight number per run, in plan order (year-round runs, then each supplement). */
  byRoute: Map<string, number[]>;
  routeOf: Map<number, Route>;
}
const numCache = new WeakMap<Route[], Numbering>();

export function numbering(airline: Airline, db: AirportDb): Numbering {
  const hit = numCache.get(airline.routes);
  if (hit) return hit;
  // Count each band first; a band that outgrows its block pushes the next band's
  // start up (to the next hundred) so numbers never collide.
  const bandOf: { route: Route; bands: Band[] }[] = [];
  const size: Record<Band, number> = { long: 0, medium: 0, short: 0, regional: 0 };
  for (const route of airline.routes) {
    const a = db.byCode.get(route.from);
    const b = db.byCode.get(route.to);
    if (!a || !b) continue;
    const km = distanceKm(a.lat, a.lon, b.lat, b.lon);
    const bands: Band[] = [];
    for (const svc of [route.base, ...route.supplements]) {
      for (let i = 0; i < svc.count; i++) {
        const bd = band(km, primaryAircraft(route.base) || svc.runs[i] || '');
        bands.push(bd);
        size[bd] += 2;
      }
    }
    bandOf.push({ route, bands });
  }
  const counters = { ...BAND_START };
  let next = 1;
  for (const bd of ['long', 'medium', 'short', 'regional'] as Band[]) {
    counters[bd] = Math.max(BAND_START[bd], Math.ceil((next - 1) / 100) * 100 + 1);
    next = counters[bd] + size[bd];
  }
  const byRoute = new Map<string, number[]>();
  const routeOf = new Map<number, Route>();
  for (const { route, bands } of bandOf) {
    const nums: number[] = [];
    for (const bd of bands) {
      const num = counters[bd];
      counters[bd] += 2;
      nums.push(num);
      routeOf.set(num, route);
      routeOf.set(num + 1, route);
    }
    byRoute.set(route.id, nums);
  }
  const res = { byRoute, routeOf };
  numCache.set(airline.routes, res);
  return res;
}

export type RouteRun = { plan: PlannedRun; out: Leg; ret: Leg };
const legCache = new WeakMap<PlannedRun[], { nums: number[]; runs: RouteRun[] }>();

/** One route's flights with numbers. Plans only this route. */
export function routeLegs(airline: Airline, db: AirportDb, route: Route): RouteRun[] {
  const plans = planRoute(route, db, airline.retime?.[route.id]);
  const nums = numbering(airline, db).byRoute.get(route.id) || [];
  const hit = legCache.get(plans);
  if (hit && hit.nums.length === nums.length && hit.nums.every((n, i) => n === nums[i])) return hit.runs;
  const runs = plans.map((p, i): RouteRun => {
    const num = nums[i];
    const seasonId = p.svc === 0 ? undefined : route.supplements[p.svc - 1].seasonId;
    const shift = Math.floor(p.ret / 1440);
    const out: Leg = {
      num, route, svc: p.svc, run: p.run, dir: 'out', from: route.from, to: route.to, aircraft: p.aircraft,
      dep: p.dep, block: p.outBlock, days: p.days, seasonId, set: p.set.dep || p.set.day, pairNum: num + 1,
    };
    const ret: Leg = {
      num: num + 1, route, svc: p.svc, run: p.run, dir: 'ret', from: route.to, to: route.from, aircraft: p.aircraft,
      dep: mod(p.ret, 1440), block: p.retBlock, days: p.days.map((d) => mod(d + shift, 7)).sort(), seasonId,
      set: p.set.ret, pairNum: num,
    };
    return { plan: p, out, ret };
  });
  legCache.set(plans, { nums, runs });
  return runs;
}

/** A single flight by number, planning only its route. */
export function legByNum(airline: Airline, db: AirportDb, num: number): Leg | undefined {
  const route = numbering(airline, db).routeOf.get(num);
  if (!route) return undefined;
  for (const r of routeLegs(airline, db, route)) {
    if (r.out.num === num) return r.out;
    if (r.ret.num === num) return r.ret;
  }
  return undefined;
}

const ttCache = new WeakMap<Route[], { retime?: Retime; tt: Timetable }>();

/** Every flight the airline operates. Plans every route, so only used by boards and rotations. */
export function timetable(airline: Airline, db: AirportDb): Timetable {
  const hit = ttCache.get(airline.routes);
  if (hit && hit.retime === airline.retime) return hit.tt;
  const legs: Leg[] = [];
  const byNum = new Map<number, Leg>();
  const byRoute = new Map<string, RouteRun[]>();
  for (const route of airline.routes) {
    const runs = routeLegs(airline, db, route);
    for (const { out, ret } of runs) {
      legs.push(out, ret);
      byNum.set(out.num, out);
      byNum.set(ret.num, ret);
    }
    byRoute.set(route.id, runs);
  }
  const tt = { legs, byNum, byRoute };
  ttCache.set(airline.routes, { retime: airline.retime, tt });
  return tt;
}

/** Does this leg depart on the given local date at its origin? */
export function operatesOn(leg: Leg, date: YMD, seasons: Season[]): boolean {
  if (!leg.days.includes(weekday(date.y, date.m, date.d))) return false;
  if (leg.seasonId === undefined) return true;
  return !!seasons.find((s) => s.id === leg.seasonId)?.months.includes(date.m);
}

/** Arrival in local minutes at `to`, counted from the departure day (may be ≥ 1440 or < 0). */
export function arrivalLocal(leg: Leg, db: AirportDb, date: YMD): number {
  const a = db.byCode.get(leg.from)!;
  const b = db.byCode.get(leg.to)!;
  return leg.dep - offsetOnDate(a.tz, date.y, date.m, date.d) + offsetOnDate(b.tz, date.y, date.m, date.d) + leg.block;
}

/** Convert local minutes at an airport to another zone on a date. */
export function convertMinutes(min: number, fromTz: string, toTz: string, date: YMD): number {
  if (fromTz === toTz) return min;
  return min - offsetOnDate(fromTz, date.y, date.m, date.d) + offsetOnDate(toTz, date.y, date.m, date.d);
}

// ---- home time zone ------------------------------------------------------

export function homeZone(airline: Airline, db: AirportDb): { tz: string; label: string } {
  const hub = db.byCode.get(airline.hubs[0] || '');
  if (hub) return { tz: hub.tz, label: hub.city || hub.iata };
  return { tz: 'America/Toronto', label: 'Toronto' };
}
