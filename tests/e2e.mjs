// End-to-end test: builds nothing, expects `npm run build` first. Starts its own server on a temp data dir.
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';
import assert from 'node:assert/strict';

// Uses whichever Playwright is installed (local or global).
const { chromium, devices } = createRequire(import.meta.url)('playwright');

// E2E_BASE_URL tests an already-running deployment (e.g. a Vercel preview); otherwise start a local server.
const dataDir = mkdtempSync(path.join(tmpdir(), 'airlineroutes-'));
let server = null;
let BASE = process.env.E2E_BASE_URL?.replace(/\/$/, '');
if (!BASE) {
  const app = await createApp({ dataDir, dev: false, databaseUrl: process.env.TEST_DATABASE_URL });
  server = await new Promise((r) => {
    const s = app.listen(0, () => r(s));
  });
  BASE = `http://localhost:${server.address().port}`;
}
// Start from an empty store. Never wipe a real deployment by accident.
if (process.env.E2E_BASE_URL && process.env.E2E_WIPE !== '1') {
  console.error('E2E_BASE_URL deletes every airline there. Set E2E_WIPE=1 to confirm.');
  process.exit(1);
}
for (const a of await (await fetch(`${BASE}/api/airlines`)).json()) {
  await fetch(`${BASE}/api/airlines/${a.slug}`, { method: 'DELETE' });
}
const shots = path.resolve('tests/screens');
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
page.on('dialog', (d) => d.accept());

let step = 0;
async function check(name, fn) {
  step++;
  try {
    await fn();
    console.log(`ok ${step} ${name}`);
  } catch (e) {
    await page.screenshot({ path: path.join(shots, `fail-${step}.png`) });
    console.error(`FAIL ${step} ${name}\n`, e);
    await cleanup(1);
  }
}
async function cleanup(code) {
  await browser.close();
  server?.close();
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(code);
}
const shot = (n) => page.screenshot({ path: path.join(shots, `${n}.png`) });
const saved = () => page.waitForSelector('.save-state.saved', { timeout: 5000 });
const routeCount = async () => {
  await page.locator('.routes-page').waitFor(); // after a navigation, wait for the page to load
  return page.locator('table.routes tbody tr.route-row').count();
};
const qaFrom = () => page.getByRole('combobox', { name: 'From', exact: true });
const qaTo = () => page.getByRole('combobox', { name: 'To', exact: true });
const api = (p) => page.evaluate((u) => fetch(u).then((r) => r.json()), `${BASE}/api/airlines/${p}`);

await check('home loads and creates airline', async () => {
  await page.goto(BASE);
  await page.getByText('None yet.').waitFor();
  await page.getByLabel('Name').fill('Northwind Air');
  assert.equal(await page.getByLabel('Slug').inputValue(), 'northwind-air');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.waitForURL(`${BASE}/northwind-air`);
  await page.locator('.map svg path.land').waitFor({ state: 'attached' });
  await page.getByRole('link', { name: 'Add aircraft to the fleet' }).waitFor();
});

await check('duplicate slug is rejected', async () => {
  await page.goto(BASE);
  await page.getByLabel('Name').fill('Northwind Air');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByText('Slug already taken').waitFor();
  await page.getByRole('link', { name: 'Northwind Air' }).click();
  await page.waitForURL(`${BASE}/northwind-air`);
});

await check('unknown slug shows not found', async () => {
  await page.goto(`${BASE}/does-not-exist`);
  await page.getByText('No airline at').waitFor();
});

await check('fleet: add aircraft from catalogue', async () => {
  await page.goto(`${BASE}/northwind-air/fleet`);
  for (const m of ['A320neo', '787-9', '777-300ER', 'Dash 8-400', 'A321XLR']) {
    await page.getByRole('button', { name: `Add ${m}`, exact: true }).click();
  }
  await page.getByLabel('Search aircraft').fill('comac');
  assert.equal(await page.locator('table.catalogue tbody tr').count(), 3);
  await page.getByLabel('Search aircraft').fill('');
  await page.getByLabel('Manufacturer').selectOption('Mitsubishi');
  assert.equal(await page.locator('table.catalogue tbody tr').count(), 5);
  const fleetRows = page.locator('section').first().locator('tbody tr');
  assert.equal(await fleetRows.count(), 5);
  await saved();
  await shot('fleet');
});

await check('details: code, hubs, colour, units', async () => {
  await page.getByRole('link', { name: 'Details' }).click();
  await page.getByLabel('IATA code').fill('nw1x');
  assert.equal(await page.getByLabel('IATA code').inputValue(), 'NW');
  const hub = page.getByRole('combobox', { name: 'Add hub' });
  await hub.fill('heathrow');
  await page.locator('.ac-list li').first().waitFor();
  await hub.press('Enter');
  await page.locator('.hub-chip', { hasText: 'LHR' }).waitFor();
  await page.getByRole('combobox', { name: 'Add hub' }).fill('manchester');
  await page.locator('.ac-list li').first().waitFor();
  await page.getByRole('combobox', { name: 'Add hub' }).press('Enter');
  await page.locator('.hub-chip', { hasText: 'MAN' }).waitFor();
  // adding the same hub twice is ignored
  await page.getByRole('combobox', { name: 'Add hub' }).fill('LHR');
  await page.getByRole('combobox', { name: 'Add hub' }).press('Enter');
  assert.equal(await page.locator('.hub-chip').count(), 2);
  await page.locator('input[type=color]').fill('#1a5fb4');
  await saved();
  const a = await api('northwind-air');
  assert.deepEqual(a.hubs, ['LHR', 'MAN']);
  assert.equal(a.iata, 'NW');
  assert.equal(a.color, '#1a5fb4');
  await shot('details');
});

const addRoute = async () => {
  // Enter in To picks the airport and moves focus to "Add route"; Enter again adds.
  await qaTo().press('Enter');
  await page.waitForFunction(() => document.activeElement?.textContent === 'Add route');
  await page.keyboard.press('Enter');
};
const np = () => page.locator('.new-route');

await check('new route: hub prefilled, Enter twice adds, form stays open', async () => {
  await page.getByRole('link', { name: 'Routes' }).click();
  await np().locator('.panel-title', { hasText: 'New route' }).waitFor();
  assert.match(await qaFrom().inputValue(), /^LHR/);
  await qaTo().fill('JFK');
  await page.locator('.ac-list li').first().waitFor();
  await addRoute();
  await page.getByText('Added LHR–JFK').waitFor();
  assert.equal(await routeCount(), 1);
  // the form stays ready for the next destination
  assert.equal(await qaTo().inputValue(), '');
  assert.ok(await qaTo().evaluate((el) => el === document.activeElement));
  for (const q of ['paris cdg', 'tokyo haneda', 'dubai', 'singapore changi']) {
    await qaTo().fill(q);
    await page.locator('.ac-list li').first().waitFor();
    await addRoute();
    await page.getByText(/^Added LHR–/).waitFor();
  }
  await page.getByText('Added LHR–SIN').waitFor();
  assert.equal(await routeCount(), 5);
  await saved();
  const a = await api('northwind-air');
  assert.deepEqual(a.routes.map((r) => `${r.from}-${r.to}`), ['LHR-JFK', 'LHR-CDG', 'LHR-HND', 'LHR-DXB', 'LHR-SIN']);
  // no explanatory clutter / second menu
  assert.equal(await page.locator('.quick-add').count(), 0);
});

await check('new route: duplicates rejected with link to existing', async () => {
  await qaTo().fill('JFK');
  await page.locator('.ac-list li').first().waitFor();
  await qaTo().press('Enter');
  await page.getByText('LHR–JFK exists.').waitFor();
  assert.ok(await np().getByRole('button', { name: 'Add route' }).isDisabled());
  await np().getByRole('button', { name: 'Open' }).click();
  await page.locator('.editor-panel .panel-title', { hasText: 'LHR ⇄ JFK' }).waitFor();
  await page.getByRole('button', { name: 'Close editor' }).click();
  await np().waitFor();
  assert.equal(await routeCount(), 5);
});

await check('new route: per-flight aircraft chosen before adding', async () => {
  await qaFrom().fill('manchester');
  await page.locator('.ac-list li').first().waitFor();
  await qaFrom().press('Enter');
  assert.ok(await qaTo().evaluate((el) => el === document.activeElement), 'focus moves to To');
  await qaTo().fill('dublin');
  await page.locator('.ac-list li').first().waitFor();
  await qaTo().press('Tab'); // pick without adding
  await np().locator('input[aria-label=Flights]').first().fill('4');
  assert.equal(await np().locator('.run').count(), 4);
  await np().locator('select[aria-label="Aircraft for all flights"]').selectOption({ label: 'Dash 8-400' });
  await np().getByRole('button', { name: 'Apply to all' }).click();
  await np().getByLabel('Daily flight 4 aircraft').selectOption({ label: 'A320neo' });
  // route facts appear as soon as both ends are set
  assert.match(await np().locator('.facts').innerText(), /Distance/);
  await np().getByRole('button', { name: 'Add route' }).click();
  await page.getByText('Added MAN–DUB').waitFor();
  assert.equal(await routeCount(), 6);
  await saved();
  const r = (await api('northwind-air')).routes.find((x) => x.from === 'MAN' && x.to === 'DUB');
  assert.deepEqual(r.base, { count: 4, per: 'day', runs: ['dash8-400', 'dash8-400', 'dash8-400', 'a320neo'] });
  await shot('new-route');
});

