/**
 * Print styler (support tool): edit the printable map styles and nudge labels, previewing the real
 * sheets. Works on copies of data/manual/print-style.json and data/manual/print-layouts.json, kept
 * in this browser, and exports them for a manual commit. It never changes the site by itself.
 */
import { render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { SiteLocation } from "../../src/data/types.ts";
import type { SiteMeta } from "../../src/lib/data.ts";
import { Sheet, VERSIONS } from "../../src/print/PrintSheets.tsx";
import { PAPER, numbering, outliers, planSheets, type AreaLayout, type Paper, type SheetPlan, type Version } from "../../src/print/sheets.ts";
import { layoutProblems } from "../../src/print/layout.ts";
import { renderRelief } from "../../src/print/relief.ts";
import { STYLE_FILE, styleKey, type PrintStyleFile } from "../../src/print/style.ts";
import committedLayouts from "../../data/manual/print-layouts.json";
import {
  GROUPS, addStyle, getPath, isLayoutsFile, isStyleFile, removeStyle, resolve, setAdjustment, setPath, styleWarnings, toFileText, type LayoutsFile,
} from "./model.ts";

const STORE = "qk.styler";
const BASE_STYLE = STYLE_FILE;
const BASE_LAYOUTS = committedLayouts as unknown as LayoutsFile;
const REPO = "https://github.com/floydcreativeak/fss-quickknowledge";
const EMPTY: AreaLayout = { insets: [], adjustments: {} };

type Work = { style: PrintStyleFile; layouts: LayoutsFile };
function loadWork(): Work {
  try {
    const w = JSON.parse(localStorage.getItem(STORE) ?? "") as Work;
    if (isStyleFile(w.style) && isLayoutsFile(w.layouts)) return w;
  } catch { /* fresh start */ }
  return { style: BASE_STYLE, layouts: BASE_LAYOUTS };
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function svgPoint(e: PointerEvent): [number, number] | null {
  const svg = (e.target as Element).closest("svg") as SVGSVGElement | null;
  const m = svg?.getScreenCTM();
  if (!svg || !m) return null;
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
  return [p.x, p.y];
}

function App() {
  const [locations, setLocations] = useState<SiteLocation[] | null>(null);
  const [meta, setMeta] = useState<SiteMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [land, setLand] = useState<GeoJSON.FeatureCollection | null>(null);
  const [work, setWorkState] = useState<Work>(loadWork);
  const [styleId, setStyleId] = useState(() => (work.style.styles[work.style.default] ? work.style.default : Object.keys(work.style.styles)[0]));
  const [tab, setTab] = useState<"style" | "labels">("style");
  const [area, setArea] = useState("AB");
  const [version, setVersion] = useState<Version>("key");
  const [paper, setPaper] = useState<Paper>("letter");
  const [sheetIdx, setSheetIdx] = useState(0);
  const [relief, setRelief] = useState(true);
  const [names, setNames] = useState(true);
  const [secondary, setSecondary] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; start: [number, number]; d: [number, number] } | null>(null);
  const [reliefs, setReliefs] = useState<Record<string, string | null>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({ labels: true });
  const [check, setCheck] = useState<string[] | null>(null);
  const exportDlg = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const setWork = (w: Work) => { setWorkState(w); try { localStorage.setItem(STORE, JSON.stringify(w)); } catch { /* memory only */ } };

  useEffect(() => {
    const get = (f: string) => fetch(new URL(`../../data/${f}`, location.href).href, { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); return r.json(); });
    Promise.all([get("locations.json"), get("meta.json")]).then(([l, m]) => { setLocations(l); setMeta(m); }, (e: Error) => setError(`Couldn't load the site's data: ${e.message}. Run npm run data:build first.`));
    import("../../src/assets/basemap.json").then((m) => setLand(m.default as unknown as GeoJSON.FeatureCollection));
  }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2500); return () => clearTimeout(t); }, [toast]);

  const style = useMemo(() => resolve(work.style.styles[styleId]), [work.style, styleId]);
  const committedStyle = BASE_STYLE.styles[styleId] ? resolve(BASE_STYLE.styles[styleId]) : null;
  const areaCodes = useMemo(() => [...new Set((locations ?? []).map((l) => l.study_area).filter(Boolean) as string[])].sort(), [locations]);
  const areaName = (c: string) => meta?.study_areas.find((a) => a.code === c)?.name ?? c;
  const areaLocs = useMemo(() => (locations ?? []).filter((l) => l.study_area === area && (secondary || l.tier !== "secondary")), [locations, area, secondary]);
  const layout = work.layouts.areas[area] ?? EMPTY;
  const sheets = useMemo(() => (areaLocs.length ? planSheets(areaLocs, layout, paper, version, style) : []), [areaLocs, layout, paper, version, style]);
  const nums = useMemo(() => numbering(sheets), [sheets]);
  const plan: SheetPlan | undefined = sheets[Math.min(sheetIdx, sheets.length - 1)];
  useEffect(() => { setSel(null); }, [area, sheetIdx]);
  useEffect(() => { if (sheetIdx >= sheets.length) setSheetIdx(0); }, [sheets.length]);

  // Relief: re-rendered (debounced) when the area, sheet, paper or relief colours change.
  const rKey = plan ? `${area}|${paper}|${plan.id}|${plan.frame.w.toFixed(0)}x${plan.frame.h.toFixed(0)}|${styleKey(style.relief)}` : "";
  useEffect(() => {
    if (!relief || !plan || rKey in reliefs) return;
    let live = true;
    const t = setTimeout(() => renderRelief(plan.projection, plan.frame, rKey, 1.2, style.relief).then((url) => { if (live) setReliefs((r) => ({ ...r, [rKey]: url })); }), 400);
    return () => { live = false; clearTimeout(t); };
  }, [rKey, relief]);

  const problems = useMemo(() => {
    if (!plan) return [];
    const out = layoutProblems(plan.points, plan.layout, { frame: plan.frame, label: plan.label, pinRadius: style.pins.size / 2, obstacles: plan.obstacles });
    return [...plan.layout.unplaced.map((id) => `${id}: label didn't fit`), ...out];
  }, [plan, style]);
  const warns = styleWarnings(style);
  const styleChanged = !same(work.style, BASE_STYLE);
  const layoutsChanged = !same(work.layouts, BASE_LAYOUTS);
  const locName = (id: string) => locations?.find((l) => l.id === id)?.label ?? id;

  const setStyleField = (path: string, value: unknown) =>
    setWork({ ...work, style: { ...work.style, styles: { ...work.style.styles, [styleId]: setPath(resolve(work.style.styles[styleId]), path, value) } } });

  const setOffset = (loc: string, offset: [number, number] | null) => plan && setWork({ ...work, layouts: setAdjustment(work.layouts, area, plan.id, loc, offset) });
  const offsetOf = (id: string): [number, number] | null => layout.adjustments[`${plan?.id}/${id}`] ?? null;

  // Dragging a label: the ghost follows the pointer; the offset is saved on release.
  const onDown = (e: PointerEvent, id: string) => {
    const p = svgPoint(e);
    if (!p) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    setSel(id);
    setDrag({ id, start: p, d: [0, 0] });
  };
  const onMove = (e: PointerEvent) => {
    if (!drag) return;
    const p = svgPoint(e);
    if (p) setDrag({ ...drag, d: [p[0] - drag.start[0], p[1] - drag.start[1]] });
  };
  const onUp = () => {
    if (!drag || !plan) return;
    const placed = plan.layout.placed.find((q) => q.id === drag.id);
    if (placed && Math.hypot(drag.d[0], drag.d[1]) > 0.5) {
      const cx = placed.rect.x + placed.rect.w / 2 + drag.d[0], cy = placed.rect.y + placed.rect.h / 2 + drag.d[1];
      setOffset(drag.id, [cx - placed.px, cy - placed.py]);
    }
    setDrag(null);
  };
  const pinHere = (id: string) => {
    const q = plan?.layout.placed.find((x) => x.id === id);
    if (q) setOffset(id, [q.rect.x + q.rect.w / 2 - q.px, q.rect.y + q.rect.h / 2 - q.py]);
  };

  // Arrow keys move the selected label (Shift: 5 pt).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (tab !== "labels" || !sel || !plan) return;
      if ((e.target as HTMLElement).closest("input, select, textarea")) return;
      const step = e.shiftKey ? 5 : 1;
      const d = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[e.key];
      if (e.key === "Escape") { setSel(null); return; }
      if (!d) return;
      e.preventDefault();
      const q = plan.layout.placed.find((x) => x.id === sel);
      if (q) setOffset(sel, [q.rect.x + q.rect.w / 2 - q.px + d[0], q.rect.y + q.rect.h / 2 - q.py + d[1]]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const checkAll = () => {
    if (!locations) return;
    const out: string[] = [];
    for (const a of areaCodes) {
      const locs = locations.filter((l) => l.study_area === a && l.tier !== "secondary");
      if (!locs.length) continue;
      for (const pp of Object.keys(PAPER) as Paper[]) for (const v of VERSIONS.map((x) => x.id)) {
        for (const s of planSheets(locs, work.layouts.areas[a] ?? EMPTY, pp, v, style)) {
          const bad = [...s.layout.unplaced.map((id) => `${id} didn't fit`), ...layoutProblems(s.points, s.layout, { frame: s.frame, label: s.label, pinRadius: style.pins.size / 2, obstacles: s.obstacles })];
          if (bad.length) out.push(`${a} · ${s.title} · ${pp} · ${v}: ${bad.slice(0, 3).join("; ")}${bad.length > 3 ? ` (+${bad.length - 3})` : ""}`);
        }
      }
    }
    setCheck(out);
  };

  const onFile = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = "";
    let next = work;
    for (const f of files) {
      try {
        const data = JSON.parse(await f.text()) as unknown;
        if (isStyleFile(data)) next = { ...next, style: data };
        else if (isLayoutsFile(data)) next = { ...next, layouts: data };
        else throw new Error("not a print-style.json or print-layouts.json file");
      } catch (err) { alert(`${f.name}: ${(err as Error).message}`); return; }
    }
    setWork(next);
    if (!next.style.styles[styleId]) setStyleId(next.style.default);
    setToast("Loaded. Your preview now starts from that file.");
  };

  if (error) return <p class="status-line">{error}</p>;
  if (!locations || !meta) return <p class="status-line muted">Loading…</p>;

  const styleIds = Object.keys(work.style.styles);
  const sheetAdj = plan ? Object.entries(layout.adjustments).filter(([k]) => k.startsWith(`${plan.id}/`)) : [];
  const reliefUrl = relief ? reliefs[rKey] ?? null : null;
  const far = outliers(areaLocs);

  const overlay = tab === "labels" && plan ? (
    <g class="nudge" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setDrag(null)}>
      {plan.layout.placed.map((q) => {
        const hand = !!offsetOf(q.id);
        const d = drag?.id === q.id ? drag.d : [0, 0];
        const r = { ...q.rect, x: q.rect.x + d[0], y: q.rect.y + d[1] };
        const ex = Math.max(r.x, Math.min(q.px, r.x + r.w)), ey = Math.max(r.y, Math.min(q.py, r.y + r.h));
        return (
          <g key={q.id}>
            {drag?.id === q.id && <line x1={q.px} y1={q.py} x2={ex} y2={ey} stroke="#2b62a8" stroke-width="1" />}
            <rect x={r.x - 1} y={r.y - 1} width={r.w + 2} height={r.h + 2} rx="3" class={`handle${sel === q.id ? " sel" : ""}${hand ? " hand" : ""}`}
              onPointerDown={(e) => onDown(e as unknown as PointerEvent, q.id)}>
              <title>{locName(q.id)}{hand ? " (hand-set)" : ""}</title>
            </rect>
          </g>
        );
      })}
    </g>
  ) : null;

  return (
    <div class="st">
      <header class="ed-head">
        <div>
          <h1>Print styler</h1>
          <p class="muted small">
            Style the printable maps and move labels. Changes stay in this browser until you export and commit them.{" "}
            <a href="../">Support tools</a> · <a href="../../#/practice?tab=print">Printable maps</a>
          </p>
        </div>
        <div class="ed-actions">
          <input ref={fileInput} type="file" accept=".json,application/json" multiple hidden onChange={onFile} />
          <button onClick={() => fileInput.current?.click()} title="Start from a print-style.json or print-layouts.json, such as the current one on GitHub">Load file…</button>
          <button onClick={() => { if (confirm("Discard all style and label changes?")) { setWork({ style: BASE_STYLE, layouts: BASE_LAYOUTS }); setStyleId(BASE_STYLE.default); } }} disabled={!styleChanged && !layoutsChanged}>Discard changes</button>
          <button class="primary" onClick={() => exportDlg.current?.showModal()} disabled={!styleChanged && !layoutsChanged}>Export…</button>
        </div>
      </header>

      <div class="st-body">
        <aside class="st-side">
          <div class="st-styles">
            <label class="field">
              <span class="muted small">Style</span>
              <select value={styleId} onChange={(e) => setStyleId(e.currentTarget.value)}>
                {styleIds.map((id) => <option value={id}>{resolve(work.style.styles[id]).label}{work.style.default === id ? " (default)" : ""}</option>)}
              </select>
            </label>
            <div class="row-btns">
              <button onClick={() => { const label = prompt("Name for the new style", `${style.label} copy`); if (!label) return; const r = addStyle(work.style, styleId, label.trim()); setWork({ ...work, style: r.file }); setStyleId(r.id); }}>Duplicate</button>
              <button onClick={() => { const label = prompt("Style name", style.label); if (label?.trim()) setStyleField("label", label.trim()); }}>Rename</button>
              <button disabled={work.style.default === styleId} onClick={() => setWork({ ...work, style: { ...work.style, default: styleId } })} title="The print page starts with the default style">Make default</button>
              <button disabled={styleIds.length < 2} onClick={() => { if (!confirm(`Delete the style "${style.label}"?`)) return; const f = removeStyle(work.style, styleId); setWork({ ...work, style: f }); setStyleId(f.default); }}>Delete</button>
            </div>
            <p class="muted small" style="margin:6px 0 0">With more than one style, the print page shows a Style menu starting on the default.</p>
          </div>

          <div class="seg tabs" role="tablist">
            <button role="tab" aria-pressed={tab === "style"} onClick={() => setTab("style")}>Style</button>
            <button role="tab" aria-pressed={tab === "labels"} onClick={() => setTab("labels")}>Move labels</button>
          </div>

          {tab === "style" ? (
            <div class="groups">
              {warns.map((w) => <p class="warn small">{w}</p>)}
              {GROUPS.map((g) => (
                <details open={!!open[g.id]} onToggle={(e) => setOpen({ ...open, [g.id]: (e.currentTarget as HTMLDetailsElement).open })}>
                  <summary>{g.title}{g.fields.some((f) => committedStyle && !same(getPath(style, f.path), getPath(committedStyle, f.path))) && <span class="dot" title="Changed" />}</summary>
                  {g.hint && <p class="muted small hint">{g.hint}</p>}
                  {g.fields.map((f) => <Control key={f.path} f={f} value={getPath(style, f.path)} changed={!!committedStyle && !same(getPath(style, f.path), getPath(committedStyle, f.path))}
                    onChange={(v) => setStyleField(f.path, v)} onReset={committedStyle ? () => setStyleField(f.path, getPath(committedStyle, f.path)) : undefined} />)}
                  {g.id === "relief" && <Ramp ramp={style.relief.ramp} onChange={(r) => setStyleField("relief.ramp", r)} />}
                </details>
              ))}
              {committedStyle && !same(style, committedStyle) && <button onClick={() => setWork({ ...work, style: { ...work.style, styles: { ...work.style.styles, [styleId]: BASE_STYLE.styles[styleId] } } })}>Reset this style to the committed one</button>}
            </div>
          ) : (
            <div class="groups">
              <p class="small">Drag a label on the sheet to move it, or select one and use the arrow keys (Shift for 5 pt). Moved labels are <strong>hand-set</strong> (dashed outline); the others re-flow around them.</p>
              <p class="muted small">Offsets are saved per sheet and used for every version and paper size, so check both papers after moving labels. Numbered badges use the same spot.</p>
              {sel && plan?.layout.placed.some((q) => q.id === sel) && (
                <div class="selbox">
                  <strong>{locName(sel)}</strong>
                  <span class="muted small">{offsetOf(sel) ? `Hand-set offset ${offsetOf(sel)!.join(", ")} pt` : "Placed automatically"}</span>
                  <div class="row-btns">
                    {!offsetOf(sel) && <button onClick={() => pinHere(sel)}>Hand-set here</button>}
                    {offsetOf(sel) && <button onClick={() => setOffset(sel, null)}>Back to automatic</button>}
                  </div>
                </div>
              )}
              <h3 class="sub">Hand-set on this sheet ({sheetAdj.length})</h3>
              {sheetAdj.length ? (
                <ul class="adj">
                  {sheetAdj.map(([k, v]) => {
                    const id = k.slice(k.indexOf("/") + 1);
                    return <li key={k}><button class="link" onClick={() => setSel(id)}>{locName(id)}</button> <span class="muted small">{v.join(", ")}</span> <button class="link" onClick={() => setOffset(id, null)}>Reset</button></li>;
                  })}
                </ul>
              ) : <p class="muted small">None yet.</p>}
              {sheetAdj.length > 0 && <button onClick={() => { if (!plan) return; let l = work.layouts; for (const [k] of sheetAdj) l = setAdjustment(l, area, plan.id, k.slice(k.indexOf("/") + 1), null); setWork({ ...work, layouts: l }); }}>Reset all on this sheet</button>}
            </div>
          )}

          <div class="groups">
            <h3 class="sub">Check</h3>
            {problems.length ? <div class="warn small"><strong>This sheet:</strong><ul>{problems.slice(0, 8).map((p) => <li>{p}</li>)}</ul>{problems.length > 8 && `and ${problems.length - 8} more`}</div>
              : <p class="good small">This sheet: every label fits, nothing overlaps.</p>}
            <button onClick={checkAll}>Check every area, paper and version</button>
            {check && (check.length ? <div class="warn small"><ul>{check.slice(0, 12).map((c) => <li>{c}</li>)}</ul>{check.length > 12 && `and ${check.length - 12} more`}<p style="margin:4px 0 0">CI tests the AB sheets with the default style, so problems there will fail the pull request.</p></div>
              : <p class="good small">Every sheet in every area fits.</p>)}
          </div>
        </aside>

        <main class="st-main">
          <div class="st-preview-bar">
            <select value={area} onChange={(e) => { setArea(e.currentTarget.value); setSheetIdx(0); }} aria-label="Study area">
              {areaCodes.map((c) => <option value={c}>{areaName(c)} ({c})</option>)}
            </select>
            <div class="seg">{VERSIONS.map((v) => <button aria-pressed={version === v.id} onClick={() => setVersion(v.id)}>{v.label}</button>)}</div>
            <div class="seg">{(Object.keys(PAPER) as Paper[]).map((p) => <button aria-pressed={paper === p} onClick={() => setPaper(p)}>{p === "letter" ? "Letter" : "Tabloid"}</button>)}</div>
            <label class="check"><input type="checkbox" checked={relief} onChange={(e) => setRelief(e.currentTarget.checked)} /> Relief</label>
            <label class="check"><input type="checkbox" checked={names} onChange={(e) => setNames(e.currentTarget.checked)} /> Names</label>
            <label class="check"><input type="checkbox" checked={secondary} onChange={(e) => setSecondary(e.currentTarget.checked)} /> Supplementary</label>
          </div>
          {sheets.length > 1 && (
            <div class="sheet-tabs">{sheets.map((s, i) => <button aria-pressed={i === sheetIdx} onClick={() => setSheetIdx(i)}>{i + 1}. {s.title}</button>)}</div>
          )}
          {far.length > 0 && <p class="muted small" style="margin:0 16px">Not on these sheets (far from the rest of {area}): {far.map((l) => l.label).join(", ")}.</p>}
          <div class={`st-sheet${tab === "labels" ? " nudging" : ""}`}>
            {plan ? (
              <Sheet plan={plan} index={sheetIdx} count={sheets.length} paper={paper} version={version} nums={nums} land={land} title={`${areaName(area)} (${area})`} meta={meta}
                relief={reliefUrl} names={names} style={style} overlay={overlay} />
            ) : <p class="muted">No approved locations in this area.</p>}
            {relief && plan && !(rKey in reliefs) && <p class="muted small rendering">Rendering relief…</p>}
          </div>
        </main>
      </div>

      <dialog ref={exportDlg} onClick={(e) => { if (e.target === exportDlg.current) exportDlg.current?.close(); }}>
        <div class="dlg">
          <div class="dlg-head"><h2>Export</h2><button onClick={() => exportDlg.current?.close()}>Close</button></div>
          <div class="dlg-body">
            <p>Download the changed files, then commit each one on GitHub in place of the current file (pencil icon → paste, or "Add file → Upload files" into <code>data/manual/</code>). Choose "Create a new branch" and open a pull request: CI checks the sheets, and merging publishes.</p>
            <div class="row-btns">
              <button class="primary" disabled={!styleChanged} onClick={() => download("print-style.json", toFileText(work.style))}>Download print-style.json</button>
              <button class="primary" disabled={!layoutsChanged} onClick={() => download("print-layouts.json", toFileText(work.layouts))}>Download print-layouts.json</button>
            </div>
            <ul class="small">
              <li><code>data/manual/print-style.json</code>: {styleChanged ? <>changed (<a href={`${REPO}/edit/main/data/manual/print-style.json`} target="_blank" rel="noopener">edit on GitHub</a>)</> : "no changes"}</li>
              <li><code>data/manual/print-layouts.json</code>: {layoutsChanged ? <>changed (<a href={`${REPO}/edit/main/data/manual/print-layouts.json`} target="_blank" rel="noopener">edit on GitHub</a>)</> : "no changes"}</li>
            </ul>
            <p class="muted small">These files start from the versions in this build. If either changed on GitHub since, download it there and use "Load file…" first, then redo your changes, so nothing is reverted.</p>
          </div>
          <div class="dlg-foot">
            <span />
            <button class="primary" onClick={() => exportDlg.current?.close()}>Done</button>
          </div>
        </div>
      </dialog>
      {toast && <div class="toast" role="status">{toast}</div>}
    </div>
  );
}

