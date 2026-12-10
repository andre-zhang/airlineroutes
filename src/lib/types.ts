export type Per = 'day' | 'week';

export interface Service {
  count: number;
  per: Per;
  /** Aircraft id per run; length === count. '' means unassigned. */
  runs: string[];
}

export interface Supplement extends Service {
  id: string;
  seasonId: string;
}

export interface Route {
  id: string;
  from: string;
  to: string;
  base: Service;
  supplements: Supplement[];
  notes?: string;
}

export interface Season {
  id: string;
  name: string;
  months: number[]; // 1-12
}

export type Units = 'km' | 'mi' | 'nm';

export interface Airline {
  slug: string;
  name: string;
  iata: string;
  icao: string;
  callsign: string;
  country: string;
  headquarters: string;
  hubs: string[];
  color: string;
  units: Units;
  fleet: string[];
  seasons: Season[];
  routes: Route[];
  createdAt?: string;
  updatedAt?: string;
}

export interface AirlineSummary {
  slug: string;
  name: string;
  iata: string;
  color: string;
  routes: number;
  updatedAt: string;
}
