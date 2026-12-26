import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildDb, searchAirports } from './airports';
import { AIRCRAFT } from './aircraft';
import { blockMinutes, distanceKm, formatDuration, convert, haul } from './geo';
import {
  resizeService, makeService, weeklyFlights, weeklySeats, formatMonths, servicesFor,
  clearAircraft, countAircraftUse, routeStats, newRoute, clampCount, countSeasonUse,
} from './schedule';
import type { Airline } from './types';

const db = buildDb(JSON.parse(readFileSync('public/airports.json', 'utf8')));

describe('airport data', () => {
  it('has the major airports with coordinates', () => {
    expect(db.list.length).toBeGreaterThan(4000);
    for (const c of ['LHR', 'JFK', 'HND', 'SYD', 'DXB', 'SIN', 'GRU', 'JNB', 'YVR', 'PKX', 'AKL']) {
      const a = db.byCode.get(c)!;
      expect(a, c).toBeTruthy();
      expect(Math.abs(a.lat)).toBeLessThanOrEqual(90);
      expect(Math.abs(a.lon)).toBeLessThanOrEqual(180);
    }
  });
  it('has unique codes', () => {
    expect(db.byCode.size).toBe(db.list.length);
  });
});

describe('searchAirports', () => {
  const top = (q: string) => searchAirports(db, q)[0]?.iata;
  it('finds by IATA code', () => {
    expect(top('lhr')).toBe('LHR');
    expect(top('JFK')).toBe('JFK');
    expect(top('  sfo ')).toBe('SFO');
  });
  it('finds by city', () => {
    const london = searchAirports(db, 'london').map((a) => a.iata);
    expect(london).toContain('LHR');
    expect(london).toContain('LGW');
    expect(london.slice(0, 2)).toContain('LHR');
    expect(top('tokyo')).toMatch(/HND|NRT/);
  });
  it('finds by airport name', () => {
    expect(top('heathrow')).toBe('LHR');
    expect(top('changi')).toBe('SIN');
    expect(top('kennedy')).toBe('JFK');
  });
  it('accepts combinations', () => {
    expect(top('london gatwick')).toBe('LGW');
    expect(top('new york lga')).toBe('LGA');
    expect(top('paris cdg')).toBe('CDG');
    expect(top('tokyo narita')).toBe('NRT');
    expect(top('São Paulo')).toBe('GRU');
    expect(top('sao paulo congonhas')).toBe('CGH');
    expect(top('chicago ohare')).toBe('ORD');
    expect(top("o'hare")).toBe('ORD');
  });
  it('returns nothing for empty or junk input', () => {
    expect(searchAirports(db, '')).toEqual([]);
    expect(searchAirports(db, '   ')).toEqual([]);
    expect(searchAirports(db, 'zzzzqqq')).toEqual([]);
    expect(searchAirports(db, '(((')).toEqual([]);
    expect(() => searchAirports(db, '.*+?[')).not.toThrow();
  });
});

describe('geo', () => {
  it('computes great circle distances', () => {
    const lhr = db.byCode.get('LHR')!;
    const jfk = db.byCode.get('JFK')!;
    const d = distanceKm(lhr.lat, lhr.lon, jfk.lat, jfk.lon);
    expect(d).toBeGreaterThan(5500);
    expect(d).toBeLessThan(5600);
    expect(distanceKm(0, 0, 0, 0)).toBe(0);
    // antipodal-ish doesn't NaN
    expect(distanceKm(0, 0, 0, 180)).toBeCloseTo(Math.PI * 6371.0088, 0);
  });
  it('estimates plausible block times', () => {
    // LHR-JFK is scheduled ~7h-8h westbound; we expect roughly 7h
    const m = blockMinutes(5555, 892);
    expect(m).toBeGreaterThan(6 * 60 + 30);
    expect(m).toBeLessThan(8 * 60);
    expect(blockMinutes(0)).toBe(0);
    expect(formatDuration(425)).toBe('7h 05m');
    expect(formatDuration(45)).toBe('45m');
    expect(formatDuration(0)).toBe('–');
  });
  it('converts units', () => {
    expect(convert(1000, 'mi')).toBeCloseTo(621.371, 2);
    expect(convert(1000, 'nm')).toBeCloseTo(539.957, 2);
    expect(haul(800)).toBe('short');
    expect(haul(3000)).toBe('medium');
    expect(haul(9000)).toBe('long');
    expect(haul(15000)).toBe('ultra');
  });
});