function Control({ f, value, changed, onChange, onReset }: { f: (typeof GROUPS)[number]["fields"][number]; value: unknown; changed: boolean; onChange: (v: unknown) => void; onReset?: () => void }) {
  const id = `f-${f.path}`;
  let input;
  if (f.kind === "number") {
    input = (
      <span class="num">
        <input type="range" min={f.min} max={f.max} step={f.step} value={value as number} onInput={(e) => onChange(Number(e.currentTarget.value))} aria-label={f.label} />
        <input id={id} type="number" min={f.min} max={f.max} step={f.step} value={value as number} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) onChange(v); }} />
        {f.unit && <span class="muted small">{f.unit}</span>}
      </span>
    );
  } else if (f.kind === "color") {
    input = (
      <span class="num">
        <input id={id} type="color" value={value as string} onInput={(e) => onChange(e.currentTarget.value)} />
        <input type="text" class="hex" value={value as string} aria-label={`${f.label} (hex)`} onChange={(e) => { const v = e.currentTarget.value.trim(); if (/^#[0-9a-f]{6}$/i.test(v)) onChange(v.toLowerCase()); }} />
      </span>
    );
  } else if (f.kind === "bool") {
    input = <input id={id} type="checkbox" checked={!!value} onChange={(e) => onChange(e.currentTarget.checked)} />;
  } else if (f.kind === "select") {
    const opts = f.options.some(([v]) => v === String(value)) ? f.options : [...f.options, [String(value), String(value)] as [string, string]];
    input = (
      <select id={id} value={String(value)} onChange={(e) => onChange(typeof value === "number" ? Number(e.currentTarget.value) : e.currentTarget.value)}>
        {opts.map(([v, l]) => <option value={v}>{l}</option>)}
      </select>
    );
  } else {
    input = <input id={id} type="text" value={value as string} onChange={(e) => onChange(e.currentTarget.value)} />;
  }
  return (
    <div class={`ctl${f.kind === "bool" ? " bool" : ""}`}>
      <label for={id}>{f.label}{changed && <span class="dot" title="Changed from the committed style" />}</label>
      {input}
      {changed && onReset && <button class="link reset" onClick={onReset} title="Back to the committed value">Reset</button>}
    </div>
  );
}

function Ramp({ ramp, onChange }: { ramp: [number, string][]; onChange: (r: [number, string][]) => void }) {
  const set = (i: number, v: [number, string]) => onChange(ramp.map((s, j) => (j === i ? v : s)));
  return (
    <div class="ramp">
      <div class="ramp-bar" style={{ background: `linear-gradient(to right, ${ramp.map(([, c]) => c).join(", ")})` }} />
      {ramp.map(([m, c], i) => (
        <div class="ramp-row" key={i}>
          <input type="color" value={c} onInput={(e) => set(i, [m, e.currentTarget.value])} aria-label={`Colour at ${m} m`} />
          <input type="number" value={m} step={50} onChange={(e) => set(i, [Number(e.currentTarget.value), c])} aria-label="Elevation (m)" />
          <span class="muted small">m</span>
          <button class="link" disabled={ramp.length <= 2} onClick={() => onChange(ramp.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      <button onClick={() => { const last = ramp[ramp.length - 1]; onChange([...ramp, [last[0] + 1000, last[1]]]); }}>Add a stop</button>
    </div>
  );
}

render(<App />, document.getElementById("app")!);

