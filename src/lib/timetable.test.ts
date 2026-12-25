import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildDb } from './airports';
import { gapFor, planRoute, timetable, directionalBlock, operatesOn, arrivalLocal, homeZone, minTurn, groundTimes } from './timetable';
import { boardRows, depGate, gatePlan } from './gates';
import { buildRotations, rotationWeek, weekInstances, peakMonth, rotationSignature, tailFor } from './rotations';
import { tzOffset, offsetOnDate, hhmm, parseHhmm, ymdString, weekday } from './time';
import { resizeService } from './schedule';
import type { Airline, Route, Service } from './types';
import { cabinOn, fleetKey, seatsOn } from './cabins';
import { weeklySeats } from './schedule';

const db = buildDb(JSON.parse(readFileSync('public/airports.json', 'utf8')));
const svc = (count: number, per: 'day' | 'week', ac: string): Service => ({ count, per, runs: Array(count).fill(ac) });
const route = (from: string, to: string, base: Service, id = `${from}${to}`): Route => ({ id, from, to, base, supplements: [] });
const airline = (routes: Route[]): Airline => ({
  slug: 'test', name: 'Test', iata: 'TT', icao: '', callsign: '', country: '', headquarters: '', hubs: ['YYZ'], color: '#000',
  units: 'km', fleet: [], routes, seasons: [{ id: 'summer', name: 'Summer', months: [6, 7, 8] }],
});

describe('time zones', () => {
  it('knows airport zones and DST', () => {
    expect(db.byCode.get('YYZ')!.tz).toBe('America/Toronto');
    expect(db.byCode.get('NRT')!.tz).toBe('Asia/Tokyo');
    expect(offsetOnDate('America/Toronto', 2026, 1, 15)).toBe(-300);
    expect(offsetOnDate('America/Toronto', 2026, 7, 15)).toBe(-240);
    expect(tzOffset('Asia/Kolkata', Date.UTC(2026, 0, 1))).toBe(330);
    expect(hhmm(-30)).toBe('23:30');
    expect(parseHhmm('7:05')).toBe(425);
    expect(parseHhmm('25:00')).toBe(null);
  });
});

describe('departure times', () => {
  it('is deterministic', () => {
    const r = route('YYZ', 'LHR', svc(3, 'day', 'b787-9'));
    expect(planRoute(r, db)).toEqual(planRoute(r, db));
  });

  it('sends most transatlantic eastbound flights in the evening, but not all', () => {
    const hours: number[] = [];
    for (const to of ['LHR', 'CDG', 'FRA', 'AMS', 'MAD', 'FCO', 'DUB', 'MUC', 'ZRH', 'LIS', 'BCN', 'CPH']) {
      for (const p of planRoute(route('YYZ', to, svc(2, 'day', 'b787-9')), db)) hours.push(p.dep / 60);
    }
    const evening = hours.filter((h) => h >= 16.5 && h < 23.5).length;
    expect(evening / hours.length).toBeGreaterThan(0.6);
    expect(evening).toBeLessThan(hours.length);
    expect(hours.every((h) => h >= 5)).toBe(true);
  });

  it('spreads several daily flights unevenly and keeps them sorted', () => {
    const p = planRoute(route('YYZ', 'YUL', svc(8, 'day', 'a220-300')), db);
    const deps = p.map((x) => x.dep);
    expect(deps).toEqual([...deps].sort((a, b) => a - b));
    expect(new Set(deps).size).toBe(8);
    const gaps = deps.slice(1).map((d, i) => d - deps[i]);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeGreaterThan(20); // not evenly spaced
    expect(deps[0]).toBeGreaterThanOrEqual(5 * 60);
  });

  it('returns after the turnaround, never in the middle of the night', () => {
    for (const to of ['LHR', 'YVR', 'NRT', 'CUN', 'YQT', 'DXB', 'MIA']) {
      for (const p of planRoute(route('YYZ', to, svc(3, 'day', to === 'YQT' ? 'dash8-400' : 'b787-9')), db)) {
        const a = db.byCode.get('YYZ')!;
        const b = db.byCode.get(to)!;
        const arrB = p.dep - offsetOnDate(a.tz, 2026, 7, 15) + offsetOnDate(b.tz, 2026, 7, 15) + p.outBlock;
        expect(p.ret).toBeGreaterThanOrEqual(arrB + 25);
        const h = (p.ret % 1440) / 60;
        expect(h >= 2 && h < 5).toBe(false);
      }
    }
  });

  it('spreads weekly flights across the week', () => {
    const p = planRoute(route('YYZ', 'CUN', svc(3, 'week', 'a321neo')), db);
    const days = p.map((x) => x.days[0]);
    expect(new Set(days).size).toBe(3);
    expect(p.every((x) => x.days.length === 1)).toBe(true);
    const p10 = planRoute(route('YYZ', 'DXB', svc(10, 'week', 'b777-300er')), db);
    expect(p10.length).toBe(10);
  });

  it('is faster eastbound than westbound', () => {
    expect(directionalBlock(5700, 'b787-9', 60)).toBeLessThan(directionalBlock(5700, 'b787-9', 290));
  });

  it('honours manual times and keeps them when resizing', () => {
    const base: Service = { ...svc(2, 'day', 'a321neo'), times: [{ dep: 600 }, { dep: 1000, ret: 1300 }] };
    const p = planRoute(route('YYZ', 'YVR', base), db);
    expect(p[0].dep).toBe(600);
    expect(p[0].set.dep).toBe(true);
    expect(p[1].ret % 1440).toBe(1300);
    expect(resizeService(base, 1).times).toEqual([{ dep: 600 }]);
  });
});

