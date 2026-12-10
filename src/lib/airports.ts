export interface Airport {
  iata: string;
  name: string;
  city: string;
  country: string; // ISO code
  countryName: string;
  lat: number;
  lon: number;
  size: number; // 2 large, 1 medium
  scheduled: boolean;
  keywords: string;
}

type Row = [string, string, string, string, number, number, number, number, string?];

export interface AirportDb {
  list: Airport[];
  byCode: Map<string, Airport>;
}

export function buildDb(data: { countries: Record<string, string>; airports: Row[] }): AirportDb {
  const list = data.airports.map(([iata, name, city, country, lat, lon, size, sched, keywords]) => ({
    iata,
    name,
    city,
    country,
    countryName: data.countries[country] || country,
    lat,
    lon,
    size,
    scheduled: sched === 1,
    keywords: keywords || '',
  }));
  return { list, byCode: new Map(list.map((a) => [a.iata, a])) };
}

let cached: Promise<AirportDb> | null = null;
export function loadAirports(): Promise<AirportDb> {
  if (!cached) {
    cached = fetch('/airports.json')
      .then((r) => {
        if (!r.ok) throw new Error('Could not load airports');
        return r.json();
      })
      .then(buildDb)
      .catch((e) => {
        cached = null;
        throw e;
      });
  }
  return cached;
}

const fold = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

const index = new WeakMap<Airport, string>();
function haystack(a: Airport): string {
  let h = index.get(a);
  if (!h) {
    h = fold(`${a.iata} ${a.city} ${a.name} ${a.countryName} ${a.keywords}`);
    index.set(a, h);
  }
  return h;
}

/**
 * Search by any mix of IATA code, city and airport name, e.g. "lhr", "london",
 * "heathrow", "london lhr", "new york kennedy". Every token must match somewhere.
 */
export function searchAirports(db: AirportDb, query: string, limit = 8): Airport[] {
  const q = fold(query.trim());
  if (!q) return [];
  const tokens = q.split(/[\s,·\-–/()]+/).filter(Boolean);
  if (!tokens.length) return [];
  const words = tokens.map((t) => new RegExp(`\\b${escapeRe(t)}`));
  const scored: { a: Airport; s: number }[] = [];
  for (const a of db.list) {
    const h = haystack(a);
    const code = a.iata.toLowerCase();
    const city = fold(a.city);
    const name = fold(a.name);
    let score = 0;
    let ok = true;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t === code) score += 100;
      else if (t.length <= 3 && code.startsWith(t) && tokens.length === 1) score += 30;
      else if (city === t) score += 60;
      else if (city.startsWith(t)) score += 40;
      else if (words[i].test(name)) score += 25;
      else if (words[i].test(h)) score += 15;
      else if (t.length >= 3 && h.includes(t)) score += 5;
      else {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    score += a.size * 8 + (a.scheduled ? 6 : 0);
    scored.push({ a, s: score });
  }
  scored.sort((x, y) => y.s - x.s || x.a.iata.localeCompare(y.a.iata));
  return scored.slice(0, limit).map((x) => x.a);
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Resolve a single token (e.g. from bulk paste) to an airport: exact IATA, else best search hit. */
export function resolveAirport(db: AirportDb, text: string): Airport | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const exact = db.byCode.get(t.toUpperCase());
  if (exact) return exact;
  return searchAirports(db, t, 1)[0];
}
