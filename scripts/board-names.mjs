// Builds public/board-names.json (city names in other languages, for boards shown
// in their local language) and src/lib/boardRegions.json (airports in regions with
// their own language, such as Quebec).
//
//   node scripts/board-names.mjs <cldr-dir> <csc-data-dir>
//
// <cldr-dir>: timeZoneNames.json per locale from unicode-org/cldr-json
//   (cldr-dates-full/main/<locale>/timeZoneNames.json), saved as tz-<locale>.json.
//   Gives world cities' names in every language (the time zones' example cities).
// <csc-data-dir>: dist/data of the @countrystatecity/countries npm package (ODbL).
//   Gives each city's name in its own country's language ("native"), and its
//   state, for regions that speak another language (Quebec: French).
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { LANGS, boardLang, REGION_LANG } from '../src/lib/boardLangs.ts';

const [cldrDir, cscDir] = process.argv.slice(2);
if (!cldrDir || !cscDir) throw new Error('usage: node scripts/board-names.mjs <cldr-dir> <csc-data-dir>');

const data = JSON.parse(readFileSync('public/airports.json', 'utf8'));
const airports = data.airports
  .filter((a) => a[7] === 1)
  .map(([iata, name, city, country, lat, lon, size, sched, kw, tz]) => ({ iata, name, city, country, lat, lon, tz: tz || 'UTC' }));

const norm = (s) =>
  String(s || '')
    .replace(/\(.*?\)/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(city|metropolitan)\b/g, '')
    .replace(/[^a-z]+/g, ' ')
    .trim();
const km = (a, b, c, d) => {
  const r = Math.PI / 180;
  const x = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
};

// ---- cities by country (csc)
const byCountry = new Map();
for (const dir of readdirSync(cscDir)) {
  if (!/-[A-Z]{2}$/.test(dir)) continue;
  const cc = dir.slice(-2);
  const list = byCountry.get(cc) || [];
  for (const sub of readdirSync(join(cscDir, dir))) {
    if (sub.endsWith('.json')) continue;
    const f = join(cscDir, dir, sub, 'cities.json');
    if (!existsSync(f)) continue;
    for (const c of JSON.parse(readFileSync(f, 'utf8'))) {
      list.push({ name: c.name, native: c.native, state: c.state_code, lat: +c.latitude, lon: +c.longitude, pop: c.population || 0 });
    }
  }
  byCountry.set(cc, list);
}

// ---- CLDR example cities
const zoneCity = (file, loc) => {
  const out = new Map();
  const walk = (o, path) => {
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === 'object' && !('exemplarCity' in v) && !v._type) walk(v, [...path, k]);
      else if (v && v.exemplarCity) out.set([...path, k].join('/'), v.exemplarCity);
    }
  };
  walk(JSON.parse(readFileSync(file, 'utf8')).main[loc].dates.timeZoneNames.zone, []);
  return out;
};
const en = zoneCity(join(cldrDir, 'tz-en.json'), 'en');
// English mostly leaves the city implied by the zone's id.
const enCity = (zone) => en.get(zone) || zone.split('/').pop().replace(/_/g, ' ');
const cityVariants = (s) => {
  // Most likely first: "Hanoi (Soc Son)" is Hanoi; "Arnavutköy, Istanbul" is Istanbul.
  const out = [s, s.replace(/\(.*?\)/g, ''), ...s.split(',').reverse(), ...(s.match(/\((.*?)\)/g) || []).map((p) => p.slice(1, -1))];
  return [...new Set(out.map(norm).filter(Boolean))];
};
const cldr = new Map(Object.keys(LANGS).map((l) => [l, zoneCity(join(cldrDir, `tz-${l}.json`), l)]));
// CLDR keeps some old zone names.
const ALIAS = { 'Asia/Kolkata': 'Asia/Calcutta', 'Asia/Ho_Chi_Minh': 'Asia/Saigon', 'Asia/Kathmandu': 'Asia/Katmandu', 'Asia/Yangon': 'Asia/Rangoon', 'Europe/Kyiv': 'Europe/Kiev', 'America/Nuuk': 'America/Godthab', 'Atlantic/Faroe': 'Atlantic/Faeroe', 'Pacific/Chuuk': 'Pacific/Truk', 'Pacific/Pohnpei': 'Pacific/Ponape', 'America/Argentina/Buenos_Aires': 'America/Buenos_Aires', 'America/Indiana/Indianapolis': 'America/Indianapolis', 'America/Kentucky/Louisville': 'America/Louisville', 'Asia/Kashgar': 'Asia/Urumqi' };

