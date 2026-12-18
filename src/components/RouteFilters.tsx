// The route filters shared by the network view and the Routes tab.

import { useMemo } from 'react';
import type { AirportDb } from '../lib/airports';
import { aircraftLabel } from '../lib/aircraft';
import { convert, distanceKm, haul, HAUL_LABEL, type Haul } from '../lib/geo';
import { MONTHS, servicesFor } from '../lib/schedule';
import type { Airline, Route } from '../lib/types';

const HAULS: Haul[] = ['short', 'medium', 'long', 'ultra'];

export interface Filters {
  month: number;
  origins: string[];
  dests: string[];
  countries: string[];
  aircraft: string[];
  hauls: Haul[];
  minDist: string;
  maxDist: string;
  /** Only routes flown with the premium-heavy cabin. */
  premium?: boolean;
}

export const EMPTY_FILTERS: Filters = { month: 0, origins: [], dests: [], countries: [], aircraft: [], hauls: [], minDist: '', maxDist: '', premium: false };

export const filterCount = (f: Filters) =>
  f.origins.length + f.dests.length + f.countries.length + f.aircraft.length + f.hauls.length + (f.month ? 1 : 0) + (f.minDist || f.maxDist ? 1 : 0) + (f.premium ? 1 : 0);

/** Whether a route passes the filters. Routes are two-way, so From/To match either direction, and a country either end. */
export function matchesFilters(route: Route, f: Filters, airline: Airline, db: AirportDb): boolean {
  const a = db.byCode.get(route.from);
  const b = db.byCode.get(route.to);
  if (!a || !b) return false;
  const ok = (x: string, y: string) => (!f.origins.length || f.origins.includes(x)) && (!f.dests.length || f.dests.includes(y));
  if (!ok(route.from, route.to) && !ok(route.to, route.from)) return false;
  if (f.countries.length && !f.countries.includes(a.country) && !f.countries.includes(b.country)) return false;
  if (f.premium && route.cabin !== 'premium') return false;
  const km = distanceKm(a.lat, a.lon, b.lat, b.lon);
  if (f.hauls.length && !f.hauls.includes(haul(km))) return false;
  const d = convert(km, airline.units);
  const min = parseFloat(f.minDist);
  const max = parseFloat(f.maxDist);
  if (Number.isFinite(min) && d < min) return false;
  if (Number.isFinite(max) && d > max) return false;
  if (f.aircraft.length && !servicesFor(route, airline.seasons, f.month).some((s) => s.runs.some((id) => f.aircraft.includes(id)))) return false;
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

  const apName = (c: string) => `${c} ${db.byCode.get(c)?.city || db.byCode.get(c)?.name || ''}`;
  const countryName = new Map(countries);

  return (
    <>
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

      <PickList label="From" options={airports} value={f.origins} name={(c) => c} optionName={apName} mono onChange={(v) => set('origins', v)} />
      <PickList label="To" options={airports} value={f.dests} name={(c) => c} optionName={apName} mono onChange={(v) => set('dests', v)} />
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

      {filterCount(f) > 0 && (
        <button className="link" onClick={() => onChange(EMPTY_FILTERS)}>
          Clear filters
        </button>
      )}
    </>
  );
}

function PickList({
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
export type SortChoice = 'cities' | 'route' | 'added' | 'weekly' | 'seats';
const SORT_CHOICES: { key: SortChoice; label: string; dir: 1 | -1; dirs: [string, string] }[] = [
  { key: 'cities', label: 'Airport name', dir: 1, dirs: ['A–Z', 'Z–A'] },
  { key: 'route', label: 'Airport code', dir: 1, dirs: ['A–Z', 'Z–A'] },
  { key: 'added', label: 'Date added', dir: -1, dirs: ['Oldest first', 'Newest first'] },
  { key: 'weekly', label: 'Daily trips', dir: -1, dirs: ['Fewest first', 'Most first'] },
  { key: 'seats', label: 'Daily seats', dir: -1, dirs: ['Fewest first', 'Most first'] },
];

/** Sort by one of the choices, and which way round. */
export function SortField({ sort, onChange }: { sort: { key: string; dir: 1 | -1 }; onChange: (s: { key: SortChoice; dir: 1 | -1 }) => void }) {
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
