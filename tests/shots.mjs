// Screenshot helper for manual review (not part of the test suite).
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';
const { chromium } = createRequire(import.meta.url)('playwright');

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
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const out = (n) => page.screenshot({ path: `tests/screens/${n}.png` });
await page.goto(`${BASE}/canjet`);
await page.locator('tr.route-row', { hasText: 'YYZ ⇄ LHR' }).click();
await page.locator('.editor-panel').evaluate((el) => (el.scrollTop = 520));
await out('s-route-schedule');
await page.goto(`${BASE}/canjet/board`);
await page.locator('.board table').waitFor();
await out('s-board');
await page.locator('.board tbody tr').nth(3).click();
await page.locator('.flight-head').waitFor();
await page.waitForTimeout(800);
await out('s-flight');
await page.goto(`${BASE}/canjet/rotations`);
await page.getByRole('button', { name: 'Update' }).click();
await page.locator('.gantt').waitFor();
await out('s-rotations');
await page.locator('button.g-label').nth(12).click();
await page.getByRole('button', { name: 'Tue', exact: true }).click();
await page.locator('.tail-legs').scrollIntoViewIfNeeded();
await out('s-rotations-day');
await page.goto(`${BASE}/canjet/view`);
await page.locator('.view-list tbody tr').first().click();
await out('s-view');
console.log('errors', errors);
await browser.close();
server.close();
