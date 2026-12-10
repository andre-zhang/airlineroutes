import { describe, expect, it, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createFileStore, createPgStore } from './store.js';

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

  it('deletes', async () => {
    expect(await store.remove('ang')).toBe(true);
    expect(await store.remove('ang')).toBe(false);
    expect(await store.get('ang')).toBeNull();
  });
});