const LATIN = /^[\p{Script=Latin}\p{M}\s\-'’.,()]+$/u;
const LATIN_LANGS = new Set(['es', 'fr', 'pt', 'de', 'it', 'nl', 'sv', 'nb', 'da', 'fi', 'is', 'pl', 'cs', 'sk', 'hu', 'ro', 'hr', 'bs', 'sl', 'sq', 'tr', 'et', 'lv', 'lt', 'az', 'vi', 'id', 'ms', 'fil', 'sw']);
const out = { lang: {}, names: {} };
let nNative = 0;
let nCldr = 0;
for (const a of airports) {
  const cities = byCountry.get(a.country) || [];
  // Its city: same name nearby. The city field can read "Shanghai (Pudong)" or
  // "Arnavutköy, Istanbul", so any part of it counts.
  const variants = cityVariants(a.city);
  let city = null;
  let best = Infinity;
  for (const c of cities) {
    let rank = variants.indexOf(norm(c.name));
    if (rank < 0) rank = variants.indexOf(norm(c.native)); // "Ciudad de México"
    if (rank < 0) continue;
    const d = km(a.lat, a.lon, c.lat, c.lon);
    if (d < 80 && rank * 1000 + d < best) [city, best] = [c, rank * 1000 + d];
  }
  if (city && !variants.includes(norm(city.name))) variants.push(norm(city.name));
  // Region (for Quebec etc.): the nearest place of any size.
  let near = null;
  best = Infinity;
  for (const c of cities) {
    const d = km(a.lat, a.lon, c.lat, c.lon);
    if (d < best) [near, best] = [c, d];
  }
  const region = near && best < 80 ? `${a.country}-${near.state}` : '';
  if (REGION_LANG[region]) out.lang[a.iata] = REGION_LANG[region];
  const home = out.lang[a.iata] || boardLang(a.country);

  const names = {};
  // Its own language: the city's native name.
  let native = city?.native?.split('/').pop().trim();
  if (native && home === 'ja') native = native.replace(/(?<=..)市$/, '');
  // Skip what the data gets wrong: capitals only ("LJUBLANA", "DISPONIBLE"), and
  // names in another script (Uzbek "Toshkent" for a Russian board).
  if (native && (native === native.toUpperCase() && /\p{Lu}{3}/u.test(native) || LATIN.test(native) !== LATIN_LANGS.has(home))) native = '';
  if (home && native && native !== city.name && !variants.includes(norm(native))) {
    names[home] = native;
    nNative++;
  }
  // Other languages: world cities from CLDR.
  const zone = ALIAS[a.tz] || a.tz;
  if (variants.includes(norm(enCity(zone)))) {
    for (const [l, m] of cldr) {
      const n = m.get(zone);
      if (n && n !== enCity(zone) && !names[l]) names[l] = n;
    }
    nCldr++;
  }
  if (Object.keys(names).length) out.names[a.iata] = names;
}
// Places the data has only in English: scripts/board-names-fixes.tsv (a column per
// city, a row per language; blank where the name is the same as in English).
const FIXES = { YQB: { fr: 'Québec' } };
const AIRPORTS_OF = { Calgary: ['YYC'], Montreal: ['YUL', 'YHU', 'YMX'], Lhasa: ['LXA'] };
const [head, ...rows] = readFileSync('scripts/board-names-fixes.tsv', 'utf8').trim().split('\n').map((l) => l.split('\t'));
for (const row of rows) {
  head.slice(1).forEach((city, i) => {
    const name = row[i + 1]?.trim();
    if (!name) return;
    if (!AIRPORTS_OF[city]) throw new Error(`no airports for ${city}`);
    for (const code of AIRPORTS_OF[city]) FIXES[code] = { ...FIXES[code], [row[0]]: name };
  });
}
for (const [code, n] of Object.entries(FIXES)) if (airports.some((a) => a.iata === code)) out.names[code] = { ...out.names[code], ...n };
writeFileSync('public/board-names.json', JSON.stringify({ names: out.names }));
writeFileSync('src/lib/boardRegions.json', JSON.stringify(out.lang, null, 1) + '\n');
console.log(`airports ${airports.length}, native names ${nNative}, world-city names ${nCldr}, region languages ${Object.keys(out.lang).length}`);
