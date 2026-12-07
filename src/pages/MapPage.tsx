import { sheetActive } from "../lib/sheet.ts";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { signalPageReady } from "../lib/pageReady.ts";
import type { Map as MlMap } from "maplibre-gl";
import { STREETS_NO_LABELS } from "../lib/tiles.ts";
import { createAlaskaMap, SECTIONAL_MIN_ZOOM, type AlaskaMap, type Basemap } from "../lib/map.ts";
import { addTerrainLayers, anchorOf, type TerrainLayers } from "../lib/terrainLayers.ts";
import type { SiteLocation, SiteTerrain, TerrainKind } from "../data/types.ts";
import { FACILITY_LABEL, loadData, type SiteMeta } from "../lib/data.ts";
import { continuousLon } from "../lib/rules.ts";
import { effectiveTheme } from "../lib/theme.ts";
import { storage } from "../lib/storage.ts";
import { useLast, usePresence } from "../lib/presence.ts";
import { Icon } from "../components/Icon.tsx";
import { LocationPanel } from "../components/LocationPanel.tsx";
import { TerrainPanel } from "../components/TerrainPanel.tsx";
import { AreaName, byAreaName } from "../components/AreaName.tsx";
import { loadTerrain, useMapMenu } from "../components/useMapMenu.tsx";
import { FloatCtl, MapHints } from "../components/MapControls.tsx";
import { PIN_GROUP, PIN_STYLE, shapePath, type PinGroup } from "../components/pins.ts";

const param = (k: string): string | null => {
  const q = location.hash.split("?")[1];
  return q ? new URLSearchParams(q).get(k) : null;
};

const GROUPS = Object.keys(PIN_STYLE) as PinGroup[];

/** Terrain layer switches, in the order the brief lists them. Water covers bays, sounds and lakes. */
const TERRAIN_LAYERS: { key: TerrainKind; label: string }[] = [
  { key: "range", label: "Mountain ranges" },
  { key: "peak", label: "Peaks and volcanoes" },
  { key: "pass", label: "Passes" },
  { key: "river", label: "Rivers" },
  { key: "water", label: "Bays, sounds and lakes" },
  { key: "place", label: "Weather place names (AAWU)" },
];
const ALL_TERRAIN = TERRAIN_LAYERS.map((l) => l.key);

/** Preset views. 3D adds tilt and a slight rotation. */
const PRESETS = {
  alaska: { label: "All Alaska" },
  "alaska-range": { label: "Alaska Range", center: [-150.6, 63.0] as [number, number], zoom: 6.6, pitch: 62, bearing: -15 },
  "cook-inlet": { label: "Cook Inlet", center: [-151.3, 60.7] as [number, number], zoom: 6.6, pitch: 55, bearing: 15 },
};
type PresetKey = keyof typeof PRESETS;

type Ctl = "base" | "layers" | "view" | "3d";

