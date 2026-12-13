import { useMemo, useState } from 'react';
import { AIRCRAFT, MANUFACTURERS, aircraftLabel } from '../lib/aircraft';
import { clearAircraft, countAircraftUse } from '../lib/schedule';
import type { Airline, Cabin, CabinKind } from '../lib/types';
import { CABIN_LABEL, cabinTotal } from '../lib/cabins';
import type { Update } from './AirlinePage';

export function FleetTab({ airline, update }: { airline: Airline; update: Update }) {
  const [q, setQ] = useState('');
  const [maker, setMaker] = useState('');
  const inFleet = new Set(airline.fleet);

  const usage = useMemo(() => {
    const m = new Map<string, number>();
    for (const id of airline.fleet) m.set(id, countAircraftUse(airline, id));
    return m;
  }, [airline]);

  const list = AIRCRAFT.filter((a) => {
    if (maker && a.manufacturer !== maker) return false;
    const t = q.trim().toLowerCase();
    return !t || `${a.manufacturer} ${a.model} ${a.icao} ${a.category}`.toLowerCase().includes(t);
  });

  const add = (id: string) => update((a) => (a.fleet.includes(id) ? a : { ...a, fleet: [...a.fleet, id] }));
  const remove = (id: string) => {
    const n = usage.get(id) || 0;
    if (n && !confirm(`This aircraft flies ${n} run${n === 1 ? '' : 's'}. Remove it and leave those runs unassigned?`)) return;
    update((a) => {
      const cleared = clearAircraft(a, id).airline;
      return { ...cleared, fleet: cleared.fleet.filter((x) => x !== id) };
    });
  };

  const fleet = AIRCRAFT.filter((a) => inFleet.has(a.id));

  const setSeats = (id: string, kind: CabinKind, k: keyof Cabin, v: string) =>
    update((x) => {
      const n = Math.max(0, Math.min(999, Math.round(Number(v) || 0)));
      const cur = { j: 0, w: 0, y: 0, ...x.cabins?.[id]?.[kind], [k]: n };
      const type = { ...x.cabins?.[id], [kind]: cabinTotal(cur) ? cur : undefined };
      if (!type.regular) delete type.regular;
      if (!type.premium) delete type.premium;
      const cabins = { ...x.cabins, [id]: type };
      if (!type.regular && !type.premium) delete cabins[id];
      return { ...x, cabins };
    });

  return (
    <div className="page fleet">
      <section>
        <h2>Fleet</h2>
        {fleet.length === 0 ? (
          <p className="muted">No aircraft.</p>
        ) : (
          <div className="scroll-x"><table className="list">
            <thead>
              <tr>
                <th>Aircraft</th>
                <th>ICAO</th>
                <th className="num">Seats</th>
                <th className="num">Range</th>
                <th className="num">Runs assigned</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {fleet.map((a) => (
                <tr key={a.id}>
                  <td>
                    {a.manufacturer} {a.model}
                  </td>
                  <td className="mono">{a.icao}</td>
                  <td className="num">{a.seats}</td>
                  <td className="num">{a.rangeKm.toLocaleString()} km</td>
                  <td className="num">{usage.get(a.id) || 0}</td>
                  <td className="num">
                    <button className="link danger" onClick={() => remove(a.id)}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>

      {fleet.length > 0 && (
        <section>
          <h2>Cabins</h2>
          <div className="scroll-x">
            <table className="list cabins">
              <thead>
                <tr>
                  <th>Aircraft</th>
                  <th>Layout</th>
                  <th className="num" title="Business">J</th>
                  <th className="num" title="Premium economy">W</th>
                  <th className="num" title="Economy">Y</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {fleet.flatMap((a) =>
                  (['regular', 'premium'] as CabinKind[]).map((kind) => {
                    const c = airline.cabins?.[a.id]?.[kind];
                    const n = c ? cabinTotal(c) : 0;
                    return (
                      <tr key={`${a.id}-${kind}`} className={kind === 'premium' ? 'cabin-premium' : ''}>
                        <td className="strong">{kind === 'regular' ? aircraftLabel(a.id) : ''}</td>
                        <td className="muted">{kind === 'regular' ? 'Regular' : 'Premium'}</td>
                        {(['j', 'w', 'y'] as const).map((k) => (
                          <td key={k} className="num">
                            <input
                              type="number"
                              inputMode="numeric"
                              min={0}
                              className="seat-input"
                              aria-label={`${a.model} ${CABIN_LABEL[kind]} ${k === 'j' ? 'business' : k === 'w' ? 'premium economy' : 'economy'}`}
                              value={c?.[k] || ''}
                              placeholder={kind === 'regular' && k === 'y' && !n ? String(a.seats) : ''}
                              onChange={(e) => setSeats(a.id, kind, k, e.target.value)}
                            />
                          </td>
                        ))}
                        <td className="num">{n || (kind === 'regular' ? <span className="muted">{a.seats}</span> : '—')}</td>
                      </tr>
                    );
                  }),
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section>
        <h2>Catalogue</h2>
        <div className="filters-row">
          <input placeholder="Search aircraft" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search aircraft" />
          <select value={maker} onChange={(e) => setMaker(e.target.value)} aria-label="Manufacturer">
            <option value="">All manufacturers</option>
            {MANUFACTURERS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </div>
        <div className="scroll-x"><table className="list catalogue">
          <thead>
            <tr>
              <th>Manufacturer</th>
              <th>Model</th>
              <th>ICAO</th>
              <th>Type</th>
              <th className="num">Seats</th>
              <th className="num">Range</th>
              <th className="num">Cruise</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((a) => (
              <tr key={a.id} className={inFleet.has(a.id) ? 'in-fleet' : ''}>
                <td>{a.manufacturer}</td>
                <td>{a.model}</td>
                <td className="mono">{a.icao}</td>
                <td className="muted">{a.category}</td>
                <td className="num">{a.seats}</td>
                <td className="num">{a.rangeKm.toLocaleString()} km</td>
                <td className="num">{a.cruiseKmh} km/h</td>
                <td className="num">
                  {inFleet.has(a.id) ? (
                    <span className="muted">In fleet</span>
                  ) : (
                    <button onClick={() => add(a.id)} aria-label={`Add ${a.model}`}>
                      Add
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>
    </div>
  );
}
