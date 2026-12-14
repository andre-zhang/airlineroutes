import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { AirportDb } from '../lib/airports';
import { aircraftLabel } from '../lib/aircraft';
import { parseFleetKey } from '../lib/cabins';
import { useSort } from '../lib/useSort';

const fleetLabel = (key: string) => {
  const { type, kind } = parseFleetKey(key);
  return aircraftLabel(type) + (kind === 'premium' ? ' · Premium heavy' : '');
};
import { MONTHS } from '../lib/schedule';
import { addDays, DAYS, hhmm, mod, offsetOnDate, type YMD } from '../lib/time';
import { airlineCode, arrivalLocal, homeZone } from '../lib/timetable';
import { MAX_WINDOW, peakMonth, retimeWindow, rotationSignature, rotationWeek, weekInstances } from '../lib/rotations';
import type { Airline, RotationAircraft } from '../lib/types';
import type { Update } from './AirlinePage';
import { linkHandler, navigate } from '../router';
import { isMobile } from '../components/useMobile';
import type { OptimiseMessage, OptimiseRequest } from '../lib/optimise.worker';

/** How long Update searches for better departure times. */
const OPTIMISE_MS = 20000;
import { Clock, displayMinutes, TimeToggle, useTimeMode } from '../components/Time';

const WEEK = 7 * 1440;
type Inst = ReturnType<typeof weekInstances>[number];