export function MapPage() {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [data, setData] = useState<{ locations: SiteLocation[]; meta: SiteMeta } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What the detail panel shows: a study location or a terrain feature (one at a time).
  const [selected, setSelected] = useState<string | null>(() => param("loc"));
  const [featureId, setFeatureId] = useState<string | null>(() => param("f"));
  const [query, setQuery] = useState("");
  // Filters open on a first visit (and when left open on desktop), except where a linked item would share the bottom of a narrow screen.
  const [showOptions, setShowOptions] = useState(() => {
    const desktop = window.matchMedia("(min-width: 1024px)").matches;
    if ((param("loc") || param("f")) && !desktop) return false;
    const v = storage.get("map.options");
    return v === null || (v === "open" && desktop);
  });
  useEffect(() => storage.set("map.options", showOptions ? "open" : "closed"), [showOptions]);

  // ---- Layers ----
  const [topo, setTopo] = useState(() => storage.get("map.topo") !== "0");
  useEffect(() => storage.set("map.topo", topo ? "1" : "0"), [topo]);
  const [outlines, setOutlines] = useState(() => storage.get("map.outlines") !== "0");
  useEffect(() => storage.set("map.outlines", outlines ? "1" : "0"), [outlines]);
  const [basemap, setBasemap] = useState<Basemap>(() => (["plain", "streets", "sectional"].includes(storage.get("map.basemap") ?? "") ? storage.get("map.basemap") : "plain") as Basemap);
  useEffect(() => storage.set("map.basemap", basemap), [basemap]);
  const [names, setNames] = useState(() => storage.get("map.names") !== "0");
  useEffect(() => storage.set("map.names", names ? "1" : "0"), [names]);
  const [showSecondary, setShowSecondary] = useState(() => storage.get("map.secondary") === "1");
  useEffect(() => storage.set("map.secondary", showSecondary ? "1" : "0"), [showSecondary]);
  // Terrain feature layers: all on by default, and when arriving from an old Terrain page link (#/terrain).
  const [kinds, setKinds] = useState<Set<TerrainKind>>(() => {
    if (param("terrain") === "1") return new Set(ALL_TERRAIN);
    try { const v = storage.get("map.terrain"); if (v) return new Set((JSON.parse(v) as TerrainKind[]).filter((k) => ALL_TERRAIN.includes(k))); } catch { /* default */ }
    return new Set(ALL_TERRAIN);
  });
  useEffect(() => storage.set("map.terrain", JSON.stringify([...kinds])), [kinds]);
  const [outlineData, setOutlineData] = useState<GeoJSON.FeatureCollection | null>(null);
  useEffect(() => { fetch(`${import.meta.env.BASE_URL}data/area-outlines.json`).then((r) => r.ok ? r.json() : null).then(setOutlineData, () => {}); }, []);

  // ---- View ----
  const [globe, setGlobe] = useState(false);
  const [is3d, setIs3d] = useState(false);
  const [exaggeration, setExaggeration] = useState(1.5);
  const [pitch, setPitch] = useState(0);
  const [bearing, setBearing] = useState(0);

  // Floating controls: one popover open at a time; it closes on Escape or a press elsewhere.
  const [openCtl, setOpenCtl] = useState<Ctl | null>(null);
  const ctlRef = useRef<HTMLDivElement>(null);
  const toggleCtl = (c: Ctl) => setOpenCtl((o) => (o === c ? null : c));
  useEffect(() => {
    if (!openCtl) return;
    const away = (e: Event) => { if (!ctlRef.current?.contains(e.target as Node)) setOpenCtl(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpenCtl(null); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [openCtl]);

  // Every area and facility type starts checked; null means "not narrowed yet" (all shown, all boxes checked).
  const [areaSel, setAreas] = useState<Set<string> | null>(null);
  const [groupSel, setGroups] = useState<Set<PinGroup> | null>(null);

  useEffect(() => { loadData().then(setData, (e) => { setError(String(e)); signalPageReady(); }); }, []);
  // Terrain features load once a terrain layer is on (or a feature is linked).
  const [terrain, setTerrain] = useState<SiteTerrain[] | null>(null);
  const wantTerrain = kinds.size > 0 || !!featureId;
  // Loaded after the map's first frame (a linked feature loads at once), so the map itself appears sooner.
  const [settled, setSettled] = useState(false);
  useEffect(() => { if (wantTerrain && !terrain && (settled || featureId)) loadTerrain().then(setTerrain, () => {}); }, [wantTerrain, settled]);

  const visible = useMemo(() => {
    if (!data) return [];
    return data.locations.filter((l) =>
      l.id === selected || ( // a location picked from search always shows
        (showSecondary || l.tier !== "secondary") &&
        (!areaSel || (l.study_area && areaSel.has(l.study_area))) &&
        (!groupSel || groupSel.has(PIN_GROUP[l.facility_type]))));
  }, [data, areaSel, groupSel, showSecondary, selected]);
  const secondaryCount = useMemo(() => (data?.locations ?? []).filter((l) => l.tier === "secondary").length, [data]);
  const primaryLocs = useMemo(() => (data?.locations ?? []).filter((l) => l.tier !== "secondary"), [data]);
  const visibleTerrain = useMemo(() => (terrain ?? []).filter((f) => f.id === featureId || kinds.has(f.kind === "lake" ? "water" : f.kind)), [terrain, kinds, featureId]);

  const results = useMemo(() => {
    const q = query.trim().toUpperCase();
    if (!data || q.length < 2) return [];
    return data.locations
      .filter((l) => l.label.toUpperCase().includes(q) || l.faa_id?.startsWith(q) || l.icao_id?.startsWith(q))
      .slice(0, 8);
  }, [data, query]);

  const amRef = useRef<AlaskaMap | null>(null);
  const tlRef = useRef<TerrainLayers | null>(null);
  const menuApi = useRef<ReturnType<typeof useMapMenu>>(null!);
  const [ready, setReady] = useState(0);
  const [zoom, setZoom] = useState(0);

  // Create the map once data has loaded.
  useEffect(() => {
    if (!data || !el.current || amRef.current) return;
    let cancelled = false;
    createAlaskaMap(el.current, { topo, names, orbit: true, attribution: "Natural Earth (public domain) · USGS GNIS · FAA NASR · NWS AAWU" }).then(async (am) => {
      if (cancelled) { am.destroy(); return; }
      amRef.current = am;
      mapRef.current = am.map;
      menuApi.current.attach(am);
      am.onPick((id) => {
        if (menuApi.current.skipClick()) return;
        if (id) openDetails(id);
      });
      am.enableHoverTags((id) => {
        const l = data.locations.find((x) => x.id === id);
        return l ? { name: l.label, code: l.faa_id ?? l.icao_id } : null;
      });
      const tl = await addTerrainLayers(am);
      if (cancelled) return;
      tlRef.current = tl;
      tl.onPick((id) => {
        // While measuring, a feature marker ends the measurement there.
        const f = id ? terrainRef.current?.find((x) => x.id === id) : undefined;
        if (f && menuApi.current.endAtFeature(f)) return;
        if (menuApi.current.skipClick()) return;
        if (id) openFeature(id);
        else setFeatureId(null); // a click on the map away from a feature
      });
      setZoom(am.map.getZoom());
      am.map.on("zoomend", () => setZoom(am.map.getZoom()));
      am.map.on("rotate", () => setBearing(Math.round(am.map.getBearing())));
      am.map.on("pitch", () => setPitch(Math.round(am.map.getPitch())));
      setReady((n) => n + 1);
      // The map is ready once its first frame with pins has drawn.
      am.map.once("idle", () => { signalPageReady(); setSettled(true); });
    });
    return () => { cancelled = true; };
  }, [data]);
  const terrainRef = useRef(terrain);
  terrainRef.current = terrain;

  // Remove the map when leaving the page.
  useEffect(() => () => { tlRef.current?.destroy(); amRef.current?.destroy(); amRef.current = null; mapRef.current = null; tlRef.current = null; }, []);

  useEffect(() => { amRef.current?.setPins(visible); }, [visible, ready]);
  useEffect(() => { if (ready) tlRef.current?.setFeatures(visibleTerrain); }, [visibleTerrain, ready]);
  useEffect(() => { if (ready) tlRef.current?.setSelected(featureId); }, [featureId, ready, terrain]);

  /** Centre a point in the part of the map the panels leave visible. */
  const focusOn = (lon: number, lat: number, minZoom?: number) => {
    const map = mapRef.current;
    if (!map) return;
    // The panel may not be mounted yet, so use the sizes the CSS gives it: 360 px on the right on desktop,
    // min(340 px, 45%) on the left in landscape, and a bottom sheet (its peek height until it reports one) otherwise.
    const w = map.getContainer().clientWidth, H = map.getContainer().clientHeight;
    const desktop = window.matchMedia("(min-width: 1024px)").matches;
    const left = desktop ? (map.getContainer().closest(".map-layout")?.querySelector<HTMLElement>(".map-options")?.offsetWidth ?? 0) : Math.min(340, w * 0.45) + 8;
    const padding = sheetActive() ? { bottom: Math.min(sheetH.current || 200, H * 0.75), top: 0, left: 0, right: 0 }
      : desktop ? { top: 0, bottom: 0, left, right: 360 } : { top: 0, bottom: 0, left, right: 0 };
    map.easeTo({ center: [lon, lat], zoom: minZoom == null ? map.getZoom() : Math.max(map.getZoom(), minZoom), padding });
  };
  // Keep the selected point in view above the sheet as it is dragged between heights.
  const sheetH = useRef(0);
  const selPoint = useRef<[number, number] | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const h = (e as CustomEvent<number>).detail;
      if (!h || Math.abs(h - sheetH.current) < 2) { sheetH.current = h; return; }
      sheetH.current = h;
      if (selPoint.current) focusOn(selPoint.current[0], selPoint.current[1]);
    };
    addEventListener("qk:sheet", on);
    return () => removeEventListener("qk:sheet", on);
  }, []);

  // Selection: highlight, keep in the URL (#/map?loc=<id> or ?f=<id>), bring into view.
  useEffect(() => {
    const next = selected ? `#/map?loc=${encodeURIComponent(selected)}` : featureId ? `#/map?f=${encodeURIComponent(featureId)}` : "#/map";
    if (location.hash !== next) history.replaceState(history.state, "", next);
  }, [selected, featureId]);
  useEffect(() => {
    if (mapRef.current) amRef.current?.setRing(selected);
    const loc = data?.locations.find((l) => l.id === selected);
    selPoint.current = loc ? [continuousLon(loc.lon), loc.lat] : null;
    if (loc) focusOn(continuousLon(loc.lon), loc.lat, 6);
  }, [selected, ready, data]);
  useEffect(() => {
    const f = terrain?.find((x) => x.id === featureId);
    if (f) { const [lon, lat] = anchorOf(f); selPoint.current = [continuousLon(lon), lat]; if (ready) focusOn(continuousLon(lon), lat, 7); }
    else if (featureId == null && !selected) selPoint.current = null;
  }, [featureId, ready, terrain]);

  useEffect(() => { if (ready) amRef.current?.setTopo(topo); }, [topo, ready]);
  const sectional = data?.meta.map_layers?.sectional ?? null;
  // A stored "sectional" choice falls back to plain where the layer isn't published.
  const shownBase: Basemap = basemap === "sectional" && !sectional ? "plain" : basemap;
  useEffect(() => { if (ready) amRef.current?.setBasemap(shownBase, sectional); }, [shownBase, sectional, ready]);
  // Background names (Natural Earth) skip anything the terrain layers already label.
  useEffect(() => {
    if (ready) amRef.current?.setNames(names, visibleTerrain.length ? new Set(visibleTerrain.map((f) => f.name.toLowerCase())) : undefined);
  }, [names, ready, visibleTerrain]);
  useEffect(() => { if (ready) amRef.current?.setAreaOutlines(outlineData, outlines); }, [outlines, outlineData, ready]);
  useEffect(() => { if (ready) mapRef.current?.setProjection({ type: globe ? "globe" : "mercator" }); }, [globe, ready]);
  // 3D on and off, and the exaggeration.
  useEffect(() => { if (ready) void tlRef.current?.set3d(is3d, exaggeration); }, [is3d, ready]);
  useEffect(() => { if (ready && is3d) mapRef.current?.setTerrain({ source: "dem3d", exaggeration }); }, [exaggeration]);

  // On narrow screens only one sheet at a time: filters and details share the bottom of the screen.
  const narrowNow = () => window.matchMedia("(max-width: 1023px)").matches;
  const openDetails = (id: string | null) => { if (id && narrowNow()) setShowOptions(false); setFeatureId(null); setSelected(id); };
  const openFeature = (id: string) => { if (narrowNow()) setShowOptions(false); setSelected(null); setFeatureId(id); };
  // Context menu, measuring, and the sectional, Chart Supplement and report form it opens.
  const mm = useMapMenu({
    amRef, ready, locations: data?.locations ?? [], nearbyLocations: visible, terrain, outlines: outlineData, meta: data?.meta,
    onLocation: (id) => openDetails(id),
    onTerrain: (id) => openFeature(id),
    featureFromElement: (e) => (e?.closest?.(".tf") as HTMLElement | null)?.dataset.id ?? null,
  });
  menuApi.current = mm;

  const goPreset = (k: PresetKey) => {
    const map = mapRef.current;
    if (!map) return;
    const p = PRESETS[k];
    if (!("center" in p)) {
      const cam = map.cameraForBounds([[-189, 50.5], [-129, 71.8]], { padding: 24 });
      map.flyTo({ center: cam?.center ?? [-155, 62], zoom: cam?.zoom ?? 3, pitch: 0, bearing: 0 });
    } else map.flyTo({ center: p.center, zoom: p.zoom, pitch: is3d ? p.pitch : 0, bearing: is3d ? p.bearing : 0 });
  };

  const loc = data?.locations.find((l) => l.id === selected) ?? null;
  const feature = terrain?.find((f) => f.id === featureId) ?? null;
  // Panels animate out: keep them mounted (with their last content) until the exit transition ends.
  const optsP = usePresence(showOptions);
  const detP = usePresence(!!loc);
  const shownLoc = useLast(loc);
  const terP = usePresence(!!feature);
  const shownFeature = useLast(feature);
  const areaCodes = useMemo(() => [...new Set((data?.locations ?? []).map((l) => l.study_area).filter(Boolean) as string[])].sort(byAreaName(data?.meta)), [data]);
  const toggle = <T,>(set: Set<T>, v: T) => { const n = new Set(set); n.has(v) ? n.delete(v) : n.add(v); return n; };
  // Checking every box again returns to "all", which also keeps locations with no study area.
  const norm = <T,>(set: Set<T>, total: number) => (set.size === total ? null : set);
  const areas = areaSel ?? new Set(areaCodes);
  const groups = groupSel ?? new Set(GROUPS);
  const filtered = !!(areaSel || groupSel);

  if (error) return <div class="page"><h1>Map</h1><p>Could not load location data ({error}). Run <code>npm run data:build</code>.</p></div>;

  return (
    <div class={`map-layout${loc || feature ? " has-panel" : ""}${showOptions ? " has-options" : ""}${mm.measuring ? " measuring" : ""}`} data-theme-hint={effectiveTheme()}>
      <div class="map-wrap">
        <div ref={el} class="map" role="region" aria-label="Map of Alaska study locations and terrain" />
        {shownBase === "sectional" && ready > 0 && !mm.active && zoom < SECTIONAL_MIN_ZOOM - 0.01 && (
          <button class="map-note" onClick={() => mapRef.current?.easeTo({ zoom: SECTIONAL_MIN_ZOOM })}>Zoom in to see the sectional</button>
        )}
        <div class="map-fabs" ref={ctlRef}>
          <FloatCtl id="basemap" icon="map" label="Base map" open={openCtl === "base"} onToggle={() => toggleCtl("base")}>
            <div class="seg" role="radiogroup" aria-label="Base map">
              <label><input type="radio" name="basemap" checked={shownBase === "plain"} onChange={() => setBasemap("plain")} />Plain</label>
              <label><input type="radio" name="basemap" checked={shownBase === "streets"} onChange={() => setBasemap("streets")} />Streets</label>
              {sectional && <label><input type="radio" name="basemap" checked={shownBase === "sectional"} onChange={() => setBasemap("sectional")} />Sectional</label>}
            </div>
            {shownBase === "plain" && <p class="muted small">Natural Earth land and water.</p>}
            {shownBase === "streets" && <p class="muted small">OpenStreetMap{STREETS_NO_LABELS ? " (CARTO, no labels)" : ""}, shaded by the topographic layer when it's on. Zoom in for streets.</p>}
            {shownBase === "sectional" && sectional && (
              <p class="muted small">{sectional.status !== "approved" && <><span class="badge draft">Draft</span>{" "}</>}<a href={sectional.page} target="_blank" rel="noopener">{sectional.title}</a>, unmodified, for reference. Not for navigation.</p>
            )}
          </FloatCtl>
          <FloatCtl id="layers" icon="layers" label="Layers" open={openCtl === "layers"} onToggle={() => toggleCtl("layers")}>
            <h3>Map</h3>
            <label class="switch"><input type="checkbox" checked={topo} onChange={(e) => setTopo(e.currentTarget.checked)} />Topographic shading</label>
            <label class="switch"><input type="checkbox" checked={outlines} onChange={(e) => setOutlines(e.currentTarget.checked)} />Study area outlines (approximate)</label>
            {outlines && <p class="muted small">General areas drawn from the study locations, not official forecast-zone boundaries.</p>}
            {secondaryCount > 0 && (
              <label class="switch"><input type="checkbox" checked={showSecondary} onChange={(e) => setShowSecondary(e.currentTarget.checked)} />Supplementary locations ({secondaryCount})</label>
            )}
            <label class="switch"><input type="checkbox" checked={names} onChange={(e) => setNames(e.currentTarget.checked)} />Other water and mountain names</label>
            <div class="row" style="justify-content:space-between;margin-top:6px">
              <h3>Terrain</h3>
              <button class="link-btn" onClick={() => setKinds(kinds.size ? new Set() : new Set(ALL_TERRAIN))}>{kinds.size ? "Hide all" : "Show all"}</button>
            </div>
            {TERRAIN_LAYERS.map((l) => (
              <label class="switch" key={l.key}><input type="checkbox" checked={kinds.has(l.key)} onChange={() => setKinds(toggle(kinds, l.key))} />{l.label}</label>
            ))}
          </FloatCtl>
          <FloatCtl id="view" icon="world" label="Flat or globe" open={openCtl === "view"} active={globe} onToggle={() => toggleCtl("view")}>
            <div class="seg" role="radiogroup" aria-label="Projection">
              <label><input type="radio" name="proj" checked={!globe} onChange={() => setGlobe(false)} /><Icon name="map" /> Flat</label>
              <label><input type="radio" name="proj" checked={globe} onChange={() => setGlobe(true)} /><Icon name="world" /> Globe</label>
            </div>
          </FloatCtl>
          <FloatCtl id="dim" icon="cube" label="2D or 3D" open={openCtl === "3d"} active={is3d} onToggle={() => toggleCtl("3d")}>
            <div class="seg" role="radiogroup" aria-label="2D or 3D">
              <label><input type="radio" name="dim" checked={!is3d} onChange={() => setIs3d(false)} /><Icon name="map" /> 2D</label>
              <label><input type="radio" name="dim" checked={is3d} onChange={() => setIs3d(true)} /><Icon name="mountain" /> 3D</label>
            </div>
            {is3d && (
              <div class="ctl-3d">
                <label class="range-row" for="t-pitch">Tilt <output>{pitch}°</output></label>
                <input id="t-pitch" type="range" min={0} max={75} step={1} value={pitch} onInput={(e) => mapRef.current?.setPitch(Number(e.currentTarget.value))} />
                <label class="range-row" for="t-bearing">Rotate <output>{bearing}°</output></label>
                <input id="t-bearing" type="range" min={-180} max={180} step={1} value={bearing} onInput={(e) => mapRef.current?.setBearing(Number(e.currentTarget.value))} />
                <label class="range-row" for="t-exag">Vertical exaggeration <output>{exaggeration.toFixed(1)}×</output></label>
                <input id="t-exag" type="range" min={1} max={3} step={0.1} value={exaggeration} onInput={(e) => setExaggeration(Number(e.currentTarget.value))} />
                <button class="btn" onClick={() => mapRef.current?.easeTo({ bearing: 0, pitch: 0 })}><Icon name="compass" /> Reset north</button>
                <p class="muted small">3D is for study only, not terrain avoidance.</p>
              </div>
            )}
            <h3>Preset views</h3>
            <div class="row" style="gap:6px;flex-wrap:wrap">
              {(Object.keys(PRESETS) as PresetKey[]).map((k) => <button key={k} class="btn" onClick={() => goPreset(k)}>{PRESETS[k].label}</button>)}
            </div>
          </FloatCtl>
        </div>
        <div class="map-tools">
          <div class="map-search">
            <Icon name="search" />
            <label class="sr-only" for="map-q">Search by name, FAA ID or ICAO ID</label>
            <input id="map-q" class="field" type="search" placeholder="Name, FAA or ICAO ID" value={query} autocomplete="off"
              onInput={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && results[0]) { openDetails(results[0].id); setQuery(""); } }} />
            {results.length > 0 && (
              <ul class="search-results" role="listbox" aria-label="Search results">
                {results.map((r) => (
                  <li key={r.id}>
                    <button role="option" aria-selected="false" onClick={() => { openDetails(r.id); setQuery(""); }}>
                      <span style="flex:1">{r.label}<span class="muted" style="display:block;font-size:12px">{FACILITY_LABEL[r.facility_type]}</span></span>
                      <span class="mono">{r.faa_id}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button class="btn map-options-btn" aria-expanded={showOptions} aria-controls="map-options" onClick={() => { if (!showOptions && narrowNow()) { setSelected(null); setFeatureId(null); } setShowOptions(!showOptions); }}>
            <Icon name="filter" /> Filters{filtered ? " (on)" : ""}
          </button>
        </div>
        {is3d && <MapHints />}
      </div>
      {optsP.mounted && (
        <aside id="map-options" class={`map-options ${optsP.phase}`} aria-label="Filters">
          <button class="sheet-close" onClick={() => setShowOptions(false)} aria-label="Close filters"><Icon name="x" /></button>
          <div class="sheet-body">
          <div class="sheet-handle" aria-hidden="true" />
          <div class="panel-head">
            <h2>Filters</h2>
            <button class="icon-btn head-close" onClick={() => setShowOptions(false)} aria-label="Close filters"><Icon name="x" /></button>
          </div>
          <section>
            <div class="row" style="justify-content:space-between">
              <h3>Facility types</h3>
              <button class="link-btn" onClick={() => setGroups(groups.size === GROUPS.length ? new Set() : null)}>
                {groups.size === GROUPS.length ? "Clear" : "All types"}
              </button>
            </div>
            <fieldset class="chips chip-grid">
              <legend class="sr-only">Facility types</legend>
              {GROUPS.map((g) => (
                <label class="chip" key={g}>
                  <input type="checkbox" checked={groups.has(g)} onChange={() => setGroups(norm(toggle(groups, g), GROUPS.length))} />
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d={shapePath(PIN_STYLE[g].shape)} fill={PIN_STYLE[g].shape === "ring" ? "none" : PIN_STYLE[g].color} stroke={PIN_STYLE[g].color} stroke-width={PIN_STYLE[g].shape === "ring" ? 2 : 0} /></svg>
                  {PIN_STYLE[g].label}
                </label>
              ))}
            </fieldset>
          </section>
          <section>
            <div class="row" style="justify-content:space-between">
              <h3>Study areas</h3>
              <button class="link-btn" onClick={() => setAreas(areas.size === areaCodes.length ? new Set() : null)}>
                {areas.size === areaCodes.length ? "Clear" : "All areas"}
              </button>
            </div>
            <fieldset class="chips chip-list">
              <legend class="sr-only">Study areas</legend>
              {areaCodes.map((a) => (
                <label class="chip area-chip" key={a}><input type="checkbox" checked={areas.has(a)} onChange={() => setAreas(norm(toggle(areas, a), areaCodes.length))} /><AreaName code={a} meta={data?.meta} /></label>
              ))}
            </fieldset>
          </section>
          <p class="muted small" role="status">{visible.length} of {data?.locations.length ?? 0} locations shown</p>
          </div>
        </aside>
      )}
      {mm.elements}
      {detP.mounted && shownLoc && data && <LocationPanel loc={shownLoc} meta={data.meta} phase={detP.phase} onClose={() => setSelected(null)} />}
      {terP.mounted && shownFeature && data && <TerrainPanel feature={shownFeature} meta={data.meta} primaryLocs={primaryLocs} phase={terP.phase} onClose={() => setFeatureId(null)} />}
    </div>
  );
}
