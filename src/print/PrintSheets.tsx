import { useEffect, useMemo, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { DEFAULT_STYLE, DEFAULT_STYLE_ID, STYLES, styleKey, type PrintStyle } from "./style.ts";
import { geoPath } from "d3-geo";
import type { SiteLocation } from "../data/types.ts";
import type { SiteMeta } from "../lib/data.ts";
import { shapePath, PIN_GROUP, PIN_STYLE } from "../components/pins.ts";
import { Icon } from "../components/Icon.tsx";
import { areaLabel, byAreaName } from "../components/AreaName.tsx";
import { DISCLAIMER } from "../lib/disclaimer.ts";
import layouts from "../../data/manual/print-layouts.json";
import geoData from "../assets/geo-labels.json";
import { lakeShapes, placeGeoLabels, type GeoFeature } from "./geoLabels.ts";
import { renderRelief, TERRAIN_ATTRIBUTION } from "./relief.ts";
import { PAPER, numbering, outliers, planSheets, type AreaLayout, type Paper, type SheetPlan, type Version } from "./sheets.ts";

export const VERSIONS: { id: Version; label: string }[] = [
  { id: "blank", label: "Blank labels" },
  { id: "numbered", label: "Numbered" },
  { id: "key", label: "Answer key" },
];
const EMPTY_LAYOUT: AreaLayout = { insets: [], adjustments: {} };

/** Fit text into a width: squeeze only when the estimate is too wide. */
function Fit({ x, y, w, size, font, mono, fill, weight, children }: { x: number; y: number; w: number; size: number; font: string; mono?: boolean; fill?: string; weight?: number; children: string }) {
  const est = children.length * size * (mono ? 0.6 : 0.52);
  return (
    <text x={x} y={y} font-size={size} font-family={font} fill={fill} font-weight={weight}
      {...(est > w ? { textLength: w, lengthAdjust: "spacingAndGlyphs" } : {})}>{children}</text>
  );
}

const GEO = geoData.features as unknown as GeoFeature[];

/** Wrap text into lines of at most n characters. */
function wrap(text: string, n: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(" ")) {
    if ((line + " " + w).trim().length > n) { out.push(line.trim()); line = w; } else line += " " + w;
  }
  if (line.trim()) out.push(line.trim());
  return out;
}