export function RotationsTab({ airline, db, update }: { airline: Airline; db: AirportDb; update: Update }) {
  const snap = airline.rotations;
  const [month, setMonth] = useState(() => snap?.month || peakMonth(airline));
  const [busy, setBusy] = useState(false);
  const [scale, setScale] = useState<number>(() => (isMobile() ? 0 : -1)); // -1 week, 0-6 a single day (phones start on a day)
  const [open, setOpen] = useState<string | null>(null);
  const [windowText, setWindowText] = useState(() => String(retimeWindow(airline)));
  const stale = !!snap && (snap.signature !== rotationSignature(airline) || snap.month !== month);
  const home = homeZone(airline, db);

  const [progress, setProgress] = useState<{ done: number; aircraft: number } | null>(null);
  const [error, setError] = useState('');
  const worker = useRef<Worker | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);

  const run = () => {
    setBusy(true);
    setError('');
    setProgress(null);
    worker.current?.terminate();
    // Search departure times for fewer aircraft in a worker, then build rotations on the result.
    const w = new Worker(new URL('../lib/optimise.worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    w.onmessage = (e: MessageEvent<OptimiseMessage>) => {
      const m = e.data;
      if (m.type === 'progress') setProgress({ done: m.done, aircraft: m.aircraft });
      else {
        if (m.type === 'done') update((a) => ({ ...a, retime: m.retime, rotations: m.rotations }), { record: false });
        else setError(m.message);
        w.terminate();
        worker.current = null;
        setBusy(false);
        setProgress(null);
      }
    };
    const req: OptimiseRequest = { airline, month, budgetMs: OPTIMISE_MS };
    w.postMessage(req);
  };

  const view = useMemo(() => {
    if (!snap) return null;
    const monday = rotationWeek(snap.month);
    const insts = new Map(weekInstances(airline, db, monday).map((i) => [i.id, i]));
    const mid = addDays(monday, 3);
    const off = offsetOnDate(home.tz, mid.y, mid.m, mid.d);
    const types = new Map<string, { n: number; block: number; flights: number; routes: number }>();
    for (const a of snap.aircraft) {
      const key = a.cabin === 'premium' ? `${a.type}|premium` : a.type;
      const t = types.get(key) || { n: 0, block: 0, flights: 0, routes: 0 };
      t.n++;
      t.block += a.blockMinutes;
      t.flights += a.legs.length;
      // Jets are pooled: count the different routes each one flies in the week.
      t.routes += new Set(a.legs.map((id) => insts.get(id)?.leg.route.id)).size;
      types.set(key, t);
    }
    return { insts, off, types, monday };
  }, [snap]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = snap?.aircraft.length || 0;
  const spares = (n: number) => Math.ceil(n * 0.1);
  const allBlock = snap?.aircraft.reduce((n, a) => n + a.blockMinutes, 0) || 0;
  type TypeRow = [string, { n: number; block: number; flights: number; routes: number }];
  const typeRows = useMemo<TypeRow[]>(() => (view ? [...view.types.entries()] : []), [view]);
  const tSort = useSort(typeRows, {
    aircraft: ([k]) => fleetLabel(k),
    n: ([, t]) => t.n,
    spares: ([, t]) => t.n + spares(t.n),
    block: ([, t]) => t.block / t.n,
    flights: ([, t]) => t.flights,
    routes: ([, t]) => t.routes / t.n,
  });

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
        <label className="retime-window" title="How far Update may move generated departure and return times to need fewer aircraft. Times you set by hand never move.">
          Adjust times ±
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_WINDOW}
            step={5}
            value={windowText}
            disabled={busy}
            onChange={(e) => {
              setWindowText(e.target.value);
              const v = Number(e.target.value);
              if (e.target.value !== '' && Number.isFinite(v)) {
                update((a) => ({ ...a, retimeWindow: Math.max(0, Math.min(MAX_WINDOW, Math.round(v))) }));
              }
            }}
            onBlur={() => setWindowText(String(retimeWindow(airline)))}
          />
          min
        </label>
        <button className="primary" onClick={run} disabled={busy || !airline.routes.length}>
          {busy ? 'Optimising…' : 'Update'}
        </button>
        {busy && (
          <span className="opt-progress" aria-live="polite">
            <span className="bar">
              <span style={{ width: `${Math.round((progress?.done || 0) * 100)}%` }} />
            </span>
            {progress ? `${progress.aircraft.toLocaleString()} aircraft` : 'Starting…'}
          </span>
        )}
        {error && <span className="error">{error}</span>}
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
          <div className="scroll-x"><table className="list fleet-needed">
            <thead>
              <tr>
                {tSort.th('aircraft', 'Aircraft')}
                {tSort.th('n', 'In rotation', 'num')}
                {tSort.th('spares', 'With spares', 'num')}
                {tSort.th('block', 'Block h/day each', 'num')}
                {tSort.th('flights', 'Flights/wk', 'num')}
                {tSort.th('routes', 'Routes/jet', 'num', 'Average number of different routes each aircraft flies in a week')}
              </tr>
            </thead>
            <tbody>
              {tSort.sorted.map(([type, t]) => (
                <tr key={type}>
                  <td>{fleetLabel(type)}</td>
                  <td className="num">{t.n}</td>
                  <td className="num">{t.n + spares(t.n)}</td>
                  <td className="num">{(t.block / t.n / 7 / 60).toFixed(1)}</td>
                  <td className="num">{t.flights}</td>
                  <td className="num">{(t.routes / t.n).toFixed(1)}</td>
                </tr>
              ))}
              <tr className="total">
                <td>Total</td>
                <td className="num">{total}</td>
                <td className="num">{[...view.types.values()].reduce((n, t) => n + t.n + spares(t.n), 0)}</td>
                <td className="num">{total ? (allBlock / total / 7 / 60).toFixed(1) : ''}</td>
                <td className="num">{[...view.types.values()].reduce((n, t) => n + t.flights, 0)}</td>
                <td className="num">{total ? ([...view.types.values()].reduce((n, t) => n + t.routes, 0) / total).toFixed(1) : ''}</td>
              </tr>
            </tbody>
          </table></div>
          {snap.unassigned > 0 && <p className="warn-text">{snap.unassigned} flights/wk have no aircraft.</p>}

          <h2 className="with-tools">
            <span>Rotations · {home.label} time</span>
            <span className="seg dark" role="group" aria-label="Scale">
              <button type="button" className={scale === -1 ? 'on' : ''} aria-pressed={scale === -1} onClick={() => setScale(-1)}>
                Week
              </button>
              {DAYS.map((d, i) => (
                <button key={d} type="button" className={scale === i ? 'on' : ''} aria-pressed={scale === i} onClick={() => setScale(i)}>
                  {d}
                </button>
              ))}
            </span>
          </h2>
          <Gantt
            airline={airline}
            db={db}
            aircraft={snap.aircraft}
            insts={view.insts}
            off={view.off}
            monday={view.monday}
            scale={scale}
            open={open}
            onToggle={(t) => setOpen((o) => (o === t ? null : t))}
          />
        </>
      )}
    </div>
  );
}

