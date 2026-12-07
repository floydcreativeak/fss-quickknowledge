/**
 * A whole FAA VFR sectional chart (map, legend and margins, unmodified) in a modal, opened on the chart that
 * covers a point, with a ring on the point. The chart image is tiled by deploy (scripts/sectional-charts.ts)
 * and drawn by MapLibre as a flat image: no reprojection, so it looks exactly like the paper chart.
 * Falls back to the sectional tile layer preview (SectionalModal) where no chart covers the point.
 */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Map as MlMap, Marker } from "maplibre-gl";
import { Icon } from "./Icon.tsx";
import { reduced } from "../lib/presence.ts";
import { assetUrl, type SiteMeta } from "../lib/data.ts";
import { CHART_WORLD, chartPixel, chartsAt, chartTile, pixelToLngLat, type SectionalChart } from "../lib/sectionalCharts.ts";

const SHIFT = CHART_WORLD.shift;
import { SectionalModal } from "./SectionalModal.tsx";

export type SectionalChartsLayer = NonNullable<NonNullable<SiteMeta["map_layers"]>["sectional_charts"]>;

/** True when the map menu and location panel should offer a sectional (whole chart or tile preview). */
export const hasSectional = (meta: SiteMeta | null | undefined) => !!(meta?.map_layers?.sectional || meta?.map_layers?.sectional_charts);

/** Opens the whole chart covering a point, or the tile preview where none does. */
export function SectionalViewer({ meta, lat, lon, title, onClose }: { meta: SiteMeta; lat: number; lon: number; title: string; onClose: () => void }) {
  const charts = meta.map_layers?.sectional_charts ?? null;
  const tiles = meta.map_layers?.sectional ?? null;
  const covering = useMemo(() => (charts ? chartsAt(charts.charts, lat, lon) : []), [charts, lat, lon]);
  if (charts && (covering.length || !tiles)) return <SectionalChartModal layer={charts} lat={lat} lon={lon} title={title} onClose={onClose} />;
  if (tiles) return <SectionalModal layer={tiles} lat={lat} lon={lon} title={title} onClose={onClose} />;
  return null;
}

