import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { loadAirports, withNames, type AirportDb } from '../lib/airports';
import type { Airline } from '../lib/types';
import { dedupeRoutes } from '../lib/schedule';
import { linkHandler, navigate } from '../router';
import { RoutesTab } from './RoutesTab';
import { isMobile, useMobile } from '../components/useMobile';

// Only the Routes tab is in the main bundle; everything else loads when opened.
const FleetTab = lazy(() => import('./FleetTab').then((m) => ({ default: m.FleetTab })));
const SeasonsTab = lazy(() => import('./SeasonsTab').then((m) => ({ default: m.SeasonsTab })));
const DetailsTab = lazy(() => import('./DetailsTab').then((m) => ({ default: m.DetailsTab })));
const ViewMode = lazy(() => import('./ViewMode').then((m) => ({ default: m.ViewMode })));
const BoardTab = lazy(() => import('./BoardTab').then((m) => ({ default: m.BoardTab })));
const AirportsTab = lazy(() => import('./AirportsTab').then((m) => ({ default: m.AirportsTab })));
const RotationsTab = lazy(() => import('./RotationsTab').then((m) => ({ default: m.RotationsTab })));
const FlightPage = lazy(() => import('./FlightPage').then((m) => ({ default: m.FlightPage })));

export type Tab = 'routes' | 'fleet' | 'seasons' | 'details' | 'view' | 'board' | 'rotations' | 'flight' | 'airports';
/** record: false keeps the change out of undo history (e.g. generated data). */
export type Update = (fn: (a: Airline) => Airline, opts?: { record?: boolean }) => void;

type SaveState = 'saved' | 'pending' | 'saving' | 'error';

// Phones open an airline on the map, not the editor (only on the first page load).
let firstLoad = true;

