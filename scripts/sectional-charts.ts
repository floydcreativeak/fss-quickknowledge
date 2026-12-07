/**
 * Alaska VFR sectional charts, whole and unmodified, as zoomable image tiles.
 *
 * The FAA publishes each sectional as a GeoTIFF (the full chart: map, legend and margins) in a zip on
 * aeronav.faa.gov. This script records each chart's georeferencing in a committed index and turns the
 * images into tiles the site's chart viewer shows (half resolution, WebP, Google tile layout).
 *
 *   npx tsx scripts/sectional-charts.ts --fetch --work <dir>            find the edition in effect today, download it,
 *                                                                       write data/generated/sectional-charts/index.json
 *   npx tsx scripts/sectional-charts.ts --zips <dir> --edition <M-D-Y>  same, from zips already downloaded
 *   ... --tiles <out dir>                                               also build the tiles (needs gdal-bin, libvips-tools)
 *   npx tsx scripts/sectional-charts.ts --from-index --work <dir> --tiles public/sectional
 *                                                                       deploy: download exactly the zips in the index,
 *                                                                       check their sha256, build the tiles
 * The tiles are not committed (about 180 MB an edition).
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { arg, p, readJson, today, writeJson } from "./lib/paths.ts";

const VFR_PAGE = "https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/vfr/";
const INDEX = p("data/generated/sectional-charts/index.json");
/** The Alaska sectionals, as the FAA names their zips. */
const ALASKA = ["Anchorage", "Bethel", "Cape_Lisburne", "Cold_Bay", "Dawson", "Dutch_Harbor", "Fairbanks", "Juneau", "Ketchikan",
  "Kodiak", "McGrath", "Nome", "Point_Barrow", "Seward", "Western_Aleutian_Islands"];
const SCALE = 0.5; // half the FAA's 300 dpi: still readable, about a third of the size
const TILE = 256;
const UA = { "user-agent": "quick-knowledge-data-update" };

export interface SectionalIndex {
  _note: string;
  edition: { effective: string; expires: string; folder: string; page: string; checked_on: string };
  scale: number; tile_size: number; format: "webp";
  zips: { name: string; url: string; sha256: string; bytes: number }[];
  charts: {
    id: string; name: string; zip: string; file: string;
    /** Size of the tiled image (after scaling), and the deepest tile level. */
    width: number; height: number; max_zoom: number;
    /** Lambert conformal conic (2SP) on GRS 1980, from the GeoTIFF. */
    lcc: { lat0: number; lon0: number; lat1: number; lat2: number; x0: number; y0: number; a: number; rf: number };
    /** Projected metres of the tiled image's top-left corner, and metres per tiled pixel (y negative). */
    transform: [number, number, number, number];
    /** Geographic bounding box of the whole image, from the FAA metadata: [west, south, east, north]. */
    bounds: [number, number, number, number];
  }[];
}

const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).toString();
const slug = (s: string) => s.replace(/ SEC$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const iso = (mdy: string) => { const [m, d, y] = mdy.split("-"); return `${y}-${m}-${d}`; };

async function save(url: string, file: string) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  writeFileSync(file, Buffer.from(await r.arrayBuffer()));
}

