// What a window sends when it saves: only the fields it changed since the copy
// it last synced, and only the routes it added, edited or deleted. The server
// merges this into its latest copy (server/store.js applyPatch), so edits made
// in another window or on another device at the same time are kept.

import type { Airline, Route } from './types';

export interface AirlinePatch {
  /** The server revision this window last synced. */
  base: number;
  /** Changed fields; null deletes one. */
  set: Record<string, unknown>;
  routes?: { upsert: Route[]; remove: string[]; order: string[] };
}

const FIXED = new Set(['slug', 'createdAt', 'updatedAt', 'rev', 'routes']);

/** Changes from base to next, or null if nothing changed. Relies on edits being immutable. */
export function diffAirline(base: Airline, next: Airline, rev: number): AirlinePatch | null {
  const set: Record<string, unknown> = {};
  const b = base as unknown as Record<string, unknown>;
  const n = next as unknown as Record<string, unknown>;
  for (const k of new Set([...Object.keys(b), ...Object.keys(n)])) {
    if (FIXED.has(k) || b[k] === n[k]) continue;
    set[k] = n[k] === undefined ? null : n[k];
    // The aircraft list is rebuilt from the schedule on each device; save only the plan's header.
    if (k === 'rotations' && n[k] && typeof n[k] === 'object' && 'aircraft' in (n[k] as object)) {
      const { aircraft: _drop, ...head } = n[k] as Record<string, unknown>; // eslint-disable-line @typescript-eslint/no-unused-vars
      set[k] = head;
    }
  }
  let routes: AirlinePatch['routes'];
  if (base.routes !== next.routes) {
    const before = new Map(base.routes.map((r) => [r.id, r]));
    const ids = new Set(next.routes.map((r) => r.id));
    routes = {
      upsert: next.routes.filter((r) => before.get(r.id) !== r),
      remove: base.routes.filter((r) => !ids.has(r.id)).map((r) => r.id),
      order: next.routes.map((r) => r.id),
    };
    if (!routes.upsert.length && !routes.remove.length && routes.order.join() === base.routes.map((r) => r.id).join()) routes = undefined;
  }
  if (!routes && !Object.keys(set).length) return null;
  return { base: rev, set, ...(routes ? { routes } : {}) };
}