await check('table shows distance, block time and range warning', async () => {
  const row = page.locator('tr.route-row', { hasText: 'LHR ⇄ JFK' });
  const txt = await row.innerText();
  assert.match(txt, /5,5\d\d km/);
  assert.match(txt, /\dh \d\dm/);
  // A320neo can't fly LHR-HND / LHR-SIN
  assert.match(await page.locator('tr.route-row', { hasText: 'LHR ⇄ HND' }).innerText(), /range/);
  assert.doesNotMatch(await page.locator('tr.route-row', { hasText: 'LHR ⇄ CDG' }).innerText(), /range/);
});

await check('routes: Filters menu with country (either end)', async () => {
  await page.getByRole('button', { name: 'Filters' }).click();
  await page.getByLabel('Add country').selectOption('JP');
  assert.equal(await routeCount(), 1);
  await page.getByLabel('Add country').selectOption('IE'); // destination end
  assert.equal(await routeCount(), 2);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Add country').selectOption('GB'); // origin end
  assert.equal(await routeCount(), 6);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  assert.equal(await page.locator('.filters.pop').count(), 0);
  assert.equal(await routeCount(), 6);
});

await check('new route: origin remembered after reload, seasonal added up front', async () => {
  assert.match(await qaFrom().inputValue(), /^MAN/);
  await page.reload();
  await qaFrom().waitFor();
  assert.match(await qaFrom().inputValue(), /^MAN/);
  await qaTo().fill('chicago ohare');
  await page.locator('.ac-list li').first().waitFor();
  await qaTo().press('Tab');
  await np().locator('input[aria-label=Flights]').first().fill('5');
  // + and − step the count; the day/week toggle leaves it alone.
  await np().getByRole('button', { name: 'More flights' }).first().click();
  assert.equal(await np().locator('input[aria-label=Flights]').first().inputValue(), '6');
  await np().getByRole('button', { name: 'Fewer flights' }).first().click();
  assert.equal(await np().locator('input[aria-label=Flights]').first().inputValue(), '5');
  await np().getByRole('group', { name: 'Per' }).first().getByRole('button', { name: 'per week' }).click();
  assert.equal(await np().locator('input[aria-label=Flights]').first().inputValue(), '5');
  await np().locator('select[aria-label="Aircraft for all flights"]').selectOption({ label: 'B777-300ER' });
  await np().getByRole('button', { name: 'Apply to all' }).click();
  await np().getByRole('button', { name: '+ Seasonal flights' }).click();
  await np().locator('.supplement input[aria-label=Flights]').fill('2');
  await np().getByRole('button', { name: 'Add route' }).click();
  await page.getByText('Added MAN–ORD').waitFor();
  // more routes from London, 1/day
  await qaFrom().fill('LHR');
  await page.locator('.ac-list li').first().waitFor();
  await qaFrom().press('Enter');
  await np().getByRole('button', { name: /^Remove/ }).click();
  await np().getByRole('group', { name: 'Per' }).first().getByRole('button', { name: 'per day' }).click();
  for (const [q, ac, n] of [['LAX', 'B787-9', 1], ['sydney', 'A320neo', 1], ['boston', 'A320neo', 2], ['amsterdam', 'A320neo', 1]]) {
    await np().locator('input[aria-label=Flights]').first().fill(String(n));
    for (let i = 1; i <= n; i++) await np().getByLabel(`Daily flight ${i} aircraft`).selectOption({ label: ac });
    await qaTo().fill(q);
    await page.locator('.ac-list li').first().waitFor();
    await addRoute();
    await page.getByText(new RegExp(`^Added LHR–`)).waitFor();
  }
  await page.getByText('Added LHR–AMS').waitFor();
  assert.equal(await routeCount(), 11);
  await saved();
  const a = await api('northwind-air');
  const ord = a.routes.find((r) => r.from === 'MAN' && r.to === 'ORD');
  assert.deepEqual(ord.base, { count: 5, per: 'week', runs: Array(5).fill('b777-300er') });
  assert.equal(ord.supplements.length, 1);
  assert.equal(ord.supplements[0].count, 2);
  assert.equal(a.routes.find((r) => r.to === 'AMS').supplements.length, 0);
  assert.deepEqual(a.routes.find((r) => r.to === 'BOS').base.runs, ['a320neo', 'a320neo']);
  // the ORD seasonal extra is removed again so later counts hold
  await page.locator('tr.route-row', { hasText: 'MAN ⇄ ORD' }).click();
  await page.locator('.route-editor').getByRole('button', { name: /^Remove/ }).click();
  await page.getByRole('button', { name: 'Close editor' }).click();
  await shot('routes');
});

await check('route editor: frequency, per-run aircraft, apply to all', async () => {
  await page.locator('tr.route-row', { hasText: 'LHR ⇄ JFK' }).click();
  await page.locator('.editor-panel .panel-title', { hasText: 'LHR ⇄ JFK' }).waitFor();
  const ed = page.locator('.editor-panel .route-editor');
  // one flight: no "apply to all" row
  assert.equal(await ed.locator('.service').first().getByRole('button', { name: 'Apply to all' }).count(), 0);
  await ed.locator('.service').first().locator('input[aria-label=Flights]').fill('3');
  assert.equal(await ed.locator('.service').first().locator('.run').count(), 3);
  // runs are stacked vertically
  const ys = await ed.locator('.service').first().locator('.run select').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
  assert.ok(ys[0] < ys[1] && ys[1] < ys[2], 'runs stacked');
  await ed.locator('.service').first().locator('select[aria-label="Aircraft for all flights"]').selectOption({ label: 'B777-300ER' });
  await ed.locator('.service').first().getByRole('button', { name: 'Apply to all' }).click();
  await ed.getByLabel('Daily flight 2 aircraft').selectOption({ label: 'B787-9' });
  await saved();
  const r = (await api('northwind-air')).routes.find((x) => x.from === 'LHR' && x.to === 'JFK');
  assert.deepEqual(r.base.runs, ['b777-300er', 'b787-9', 'b777-300er']);
  const row = await page.locator('tr.route-row', { hasText: 'LHR ⇄ JFK' }).innerText();
  assert.match(row, /3\/day/);
  assert.match(row, /B777-300ER ×2, B787-9 ×1/);
  // shrinking keeps leading runs
  await ed.locator('.service').first().locator('input[aria-label=Flights]').fill('2');
  await ed.locator('.service').first().getByRole('button', { name: 'per week' }).click();
  await saved();
  const r2 = (await api('northwind-air')).routes.find((x) => x.from === 'LHR' && x.to === 'JFK');
  assert.deepEqual(r2.base, { count: 2, per: 'week', runs: ['b777-300er', 'b787-9'] });
  // invalid input doesn't break it
  await ed.locator('.service').first().locator('input[aria-label=Flights]').fill('');
  await ed.locator('.service').first().locator('input[aria-label=Flights]').blur();
  assert.equal(await ed.locator('.service').first().locator('input[aria-label=Flights]').inputValue(), '2');
  await ed.locator('.service').first().locator('input[aria-label=Flights]').fill('1');
  await ed.locator('.service').first().getByRole('button', { name: 'per day' }).click();
});

await check('route editor: seasonal supplements', async () => {
  const ed = page.locator('.route-editor');
  await ed.locator('h4.bar', { hasText: 'Seasonal' }).waitFor();
  await ed.getByRole('button', { name: '+ Seasonal flights' }).click();
  await ed.locator('.supplement').waitFor();
  assert.equal(await ed.locator('.supplement select[aria-label=Season]').inputValue(), 'summer');
  await ed.locator('.supplement input[aria-label=Flights]').fill('2');
  await ed.locator('.supplement').getByLabel('Daily flight 2 aircraft').selectOption({ label: 'B787-9' });
  await ed.getByRole('button', { name: '+ Seasonal flights' }).click();
  assert.equal(await ed.locator('.supplement').count(), 2);
  assert.equal(await ed.locator('.supplement select[aria-label=Season]').nth(1).inputValue(), 'winter-holidays');
  await ed.locator('.supplement').nth(1).getByRole('button', { name: /^Remove/ }).click();
  assert.equal(await ed.locator('.supplement').count(), 1);
  await saved();
  const r = (await api('northwind-air')).routes.find((x) => x.from === 'LHR' && x.to === 'JFK');
  assert.equal(r.supplements.length, 1);
  assert.deepEqual(r.supplements[0].runs, ['b777-300er', 'b787-9']);
  assert.match(await page.locator('tr.route-row', { hasText: 'LHR ⇄ JFK' }).innerText(), /\+2\/day Summer peak/);
  await shot('route-editor');
});

await check('route editor: change endpoints, guard duplicates', async () => {
  const ed = page.locator('.route-editor');
  // The airports are links; changing them is behind "Change".
  assert.match(await ed.locator('.re-links').innerText(), /LHR London[\s\S]*JFK New York/);
  await ed.getByRole('button', { name: 'Change' }).click();
  const dest = ed.getByRole('combobox', { name: 'To', exact: true });
  await dest.fill('CDG');
  await page.locator('.ac-list li').first().waitFor();
  await dest.press('Enter');
  await ed.getByText('LHR–CDG exists').waitFor();
  await dest.fill('newark');
  await page.locator('.ac-list li').first().waitFor();
  await dest.press('Enter');
  await page.locator('tr.route-row', { hasText: 'LHR ⇄ EWR' }).waitFor();
  await ed.locator('.re-links', { hasText: 'EWR' }).waitFor(); // back to links
  // undo the endpoint change with the toolbar button
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.locator('tr.route-row', { hasText: 'LHR ⇄ JFK' }).waitFor();
});

