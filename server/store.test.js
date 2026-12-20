import { describe, expect, it, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyPatch, createFileStore, createPgStore } from './store.js';

const backends = [['files', () => createFileStore(mkdtempSync(path.join(tmpdir(), 'ar-store-')))]];
if (process.env.TEST_DATABASE_URL) {
  backends.push(['postgres', () => createPgStore(process.env.TEST_DATABASE_URL)]);
}

describe.each(backends)('%s store', (_name, make) => {
  const store = make();
  afterAll(async () => {
    for (const a of await store.list()) await store.remove(a.slug);
    await store.close();
  });

  it('creates, lists, reads', async () => {
    const { airline } = await store.create({ name: 'Ångström Air' });
    expect(airline.slug).toBe('angstrom-air');
    expect(airline.seasons.length).toBe(4);
    expect((await store.get('angstrom-air')).name).toBe('Ångström Air');
    expect((await store.list()).map((a) => a.slug)).toContain('angstrom-air');
    expect(await store.get('nope')).toBeNull();
    expect(await store.get('../etc')).toBeNull();
  });

  it('rejects bad creates', async () => {
    expect((await store.create({ name: '' })).status).toBe(400);
    expect((await store.create({ name: '航空' })).status).toBe(400);
    expect((await store.create({ name: 'x', slug: 'api' })).status).toBe(400);
    expect((await store.create({ name: 'x', slug: 'Bad Slug' })).status).toBe(400);
    expect((await store.create({ name: 'Ångström Air' })).status).toBe(409);
  });

  it('saves and validates', async () => {
    const a = await store.get('angstrom-air');
    const r = await store.save('angstrom-air', { ...a, routes: [{ id: '1', from: 'LHR', to: 'JFK' }] });
    expect(r.airline.routes.length).toBe(1);
    expect((await store.get('angstrom-air')).routes.length).toBe(1);
    expect((await store.list()).find((x) => x.slug === 'angstrom-air').routes).toBe(1);
    expect((await store.save('angstrom-air', { routes: 'x' })).status).toBe(400);
    expect((await store.save('angstrom-air', { name: ' ' })).status).toBe(400);
    expect((await store.save('angstrom-air', [1])).status).toBe(400);
    expect((await store.save('missing', {})).status).toBe(404);
    expect((await store.get('angstrom-air')).createdAt).toBe(a.createdAt);
  });

  it('renames, refusing taken slugs', async () => {
    await store.create({ name: 'Other' });
    expect((await store.save('angstrom-air', { slug: 'other' })).status).toBe(409);
    expect((await store.save('angstrom-air', { slug: 'Bad!' })).status).toBe(400);
    const r = await store.save('angstrom-air', { slug: 'ang' });
    expect(r.airline.slug).toBe('ang');
    expect(await store.get('angstrom-air')).toBeNull();
    expect((await store.get('ang')).routes.length).toBe(1);
  });

  it('handles concurrent saves without losing the last write', async () => {
    const a = await store.get('ang');
    await Promise.all(Array.from({ length: 10 }, (_, i) => store.save('ang', { ...a, name: `n${i}` })));
    expect((await store.get('ang')).name).toMatch(/^n\d$/);
  });

  it('merges changes from two windows without losing either', async () => {
    const { airline } = await store.create({ name: 'Patchy' });
    const r = (id, n) => ({ id, from: 'YYZ', to: id, base: { count: n, per: 'day', runs: Array(n).fill('a320neo') }, supplements: [] });
    await store.save('patchy', { routes: [r('AAA', 1), r('BBB', 1), r('CCC', 1)] });
    const start = await store.get('patchy');
    expect(start.rev).toBeGreaterThan(airline.rev || 0);
    const rev = start.rev;
    // Window 1 edits BBB, adds DDD and a season; window 2 (same base) deletes AAA and sets cabins.
    const w1 = await store.patch('patchy', {
      base: rev,
      set: { seasons: [{ id: 's', name: 'S', months: [7] }] },
      routes: { upsert: [r('BBB', 4), r('DDD', 2)], remove: [], order: ['AAA', 'BBB', 'CCC', 'DDD'] },
    });
    expect(w1.foreign).toBe(false);
    const w2 = await store.patch('patchy', {
      base: rev,
      set: { cabins: { a320neo: { regular: { j: 12, w: 0, y: 150 } } }, retime: null },
      routes: { upsert: [], remove: ['AAA'], order: ['BBB', 'CCC'] },
    });
    expect(w2.foreign).toBe(true);
    const a = await store.get('patchy');
    expect(a.routes.map((x) => x.id)).toEqual(['BBB', 'CCC', 'DDD']);
    expect(a.routes[0].base.count).toBe(4);
    expect(a.seasons).toEqual([{ id: 's', name: 'S', months: [7] }]);
    expect(a.cabins.a320neo.regular.y).toBe(150);
    expect('retime' in a).toBe(false);
    expect(a.rev).toBe(rev + 2);
    expect(await store.rev('patchy')).toEqual({ rev: rev + 2, updatedAt: a.updatedAt });
    // Can't rename or swap out the id fields through a patch; bad bodies are refused.
    await store.patch('patchy', { base: a.rev, set: { slug: 'other', createdAt: 'x', name: 'Patchy 2' } });
    const b = await store.get('patchy');
    expect([b.slug, b.createdAt, b.name]).toEqual(['patchy', a.createdAt, 'Patchy 2']);
    expect((await store.patch('patchy', { base: 0, set: { name: '' } })).status).toBe(400);
    expect((await store.patch('patchy', { base: 0, routes: { upsert: 'x' } })).status).toBe(400);
    expect((await store.patch('nope', { base: 0, set: {} })).status).toBe(404);
  });

  it('applies random patches exactly as applyPatch does, and keeps no aircraft plan', async () => {
    await store.create({ name: 'Fuzz' });
    const rng = (() => { let x = 7; return () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648); })();
    const pick = (a) => a[Math.floor(rng() * a.length)];
    const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    const r = (id) => ({ id, from: 'YYZ', to: id, base: { count: 1 + Math.floor(rng() * 5), per: 'day', runs: [] }, supplements: [] });
    let mirror = await store.get('fuzz');
    for (let i = 0; i < 60; i++) {
      const cur = mirror.routes.map((x) => x.id);
      const order = [...new Set([...cur.filter(() => rng() > 0.2), ...ids.filter(() => rng() > 0.7)])].sort(() => rng() - 0.5);
      const body = {
        base: rng() > 0.3 ? mirror.rev || 0 : 999,
        set: {
          ...(rng() > 0.5 ? { color: pick(['#111', '#222', '#333']) } : {}),
          ...(rng() > 0.7 ? { retime: rng() > 0.5 ? null : { A: { 'base|0': { dep: 5 } } } } : {}),
          ...(rng() > 0.8 ? { rotations: { month: 7, signature: 's', aircraft: [{ tail: 'X' }] } } : {}),
          ...(rng() > 0.9 ? { slug: 'nope', rev: 1 } : {}),
        },
        ...(rng() > 0.3 ? { routes: { upsert: ids.filter(() => rng() > 0.6).map(r), remove: ids.filter(() => rng() > 0.85), order } } : {}),
      };
      const want = applyPatch(mirror, body);
      const got = await store.patch('fuzz', body);
      expect(got.foreign).toBe(want.foreign);
      mirror = want.airline;
      if (mirror.rotations) mirror = { ...mirror, rotations: (({ aircraft: _a, ...h }) => h)(mirror.rotations) };
      const stored = await store.get('fuzz');
      expect({ ...stored, updatedAt: 0 }).toEqual({ ...mirror, updatedAt: 0 });
      mirror = stored;
    }
    expect(mirror.routes.length).toBeGreaterThan(0);
  });

  it('deletes', async () => {
    expect(await store.remove('ang')).toBe(true);
    expect(await store.remove('ang')).toBe(false);
    expect(await store.get('ang')).toBeNull();
  });
});
