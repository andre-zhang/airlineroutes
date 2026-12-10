import express from 'express';
import { createStore } from './store.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT) || 5173;
const dataDir = process.env.DATA_DIR || path.join(root, 'data');

export async function createApp({ dataDir, dev }) {
  const store = createStore(dataDir);
  const app = express();
  const api = express.Router();
  api.use(express.json({ limit: '10mb' }));
  const h = (fn) => (req, res, next) => fn(req, res).catch(next);
  api.get('/airlines', h(async (_req, res) => res.json(await store.list())));
  api.post('/airlines', h(async (req, res) => {
    const result = await store.create(req.body || {});
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.status(201).json(result.airline);
  }));
  api.get('/airlines/:slug', h(async (req, res) => {
    const airline = await store.get(req.params.slug);
    if (!airline) return res.status(404).json({ error: 'Not found' });
    res.json(airline);
  }));
  api.put('/airlines/:slug', h(async (req, res) => {
    const result = await store.save(req.params.slug, req.body || {});
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.json(result.airline);
  }));
  api.delete('/airlines/:slug', h(async (req, res) => {
    const ok = await store.remove(req.params.slug);
    if (!ok) return res.status(404).json({ error: 'Not found' });
    res.status(204).end();
  }));
  api.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({ error: err.type === 'entity.parse.failed' ? 'Invalid JSON' : err.message || 'Server error' });
  });
  app.use('/api', api);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  if (dev) {
    const { createServer } = await import('vite');
    const vite = await createServer({ root, server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const dist = path.join(root, 'dist');
    app.use(express.static(dist, { index: false }));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  return app;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const app = await createApp({ dataDir, dev });
  app.listen(port, () => console.log(`Airline Routes running at http://localhost:${port}`));
}