await check('map: arcs, airports and tooltip', async () => {
  await page.evaluate(() => window.scrollTo(0, 0));
  const arcs = await page.locator('.map .arc').count();
  assert.equal(arcs, 11);
  assert.equal(await page.locator('.map .arc-hit[data-pair="JFK-LHR"]').count(), 1);
  assert.ok(await page.locator('.map .ap.hub').count() === 2);
  const hit = page.locator('.map .arc-hit[data-pair="JFK-LHR"]');
  const box = await hit.boundingBox();
  assert.ok(box, 'arc visible');
  // hover the middle of the arc path
  const pt = await hit.evaluate((el) => {
    const p = el.getPointAtLength(el.getTotalLength() / 2);
    const m = el.getScreenCTM();
    return { x: p.x * m.a + m.e, y: p.y * m.d + m.f };
  });
  await hit.dispatchEvent('mousemove', { clientX: pt.x, clientY: pt.y, bubbles: true });
  await page.locator('.tooltip', { hasText: 'LHR ⇄ JFK' }).waitFor();
  assert.match(await page.locator('.tooltip').innerText(), /7h 43m B777-300ER/);
  await page.getByRole('button', { name: 'Close editor' }).click();
  await hit.dispatchEvent('click');
  await page.locator('.editor-panel .panel-title', { hasText: 'LHR ⇄ JFK' }).waitFor();
  assert.match(await page.locator('.route-editor .re-links').innerText(), /JFK New York/);
  await page.getByRole('button', { name: 'Close editor' }).click();
  await page.mouse.move(5, 500);
  // zoom buttons work without errors
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Fit' }).click();
});

