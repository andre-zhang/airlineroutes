// The route filters shared by the network view and the Routes tab.

import { useMemo } from 'react';
import type { AirportDb } from '../lib/airports';
import { aircraftLabel } from '../lib/aircraft';
import { convert, distanceKm, haul, HAUL_LABEL, type Haul } from '../lib/geo';
import { MONTHS, servicesFor, weeklySeats } from '../lib/schedule';
import type { Airline, Route } from '../lib/types';
import { metro, servedMetros } from '../lib/metros';

const HAULS: Haul[] = ['short', 'medium', 'long', 'ultra'];

export interface Filters {
  month: number;
  /** Airports or metro codes (NYC): a route matches when either end is one. */
  places: string[];
  countries: string[];
  aircraft: string[];
  hauls: Haul[];
  minDist: string;
  maxDist: string;
  /** Only routes flown with the premium-heavy cabin. */
  premium?: boolean;
  /** Text search: codes, cities, airport names, countries, aircraft. */
  q: string;
  /** Seats a week each way, in the period. */
  minSeats: string;
  maxSeats: string;
}

export const EMPTY_FILTERS: Filters = { month: 0, places: [], countries: [], aircraft: [], hauls: [], minDist: '', maxDist: '', premium: false, q: '', minSeats: '', maxSeats: '' };

export const filterCount = (f: Filters) =>
  f.places.length + f.countries.length + f.aircraft.length + f.hauls.length + (f.month ? 1 : 0) + (f.minDist || f.maxDist ? 1 : 0) + (f.premium ? 1 : 0) +
  (f.q.trim() ? 1 : 0) + (f.minSeats || f.maxSeats ? 1 : 0);

/** Filters saved before a field was added (or renamed) get its empty value. */
export const withDefaults = (f: Partial<Filters> | undefined): Filters => ({ ...EMPTY_FILTERS, ...(f || {}) });

/** A city clicked on the map: added to the Cities filter, or taken off it. */
export const togglePlace = (f: Filters, code: string): Filters => ({
  ...f,
  places: f.places.includes(code) ? f.places.filter((c) => c !== code) : [...f.places, code],
});

/** Adds a city to the Cities filter (for saves from before clicks went there). */
export const withPlace = (f: Filters, code: string | null | undefined): Filters => (code && !f.places.includes(code) ? { ...f, places: [...f.places, code] } : f);

/** The one airport picked, if that is all the Cities filter holds: the map shows its routes. */
export const singleAirport = (f: Filters, db: AirportDb): string | null => (f.places.length === 1 && db.byCode.has(f.places[0]) ? f.places[0] : null);

/** The airports picked, with a metro standing for each of its airports. */
export function placeAirports(f: Filters, db: AirportDb): string[] {
  return f.places.flatMap((c) => metro(c, db)?.airports || [c]);
}

/** Whether a route passes the filters. A place or a country matches either end. */
export function matchesFilters(route: Route, f: Filters, airline: Airline, db: AirportDb): boolean {
  const a = db.byCode.get(route.from);
  const b = db.byCode.get(route.to);
  if (!a || !b) return false;
  if (f.places.length) {
    const at = placeAirports(f, db);
    if (!at.includes(route.from) && !at.includes(route.to)) return false;
  }
  if (f.countries.length && !f.countries.includes(a.country) && !f.countries.includes(b.country)) return false;
  if (f.premium && route.cabin !== 'premium') return false;
  const km = distanceKm(a.lat, a.lon, b.lat, b.lon);
  if (f.hauls.length && !f.hauls.includes(haul(km))) return false;
  const d = convert(km, airline.units);
  const min = parseFloat(f.minDist);
  const max = parseFloat(f.maxDist);
  if (Number.isFinite(min) && d < min) return false;
  if (Number.isFinite(max) && d > max) return false;
  const services = servicesFor(route, airline.seasons, f.month);
  if (f.aircraft.length && !services.some((s) => s.runs.some((id) => f.aircraft.includes(id)))) return false;
  const minS = parseFloat(f.minSeats);
  const maxS = parseFloat(f.maxSeats);
  if (Number.isFinite(minS) || Number.isFinite(maxS)) {
    const seats = services.reduce((n, s) => n + weeklySeats(s, airline, route), 0);
    if (seats < minS || seats > maxS) return false;
  }
  const q = f.q.trim().toLowerCase();
  if (q) {
    const ids = new Set([...route.base.runs, ...route.supplements.flatMap((s) => s.runs)]);
    const hay = `${route.from} ${route.to} ${a.city} ${b.city} ${a.name} ${b.name} ${a.countryName} ${b.countryName} ${[...ids].map(aircraftLabel).join(' ')}`.toLowerCase();
    if (!q.split(/\s+/).every((t) => hay.includes(t))) return false;
  }
  return true;
}