function Gantt({
  airline,
  db,
  aircraft,
  insts,
  off,
  monday,
  scale,
  open,
  onToggle,
}: {
  airline: Airline;
  db: AirportDb;
  aircraft: RotationAircraft[];
  insts: Map<string, Inst>;
  off: number;
  monday: YMD;
  scale: number;
  open: string | null;
  onToggle: (tail: string) => void;
}) {
  const code = airlineCode(airline);
  const [rs, re] = scale < 0 ? [0, WEEK] : [scale * 1440, (scale + 1) * 1440];
  const span = re - rs;
  const pct = (m: number) => `${((m - rs) / span) * 100}%`;
  const ticks = scale < 0 ? DAYS.map((d, i) => ({ at: i * 1440, label: d })) : Array.from({ length: 8 }, (_, i) => ({ at: rs + i * 180, label: hhmm(i * 180) }));

  // Big fleets have thousands of rows: only draw the ones near the visible part
  // of the chart, with spacers standing in for the rest.
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 900 });
  const [legsH, setLegsH] = useState(0);
  const legsObs = useRef<ResizeObserver | null>(null);
  const legsRef = (el: HTMLDivElement | null) => {
    legsObs.current?.disconnect();
    if (!el) return;
    legsObs.current = new ResizeObserver(() => setLegsH(el.offsetHeight));
    legsObs.current.observe(el);
  };
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      setView((v) => (v.top === el.scrollTop && v.height === el.clientHeight ? v : { top: el.scrollTop, height: el.clientHeight }));
    };
    const onScroll = () => frame || (frame = requestAnimationFrame(read));
    read();
    el.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', onScroll);
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  const layout = useMemo(() => {
    // Offsets of each aircraft's block (type heading, row, open flight list) below the time axis.
    const tops: number[] = [];
    let y = 0;
    aircraft.forEach((ac, idx) => {
      const prev = aircraft[idx - 1];
      tops.push(y);
      if (prev?.type !== ac.type || prev?.cabin !== ac.cabin) y += TYPE_H;
      y += ROW_H;
      if (open === ac.tail) y += legsH;
    });
    return { tops, total: y };
  }, [aircraft, open, legsH]);
  const overscan = 800;
  const lo = Math.max(0, view.top - HEAD_H - overscan);
  const hi = view.top + view.height + overscan;
  let first = 0;
  while (first < aircraft.length - 1 && layout.tops[first + 1] <= lo) first++;
  let last = first;
  while (last < aircraft.length && layout.tops[last] < hi) last++;
  const before = aircraft.length ? layout.tops[first] : 0;
  const after = aircraft.length ? layout.total - (last < aircraft.length ? layout.tops[last] : layout.total) : 0;

  return (
    <div className="scroll-x gantt-scroll" ref={scroller}>
    <div className={`gantt${scale >= 0 ? ' day' : ''}`}>
      <div className="g-row g-head">
        <div className="g-label" />
        <div className="g-track">
          {ticks.map((t) => (
            <span key={t.at} style={{ left: pct(t.at) }}>
              {t.label}
            </span>
          ))}
        </div>
      </div>
      {before > 0 && <div style={{ height: before }} aria-hidden />}
      {aircraft.slice(first, last).map((ac, k) => {
        const idx = first + k;
        const prev = aircraft[idx - 1];
        const legs = ac.legs.map((id) => insts.get(id)).filter((x): x is Inst => !!x);
        const prevOf = (x: RotationAircraft) => (x.prev ? insts.get(x.prev) : undefined);
        return (
          <Fragment key={ac.tail}>
            {(prev?.type !== ac.type || prev?.cabin !== ac.cabin) && (
              <div className="g-type">{aircraftLabel(ac.type) + (ac.cabin === 'premium' ? ' · Premium heavy' : '')}</div>
            )}
            <div className={`g-row${open === ac.tail ? ' open' : ''}`}>
              <button type="button" className="g-label" onClick={() => onToggle(ac.tail)} aria-expanded={open === ac.tail}>
                <span className="mono">{ac.tail}</span>
                <span className="g-actype">{aircraftLabel(ac.type)}</span>
                <span className="muted g-hours">{(ac.blockMinutes / 7 / 60).toFixed(1)}h</span>
              </button>
              <div className="g-track">
                {ticks.map((t) => (
                  <i key={t.at} className="g-tick" style={{ left: pct(t.at) }} />
                ))}
                {[...(prevOf(ac) ? [{ inst: prevOf(ac)!, wrap: true }] : []), ...legs.map((inst) => ({ inst, wrap: false }))].map(({ inst, wrap }) => {
                  const start = mod(inst.dep + off, WEEK);
                  const title = `${code}${inst.leg.num} ${inst.leg.from}→${inst.leg.to} ${DAYS[Math.floor(start / 1440)]} ${hhmm(start)}–${hhmm(start + inst.leg.block)}`;
                  // Its own flights run inside the week; the one it is on as the week starts
                  // began last week. Anything past the end is next week's (another aircraft's) turn.
                  const s0 = wrap ? start - WEEK : start;
                  const a = Math.max(s0, rs);
                  const b = Math.min(s0 + inst.leg.block, re);
                  if (b <= a) return null;
                  return (
                    <button
                      key={`${inst.id}-${wrap}`}
                      className="g-bar"
                      title={title}
                      aria-label={title}
                      style={{ left: pct(a), width: `${((b - a) / span) * 100}%` }}
                      onClick={() => navigate(`/${airline.slug}/flight/${inst.leg.num}`)}
                    >
                      <span>
                        {inst.leg.from}→{inst.leg.to}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            {open === ac.tail && (
              <div ref={legsRef} className="tail-legs-wrap">
                <TailLegs airline={airline} db={db} legs={legs} monday={monday} />
              </div>
            )}
          </Fragment>
        );
      })}
      {after > 0 && <div style={{ height: after }} aria-hidden />}
    </div>
    </div>
  );
}

// Heights in px, kept in step with .g-type, .g-row and .g-head in styles.css.
const TYPE_H = 34;
const ROW_H = 22;
const HEAD_H = 22;

function TailLegs({ airline, db, legs, monday }: { airline: Airline; db: AirportDb; legs: Inst[]; monday: YMD }) {
  const [mode] = useTimeMode();
  const home = homeZone(airline, db);
  const code = airlineCode(airline);
  const local = (i: Inst, min: number, tz: string) => displayMinutes(min, tz, mode, home.tz, addDays(monday, i.day));
  const lSort = useSort(legs, {
    day: (i) => i.dep,
    flight: (i) => i.leg.num,
    route: (i) => `${i.leg.from}${i.leg.to}`,
    dep: (i) => local(i, i.leg.dep, db.byCode.get(i.leg.from)!.tz),
    arr: (i) => local(i, arrivalLocal(i.leg, db, addDays(monday, i.day)), db.byCode.get(i.leg.to)!.tz),
    block: (i) => i.leg.block,
  });
  return (
    <div className="tail-legs">
      <div className="tt-tools">
        <TimeToggle homeLabel={home.label} />
      </div>
      <div className="scroll-x"><table className="list">
        <thead>
          <tr>
            {lSort.th('day', 'Day')}
            {lSort.th('flight', 'Flight')}
            {lSort.th('route', 'Route')}
            {lSort.th('dep', 'Dep')}
            {lSort.th('arr', 'Arr')}
            {lSort.th('block', 'Block', 'num')}
          </tr>
        </thead>
        <tbody>
          {lSort.sorted.map((i) => {
            const date = addDays(monday, i.day);
            const a = db.byCode.get(i.leg.from)!;
            const b = db.byCode.get(i.leg.to)!;
            const href = `/${airline.slug}/flight/${i.leg.num}`;
            return (
              <tr key={i.id}>
                <td>{DAYS[i.day]}</td>
                <td className="mono">
                  <a href={href} onClick={linkHandler(href)}>
                    {code} {i.leg.num}
                  </a>
                </td>
                <td className="mono">
                  {i.leg.from} → {i.leg.to}
                </td>
                <td>
                  <Clock min={displayMinutes(i.leg.dep, a.tz, mode, home.tz, date)} />
                </td>
                <td>
                  <Clock min={displayMinutes(arrivalLocal(i.leg, db, date), b.tz, mode, home.tz, date)} />
                </td>
                <td className="num">{hhmm(i.leg.block)}</td>
              </tr>
            );
          })}
        </tbody>
      </table></div>
    </div>
  );
}
