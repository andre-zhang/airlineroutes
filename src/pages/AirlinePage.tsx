import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { loadAirports, withNames, type AirportDb } from '../lib/airports';
import type { Airline } from '../lib/types';
import { dedupeRoutes } from '../lib/schedule';
import { diffAirline } from '../lib/sync';
import { backHandler, linkHandler, navigate } from '../router';
import { RoutesTab } from './RoutesTab';
import { isMobile, useMobile } from '../components/useMobile';

// Only the Routes tab is in the main bundle; everything else loads when opened.
const FleetTab = lazy(() => import('./FleetTab').then((m) => ({ default: m.FleetTab })));
const SeasonsTab = lazy(() => import('./SeasonsTab').then((m) => ({ default: m.SeasonsTab })));
const DetailsTab = lazy(() => import('./DetailsTab').then((m) => ({ default: m.DetailsTab })));
const ViewMode = lazy(() => import('./ViewMode').then((m) => ({ default: m.ViewMode })));
const AirportsTab = lazy(() => import('./AirportsTab').then((m) => ({ default: m.AirportsTab })));
const RotationsTab = lazy(() => import('./RotationsTab').then((m) => ({ default: m.RotationsTab })));
const FlightPage = lazy(() => import('./FlightPage').then((m) => ({ default: m.FlightPage })));
const AircraftPage = lazy(() => import('./AircraftPage').then((m) => ({ default: m.AircraftPage })));