export function Sheet({ plan, index, count, paper, version, nums, land, title, meta, relief, names, style = DEFAULT_STYLE, overlay }: {
  plan: SheetPlan; index: number; count: number; paper: Paper; version: Version; nums: Map<string, number>;
  land: GeoJSON.FeatureCollection | null; title: string; meta: SiteMeta; relief: string | null; names: boolean;
  style?: PrintStyle;
  /** Drawn last, in sheet coordinates (the print styler's label handles). */
  overlay?: ComponentChildren;
}) {
  const P = PAPER[paper];
  const S = style;
  const M = S.page.margin;
  const sans = S.fonts.sans, mono = S.fonts.mono;
  const path = geoPath(plan.projection);
  const geo = useMemo(() => {
    if (!names) return { labels: [], lakes: [] };
    const pins = [...plan.points, ...plan.obstacles];
    return { labels: placeGeoLabels(GEO, plan.projection, plan.frame, { placed: plan.layout.placed, pins }, S.names), lakes: lakeShapes(GEO, plan.projection, plan.frame) };
  }, [plan, names, S.names]);
  const byId = new Map(plan.locs.map((l) => [l.id, l]));
  const ps = S.pins.size, k = ps / 16; // pin shapes are drawn on a 16-unit grid
  const pin = (l: SiteLocation, muted = false) => {
    const [x, y] = plan.projection([l.lon, l.lat])!;
    const shape = PIN_STYLE[PIN_GROUP[l.facility_type]];
    const ring = shape.shape === "ring";
    const ink = muted ? S.pins.muted : S.pins.color;
    return (
      <path key={`pin-${l.id}`} d={shapePath(shape.shape)} transform={`translate(${x - ps / 2},${y - ps / 2}) scale(${k})`}
        fill={ring ? S.pins.outline : ink} stroke={ring ? ink : S.pins.outline} stroke-width={ring ? 3 : 1.5} />
    );
  };
  const versionLabel = VERSIONS.find((v) => v.id === version)!.label;
  const cols = paper === "letter" ? 3 : 4;
  const sorted = [...plan.locs].sort((a, b) => nums.get(a.id)! - nums.get(b.id)!);
  const answerTop = plan.frame.y + plan.frame.h + 18;
  const colW = (P.w - M * 2) / cols;
  const L = S.labels;
  const nm = S.names;
  const sub = M + S.header.title_size + S.header.subtitle_size + 6;

  return (
    <svg class="sheet" viewBox={`0 0 ${P.w} ${P.h}`} width={`${P.w / 72}in`} height={`${P.h / 72}in`} role="img"
      aria-label={`${title}, sheet ${index + 1} of ${count}: ${plan.title}, ${versionLabel}`} data-sheet={plan.id}>
      <rect width={P.w} height={P.h} fill={S.page.background} />
      {/* Header */}
      <Fit x={M} y={M + S.header.title_size - 1} w={P.w - M * 2} size={S.header.title_size} font={sans} fill={S.header.title_color} weight={S.header.title_weight}>{`${title}: ${plan.title}`}</Fit>
      <text x={M} y={sub} font-size={S.header.subtitle_size} font-family={sans} fill={S.header.subtitle_color}><tspan font-weight="700">{DISCLAIMER}</tspan>  {versionLabel} · Sheet {index + 1} of {count}</text>
      {version !== "key" && S.header.name_date && <text x={P.w - M} y={sub} font-size={S.header.subtitle_size} text-anchor="end" font-family={sans} fill={S.header.subtitle_color}>Name ______________  Date ________</text>}

      {/* Map */}
      <defs><clipPath id={`clip-${plan.id}`}><rect x={plan.frame.x} y={plan.frame.y} width={plan.frame.w} height={plan.frame.h} /></clipPath></defs>
      <g clip-path={`url(#clip-${plan.id})`}>
        {relief && <image href={relief} x={plan.frame.x} y={plan.frame.y} width={plan.frame.w} height={plan.frame.h} preserveAspectRatio="none" />}
        {/* With relief, the elevation data draws the coast; Natural Earth's coarser coastline would not line up. */}
        {land && !relief && <path d={path(land) ?? ""} fill={S.map.land} stroke={S.map.coast} stroke-width={S.map.coast_width} />}
        {geo.lakes.map((l) => <path key={`lake-${l.name}`} d={l.d} fill={S.map.lake_fill} stroke={S.map.lake_stroke} stroke-width="0.4" />)}
        <g font-family={sans} paint-order="stroke" stroke={S.page.background} stroke-width={nm.halo} stroke-linejoin="round">
          {geo.labels.map((g) => {
            const t = nm[g.kind];
            return (
              <text key={`g-${g.name}`} data-geo={g.kind} x={g.x} y={g.y} font-size={g.size} fill={t.color} font-style={t.italic ? "italic" : "normal"}
                letter-spacing={t.spacing} text-anchor={g.kind === "peak" ? undefined : "middle"}>{g.name}</text>
            );
          })}
        </g>
        {GEO.filter((f) => f.kind === "peak" && geo.labels.some((g) => g.name === f.name)).map((f) => {
          const [x, y] = plan.projection(f.point!)!;
          return <path key={`pk-${f.name}`} d={`M${x},${y - 3.5}L${x + 3.5},${y + 2.5}L${x - 3.5},${y + 2.5}Z`} fill={nm.peak.color} stroke={S.page.background} stroke-width="0.8" />;
        })}
        {plan.insetOutlines.map((o) => (
          <g key={o.id}>
            <path d={o.d} fill="none" stroke={S.map.inset_color} stroke-width={S.map.inset_width} stroke-dasharray={S.map.inset_dash} />
          </g>
        ))}
        {plan.context.map((l) => pin(l, true))}
        {plan.layout.placed.map((p) => <line key={`ld-${p.id}`} x1={p.leader[0]} y1={p.leader[1]} x2={p.leader[2]} y2={p.leader[3]} stroke={L.leader_color} stroke-width={L.leader_width} />)}
        {plan.locs.map((l) => pin(l))}
        {plan.layout.placed.map((p) => {
          const l = byId.get(p.id)!;
          const n = nums.get(p.id)!;
          const r = p.rect;
          if (version === "numbered") return (
            <g key={`lb-${p.id}`}>
              <rect x={r.x} y={r.y} width={r.w} height={r.h} rx={L.radius + 1} fill={L.fill} stroke={L.border} stroke-width={L.border_width} />
              <text x={r.x + r.w / 2} y={r.y + r.h / 2 + L.number_size * 0.41} font-size={L.number_size} font-weight="700" text-anchor="middle" font-family={sans} fill={L.text_color}>{n}</text>
            </g>
          );
          const gap = Math.max(1, (r.h - L.name_size - L.id_size) / 3);
          return (
            <g key={`lb-${p.id}`}>
              <rect x={r.x} y={r.y} width={r.w} height={r.h} rx={L.radius} fill={L.fill} stroke={L.border} stroke-width={L.border_width} />
              {version === "key" && (
                <>
                  <Fit x={r.x + 3} y={r.y + gap + L.name_size * 0.8} w={r.w - 6} size={L.name_size} font={sans} fill={L.text_color}>{l.label}</Fit>
                  <Fit x={r.x + 3} y={r.y + gap * 2 + L.name_size + L.id_size * 0.8} w={r.w - 6} size={L.id_size} font={mono} mono fill={L.text_color}>{[l.faa_id && `FAA ${l.faa_id}`, l.icao_id && `ICAO ${l.icao_id}`].filter(Boolean).join("  ") || "No identifier"}</Fit>
                </>
              )}
            </g>
          );
        })}
      </g>
      {plan.insetOutlines.map((o) => {
        const b = new Path2DBounds(o.d);
        const cs = S.map.inset_caption_size;
        return (
          <g key={`it-${o.id}`} font-family={sans}>
            <rect x={b.x + 1} y={b.y + 1} width={cs * 4.25} height={cs + 3} fill={S.page.background} />
            <text x={b.x + 3} y={b.y + cs + 1.5} font-size={cs} font-weight="700" fill={L.text_color}>Sheet {o.sheet}</text>
          </g>
        );
      })}
      <rect x={plan.frame.x} y={plan.frame.y} width={plan.frame.w} height={plan.frame.h} fill="none" stroke={S.page.frame_color} stroke-width={S.page.frame_width} />

      {/* Answer column for the numbered version */}
      {version === "numbered" && (
        <g font-family={sans} font-size={S.answers.size} fill={L.text_color}>
          <text x={M} y={answerTop - 4} font-weight="700">Write the name and FAA or ICAO ID for each number</text>
          {sorted.map((l, i) => {
            const col = Math.floor(i / plan.answerRows), row = i % plan.answerRows;
            const x = M + col * colW, y = answerTop + 12 + row * S.answers.row;
            return (
              <g key={`a-${l.id}`}>
                <text x={x} y={y}>{nums.get(l.id)}.</text>
                <line x1={x + 18} y1={y + 2} x2={x + colW - 10} y2={y + 2} stroke={S.answers.line_color} stroke-width="0.5" />
              </g>
            );
          })}
        </g>
      )}

      {/* Footer */}
      <g font-family={sans}>
        {[
          `${DISCLAIMER} Sources: FAA NASR cycle ${meta.nasr.cycle} (checked ${meta.nasr.checked_on}). Coastline and feature names: Natural Earth (public domain). Printed ${new Date().toISOString().slice(0, 10)}.`,
          ...(S.footer.legend ? ["Shapes: ● airport  ▲ seaplane base  ■ heliport  ◆ military  ○ weather or radio site. Grey pins are labelled on another sheet; dashed boxes show inset sheets."] : []),
        ].map((t, i) => <Fit key={`f${i}`} x={M} y={P.h - M - S.page.footer + 10 + i * (S.footer.size + 2)} w={P.w - M * 2} size={S.footer.size} font={sans} fill={S.footer.color}>{t}</Fit>)}
        {relief && wrap(TERRAIN_ATTRIBUTION, Math.floor((P.w - M * 2) / 2.9)).map((t, i) => (
          <text key={`ta${i}`} x={M} y={P.h - M - S.page.footer + 12 + (S.footer.legend ? 2 : 1) * (S.footer.size + 2) + i * 7} font-size="5.6" fill="#333">{t}</text>
        ))}
      </g>
      {overlay}
    </svg>
  );
}