export function SectionalChartModal({ layer, lat, lon, title, onClose }: { layer: SectionalChartsLayer; lat: number; lon: number; title: string; onClose: () => void }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const covering = useMemo(() => chartsAt(layer.charts, lat, lon), [layer, lat, lon]);
  const [chartId, setChartId] = useState<string>(covering[0]?.chart.id ?? layer.charts[0]?.id ?? "");
  const chart = layer.charts.find((c) => c.id === chartId) ?? layer.charts[0];
  const onChart = covering.some((r) => r.chart.id === chart?.id);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0); // bumped by "Try again" to rebuild the map
  const [closing, setClosing] = useState(false);
  const close = () => { if (closing) return; setClosing(true); window.setTimeout(() => dlg.current?.close(), reduced() ? 0 : 180); };
  const today = new Date().toISOString().slice(0, 10);
  const expired = today >= layer.edition.expires;

  useEffect(() => {
    const d = dlg.current!;
    if (!d.open) d.showModal?.();
    const onClosed = () => onClose();
    const onCancel = (e: Event) => { e.preventDefault(); close(); };
    d.addEventListener("close", onClosed);
    d.addEventListener("cancel", onCancel);
    return () => { d.removeEventListener("close", onClosed); d.removeEventListener("cancel", onCancel); };
  }, []);

  /** Where the point and the whole image sit in the flat tile world MapLibre draws. */
  const geom = (c: SectionalChart) => {
    const ts = layer.tile_size;
    const [x, y] = chartPixel(c, lat, lon);
    const [w, n] = pixelToLngLat(c, 0, 0, ts);
    const [e, s] = pixelToLngLat(c, c.width, c.height, ts);
    return { point: pixelToLngLat(c, x, y, ts), extent: [w, s, e, n] as [number, number, number, number] };
  };

  useEffect(() => {
    if (!chart) { setState("error"); return; }
    let cancelled = false;
    let ring: Marker | null = null;
    setState("loading");
    (async () => {
      try {
        const maplibregl = await import("maplibre-gl");
        if (cancelled || !host.current) return;
        const { point, extent } = geom(chart);
        const [w, s, e, n] = extent;
        const tpl = new URL(assetUrl(`${layer.base}${chart.id}/{z}/{y}/{x}.${layer.format}`), location.href).href.replace(/%7B/g, "{").replace(/%7D/g, "}");
        const tileRe = new RegExp(`/${chart.id}/(\\d+)/(\\d+)/(\\d+)\\.${layer.format}$`);
        const focusZoom = chart.max_zoom + SHIFT - 0.5;
        const map = new maplibregl.Map({
          container: host.current,
          style: {
            version: 8,
            sources: {
              chart: {
                type: "raster", tileSize: layer.tile_size, minzoom: SHIFT, maxzoom: chart.max_zoom + SHIFT, bounds: extent, attribution: layer.attribution,
                tiles: [tpl],
              },
            },
            layers: [
              { id: "bg", type: "background", paint: { "background-color": "#d9d6cf" } },
              { id: "chart", type: "raster", source: "chart", paint: { "raster-fade-duration": 0 } },
            ],
          },
          // The chart sits deeper in the tile world than its own files (see CHART_WORLD): map each request back.
          transformRequest: (url, kind) => {
            const m = kind === "Tile" ? tileRe.exec(url) : null;
            const t = m && chartTile(+m[1], +m[3], +m[2]);
            return t ? { url: url.replace(tileRe, `/${chart.id}/${t[0]}/${t[2]}/${t[1]}.${layer.format}`) } : { url };
          },
          center: onChart ? point : [(w + e) / 2, (s + n) / 2], zoom: focusZoom,
          maxZoom: chart.max_zoom + SHIFT + 2, renderWorldCopies: false,
          attributionControl: false, dragRotate: false, pitchWithRotate: false,
          // Phones run this on top of the main map, so keep graphics memory low: a small tile cache and at most
          // 2x pixels. (iOS drops the page's WebGL when it runs short, which leaves a frozen, blank map.)
          maxTileCacheSize: 40, maxTileCacheZoomLevels: 2, pixelRatio: Math.min(devicePixelRatio || 1, 2), fadeDuration: 0,
        });
        map.touchZoomRotate.disableRotation();
        map.keyboard.disableRotation();
        // Zoom out no further than the whole chart, and pan no further than its edges, with MapLibre's own limits
        // (no move handler of ours, which could fight them). The bounds get a margin so that, zoomed fully out,
        // they still cover the view and the whole chart shows.
        const limits = () => {
          map.setMaxBounds(null);
          const { clientWidth: vw, clientHeight: vh } = map.getContainer();
          if (!vw || !vh) return;
          const cam = map.cameraForBounds([[w, s], [e, n]], { padding: 8 });
          const minZ = Math.min(Math.max(cam?.zoom ?? SHIFT, SHIFT - 1), chart.max_zoom + SHIFT);
          const k = (layer.tile_size * 2 ** (chart.max_zoom + SHIFT)) / (512 * 2 ** minZ); // image px per screen px
          const px = Math.max(8 * k, (vw * k - chart.width) / 2 + k), py = Math.max(8 * k, (vh * k - chart.height) / 2 + k);
          const [bw, bn] = pixelToLngLat(chart, -px, -py, layer.tile_size);
          const [be, bs] = pixelToLngLat(chart, chart.width + px, chart.height + py, layer.tile_size);
          map.setMinZoom(minZ);
          map.setMaxBounds([[bw, bs], [be, bn]]);
        };
        limits();
        map.on("resize", limits);
        // The dialog is still opening (and sizing) when the map is made
        // so set the opening view again once the map has its real size.
        const start = () => { map.resize(); limits(); map.jumpTo(onChart ? { center: point, zoom: focusZoom } : { center: [(w + e) / 2, (s + n) / 2], zoom: map.getMinZoom() }); };
        start();
        map.once("load", start);
        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
        map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
        if (onChart) {
          const el = document.createElement("div");
          el.className = "sec-ring";
          ring = new maplibregl.Marker({ element: el }).setLngLat(point).addTo(map);
        }
        // If the browser drops the graphics context, say so and offer to reload the chart instead of freezing.
        map.getCanvas().addEventListener("webglcontextlost", () => { if (!cancelled) setState("error"); });
        let loaded = 0, failed = 0;
        map.on("sourcedata", (ev) => { if (ev.sourceId === "chart" && (ev as { tile?: unknown }).tile) loaded++; });
        map.on("error", (ev) => { if ((ev as { sourceId?: string }).sourceId === "chart") failed++; });
        map.once("idle", () => { if (!cancelled) setState(loaded === 0 && failed > 0 ? "error" : "ready"); });
        mapRef.current = map;
        (window as unknown as { __qkSectionalChart?: MlMap }).__qkSectionalChart = map;
      } catch (err) {
        console.error("sectional chart:", err);
        if (!cancelled) setState("error");
      }
    })();
    return () => { cancelled = true; ring?.remove(); mapRef.current?.remove(); mapRef.current = null; };
  }, [chart?.id, attempt]);

  const recentre = () => {
    const map = mapRef.current;
    if (!map || !chart) return;
    if (onChart) map.easeTo({ center: geom(chart).point, zoom: chart.max_zoom + SHIFT - 0.5 });
    else map.easeTo({ zoom: map.getMinZoom() });
  };
  const whole = () => { const map = mapRef.current; if (map) map.easeTo({ zoom: map.getMinZoom(), center: (() => { const [w, s, e, n] = geom(chart!).extent; return [(w + e) / 2, (s + n) / 2] as [number, number]; })() }); };
  const standalone = typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true);
  const others = layer.charts.filter((c) => !covering.some((r) => r.chart.id === c.id)).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <dialog ref={dlg} class={`chart-modal sectional-modal${closing ? " closing" : ""}`} aria-labelledby="secc-title"
      onKeyDown={(e) => { if (e.key === "Escape") e.stopPropagation(); /* close only the chart, not the panel behind it */ }}
      onClick={(e) => { if (e.target === dlg.current) close(); }}>
      <div class="chart-modal-inner">
        <header class="chart-modal-head">
          <div style="min-width:0">
            <h2 id="secc-title">{title}</h2>
            <div class="muted small sec-sub">
              {layer.status !== "approved" && <span class="badge draft">Draft</span>}
              <span>{chart?.name} sectional<span class="sec-note">, effective {layer.edition.effective} to {layer.edition.expires}</span>. Unmodified FAA chart. Not for navigation.</span>
              {expired && <strong>This edition has expired; the update is pending.</strong>}
            </div>
          </div>
          <div class="row" style="flex-wrap:nowrap">
            <a class="btn" href={layer.page} target="_blank" rel="noopener" aria-label={`FAA VFR charts page (${standalone ? "opens in browser" : "new tab"})`}><Icon name="external" /> <span class="hide-narrow" aria-hidden="true">FAA charts</span></a>
            <button class="icon-btn" onClick={close} aria-label="Close sectional" autoFocus><Icon name="x" /></button>
          </div>
        </header>
        <div class="sec-bar">
          <label class="sec-pick">
            <span class="small muted">Chart</span>
            <select value={chart?.id} onChange={(e) => setChartId((e.target as HTMLSelectElement).value)}>
              {covering.length > 0 && (
                <optgroup label="Showing this point">
                  {covering.map((r) => <option key={r.chart.id} value={r.chart.id}>{r.chart.name}</option>)}
                </optgroup>
              )}
              <optgroup label={covering.length ? "Other Alaska charts" : "Alaska charts"}>
                {others.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </optgroup>
            </select>
          </label>
          <span class="sec-tools">
            {onChart && <button class="icon-btn" onClick={recentre} aria-label="Back to the marked point" title="Back to the marked point"><Icon name="target" /></button>}
            <button class="icon-btn" onClick={whole} aria-label="Whole chart" title="Whole chart"><Icon name="fit" /></button>
          </span>
          {!onChart && <span class="small muted sec-off">This chart doesn't show the point.</span>}
        </div>
        <div class="chart-modal-body sectional-body">
          <div ref={host} class="sectional-map" role="region" aria-label={`${chart?.name ?? ""} sectional chart`} />
          {state === "loading" && <p class="muted sectional-status" role="status">Loading the chart…</p>}
          {state === "error" && (
            <div class="sectional-status" role="alert">
              <p>The chart couldn't be shown. Check the connection, or use the FAA charts page.</p>
              <button class="btn" onClick={() => setAttempt((a) => a + 1)}>Try again</button>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