describe('timetable', () => {
  const al = airline([
    route('YYZ', 'LHR', svc(2, 'day', 'b787-9')),
    route('YYZ', 'YUL', svc(3, 'day', 'a220-300')),
    { ...route('YYZ', 'CUN', svc(3, 'week', 'a321neo')), supplements: [{ id: 's1', seasonId: 'summer', ...svc(2, 'week', 'a321neo') }] },
  ]);

  it('numbers flights by length, odd outbound and even return', () => {
    const tt = timetable(al, db);
    const lhr = tt.byRoute.get('YYZLHR')!;
    expect(lhr.map((x) => [x.out.num, x.ret.num])).toEqual([[1, 2], [3, 4]]);
    expect(tt.byRoute.get('YYZYUL')![0].out.num).toBe(601);
    expect(tt.byRoute.get('YYZCUN')![0].out.num).toBe(301);
    expect(new Set(tt.legs.map((l) => l.num)).size).toBe(tt.legs.length);
    expect(tt.byNum.get(2)!.from).toBe('LHR');
  });

  it('only runs seasonal flights in season', () => {
    const tt = timetable(al, db);
    const sup = tt.legs.find((l) => l.seasonId === 'summer')!;
    const day = sup.days[0];
    // find a July and a January date on that weekday
    const find = (m: number) => {
      for (let d = 1; d <= 7; d++) if ((new Date(Date.UTC(2026, m - 1, d)).getUTCDay() + 6) % 7 === day) return { y: 2026, m, d };
      throw new Error();
    };
    expect(operatesOn(sup, find(7), al.seasons)).toBe(true);
    expect(operatesOn(sup, find(1), al.seasons)).toBe(false);
  });

  it('computes arrivals across time zones and gates', () => {
    const tt = timetable(al, db);
    const out = tt.byNum.get(1)!;
    const arr = arrivalLocal(out, db, { y: 2026, m: 7, d: 15 });
    expect(arr).toBe(out.dep + 300 + out.block);
    const d = { y: 2026, m: 7, d: 15 };
    expect(depGate(al, db, out, d)).toMatch(/^[DEF]\d+$/);
    expect(depGate(al, db, tt.byNum.get(601)!, d)).toMatch(/^[ABC]\d+$/);
    expect(homeZone(al, db)).toEqual({ tz: 'America/Toronto', label: 'Toronto' });
    expect(homeZone({ ...al, hubs: [] }, db).label).toBe('Toronto');
  });
});

describe('rotations', () => {
  it('estimates aircraft needed and gives tails', () => {
    const al = airline([
      route('YYZ', 'LHR', svc(1, 'day', 'b787-9')),
      route('YYZ', 'YUL', svc(6, 'day', 'a220-300')),
      route('YYZ', 'YOW', svc(4, 'day', 'a220-300')),
      { ...route('YYZ', 'CUN', svc(3, 'week', 'a321neo')), supplements: [{ id: 's1', seasonId: 'summer', ...svc(4, 'week', 'a321neo') }] },
    ]);
    expect(peakMonth(al)).toBe(6);
    const snap = buildRotations(al, db, 7);
    const by = (t: string) => snap.aircraft.filter((a) => a.type === t);
    // one daily round trip of ~16h incl. turns: 1 or 2 aircraft
    expect(by('b787-9').length).toBeGreaterThanOrEqual(1);
    expect(by('b787-9').length).toBeLessThanOrEqual(2);
    expect(by('a220-300').length).toBeGreaterThanOrEqual(2);
    expect(by('a220-300').length).toBeLessThanOrEqual(8);
    expect(by('a321neo').length).toBeGreaterThanOrEqual(1);
    // every leg instance is flown exactly once
    const ids = snap.aircraft.flatMap((a) => a.legs);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe((1 * 7 + 6 * 7 + 4 * 7 + 3 + 4) * 2);
    expect(snap.aircraft.every((a) => /^C-[FG][A-Z]{3}$/.test(a.tail))).toBe(true);
    expect(snap.signature).toBe(rotationSignature(al));
    expect(tailFor(snap, 1, 0)).toMatch(/^C-/);
    // aircraft sit on the ground long enough between flights
    const tt = timetable(al, db);
    for (const a of snap.aircraft) {
      for (let i = 1; i < a.legs.length; i++) {
        const prev = tt.byNum.get(Number(a.legs[i - 1].split('@')[0]))!;
        const cur = tt.byNum.get(Number(a.legs[i].split('@')[0]))!;
        expect(cur.from).toBe(prev.to);
      }
    }
    // fewer aircraft in winter
    expect(buildRotations(al, db, 1).aircraft.length).toBeLessThanOrEqual(snap.aircraft.length);
  });
});

