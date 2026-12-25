// Time zone helpers. Times are kept as minutes after local midnight.

const fmtCache = new Map<string, Intl.DateTimeFormat>();
const offCache = new Map<string, Map<number, number>>();

function formatter(tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
      });
    } catch {
      f = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
    }
    fmtCache.set(tz, f);
  }
  return f;
}

/** Minutes east of UTC for a time zone at a UTC instant (ms). */
export function tzOffset(tz: string, utcMs: number): number {
  const hour = Math.floor(utcMs / 3_600_000);
  let byHour = offCache.get(tz);
  if (!byHour) offCache.set(tz, (byHour = new Map()));
  const hit = byHour.get(hour);
  if (hit !== undefined) return hit;
  const parts = formatter(tz).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'));
  const off = Math.round((asUtc - Math.floor(utcMs / 60_000) * 60_000) / 60_000);
  byHour.set(hour, off);
  return off;
}

const weekCache = new Map<string, number[]>();
/**
 * A time zone's offset at noon UTC on each of the 53 weekly dates from 1 Jan.
 * Read every other week; a week between two equal readings takes their value
 * (no zone changes its clocks and back within a fortnight).
 */
export function weeklyOffsets(tz: string, year: number): number[] {
  const key = `${tz}|${year}`;
  let out = weekCache.get(key);
  if (out) return out;
  const at = (w: number) => tzOffset(tz, Date.UTC(year, 0, 1 + w * 7, 12));
  out = new Array<number>(53);
  for (let w = 0; w < 53; w += 2) out[w] = at(w);
  for (let w = 1; w < 53; w += 2) out[w] = out[w - 1] === out[w + 1] ? out[w - 1] : at(w);
  weekCache.set(key, out);
  return out;
}

/** Offset at local noon of a calendar date (y, m 1-12, d). */
export function offsetOnDate(tz: string, y: number, m: number, d: number): number {
  return tzOffset(tz, Date.UTC(y, m - 1, d, 12));
}

export const mod = (n: number, m: number) => ((n % m) + m) % m;

export function hhmm(min: number): string {
  const t = mod(Math.round(min), 1440);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

export function parseHhmm(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}

/** "+1", "-1" or "" for a minute count relative to the day it was measured from. */
export function dayShift(min: number): string {
  const d = Math.floor(min / 1440);
  return d === 0 ? '' : d > 0 ? `+${d}` : `${d}`;
}

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Monday = 0. */
export function weekday(y: number, m: number, d: number): number {
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export interface YMD {
  y: number;
  m: number;
  d: number;
}

export function todayYmd(): YMD {
  const n = new Date();
  return { y: n.getFullYear(), m: n.getMonth() + 1, d: n.getDate() };
}

export function ymdString({ y, m, d }: YMD): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseYmd(s: string): YMD | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
}

export function addDays({ y, m, d }: YMD, n: number): YMD {
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** Local minute-of-day now in a time zone. */
export function nowIn(tz: string): { ymd: YMD; min: number } {
  const now = Date.now();
  const local = new Date(now + tzOffset(tz, now) * 60000);
  return {
    ymd: { y: local.getUTCFullYear(), m: local.getUTCMonth() + 1, d: local.getUTCDate() },
    min: local.getUTCHours() * 60 + local.getUTCMinutes(),
  };
}

/** Short zone label like "EST" / "GMT+1" at a date. */
export function zoneAbbr(tz: string, ymd: YMD): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(Date.UTC(ymd.y, ymd.m - 1, ymd.d, 12)));
    return parts.find((p) => p.type === 'timeZoneName')?.value || tz;
  } catch {
    return tz;
  }
}

export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatYmd(d: YMD): string {
  return `${DAYS[weekday(d.y, d.m, d.d)]} ${d.d} ${MONTHS_SHORT[d.m - 1]}`;
}

/** A saved-at time, short: "14 Dec, 23:25" (with the year if it isn't this year). */
export function formatStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const year = d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : '';
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}${year}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