describe('aircraft', () => {
  it('covers the requested manufacturers', () => {
    const m = new Set(AIRCRAFT.map((a) => a.manufacturer));
    for (const x of ['Boeing', 'Airbus', 'Embraer', 'COMAC', 'Mitsubishi', 'De Havilland Canada']) expect(m.has(x)).toBe(true);
    expect(new Set(AIRCRAFT.map((a) => a.id)).size).toBe(AIRCRAFT.length);
  });
});

describe('services', () => {
  it('resizes keeping assignments', () => {
    let s = makeService(2, 'day', 'a320');
    s = { ...s, runs: ['a320', 'a321'] };
    const bigger = resizeService(s, 4);
    expect(bigger.runs).toEqual(['a320', 'a321', 'a321', 'a321']);
    expect(bigger.count).toBe(4);
    const smaller = resizeService(bigger, 1);
    expect(smaller.runs).toEqual(['a320']);
    expect(resizeService(s, 0).count).toBe(1);
    expect(resizeService(s, NaN).count).toBe(1);
    expect(resizeService(s, 1000).count).toBe(99);
    expect(clampCount(2.6)).toBe(3);
  });
  it('computes weekly flights and seats', () => {
    expect(weeklyFlights(makeService(3, 'day'))).toBe(21);
    expect(weeklyFlights(makeService(5, 'week'))).toBe(5);
    expect(weeklySeats(makeService(2, 'day', 'a320'))).toBe(2 * 150 * 7);
    expect(weeklySeats(makeService(2, 'week', ''))).toBe(0);
  });
});

describe('seasons', () => {
  it('formats month ranges including wrap-around', () => {
    expect(formatMonths([6, 7, 8])).toBe('Jun–Aug');
    expect(formatMonths([12, 1])).toBe('Dec–Jan');
    expect(formatMonths([1, 2, 3, 12])).toBe('Dec–Mar');
    expect(formatMonths([1, 3, 5])).toBe('Jan, Mar, May');
    expect(formatMonths([])).toBe('—');
    expect(formatMonths([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])).toBe('All year');
    expect(formatMonths([11, 12, 1, 2, 6])).toBe('Jun, Nov–Feb');
  });
  it('includes supplements only in active months', () => {
    const r = newRoute('LHR', 'JFK', makeService(1, 'day', 'a350-900'));
    r.supplements.push({ id: 's', seasonId: 'summer', ...makeService(1, 'day', 'a350-900') });
    const seasons = [{ id: 'summer', name: 'Summer', months: [6, 7, 8] }];
    expect(servicesFor(r, seasons, 7)).toHaveLength(2);
    expect(servicesFor(r, seasons, 1)).toHaveLength(1);
    expect(servicesFor(r, seasons, 0)).toHaveLength(1);
    expect(servicesFor(r, [], 7)).toHaveLength(1);
  });
});

describe('route stats', () => {
  it('flags aircraft that lack range', () => {
    const r = newRoute('LHR', 'SIN', makeService(2, 'day', 'a320'));
    const st = routeStats(r, db)!;
    expect(st.km).toBeGreaterThan(10000);
    expect(st.outOfRange.map((a) => a.id)).toEqual(['a320']);
    expect(routeStats(newRoute('XXX', 'LHR', makeService(1, 'day')), db)).toBeNull();
  });
});

