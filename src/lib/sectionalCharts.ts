/**
 * Whole FAA sectional charts (data/generated/sectional-charts/index.json, built by scripts/sectional-charts.ts):
 * which charts cover a point, and where the point falls on each chart image. Each chart is a Lambert conformal
 * conic (2SP) GeoTIFF; the site shows it as Google-layout image tiles, which MapLibre draws as if they were a
 * Web Mercator world (a flat image, no reprojection).
 */
export interface SectionalChart {
  id: string; name: string; width: number; height: number; max_zoom: number;
  lcc: { lat0: number; lon0: number; lat1: number; lat2: number; x0: number; y0: number; a: number; rf: number };
  transform: [number, number, number, number];
  bounds: [number, number, number, number];
}
export interface SectionalCharts {
  edition: { effective: string; expires: string; page: string; checked_on: string };
  tile_size: number; format: string; base: string;
  charts: SectionalChart[];
}

const rad = Math.PI / 180;

/** Projected metres (easting, northing) for a latitude and longitude. EPSG method 9802. */
export function lccForward(lat: number, lon: number, p: SectionalChart["lcc"]): [number, number] {
  const f = 1 / p.rf, e = Math.sqrt(2 * f - f * f);
  const m = (phi: number) => Math.cos(phi) / Math.sqrt(1 - e * e * Math.sin(phi) ** 2);
  const t = (phi: number) => Math.tan(Math.PI / 4 - phi / 2) / ((1 - e * Math.sin(phi)) / (1 + e * Math.sin(phi))) ** (e / 2);
  const [p1, p2, p0, phi] = [p.lat1 * rad, p.lat2 * rad, p.lat0 * rad, lat * rad];
  const n = (Math.log(m(p1)) - Math.log(m(p2))) / (Math.log(t(p1)) - Math.log(t(p2)));
  const F = m(p1) / (n * t(p1) ** n);
  const r = p.a * F * t(phi) ** n, rF = p.a * F * t(p0) ** n;
  let dl = lon - p.lon0;
  dl = ((dl + 540) % 360) - 180; // across 180° (the Western Aleutians)
  const theta = n * dl * rad;
  return [p.x0 + r * Math.sin(theta), p.y0 + rF - r * Math.cos(theta)];
}

/** Where a point falls on the chart image, in image pixels (may be outside it). */
export function chartPixel(c: SectionalChart, lat: number, lon: number): [number, number] {
  const [x, y] = lccForward(lat, lon, c.lcc);
  const [ox, px, oy, py] = c.transform;
  return [(x - ox) / px, (y - oy) / py];
}

/**
 * The charts showing a point, best first. Every chart image includes its legend and margins, so a point can
 * fall on a neighbour's margin: the chart where the point is furthest from the image edges comes first.
 */
export function chartsAt(charts: SectionalChart[], lat: number, lon: number): { chart: SectionalChart; x: number; y: number }[] {
  return charts
    .map((chart) => {
      const [x, y] = chartPixel(chart, lat, lon);
      const [w, s, e, n] = chart.bounds;
      const span = ((e - w) + 360) % 360 || 360;
      const inLon = ((lon - w) % 360 + 360) % 360 <= span;
      const inside = x >= 0 && y >= 0 && x <= chart.width && y <= chart.height && inLon && lat >= s && lat <= n;
      const score = Math.min(x / chart.width, 1 - x / chart.width, y / chart.height, 1 - y / chart.height);
      return { chart, x, y, inside, score };
    })
    .filter((r) => r.inside)
    .sort((a, b) => b.score - a.score)
    .map(({ chart, x, y }) => ({ chart, x, y }));
}

/**
 * Where the chart image sits in the flat tile world MapLibre draws. The image's own tile pyramid (zoom 0 to
 * max_zoom) is placed SHIFT zoom levels deeper, in block (BLOCK, BLOCK) of the 2^SHIFT grid, so the chart covers a
 * small patch near the middle of the world instead of half of it. MapLibre's own maxBounds then works (it can't
 * handle bounds wider than 180°), there is room around the chart for the "whole chart" view, and no custom move
 * handler is needed. `chartTile` maps a world tile back to the image's tile.
 */
export const CHART_WORLD = { shift: 3, block: 3 } as const;
const OFFSET = CHART_WORLD.block / 2 ** CHART_WORLD.shift;

/** The tile world MapLibre sees: image pixel to longitude and latitude, and back. */
export function pixelToLngLat(c: SectionalChart, x: number, y: number, tileSize: number): [number, number] {
  const W = tileSize * 2 ** (c.max_zoom + CHART_WORLD.shift);
  const fx = OFFSET + x / W, fy = OFFSET + y / W;
  return [fx * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * fy))) / rad];
}
export function lngLatToPixel(c: SectionalChart, lng: number, lat: number, tileSize: number): [number, number] {
  const W = tileSize * 2 ** (c.max_zoom + CHART_WORLD.shift);
  const fx = (lng + 180) / 360, fy = (1 - Math.log(Math.tan(Math.PI / 4 + (lat * rad) / 2)) / Math.PI) / 2;
  return [(fx - OFFSET) * W, (fy - OFFSET) * W];
}
/** A world tile (z, x, y) as the image's own tile, or null where the image has none. */
export function chartTile(z: number, x: number, y: number): [number, number, number] | null {
  const iz = z - CHART_WORLD.shift;
  if (iz < 0) return null;
  const o = CHART_WORLD.block * 2 ** iz;
  const ix = x - o, iy = y - o;
  if (ix < 0 || iy < 0 || ix >= 2 ** iz || iy >= 2 ** iz) return null;
  return [iz, ix, iy];
}
