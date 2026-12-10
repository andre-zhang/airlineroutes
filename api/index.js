// Vercel serverless function: every /api/* request is rewritten here (see vercel.json).
import { createApiApp } from '../server/api.js';
import { createPgStore } from '../server/store.js';

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';

const missing = (_req, res) => {
  res.statusCode = 500;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ error: 'DATABASE_URL is not set. Add it in Vercel → Project → Settings → Environment Variables, then redeploy.' }));
};

export default url ? createApiApp(createPgStore(url)) : missing;