export function FilterFields({ f, onChange, airline, db }: { f: Filters; onChange: (f: Filters) => void; airline: Airline; db: AirportDb }) {
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => onChange({ ...f, [k]: v });
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const airports = useMemo(() => [...new Set(airline.routes.flatMap((r) => [r.from, r.to]))].sort(), [airline.routes]);
  const countries = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of airports) {
      const a = db.byCode.get(c);
      if (a) m.set(a.country, a.countryName);
    }
    return [...m.entries()].sort((x, y) => x[1].localeCompare(y[1]));
  }, [airports, db]);
  const aircraft = useMemo(() => {
    const s = new Set<string>();
    for (const r of airline.routes) for (const sv of [r.base, ...r.supplements]) for (const id of sv.runs) if (id) s.add(id);
    return [...s].sort((a, b) => aircraftLabel(a).localeCompare(aircraftLabel(b)));
  }, [airline.routes]);

  // Cities: a metro (all its airports) as well as each airport on its own.
  const places = useMemo(() => {
    const served = new Map<string, Route[]>();
    for (const r of airline.routes) for (const c of [r.from, r.to]) served.set(c, [...(served.get(c) || []), r]);
    return [...servedMetros(db, served).map((m) => m.metro.code), ...airports].sort();
  }, [airline.routes, airports, db]);
  const apName = (c: string) => {
    const m = metro(c, db);
    if (m) return `${c} ${m.city} (all airports)`;
    return `${c} ${db.byCode.get(c)?.city || db.byCode.get(c)?.name || ''}`;
  };
  const countryName = new Map(countries);

  return (
    <>
      <label>
        Search
        <input type="search" placeholder="Code, city, country, aircraft" value={f.q} onChange={(e) => set('q', e.target.value)} aria-label="Search routes" />
      </label>

      <label>
        Period
        <select value={f.month} onChange={(e) => set('month', Number(e.target.value))} aria-label="Period">
          <option value={0}>Year-round</option>
          {MONTHS.map((m, i) => (
            <option key={m} value={i + 1}>
              {m}
            </option>
          ))}
        </select>
      </label>

      <PickList label="Cities" options={places} value={f.places} name={(c) => c} optionName={apName} mono onChange={(v) => set('places', v)} />
      <PickList
        label="Country"
        options={countries.map(([c]) => c)}
        value={f.countries}
        name={(c) => countryName.get(c) || c}
        optionName={(c) => countryName.get(c) || c}
        onChange={(v) => set('countries', v)}
      />

      {aircraft.length > 0 && (
        <fieldset>
          <legend>Aircraft</legend>
          {aircraft.map((id) => (
            <label key={id} className="inline">
              <input type="checkbox" checked={f.aircraft.includes(id)} onChange={() => set('aircraft', toggle(f.aircraft, id))} /> {aircraftLabel(id)}
            </label>
          ))}
        </fieldset>
      )}

      <fieldset>
        <legend>Cabin</legend>
        <label className="inline">
          <input type="checkbox" checked={!!f.premium} onChange={(e) => set('premium', e.target.checked)} /> Premium heavy only
        </label>
      </fieldset>

      <fieldset>
        <legend>Length</legend>
        {HAULS.map((h) => (
          <label key={h} className="inline">
            <input type="checkbox" checked={f.hauls.includes(h)} onChange={() => set('hauls', toggle(f.hauls, h))} /> {HAUL_LABEL[h]}
          </label>
        ))}
        <div className="range">
          <input type="number" min={0} placeholder="Min" value={f.minDist} onChange={(e) => set('minDist', e.target.value)} aria-label="Minimum distance" />
          <span>–</span>
          <input type="number" min={0} placeholder="Max" value={f.maxDist} onChange={(e) => set('maxDist', e.target.value)} aria-label="Maximum distance" />
          <span className="muted">{airline.units}</span>
        </div>
      </fieldset>

      <fieldset>
        <legend>Seats a week, each way</legend>
        <div className="range">
          <input type="number" min={0} placeholder="Min" value={f.minSeats} onChange={(e) => set('minSeats', e.target.value)} aria-label="Minimum seats" />
          <span>–</span>
          <input type="number" min={0} placeholder="Max" value={f.maxSeats} onChange={(e) => set('maxSeats', e.target.value)} aria-label="Maximum seats" />
        </div>
      </fieldset>

      {filterCount(f) > 0 && (
        <button className="link" onClick={() => onChange(EMPTY_FILTERS)}>
          Clear filters
        </button>
      )}
    </>
  );
}

