import type { AirportDb } from './airports';
import type { Route } from './types';

/** Metropolitan-area codes: IATA's where it has one that isn't also an airport's code. */
const METROS: Record<string, { city: string; airports: string[] }> = {
  BJS: { city: 'Beijing', airports: ['PEK', 'PKX', 'NAY'] },
  NYC: { city: 'New York', airports: ['JFK', 'EWR', 'LGA'] },
  LON: { city: 'London', airports: ['LHR', 'LGW', 'STN', 'LTN', 'LCY', 'SEN'] },
  PAR: { city: 'Paris', airports: ['CDG', 'ORY', 'BVA'] },
  TYO: { city: 'Tokyo', airports: ['HND', 'NRT'] },
  OSA: { city: 'Osaka', airports: ['KIX', 'ITM', 'UKB'] },
  SEL: { city: 'Seoul', airports: ['ICN', 'GMP'] },
  SPK: { city: 'Sapporo', airports: ['CTS', 'OKD'] },
  MIL: { city: 'Milan', airports: ['MXP', 'LIN', 'BGY'] },
  ROM: { city: 'Rome', airports: ['FCO', 'CIA'] },
  MOW: { city: 'Moscow', airports: ['SVO', 'DME', 'VKO', 'ZIA'] },
  STO: { city: 'Stockholm', airports: ['ARN', 'BMA', 'NYO', 'VST'] },
  BUH: { city: 'Bucharest', airports: ['OTP', 'BBU'] },
  CHI: { city: 'Chicago', airports: ['ORD', 'MDW'] },
  WAS: { city: 'Washington', airports: ['IAD', 'DCA', 'BWI'] },
  DTT: { city: 'Detroit', airports: ['DTW', 'DET'] },
  YTO: { city: 'Toronto', airports: ['YYZ', 'YTZ'] },
  YMQ: { city: 'Montréal', airports: ['YUL', 'YMX', 'YHU'] },
  SAO: { city: 'São Paulo', airports: ['GRU', 'CGH', 'VCP'] },
  RIO: { city: 'Rio de Janeiro', airports: ['GIG', 'SDU'] },
  BUE: { city: 'Buenos Aires', airports: ['EZE', 'AEP'] },
  JKT: { city: 'Jakarta', airports: ['CGK', 'HLP'] },
  REK: { city: 'Reykjavík', airports: ['KEF', 'RKV'] },
  TCI: { city: 'Tenerife', airports: ['TFN', 'TFS'] },
  // These cities' real codes are also an airport's (SHA is Hongqiao), so they get a made-up one.
  SHG: { city: 'Shanghai', airports: ['PVG', 'SHA'] },
  BKG: { city: 'Bangkok', airports: ['BKK', 'DMK'] },
  ISX: { city: 'Istanbul', airports: ['IST', 'SAW'] },
  TPX: { city: 'Taipei', airports: ['TPE', 'TSA'] },
  DBX: { city: 'Dubai', airports: ['DXB', 'DWC'] },
  KUX: { city: 'Kuala Lumpur', airports: ['KUL', 'SZB'] },
  CDX: { city: 'Chengdu', airports: ['TFU', 'CTU'] },
  MXC: { city: 'Mexico City', airports: ['MEX', 'NLU'] },
  HOX: { city: 'Houston', airports: ['IAH', 'HOU'] },
  DFX: { city: 'Dallas', airports: ['DFW', 'DAL'] },
  THX: { city: 'Tehran', airports: ['IKA', 'THR'] },
};

export interface Metro {
  code: string;
  city: string;
  /** Its airports, in the order above (main airport first). */
  airports: string[];
  country: string;
  countryName: string;
  tz: string;
}

export function metro(code: string, db: AirportDb): Metro | null {
  const m = METROS[code];
  if (!m || db.byCode.has(code)) return null;
  const airports = m.airports.filter((c) => db.byCode.has(c));
  if (!airports.length) return null;
  const a = db.byCode.get(airports[0])!;
  return { code, city: m.city, airports, country: a.country, countryName: a.countryName, tz: a.tz };
}

/** Metros where the airline serves at least two of the airports, with their routes (each once). */
export function servedMetros(db: AirportDb, served: Map<string, Route[]>): { metro: Metro; routes: Route[] }[] {
  const out: { metro: Metro; routes: Route[] }[] = [];
  for (const code of Object.keys(METROS)) {
    const m = metro(code, db);
    if (!m || m.airports.filter((c) => served.has(c)).length < 2) continue;
    out.push({ metro: m, routes: metroRoutes(m, served) });
  }
  return out;
}

export function metroRoutes(m: Metro, served: Map<string, Route[]>): Route[] {
  const seen = new Set<string>();
  const out: Route[] = [];
  for (const c of m.airports) for (const r of served.get(c) || []) if (!seen.has(r.id)) (seen.add(r.id), out.push(r));
  return out;
}

/** The metro an airport belongs to, if any. */
export function metroOf(code: string, db: AirportDb): Metro | null {
  for (const k of Object.keys(METROS)) if (METROS[k].airports.includes(code)) return metro(k, db);
  return null;
}
