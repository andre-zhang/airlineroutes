// Rough interaction timings on a big airline (not part of the test suite).
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';
const { chromium } = createRequire(import.meta.url)('playwright');

const N = Number(process.env.N || 300);
const app = await createApp({ dataDir: mkdtempSync(path.join(tmpdir(), 'ar-perf-')), dev: false });
const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
const BASE = `http://localhost:${server.address().port}`;
const post = (u, b, m = 'POST') => fetch(BASE + '/api/airlines' + u, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const ap = JSON.parse(readFileSync('public/airports.json', 'utf8')).airports.filter((r) => r[6] === 2 && r[7] === 1).map((r) => r[0]);
const hubs = ['YYZ', 'YUL', 'YVR'];
const types = ['a220-300', 'a321neo', 'b787-9', 'a330-900', 'dash8-400', 'b737-max8'];
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const routes = [];
const seen = new Set();
while (routes.length < N) {
  const from = hubs[Math.floor(rnd() * 3)];
  const to = ap[Math.floor(rnd() * ap.length)];
  const k = [from, to].sort().join();
  if (from === to || seen.has(k)) continue;
  seen.add(k);
  const count = 1 + Math.floor(rnd() * 4);
  const ac = types[Math.floor(rnd() * types.length)];
  routes.push({ id: `r${routes.length}`, from, to, base: { count, per: rnd() < 0.7 ? 'day' : 'week', runs: Array(count).fill(ac) }, supplements: [] });
}
const a = await post('', { name: 'Big', slug: 'big' });
await post('/big', { ...a, iata: 'BG', hubs, fleet: types, routes }, 'PUT');

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const cdp = await page.context().newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU || 4) });
await page.addInitScript(() => {
  window.__long = [];
  new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(e.duration))).observe({ type: 'longtask', buffered: true });
});
const PROFILE = process.env.PROFILE;
const time = async (label, fn) => {
  if (PROFILE && label.startsWith(PROFILE)) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start'); }
  await page.evaluate(() => (window.__long = []));
  const t = Date.now();
  await fn();
  const ms = Date.now() - t;
  const longs = await page.evaluate(() => window.__long);
  if (PROFILE && label.startsWith(PROFILE)) {
    const { profile } = await cdp.send('Profiler.stop');
    const self = new Map();
    const dt = profile.timeDeltas; const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    profile.samples.forEach((id, k) => { const n = byId.get(id); const f = n.callFrame; const key = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber}`; self.set(key, (self.get(key) || 0) + (dt[k] || 0) / 1000); });
    console.log([...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 18).map(([k, v]) => `   ${v.toFixed(0).padStart(5)}ms ${k}`).join('\n'));
  }
  console.log(`${label.padEnd(28)} ${String(ms).padStart(6)} ms   longest task ${Math.round(Math.max(0, ...longs))} ms`);
};
await time('load routes page', async () => {
  await page.goto(`${BASE}/big`);
  await page.evaluate(() => localStorage.setItem('airlineroutes:lastOrigin:big', 'YYZ'));
  await page.reload();
  await page.locator('tr.route-row').first().waitFor();
  await page.locator('.map .arc').first().waitFor({ state: 'attached' });
});
const to = page.getByRole('combobox', { name: 'To', exact: true });
const fresh = ap.filter((c) => !seen.has(['YYZ', c].sort().join()) && c !== 'YYZ').slice(0, 2);
for (const q of fresh) {
  await time(`add route (${q})`, async () => {
    await to.fill(q);
    await page.locator('.ac-list li').first().waitFor();
    await to.press('Enter');
    await page.locator('.new-route button.primary').click();
    await page.waitForFunction((q) => document.querySelector('.new-route .re-footer .muted')?.textContent?.includes(q), q);
  });
}
await time('type in filter (5 keys)', async () => {
  await page.getByLabel('Filter routes').pressSequentially('londo');
  await page.getByLabel('Filter routes').fill('');
});
await time('open a route', async () => {
  await page.locator('tr.route-row').nth(5).click();
  await page.locator('h4.bar', { hasText: 'Schedule' }).waitFor();
});
await time('change flights on route', async () => {
  const f = page.locator('.editor-panel input[aria-label=Flights]').first();
  await f.fill('3');
  await page.locator('.editor-panel .run').nth(2).waitFor();
});
await time('edit a time', async () => {
  const t = page.locator('.editor-panel input.time-input').first();
  await t.fill('1015');
  await t.press('Enter');
});
await time('hover map 30 moves', async () => {
  const box = await page.locator('.map svg').boundingBox();
  for (let i = 0; i < 30; i++) await page.mouse.move(box.x + 300 + i * 8, box.y + 150 + i * 3);
});
await time('network view', async () => {
  await page.getByRole('link', { name: 'Network view' }).click();
  await page.locator('.view-list tbody tr').first().waitFor();
});
await time('boards', async () => {
  await page.getByRole('link', { name: 'Boards' }).click();
  await page.locator('.board tbody tr').first().waitFor();
});
await time('back to routes', async () => {
  await page.getByRole('link', { name: 'Routes' }).click();
  await page.locator('tr.route-row').first().waitFor();
});
const size = await fetch(`${BASE}/api/airlines/big`).then((r) => r.text()).then((t) => t.length);
console.log('doc bytes', size);
await browser.close();
server.close();