describe('fleet bookkeeping', () => {
  const airline = (): Airline => ({
    slug: 'x', name: 'X', iata: '', icao: '', callsign: '', country: '', headquarters: '', hubs: [], color: '#000',
    units: 'km', fleet: ['a320', 'a321'], seasons: [{ id: 'summer', name: 'S', months: [7] }],
    routes: [
      { ...newRoute('LHR', 'CDG', { count: 2, per: 'day', runs: ['a320', 'a321'] }),
        supplements: [{ id: 'q', seasonId: 'summer', count: 1, per: 'day', runs: ['a320'] }] },
    ],
  });
  it('counts and clears aircraft usage', () => {
    const a = airline();
    expect(countAircraftUse(a, 'a320')).toBe(2);
    const { airline: b, cleared } = clearAircraft(a, 'a320');
    expect(cleared).toBe(2);
    expect(b.routes[0].base.runs).toEqual(['', 'a321']);
    expect(b.routes[0].supplements[0].runs).toEqual(['']);
    expect(a.routes[0].base.runs).toEqual(['a320', 'a321']); // not mutated
    expect(countSeasonUse(a, 'summer')).toBe(1);
  });
});

describe('two-way routes', () => {
  it('treats A-B and B-A as the same route', async () => {
    const { routeKey, dedupeRoutes } = await import('./schedule');
    expect(routeKey('LHR', 'JFK')).toBe(routeKey('JFK', 'LHR'));
    const a = newRoute('LHR', 'JFK', makeService(2, 'day', 'a320'));
    const b = newRoute('JFK', 'LHR', makeService(1, 'day', 'a320'));
    const c = newRoute('LHR', 'CDG', makeService(1, 'day', 'a320'));
    expect(dedupeRoutes([a, b, c])).toEqual([a, c]);
    const routes = [a, c];
    expect(dedupeRoutes(routes)).toEqual(routes);
  });
});

describe('table sorting', () => {
  it('sorts text naturally, numbers numerically, empties last, and keeps ties in order', async () => {
    const { sortRows } = await import('./useSort');
    const rows = [{ k: 'B10', n: 3 }, { k: 'b2', n: undefined }, { k: '', n: 1 }, { k: 'A1', n: 3 }];
    expect(sortRows(rows, (r) => r.k, 1).map((r) => r.k)).toEqual(['A1', 'b2', 'B10', '']);
    expect(sortRows(rows, (r) => r.k, -1).map((r) => r.k)).toEqual(['B10', 'b2', 'A1', '']);
    expect(sortRows(rows, (r) => r.n, 1).map((r) => r.k)).toEqual(['', 'B10', 'A1', 'b2']);
    expect(sortRows(rows, (r) => r.n, -1).map((r) => r.k)).toEqual(['B10', 'A1', '', 'b2']);
    expect(rows[0].k).toBe('B10'); // input untouched
  });
});

describe('save diffs', () => {
  it('sends only changed fields and routes', async () => {
    const { diffAirline } = await import('./sync');
    const r1 = { id: 'a', from: 'YYZ', to: 'YUL', base: { count: 1, per: 'day' as const, runs: ['a320neo'] }, supplements: [] };
    const r2 = { ...r1, id: 'b', to: 'YOW' };
    const base = { slug: 's', name: 'N', iata: '', icao: '', callsign: '', country: '', headquarters: '', hubs: [], color: '#000', units: 'km' as const, fleet: [], seasons: [], routes: [r1, r2], retime: {} };
    expect(diffAirline(base, base, 3)).toBeNull();
    expect(diffAirline(base, { ...base, routes: [...base.routes] }, 3)).toBeNull(); // same routes, new array
    const r1b = { ...r1, base: { ...r1.base, count: 2 } };
    const { retime: _r, ...noRetime } = base;
    const d = diffAirline(base, { ...noRetime, name: 'M', routes: [r1b, { ...r2, id: 'c' }] }, 3)!;
    expect(d.base).toBe(3);
    expect(d.set).toEqual({ name: 'M', retime: null });
    expect(d.routes!.upsert.map((r) => r.id)).toEqual(['a', 'c']);
    expect(d.routes!.remove).toEqual(['b']);
    expect(d.routes!.order).toEqual(['a', 'c']);
  });
});