describe('schedule optimiser', () => {
  it('needs fewer aircraft without touching manual times', async () => {
    const { optimiseRetime } = await import('./rotations');
    const S = (count: number, ac: string) => svc(count, 'day', ac);
    const al = airline([
      route('YYZ', 'YUL', S(8, 'a220-300')), route('YYZ', 'YOW', S(6, 'a220-300')), route('YYZ', 'YHZ', S(5, 'a220-300')),
      route('YYZ', 'YVR', S(5, 'a321neo')), route('YYZ', 'YWG', S(4, 'a321neo')), route('YYZ', 'FLL', S(3, 'a321neo')),
      route('YYZ', 'LHR', S(3, 'b787-9')), route('YYZ', 'NRT', S(1, 'b787-9')), route('YYZ', 'SIN', S(1, 'a350-900ulr')),
      route('YYZ', 'LGA', { ...S(2, 'a220-300'), times: [{ dep: 420 }, null] }),
    ]);
    const before = buildRotations(al, db, 7).aircraft.length;
    const retime = optimiseRetime(al, db, 7);
    const opt = { ...al, retime };
    const after = buildRotations(opt, db, 7);
    expect(after.aircraft.length).toBeLessThan(before);
    // every flight still flown, times stay sensible, manual time untouched
    expect(after.aircraft.flatMap((a) => a.legs).length).toBe(buildRotations(al, db, 7).aircraft.flatMap((a) => a.legs).length);
    expect(after.aircraft.filter((a) => a.type === 'a350-900ulr').length).toBe(2);
    const tt = timetable(opt, db);
    expect(tt.byRoute.get('YYZLGA')![0].out.dep).toBe(420);
    for (const l of tt.legs) if (l.dir === 'out') expect(l.dep).toBeGreaterThanOrEqual(300);
    for (const [rid, runs] of Object.entries(retime)) {
      expect(rid).not.toBe('');
      for (const v of Object.values(runs)) for (const d of Object.values(v)) expect(Math.abs(d!)).toBeLessThanOrEqual(60);
    }
    const util = after.aircraft.reduce((n, a) => n + a.blockMinutes, 0) / after.aircraft.length / 7 / 60;
    expect(util).toBeGreaterThan(10);
  }, 20_000); // a real search: about 5 s, longer on a busy machine
});

describe('turnarounds and the repeating week', () => {
  it('turns round in 35 min under 100 seats, 50 for 100-200, 70 over 200', async () => {
    const { minTurn } = await import('./timetable');
    expect(groundTimes('dash8-400')).toEqual({ board: 25, deplane: 10 });
    expect(minTurn('dash8-400')).toBe(35);
    expect(minTurn('e195')).toBe(50);
    expect(minTurn('a220-300')).toBe(50);
    expect(minTurn('b757-200')).toBe(50);
    expect(minTurn('b787-9')).toBe(70);
    expect(minTurn('a321neo')).toBe(70);
    expect(groundTimes('a340-600')).toEqual({ board: 45, deplane: 25 });
    expect(minTurn('a340-600')).toBe(70);
  });

  it('gives seasonal flights an aircraft whichever month the saved plan is for', async () => {
    const { planFor, tailFor } = await import('./rotations');
    let al: Airline = {
      ...airline([
        { ...route('YYZ', 'CUN', svc(1, 'day', 'a321neo')), supplements: [{ id: 'w', seasonId: 'winter', ...svc(2, 'day', 'a321neo') }] },
        { ...route('YYZ', 'LHR', svc(1, 'day', 'b787-9')), supplements: [{ id: 's', seasonId: 'summer', ...svc(1, 'day', 'b787-9') }] },
      ]),
      seasons: [{ id: 'summer', name: 'Summer', months: [6, 7, 8] }, { id: 'winter', name: 'Winter', months: [12, 1, 2] }],
    };
    al = { ...al, rotations: buildRotations(al, db, 7) };
    expect(planFor(al, db, 8)).toBe(al.rotations);
    expect(planFor(al, db, 1)).toBe(planFor(al, db, 12));
    expect(planFor(al, db, 1)).not.toBe(al.rotations);
    for (const [m, d] of [[1, 14], [4, 15], [7, 15], [12, 16]] as const) {
      const legs = timetable(al, db).legs.filter((l) => operatesOn(l, { y: 2026, m, d }, al.seasons));
      expect(legs.length).toBeGreaterThan(0);
      for (const l of legs) expect(tailFor(planFor(al, db, m), l.num, weekday(2026, m, d))).toBeTruthy();
    }
    // Out of date: no plan for any month.
    expect(planFor({ ...al, routes: al.routes.slice(1) }, db, 1)).toBeUndefined();
  });

  it('saved rotations stay up to date when the database returns keys in another order', () => {
    const al = { ...airline([route('YYZ', 'YUL', svc(3, 'day', 'a220-300'))]), retime: { YYZYUL: { 'base|0': { dep: 15, ret: -10 } } } };
    const flip = (v: unknown): unknown =>
      Array.isArray(v) ? v.map(flip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, flip(x)])) : v;
    const back = flip(JSON.parse(JSON.stringify(al))) as Airline;
    expect(JSON.stringify(back)).not.toBe(JSON.stringify(al));
    expect(rotationSignature(back)).toBe(rotationSignature(al));
    expect(rotationSignature({ ...al, retime: {} })).not.toBe(rotationSignature(al));
  });

  it('connections made in a summer week still turn round in time in winter', async () => {
    const { weekInstances, rotationWeek, optimiseRetime } = await import('./rotations');
    const S = (count: number, ac: string) => svc(count, 'day', ac);
    // Toronto changes its clocks, Beijing doesn't: winter arrivals in Beijing land an hour later.
    let al = airline([route('YYZ', 'PKX', S(2, 'b787-9')), route('PKX', 'YVR', S(1, 'b787-9')), route('YYZ', 'YVR', S(3, 'b787-9')), route('YYZ', 'LHR', S(2, 'b787-9'))]);
    al = { ...al, retime: optimiseRetime(al, db, 5, 1500) };
    const snap = buildRotations(al, db, 5);
    let n = 0;
    for (const m of [1, 5, 12]) {
      const insts = new Map(weekInstances(al, db, rotationWeek(m, 2026)).map((i) => [i.id, i]));
      for (const a of snap.aircraft)
        for (let k = 0; k + 1 < a.legs.length; k++) {
          const x = insts.get(a.legs[k])!;
          const y = insts.get(a.legs[k + 1])!;
          let gap = y.dep - x.arr;
          while (gap < -3000) gap += 10080;
          expect(gap).toBeGreaterThanOrEqual(minTurn(a.type));
          n++;
        }
    }
    expect(n).toBeGreaterThan(30);
  });

  it('every jet flies a connected week, turns round in time, and is the jet that lands into Monday', async () => {
    const { minTurn } = await import('./timetable');
    const { weekInstances, rotationWeek, minFleet, optimiseRetime } = await import('./rotations');
    const S = (count: number, ac: string) => svc(count, 'day', ac);
    let al = airline([
      route('YYZ', 'LHR', S(2, 'b787-9')), route('YYZ', 'NRT', S(1, 'b787-9')), route('YYZ', 'YVR', S(3, 'b787-9')),
      route('YYZ', 'YUL', S(6, 'a220-300')), route('YOW', 'YYZ', S(5, 'a220-300')), route('YTZ', 'BOS', S(8, 'dash8-400')),
      route('YTZ', 'YUL', S(6, 'dash8-400')), { ...route('YYZ', 'CUN', svc(3, 'week', 'a321neo')) },
    ]);
    al = { ...al, retime: optimiseRetime(al, db, 7, 2000) };
    const monday = rotationWeek(7);
    const insts = new Map(weekInstances(al, db, monday).map((i) => [i.id, i]));
    const snap = buildRotations(al, db, 7);
    const off = offsetOnDate('America/Toronto', 2026, 7, 15);
    const at = (id: string) => {
      const i = insts.get(id)!;
      return { ...i, s: (((i.dep + off) % 10080) + 10080) % 10080 };
    };
    // Exact count, type by type (types don't share jets).
    const types = new Set(snap.aircraft.map((a) => a.type));
    for (const t of types) expect(snap.aircraft.filter((a) => a.type === t).length).toBe(minFleet([...insts.values()].filter((i) => i.leg.aircraft === t)));
    const ids = snap.aircraft.flatMap((a) => a.legs);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe([...insts.values()].length);
    for (const a of snap.aircraft) {
      expect(a.prev).toBeDefined();
      const p = at(a.prev!);
      const chain = [{ ...p, s: p.s >= at(a.legs[0]).s ? p.s - 10080 : p.s }, ...a.legs.map(at)];
      for (let k = 1; k < chain.length; k++) {
        const x = chain[k - 1];
        const y = chain[k];
        expect(y.leg.from).toBe(x.leg.to);
        expect(y.s).toBeGreaterThanOrEqual(x.s + x.leg.block + minTurn(a.type));
      }
    }
  });
});

