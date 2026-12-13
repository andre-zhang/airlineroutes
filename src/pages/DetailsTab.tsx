import { useState } from 'react';
import { AirportLink } from '../components/AirportLink';
import type { AirportDb } from '../lib/airports';
import type { Airline, Units } from '../lib/types';
import type { Update } from './AirlinePage';
import { AirportInput } from '../components/AirportInput';

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export function DetailsTab({
  airline,
  db,
  update,
  rename,
  remove,
}: {
  airline: Airline;
  db: AirportDb;
  update: Update;
  rename: (slug: string) => Promise<void>;
  remove: () => Promise<void>;
}) {
  const [slug, setSlug] = useState(airline.slug);
  const [slugError, setSlugError] = useState('');
  const [hubKey, setHubKey] = useState(0);
  const set = <K extends keyof Airline>(k: K, v: Airline[K]) => update((a) => ({ ...a, [k]: v }));

  const text = (k: 'name' | 'callsign' | 'country' | 'headquarters', label: string) => (
    <label>
      {label}
      <input value={airline[k]} onChange={(e) => set(k, e.target.value)} onBlur={k === 'name' ? (e) => !e.target.value.trim() && set('name', 'Untitled airline') : undefined} />
    </label>
  );

  return (
    <div className="page details">
      <h2>Details</h2>
      <div className="form-grid">
        {text('name', 'Name')}
        <label>
          IATA code
          <input value={airline.iata} maxLength={2} onChange={(e) => set('iata', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} className="mono short" />
        </label>
        <label>
          ICAO code
          <input value={airline.icao} maxLength={3} onChange={(e) => set('icao', e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} className="mono short" />
        </label>
        {text('callsign', 'Callsign')}
        {text('country', 'Country')}
        {text('headquarters', 'Headquarters')}
        <label>
          Colour
          <span className="color-field">
            <input type="color" value={airline.color} onChange={(e) => set('color', e.target.value)} />
            <span className="mono">{airline.color}</span>
          </span>
        </label>
        <label>
          Distance units
          <select value={airline.units} onChange={(e) => set('units', e.target.value as Units)}>
            <option value="km">Kilometres</option>
            <option value="mi">Miles</option>
            <option value="nm">Nautical miles</option>
          </select>
        </label>
      </div>

      <h3>Hubs</h3>
      <div className="hubs">
        {airline.hubs.map((h, i) => {
          const a = db.byCode.get(h);
          return (
            <span key={h} className="hub-chip">
              <AirportLink slug={airline.slug} code={h}>
                <b className="mono">{h}</b> {a?.city || a?.name}
              </AirportLink>
              {i === 0 && <span className="muted"> main</span>}
              {i > 0 && (
                <button className="link" title="Make main hub" onClick={() => set('hubs', [h, ...airline.hubs.filter((x) => x !== h)])}>
                  ↑
                </button>
              )}
              <button className="link" aria-label={`Remove hub ${h}`} onClick={() => set('hubs', airline.hubs.filter((x) => x !== h))}>
                ×
              </button>
            </span>
          );
        })}
        <AirportInput
          key={hubKey}
          db={db}
          value=""
          placeholder="Add hub"
          aria-label="Add hub"
          onChange={(c) => {
            if (c && !airline.hubs.includes(c)) set('hubs', [...airline.hubs, c]);
            setHubKey((k) => k + 1);
          }}
        />
      </div>

      <h3>Address</h3>
      <div className="slug-row">
        <span className="muted">{location.origin}/</span>
        <input
          className="mono"
          value={slug}
          aria-label="Slug"
          onChange={(e) => {
            setSlug(e.target.value.toLowerCase());
            setSlugError('');
          }}
        />
        <button
          disabled={slug === airline.slug}
          onClick={async () => {
            if (!SLUG_RE.test(slug)) return setSlugError('Use lowercase letters, numbers and dashes');
            try {
              await rename(slug);
            } catch (e) {
              setSlugError((e as Error).message);
            }
          }}
        >
          Change
        </button>
        {slugError && <span className="error">{slugError}</span>}
      </div>

      <h3>Delete</h3>
      <button
        className="danger"
        onClick={async () => {
          if (confirm(`Delete ${airline.name} and all its routes? This can't be undone.`)) await remove();
        }}
      >
        Delete airline
      </button>
    </div>
  );
}