/** Edition folders listed on the FAA VFR page (MM-DD-YYYY), and the one in effect today. */
async function currentEdition() {
  const html = await (await fetch(VFR_PAGE, { headers: UA })).text();
  const folders = [...new Set([...html.matchAll(/aeronav\.faa\.gov\/visual\/(\d{2}-\d{2}-\d{4})\/sectional-files\//g)].map((m) => m[1]))]
    .sort((a, b) => iso(a).localeCompare(iso(b)));
  const now = today();
  const current = folders.filter((f) => iso(f) <= now).at(-1);
  if (!current) throw new Error(`No sectional edition in effect on ${VFR_PAGE}`);
  const next = folders.find((f) => iso(f) > iso(current));
  return { folder: current, next };
}

/** Read one GeoTIFF's georeferencing (gdalinfo) and its bounding box (the FAA metadata page beside it). */
function describe(tif: string) {
  const info = JSON.parse(run("gdalinfo", ["-json", tif]));
  const wkt: string = info.coordinateSystem.wkt;
  const num = (name: string) => {
    const m = new RegExp(`PARAMETER\\["${name}",(-?[\\d.]+)`).exec(wkt);
    if (!m) throw new Error(`${tif}: no "${name}" in its projection`);
    return Number(m[1]);
  };
  if (!/Lambert Conic Conformal \(2SP\)/.test(wkt)) throw new Error(`${tif}: expected Lambert conformal conic (2SP)`);
  const ell = /ELLIPSOID\["[^"]*",([\d.]+),([\d.]+)/.exec(wkt)!;
  const [ox, px, , oy, , py] = info.geoTransform as number[];
  const htm = readFileSync(tif.replace(/\.tif$/i, ".htm"), "utf8");
  const bc = (k: string) => Number(new RegExp(`${k}_Bounding_Coordinate:</span>\\s*<span[^>]*>(-?[\\d.]+)`).exec(htm)?.[1]);
  const bounds: [number, number, number, number] = [bc("West"), bc("South"), bc("East"), bc("North")];
  if (bounds.some((v) => !Number.isFinite(v))) throw new Error(`${tif}: no bounding coordinates in its metadata page`);
  const [w, h] = info.size as [number, number];
  return {
    width: Math.round(w * SCALE), height: Math.round(h * SCALE),
    lcc: {
      lat0: num("Latitude of false origin"), lon0: num("Longitude of false origin"),
      lat1: num("Latitude of 1st standard parallel"), lat2: num("Latitude of 2nd standard parallel"),
      x0: num("Easting at false origin"), y0: num("Northing at false origin"),
      a: Number(ell[1]), rf: Number(ell[2]),
    },
    transform: [ox, px / SCALE, oy, py / SCALE] as [number, number, number, number],
    bounds,
    bands: (info.bands as { colorInterpretation?: string }[]).length,
  };
}

/** The chart image as half-resolution WebP tiles: <out>/<id>/<z>/<y>/<x>.webp. Returns the deepest level. */
function tiles(tif: string, bands: number, out: string, work: string): number {
  mkdirSync(work, { recursive: true });
  const rgb = join(work, "rgb.tif");
  const half = join(work, "half.v");
  // FAA sectionals are palette images: expand to RGB first.
  run("gdal_translate", ["-q", ...(bands === 1 ? ["-expand", "rgb"] : []), "-co", "COMPRESS=NONE", tif, rgb]);
  run("vips", ["resize", rgb, half, String(SCALE)]);
  rmSync(out, { recursive: true, force: true });
  run("vips", ["dzsave", half, out, "--layout", "google", "--tile-size", String(TILE), "--suffix", ".webp[Q=70]", "--background", "255 255 255", "--skip-blanks", "-1"]);
  rmSync(rgb, { force: true }); rmSync(half, { force: true });
  for (const f of ["blank.png", "vips-properties.xml"]) rmSync(join(out, f), { force: true });
  return Math.max(...readdirSync(out).filter((d) => /^\d+$/.test(d)).map(Number));
}

const tilesOut = arg("tiles");
const work = arg("work") ?? "sectional-download";
mkdirSync(work, { recursive: true });

if (process.argv.includes("--from-index")) {
  // Deploy: exactly the reviewed edition.
  const idx = readJson<SectionalIndex>(INDEX);
  if (!tilesOut) throw new Error("--from-index needs --tiles <out dir>");
  for (const z of idx.zips) {
    const file = join(work, `${z.name}.zip`);
    if (!existsSync(file) || sha256(file) !== z.sha256) await save(z.url, file);
    if (sha256(file) !== z.sha256) throw new Error(`${z.name}.zip doesn't match the approved index (the FAA may have replaced the edition): merge the sectional update PR first`);
    mkdirSync(join(work, "tif"), { recursive: true });
    run("unzip", ["-q", "-o", file, "-d", join(work, "tif")]);
  }
  for (const c of idx.charts) {
    const d = describe(join(work, "tif", c.file));
    const max = tiles(join(work, "tif", c.file), d.bands, join(tilesOut, c.id), join(work, "tmp"));
    if (max !== c.max_zoom) throw new Error(`${c.id}: tiles don't match the index`);
    console.log(`${c.id}: ${c.width}×${c.height}, levels 0–${max}`);
  }
  process.exit(0);
}

// Index (and optionally tiles) for the edition in effect, or for zips already downloaded.
let folder = arg("edition");
let next: string | undefined;
const zipsDir = arg("zips") ?? join(work, "zips");
if (process.argv.includes("--fetch")) {
  ({ folder, next } = await currentEdition());
  const old = existsSync(INDEX) ? readJson<SectionalIndex>(INDEX) : null;
  if (old?.edition.folder === folder && !tilesOut) { console.log(`Sectionals ${folder}: index already current.`); process.exit(0); }
  mkdirSync(zipsDir, { recursive: true });
  for (const n of ALASKA) await save(`https://aeronav.faa.gov/visual/${folder}/sectional-files/${n}.zip`, join(zipsDir, `${n}.zip`));
}
if (!folder) throw new Error("Give --fetch, or --zips <dir> with --edition <MM-DD-YYYY>");
const effective = iso(folder);
const expires = next ? iso(next) : new Date(Date.parse(effective) + 56 * 864e5).toISOString().slice(0, 10);

const index: SectionalIndex = {
  _note: "Generated by scripts/sectional-charts.ts from the FAA's Alaska sectional GeoTIFFs (public, unmodified). Never edit by hand.",
  edition: { effective, expires, folder, page: VFR_PAGE, checked_on: today() },
  scale: SCALE, tile_size: TILE, format: "webp", zips: [], charts: [],
};
for (const n of ALASKA) {
  const zip = join(zipsDir, `${n}.zip`);
  if (!existsSync(zip)) throw new Error(`Missing ${zip}`);
  index.zips.push({ name: n, url: `https://aeronav.faa.gov/visual/${folder}/sectional-files/${n}.zip`, sha256: sha256(zip), bytes: readFileSync(zip).length });
  const dir = join(work, "tif", n);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  run("unzip", ["-q", "-o", zip, "-d", dir]);
  for (const f of readdirSync(dir).filter((f) => /\.tif$/i.test(f)).sort()) {
    const d = describe(join(dir, f));
    const id = slug(basename(f, ".tif"));
    const max = tilesOut ? tiles(join(dir, f), d.bands, join(tilesOut, id), join(work, "tmp"))
      : Math.ceil(Math.log2(Math.max(d.width, d.height) / TILE));
    index.charts.push({ id, name: basename(f, ".tif").replace(/ SEC$/i, ""), zip: n, file: f, width: d.width, height: d.height, max_zoom: max, lcc: d.lcc, transform: d.transform, bounds: d.bounds });
    console.log(`${id}: ${d.width}×${d.height}${tilesOut ? `, levels 0–${max}` : ""}`);
  }
}
writeJson(INDEX, index);
console.log(`Sectionals effective ${effective} to ${expires}: ${index.charts.length} charts → ${INDEX}`);