export function AirlinePage({ slug, tab, arg }: { slug: string; tab: Tab; arg?: string }) {
  const [airline, setAirline] = useState<Airline | null>(null);
  const [loadError, setLoadError] = useState('');
  const [baseDb, setDb] = useState<AirportDb | null>(null);
  const [save, setSave] = useState<SaveState>('saved');
  const [saveError, setSaveError] = useState('');
  const past = useRef<Airline[]>([]);
  const future = useRef<Airline[]>([]);
  const lastPush = useRef(0);
  const [, force] = useState(0);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef<Airline | null>(null);
  const dirty = useRef(false);
  const inFlight = useRef<Promise<unknown> | null>(null);
  const mobile = useMobile();
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    const first = firstLoad;
    firstLoad = false;
    if (first && tab === 'routes' && !location.search && isMobile()) navigate(`/${slug}/view`, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setMenu(false), [tab]);

  useEffect(() => {
    api.get(slug).then(
      (loaded) => {
        const routes = dedupeRoutes(loaded.routes);
        const a = routes.length === loaded.routes.length ? loaded : { ...loaded, routes };
        latest.current = a;
        setAirline(a);
        if (a !== loaded) {
          dirty.current = true;
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(flush, 0);
        }
      },
      (e) => setLoadError(e.status === 404 ? 'not-found' : e.message),
    );
    loadAirports().then(setDb, (e) => setLoadError(e.message));
  }, [slug]);

  useEffect(() => {
    if (airline) document.title = `${airline.name} · Airline Routes`;
  }, [airline?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (inFlight.current) await inFlight.current.catch(() => {});
    if (!dirty.current || !latest.current) return;
    dirty.current = false;
    setSave('saving');
    const p = api.save(slug, latest.current);
    inFlight.current = p;
    try {
      await p;
      if (!dirty.current) setSave('saved');
      setSaveError('');
    } catch (e) {
      dirty.current = true;
      setSave('error');
      setSaveError((e as Error).message);
    } finally {
      inFlight.current = null;
    }
  }, [slug]);

  const schedule = useCallback(() => {
    dirty.current = true;
    setSave('pending');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 400);
  }, [flush]);

  const commit = useCallback(
    (next: Airline, record = true) => {
      const prev = latest.current;
      if (!prev || next === prev) return;
      if (record) {
        const now = Date.now();
        if (now - lastPush.current > 700 || !past.current.length) past.current.push(prev);
        lastPush.current = now;
        if (past.current.length > 100) past.current.shift();
        future.current = [];
      }
      latest.current = next;
      setAirline(next);
      schedule();
    },
    [schedule],
  );

  const update: Update = useCallback((fn, opts) => {
    if (latest.current) commit(fn(latest.current), opts?.record ?? true);
  }, [commit]);

  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev || !latest.current) return;
    future.current.push(latest.current);
    lastPush.current = 0;
    commit(prev, false);
    force((n) => n + 1);
  }, [commit]);

  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next || !latest.current) return;
    past.current.push(latest.current);
    lastPush.current = 0;
    commit(next, false);
    force((n) => n + 1);
  }, [commit]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      }
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (dirty.current && latest.current) {
        api.save(slug, latest.current, true).catch(() => {});
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [undo, redo, slug]);

  // Save on unmount (e.g. navigating home).
  useEffect(() => () => void flush(), [flush]);

  const rename = useCallback(
    async (newSlug: string) => {
      await flush();
      if (!latest.current) return;
      const saved = await api.save(slug, { ...latest.current, slug: newSlug });
      latest.current = saved;
      dirty.current = false;
      navigate(`/${saved.slug}${tab === 'routes' ? '' : `/${tab}`}`, true);
    },
    [flush, slug, tab],
  );

  const remove = useCallback(async () => {
    window.clearTimeout(timer.current);
    dirty.current = false;
    await api.remove(slug);
    navigate('/');
  }, [slug]);

  // Every page sees the airline's own airport names.
  const names = airline?.airportNames;
  const db = useMemo(() => (baseDb ? withNames(baseDb, names) : null), [baseDb, names]);

  if (loadError === 'not-found')
    return (
      <div className="home">
        <h1>No airline at “{slug}”</h1>
        <p>
          <a href="/" onClick={linkHandler('/')}>
            All airlines
          </a>
        </p>
      </div>
    );
  if (loadError) return <div className="home error">{loadError}</div>;
  if (!airline || !db) return <div className="home muted">Loading…</div>;

  const base = `/${airline.slug}`;
  const tabLink = (t: Tab, label: string) => {
    const to = t === 'routes' ? base : `${base}/${t}`;
    return (
      <a href={to} onClick={linkHandler(to)} className={tab === t ? 'active' : ''}>
        {label}
      </a>
    );
  };

  const saveState = (
    <span className={`save-state ${save}`} title={saveError}>
      {save === 'saved' ? 'Saved' : save === 'error' ? 'Not saved' : 'Saving…'}
    </span>
  );
  const editTabs: [Tab, string][] = [['routes', 'Routes'], ['airports', 'Airports'], ['fleet', 'Fleet'], ['seasons', 'Seasons'], ['details', 'Details']];

  return (
    <div className="airline" style={{ '--brand': airline.color } as React.CSSProperties}>
      {mobile ? (
        <header className="topbar mobile">
          <div className="m-row">
            <a className="home-link" href="/" onClick={linkHandler('/')} aria-label="All airlines">
              ←
            </a>
            <span className="airline-name">
              <span className="swatch" style={{ background: airline.color }} />
              {airline.name}
              {airline.iata && <span className="muted"> {airline.iata}</span>}
            </span>
            <span className="spacer" />
            {saveState}
          </div>
          <nav className="m-tabs">
            {tabLink('view', 'Map')}
            {tabLink('board', 'Boards')}
            {tabLink('rotations', 'Rotations')}
            <button
              type="button"
              className={`m-edit${editTabs.some(([t]) => t === tab) ? ' active' : ''}`}
              aria-expanded={menu}
              onClick={() => setMenu((m) => !m)}
            >
              Edit ▾
            </button>
          </nav>
          {menu && (
            <>
              <div className="m-scrim" onClick={() => setMenu(false)} />
              <div className="m-menu" role="menu">
                {editTabs.map(([t, label]) => (
                  <span key={t} role="none" onClick={() => setMenu(false)}>{tabLink(t, label)}</span>
                ))}
                <div className="m-undo">
                  <button onClick={undo} disabled={!past.current.length}>
                    Undo
                  </button>
                  <button onClick={redo} disabled={!future.current.length}>
                    Redo
                  </button>
                </div>
              </div>
            </>
          )}
        </header>
      ) : (
      <header className="topbar">
        <a className="home-link" href="/" onClick={linkHandler('/')} title="All airlines">
          ←
        </a>
        <span className="airline-name">
          <span className="swatch" style={{ background: airline.color }} />
          {airline.name}
          {airline.iata && <span className="muted"> {airline.iata}</span>}
        </span>
        <nav className="tabs">
          {tabLink('routes', 'Routes')}
          {tabLink('airports', 'Airports')}
          {tabLink('fleet', 'Fleet')}
          {tabLink('seasons', 'Seasons')}
          {tabLink('details', 'Details')}
          <span className="sep" />
          {tabLink('view', 'Network view')}
          {tabLink('board', 'Boards')}
          {tabLink('rotations', 'Rotations')}
        </nav>
        <span className="spacer" />
        <button className="ghost" onClick={undo} disabled={!past.current.length} title="Undo (Ctrl+Z)">
          Undo
        </button>
        <button className="ghost" onClick={redo} disabled={!future.current.length} title="Redo (Ctrl+Shift+Z)">
          Redo
        </button>
        {saveState}
      </header>
      )}
      <Suspense fallback={<div className="page muted">Loading…</div>}>
      {tab === 'routes' && <RoutesTab airline={airline} db={db} update={update} />}
      {tab === 'fleet' && <FleetTab airline={airline} update={update} />}
      {tab === 'seasons' && <SeasonsTab airline={airline} update={update} />}
      {tab === 'details' && <DetailsTab airline={airline} db={db} update={update} rename={rename} remove={remove} />}
      {tab === 'view' && <ViewMode airline={airline} db={db} />}
      {tab === 'board' && <BoardTab airline={airline} db={db} airport={arg} />}
      {tab === 'rotations' && <RotationsTab airline={airline} db={db} update={update} />}
      {tab === 'airports' && <AirportsTab airline={airline} db={db} update={update} code={arg} />}
      {tab === 'flight' && <FlightPage airline={airline} db={db} num={Number(arg)} />}
      </Suspense>
    </div>
  );
}
