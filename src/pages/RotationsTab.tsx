import { Fragment, useMemo, useState } from 'react';
import type { AirportDb } from '../lib/airports';
import { aircraftLabel } from '../lib/aircraft';
import { MONTHS } from '../lib/schedule';
import { addDays, DAYS, hhmm, offsetOnDate } from '../lib/time';
import { airlineCode, homeZone } from '../lib/timetable';
import { buildRotations, peakMonth, rotationSignature, rotationWeek, weekInstances } from '../lib/rotations';
import type { Airline } from '../lib/types';
import type { Update } from './AirlinePage';
import { navigate } from '../router';

const WEEK = 7 * 1440;

export function RotationsTab({ airline, db, update }: { airline: Airline; db: AirportDb; update: Update }) {
  const snap = airline.rotations;
  const [month, setMonth] = useState(() => snap?.month || peakMonth(airline));
  const [busy, setBusy] = useState(false);
  const stale = !!snap && (snap.signature !== rotationSignature(airline) || snap.month !== month);
  const home = homeZone(airline, db);
  const code = airlineCode(airline);

  const run = () => {
    setBusy(true);
    setTimeout(() => {
      const next = buildRotations(airline, db, month);
      update((a) => ({ ...a, rotations: next }), { record: false });
      setBusy(false);
    }, 20);
  };

  // Resolve leg ids to times for drawing. Only recomputed when the snapshot changes.
  const view = useMemo(() => {
    if (!snap) return null;
    const monday = rotationWeek(snap.month);
    const insts = new Map(weekInstances(airline, db, monday).map((i) => [i.id, i]));
    const mid = addDays(monday, 3);
    const off = offsetOnDate(home.tz, mid.y, mid.m, mid.d);
    const types = new Map<string, { n: number; block: number; flights: number }>();
    for (const a of snap.aircraft) {
      const t = types.get(a.type) || { n: 0, block: 0, flights: 0 };
      t.n++;
      t.block += a.blockMinutes;
      t.flights += a.legs.length;
      types.set(a.type, t);
    }
    return { insts, off, types };
  }, [snap]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = snap?.aircraft.length || 0;
  const spares = (n: number) => Math.ceil(n * 0.1);

  return (
    <div className="page rotations">
      <div className="board-controls">
        <select aria-label="Month" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
          {MONTHS.map((m, i) => (
            <option key={m} value={i + 1}>
              {m}
              {i + 1 === peakMonth(airline) ? ' (peak)' : ''}
            </option>
          ))}
        </select>
        <button className="primary" onClick={run} disabled={busy || !airline.routes.length}>
          {busy ? 'Updating…' : 'Update'}
        </button>
        {snap && (
          <span className={stale ? 'warn-text' : 'muted'}>
            {stale ? 'Out of date · ' : ''}
            {MONTHS[snap.month - 1]} · {new Date(snap.generatedAt).toLocaleString()}
          </span>
        )}
      </div>

      {snap && view && (
        <>
          <h2>Fleet needed</h2>
          <table className="list fleet-needed">
            <thead>
              <tr>
                <th>Aircraft</th>
                <th className="num">In rotation</th>
                <th className="num">With spares</th>
                <th className="num">Block h/day each</th>
                <th className="num">Flights/wk</th>
              </tr>
            </thead>
            <tbody>
              {[...view.types.entries()].map(([type, t]) => (
                <tr key={type}>
                  <td>{aircraftLabel(type)}</td>
                  <td className="num">{t.n}</td>
                  <td className="num">{t.n + spares(t.n)}</td>
                  <td className="num">{(t.block / t.n / 7 / 60).toFixed(1)}</td>
                  <td className="num">{t.flights}</td>
                </tr>
              ))}
              <tr className="total">
                <td>Total</td>
                <td className="num">{total}</td>
                <td className="num">{[...view.types.values()].reduce((n, t) => n + t.n + spares(t.n), 0)}</td>
                <td />
                <td className="num">{[...view.types.values()].reduce((n, t) => n + t.flights, 0)}</td>
              </tr>
            </tbody>
          </table>
          {snap.unassigned > 0 && <p className="warn-text">{snap.unassigned} flights/wk have no aircraft.</p>}

          <h2>Week · {home.label} time</h2>
          <div className="gantt">
            <div className="g-row g-head">
              <div className="g-label" />
              <div className="g-track">
                {DAYS.map((d, i) => (
                  <span key={d} style={{ left: `${(i / 7) * 100}%` }}>
                    {d}
                  </span>
                ))}
              </div>
            </div>
            {snap.aircraft.map((ac, idx) => {
              const prev = snap.aircraft[idx - 1];
              return (
                <Fragment key={ac.tail}>
                  {prev?.type !== ac.type && <div className="g-type">{aircraftLabel(ac.type)}</div>}
                  <div className="g-row">
                    <div className="g-label">
                      <span className="mono">{ac.tail}</span>
                      <span className="muted">{(ac.blockMinutes / 7 / 60).toFixed(1)}h</span>
                    </div>
                    <div className="g-track">
                      {DAYS.map((d, i) => (
                        <i key={d} className="g-day" style={{ left: `${(i / 7) * 100}%` }} />
                      ))}
                      {ac.legs.flatMap((id) => {
                        const inst = view.insts.get(id);
                        if (!inst) return [];
                        let start = (inst.dep + view.off) % WEEK;
                        if (start < 0) start += WEEK;
                        const parts = start + inst.leg.block > WEEK ? [[start, WEEK - start], [0, start + inst.leg.block - WEEK]] : [[start, inst.leg.block]];
                        const title = `${code}${inst.leg.num} ${inst.leg.from}–${inst.leg.to} ${DAYS[Math.floor(start / 1440)]} ${hhmm(start)}`;
                        return parts.map(([s, w], k) => (
                          <button
                            key={`${id}-${k}`}
                            className="g-bar"
                            title={title}
                            aria-label={title}
                            style={{ left: `${(s / WEEK) * 100}%`, width: `${(w / WEEK) * 100}%` }}
                            onClick={() => navigate(`/${airline.slug}/flight/${inst.leg.num}`)}
                          >
                            {inst.leg.to}
                          </button>
                        ));
                      })}
                    </div>
                  </div>
                </Fragment>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
