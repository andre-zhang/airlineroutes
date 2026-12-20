import express from 'express';

/** Express app serving the JSON API under /api. Shared by the local server and the Vercel function. */
export function createApiApp(store) {
  const app = express();
  const api = express.Router();
  api.use(express.json({ limit: '10mb' }));
  const h = (fn) => (req, res, next) => fn(req, res).catch(next);
  api.get('/health', h(async (_req, res) => {
    await store.list();
    res.json({ ok: true, storage: store.kind });
  }));
  api.get('/airlines', h(async (_req, res) => res.json(await store.list())));
  api.post('/airlines', h(async (req, res) => {
    const result = await store.create(req.body || {});
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.status(201).json(result.airline);
  }));
  api.get('/airlines/:slug', h(async (req, res) => {
    const airline = await store.get(req.params.slug);
    if (!airline) return res.status(404).json({ error: 'Not found' });
    res.set('Cache-Control', 'no-store').json(airline);
  }));
  api.put('/airlines/:slug', h(async (req, res) => {
    const result = await store.save(req.params.slug, req.body || {});
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.json(result.airline);
  }));
  // Save only what changed, merged into the latest stored copy.
  api.patch('/airlines/:slug', h(async (req, res) => {
    const result = await store.patch(req.params.slug, req.body || {});
    if (result.error) return res.status(result.status).json({ error: result.error });
    const a = result.airline;
    // Someone else changed it meanwhile: say so, and the app fetches the merged copy.
    res.json(result.foreign ? { rev: a.rev, updatedAt: a.updatedAt, foreign: true } : { rev: a.rev, updatedAt: a.updatedAt });
  }));
  // Cheap check for changes made elsewhere.
  api.get('/airlines/:slug/rev', h(async (req, res) => {
    const r = await store.rev(req.params.slug);
    if (!r) return res.status(404).json({ error: 'Not found' });
    res.set('Cache-Control', 'no-store').json(r);
  }));
  api.delete('/airlines/:slug', h(async (req, res) => {
    const ok = await store.remove(req.params.slug);
    if (!ok) return res.status(404).json({ error: 'Not found' });
    res.status(204).end();
  }));
  // eslint-disable-next-line no-unused-vars
  api.use((err, _req, res, _next) => {
    console.error(err);
    res.status(err.status || 500).json({ error: err.type === 'entity.parse.failed' ? 'Invalid JSON' : `Server error: ${err.message || err}` });
  });
  app.use('/api', api);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
  return app;
}
