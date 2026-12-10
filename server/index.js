import express from 'express';
import { createStore } from './store.js';
import { createApiApp } from './api.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function createApp({ dataDir = path.join(root, 'data'), databaseUrl, dev = false } = {}) {
  const store = createStore({ dataDir, databaseUrl });
  const app = createApiApp(store);

  if (dev) {
    const { createServer } = await import('vite');
    const vite = await createServer({ root, server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const dist = path.join(root, 'dist');
    app.use(express.static(dist, { index: false }));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  app.locals.store = store;
  return app;
}
