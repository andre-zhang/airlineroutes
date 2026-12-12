// Screenshot helper for manual review (not part of the test suite).
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const app = await createApp({ dataDir: mkdtempSync(path.join(tmpdir(), 'ar-shots-')), dev: false });
const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
const BASE = `http://localhost:${server.address().port}`;
const post = (u, b, m = 'POST') => fetch(BASE + '/api/airlines' + u, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const a = await post('', { name: 'CanJet', slug: 'canjet' });
const S = (count, per, ac) => ({ count, per, runs: Array(count).fill(ac) });
let i = 0;
const R = (from, to, base, supplements = []) => ({ id: `r${i++}`, from, to, base, supplements });
await post('/canjet', { ...a, iata: 'CJ', hubs: ['YYZ', 'YUL'], fleet: ['a350-900ulr', 'a220-300', 'a321neo', 'b787-9', 'a330-900', 'dash8-400'], routes: [
  R('YYZ', 'LHR', S(3, 'day', 'b787-9')), R('YYZ', 'CDG', S(1, 'day', 'b787-9')), R('YYZ', 'FRA', S(1, 'day', 'a330-900')),
  R('YYZ', 'NRT', S(1, 'day', 'b787-9')), R('YUL', 'CDG', S(2, 'day', 'a330-900')), R('YYZ', 'YUL', S(8, 'day', 'a220-300')),
  R('YYZ', 'YVR', S(5, 'day', 'a321neo')), R('YYZ', 'YOW', S(6, 'day', 'a220-300')), R('YYZ', 'CUN', S(5, 'week', 'a321neo'), [{ id: 's1', seasonId: 'winter-holidays', ...S(7, 'week', 'a321neo') }]),
  R('YYZ', 'YQT', S(2, 'day', 'dash8-400')), R('YUL', 'YQB', S(4, 'day', 'dash8-400')), R('YYZ', 'MCO', S(10, 'week', 'a321neo')), R('YYZ', 'SIN', S(1, 'day', 'a350-900ulr')),
] }, 'PUT');

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...require('playwright').devices['iPhone 13'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const out = (n, full = false) => page.screenshot({ path: `tests/screens/m-${n}.png`, fullPage: full });
const wide = async (n) => { const w = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (w[0] > w[1] + 1) console.log('OVERFLOW', n, w); };
const steps0 = (process.env.STEPS || 'home,routes,route,view,viewroute,board,flight,rotations,fleet,seasons,details').split(',');
const steps = steps0;
if (process.env.DEBUG) { await page.goto(`${BASE}/canjet`); await page.waitForURL(/view/); await page.locator('nav.m-tabs').getByRole('button', { name: /Edit/ }).click(); console.log(await page.locator('.m-menu').innerHTML()); await page.getByRole('link', { name: 'Routes' }).click(); await page.waitForTimeout(500); console.log(page.url(), await page.locator('.m-menu').count()); }
for (const st of steps) {
  if (st === 'home') { await page.goto(BASE); await page.waitForTimeout(500); }
  if (st === 'routes') { await page.goto(`${BASE}/canjet`); await page.waitForURL(/view/); await page.locator('.map svg path').first().waitFor(); await page.waitForTimeout(600); }
  if (st === 'route') { await page.goto(`${BASE}/canjet`); await page.locator('nav.m-tabs').getByRole('button', { name: /Edit/ }).click(); await page.getByRole('link', { name: 'Routes' }).click(); await page.locator('tr.route-row', { hasText: 'LHR' }).first().click(); await page.waitForTimeout(800); }
  if (st === 'view') { await page.goto(`${BASE}/canjet/view`); await page.waitForTimeout(900); }
  if (st === 'viewroute') { await page.goto(`${BASE}/canjet/view`); await page.locator('.m-route').first().click(); await page.waitForTimeout(900); }
  if (st === 'board') { await page.goto(`${BASE}/canjet/board`); await page.locator('.board table').waitFor(); }
  if (st === 'flight') { await page.goto(`${BASE}/canjet/flight/1`); await page.locator('.flight-head').waitFor(); await page.waitForTimeout(800); }
  if (st === 'rotations') { await page.goto(`${BASE}/canjet/rotations`); await page.getByRole('button', { name: 'Update' }).click(); await page.locator('.gantt').waitFor(); }
  if (st === 'gantt') { await page.goto(`${BASE}/canjet/rotations`); await page.getByRole('button', { name: 'Update' }).click(); await page.locator('.gantt').scrollIntoViewIfNeeded(); await page.locator('.gantt-scroll').evaluate((e) => (e.scrollLeft = 250)); await page.locator('button.g-label').first().click(); }
  if (st === 'ns') { await page.goto(`${BASE}/canjet/view`); await page.locator('.m-route', { hasText: 'YYZ ⇄ LHR' }).click(); await page.locator('.m-routes table.tt').waitFor(); await page.locator('.m-routes li.open').evaluate((e) => e.scrollIntoView()); await page.waitForTimeout(300); }
  if (st === 'fleet') { await page.goto(`${BASE}/canjet/fleet`); await page.waitForTimeout(500); }
  if (st === 'seasons') { await page.goto(`${BASE}/canjet/seasons`); await page.waitForTimeout(500); }
  if (st === 'details') { await page.goto(`${BASE}/canjet/details`); await page.waitForTimeout(500); }
  await wide(st);
  await out(st);
  if (process.env.FULL) await out(st + '-full', true);
}
console.log('errors', errors);
await browser.close();
server.close();
