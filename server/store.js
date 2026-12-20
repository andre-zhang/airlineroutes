import { promises as fs } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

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
  const now = new Date().toISOString();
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
    createdAt: now,
    updatedAt: now,
  };
}

const summary = (a) => ({ slug: a.slug, name: a.name, iata: a.iata, color: a.color, routes: a.routes.length, updatedAt: a.updatedAt });

/** Validate a create request. Returns { error, status } or { name, slug }. */
function checkCreate({ name, slug }) {
  name = String(name || '').trim();
  if (!name) return { status: 400, error: 'Name is required' };
  slug = slug ? String(slug).trim() : slugify(name);
  if (!slug) return { status: 400, error: 'Name needs at least one letter or number for the address' };
  if (!validSlug(slug)) return { status: 400, error: 'Invalid slug' };
  return { name, slug };
}

/** Merge an update into the stored airline. Returns { error, status } or { airline }. */
function merge(current, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { status: 400, error: 'Invalid body' };
  const next = { ...current, ...body, createdAt: current.createdAt, updatedAt: new Date().toISOString(), rev: (current.rev || 0) + 1 };
  if (!String(next.name || '').trim()) return { status: 400, error: 'Name is required' };
  for (const k of ['routes', 'fleet', 'seasons', 'hubs']) {
    if (!Array.isArray(next[k])) return { status: 400, error: `${k} must be an array` };
  }
  if (!validSlug(next.slug)) return { status: 400, error: 'Invalid slug' };
  return { airline: next };
}

const FIXED = new Set(['slug', 'createdAt', 'updatedAt', 'rev', 'routes']);

/**
 * Apply a client's changes to the stored airline, so two windows editing at
 * once don't overwrite each other: only the fields the client changed, and
 * only the routes it added, edited or deleted.
 *   { base, set: { field: value | null (delete) }, routes?: { upsert, remove, order } }
 * Returns { error, status } or { airline, foreign } where foreign says the
 * stored airline had changed since the client's base revision.
 */
export function applyPatch(current, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { status: 400, error: 'Invalid body' };
  const set = body.set && typeof body.set === 'object' ? body.set : {};
  const next = { ...current };
  for (const [k, v] of Object.entries(set)) {
    if (FIXED.has(k)) continue;
    if (v === null) delete next[k];
    else next[k] = v;
  }
  const rs = body.routes;
  if (rs && typeof rs === 'object') {
    if (![rs.upsert || [], rs.remove || [], rs.order || []].every(Array.isArray)) return { status: 400, error: 'routes must be arrays' };
    const byId = new Map(current.routes.map((r) => [r.id, r]));
    for (const r of rs.upsert || []) if (r && r.id) byId.set(r.id, r);
    for (const id of rs.remove || []) byId.delete(id);
    const out = [];
    const seen = new Set();
    const take = (id) => {
      if (seen.has(id) || !byId.has(id)) return;
      seen.add(id);
      out.push(byId.get(id));
    };
    for (const id of rs.order || []) take(id);
    for (const r of current.routes) take(r.id); // added elsewhere since
    for (const r of rs.upsert || []) if (r && r.id) take(r.id);
    next.routes = out;
  }
  // The aircraft plan is rebuilt by the app from the schedule; only its header is kept.
  if (next.rotations && typeof next.rotations === 'object' && 'aircraft' in next.rotations) {
    const { aircraft: _drop, ...head } = next.rotations; // eslint-disable-line no-unused-vars
    next.rotations = head;
  }
  // Merge onto `next` itself, so deleted fields stay deleted (it keeps current's createdAt and rev).
  const m = merge(next, { slug: current.slug });
  if (m.error) return m;
  return { airline: m.airline, foreign: (current.rev || 0) !== body.base };
}

/**
 * A patch checked and split for running inside the database: fields to set,
 * fields to delete, and the route changes. Returns { error, status } or the parts.
 */