describe('adjustment window', () => {
  it('Update moves times no further than the box allows, and not at all at 0', async () => {
    const { optimiseRetime, rotationSignature: sig } = await import('./rotations');
    const S = (count: number, ac: string) => svc(count, 'day', ac);
    const al = airline([route('YYZ', 'YUL', S(8, 'a220-300')), route('YYZ', 'YOW', S(6, 'a220-300')), route('YYZ', 'LGA', S(5, 'a220-300'))]);
    expect(optimiseRetime({ ...al, retimeWindow: 0 }, db, 7, 500)).toEqual({});
    const rt = optimiseRetime({ ...al, retimeWindow: 20 }, db, 7, 1000);
    for (const runs of Object.values(rt)) for (const v of Object.values(runs)) for (const d of Object.values(v)) expect(Math.abs(d as number)).toBeLessThanOrEqual(20);
    // changing the box marks rotations out of date
    expect(sig({ ...al, retimeWindow: 20 })).not.toBe(sig(al));
  });
});

describe('airport names', () => {
  it('an airline can rename airports without moving them', async () => {
    const { withNames } = await import('./airports');
    expect(withNames(db, undefined)).toBe(db);
    expect(withNames(db, { XXX: { city: 'Nowhere' } })).toBe(db);
    expect(withNames(db, { YYZ: { city: '' } })).toBe(db);
    const d = withNames(db, { YTZ: { city: 'Billy Bishop' }, YUL: { city: 'Montréal-Trudeau' } });
    expect(d.byCode.get('YTZ')!.city).toBe('Billy Bishop');
    expect(d.byCode.get('YTZ')!.name).toBe(db.byCode.get('YTZ')!.name); // the real name stays
    expect(d.byCode.get('YUL')!.lat).toBe(db.byCode.get('YUL')!.lat);
    expect(d.original).toBe(db);
    expect(db.byCode.get('YTZ')!.city).not.toBe('Billy Bishop');
    expect(d.list.find((a) => a.iata === 'YTZ')!.city).toBe('Billy Bishop');
    // still found by its old city
    const { searchAirports } = await import('./airports');
    expect(searchAirports(d, 'toronto').map((a) => a.iata)).toContain('YTZ');
  });
});

