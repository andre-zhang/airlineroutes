import { promises as fs } from 'node:fs';
import path from 'node:path';

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const RESERVED = new Set(['api', 'assets', 'src', 'node_modules', '@vite', '@fs', '@id', '@react-refresh']);

export function validSlug(slug) {
  return typeof slug === 'string' && SLUG_RE.test(slug) && !RESERVED.has(slug);
}

export function slugify(text) {
  return String(text || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
}

const DEFAULT_SEASONS = [
  { id: 'summer', name: 'Summer peak', months: [6, 7, 8] },
  { id: 'winter-holidays', name: 'Winter holidays', months: [12, 1] },
  { id: 'spring', name: 'Spring break', months: [3, 4] },
  { id: 'ski', name: 'Ski season', months: [1, 2, 3] },
];

export function newAirline({ name, slug }) {
  return {
    slug,
    name,
    iata: '',
    icao: '',
    callsign: '',
    country: '',
    headquarters: '',
    hubs: [],
    color: '#c8102e',
    units: 'km',
    fleet: [],
    seasons: DEFAULT_SEASONS.map((s) => ({ ...s, months: [...s.months] })),
    routes: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function createStore(dir) {
  const file = (slug) => path.join(dir, `${slug}.json`);
  // Serialise writes so concurrent saves can't interleave.
  let queue = Promise.resolve();
  const serial = (fn) => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  };

  async function read(slug) {
    if (!validSlug(slug)) return null;
    try {
      return JSON.parse(await fs.readFile(file(slug), 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }

  async function write(airline) {
    await fs.mkdir(dir, { recursive: true });
    const tmp = file(airline.slug) + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(airline, null, 2));
    await fs.rename(tmp, file(airline.slug));
  }

  async function exists(slug) {
    try {
      await fs.access(file(slug));
      return true;
    } catch {
      return false;
    }
  }

  return {
    async list() {
      let names = [];
      try {
        names = await fs.readdir(dir);
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
      const out = [];
      for (const n of names) {
        if (!n.endsWith('.json')) continue;
        const a = await read(n.slice(0, -5));
        if (a) out.push({ slug: a.slug, name: a.name, iata: a.iata, color: a.color, routes: a.routes.length, updatedAt: a.updatedAt });
      }
      return out.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    },

    get: read,

    create({ name, slug }) {
      return serial(async () => {
        name = String(name || '').trim();
        if (!name) return { status: 400, error: 'Name is required' };
        slug = slug ? String(slug).trim() : slugify(name);
        if (!validSlug(slug)) return { status: 400, error: 'Invalid slug' };
        if (await exists(slug)) return { status: 409, error: 'Slug already taken' };
        const airline = newAirline({ name, slug });
        await write(airline);
        return { airline };
      });
    },

    save(slug, body) {
      return serial(async () => {
        const current = await read(slug);
        if (!current) return { status: 404, error: 'Not found' };
        if (typeof body !== 'object' || Array.isArray(body)) return { status: 400, error: 'Invalid body' };
        const next = { ...current, ...body, createdAt: current.createdAt, updatedAt: new Date().toISOString() };
        if (!String(next.name || '').trim()) return { status: 400, error: 'Name is required' };
        for (const k of ['routes', 'fleet', 'seasons', 'hubs']) {
          if (!Array.isArray(next[k])) return { status: 400, error: `${k} must be an array` };
        }
        const newSlug = next.slug;
        if (newSlug !== slug) {
          if (!validSlug(newSlug)) return { status: 400, error: 'Invalid slug' };
          if (await exists(newSlug)) return { status: 409, error: 'Slug already taken' };
          await write(next);
          await fs.unlink(file(slug));
        } else {
          await write(next);
        }
        return { airline: next };
      });
    },

    remove(slug) {
      return serial(async () => {
        if (!validSlug(slug) || !(await exists(slug))) return false;
        await fs.unlink(file(slug));
        return true;
      });
    },
  };
}
