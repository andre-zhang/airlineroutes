import type { Airline, AirlineSummary } from './lib/types';

async function req<T>(method: string, url: string, body?: unknown, keepalive = false): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    keepalive,
  });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = (await res.json()).error || msg;
    } catch {
      /* ignore */
    }
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export const api = {
  list: () => req<AirlineSummary[]>('GET', '/api/airlines'),
  create: (name: string, slug?: string) => req<Airline>('POST', '/api/airlines', { name, slug: slug || undefined }),
  get: (slug: string) => req<Airline>('GET', `/api/airlines/${encodeURIComponent(slug)}`),
  save: (slug: string, airline: Airline, keepalive = false) =>
    req<Airline>('PUT', `/api/airlines/${encodeURIComponent(slug)}`, airline, keepalive),
  remove: (slug: string) => req<void>('DELETE', `/api/airlines/${encodeURIComponent(slug)}`),
};