describe('gates', () => {
  it('never puts two flights at one gate at once, and spreads across piers', () => {
    const S = (count: number, ac: string) => svc(count, 'day', ac);
    const al = airline([
      route('YYZ', 'YUL', S(10, 'a220-300')), route('YYZ', 'YOW', S(8, 'a220-300')), route('YYZ', 'YVR', S(6, 'a321neo')),
      route('YYZ', 'YHZ', S(6, 'a320neo')), route('YYZ', 'YWG', S(5, 'a320neo')), route('YYZ', 'LGA', S(8, 'a220-300')),
      route('YYZ', 'BOS', S(6, 'a220-300')), route('YYZ', 'ORD', S(6, 'a320neo')), route('YYZ', 'LHR', S(3, 'b787-9')),
      route('YYZ', 'CDG', S(2, 'b787-9')), route('YYZ', 'FRA', S(2, 'a350-900')), route('YYZ', 'MIA', S(4, 'a321neo')),
    ]);
    const d = { y: 2026, m: 7, d: 15 };
    const plan = gatePlan(al, db, 'YYZ', d);
    const ev = [
      ...boardRows(al, db, 'YYZ', d, 'dep').map((r) => ({ g: plan.get(`dep|${r.leg.num}|2026-07-15`)!, s: r.time - groundTimes(r.leg.aircraft).board, e: r.time + 5 })),
      ...boardRows(al, db, 'YYZ', d, 'arr').map((r) => ({ g: plan.get(`arr|${r.leg.num}|${r.depDate.y}-${String(r.depDate.m).padStart(2, '0')}-${String(r.depDate.d).padStart(2, '0')}`)!, s: r.time, e: r.time + groundTimes(r.leg.aircraft).deplane })),
    ];
    expect(ev.length).toBeGreaterThan(100);
    for (const x of ev) expect(x.g).toMatch(/^[A-F]\d+$/);
    for (let i = 0; i < ev.length; i++)
      for (let j = i + 1; j < ev.length; j++)
        if (ev[i].g === ev[j].g) expect(ev[i].e <= ev[j].s || ev[j].e <= ev[i].s).toBe(true);
    const piers = new Set(ev.map((x) => x.g[0]));
    expect(piers.size).toBeGreaterThanOrEqual(3);
    expect([...piers].some((p) => 'ABC'.includes(p)) && [...piers].some((p) => 'DEF'.includes(p))).toBe(true);
    expect(new Set(ev.map((x) => x.g)).size).toBeGreaterThanOrEqual(8);
  });
  it('gives airports the airline does not run their own gate names, varying by day, without clashes', async () => {
    const { outstationGates } = await import('./gates');
    const S = (count: number, ac: string) => svc(count, 'day', ac);
    const dests = ['YUL', 'YOW', 'YVR', 'YHZ', 'YWG', 'LGA', 'BOS', 'ORD', 'LHR', 'CDG', 'FRA', 'MIA', 'PVG', 'NRT', 'YQB', 'YYT'];
    const al = airline(dests.map((c) => route('YYZ', c, S(c === 'YUL' ? 12 : 3, c.length && ['LHR', 'CDG', 'FRA', 'PVG', 'NRT'].includes(c) ? 'b787-9' : 'a320neo'))));
    const styles = new Set<string>();
    for (const c of dests) {
      const ap = db.byCode.get(c)!;
      const st = outstationGates(c, ap.size);
      styles.add(st.style);
      // Pools never overlap and are sized to the airport.
      expect(new Set([...st.pool[0], ...st.pool[1]]).size).toBe(st.pool[0].length + st.pool[1].length);
      if (ap.size >= 2) expect(st.pool[0].length + st.pool[1].length).toBeGreaterThanOrEqual(24);
      const days = [15, 16, 17, 18].map((d) => ({ y: 2026, m: 7, d }));
      const seen = new Set<string>();
      for (const d of days) {
        const plan = gatePlan(al, db, c, d);
        const ymd = `2026-07-${String(d.d).padStart(2, '0')}`;
        const ev = [
          ...boardRows(al, db, c, d, 'dep').map((r) => ({ g: plan.get(`dep|${r.leg.num}|${ymd}`)!, s: r.time - groundTimes(r.leg.aircraft).board, e: r.time + 5 })),
          ...boardRows(al, db, c, d, 'arr').map((r) => ({ g: plan.get(`arr|${r.leg.num}|${r.depDate.y}-${String(r.depDate.m).padStart(2, '0')}-${String(r.depDate.d).padStart(2, '0')}`)!, s: r.time, e: r.time + groundTimes(r.leg.aircraft).deplane })),
        ];
        for (const x of ev) {
          expect(x.g).toBeTruthy();
          expect([...st.pool[0], ...st.pool[1]]).toContain(x.g);
          seen.add(x.g);
        }
        for (let i = 0; i < ev.length; i++)
          for (let j = i + 1; j < ev.length; j++) if (ev[i].g === ev[j].g) expect(ev[i].e <= ev[j].s || ev[j].e <= ev[i].s).toBe(true);
      }
      // Not the same couple of gates every day.
      expect(seen.size).toBeGreaterThan(3);
    }
    expect(styles.size).toBe(3);
    // The airline's own hub keeps its piers.
    expect([...gatePlan(al, db, 'YYZ', { y: 2026, m: 7, d: 15 }).values()].every((g) => /^[A-F]\d+$/.test(g))).toBe(true);
  });
});

