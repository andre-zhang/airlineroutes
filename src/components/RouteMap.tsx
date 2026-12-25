import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { geoNaturalEarth1, geoPath, geoGraticule10, type GeoProjection } from 'd3-geo';
import { zoom as d3zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom';
import { select } from 'd3-selection';
import 'd3-transition';
import { feature, mesh } from 'topojson-client';
import type { Topology, GeometryObject } from 'topojson-specification';
import type { FeatureCollection, MultiLineString } from 'geojson';
import type { Airport, AirportDb } from '../lib/airports';
import { distanceKm, formatDistance, formatDuration, blockMinutes } from '../lib/geo';
import { aircraftLabel, aircraftById } from '../lib/aircraft';
import { pairKey, weeklyFlights, aircraftMix } from '../lib/schedule';
import type { Route, Service, Units } from '../lib/types';

type World = { land: FeatureCollection; borders: MultiLineString };
type Detail = '110m' | '50m';
// The whole world draws from the light outline (quick to fetch and to project);
// zoomed in, the detailed one takes over.
const DETAIL_K = 2;
const worldPromise = new Map<Detail, Promise<World>>();
function loadWorld(detail: Detail): Promise<World> {
  let p = worldPromise.get(detail);
  if (!p) {
    p = fetch(`/countries-${detail}.json`)
      .then((r) => r.json())
      .then((topo: Topology) => {
        const countries = topo.objects.countries as GeometryObject;
        return {
          land: feature(topo, countries) as unknown as FeatureCollection,
          borders: mesh(topo, countries as never, (a, b) => a !== b) as MultiLineString,
        };
      })
      .catch((e) => {
        worldPromise.delete(detail);
        throw e;
      });
    worldPromise.set(detail, p);
  }
  return p;
}

export interface MapRoute {
  route: Route;
  services: Service[]; // services operating in the period being shown
}

interface Pair {
  key: string;
  a: Airport;
  b: Airport;
  routes: MapRoute[];
  weekly: number;
  km: number;
}

interface Props {
  db: AirportDb;
  routes: MapRoute[];
  hubs: string[];
  color: string;
  units: Units;
  selectedId?: string | null;
  /** Airport whose routes are highlighted (others dimmed). */
  focusAirport?: string | null;
  highlightAirports?: string[];
  onBackgroundClick?: () => void;
  onSelectRoute?: (id: string) => void;
  onAirportClick?: (iata: string) => void;
  /** Change this value to trigger re-fitting the view to the routes. */
  fitKey?: string | number;
  className?: string;
}

const baseCache = new Map<string, { landD: string; bordersD: string; sphereD: string; gratD: string }>();

const MIN_K = 1;
const MAX_K = 40;

export function RouteMap({ db, routes, hubs, color, units, selectedId, focusAirport, highlightAirports, onSelectRoute, onAirportClick, onBackgroundClick, fitKey, className }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [worlds, setWorlds] = useState<Partial<Record<Detail, World>>>({});
  const [t, setT] = useState<ZoomTransform>(zoomIdentity);
  const [hover, setHover] = useState<{ x: number; y: number; pair?: Pair; airport?: Airport } | null>(null);

  useEffect(() => {
    const got = (d: Detail) => (w: World) => setWorlds((x) => ({ ...x, [d]: w }));
    loadWorld('110m').then(got('110m'), () => {});
    // The detailed outline once the page has settled, ready for zooming in.
    const t = window.setTimeout(() => loadWorld('50m').then(got('50m'), () => {}), 1500);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((s) => (Math.round(width) === s.w && Math.round(height) === s.h ? s : { w: Math.round(width), h: Math.round(height) }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Pairs of airports (A→B and B→A share one arc)
  const pairs = useMemo(() => {
    const m = new Map<string, Pair>();
    for (const mr of routes) {
      const a = db.byCode.get(mr.route.from);
      const b = db.byCode.get(mr.route.to);
      if (!a || !b || a === b) continue;
      const key = pairKey(a.iata, b.iata);
      let p = m.get(key);
      if (!p) {
        p = { key, a, b, routes: [], weekly: 0, km: distanceKm(a.lat, a.lon, b.lat, b.lon) };
        m.set(key, p);
      }
      p.routes.push(mr);
      p.weekly += mr.services.reduce((n, s) => n + weeklyFlights(s), 0);
    }
    return [...m.values()];
  }, [routes, db]);

  const airports = useMemo(() => {
    const m = new Map<string, { a: Airport; weekly: number }>();
    for (const p of pairs) {
      for (const ap of [p.a, p.b]) {
        const e = m.get(ap.iata) || { a: ap, weekly: 0 };
        e.weekly += p.weekly;
        m.set(ap.iata, e);
      }
    }
    for (const h of hubs) {
      const ap = db.byCode.get(h);
      if (ap && !m.has(h)) m.set(h, { a: ap, weekly: 0 });
    }
    return [...m.values()].sort((x, y) => x.weekly - y.weekly);
  }, [pairs, hubs, db]);

  // Centre the projection on the network so Pacific networks aren't split.
  const centerLon = useMemo(() => {
    const pts = hubs.map((h) => db.byCode.get(h)).filter(Boolean) as Airport[];
    const use = pts.length ? pts : airports.map((x) => x.a);
    if (!use.length) return 0;
    let sx = 0;
    let sy = 0;
    for (const p of use) {
      sx += Math.cos((p.lon * Math.PI) / 180);
      sy += Math.sin((p.lon * Math.PI) / 180);
    }
    return Math.round(((Math.atan2(sy, sx) * 180) / Math.PI) / 15) * 15;
  }, [hubs, airports, db]);

  const projection: GeoProjection | null = useMemo(() => {
    if (!size.w || !size.h) return null;
    return geoNaturalEarth1()
      .rotate([-centerLon, 0])
      .fitExtent(
        [
          [4, 4],
          [size.w - 4, size.h - 4],
        ],
        { type: 'Sphere' },
      );
  }, [size.w, size.h, centerLon]);

  // Two decimals is under half a pixel even at full zoom, and makes the paths far shorter to build and parse.
  const path = useMemo(() => (projection ? geoPath(projection).digits(2) : null), [projection]);
  const detail: Detail = t.k >= DETAIL_K && worlds['50m'] ? '50m' : '110m';
  const world = worlds[detail] || worlds['110m'] || null;
  // The world outline is costly to project; reuse it across pages for the same size and centre.
  const base = useMemo(() => {
    if (!path) return { landD: '', bordersD: '', sphereD: '', gratD: '' };
    const key = `${size.w}x${size.h}|${centerLon}|${detail}|${world ? 1 : 0}`;
    let hit = baseCache.get(key);
    if (!hit) {
      hit = {
        landD: world ? path(world.land) || '' : '',
        bordersD: world ? path(world.borders) || '' : '',
        sphereD: path({ type: 'Sphere' }) || '',
        gratD: path(geoGraticule10()) || '',
      };
      if (baseCache.size > 12) baseCache.clear();
      baseCache.set(key, hit);
    }
    return hit;
  }, [path, world, detail, size.w, size.h, centerLon]);
  const { landD, bordersD, sphereD, gratD } = base;
  // Arc paths are the expensive part; keep them between renders and only compute new ones.
  const arcCache = useRef<{ path: unknown; m: Map<string, string> }>({ path: null, m: new Map() });
  const arcs = useMemo(() => {
    if (!path) return [];
    if (arcCache.current.path !== path) arcCache.current = { path, m: new Map() };
    const m = arcCache.current.m;
    return pairs.map((p) => {
      let d = m.get(p.key);
      if (d === undefined) {
        d = path({ type: 'LineString', coordinates: [[p.a.lon, p.a.lat], [p.b.lon, p.b.lat]] }) || '';
        m.set(p.key, d);
      }
      return { p, d };
    });
  }, [path, pairs]);

  // Zoom behaviour
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !size.w) return;
    const z = d3zoom<SVGSVGElement, unknown>()
      .scaleExtent([MIN_K, MAX_K])
      .translateExtent([
        [0, 0],
        [size.w, size.h],
      ])
      .on('zoom', (e) => setT(e.transform));
    zoomRef.current = z;
    select(svg).call(z).on('dblclick.zoom', null);
    return () => {
      select(svg).on('.zoom', null);
    };
  }, [size.w, size.h]);

  const fit = (animate = true) => {
    const svg = svgRef.current;
    const z = zoomRef.current;
    if (!svg || !z || !projection) return;
    const pts = airports.map((x) => projection([x.a.lon, x.a.lat])).filter(Boolean) as [number, number][];
    // Include the arcs themselves: long great circles bulge well beyond their endpoints.
    if (path) {
      for (const { p } of arcs) {
        const [[bx0, by0], [bx1, by1]] = path.bounds({ type: 'LineString', coordinates: [[p.a.lon, p.a.lat], [p.b.lon, p.b.lat]] });
        if ([bx0, by0, bx1, by1].every(Number.isFinite) && bx1 - bx0 < size.w * 0.9) pts.push([bx0, by0], [bx1, by1]);
      }
    }
    let tr = zoomIdentity;
    if (pts.length) {
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const pad = 60;
      const w = Math.max(x1 - x0, 1);
      const h = Math.max(y1 - y0, 1);
      const k = Math.max(MIN_K, Math.min(pts.length > 1 ? 8 : 4, (size.w - pad * 2) / w, (size.h - pad * 2) / h));
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      tr = zoomIdentity.translate(size.w / 2 - k * cx, size.h / 2 - k * cy).scale(k);
    }
    const sel = select(svg);
    if (animate) sel.transition().duration(500).call(z.transform as never, tr);
    else sel.call(z.transform, tr);
  };

  // Fit on first render with data and whenever fitKey changes.
  const fitted = useRef<string | number | undefined>(undefined);
  useEffect(() => {
    if (!projection || !zoomRef.current) return;
    const key = `${fitKey ?? ''}|${size.w}x${size.h}|${centerLon}`;
    if (fitted.current === key) return;
    const first = fitted.current === undefined;
    fitted.current = key;
    fit(!first);
  });

  const k = t.k;
  const hl = useMemo(() => new Set(highlightAirports || []), [(highlightAirports || []).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const selectedPair = useMemo(
    () => (selectedId ? pairs.find((p) => p.routes.some((r) => r.route.id === selectedId))?.key : undefined),
    [selectedId, pairs],
  );
  const pairByKey = useMemo(() => new Map(pairs.map((p) => [p.key, p])), [pairs]);
  const apByCode = useMemo(() => new Map(airports.map((x) => [x.a.iata, x.a])), [airports]);

  // Handlers are stable so the memoised layers don't re-render on hover or parent renders.
  const cbs = useRef({ onSelectRoute, onAirportClick, pairByKey, apByCode });
  cbs.current = { onSelectRoute, onAirportClick, pairByKey, apByCode };
  const place = useCallback((e: React.MouseEvent) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }, []);
  const handlers = useMemo<LayerHandlers>(
    () => ({
      arcMove: (e) => {
        const pair = cbs.current.pairByKey.get((e.currentTarget as Element).getAttribute('data-pair') || '');
        if (pair) setHover({ ...place(e), pair });
      },
      arcClick: (e) => {
        const pair = cbs.current.pairByKey.get((e.currentTarget as Element).getAttribute('data-pair') || '');
        if (pair) cbs.current.onSelectRoute?.(pair.routes[0].route.id);
      },
      apMove: (e) => {
        const airport = cbs.current.apByCode.get((e.currentTarget as Element).getAttribute('data-iata') || '');
        if (airport) setHover({ ...place(e), airport });
      },
      apClick: (e) => {
        e.stopPropagation();
        const code = (e.currentTarget as Element).getAttribute('data-iata');
        if (code) cbs.current.onAirportClick?.(code);
      },
      leave: () => setHover(null),
    }),
    [place],
  );

  // Labels only for the hovered, focused or highlighted airport.
  const hoverCode = hover?.airport?.iata;
  const labelled = [...new Set([...(hoverCode ? [hoverCode] : []), ...(focusAirport ? [focusAirport] : []), ...hl])];
  const hubSet = useMemo(() => new Set(hubs), [hubs]);

  return (
    <div className={`map ${className || ''}`} ref={wrap} onMouseLeave={() => setHover(null)}>
      <svg ref={svgRef} width={size.w} height={size.h} role="img" aria-label="Route map">
        <g transform={t.toString()}>
          <g className="background" onClick={() => onBackgroundClick?.()}>
            <path d={sphereD} className="sphere" />
            <path d={gratD} className="graticule" />
            <path d={landD} className="land" />
          </g>
          <path d={bordersD} className="borders" />
          <ArcsLayer arcs={arcs} selectedPair={selectedPair} focusAirport={focusAirport || null} color={color} h={handlers} />
          {projection && (
            <AirportsLayer airports={airports} projection={projection} k={k} hubs={hubSet} hl={hl} focusAirport={focusAirport || null} pairs={pairs} h={handlers} />
          )}
          {projection && (
            <g className="labels">
              {labelled.map((code) => {
                const a = apByCode.get(code) || db.byCode.get(code);
                const xy = a && projection([a.lon, a.lat]);
                if (!a || !xy) return null;
                const hub = hubSet.has(code);
                return (
                  <text key={code} data-iata={code} x={xy[0] + 6 / k} y={xy[1] - 5 / k} style={{ fontSize: `${(hub ? 11 : 10) / k}px` }} className={hub ? 'hub' : ''}>
                    {code}
                  </text>
                );
              })}
            </g>
          )}
        </g>
      </svg>
      <div className="map-controls">
        <button onClick={() => zoomRef.current && select(svgRef.current!).transition().call(zoomRef.current.scaleBy as never, 1.6)} title="Zoom in" aria-label="Zoom in">
          +
        </button>
        <button onClick={() => zoomRef.current && select(svgRef.current!).transition().call(zoomRef.current.scaleBy as never, 1 / 1.6)} title="Zoom out" aria-label="Zoom out">
          −
        </button>
        <button onClick={() => fit()} title="Fit to network">
          Fit
        </button>
      </div>
      {hover && (hover.pair || hover.airport) && (
        <div className="tooltip" style={{ left: Math.min(hover.x + 14, size.w - 260), top: hover.y + 14 }}>
          {hover.pair ? <PairInfo pair={hover.pair} units={units} /> : <AirportInfo a={hover.airport!} pairs={pairs} />}
        </div>
      )}
    </div>
  );
}

interface LayerHandlers {
  arcMove: (e: React.MouseEvent) => void;
  arcClick: (e: React.MouseEvent) => void;
  apMove: (e: React.MouseEvent) => void;
  apClick: (e: React.MouseEvent) => void;
  leave: () => void;
}

const ArcsLayer = memo(function ArcsLayer({
  arcs,
  selectedPair,
  focusAirport,
  color,
  h,
}: {
  arcs: { p: Pair; d: string }[];
  selectedPair?: string;
  focusAirport: string | null;
  color: string;
  h: LayerHandlers;
}) {
  const maxWeekly = Math.max(1, ...arcs.map(({ p }) => p.weekly));
  // Thinner, fainter lines the more routes there are, so busy networks don't turn into a solid mass.
  const density = Math.min(1, Math.sqrt(80 / Math.max(1, arcs.length)));
  const thin = Math.max(0.35, density);
  const strokeFor = (p: Pair) => (0.6 + 3 * Math.sqrt(p.weekly / maxWeekly)) * thin;
  const opacity = 0.3 + 0.3 * density;
  // Routes of a focused airport stand out, again less so when it has very many.
  const nFocus = focusAirport ? arcs.filter(({ p }) => p.a.iata === focusAirport || p.b.iata === focusAirport).length : 0;
  const focusDensity = Math.min(1, Math.sqrt(60 / Math.max(1, nFocus)));
  const focusOpacity = 0.5 + 0.45 * focusDensity;
  return (
    <g className="arcs">
      {arcs.map(({ p, d }) => {
        const sel = p.key === selectedPair;
        const touches = focusAirport ? p.a.iata === focusAirport || p.b.iata === focusAirport : false;
        const cls = focusAirport ? (touches ? ' focus' : ' dim') : '';
        const w = strokeFor(p);
        return (
          <g key={p.key} className={`arc${sel ? ' selected' : ''}${cls}`} data-pair={p.key}>
            <path
              d={d}
              className="arc-line"
              stroke={color}
              strokeOpacity={touches ? focusOpacity : opacity}
              strokeWidth={sel ? Math.max(2.5, w + 1.5) : touches ? Math.max(0.7 + 0.8 * focusDensity, w * 1.3) : w}
            />
            <path d={d} className="arc-hit" data-pair={p.key} onMouseMove={h.arcMove} onMouseLeave={h.leave} onClick={h.arcClick} />
          </g>
        );
      })}
    </g>
  );
});

const AirportsLayer = memo(function AirportsLayer({
  airports,
  projection,
  k,
  hubs,
  hl,
  focusAirport,
  pairs,
  h,
}: {
  airports: { a: Airport; weekly: number }[];
  projection: GeoProjection;
  k: number;
  hubs: Set<string>;
  hl: Set<string>;
  focusAirport: string | null;
  pairs: Pair[];
  h: LayerHandlers;
}) {
  const maxAp = Math.max(1, ...airports.map((x) => x.weekly));
  const linked = new Set<string>();
  if (focusAirport) {
    linked.add(focusAirport);
    for (const p of pairs) if (p.a.iata === focusAirport || p.b.iata === focusAirport) linked.add(p.a.iata === focusAirport ? p.b.iata : p.a.iata);
  }
  return (
    <g className="airports">
      {airports.map(({ a, weekly }) => {
        const xy = projection([a.lon, a.lat]);
        if (!xy) return null;
        const hub = hubs.has(a.iata);
        const r = (hub ? 4.5 : 2 + 2.5 * Math.sqrt(weekly / maxAp)) / Math.sqrt(k);
        return (
          <g
            key={a.iata}
            className={`ap${hub ? ' hub' : ''}${hl.has(a.iata) || a.iata === focusAirport ? ' hl' : ''}${focusAirport && !linked.has(a.iata) ? ' dim' : ''}`}
            transform={`translate(${xy[0]},${xy[1]})`}
            onMouseMove={h.apMove}
            onMouseLeave={h.leave}
            onClick={h.apClick}
            data-iata={a.iata}
          >
            <circle r={r} />
            <circle r={Math.max(r, 7 / k)} className="ap-hit" />
          </g>
        );
      })}
    </g>
  );
});

function PairInfo({ pair, units }: { pair: Pair; units: Units }) {
  return (
    <>
      <div className="tt-title">
        {pair.a.iata} ⇄ {pair.b.iata}
      </div>
      <div className="muted">
        {pair.a.city} – {pair.b.city}
      </div>
      <div className="tt-facts">
        <span>{formatDistance(pair.km, units)}</span>
        <span>{pair.weekly}/wk each way</span>
      </div>
      {pair.routes.map(({ route, services }) => {
        const mix = aircraftMix({ count: 0, per: 'day', runs: services.flatMap((s) => s.runs) });
        const ac = aircraftById(mix[0]?.id);
        return (
          <div key={route.id} className="tt-route">
            <b>{formatDuration(blockMinutes(pair.km, ac?.cruiseKmh))}</b> {mix.map((m) => aircraftLabel(m.id)).join(', ') || 'no aircraft'}
          </div>
        );
      })}
    </>
  );
}

function AirportInfo({ a, pairs }: { a: Airport; pairs: Pair[] }) {
  const n = pairs.filter((p) => p.a === a || p.b === a).length;
  return (
    <>
      <div className="tt-title">{a.iata}</div>
      <div>{a.name}</div>
      <div className="muted">
        {a.city}, {a.countryName}
      </div>
      <div>{n} {n === 1 ? 'route' : 'routes'}</div>
    </>
  );
}