export function PickList({
  label,
  options,
  value,
  name,
  optionName,
  mono,
  onChange,
}: {
  label: string;
  options: string[];
  value: string[];
  name: (v: string) => string;
  optionName: (v: string) => string;
  mono?: boolean;
  onChange: (v: string[]) => void;
}) {
  const left = options.filter((o) => !value.includes(o));
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="chips">
        {value.map((c) => (
          <span key={c} className="chip">
            <span className={mono ? 'mono' : ''}>{name(c)}</span>
            <button className="link" aria-label={`Remove ${label} ${name(c)}`} onClick={() => onChange(value.filter((x) => x !== c))}>
              ×
            </button>
          </span>
        ))}
      </div>
      <select value="" aria-label={`Add ${label.toLowerCase()}`} onChange={(e) => e.target.value && onChange([...value, e.target.value])} disabled={!left.length}>
        <option value="">{value.length ? 'Add another…' : 'Any'}</option>
        {left.map((o) => (
          <option key={o} value={o}>
            {optionName(o)}
          </option>
        ))}
      </select>
    </fieldset>
  );
}

/** The orders offered in the phone filters sheet. `dir` is the usual first direction. */
export type SortChoice = 'cities' | 'route' | 'added' | 'distance' | 'block' | 'weekly' | 'seats';
const SORT_CHOICES: { key: SortChoice; label: string; dir: 1 | -1; dirs: [string, string] }[] = [
  { key: 'cities', label: 'Airport name', dir: 1, dirs: ['A–Z', 'Z–A'] },
  { key: 'route', label: 'Airport code', dir: 1, dirs: ['A–Z', 'Z–A'] },
  { key: 'added', label: 'Date added', dir: -1, dirs: ['Oldest first', 'Newest first'] },
  { key: 'distance', label: 'Distance', dir: -1, dirs: ['Shortest first', 'Longest first'] },
  { key: 'block', label: 'Flight time', dir: -1, dirs: ['Shortest first', 'Longest first'] },
  { key: 'weekly', label: 'Daily trips', dir: -1, dirs: ['Fewest first', 'Most first'] },
  { key: 'seats', label: 'Daily seats', dir: -1, dirs: ['Fewest first', 'Most first'] },
];

export type SortOption<K extends string> = { key: K; label: string; dir: 1 | -1; dirs: [string, string] };

/** Sort by one of the choices, and which way round. */
export function SortField<K extends string = SortChoice>({
  sort,
  onChange,
  choices = SORT_CHOICES as unknown as SortOption<K>[],
}: {
  sort: { key: string; dir: 1 | -1 };
  onChange: (s: { key: K; dir: 1 | -1 }) => void;
  choices?: SortOption<K>[];
}) {
  const SORT_CHOICES = choices;
  const cur = SORT_CHOICES.find((c) => c.key === sort.key);
  return (
    <fieldset className="sort-field">
      <legend>Sort by</legend>
      <select aria-label="Sort by" value={cur?.key ?? ''} onChange={(e) => { const c = SORT_CHOICES.find((x) => x.key === e.target.value)!; onChange({ key: c.key, dir: c.dir }); }}>
        {!cur && <option value="">—</option>}
        {SORT_CHOICES.map((c) => (
          <option key={c.key} value={c.key}>
            {c.label}
          </option>
        ))}
      </select>
      {cur && (
        <span className="seg" role="group" aria-label="Order">
          {([1, -1] as const).map((d) => (
            <button key={d} type="button" className={sort.dir === d ? 'on' : ''} aria-pressed={sort.dir === d} onClick={() => onChange({ key: cur.key, dir: d })}>
              {cur.dirs[d === 1 ? 0 : 1]}
            </button>
          ))}
        </span>
      )}
    </fieldset>
  );
}
