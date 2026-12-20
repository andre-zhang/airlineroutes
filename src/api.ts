import type { Airline, AirlineSummary } from './lib/types';
import type { AirlinePatch } from './lib/sync';

async function req<T>(method: string, url: string, body?: unknown, keepalive = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      keepalive,
      signal: keepalive ? undefined : AbortSignal.timeout(20000),
    });
  } catch (e) {
    const timeout = (e as Error).name === 'TimeoutError';
    throw new Error(timeout ? 'The server took too long to respond' : 'Could not reach the server');
  }
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    if (isJson) msg = (await res.json().catch(() => ({}))).error || msg;
    throw Object.assign(new Error(msg), { status: res.status });
  }
  if (res.status === 204) return undefined as T;
  if (!isJson) throw new Error('The API returned a web page instead of data. Is the server (npm run dev) running?');
  return res.json();
}

export const api = {
  list: () => req<AirlineSummary[]>('GET', '/api/airlines'),
  create: (name: string, slug?: string) => req<Airline>('POST', '/api/airlines', { name, slug: slug || undefined }),
  get: (slug: string) => req<Airline>('GET', `/api/airlines/${encodeURIComponent(slug)}`),
  save: (slug: string, airline: Airline, keepalive = false) =>
    req<Airline>('PUT', `/api/airlines/${encodeURIComponent(slug)}`, airline, keepalive),
  /** Send only what changed; the server merges it into its latest copy. */
  patch: (slug: string, body: AirlinePatch, keepalive = false) =>
    req<{ rev: number; updatedAt: string; airline?: Airline; foreign?: boolean }>('PATCH', `/api/airlines/${encodeURIComponent(slug)}`, body, keepalive),
  rev: (slug: string) => req<{ rev: number; updatedAt: string }>('GET', `/api/airlines/${encodeURIComponent(slug)}/rev`),
  remove: (slug: string) => req<void>('DELETE', `/api/airlines/${encodeURIComponent(slug)}`),
};