/** Top-left of an SVG path's points (enough for placing a caption). */
class Path2DBounds {
  x = Infinity; y = Infinity;
  constructor(d: string) {
    for (const m of d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)) { this.x = Math.min(this.x, +m[1]); this.y = Math.min(this.y, +m[2]); }
    if (!isFinite(this.x)) { this.x = 0; this.y = 0; }
  }
}

export function PrintSheets({ locations, meta, initialArea }: { locations: SiteLocation[]; meta: SiteMeta; initialArea: string }) {
  const areaCodes = useMemo(() => [...new Set(locations.map((l) => l.study_area).filter(Boolean) as string[])].sort(byAreaName(meta)), [locations, meta]);
  const [area, setArea] = useState(areaCodes.includes(initialArea) ? initialArea : areaCodes[0] ?? "AB");
  const [version, setVersion] = useState<Version>("blank");
  const [paper, setPaper] = useState<Paper>("letter");
  const [land, setLand] = useState<GeoJSON.FeatureCollection | null>(null);
  const [showRelief, setShowRelief] = useState(true);
  const [names, setNames] = useState(true);
  const [reliefs, setReliefs] = useState<Record<string, string | null>>({});
  useEffect(() => { import("../assets/basemap.json").then((m) => setLand(m.default as unknown as GeoJSON.FeatureCollection)); }, []);

  const [styleId, setStyleId] = useState(DEFAULT_STYLE_ID);
  const style = STYLES[styleId] ?? DEFAULT_STYLE;
  const [secondary, setSecondary] = useState(false);
  const hasSecondary = locations.some((l) => l.study_area === area && l.tier === "secondary");
  const areaLocs = useMemo(() => locations.filter((l) => l.study_area === area && (secondary || l.tier !== "secondary")), [locations, area, secondary]);
  const layout = (layouts.areas as unknown as Record<string, AreaLayout>)[area] ?? EMPTY_LAYOUT;
  const sheets = useMemo(() => (areaLocs.length ? planSheets(areaLocs, layout, paper, version, style) : []), [areaLocs, layout, paper, version, style]);
  const nums = useMemo(() => numbering(sheets), [sheets]);
  const unplaced = sheets.flatMap((s) => s.layout.unplaced);
  const far = useMemo(() => outliers(areaLocs), [areaLocs]);
  const title = areaLabel(area, meta);

  // Shaded relief per sheet (depends on area and paper, not on the version).
  const reliefKey = (s: SheetPlan) => `${area}|${paper}|${s.id}|${s.frame.w.toFixed(0)}x${s.frame.h.toFixed(0)}|${styleKey(style.relief)}`;
  useEffect(() => {
    if (!showRelief) return;
    let live = true;
    for (const s of sheets) {
      const k = reliefKey(s);
      if (k in reliefs) continue;
      renderRelief(s.projection, s.frame, k, 1.6, style.relief).then((url) => { if (live) setReliefs((r) => ({ ...r, [k]: url })); });
    }
    return () => { live = false; };
  }, [sheets, showRelief]);
  const reliefPending = showRelief && sheets.some((s) => !(reliefKey(s) in reliefs));
  const reliefFailed = showRelief && sheets.some((s) => reliefs[reliefKey(s)] === null);

  // Page size for printing follows the chosen paper.
  useEffect(() => {
    const st = document.createElement("style");
    st.dataset.qkPage = "";
    st.textContent = `@page { size: ${paper === "letter" ? "8.5in 11in" : "11in 17in"}; margin: 0; }`;
    document.head.appendChild(st);
    return () => st.remove();
  }, [paper]);

  return (
    <div class="page print-page" style="max-width:1100px">
      <div class="card setup print-controls">
        <div class="row" style="gap:16px;align-items:flex-end">
          <label style="display:grid;gap:4px">
            <span style="font-weight:600;font-size:14px">Study area</span>
            <select class="field" style="width:auto" value={area} onChange={(e) => setArea(e.currentTarget.value)}>
              {areaCodes.map((c) => <option key={c} value={c}>{areaLabel(c, meta)}</option>)}
            </select>
          </label>
          <fieldset>
            <legend>Version</legend>
            <div class="seg">{VERSIONS.map((v) => <label key={v.id}><input type="radio" name="ver" checked={version === v.id} onChange={() => setVersion(v.id)} />{v.label}</label>)}</div>
          </fieldset>
          <fieldset>
            <legend>Paper</legend>
            <div class="seg">{(Object.keys(PAPER) as Paper[]).map((p) => <label key={p}><input type="radio" name="paper" checked={paper === p} onChange={() => setPaper(p)} />{p === "letter" ? "Letter" : "Tabloid"}</label>)}</div>
          </fieldset>
          {Object.keys(STYLES).length > 1 && (
            <label style="display:grid;gap:4px">
              <span style="font-weight:600;font-size:14px">Style</span>
              <select class="field" style="width:auto" value={styleId} onChange={(e) => setStyleId(e.currentTarget.value)}>
                {Object.entries(STYLES).map(([id, st]) => <option key={id} value={id}>{st.label}</option>)}
              </select>
            </label>
          )}
        </div>
        <div class="row">
          <label class="switch"><input type="checkbox" checked={showRelief} onChange={(e) => setShowRelief(e.currentTarget.checked)} />Shaded relief</label>
          {hasSecondary && <label class="switch"><input type="checkbox" checked={secondary} onChange={(e) => setSecondary(e.currentTarget.checked)} />Include supplementary locations</label>}
          <label class="switch"><input type="checkbox" checked={names} onChange={(e) => setNames(e.currentTarget.checked)} />Water and mountain names</label>
        </div>
        <div class="row">
          <button class="btn primary" disabled={reliefPending} onClick={() => window.print()}><Icon name="printer" /> Print {sheets.length} sheet{sheets.length === 1 ? "" : "s"}</button>
          <span class="muted" style="font-size:13px">{PAPER[paper].label}. Set the printer to actual size (100%) with no margins.</span>
        </div>
        {reliefPending && <p class="muted" role="status" style="margin:0">Preparing shaded relief…</p>}
        {reliefFailed && <p class="muted" style="margin:0">Shaded relief could not be loaded (terrain tiles unreachable). Sheets print without it.</p>}
        {unplaced.length > 0 && <p role="alert" style="color:var(--bad);margin:0">Some labels did not fit: {unplaced.join(", ")}. Add a hand-set offset in data/manual/print-layouts.json.</p>}
        {areaLocs.length === 0 && <p class="muted" style="margin:0">No approved locations in this area yet.</p>}
        {far.length > 0 && <p class="muted" style="margin:0">Not on these sheets, because they are far from the rest of {area}: {far.map((l) => l.label).join(", ")}.</p>}
      </div>
      <div class="sheets" data-testid="print-sheets">
        {sheets.map((s, i) => <Sheet key={`${s.id}-${version}-${paper}-${styleId}`} plan={s} index={i} count={sheets.length} paper={paper} version={version} nums={nums} land={land} title={title} meta={meta}
          relief={showRelief ? reliefs[reliefKey(s)] ?? null : null} names={names} style={style} />)}
      </div>
    </div>
  );
}
