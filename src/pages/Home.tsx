import { useEffect, useState } from 'react';
import { formatStamp } from '../lib/time';
import { api } from '../api';
import type { AirlineSummary } from '../lib/types';
import { linkHandler, navigate } from '../router';
import { useSort } from '../lib/useSort';

const NONE: AirlineSummary[] = [];

export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
}

export function Home() {
  const [list, setList] = useState<AirlineSummary[] | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const homeSort = useSort(list ?? NONE, {
    name: (a) => a.name,
    slug: (a) => a.slug,
    routes: (a) => a.routes,
    updated: (a) => (a.updatedAt ? Date.parse(a.updatedAt) : undefined),
  });

  useEffect(() => {
    document.title = 'Airline Routes';
    api.list().then(setList, (e) => {
      setList([]);
      setError(e.message);
    });
  }, []);

  const effectiveSlug = slugTouched ? slug : slugify(name);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const a = await api.create(name.trim(), effectiveSlug);
      navigate(`/${a.slug}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="home">
      <h1>Airline Routes</h1>

      <form className="create" onSubmit={create}>
        <h2>New airline</h2>
        <div className="row">
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Northwind Air" autoFocus />
          </label>
          <label>
            Slug
            <input
              value={effectiveSlug}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-'));
              }}
              placeholder="northwind-air"
            />
          </label>
          <button className="primary" disabled={!name.trim() || !effectiveSlug || busy}>
            {busy ? 'Creating…' : 'Create'}
          </button>
        </div>
        {name.trim() && !effectiveSlug && <p className="error">Slug: letters, numbers, dashes</p>}
        {error && <p className="error">{error}</p>}
      </form>

      <h2>Airlines</h2>
      {list === null ? (
        <p className="muted">Loading…</p>
      ) : list.length === 0 ? (
        <p className="muted">None yet.</p>
      ) : (
        <table className="list">
          <thead>
            <tr>
              {homeSort.th('name', 'Name')}
              {homeSort.th('slug', 'Slug', 'm-hide')}
              {homeSort.th('routes', 'Routes', 'num')}
              {homeSort.th('updated', 'Updated', 'm-hide')}
            </tr>
          </thead>
          <tbody>
            {homeSort.sorted.map((a) => (
              <tr key={a.slug}>
                <td>
                  <span className="swatch" style={{ background: a.color }} />
                  <a href={`/${a.slug}`} onClick={linkHandler(`/${a.slug}`)}>
                    {a.name}
                  </a>
                  {a.iata && <span className="muted"> {a.iata}</span>}
                </td>
                <td className="mono m-hide">{a.slug}</td>
                <td className="num">{a.routes}</td>
                <td className="muted m-hide">{a.updatedAt ? formatStamp(a.updatedAt) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
