// Builds public/airports.json from the OurAirports dataset (via the airports-json package).
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const tzlookup = require('@photostructure/tz-lookup');
const dir = require.resolve('airports-json/package.json').replace(/package\.json$/, 'data/');
const airports = JSON.parse(readFileSync(dir + 'airports.json', 'utf8'));
const countries = JSON.parse(readFileSync(dir + 'countries.json', 'utf8'));

const round = (n) => Math.round(Number(n) * 10000) / 10000;
const rows = airports
  .filter((a) => /^[A-Z]{3}$/.test(a.iata_code) && (a.type === 'large_airport' || a.type === 'medium_airport'))
  .map((a) => [
    a.iata_code,
    a.name.trim(),
    (a.municipality || '').trim(),
    a.iso_country,
    round(a.latitude_deg),
    round(a.longitude_deg),
    a.type === 'large_airport' ? 2 : 1,
    a.scheduled_service === 'yes' ? 1 : 0,
    (a.keywords || '').trim(),
    tzlookup(Number(a.latitude_deg), Number(a.longitude_deg)),
  ])
  .sort((a, b) => a[0].localeCompare(b[0]));

const countryNames = {};
for (const c of countries) countryNames[c.code] = c.name;

writeFileSync('public/airports.json', JSON.stringify({ countries: countryNames, airports: rows }));
console.log(`wrote ${rows.length} airports`);
