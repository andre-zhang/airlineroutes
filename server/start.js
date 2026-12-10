import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Load .env (e.g. DATABASE_URL) if present.
try {
  process.loadEnvFile(path.join(root, '.env'));
} catch {
  /* no .env */
}
const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT) || 5173;
const databaseUrl = process.env.DATABASE_URL || '';

const app = await createApp({ dev, databaseUrl, dataDir: process.env.DATA_DIR || path.join(root, 'data') });
app.listen(port, () => {
  console.log(`Airline Routes running at http://localhost:${port}`);
  console.log(databaseUrl ? 'Storage: Postgres (DATABASE_URL)' : `Storage: JSON files in ${process.env.DATA_DIR || 'data/'}`);
});
