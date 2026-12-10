import { useEffect, useMemo, useRef, useState } from 'react';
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

let worldPromise: Promise<{ land: FeatureCollection; borders: MultiLineString }> | null = null;
function loadWorld() {
  if (!worldPromise) {
    worldPromise = fetch('/countries-50m.json')
      .then((r) => r.json())
      .then((topo: Topology) => {
        const countries = topo.objects.countries as GeometryObject;
        return {
          land: feature(topo, countries) as unknown as FeatureCollection,
          borders: mesh(topo, countries as never, (a, b) => a !== b) as MultiLineString,
        };
      })
      .catch((e) => {
        worldPromise = null;
        throw e;
      });
  }
  return worldPromise;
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

const MIN_K = 1;
const MAX_K = 40;

export function RouteMap({ db, routes, hubs, color, units, selectedId, focusAirport, highlightAirports, onSelectRoute, onAirportClick, onBackgroundClick, fitKey, className }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [world, setWorld] = useState<{ land: FeatureCollection; borders: MultiLineString } | null>(null);
  const [t, setT] = useState<ZoomTransform>(zoomIdentity);
  const [hover, setHover] = useState<{ x: number; y: number; pair?: Pair; airport?: Airport } | null>(null);

  useEffect(() => {
    loadWorld().then(setWorld, () => {});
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

  const path = useMemo(() => (projection ? geoPath(projection) : null), [projection]);
  const landD = useMemo(() => (path && world ? path(world.land) || '' : ''), [path, world]);
  const bordersD = useMemo(() => (path && world ? path(world.borders) || '' : ''), [path, world]);
  const sphereD = useMemo(() => (path ? path({ type: 'Sphere' }) || '' : ''), [path]);
  const gratD = useMemo(() => (path ? path(geoGraticule10()) || '' : ''), [path]);
  const arcs = useMemo(
    () =>
      path
        ? pairs.map((p) => ({
            p,
            d: path({ type: 'LineString', coordinates: [[p.a.lon, p.a.lat], [p.b.lon, p.b.lat]] }) || '',
          }))
        : [],
    [path, pairs],
  );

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
  const maxWeekly = Math.max(1, ...pairs.map((p) => p.weekly));
  const strokeFor = (p: Pair) => 1 + 3 * Math.sqrt(p.weekly / maxWeekly);
  const maxAp = Math.max(1, ...airports.map((x) => x.weekly));
  const hubSet = new Set(hubs);
  const hl = new Set(highlightAirports || []);
  const selectedPair = selectedId ? pairs.find((p) => p.routes.some((r) => r.route.id === selectedId))?.key : undefined;
  // Labels only for the hovered, focused or highlighted airport.
  const hoverCode = hover?.airport?.iata;
  const labelled = new Set<string>([...(hoverCode ? [hoverCode] : []), ...(focusAirport ? [focusAirport] : []), ...hl]);
  const linked = new Set<string>();
  if (focusAirport) {
    linked.add(focusAirport);
    for (const p of pairs) if (p.a.iata === focusAirport || p.b.iata === focusAirport) linked.add(p.a.iata === focusAirport ? p.b.iata : p.a.iata);
  }

  const onMove = (e: React.MouseEvent, data: { pair?: Pair; airport?: Airport }) => {
    const r = wrap.current!.getBoundingClientRect();
    setHover({ x: e.clientX - r.left, y: e.clientY - r.top, ...data });
  };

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
          {arcs.map(({ p, d }) => {
            const sel = p.key === selectedPair;
            const touches = focusAirport ? p.a.iata === focusAirport || p.b.iata === focusAirport : false;
            const cls = focusAirport ? (touches ? ' focus' : ' dim') : '';
            return (
              <g key={p.key} className={`arc${sel ? ' selected' : ''}${cls}`} data-pair={p.key}>
                <path d={d} className="arc-line" stroke={color} strokeWidth={sel ? strokeFor(p) + 1.5 : strokeFor(p)} />
                <path
                  d={d}
                  className="arc-hit"
                  data-pair={p.key}
                  onMouseMove={(e) => onMove(e, { pair: p })}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => onSelectRoute?.(p.routes[0].route.id)}
                />
              </g>
            );
          })}
          {projection &&
            airports.map(({ a, weekly }) => {
              const xy = projection([a.lon, a.lat]);
              if (!xy) return null;
              const hub = hubSet.has(a.iata);
              const r = (hub ? 4.5 : 2 + 2.5 * Math.sqrt(weekly / maxAp)) / Math.sqrt(k);
              return (
                <g
                  key={a.iata}
                  className={`ap${hub ? ' hub' : ''}${hl.has(a.iata) || a.iata === focusAirport ? ' hl' : ''}${focusAirport && !linked.has(a.iata) ? ' dim' : ''}`}
                  transform={`translate(${xy[0]},${xy[1]})`}
                  onMouseMove={(e) => onMove(e, { airport: a })}
                  onMouseLeave={() => setHover(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    onAirportClick?.(a.iata);
                  }}
                  data-iata={a.iata}
                >
                  <circle r={r} />
                  <circle r={Math.max(r, 7 / k)} className="ap-hit" />
                  {labelled.has(a.iata) && (
                    <text x={r + 2 / k} y={-r - 1 / k} style={{ fontSize: `${(hub ? 11 : 10) / k}px` }}>
                      {a.iata}
                    </text>
                  )}
                </g>
              );
            })}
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

function PairInfo({ pair, units }: { pair: Pair; units: Units }) {
  return (
    <>
      <div className="tt-title">
        {pair.a.iata} ⇄ {pair.b.iata}
      </div>
      <div className="muted">
        {pair.a.city} – {pair.b.city}
      </div>
      <div>
        {formatDistance(pair.km, units)} · {pair.weekly}/wk each way
      </div>
      {pair.routes.map(({ route, services }) => {
        const mix = aircraftMix({ count: 0, per: 'day', runs: services.flatMap((s) => s.runs) });
        const ac = aircraftById(mix[0]?.id);
        return (
          <div key={route.id} className="tt-route">
            {formatDuration(blockMinutes(pair.km, ac?.cruiseKmh))} ·{' '}
            {mix.map((m) => aircraftLabel(m.id)).join(', ') || 'no aircraft'}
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
