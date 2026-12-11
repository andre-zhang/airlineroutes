import type { Units } from './types';

const R_KM = 6371.0088;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial great-circle bearing, degrees 0-360. */
export function bearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const FACTOR: Record<Units, number> = { km: 1, mi: 0.621371, nm: 0.539957 };

export function convert(km: number, units: Units): number {
  return km * FACTOR[units];
}

const intFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export function formatDistance(km: number, units: Units): string {
  return `${intFormat.format(Math.round(convert(km, units)))} ${units}`;
}

export const DEFAULT_CRUISE_KMH = 840;

/**
 * Rough scheduled block time in minutes: cruise leg at ~92% of cruise speed
 * (climb/descent and routing), plus fixed taxi/climb overhead.
 */
export function blockMinutes(km: number, cruiseKmh: number = DEFAULT_CRUISE_KMH): number {
  if (!(km > 0)) return 0;
  const overhead = cruiseKmh < 700 ? 20 : 30;
  const routing = 1.04; // real tracks are longer than the great circle
  return Math.round(((km * routing) / (cruiseKmh * 0.92)) * 60 + overhead);
}

export function formatDuration(minutes: number): string {
  if (!(minutes > 0)) return '–';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

export type Haul = 'short' | 'medium' | 'long' | 'ultra';
export function haul(km: number): Haul {
  if (km < 1500) return 'short';
  if (km < 4000) return 'medium';
  if (km < 12000) return 'long';
  return 'ultra';
}
export const HAUL_LABEL: Record<Haul, string> = {
  short: 'Short haul (< 1,500 km)',
  medium: 'Medium haul (1,500–4,000 km)',
  long: 'Long haul (4,000–12,000 km)',
  ultra: 'Ultra long haul (12,000+ km)',
};
