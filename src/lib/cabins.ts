// Cabin layouts: each aircraft type can have a regular and a premium-heavy
// layout (business / premium economy / economy seats). Routes are regular
// unless set to premium heavy; a premium-heavy route flies the premium-heavy
// layout of its aircraft, or the regular one if the type has none. Aircraft
// in different layouts are separate fleets: they don't swap routes.

import { aircraftById } from './aircraft';
import type { Airline, Cabin, CabinKind, Route } from './types';

export const CABIN_LABEL: Record<CabinKind, string> = { regular: 'Regular', premium: 'Premium heavy' };

export const cabinTotal = (c: Cabin) => (c.j || 0) + (c.w || 0) + (c.y || 0);

/** The layout an aircraft flies on a route. */
export function cabinOn(airline: Airline, aircraft: string, route: Route): { kind: CabinKind; cabin?: Cabin } {
  const own = airline.cabins?.[aircraft];
  if (route.cabin === 'premium' && own?.premium && cabinTotal(own.premium) > 0) return { kind: 'premium', cabin: own.premium };
  return { kind: 'regular', cabin: own?.regular && cabinTotal(own.regular) > 0 ? own.regular : undefined };
}

/** Seats an aircraft has on a route: its layout, or the catalogue figure without one. */
export function seatsOn(airline: Airline, aircraft: string, route: Route): number {
  const { cabin } = cabinOn(airline, aircraft, route);
  return cabin ? cabinTotal(cabin) : aircraftById(aircraft)?.seats || 0;
}

/** Aircraft that can swap with each other: same type, same layout. */
export function fleetKey(airline: Airline, aircraft: string, route: Route): string {
  return cabinOn(airline, aircraft, route).kind === 'premium' ? `${aircraft}|premium` : aircraft;
}

export function parseFleetKey(key: string): { type: string; kind: CabinKind } {
  const [type, p] = key.split('|');
  return { type, kind: p === 'premium' ? 'premium' : 'regular' };
}

export const cabinText = (c: Cabin) => [c.j ? `J${c.j}` : '', c.w ? `W${c.w}` : '', c.y ? `Y${c.y}` : ''].filter(Boolean).join(' ');
