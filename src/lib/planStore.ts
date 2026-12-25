// Aircraft plans kept on this device between visits (IndexedDB), so a big
// airline's plan is worked out once per schedule rather than on every load.
import type { RotationSnapshot } from './types';
import { setRoutePlanStore, type PlannedRun } from './timetable';

declare const __BUILD__: string;
import { seedPlan, setPlanListener } from './rotations';

const DB = 'airline-routes';
const STORE = 'plans';
const KEEP = 8; // per airline: a few months/seasons and the last schedules
// Each deploy may work plans out differently: only use ones made by this build.
const BUILD = __BUILD__;

let opening: Promise<IDBDatabase | null> | null = null;
function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null); // private mode or no IndexedDB: just work them out
    }
  });
  return opening;
}

type Entry = { key: string; slug: string; build: string; at: number; plan: RotationSnapshot };

// Each route's planned times, by its content: one record per airline. Only the
// plans used this visit are written back, so old versions of routes drop out.
const ROUTES = '~routes|'; // '~' sorts after every slug, so never inside an airline's own range
type RouteEntry = { build: string; plans: [string, PlannedRun[]][] };
let routeSlug = '';
let routePlans = new Map<string, PlannedRun[]>();
let routeUsed = new Map<string, PlannedRun[]>();
let routeTimer = 0;
setRoutePlanStore({
  get(key) {
    const p = routePlans.get(key);
    if (p) routeUsed.set(key, p);
    return p;
  },
  set(key, plan) {
    routePlans.set(key, plan);
    routeUsed.set(key, plan);
    if (!routeSlug) return;
    window.clearTimeout(routeTimer);
    const slug = routeSlug;
    routeTimer = window.setTimeout(() => idle(() => saveRoutes(slug)), 1500);
  },
});

function saveRoutes(slug: string) {
  if (slug !== routeSlug) return;
  const plans = [...routeUsed];
  void open().then((db) => {
    if (!db) return;
    try {
      db.transaction(STORE, 'readwrite').objectStore(STORE).put({ build: BUILD, plans } satisfies RouteEntry, ROUTES + slug);
    } catch {
      /* only a cache */
    }
  });
}

const idle = (f: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(f, { timeout: 3000 }) : setTimeout(f, 500));

/** Seed this airline's saved plans into memory (call while it loads). */
export async function loadPlans(slug: string): Promise<void> {
  if (slug !== routeSlug) {
    routeSlug = slug;
    routePlans = new Map();
    routeUsed = new Map();
  }
  const db = await open();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const store = db.transaction(STORE).objectStore(STORE);
      const req = store.getAll(IDBKeyRange.bound(`${slug}|`, `${slug}|\uffff`));
      const rq = store.get(ROUTES + slug);
      let left = 2;
      const done = () => --left === 0 && resolve();
      req.onsuccess = () => {
        for (const e of req.result as Entry[]) if (e.build === BUILD) seedPlan(e.key, e.plan);
        done();
      };
      rq.onsuccess = () => {
        const e = rq.result as RouteEntry | undefined;
        if (e?.build === BUILD && slug === routeSlug) for (const [k, v] of e.plans) if (!routePlans.has(k)) routePlans.set(k, v);
        done();
      };
      req.onerror = done;
      rq.onerror = done;
    } catch {
      resolve();
    }
  });
}

function save(key: string, plan: RotationSnapshot) {
  const slug = key.slice(0, key.indexOf('|'));
  void open().then((db) => {
    if (!db) return;
    try {
      const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
      store.put({ key, slug, build: BUILD, at: Date.now(), plan } satisfies Entry, key);
      // Drop the oldest beyond KEEP for this airline.
      const all = store.getAll(IDBKeyRange.bound(`${slug}|`, `${slug}|\uffff`));
      all.onsuccess = () => {
        const old = (all.result as Entry[]).sort((a, b) => b.at - a.at).slice(KEEP);
        for (const e of old) store.delete(e.key);
      };
    } catch {
      /* full or unavailable: it is only a cache */
    }
  });
}

// After the page has drawn: copying a big plan takes a moment.
setPlanListener((key, plan) => idle(() => save(key, plan)));