export type Tab = 'routes' | 'fleet' | 'seasons' | 'details' | 'view' | 'board' | 'rotations' | 'flight' | 'airports' | 'aircraft';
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
  // The copy last synced with the server, and its revision: saves send only the
  // changes since then, which the server merges into its latest copy.
  const synced = useRef<Airline | null>(null);
  const rev = useRef(0);
  const retry = useRef(0);
  const stale = useRef(false); // changed elsewhere; reload once our edits are saved
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const mobile = useMobile();
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    const first = firstLoad;
    firstLoad = false;
    if (first && tab === 'routes' && !location.search && isMobile()) navigate(`/${slug}/view`, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setMenu(false), [tab]);
  // Boards are part of each airport's page now.
  useEffect(() => {
    if (tab === 'board') navigate(`/${slug}/airports${arg ? `/${encodeURIComponent(arg)}` : ''}`, true);
  }, [tab, arg, slug]);

  useEffect(() => {
    // This device's saved aircraft plans load alongside, so pages don't work them out again.
    const plans = import('../lib/planStore').then((m) => m.loadPlans(slug)).catch(() => {});
    api.get(slug).then(
      (loaded) => plans.then(() => adopt(loaded)),
      (e) => setLoadError(e.status === 404 ? 'not-found' : e.message),
    );
    loadAirports().then(setDb, (e) => setLoadError(e.message));
  }, [slug]);

  useEffect(() => {
    if (airline) document.title = `${airline.name} · Airline Routes`;
  }, [airline?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Take a copy from the server as the current state (on load, or when changed elsewhere). */
  function adopt(loaded: Airline) {
    const routes = dedupeRoutes(loaded.routes);
    const a = routes.length === loaded.routes.length ? loaded : { ...loaded, routes };
    synced.current = loaded;
    rev.current = loaded.rev || 0;
    latest.current = a;
    // Undo would otherwise step back over the other window's changes.
    past.current = [];
    future.current = [];
    setAirline(a);
    force((n) => n + 1);
    if (a !== loaded) {
      dirty.current = true;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 0);
    }
  }

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (inFlight.current) await inFlight.current.catch(() => {});
    if (!dirty.current || !latest.current || !synced.current) return;
    dirty.current = false;
    const sent = latest.current;
    const patch = diffAirline(synced.current, sent, rev.current);
    if (!patch) {
      setSave('saved');
      return;
    }
    setSave('saving');
    // keepalive lets a save finish even if the tab closes mid-request; browsers cap it at ~64 KB.
    const p = api.patch(slug, patch, JSON.stringify(patch).length < 60000);
    inFlight.current = p;
    try {
      const res = await p;
      synced.current = sent;
      rev.current = res.rev;
      retry.current = 0;
      setSaveError('');
      if (res.foreign || res.airline) stale.current = true; // someone else saved in between: their changes are merged in
      if (!dirty.current) {
        setSave('saved');
        if (stale.current) {
          inFlight.current = null;
          void refreshRef.current();
        }
      }
    } catch (e) {
      dirty.current = true;
      setSave('error');
      setSaveError((e as Error).message);
      // Network trouble or a server hiccup: try again, backing off.
      const status = (e as { status?: number }).status;
      if (!status || status >= 500 || status === 408 || status === 429) {
        retry.current = Math.min(30000, (retry.current || 1000) * 2);
        timer.current = window.setTimeout(() => void flushRef.current(), retry.current);
      }
    } finally {
      if (inFlight.current === p) inFlight.current = null;
    }
  }, [slug]);
  const flushRef = useRef(flush);
  flushRef.current = flush;

  /** Pick up changes saved in another window or device, once ours are saved. */
  const refreshing = useRef(false);
  const refresh = useCallback(async () => {
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      await flush();
      if (dirty.current || !synced.current) return;
      const r = await api.rev(slug).catch(() => null);
      if (!r || (r.rev === rev.current && !stale.current)) return;
      const fresh = await api.get(slug).catch(() => null);
      if (!fresh || dirty.current || inFlight.current) return;
      stale.current = false;
      adopt(fresh);
    } finally {
      refreshing.current = false;
    }
  }, [slug, flush]); // eslint-disable-line react-hooks/exhaustive-deps
  refreshRef.current = refresh;

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
      else void flush(); // leaving the page or switching apps: save now
    };
    const onFocus = () => void refresh();
    const tick = window.setInterval(() => document.visibilityState === 'visible' && void refresh(), 20000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.clearInterval(tick);
    };
  }, [refresh, flush]);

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
    // Closing the page: send whatever the server hasn't confirmed yet (re-sending a
    // change that's already in flight is harmless). keepalive survives the close.
    const sendNow = () => {
      if (!(dirty.current || inFlight.current) || !latest.current || !synced.current) return false;
      const patch = diffAirline(synced.current, latest.current, rev.current);
      if (!patch) return false;
      window.clearTimeout(timer.current);
      api.patch(slug, patch, JSON.stringify(patch).length < 60000).catch(() => {});
      return true;
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (sendNow()) e.preventDefault();
    };
    const onPageHide = () => void sendNow();
    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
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
      synced.current = saved;
      rev.current = saved.rev || 0;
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
  const editTabs: [Tab, string][] = [['routes', 'Routes'], ['fleet', 'Fleet'], ['seasons', 'Seasons'], ['details', 'Details']];

  return (
    <div className="airline" style={{ '--brand': airline.color } as React.CSSProperties}>
      {mobile ? (
        <header className="topbar mobile">
          <div className="m-row">
            <a className="home-link" href="/" onClick={backHandler('/')} aria-label="Back">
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
            {tabLink('airports', 'Airports')}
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
        <a className="home-link" href="/" onClick={backHandler('/')} title="Back" aria-label="Back">
          ←
        </a>
        <span className="airline-name">
          <span className="swatch" style={{ background: airline.color }} />
          {airline.name}
          {airline.iata && <span className="muted"> {airline.iata}</span>}
        </span>
        <nav className="tabs">
          {tabLink('routes', 'Routes')}
          {tabLink('fleet', 'Fleet')}
          {tabLink('seasons', 'Seasons')}
          {tabLink('details', 'Details')}
          <span className="sep" />
          {tabLink('view', 'Network view')}
          {tabLink('airports', 'Airports')}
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
      {tab === 'rotations' && <RotationsTab airline={airline} db={db} update={update} />}
      {tab === 'airports' && <AirportsTab airline={airline} db={db} update={update} code={arg} />}
      {tab === 'flight' && <FlightPage airline={airline} db={db} num={Number(arg)} />}
      {tab === 'aircraft' && <AircraftPage airline={airline} db={db} tail={decodeURIComponent(arg || '')} />}
      </Suspense>
    </div>
  );
}