await check('map: labels only on hover; clicking a city highlights its routes', async () => {
  await page.locator('.map .ap[data-iata=MAN]').waitFor();
  assert.equal(await page.locator('.map .labels text').count(), 0);
  const man = page.locator('.map .ap[data-iata=MAN] .ap-hit');
  await man.dispatchEvent('mousemove', { bubbles: true });
  await page.locator('.map .labels text[data-iata=MAN]').waitFor();
  assert.equal(await page.locator('.map .labels text').count(), 1);
  await man.dispatchEvent('mouseout', { bubbles: true });
  await page.waitForFunction(() => document.querySelectorAll('.map .labels text').length === 0);
  await man.dispatchEvent('click', { bubbles: true });
  assert.equal(await page.locator('.map .arc.focus').count(), 2); // MAN-DUB, MAN-ORD
  assert.equal(await page.locator('.map .arc.dim').count(), 9);
  assert.equal(await routeCount(), 2);
  // A clicked city is a Cities filter, as if picked in the Filters menu.
  await page.getByRole('button', { name: 'Filters 1' }).click();
  await page.locator('.filters .chip', { hasText: 'MAN' }).waitFor();
  await page.getByRole('button', { name: 'Done' }).click();
  await shot('focus');
  await man.dispatchEvent('click', { bubbles: true }); // click again clears
  assert.equal(await page.locator('.map .arc.dim').count(), 0);
  assert.equal(await routeCount(), 11);
  await man.dispatchEvent('click', { bubbles: true });
  await page.getByRole('button', { name: 'Filters 1' }).click();
  await page.getByRole('button', { name: 'Remove Cities MAN' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  assert.equal(await routeCount(), 11);
});

await check('editor panel can be resized by dragging', async () => {
  await page.locator('tr.route-row', { hasText: 'LHR ⇄ JFK' }).click();
  const panelEl = page.locator('.editor-panel');
  const w0 = (await panelEl.boundingBox()).width;
  const h = await page.locator('.resizer').boundingBox();
  await page.mouse.move(h.x + h.width / 2, h.y + 200);
  await page.mouse.down();
  await page.mouse.move(h.x - 150, h.y + 200, { steps: 5 });
  await page.mouse.up();
  const w1 = (await panelEl.boundingBox()).width;
  assert.ok(Math.abs(w1 - w0 - 150) < 6, `width ${w0} -> ${w1}`);
  await page.reload();
  // The open route is in the address, so it is still open after a reload.
  await page.locator('tr.route-row.open', { hasText: 'LHR ⇄ JFK' }).waitFor();
  assert.ok(Math.abs((await page.locator('.editor-panel').boundingBox()).width - w1) < 2, 'width remembered');
  await shot('route-editor-wide');
  await page.getByRole('button', { name: 'Close editor' }).click();
});

await check('filter and sort the table', async () => {
  // Search lives in the Filters menu, with the seats range.
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page.getByLabel('Search routes').fill('tokyo');
  assert.equal(await routeCount(), 1);
  await page.getByRole('button', { name: 'Filters 1' }).waitFor();
  await page.getByLabel('Search routes').fill('787');
  assert.ok((await routeCount()) >= 1);
  await page.getByLabel('Search routes').fill('');
  const nAll = await routeCount();
  await page.getByLabel('Minimum seats').fill('2000');
  const nBig = await routeCount();
  assert.ok(nBig >= 1 && nBig < nAll, `${nBig} of ${nAll} with 2000+ seats a week`);
  await page.getByLabel('Maximum seats').fill('1999');
  assert.equal(await routeCount(), 0);
  await page.getByLabel('Minimum seats').fill('');
  await page.getByLabel('Maximum seats').fill('');
  assert.equal(await routeCount(), nAll);
  await page.getByRole('button', { name: 'Done' }).click();
  await page.locator('th', { hasText: 'Distance' }).click();
  const first = await page.locator('tr.route-row td.strong').first().innerText();
  assert.equal(first, 'MAN ⇄ DUB');
  await page.locator('th', { hasText: 'Distance' }).click();
  const top = await page.locator('tr.route-row td.strong').first().innerText();
  assert.match(top, /SYD/);
  // Editing a route doesn't move it; clicking a header sorts afresh.
  await page.locator('th', { hasText: 'Trips' }).click(); // fewest flights first
  const names = page.locator('tr.route-row td.strong');
  const before = await names.allInnerTexts();
  const target = before[0];
  await page.locator('tr.route-row', { hasText: target }).first().locator('td').nth(1).click();
  const ed = page.locator('.route-editor');
  for (let i = 0; i < 12; i++) await ed.getByRole('button', { name: 'More flights' }).first().click();
  assert.deepEqual(await names.allInnerTexts(), before);
  await page.locator('th', { hasText: 'Trips' }).click(); // most flights first
  const after = await names.allInnerTexts();
  assert.notDeepEqual(after, before);
  assert.ok(after.indexOf(target) < after.length - 1, 'the edited route has more flights now, so it is no longer last');
  assert.equal(await page.getByRole('button', { name: 'Sort again' }).count(), 0);
  for (let i = 0; i < 12; i++) await ed.getByRole('button', { name: 'Fewer flights' }).first().click();
  await page.getByRole('button', { name: 'Close editor' }).click();
});

await check('batch: set aircraft, delete, undo/redo', async () => {
  await page.getByLabel('Select LHR-CDG').check();
  await page.getByLabel('Select LHR-AMS').check();
  await page.getByText('2 selected').waitFor();
  await page.locator('.batch select[aria-label="Batch aircraft"]').selectOption({ label: 'A321XLR' });
  await page.locator('.batch').getByRole('button', { name: 'Set aircraft' }).click();
  await saved();
  let a = await api('northwind-air');
  assert.deepEqual(a.routes.find((r) => r.to === 'CDG').base.runs, ['a321xlr']);
  await page.locator('.batch').getByRole('button', { name: 'Set premium heavy' }).click();
  await saved();
  a = await api('northwind-air');
  assert.equal(a.routes.find((r) => r.to === 'AMS').cabin, 'premium');
  assert.equal(await page.locator('tr.route-row', { hasText: 'LHR ⇄ AMS' }).locator('.tag.premium').count(), 1);
  await page.locator('.batch').getByRole('button', { name: 'Set regular' }).click();
  await saved();
  a = await api('northwind-air');
  assert.equal(a.routes.find((r) => r.to === 'AMS').cabin, undefined);
  await page.locator('.batch').getByRole('button', { name: 'Delete 2 routes' }).click();
  assert.equal(await routeCount(), 9);
  await page.keyboard.press('Control+z');
  assert.equal(await routeCount(), 11);
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await routeCount(), 9);
  await page.keyboard.press('Control+z');
  assert.equal(await routeCount(), 11);
  await saved();
  a = await api('northwind-air');
  assert.equal(a.routes.length, 11);
});

await check('schedule: hidden when adding, editable on a route', async () => {
  assert.equal(await np().locator('h4.bar', { hasText: 'Schedule' }).count(), 0);
  assert.equal(await np().locator('input.time-input').count(), 0);
  await page.locator('tr.route-row', { hasText: 'LHR ⇄ JFK' }).click();
  const ed = page.locator('.editor-panel');
  await ed.locator('h4.bar', { hasText: 'Schedule' }).waitFor();
  const dep = ed.getByLabel('NW1 departure');
  assert.match(await dep.inputValue(), /^\d\d:\d\d$/);
  await dep.fill('0940');
  await dep.press('Enter');
  assert.equal(await dep.inputValue(), '09:40');
  assert.match(await dep.getAttribute('class'), /\bset\b/);
  await saved();
  let r = (await api('northwind-air')).routes.find((x) => x.to === 'JFK');
  assert.deepEqual(r.base.times, [{ dep: 580 }]);
  // bad input reverts
  await dep.fill('25:99');
  await dep.press('Enter');
  assert.equal(await dep.inputValue(), '09:40');
  // return leg departs JFK: London time differs from local by the zone gap
  const ret = ed.getByLabel('NW2 departure');
  const localRet = await ret.inputValue();
  await ed.getByRole('button', { name: 'London' }).click();
  assert.notEqual(await ret.inputValue(), localRet);
  assert.equal(await dep.inputValue(), '09:40'); // LHR is home
  await ed.getByRole('button', { name: 'Local' }).click();
  assert.equal(await ret.inputValue(), localRet);
  await ed.getByRole('button', { name: 'Reset' }).click();
  await saved();
  r = (await api('northwind-air')).routes.find((x) => x.to === 'JFK');
  assert.equal(r.base.times, undefined);
  await shot('schedule');
  await page.getByRole('button', { name: 'Close editor' }).click();
});

await check('departure board, arrivals and flight page', async () => {
  // The board lives on each airport's page.
  await page.getByRole('link', { name: 'Airports' }).click();
  // Seats a day in the list match the airport's page.
  const lhrSeats = (await page.locator('table.airports tbody tr', { hasText: 'LHR' }).locator('td').nth(5).innerText()).trim();
  assert.match(lhrSeats, /^[\d,]+$/);
  await page.locator('table.airports tbody tr', { hasText: 'LHR' }).click();
  await page.waitForURL(`${BASE}/northwind-air/airports/LHR`);
  assert.match(await page.locator('.ap-stats').innerText(), new RegExp(`Seats a day\\s*${lhrSeats}\\b`));
  await page.locator('.airport-page .board').waitFor();
  assert.equal(await page.getByLabel('Airport').inputValue(), 'LHR');
  assert.equal(await page.getByLabel('Display name').count(), 0); // renaming is behind a button
  // Airport stats: routes, departures a day (and the busiest season), seats, countries, aircraft types.
  const stats = await page.locator('.ap-stats').innerText();
  assert.match(stats, /^Departures a day\s*\d+ \(12 in Summer/);
  assert.match(stats, /Routes\s*9\b/);
  assert.match(stats, /Seats a day/);
  assert.doesNotMatch(stats, /Busiest|Longest/);
  assert.equal(await page.locator('.board-more').count(), 0); // short days show every flight
  const rows = page.locator('.board tbody tr');
  await page.getByLabel('Date').fill('2026-01-14');
  assert.equal(await rows.count(), 10); // 9 routes from LHR, BOS twice a day
  const times = await page.locator('.board tbody td:first-child').allInnerTexts();
  assert.deepEqual(times, [...times].sort());
  await page.getByLabel('Date').fill('2026-07-15');
  assert.equal(await rows.count(), 12); // + JFK summer extras
  await page.getByRole('button', { name: 'Arrivals' }).click();
  assert.ok((await rows.count()) >= 9);
  await page.getByRole('button', { name: 'Departures' }).click();
  await shot('board');
  await page.getByLabel('Airport').selectOption('MAN');
  await page.waitForURL(`${BASE}/northwind-air/airports/MAN`);
  assert.match(await page.locator('.board-title').innerText(), /Manchester/);
  // English-speaking airports have no language switch; others can show the local language.
  assert.equal(await page.getByRole('group', { name: 'Board language' }).count(), 0);
  await page.getByLabel('Airport').selectOption('HND');
  await page.waitForURL(`${BASE}/northwind-air/airports/HND`);
  await page.getByRole('button', { name: '日本語' }).click();
  await page.locator('.board th', { hasText: '行先' }).waitFor();
  assert.match(await page.locator('.board-title').innerText(), /出発\s*東京 HND/);
  assert.match(await page.locator('.board tbody').innerText(), /ロンドン LHR/);
  await page.waitForTimeout(7000); // stays in Japanese
  assert.equal(await page.locator('.board th', { hasText: '行先' }).count(), 1);
  await page.reload(); // remembered
  await page.locator('.board th', { hasText: '行先' }).waitFor();
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.locator('.board th', { hasText: /^To$/ }).waitFor();
  assert.match(await page.locator('.board tbody').innerText(), /London LHR/);
  await page.getByLabel('Airport').selectOption('LHR');
  await page.waitForURL(`${BASE}/northwind-air/airports/LHR`);
  await page.locator('.board tbody tr', { has: page.locator('td.flt', { hasText: /^NW 1$/ }) }).click();
  await page.waitForURL(`${BASE}/northwind-air/flight/1`);
  assert.match(await page.locator('.flight-head').innerText(), /NW 1[\s\S]*LHR[\s\S]*JFK/);
  assert.equal(await page.locator('.upcoming tbody tr').count(), 7);
  await shot('flight');
  await page.getByRole('link', { name: 'NW 2' }).click();
  await page.waitForURL(`${BASE}/northwind-air/flight/2`);
  assert.match(await page.locator('.flight-head').innerText(), /JFK[\s\S]*LHR/);
  // Back goes to the page you came from, not up a level.
  await page.getByRole('link', { name: 'Back' }).click();
  await page.waitForURL(`${BASE}/northwind-air/flight/1`);
  await page.getByRole('link', { name: 'Back' }).click();
  await page.waitForURL(`${BASE}/northwind-air/airports/LHR`);
  await page.locator('.airport-page .board tbody tr').first().waitFor();
  await page.goForward();
  await page.waitForURL(`${BASE}/northwind-air/flight/1`);
  await page.getByRole('link', { name: 'NW 2' }).click();
  await page.waitForURL(`${BASE}/northwind-air/flight/2`);
  await page.getByRole('link', { name: 'Edit schedule' }).click();
  await page.locator('.editor-panel .panel-title', { hasText: 'LHR ⇄ JFK' }).waitFor();
  // From the route editor, an airport opens its page, and Back reopens the route.
  await page.locator('.route-editor .re-links a.re-ap', { hasText: 'JFK' }).click();
  await page.waitForURL(`${BASE}/northwind-air/airports/JFK`);
  await page.locator('.airport-page .board').waitFor();
  await page.getByRole('link', { name: 'Back' }).first().click();
  await page.locator('.editor-panel .panel-title', { hasText: 'LHR ⇄ JFK' }).waitFor();
  await page.getByRole('link', { name: 'Back' }).first().click();
  await page.waitForURL(`${BASE}/northwind-air/flight/2`);
  // Closing a route opened from another page goes back to that page; one opened
  // on the routes page just closes.
  await page.getByRole('link', { name: 'Edit schedule' }).click();
  await page.locator('.editor-panel .panel-title', { hasText: 'LHR ⇄ JFK' }).waitFor();
  await page.getByRole('button', { name: 'Close editor' }).click();
  await page.waitForURL(`${BASE}/northwind-air/flight/2`);
  await page.getByRole('link', { name: 'Edit schedule' }).click();
  await page.locator('.editor-panel .panel-title', { hasText: 'LHR ⇄ JFK' }).waitFor();
  await page.locator('tr.route-row', { hasText: 'LHR ⇄ CDG' }).locator('td.strong').click();
  await page.locator('.editor-panel .panel-title', { hasText: 'LHR ⇄ CDG' }).waitFor();
  await page.getByRole('button', { name: 'Close editor' }).click();
  await page.waitForURL(`${BASE}/northwind-air`);
  await page.locator('.editor-panel .panel-title', { hasText: 'New route' }).waitFor();
  // A page opened directly has nowhere to go back to, so Back goes up.
  await page.goto(`${BASE}/northwind-air/airports/MAN`);
  await page.locator('.airport-page > p a', { hasText: 'Back' }).click();
  await page.waitForURL(`${BASE}/northwind-air/airports`);
  // Old board addresses still work.
  await page.goto(`${BASE}/northwind-air/board/MAN`);
  await page.waitForURL(`${BASE}/northwind-air/airports/MAN`);
  await page.locator('.airport-page .board').waitFor();
  await page.goto(`${BASE}/northwind-air/flight/9999`);
  await page.getByText('No such flight.').waitFor();
});

await check('rotations: built only on Update', async () => {
  await page.getByRole('link', { name: 'Rotations' }).click();
  assert.equal(await page.locator('.gantt').count(), 0);
  await page.getByRole('button', { name: 'Update' }).click();
  await page.locator('.gantt').waitFor();
  const total = Number(await page.locator('.fleet-needed tr.total td').nth(1).innerText());
  assert.ok(total >= 6 && total <= 30, `total ${total}`);
  assert.equal(await page.locator('.g-row:not(.g-head)').count(), total);
  const tails = await page.locator('.g-label .mono').allInnerTexts();
  assert.ok(tails.every((t) => /^G-[A-Z]{4}$/.test(t)), tails.join());
  await saved();
  const a = await api('northwind-air');
  // Only the plan's header is saved; each device rebuilds the aircraft from the schedule.
  assert.equal(a.rotations.aircraft, undefined);
  assert.ok(a.rotations.signature && a.rotations.month);
  await page.reload();
  await page.locator('.gantt').waitFor();
  assert.deepEqual(await page.locator('.g-label .mono').allInnerTexts(), tails);
  assert.equal(await page.getByText(/Out of date/).count(), 0);
  // not an undoable edit (the page was reloaded just before, so history is empty)
  assert.ok(await page.getByRole('button', { name: 'Undo' }).isDisabled());
  await shot('rotations');
  assert.match(await page.locator('.g-bar').first().innerText(), /^[A-Z]{3}→[A-Z]{3}$/);
  await page.getByRole('button', { name: 'Wed', exact: true }).click();
  await shot('rotations-day');
  // A registration opens that aircraft's page: layout, week and schedule.
  const tail0 = await page.locator('a.g-label .mono').first().innerText();
  await page.locator('a.g-label').first().click();
  await page.waitForURL(`${BASE}/northwind-air/aircraft/${tail0}`);
  await page.locator('.aircraft-page .tail-legs tbody tr').first().waitFor();
  assert.match(await page.locator('.aircraft-page .flight-head').innerText(), new RegExp(tail0));
  const nLegs = await page.locator('.aircraft-page .tail-legs tbody tr').count();
  assert.equal(await page.locator('.ac-stats').count(), 0); // no summary stats
  assert.ok((await page.locator('.ac-track a').count()) >= nLegs);
  assert.match(await page.locator('.aircraft-page .tail-legs tbody tr').first().innerText(), /[A-Z]{3} → [A-Z]{3}/);
  await shot('aircraft');
  // Its flights open on a day this aircraft flies them.
  await page.locator('.aircraft-page .tail-legs tbody tr a').first().click();
  await page.waitForURL((u) => u.pathname.includes('/flight/') && /date=/.test(u.search));
  assert.equal(await page.locator('a.fp-reg').innerText(), tail0);
  await page.getByRole('link', { name: 'Back' }).first().click();
  await page.waitForURL(`${BASE}/northwind-air/aircraft/${tail0}`);
  await page.getByRole('link', { name: 'Back' }).first().click();
  await page.waitForURL(`${BASE}/northwind-air/rotations`);
  await page.locator('.gantt').waitFor();
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await page.getByLabel('Month').selectOption('2');
  await page.getByText(/Out of date/).waitFor();
  await page.locator('.g-bar[aria-label^="NW1 "]').first().click();
  await page.waitForURL(`${BASE}/northwind-air/flight/1`);
  assert.match(await page.locator('.upcoming tbody').innerText(), /G-[A-Z]{4}/);
  // The day's aircraft, and hopping along its flights.
  const card = page.locator('.fp-section', { has: page.locator('.fp-hops') });
  const reg = await card.locator('a.fp-reg').innerText();
  assert.match(reg, /^G-[A-Z]{4}$/);
  assert.equal(await page.locator('.upcoming tbody tr.on td.mono').innerText(), reg);
  const nextLabel = await card.getByRole('link', { name: /^Next flight/ }).getAttribute('aria-label');
  await card.getByRole('link', { name: /^Next flight/ }).click();
  await page.waitForURL((u) => /\/flight\/\d+$/.test(u.pathname) && /date=\d{4}-\d\d-\d\d/.test(u.search));
  assert.ok(nextLabel.endsWith(page.url().match(/flight\/(\d+)/)[1]), nextLabel);
  await page.locator('a.fp-reg', { hasText: reg }).waitFor();
  // It leaves from where flight 1 landed (JFK).
  assert.match(await page.locator('.fh-route .fh-ap').first().innerText(), /JFK/);
  await page.getByRole('link', { name: 'Previous flight NW 1' }).click();
  await page.waitForURL((u) => u.pathname === '/northwind-air/flight/1');
  await page.locator('a.fp-reg', { hasText: reg }).waitFor();
  // Tapping another day picks that day's aircraft.
  const second = page.locator('.upcoming tbody tr').nth(1);
  const secondReg = await second.locator('td.mono').innerText();
  const secondDate = await second.locator('td').first().innerText();
  await second.locator('td').first().click();
  // The picked day moves to the top of the list, highlighted, with its aircraft.
  await page.locator('.upcoming tbody tr.on', { hasText: secondDate }).waitFor();
  assert.equal(await page.locator('a.fp-reg').innerText(), secondReg);
  // Registrations link to the aircraft.
  await page.locator('.upcoming tbody tr.on a.tail-link').click();
  await page.waitForURL((u) => u.pathname === `/northwind-air/aircraft/${secondReg}` && /date=\d{4}-\d\d-\d\d/.test(u.search));
  await page.locator('.aircraft-page .tail-legs').waitFor();
  await page.goBack();
  // A route's timetable links each flight's aircraft to the jet flying it next.
  await page.goto(`${BASE}/northwind-air/view`);
  await page.locator('.view-list tbody tr', { hasText: 'LHR ⇄ JFK' }).click();
  await page.locator('table.tt td.acft a').first().click();
  await page.waitForURL((u) => u.pathname.startsWith('/northwind-air/aircraft/G-'));
  await page.locator('.aircraft-page').waitFor();
  await page.getByRole('link', { name: 'Routes' }).click();
});

await check('cabins: layouts, premium-heavy route, own fleet in rotations', async () => {
  await page.getByRole('link', { name: 'Fleet' }).click();
  await page.getByLabel('787-9 Regular business').fill('30');
  await page.getByLabel('787-9 Regular economy').fill('250');
  await page.getByLabel('787-9 Premium heavy business').fill('48');
  await page.getByLabel('787-9 Premium heavy premium economy').fill('42');
  await page.getByLabel('787-9 Premium heavy economy').fill('160');
  await saved();
  let a = await api('northwind-air');
  assert.deepEqual(a.cabins['b787-9'], { regular: { j: 30, w: 0, y: 250 }, premium: { j: 48, w: 42, y: 160 } });
  assert.match(await page.locator('tr.cabin-premium').filter({ has: page.getByLabel('787-9 Premium heavy business') }).innerText(), /250/);
  await page.getByRole('link', { name: 'Routes' }).click();
  await page.locator('tr.route-row', { hasText: 'LHR ⇄ LAX' }).click();
  const ed = page.locator('.editor-panel');
  await ed.getByRole('group', { name: 'Cabin' }).getByRole('button', { name: 'Premium heavy' }).click();
  await saved();
  a = await api('northwind-air');
  assert.equal(a.routes.find((r) => r.to === 'LAX').cabin, 'premium');
  await page.getByRole('link', { name: 'Rotations' }).click();
  await page.getByText(/Out of date/).waitFor();
  await page.getByRole('button', { name: 'Update' }).click();
  await page.locator('.fleet-needed td', { hasText: /787-9\s*Premium heavy/ }).waitFor();
  // Filter the chart to one type, from the menu or the fleet table.
  const all = await page.locator('.g-row:not(.g-head)').count();
  await page.getByLabel('Aircraft type').selectOption({ label: await page.getByLabel('Aircraft type').locator('option', { hasText: 'Premium heavy' }).first().innerText() });
  const prem = await page.locator('.g-row:not(.g-head)').count();
  assert.ok(prem > 0 && prem < all, `${prem} of ${all}`);
  assert.ok((await page.locator('.g-actype').allInnerTexts()).every((t) => /787-9\s*Prem/.test(t)));
  assert.equal(await page.locator('.g-type').count(), 0); // no type headings any more
  await page.getByLabel('Aircraft type').selectOption('');
  assert.equal(await page.locator('.g-row:not(.g-head)').count(), all);
  await page.locator('.fleet-needed tbody tr', { hasText: /787-9\s*Premium heavy/ }).click();
  assert.equal(await page.locator('.g-row:not(.g-head)').count(), prem);
  await page.locator('.fleet-needed tbody tr', { hasText: /787-9\s*Premium heavy/ }).click();
  assert.equal(await page.locator('.g-row:not(.g-head)').count(), all);
  await page.getByLabel('Aircraft type').selectOption({ index: 1 });
  const nType = await page.locator('.g-row:not(.g-head)').count();
  assert.ok(nType < all);
  // Into an aircraft and back: still filtered to that type.
  const type = await page.getByLabel('Aircraft type').inputValue();
  await page.locator('a.g-label').first().click();
  await page.waitForURL(/\/aircraft\//);
  await page.getByRole('link', { name: 'Back' }).first().click();
  await page.waitForURL(`${BASE}/northwind-air/rotations`);
  await page.locator('.gantt').waitFor();
  assert.equal(await page.getByLabel('Aircraft type').inputValue(), type);
  assert.equal(await page.locator('.g-row:not(.g-head)').count(), nType);
  await page.getByLabel('Aircraft type').selectOption('');
  // The week axis marks every 3 hours.
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  const axis = await page.locator('.g-head .g-track span').allInnerTexts();
  assert.deepEqual(axis.slice(0, 9), ['Mon', '3am', '6am', '9am', '12pm', '3pm', '6pm', '9pm', 'Tue']);
  assert.equal(axis.length, 56);
  await shot('rotations-premium');
  await page.locator('.g-bar[aria-label*="LAX"]').first().click();
  await page.locator('.cabin-bar').waitFor();
  assert.deepEqual(await page.locator('.cabin-bar span').allInnerTexts(), ['J 48', 'W 42', 'Y 160']);
  assert.match(await page.locator('.fp-section', { has: page.locator('.fp-label', { hasText: /^Aircraft/ }) }).innerText(), /250 seats/);
  await page.locator('.fp-ac .tag.premium', { hasText: 'Premium heavy' }).waitFor();
  // Rotations name each aircraft's type next to its registration.
  await page.goBack();
  await page.locator('.g-label .g-actype').first().waitFor();
  assert.match(await page.locator('a.g-label').first().innerText(), /[A-Z]-[A-Z]{4}\s+\S*\d/);
  await page.getByRole('link', { name: 'Routes' }).click();
});

await check('seasons: add, edit months, delete in-use season', async () => {
  await page.getByRole('link', { name: 'Seasons' }).click();
  await page.locator('.seasons-table tbody tr').first().waitFor();
  assert.equal(await page.locator('.seasons-table tbody tr').count(), 4);
  await page.getByRole('button', { name: '+ Season' }).click();
  const last = page.locator('.seasons-table tbody tr').last();
  await last.getByLabel('Season name').fill('Autumn');
  await last.getByLabel('Autumn Sep').click();
  await last.getByLabel('Autumn Oct').click();
  await last.getByLabel('Autumn Nov').click();
  await last.getByLabel('Autumn Oct').click();
  assert.match(await last.innerText(), /Sep, Nov/);
  const summer = page.locator('.seasons-table tbody tr').first();
  assert.match(await summer.innerText(), /Jun–Aug/);
  assert.match(await summer.innerText(), /\b1\b/);
  await saved();
  await shot('seasons');
  await summer.getByRole('button', { name: 'Delete' }).click(); // confirm auto-accepted
  assert.equal(await page.locator('.seasons-table tbody tr').count(), 4);
  await saved();
  const a = await api('northwind-air');
  assert.ok(a.routes.every((r) => r.supplements.length === 0));
  await page.keyboard.press('Control+z');
  await saved();
  const b = await api('northwind-air');
  assert.equal(b.routes.find((r) => r.from === 'LHR' && r.to === 'JFK').supplements.length, 1);
});

await check('fleet: remove aircraft in use clears runs', async () => {
  await page.getByRole('link', { name: 'Fleet' }).click();
  const row = page.locator('section').first().locator('tr', { hasText: 'A321XLR' });
  assert.match(await row.innerText(), /\b2\b/);
  await row.getByRole('button', { name: 'Remove' }).click();
  await saved();
  const a = await api('northwind-air');
  assert.ok(!a.fleet.includes('a321xlr'));
  assert.deepEqual(a.routes.find((r) => r.to === 'CDG').base.runs, ['']);
  await page.getByRole('link', { name: 'Routes' }).click();
  assert.match(await page.locator('tr.route-row', { hasText: 'LHR ⇄ CDG' }).innerText(), /unassigned/);
});

await check('view mode: filters', async () => {
  await page.getByRole('link', { name: 'Network view' }).click();
  await page.waitForURL(`${BASE}/northwind-air/view`);
  const arcs = async (n) => page.waitForFunction((n) => document.querySelectorAll('.map .arc').length === n, n);
  await arcs(11);
  assert.equal(await page.locator('.summary').count(), 0); // no facts block
  // Cities: a route matches at either end
  await page.getByLabel('Add cities').selectOption('MAN');
  await arcs(2);
  await page.getByRole('button', { name: 'Remove Cities MAN' }).click();
  await page.getByLabel('Add cities').selectOption('LHR');
  await arcs(9);
  // London (LON) stands for all its airports, which here is just LHR
  await page.getByRole('button', { name: 'Remove Cities LHR' }).click();
  assert.equal(await page.getByLabel('Add cities').locator('option[value="LON"]').count(), 0); // only one London airport flown
  await page.getByLabel('Add cities').selectOption('MAN');
  await page.getByLabel('Add cities').selectOption('LHR');
  await page.waitForFunction(() => { const n = document.querySelectorAll('.map .arc').length; return n >= 9 && n <= 11; });
  await page.getByRole('button', { name: 'Clear filters' }).click();
  // country: either end of the route
  await page.getByLabel('Add country').selectOption('IE');
  await arcs(1);
  await page.getByLabel('Add country').selectOption('JP');
  await arcs(2);
  await page.getByRole('button', { name: 'Remove Country Ireland' }).click();
  await arcs(1);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Long haul', { exact: true }).check();
  await page.waitForFunction(() => { const n = document.querySelectorAll('.map .arc').length; return n > 0 && n < 11; });
  await page.getByLabel('Ultra long haul').check();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Maximum distance').fill('1000');
  await arcs(3); // LHR-CDG, MAN-DUB, LHR-AMS
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.locator('.filters label.inline', { hasText: 'Dash 8-400' }).locator('input').check();
  await arcs(1);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await arcs(11);
  await page.getByLabel('Period').selectOption('7');
  assert.equal(await page.getByLabel('Period').locator('option:checked').innerText(), 'Jul');
  await page.getByLabel('Period').selectOption('0');
  await page.waitForTimeout(600);
  await shot('view');
});

await check('view mode: clicking airport highlights its routes', async () => {
  await page.locator('.map .ap[data-iata=MAN] .ap-hit').dispatchEvent('click', { bubbles: true });
  assert.equal(await page.locator('.map .arc.focus').count(), 2);
  assert.equal(await page.locator('.view-list tbody tr').count(), 2);
  assert.equal(await page.locator('.filters .chip', { hasText: 'MAN' }).count(), 1); // in the Cities filter
  await page.locator('.map .ap[data-iata=MAN] .ap-hit').dispatchEvent('click', { bubbles: true });
  assert.equal(await page.locator('.view-list tbody tr').count(), 11);
  assert.equal(await page.locator('.filters .chip').count(), 0);
});

await check('airports: rename, links both ways', async () => {
  // From a city name in the routes table to the airport page.
  await page.goto(`${BASE}/northwind-air`);
  await page.locator('tr.route-row', { hasText: 'LHR ⇄ HND' }).locator('a.ap-link', { hasText: 'Tokyo' }).click();
  await page.waitForURL(`${BASE}/northwind-air/airports/HND`);
  await page.locator('.airport-page').waitFor();
  assert.equal(await page.locator('.editor-panel').count(), 0);
  // Rename the display name only: the real airport name stays.
  const realName = await page.locator('.ap-sub').innerText();
  await page.getByRole('button', { name: 'Rename' }).click();
  await page.getByLabel('Display name').fill('Tokyo Bay');
  await page.locator('.airport-page h1', { hasText: 'Tokyo Bay' }).waitFor();
  assert.equal(await page.locator('.ap-sub').innerText(), realName);
  assert.match(realName, /Haneda/);
  await saved();
  const saved1 = (await api('northwind-air')).airportNames;
  assert.deepEqual(saved1, { HND: { city: 'Tokyo Bay' } });
  // Routes serving it link to the route editor.
  await page.locator('.airport-page tbody a', { hasText: 'LHR ⇄ HND' }).click();
  await page.waitForURL((u) => u.pathname === '/northwind-air');
  await page.locator('tr.route-row.open', { hasText: 'LHR ⇄ HND' }).waitFor();
  assert.match(await page.locator('tr.route-row', { hasText: 'LHR ⇄ HND' }).innerText(), /Tokyo Bay/);
  // The list, and clearing a name goes back to the original.
  await page.getByRole('link', { name: 'Airports' }).click();
  assert.ok((await page.locator('table.airports tbody tr').count()) >= 10);
  await page.locator('table.airports tbody tr', { hasText: 'HND' }).click();
  await page.waitForURL(`${BASE}/northwind-air/airports/HND`);
  await page.getByRole('button', { name: 'Rename' }).click();
  await page.getByLabel('Display name').fill('');
  await page.locator('.airport-page h1', { hasText: 'Tokyo' }).waitFor();
  await page.waitForFunction(async (u) => JSON.stringify((await (await fetch(u)).json()).airportNames) === '{}', `${BASE}/api/airlines/northwind-air`);
  // Board's city names link here too.
  await page.goto(`${BASE}/northwind-air/airports/LHR`);
  await page.locator('.board td.b-city a.ap-link', { hasText: 'Tokyo' }).first().click();
  await page.waitForURL(`${BASE}/northwind-air/airports/HND`);
});

await check('copy routes to another origin', async () => {
  await page.goto(`${BASE}/northwind-air`);
  await page.locator('tr.route-row').first().waitFor();
  const before = await api('northwind-air');
  const bos = before.routes.find((r) => r.to === 'BOS');
  await page.getByRole('button', { name: 'Copy routes' }).click();
  await page.locator('.copy-routes').getByText('Tick routes').waitFor();
  // In copy mode, clicking a row ticks it.
  for (const t of ['LHR ⇄ SYD', 'MAN ⇄ DUB', 'LHR ⇄ BOS']) await page.locator('tr.route-row', { hasText: t }).locator('td.mono').click();
  assert.equal(await page.locator('.editor-panel .panel-title', { hasText: 'Copy routes' }).count(), 1);
  await page.getByLabel('New origin').fill('MAN');
  await page.locator('.ac-list li').first().waitFor();
  await page.getByLabel('New origin').press('Enter');
  const panel = page.locator('.copy-routes');
  await panel.getByRole('button', { name: 'Create 2 routes' }).waitFor();
  assert.match(await panel.locator('tr', { hasText: 'MAN ⇄ DUB' }).innerText(), /Already flown/);
  assert.match(await panel.locator('tr', { hasText: 'MAN ⇄ SYD' }).innerText(), /A320neo .*can't fly/);
  assert.match(await panel.innerText(), /1 out of range/);
  // Leave one out, then put it back by ticking again.
  await panel.getByRole('button', { name: 'Leave out LHR-SYD' }).click();
  await panel.getByRole('button', { name: 'Create 1 route' }).waitFor();
  await page.locator('tr.route-row', { hasText: 'LHR ⇄ SYD' }).locator('td.mono').click();
  await panel.getByRole('button', { name: 'Create 2 routes' }).click();
  await saved();
  const after = await api('northwind-air');
  assert.equal(after.routes.length, before.routes.length + 2);
  const man = after.routes.find((r) => r.from === 'MAN' && r.to === 'BOS');
  assert.deepEqual(man.base, { count: bos.base.count, per: bos.base.per, runs: bos.base.runs });
  assert.ok(after.routes.find((r) => r.from === 'MAN' && r.to === 'SYD'));
  // The new routes are shown, ticked, with the range warning in the table.
  await page.getByText('2 selected').waitFor();
  assert.match(await page.locator('tr.route-row', { hasText: 'MAN ⇄ SYD' }).innerText(), /range/);
  // From a selection: Copy to another origin… opens the same panel.
  await page.locator('.batch').getByRole('button', { name: 'Copy to another origin…' }).click();
  await page.locator('.copy-routes').waitFor();
  await page.getByRole('button', { name: 'Cancel copying' }).click();
  await page.keyboard.press('Control+z');
  await saved();
  assert.equal((await api('northwind-air')).routes.length, before.routes.length);
  await page.getByRole('button', { name: 'Filters 1' }).click(); // the new origin was shown as a Cities filter
  await page.getByRole('button', { name: 'Remove Cities MAN' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
});

await check('tables: every column sorts', async () => {
  // Every header with a label sorts its table; a second click reverses it; rows unchanged.
  const sweep = async (url, ready) => {
    await page.goto(`${BASE}${url}`);
    await page.locator(ready).first().waitFor();
    for (const table of await page.locator('table').all()) {
      const ths = table.locator('thead th');
      const n = await ths.count();
      const rows = await table.locator('tbody tr').count();
      for (let i = 0; i < n; i++) {
        const th = ths.nth(i);
        const label = (await th.innerText()).trim();
        const blank = (await th.getAttribute('class'))?.includes('check') || (!label && !(await th.getAttribute('title')));
        if (blank) continue;
        assert.ok((await th.getAttribute('class'))?.includes('sortable'), `${url}: "${label}" is not sortable`);
        if (!(await th.isVisible())) continue;
        await th.click();
        const first = await th.getAttribute('aria-sort');
        assert.ok(first === 'ascending' || first === 'descending', `${url} ${label}: ${first}`);
        await th.click();
        assert.equal(await th.getAttribute('aria-sort'), first === 'ascending' ? 'descending' : 'ascending', `${url} ${label}`);
        assert.equal(await table.locator('tbody tr').count(), rows, `${url} ${label} rows`);
      }
    }
  };
  await sweep('/', 'table.list');
  await sweep('/northwind-air', 'tr.route-row');
  await sweep('/northwind-air/view', '.view-list tbody tr');
  await sweep('/northwind-air/fleet', 'table.catalogue');
  await sweep('/northwind-air/airports', 'table.airports tbody tr');
  await sweep('/northwind-air/airports/LHR', '.airport-page tbody tr');
  await sweep('/northwind-air/seasons', '.seasons-table tbody tr');
  await sweep('/northwind-air/flight/1', '.upcoming tbody tr');

  // Spot-check real orders.
  const col = (sel, i) => page.locator(`${sel} tbody tr`).evaluateAll((rs, i) => rs.map((r) => r.children[i]?.textContent.trim()), i);
  await page.goto(`${BASE}/northwind-air/airports`);
  const routesTh = page.locator('table.airports th', { hasText: 'Routes' });
  await routesTh.click();
  await routesTh.click();
  const counts = (await col('table.airports', 4)).map(Number);
  assert.deepEqual(counts, [...counts].sort((a, b) => b - a));
  await page.locator('table.airports th', { hasText: 'Code' }).click();
  const codes2 = await col('table.airports', 0);
  assert.deepEqual(codes2, [...codes2].sort());
  await page.goto(`${BASE}/northwind-air/fleet`);
  const seatTh = page.locator('table.catalogue th', { hasText: 'Seats' });
  await seatTh.click();
  const seats = (await col('table.catalogue', 4)).map(Number);
  assert.deepEqual(seats, [...seats].sort((a, b) => a - b));
  await page.goto(`${BASE}/northwind-air/airports/LHR`);
  await page.locator('.board tbody tr').first().waitFor();
  await page.locator('.board th', { hasText: 'Flight' }).click();
  await page.locator('.board th', { hasText: 'Flight' }).click();
  const nums = (await col('.board', 1)).map((t) => Number(t.replace(/\D/g, '')));
  assert.deepEqual(nums, [...nums].sort((a, b) => b - a));
  // The route timetable keeps round trips together when sorted.
  await page.goto(`${BASE}/northwind-air/view`);
  await page.locator('.view-list tbody tr', { hasText: 'LHR ⇄ JFK' }).click();
  const tt = page.locator('table.tt');
  await tt.waitFor();
  await tt.locator('th', { hasText: 'Flight' }).click();
  await tt.locator('th', { hasText: 'Flight' }).click();
  // Trips are sorted within each group (year-round, then each season).
  const groups = await tt.locator('tbody').evaluateAll((bs) => {
    const out = [[]];
    for (const b of bs) {
      if (b.querySelector('.tt-group')) { if (out[out.length - 1].length) out.push([]); continue; }
      out[out.length - 1].push([...b.querySelectorAll('td.flt')].map((t) => Number(t.textContent.replace(/\D/g, ''))));
    }
    return out;
  });
  assert.ok(groups.flat().length >= 2);
  for (const g of groups) {
    for (const [o, r] of g) assert.equal(r, o + 1);
    const outs = g.map((t) => t[0]);
    assert.deepEqual(outs, [...outs].sort((a, b) => b - a));
  }
});

await check('saving: two windows keep each other\'s changes; leaving at once still saves', async () => {
  const seasons0 = (await api('northwind-air')).seasons;
  await page.goto(`${BASE}/northwind-air/seasons`);
  await page.locator('.seasons-table tbody tr').first().waitFor();
  const other = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await other.goto(`${BASE}/northwind-air/fleet`);
  await other.locator('table.cabins').waitFor();
  // Window 1 adds a season; window 2, still holding the old copy, edits cabins.
  await page.getByRole('button', { name: '+ Season' }).click();
  await saved();
  await other.getByLabel('A320neo Regular economy').fill('174');
  await other.waitForSelector('.save-state.saved');
  await page.waitForFunction(async (u) => {
    const a = await (await fetch(u)).json();
    return a.cabins?.a320neo?.regular?.y === 174;
  }, `${BASE}/api/airlines/northwind-air`);
  let a = await api('northwind-air');
  assert.equal(a.seasons.length, seasons0.length + 1, 'the other window must not drop the new season');
  // Window 2 picks up the new season on its own.
  await other.getByRole('link', { name: 'Seasons' }).click();
  await other.waitForFunction((n) => document.querySelectorAll('.seasons-table tbody tr').length === n, seasons0.length + 1, { timeout: 10000 });
  // Window 1 sees window 2's cabins once it's back in focus.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.getByRole('link', { name: 'Fleet' }).click();
  assert.equal(await page.getByLabel('A320neo Regular economy').inputValue(), '174');
  await other.close();
  // A change made just before leaving the page is still saved.
  await page.getByRole('link', { name: 'Seasons' }).click();
  await page.locator('.seasons-table tbody tr').first().waitFor();
  await page.getByRole('button', { name: '+ Season' }).click();
  await page.goto(`${BASE}/`);
  await page.waitForFunction(async ([u, n]) => (await (await fetch(u)).json()).seasons.length === n, [`${BASE}/api/airlines/northwind-air`, seasons0.length + 2]);
  // Put things back for the tests that follow.
  a = await api('northwind-air');
  await page.evaluate(([u, body]) => fetch(u, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), [`${BASE}/api/airlines/northwind-air`, { base: a.rev, set: { seasons: seasons0, cabins: {} } }]);
});

await check('persistence across reload', async () => {
  await page.goto(`${BASE}/northwind-air/view`);
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('.map .arc').length === 11);
  await page.goto(`${BASE}/northwind-air`);
  assert.equal(await routeCount(), 11);
});

await check('rename slug', async () => {
  await page.getByRole('link', { name: 'Details' }).click();
  await page.getByLabel('Slug').fill('Bad Slug!');
  await page.getByRole('button', { name: 'Change' }).click();
  await page.getByText('Lowercase letters, numbers, dashes').waitFor();
  await page.getByLabel('Slug').fill('northwind');
  await page.getByRole('button', { name: 'Change' }).click();
  await page.waitForURL(`${BASE}/northwind/details`);
  await page.getByRole('link', { name: 'Routes' }).click();
  assert.equal(await routeCount(), 11);
  const res = await page.evaluate((u) => fetch(u).then((r) => r.status), `${BASE}/api/airlines/northwind-air`);
  assert.equal(res, 404);
});

await check('fast edits all persist (autosave race)', async () => {
  for (const q of ['berlin', 'rome fiumicino', 'madrid', 'lisbon', 'athens']) {
    await qaTo().fill(q);
    await page.locator('.ac-list li').first().waitFor();
    await addRoute();
    await page.getByText(/^Added LHR–/).waitFor();
  }
  await page.goto(`${BASE}/`); // navigate away immediately
  await page.waitForTimeout(800);
  const a = await api('northwind');
  assert.equal(a.routes.length, 16);
});

await check('old one-way data is merged into two-way routes', async () => {
  const send = (m, u, b) => page.evaluate(([m, u, b]) => fetch(u, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json()), [m, `${BASE}/api/airlines${u}`, b]);
  const a = await send('POST', '', { name: 'Legacy' });
  const svc = { count: 1, per: 'day', runs: [''] };
  await send('PUT', '/legacy', { ...a, routes: [
    { id: '1', from: 'LHR', to: 'JFK', base: svc, supplements: [] },
    { id: '2', from: 'JFK', to: 'LHR', base: svc, supplements: [] },
    { id: '3', from: 'LHR', to: 'CDG', base: svc, supplements: [] },
  ] });
  await page.goto(`${BASE}/legacy`);
  await page.locator('tr.route-row').first().waitFor();
  assert.equal(await routeCount(), 2);
  // no hub and nothing remembered: origin comes from the newest route
  assert.match(await qaFrom().inputValue(), /^LHR/);
  await saved();
  assert.deepEqual((await api('legacy')).routes.map((r) => r.id), ['1', '3']);
});

await check('names without latin letters ask for a slug', async () => {
  await page.goto(BASE);
  await page.getByLabel('Name').fill('航空');
  await page.getByText('Slug: letters, numbers, dashes').waitFor();
  assert.ok(await page.getByRole('button', { name: 'Create' }).isDisabled());
  await page.getByLabel('Slug').fill('Kou Kuu');
  assert.equal(await page.getByLabel('Slug').inputValue(), 'kou-kuu');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.waitForURL(`${BASE}/kou-kuu`);
  await page.locator('.map svg path.land').waitFor({ state: 'attached' });
});

await check('phone: view-first layout, editing behind menus', async () => {
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const m = await ctx.newPage();
  m.on('pageerror', (e) => errors.push(e.message));
  const noOverflow = async (what) => {
    const [sw, w] = await m.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    assert.ok(sw <= w + 1, `${what} overflows sideways: ${sw} > ${w}`);
  };
  // Opens on the map, not the editor.
  await m.goto(`${BASE}/northwind`);
  await m.waitForURL(`${BASE}/northwind/view`);
  await m.locator('.map svg path.land').waitFor({ state: 'attached' });
  assert.equal(await m.locator('nav.tabs').count(), 0);
  assert.equal(await m.getByRole('link', { name: 'Map' }).getAttribute('class'), 'active');
  await noOverflow('map view');
  // Filters live in a sheet.
  assert.ok(!(await m.getByLabel('Period').isVisible()));
  await m.getByRole('button', { name: 'Filters' }).click();
  // Sort lives in the sheet too: daily seats, most first, then fewest first.
  const codesNow = async () => (await m.locator('.m-routes .m-route .mono').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  const byCode = await codesNow();
  await m.getByLabel('Sort by').selectOption('seats');
  const most = await codesNow();
  assert.notDeepEqual(most, byCode);
  await m.getByRole('button', { name: 'Fewest first' }).click();
  assert.notDeepEqual(await codesNow(), most);
  // Distance and flight time: longest first, then shortest first.
  for (const key of ['distance', 'block']) {
    await m.getByLabel('Sort by').selectOption(key);
    const longest = await codesNow();
    assert.notDeepEqual(longest, byCode);
    await m.getByRole('button', { name: 'Shortest first' }).click();
    assert.deepEqual(await codesNow(), [...longest].reverse());
  }
  assert.deepEqual(await m.getByLabel('Sort by').locator('option').allInnerTexts(), ['Airport name', 'Airport code', 'Date added', 'Distance', 'Flight time', 'Daily trips', 'Daily seats']);
  await m.getByLabel('Sort by').selectOption('route');
  assert.deepEqual(await codesNow(), byCode);
  // Premium heavy only.
  await m.getByText('Premium heavy only').click();
  const nPremium = await m.locator('.m-routes .m-route').count();
  assert.ok(nPremium >= 1 && nPremium < byCode.length, `${nPremium} premium-heavy of ${byCode.length}`); // set up in the cabins test
  await m.getByText('Premium heavy only').click();
  await m.getByLabel('Period').selectOption('7');
  await m.getByRole('button', { name: 'Done' }).click();
  assert.ok(!(await m.getByLabel('Period').isVisible()));
  await m.getByRole('button', { name: 'Filters 1' }).waitFor();
  // Route list as cards; tapping shows its flights.
  const card = m.locator('.m-route').first();
  await card.click();
  await m.locator('.m-routes table.tt').waitFor();
  assert.equal(await m.locator('.m-routes input.time-input').count(), 0); // read-only here
  await noOverflow('route timetable');
  // Tapping the open card's codes goes to that route's editor.
  const codes = (await m.locator('.m-edit-link').innerText()).match(/[A-Z]{3} ⇄ [A-Z]{3}/)[0];
  await m.locator('.m-edit-link').click();
  await m.waitForURL((u) => u.pathname === '/northwind' && /route=/.test(u.search));
  await m.locator('.editor-panel.sheet').waitFor();
  assert.match(await m.locator('.editor-panel .panel-title').innerText(), new RegExp(codes));
  await m.getByRole('button', { name: 'Close editor' }).click();
  // Boards and flight page.
  await m.getByRole('link', { name: 'Airports' }).click();
  await m.locator('table.airports tbody tr').first().click();
  await m.locator('.board tbody tr').first().waitFor();
  await noOverflow('board');
  // The city opens the airport; the rest of the row opens the flight.
  await m.locator('.board tbody tr td.b-city a.ap-link').first().click();
  await m.locator('.airport-page').waitFor();
  await noOverflow('airport page');
  await m.goBack();
  await m.locator('.board tbody tr td.flt').first().click();
  await m.locator('.flight-head').waitFor();
  await noOverflow('flight page');
  // Rotations start on a single day.
  await m.getByRole('link', { name: 'Rotations' }).click();
  await m.getByRole('button', { name: 'Update' }).click();
  await m.locator('.gantt.day').waitFor();
  await noOverflow('rotations');
  // Editing is behind the Edit menu.
  await m.getByRole('button', { name: /Edit/ }).click();
  await m.getByRole('link', { name: 'Routes' }).click();
  await m.waitForURL(`${BASE}/northwind`);
  await m.locator('tr.route-row').first().waitFor();
  assert.equal(await m.locator('.editor-panel').count(), 0);
  await noOverflow('routes');
  // Same Filters sheet here, with Country.
  const all = await m.locator('tr.route-row').count();
  await m.getByRole('button', { name: 'Filters' }).click();
  await m.locator('.filters.sheet').waitFor();
  await noOverflow('routes filters');
  const opt = await m.getByLabel('Add country').locator('option').nth(1).getAttribute('value');
  await m.getByLabel('Add country').selectOption(opt);
  await m.getByRole('button', { name: 'Done' }).click();
  await m.getByRole('button', { name: 'Filters 1' }).waitFor();
  assert.ok((await m.locator('tr.route-row').count()) <= all);
  await m.getByRole('button', { name: 'Filters 1' }).click();
  await m.getByRole('button', { name: 'Clear filters' }).click();
  await m.getByRole('button', { name: 'Done' }).click();
  await m.locator('tr.route-row').first().click();
  await m.locator('.editor-panel.sheet').waitFor();
  await m.getByRole('button', { name: 'Close editor' }).click();
  assert.equal(await m.locator('.editor-panel').count(), 0);
  await m.getByRole('button', { name: '+ Route' }).click();
  await m.locator('.editor-panel.sheet .new-route').waitFor();
  await m.getByRole('button', { name: 'Close editor' }).click();
  await m.getByRole('button', { name: /Edit/ }).click();
  await m.getByRole('link', { name: 'Fleet' }).click();
  await m.waitForURL(`${BASE}/northwind/fleet`);
  await noOverflow('fleet');
  await m.locator('.m-menu').waitFor({ state: 'detached' });
  await ctx.close();
});

await check('home lists airline; delete airline', async () => {
  await page.goto(BASE);
  await page.getByRole('link', { name: 'Northwind Air' }).waitFor();
  await page.getByRole('link', { name: 'Northwind Air' }).click();
  await page.getByRole('link', { name: 'Details' }).click();
  await page.getByRole('button', { name: 'Delete airline' }).click();
  await page.waitForURL(`${BASE}/`);
  await page.getByRole('link', { name: 'Legacy' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Northwind Air' }).count(), 0);
});

await check('no console or page errors', async () => {
  // Expected: 409 from the duplicate-slug test, 404s from the unknown-slug and renamed-slug checks.
  const unexpected = errors.filter((e) => !/status of (404|409)/.test(e));
  assert.deepEqual(unexpected, []);
  assert.equal(errors.length, 3);
});

console.log('all passed');
await cleanup(0);