export function patchParts(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { status: 400, error: 'Invalid body' };
  const set = body.set && typeof body.set === 'object' && !Array.isArray(body.set) ? body.set : {};
  const fields = {};
  const del = [];
  for (const [k, v] of Object.entries(set)) {
    if (FIXED.has(k)) continue;
    if (v === null) del.push(k);
    else fields[k] = v;
  }
  if ('name' in set && !String(set.name || '').trim()) return { status: 400, error: 'Name is required' };
  for (const k of ['fleet', 'seasons', 'hubs']) {
    if (k in set && !Array.isArray(set[k])) return { status: 400, error: `${k} must be an array` };
  }
  // The aircraft plan is rebuilt by the app from the schedule; only its header is kept.
  if (fields.rotations && typeof fields.rotations === 'object') {
    const { aircraft: _drop, ...head } = fields.rotations; // eslint-disable-line no-unused-vars
    fields.rotations = head;
  }
  let routes = null;
  const rs = body.routes;
  if (rs && typeof rs === 'object') {
    if (![rs.upsert || [], rs.remove || [], rs.order || []].every(Array.isArray)) return { status: 400, error: 'routes must be arrays' };
    const ups = new Map();
    for (const r of rs.upsert || []) if (r && r.id) ups.set(String(r.id), r); // the last copy of a route wins
    routes = { upsert: [...ups.values()], remove: (rs.remove || []).map(String), order: (rs.order || []).map(String) };
  }
  return { fields, del, routes, base: body.base };
}

export function createStore(opts) {
  return opts.databaseUrl ? createPgStore(opts.databaseUrl) : createFileStore(opts.dataDir);
}

// ---- JSON files ----------------------------------------------------------

export function createFileStore(dir) {
  const file = (slug) => path.join(dir, `${slug}.json`);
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
    kind: 'files',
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
        if (a) out.push(summary(a));
      }
      return out.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    },
    get: read,
    create(body) {
      return serial(async () => {
        const c = checkCreate(body);
        if (c.error) return c;
        if (await exists(c.slug)) return { status: 409, error: 'Slug already taken' };
        const airline = newAirline(c);
        await write(airline);
        return { airline };
      });
    },
    save(slug, body) {
      return serial(async () => {
        const current = await read(slug);
        if (!current) return { status: 404, error: 'Not found' };
        const m = merge(current, body);
        if (m.error) return m;
        const next = m.airline;
        if (next.slug !== slug) {
          if (await exists(next.slug)) return { status: 409, error: 'Slug already taken' };
          await write(next);
          await fs.unlink(file(slug));
        } else {
          await write(next);
        }
        return { airline: next };
      });
    },
    patch(slug, body) {
      return serial(async () => {
        const current = await read(slug);
        if (!current) return { status: 404, error: 'Not found' };
        const m = applyPatch(current, body);
        if (!m.error) await write(m.airline);
        return m;
      });
    },
    async rev(slug) {
      const a = await read(slug);
      return a ? { rev: a.rev || 0, updatedAt: a.updatedAt } : null;
    },
    remove(slug) {
      return serial(async () => {
        if (!validSlug(slug) || !(await exists(slug))) return false;
        await fs.unlink(file(slug));
        return true;
      });
    },
    async close() {},
  };
}

// ---- Postgres (e.g. Neon) ------------------------------------------------