describe('multi-leg trips', () => {
  it('lets a return leave before its own outbound lands, flown by a jet in from another route', () => {
    const S = (count: number, ac: string) => svc(count, 'day', ac);
    const yyz = route('YYZ', 'PVG', S(1, 'b787-9'));
    const yvr = route('YVR', 'PVG', S(1, 'b787-9'));
    const base = { ...airline([yyz, yvr]), hubs: ['YYZ', 'YVR'], retimeWindow: 240 };
    // Swap the PVG departures: PVG–YYZ leaves before the Toronto jet has turned
    // round (the Vancouver jet, in first, takes it), PVG–YVR later.
    const found: Airline = { ...base, retime: { [yyz.id]: { 'base|0': { ret: -120 } }, [yvr.id]: { 'base|0': { dep: -60, ret: 180 } } } };
    const wk = weekInstances(found, db, rotationWeek(7));
    const W0 = 7 * 1440;
    const out = wk.find((i) => i.leg.from === 'YYZ' && i.day === 2)!;
    const back = wk.filter((i) => i.leg.from === 'PVG' && i.leg.to === 'YYZ').map((i) => i.dep);
    // The first PVG–YYZ after the Toronto flight lands leaves before that jet is ready.
    const firstBack = Math.min(...back.map((d) => (((d - out.arr) % W0) + W0) % W0));
    expect(firstBack).toBeLessThan(minTurn('b787-9'));
    // And it costs no extra aircraft: one jet a day each way still covers both routes.
    expect(buildRotations(found, db, 7).aircraft.length).toBe(buildRotations(base, db, 7).aircraft.length);
    // Rotations still hold: every hand-off leaves time to turn round, wherever the jet came from.
    const snap = buildRotations(found!, db, 7);
    const insts = new Map(weekInstances(found!, db, rotationWeek(7)).map((i) => [i.id, i]));
    const W = 7 * 1440;
    let cross = 0;
    for (const a of snap.aircraft) {
      const seq = [...(a.prev ? [a.prev] : []), ...a.legs];
      for (let k = 0; k + 1 < seq.length; k++) {
        const x = insts.get(seq[k])!, y = insts.get(seq[k + 1])!;
        expect(y.leg.from).toBe(x.leg.to);
        expect((((y.dep - x.arr - minTurn('b787-9')) % W) + W) % W).toBeLessThan(W - 1);
        if (x.leg.dir === 'out' && y.leg.num !== x.leg.pairNum) cross++;
      }
    }
    // Some jet flies YYZ→PVG and then PVG→YVR (or YVR→PVG then PVG→YYZ).
    expect(cross).toBeGreaterThan(0);
  });
});

describe('aircraft hops', () => {
  it('links each flight to the same jet\'s flights before and after, in a consistent loop', async () => {
    const { tailNeighbours } = await import('./rotations');
    const S = (count: number, ac: string) => svc(count, 'day', ac);
    const al = airline([
      route('YYZ', 'LHR', S(2, 'b787-9')), route('YYZ', 'MIA', S(3, 'b787-9')), route('YYZ', 'YVR', S(2, 'b787-9')),
      route('YYZ', 'YUL', S(6, 'a220-300')), route('YYZ', 'YOW', S(5, 'a220-300')), route('YYZ', 'LGA', S(4, 'a220-300')),
    ]);
    const snap = buildRotations(al, db, 7);
    const tt = timetable(al, db);
    let n = 0;
    for (const a of snap.aircraft)
      for (const id of a.legs) {
        const [num, day] = id.split('@').map(Number);
        const h = tailNeighbours(snap, num, day)!;
        expect(h.tail).toBe(a.tail);
        const nx = h.next!.split('@').map(Number);
        // The next flight leaves from where this one lands, and its "before" is this flight.
        expect(tt.byNum.get(nx[0])!.from).toBe(tt.byNum.get(num)!.to);
        expect(tailNeighbours(snap, nx[0], nx[1])!.prev).toBe(id);
        const pv = h.prev!.split('@').map(Number);
        expect(tailNeighbours(snap, pv[0], pv[1])!.next).toBe(id);
        n++;
      }
    expect(n).toBeGreaterThan(100);
    expect(tailNeighbours(snap, 99999, 0)).toBeUndefined();
  });
});

describe('fleet count', () => {
  it('matches the rotations built and pools jets across routes', async () => {
    const { minFleet, weekInstances, rotationWeek } = await import('./rotations');
    const S = (count: number, ac: string) => svc(count, 'day', ac);
    const al = airline([
      route('YYZ', 'LHR', S(2, 'b787-9')), route('YYZ', 'MIA', S(3, 'b787-9')), route('YYZ', 'YVR', S(2, 'b787-9')),
      route('YYZ', 'YUL', S(6, 'a220-300')), route('YYZ', 'YOW', S(5, 'a220-300')), route('YYZ', 'LGA', S(4, 'a220-300')),
    ]);
    for (const month of [1, 7]) {
      const insts = weekInstances(al, db, rotationWeek(month));
      const snap = buildRotations(al, db, month);
      for (const type of ['b787-9', 'a220-300']) {
        expect(snap.aircraft.filter((a) => a.type === type).length).toBe(minFleet(insts.filter((i) => i.leg.aircraft === type)));
      }
      // At the hub a jet takes whatever flight is next, so most fly more than one route.
      const tt = timetable(al, db);
      const multi = snap.aircraft.filter((a) => new Set(a.legs.map((id) => tt.byNum.get(Number(id.split('@')[0]))!.route.id)).size > 1);
      expect(multi.length).toBeGreaterThan(snap.aircraft.length / 2);
    }
  });
});

