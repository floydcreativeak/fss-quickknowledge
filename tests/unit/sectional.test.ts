import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { CHART_WORLD, chartPixel, chartsAt, chartTile, lngLatToPixel, pixelToLngLat, type SectionalChart } from "../../src/lib/sectionalCharts.ts";

const file = "data/generated/sectional-charts/index.json";
const idx = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as { charts: SectionalChart[]; tile_size: number } : null;
const chart = (id: string) => idx!.charts.find((c) => c.id === id)!;

describe.skipIf(!idx)("sectional charts", () => {
  // Expected pixels from GDAL (gdaltransform -i -t_srs EPSG:4269 on the FAA GeoTIFF), halved for the tiled image.
  const cases: [string, number, number, number, number][] = [
    ["anchorage", 61.174, -149.998, 3987.47 / 2, 8067.01 / 2],
    ["western-aleutian-islands-west", 52.7123, 174.1138, 9392.73 / 2, 1431.76 / 2],
    ["ketchikan", 55.3556, -131.7137, 12986.75 / 2, 2286.26 / 2],
    ["point-barrow", 71.2855, -156.766, 2035.24 / 2, 2377.43 / 2],
  ];
  it.each(cases)("places a point on the %s chart where GDAL does", (id, lat, lon, x, y) => {
    const [px, py] = chartPixel(chart(id), lat, lon);
    expect(Math.abs(px - x)).toBeLessThan(1);
    expect(Math.abs(py - y)).toBeLessThan(1);
  });
  it("picks the chart a point is central on", () => {
    expect(chartsAt(idx!.charts, 61.174, -149.998)[0].chart.id).toBe("anchorage");
    expect(chartsAt(idx!.charts, 64.815, -147.856)[0].chart.id).toBe("fairbanks");
    expect(chartsAt(idx!.charts, 52.7123, 174.1138)[0].chart.id).toBe("western-aleutian-islands-west");
    expect(chartsAt(idx!.charts, 52.7123, -185.8862)[0].chart.id).toBe("western-aleutian-islands-west"); // continuous longitude
    expect(chartsAt(idx!.charts, 30, -90)).toEqual([]);
  });
  it("maps image pixels to the tile world and back", () => {
    const c = chart("anchorage");
    const [lng, lat] = pixelToLngLat(c, 1234, 4321, idx!.tile_size);
    const [x, y] = lngLatToPixel(c, lng, lat, idx!.tile_size);
    expect(x).toBeCloseTo(1234, 6);
    expect(y).toBeCloseTo(4321, 6);
  });
  it("places the chart in a small patch of the tile world and maps world tiles back to the image's", () => {
    const c = chart("anchorage");
    const [w, n] = pixelToLngLat(c, 0, 0, idx!.tile_size);
    const [e, s] = pixelToLngLat(c, c.width, c.height, idx!.tile_size);
    expect(e - w).toBeLessThan(180); // MapLibre's maxBounds can't handle anything wider
    expect(n).toBeLessThan(85);
    expect(s).toBeGreaterThan(-85);
    const { shift, block } = CHART_WORLD;
    expect(chartTile(shift, block, block)).toEqual([0, 0, 0]);
    expect(chartTile(shift + 2, block * 4 + 3, block * 4 + 1)).toEqual([2, 3, 1]);
    expect(chartTile(shift + 2, block * 4 + 4, block * 4)).toBeNull(); // past the image's edge
    expect(chartTile(shift - 1, 1, 1)).toBeNull();
  });
});