export function createPgStore(databaseUrl) {
  let poolPromise = null;
  const pool = () => {
    if (!poolPromise) {
      poolPromise = (async () => {
        const local = /@(localhost|127\.0\.0\.1)[:/]/.test(databaseUrl) || databaseUrl.includes('host=/');
        const p = new pg.Pool({
          connectionString: databaseUrl,
          ssl: local || /sslmode=disable/.test(databaseUrl) ? undefined : { rejectUnauthorized: false },
          max: 5,
          connectionTimeoutMillis: 10000,
        });
        await p.query(`CREATE TABLE IF NOT EXISTS airlines (
          slug text PRIMARY KEY,
          data jsonb NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now()
        )`);
        return p;
      })().catch((e) => {
        poolPromise = null;
        throw e;
      });
    }
    return poolPromise;
  };

  async function tx(fn) {
    const client = await (await pool()).connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query(out && out.error ? 'ROLLBACK' : 'COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      if (e.code === '23505') return { status: 409, error: 'Slug already taken' };
      throw e;
    } finally {
      client.release();
    }
  }

  return {
    kind: 'postgres',
    async list() {
      const { rows } = await (await pool()).query(
        `SELECT slug, data->>'name' AS name, data->>'iata' AS iata, data->>'color' AS color,
                jsonb_array_length(data->'routes') AS routes, data->>'updatedAt' AS "updatedAt"
           FROM airlines ORDER BY updated_at DESC`,
      );
      return rows;
    },
    async get(slug) {
      if (!validSlug(slug)) return null;
      // Rows from older versions still carry the aircraft plan: leave it in the database.
      const { rows } = await (await pool()).query(`SELECT data #- '{rotations,aircraft}' AS data FROM airlines WHERE slug = $1`, [slug]);
      return rows[0]?.data ?? null;
    },
    async create(body) {
      const c = checkCreate(body);
      if (c.error) return c;
      const airline = newAirline(c);
      const { rowCount } = await (await pool()).query(
        'INSERT INTO airlines (slug, data) VALUES ($1, $2) ON CONFLICT (slug) DO NOTHING',
        [airline.slug, airline],
      );
      if (!rowCount) return { status: 409, error: 'Slug already taken' };
      return { airline };
    },
    save(slug, body) {
      if (!validSlug(slug)) return Promise.resolve({ status: 404, error: 'Not found' });
      return tx(async (db) => {
        const { rows } = await db.query(`SELECT data #- '{rotations,aircraft}' AS data FROM airlines WHERE slug = $1 FOR UPDATE`, [slug]);
        if (!rows.length) return { status: 404, error: 'Not found' };
        const m = merge(rows[0].data, body);
        if (m.error) return m;
        await db.query('UPDATE airlines SET slug = $2, data = $3, updated_at = now() WHERE slug = $1', [slug, m.airline.slug, m.airline]);
        return m;
      });
    },
    // Applied inside the database: the stored airline (hundreds of KB) is never
    // read out, so a save costs about what was sent. Same result as applyPatch.
    async patch(slug, body) {
      if (!validSlug(slug)) return { status: 404, error: 'Not found' };
      const p = patchParts(body);
      if (p.error) return p;
      const now = new Date().toISOString();
      const { rows } = await (await pool()).query(
        `WITH old AS (SELECT COALESCE((data->>'rev')::int, 0) AS rev FROM airlines WHERE slug = $1 FOR UPDATE)
         UPDATE airlines a SET
           data = jsonb_set(
             ((a.data - $2::text[]) || $3::jsonb) #- '{rotations,aircraft}',
             '{routes}',
             CASE WHEN $4::boolean THEN (
               SELECT COALESCE(jsonb_agg(m.r ORDER BY (o.pos IS NULL), o.pos, (m.cord IS NULL), m.cord, m.uord), '[]'::jsonb)
                 FROM (
                   SELECT COALESCE(u.r, c.r) AS r, COALESCE(c.r->>'id', u.r->>'id') AS id, c.ord AS cord, u.ord AS uord
                     FROM (SELECT r, ord FROM jsonb_array_elements(a.data->'routes') WITH ORDINALITY t(r, ord)) c
                     FULL JOIN (SELECT r, ord FROM jsonb_array_elements($5::jsonb) WITH ORDINALITY t(r, ord)) u
                       ON c.r->>'id' = u.r->>'id'
                 ) m
                 LEFT JOIN (SELECT id, min(pos) AS pos FROM unnest($7::text[]) WITH ORDINALITY o(id, pos) GROUP BY id) o ON o.id = m.id
                WHERE NOT (m.id = ANY($6::text[]))
             ) ELSE a.data->'routes' END
           ) || jsonb_build_object('rev', old.rev + 1, 'updatedAt', $8::text),
           updated_at = now()
         FROM old
         WHERE a.slug = $1
         RETURNING old.rev + 1 AS rev, old.rev AS "oldRev"`,
        [slug, p.del, p.fields, !!p.routes, JSON.stringify(p.routes?.upsert || []), p.routes?.remove || [], p.routes?.order || [], now],
      );
      if (!rows.length) return { status: 404, error: 'Not found' };
      const { rev, oldRev } = rows[0];
      return { airline: { rev, updatedAt: now }, foreign: oldRev !== p.base };
    },
    async rev(slug) {
      if (!validSlug(slug)) return null;
      const { rows } = await (await pool()).query(`SELECT COALESCE((data->>'rev')::int, 0) AS rev, data->>'updatedAt' AS "updatedAt" FROM airlines WHERE slug = $1`, [slug]);
      return rows[0] ?? null;
    },
    async remove(slug) {
      if (!validSlug(slug)) return false;
      const { rowCount } = await (await pool()).query('DELETE FROM airlines WHERE slug = $1', [slug]);
      return rowCount > 0;
    },
    async close() {
      if (poolPromise) await (await poolPromise).end();
    },
  };
}
