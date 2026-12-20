export type Per = 'day' | 'week';

export interface Service {
  count: number;
  per: Per;
  /** Aircraft id per run; length === count. '' means unassigned. */
  runs: string[];
  /** Manual schedule edits per run (index-aligned with runs). Missing fields are generated. */
  times?: (RunTime | null)[];
}

/** Times are minutes after local midnight. dep: outbound departure at the route's origin; ret: return departure at the destination; day: weekday (Mon = 0) for weekly flights. */
export interface RunTime {
  dep?: number;
  ret?: number;
  day?: number;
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
  /** Premium heavy: fly each aircraft's premium-heavy layout (regular when absent). */
  cabin?: CabinKind;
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
  /** Older saves also carry the aircraft list; newer ones only the header. */
  rotations?: RotationHead & { aircraft?: RotationAircraft[] };
  /** Optimiser shifts to generated times, minutes: retime[routeId][`${svcKey}|${run}`]. */
  retime?: Retime;
  /** How far Update may move generated departure times, either way, in minutes (default 60). */
  retimeWindow?: number;
  /** Your own names for airports, by code (code and location never change). */
  airportNames?: Record<string, AirportName>;
  /** Cabin layouts by aircraft type. */
  cabins?: Record<string, { regular?: Cabin; premium?: Cabin }>;
  createdAt?: string;
  updatedAt?: string;
  /** Server revision, bumped on every save. */
  rev?: number;
}

export interface AirlineSummary {
  slug: string;
  name: string;
  iata: string;
  color: string;
  routes: number;
  updatedAt: string;
}

export interface RotationAircraft {
  tail: string;
  type: string;
  /** Premium-heavy layout (a separate fleet from the type's regular aircraft). */
  cabin?: CabinKind;
  /** Leg ids `${flightNumber}@${weekday}` in time order over the week. */
  legs: string[];
  /** The flight it is on (or turning round from) as the week starts, if not one of its own. */
  prev?: string;
  blockMinutes: number;
}

/** What Update saves: when, for which month, and the schedule it was made from. */
export interface RotationHead {
  generatedAt: string;
  month: number;
  signature: string;
  unassigned: number;
}

/** A full plan: every aircraft's week. Rebuilt from the schedule when needed, not stored. */
export interface RotationSnapshot extends RotationHead {
  aircraft: RotationAircraft[];
}

/** Optimiser changes per route, keyed `${svcKey}|${run}`: minutes moved, and whether the aircraft stays overnight at the far end. */
export type Retime = Record<string, Record<string, RunShift>>;
export interface RunShift {
  dep?: number;
  ret?: number;
  night?: boolean;
}

export interface AirportName {
  /** Display name shown on boards and across the app (in place of the city). */
  city?: string;
}

export type CabinKind = 'regular' | 'premium';

/** Seats by cabin: business, premium economy, economy. */
export interface Cabin {
  j: number;
  w: number;
  y: number;
}