describe('metros', async () => {
  const { metro, metroOf, servedMetros } = await import('./metros');
  it('groups airports under a city code that is not itself an airport', () => {
    expect(metro('NYC', db)?.airports).toEqual(['JFK', 'EWR', 'LGA']);
    expect(metro('JFK', db)).toBeNull();
    expect(metroOf('LGW', db)?.code).toBe('LON');
    expect(metroOf('YVR', db)).toBeNull();
  });
  it('lists a metro once two of its airports are served, each route once', () => {
    const r = (id: string, from: string, to: string) => ({ id, from, to }) as never;
    const routes = [r('a', 'JFK', 'LHR'), r('b', 'LGA', 'ORD'), r('c', 'JFK', 'LGA')];
    const served = new Map<string, never[]>();
    for (const x of routes) for (const c of [(x as { from: string }).from, (x as { to: string }).to]) served.set(c, [...(served.get(c) || []), x]);
    const got = servedMetros(db, served);
    expect(got.map((g) => g.metro.code)).toEqual(['NYC']);
    expect(got[0].routes.map((x) => (x as { id: string }).id).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('made-up metro codes', async () => {
  const { metro, metroOf } = await import('./metros');
  it('groups cities whose real code is an airport', () => {
    expect(metro('SHG', db)?.airports).toEqual(['PVG', 'SHA']);
    expect(metroOf('SHA', db)?.code).toBe('SHG');
    expect(metro('SHA', db)).toBeNull();
  });
});

describe('weekly time-zone offsets', async () => {
  const { tzOffset, weeklyOffsets } = await import('./time');
  it('match reading every week, for every zone in the airport list', () => {
    const data = JSON.parse(readFileSync('public/airports.json', 'utf8'));
    const zones = [...new Set<string>(data.airports.map((a: unknown[]) => (a[9] as string) || 'UTC'))];
    for (const y of [2026, 2027]) {
      for (const tz of zones) {
        const exact = Array.from({ length: 53 }, (_, w) => tzOffset(tz, Date.UTC(y, 0, 1 + w * 7, 12)));
        expect(weeklyOffsets(tz, y), tz).toEqual(exact);
      }
    }
  });
});

describe('departure board languages', async () => {
  const { airportLang, LANGS, ENGLISH } = await import('./boardLangs');
  it('picks one language per place, English where that is the language', () => {
    expect(airportLang('YYZ', 'CA')).toBe('');
    expect(airportLang('YUL', 'CA')).toBe('fr');
    expect(airportLang('LHR', 'GB')).toBe('');
    expect(airportLang('NRT', 'JP')).toBe('ja');
    expect(airportLang('TPE', 'TW')).toBe('zh-Hant');
    expect(airportLang('PEK', 'CN')).toBe('zh');
    expect(airportLang('GVA', 'CH')).toBe('fr');
    expect(airportLang('ZRH', 'CH')).toBe('de');
    expect(airportLang('DEL', 'IN')).toBe('hi');
    expect(airportLang('MEX', 'MX')).toBe('es');
  });
  it('has every board word in every language', () => {
    for (const [l, w] of Object.entries(LANGS)) {
      for (const k of Object.keys(ENGLISH)) expect((w as unknown as Record<string, string>)[k], `${l} ${k}`).toBeTruthy();
    }
  });
  it('city names exist for big cities in the local language', () => {
    const { names } = JSON.parse(readFileSync('public/board-names.json', 'utf8'));
    expect(names.HND.ja).toBe('東京');
    expect(names.LHR.ja).toBe('ロンドン');
    expect(names.YUL.fr).toBe('Montréal');
    expect(names.SVO.ru).toBe('Москва');
    expect(names.YYC.ja).toBe('カルガリー');
    expect(names.YUL.zh).toBe('蒙特利尔');
    expect(names.LXA.zh).toBe('拉萨');
  });
});