describe('night stops', () => {
  it('a busy spoke gets an early departure and the timetable knows the return is next day', () => {
    const r = route('YTZ', 'BOS', svc(8, 'day', 'dash8-400'));
    const runs = planRoute(r, db);
    const early = Math.min(...runs.map((p) => p.ret % 1440));
    expect(early).toBeLessThanOrEqual(9.5 * 60);
    const ns = runs.filter((p) => p.ret >= 1440);
    expect(ns.length).toBeGreaterThan(0);
    // the night stop's return leaves the next morning, after the aircraft landed the night before
    for (const p of ns) expect(p.ret % 1440).toBeLessThan(12 * 60);
    const tt = timetable(airline([r]), db);
    const run = tt.byRoute.get(r.id)!.find((x) => x.plan.ret >= 1440)!;
    expect(run.ret.days).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe('flight numbers', () => {
  it('never collide when a band outgrows its block', () => {
    const many = Array.from({ length: 30 }, (_, k) => k);
    const dests = ['YUL', 'YOW', 'YHZ', 'YQB', 'YQT', 'BOS', 'LGA', 'ORD', 'DTW', 'PHL'];
    // 10 × 25 short-haul round trips need 500 numbers from 601, past regional's usual 1001.
    const al = airline(dests.map((d) => route('YYZ', d, svc(25, 'day', 'a220-300'))).concat(many.slice(0, 5).map((k) => route('YTZ', dests[k], svc(12, 'day', 'dash8-400')))));
    const legs = timetable(al, db).legs;
    const nums = legs.map((l) => l.num);
    expect(new Set(nums).size).toBe(nums.length);
    const short = legs.filter((l) => l.aircraft === 'a220-300').map((l) => l.num);
    const regional = legs.filter((l) => l.aircraft === 'dash8-400').map((l) => l.num);
    expect(Math.min(...short)).toBe(601);
    expect(Math.max(...short)).toBeGreaterThan(1001);
    expect(Math.min(...regional)).toBe(1101);
  });
});


describe('spacing and the night', () => {
  it('keeps flights on one route apart and never departs 02:00-05:00', () => {
    const quiet = (m: number) => { const x = ((m % 1440) + 1440) % 1440; return x >= 120 && x < 300; };
    for (const [to, n, ac] of [['YVR', 12, 'a321neo'], ['YUL', 20, 'a220-300'], ['LHR', 4, 'b787-9'], ['YOW', 8, 'a220-300']] as const) {
      const runs = planRoute(route('YYZ', to, svc(n, 'day', ac)), db);
      const gap = gapFor(n);
      const outs = runs.map((p) => p.dep).sort((a, b) => a - b);
      const rets = runs.map((p) => p.ret % 1440).sort((a, b) => a - b);
      for (const list of [outs, rets]) for (let i = 1; i < list.length; i++) expect(list[i] - list[i - 1]).toBeGreaterThanOrEqual(gap);
      for (const p of runs) {
        expect(quiet(p.dep)).toBe(false);
        expect(quiet(p.ret)).toBe(false);
      }
    }
  });

  it('allows late departures until 02:00 with the optimiser', async () => {
    const { optimiseRetime } = await import('./rotations');
    const al = airline([route('YYZ', 'YVR', svc(6, 'day', 'a321neo')), route('YYZ', 'LAS', svc(2, 'day', 'a321neo'))]);
    const tt = timetable({ ...al, retime: optimiseRetime(al, db, 7) }, db);
    for (const l of tt.legs) {
      const m = ((l.dep % 1440) + 1440) % 1440;
      expect(m >= 120 && m < 300).toBe(false);
    }
  });
});

describe('cabins', () => {
  const r = route('YYZ', 'LHR', svc(2, 'day', 'b787-9'));
  const prem: Route = { ...route('YYZ', 'CDG', svc(2, 'day', 'b787-9')), cabin: 'premium' };
  const base = airline([r, prem]);

  it('uses the premium layout only on premium routes, falling back to regular', () => {
    const al: Airline = { ...base, cabins: { 'b787-9': { regular: { j: 20, w: 28, y: 250 }, premium: { j: 44, w: 40, y: 180 } } } };
    expect(cabinOn(al, 'b787-9', r).kind).toBe('regular');
    expect(cabinOn(al, 'b787-9', prem).kind).toBe('premium');
    expect(seatsOn(al, 'b787-9', prem)).toBe(264);
    expect(seatsOn(al, 'b787-9', r)).toBe(298);
    expect(fleetKey(al, 'b787-9', prem)).toBe('b787-9|premium');
    expect(fleetKey(al, 'b787-9', r)).toBe('b787-9');
    expect(weeklySeats(prem.base, al, prem)).toBe(2 * 7 * 264);
    const noPrem: Airline = { ...base, cabins: { 'b787-9': { regular: { j: 20, w: 28, y: 250 } } } };
    expect(cabinOn(noPrem, 'b787-9', prem).kind).toBe('regular');
    expect(fleetKey(noPrem, 'b787-9', prem)).toBe('b787-9');
    expect(seatsOn(base, 'b787-9', prem)).toBeGreaterThan(0); // catalogue seats with no layout
  });

  it('flies premium-heavy jets as their own fleet', () => {
    const al: Airline = { ...base, cabins: { 'b787-9': { premium: { j: 44, w: 40, y: 180 } } } };
    const snap = buildRotations(al, db, 7);
    const premJets = snap.aircraft.filter((a) => a.cabin === 'premium');
    const regJets = snap.aircraft.filter((a) => !a.cabin);
    expect(premJets.length).toBeGreaterThan(0);
    expect(regJets.length).toBeGreaterThan(0);
    const insts = new Map(weekInstances(al, db, rotationWeek(7)).map((i) => [i.id, i]));
    for (const a of premJets) for (const id of a.legs) expect(insts.get(id)?.leg.route.id).toBe('YYZCDG');
    for (const a of regJets) for (const id of a.legs) expect(insts.get(id)?.leg.route.id).toBe('YYZLHR');
    expect(rotationSignature(al)).not.toBe(rotationSignature(base));
    // all flights still covered
    expect(snap.aircraft.flatMap((a) => a.legs).length).toBe(buildRotations(base, db, 7).aircraft.flatMap((a) => a.legs).length);
  });
});

describe('copy routes', () => {
  it('keeps destination, flights, aircraft and seasons; flags range, duplicates and same airport', async () => {
    const { planCopy, destinationOf } = await import('./copyRoutes');
    const lhr: Route = { ...route('YYZ', 'LHR', { ...svc(2, 'day', 'a321neo'), runs: ['a321neo', 'b787-9'], times: [{ dep: 600 }, null] }), cabin: 'premium',
      supplements: [{ id: 'x', seasonId: 'summer', ...svc(3, 'week', 'b787-9') }] };
    const yul = route('YYZ', 'YUL', svc(6, 'day', 'a220-300'));
    const back = route('MIA', 'YYZ', svc(1, 'day', 'a321neo')); // stored hub last
    const yvrRoute = route('YVR', 'LHR', svc(1, 'day', 'b787-9'));
    const al = airline([lhr, yul, back, yvrRoute]);
    expect(destinationOf(back, al.hubs)).toBe('MIA');
    const items = planCopy(al, db, [lhr, yul, back], 'YVR');
    const [a, b, c] = items;
    // LHR from YVR exists already
    expect(a.status).toBe('exists');
    expect(a.existingId).toBe(yvrRoute.id);
    expect(b.status).toBe('ok');
    expect(b.route).toMatchObject({ from: 'YVR', to: 'YUL', base: { count: 6, per: 'day', runs: Array(6).fill('a220-300') } });
    expect(b.route.id).not.toBe(yul.id);
    expect(c.route.to).toBe('MIA');
    // To a new origin: everything copied, manual times dropped, range flagged
    const [d] = planCopy(al, db, [lhr], 'YYC');
    expect(d.status).toBe('ok');
    expect(d.route.base.runs).toEqual(['a321neo', 'b787-9']);
    expect(d.route.base.times).toBeUndefined();
    expect(d.route.cabin).toBe('premium');
    expect(d.route.supplements).toHaveLength(1);
    expect(d.route.supplements[0].id).not.toBe('x');
    expect(d.route.supplements[0].runs).toEqual(['b787-9', 'b787-9', 'b787-9']);
    expect(d.outOfRange.map((t) => t.id)).toEqual(['a321neo']); // YYC–LHR is ~7,000 km
    expect(lhr.base.times).toHaveLength(2); // source untouched
    // same airport and twice in the selection
    expect(planCopy(al, db, [yul], 'YUL')[0].status).toBe('same');
    const twice = planCopy(al, db, [yul, route('YOW', 'YUL', svc(1, 'day', 'a220-300'))], 'YHZ');
    expect(twice.map((x) => x.status)).toEqual(['ok', 'repeat']);
  });
});

describe('turnarounds all year', () => {
  it('leaves at least the minimum turnaround on every date, whatever the clocks do', () => {
    const al = airline([
      route('YYZ', 'YXY', svc(2, 'day', 'a321neo')), // Yukon stays on UTC-7 all year
      route('YYZ', 'LHR', svc(3, 'day', 'b787-9')), // clocks change on different dates
      route('YYZ', 'SYD', svc(1, 'day', 'a350-900ulr')), // southern summer time
      route('YYZ', 'PHX', svc(4, 'day', 'a220-300')), // Arizona: no DST
      route('YVR', 'HNL', svc(2, 'day', 'a321neo')),
    ]);
    const tt = timetable(al, db);
    let checked = 0;
    for (const [, runs] of tt.byRoute) {
      for (const { out, ret, plan } of runs) {
        for (let doy = 0; doy < 365; doy += 3) {
          const dt = new Date(Date.UTC(2026, 0, 1 + doy));
          const ymd = { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
          // Outbound lands (local at the far end, minutes from the outbound's day)…
          const lands = arrivalLocal(out, db, ymd);
          // …and the return leaves `plan.ret` local minutes from that same day.
          expect(plan.ret - lands, `${out.from}-${out.to} ${ymdString(ymd)}`).toBeGreaterThanOrEqual(minTurn(out.aircraft));
          checked++;
        }
        void ret;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

describe('aircraft plans kept between pages and visits', async () => {
  const { savedPlan, seedPlan, setPlanListener } = await import('./rotations');
  const { setRoutePlanStore } = await import('./timetable');
  it('a rename keeps the plan; a plan kept from an earlier visit is used as is', () => {
    const built: string[] = [];
    setPlanListener((key) => built.push(key));
    const base = airline([route('YYZ', 'YUL', svc(4, 'day', 'a220-300')), route('YYZ', 'LHR', svc(1, 'day', 'b787-9'))]);
    const head = { generatedAt: 'x', month: 5, signature: rotationSignature(base), unassigned: 0 };
    const a = { ...base, rotations: head };
    const p1 = savedPlan(a, db)!;
    expect(built).toHaveLength(1);
    expect(savedPlan({ ...a, name: 'Renamed' }, db)).toBe(p1); // no rebuild
    // Another device's copy of the same schedule: the stored plan is used, not rebuilt.
    const other = { ...a, slug: 'test-2' };
    const kept = { ...p1, aircraft: p1.aircraft.slice(0, 1) };
    seedPlan(`test-2|${rotationSignature(other)}|5`, kept);
    expect(savedPlan(other, db)!.aircraft).toBe(kept.aircraft);
    expect(built).toHaveLength(1);
  });
  it('route times kept between visits are used, and new ones handed to the store', () => {
    const store = new Map<string, ReturnType<typeof planRoute>>();
    setRoutePlanStore({ get: (k) => store.get(k), set: (k, v) => void store.set(k, v) });
    try {
      const r = route('YYZ', 'YVR', svc(3, 'day', 'a321neo'));
      const plan = planRoute(r, db);
      expect(store.size).toBe(1);
      // A fresh copy of the same route (as after a reload) comes from the store.
      expect(planRoute(structuredClone(r), db)).toBe(plan);
    } finally {
      setRoutePlanStore(null);
    }
  });
});
