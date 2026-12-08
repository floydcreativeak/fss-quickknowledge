/**
 * Location editor (support tool, not linked from the site's navigation).
 *
 * Reads the built data/editor.json, keeps edits in this browser only (localStorage), and exports a
 * complete data/manual/locations.json to commit on GitHub. It never writes to the site's data: the
 * site changes only after the exported file is committed and the site is rebuilt.
 */
import { render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ManualLocation, RecordStatus } from "../../src/data/types.ts";
import {
  airportName, applyPatch, changeSummary, exportLocations, listChanges, normalizeEdits, parseLocationsFile, rebase,
  shownName, STATUSES, townName, warnings, type EditableField, type EditorData, type EditorRecord, type Edits,
} from "./model.ts";

const STORE = "qk.editor.locations";
const REPO_FILE = "https://github.com/floydcreativeak/fss-quickknowledge/blob/main/data/manual/locations.json";
const REPO_EDIT = "https://github.com/floydcreativeak/fss-quickknowledge/edit/main/data/manual/locations.json";

type Saved = { edits: Edits; base?: { name: string; text: string } };
function loadSaved(): Saved {
  try { return JSON.parse(localStorage.getItem(STORE) ?? "") as Saved; } catch { return { edits: {} }; }
}
function save(s: Saved) {
  try { localStorage.setItem(STORE, JSON.stringify(s)); } catch { /* storage full or blocked: edits stay in memory */ }
}

const STATUS_LABEL: Record<RecordStatus, string> = { draft: "Draft", needs_review: "Needs review", approved: "Approved", excluded: "Excluded" };
const TYPE_LABEL = (t: string) => t.replace(/_/g, " ");

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function App() {
  const [data, setData] = useState<EditorData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved>(loadSaved);
  const [sel, setSel] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [area, setArea] = useState("");
  const [tier, setTier] = useState("");
  const [status, setStatus] = useState("");
  const [changedOnly, setChangedOnly] = useState(false);
  const [differs, setDiffers] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const changesDlg = useRef<HTMLDialogElement>(null);
  const exportDlg = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch(new URL("../../data/editor.json", location.href).href, { cache: "no-cache" })
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<EditorData>; })
      .then(setData, (e: Error) => setError(`Couldn't load the site's data (data/editor.json): ${e.message}. Run npm run data:build first.`));
  }, []);

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2500); return () => clearTimeout(t); }, [toast]);

  // The base records: the built data, or a locations.json file loaded over it.
  const records: EditorRecord[] = useMemo(() => {
    if (!data) return [];
    if (!saved.base) return data.records;
    try { return rebase(data.records, parseLocationsFile(saved.base.text)); } catch { return data.records; }
  }, [data, saved.base]);

  const edits = useMemo(() => normalizeEdits(records.map((r) => r.manual), saved.edits), [records, saved.edits]);
  const merged = useMemo(() => records.map((r) => ({ r, m: applyPatch(r.manual, edits[r.manual.id]) })), [records, edits]);
  const changes = useMemo(() => listChanges(records, edits), [records, edits]);
  const changedIds = new Set(Object.keys(edits));

  const update = (next: Saved) => { setSaved(next); save(next); };
  const setField = (id: string, field: EditableField, value: unknown) =>
    update({ ...saved, edits: { ...saved.edits, [id]: { ...saved.edits[id], [field]: value } } });
  const resetRecord = (id: string) => { const e = { ...saved.edits }; delete e[id]; update({ ...saved, edits: e }); };

  const areaName = (code: string | null) => (code ? data?.study_areas.find((a) => a.code === code)?.name ?? code : "—");

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return merged.filter(({ r, m }) => {
      if (area && m.study_area !== area) return false;
      if (tier && m.tier !== tier) return false;
      if (status && m.status !== status) return false;
      if (changedOnly && !edits[m.id]) return false;
      if (differs && (!r.faa || airportName(r) === townName(r))) return false;
      if (!needle) return true;
      return [shownName(m, r), m.id, r.faa?.faa_id, r.faa?.icao_id, r.faa?.faa_name, r.faa?.city, m.input.name]
        .some((v) => v && v.toLowerCase().includes(needle));
    }).sort((a, b) => shownName(a.m, a.r).localeCompare(shownName(b.m, b.r)));
  }, [merged, q, area, tier, status, changedOnly, differs, edits]);

  const current = sel ? merged.find((x) => x.m.id === sel) ?? null : null;

  const onFile = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = "";
    if (!f) return;
    const text = await f.text();
    try {
      parseLocationsFile(text);
      update({ ...saved, base: { name: f.name, text } });
      setToast(`Using ${f.name} as the starting point. Your edits are kept.`);
    } catch (err) { alert((err as Error).message); }
  };

  const doExport = () => {
    download("locations.json", exportLocations(records, edits));
    exportDlg.current?.showModal();
  };
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); setToast(`${what} copied.`); } catch { setToast("Couldn't copy: the browser blocked the clipboard."); }
  };

  if (error) return <p class="status-line">{error}</p>;
  if (!data) return <p class="status-line muted">Loading…</p>;

  return (
    <div class="ed">
      <header class="ed-head">
        <div>
          <h1>Location editor</h1>
          <p class="muted small">
            Edits stay in this browser and never change the site. Export the file and commit it on GitHub to publish.{" "}
            Data built {data.generated_on} ({data.build} build), NASR {data.nasr_cycle}
            {saved.base && <> · starting from <strong>{saved.base.name}</strong> (<button class="link" onClick={() => update({ ...saved, base: undefined })}>use site data</button>)</>}
            {" · "}<a href="../">Support tools</a> · <a href="../../#/reference">Back to the site</a>
          </p>
        </div>
        <div class="ed-actions">
          <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={onFile} />
          <button onClick={() => fileInput.current?.click()} title="Start from a locations.json file, such as the current one on GitHub or an earlier export">Load file…</button>
          <button onClick={() => changesDlg.current?.showModal()} disabled={!changes.length}>Changes ({changedIds.size})</button>
          <button class="primary" onClick={doExport} disabled={!changes.length}>Export locations.json</button>
        </div>
      </header>

      <div class="ed-filters">
        <input type="search" placeholder="Search name, identifier, town or id" value={q} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Search" />
        <select value={area} onChange={(e) => setArea(e.currentTarget.value)} aria-label="Study area">
          <option value="">All study areas</option>
          {[...data.study_areas].sort((a, b) => a.name.localeCompare(b.name)).map((a) => <option value={a.code}>{a.name} ({a.code})</option>)}
        </select>
        <select value={tier} onChange={(e) => setTier(e.currentTarget.value)} aria-label="Tier">
          <option value="">All tiers</option><option value="primary">Primary</option><option value="secondary">Supplementary</option>
        </select>
        <select value={status} onChange={(e) => setStatus(e.currentTarget.value)} aria-label="Status">
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <label class="check"><input type="checkbox" checked={differs} onChange={(e) => setDiffers(e.currentTarget.checked)} /> Airport and town names differ</label>
        <label class="check"><input type="checkbox" checked={changedOnly} onChange={(e) => setChangedOnly(e.currentTarget.checked)} /> Changed only</label>
      </div>

      <div class="ed-body">
        <div class="ed-list">
          <div class="ed-count muted small">{shown.length} of {records.length} locations</div>
          {shown.map(({ r, m }) => (
            <button key={m.id} class="ed-row" aria-current={sel === m.id} onClick={() => setSel(m.id)}>
              <span class="nm">{shownName(m, r)}</span>
              <span class="sub muted small">
                {r.faa ? <>Airport: {airportName(r)} · Town: {townName(r)}</> : "No FAA match"}
              </span>
              <span class="tags">
                {changedIds.has(m.id) && <span class="tag changed">Edited</span>}
                {m.status !== "approved" && <span class={`tag ${m.status}`}>{STATUS_LABEL[m.status]}</span>}
                {r.faa?.faa_id && <span class="tag code">{r.faa.faa_id}</span>}
                <span class="tag code">{m.study_area ?? "—"}</span>
              </span>
            </button>
          ))}
        </div>

        <aside class={`ed-panel${current ? "" : " idle"}`} aria-label="Edit location">
          {current ? <Panel key={current.m.id} r={current.r} m={current.m} all={merged} data={data} edited={changedIds.has(current.m.id)}
            areaName={areaName} setField={(f, v) => setField(current.m.id, f, v)} reset={() => resetRecord(current.m.id)} close={() => setSel(null)} />
            : <p class="empty muted">Choose a location to edit it.</p>}
        </aside>
      </div>

      <dialog ref={changesDlg} onClick={(e) => { if (e.target === changesDlg.current) changesDlg.current?.close(); }}>
        <div class="dlg">
          <div class="dlg-head"><h2>Changes ({changes.length})</h2><button onClick={() => changesDlg.current?.close()}>Close</button></div>
          <div class="dlg-body">
            {changes.length ? (
              <table>
                <thead><tr><th>Location</th><th>Field</th><th>Was</th><th>Now</th><th /></tr></thead>
                <tbody>
                  {changes.map((c) => {
                    const r = records.find((x) => x.manual.id === c.id)!;
                    const fmt = (v: unknown) => c.field === "display_name" ? (v as string | null) ?? `${airportName(r) ?? "—"} (airport name)` : v === null || v === "" ? "(none)" : String(v);
                    return (
                      <tr key={c.id + c.field}>
                        <td><button class="link" onClick={() => { setSel(c.id); changesDlg.current?.close(); }}>{c.name}</button></td>
                        <td>{c.field.replace("_", " ")}</td><td>{fmt(c.from)}</td><td>{fmt(c.to)}</td>
                        <td><button class="link" onClick={() => setField(c.id, c.field, r.manual[c.field])}>Undo</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : <p class="muted">No changes.</p>}
          </div>
          <div class="dlg-foot">
            <button onClick={() => { if (confirm("Discard every change?")) { update({ ...saved, edits: {} }); changesDlg.current?.close(); } }} disabled={!changes.length}>Discard all</button>
            <span class="ed-actions">
              <button onClick={() => copy(changeSummary(records, changes), "Summary")} disabled={!changes.length}>Copy summary</button>
              <button class="primary" onClick={() => { changesDlg.current?.close(); doExport(); }} disabled={!changes.length}>Export locations.json</button>
            </span>
          </div>
        </div>
      </dialog>

      <dialog ref={exportDlg} onClick={(e) => { if (e.target === exportDlg.current) exportDlg.current?.close(); }}>
        <div class="dlg">
          <div class="dlg-head"><h2>Exported locations.json</h2><button onClick={() => exportDlg.current?.close()}>Close</button></div>
          <div class="dlg-body">
            <p>The download is the complete <code>data/manual/locations.json</code> with your {changes.length} change{changes.length === 1 ? "" : "s"}. To publish it:</p>
            <ol>
              <li>Open <a href={REPO_EDIT} target="_blank" rel="noopener">the file's editor on GitHub</a> (pencil icon on <a href={REPO_FILE} target="_blank" rel="noopener">the file page</a>).</li>
              <li>Select everything in the editor and paste the new contents (<button class="link" onClick={() => copy(exportLocations(records, edits), "File contents")}>copy file contents</button>), or upload the downloaded file to <code>data/manual/</code> with "Add file → Upload files".</li>
              <li>Commit changes: paste the <button class="link" onClick={() => copy(changeSummary(records, changes), "Summary")}>change summary</button> as the description, choose "Create a new branch" and open a pull request. CI checks it; merging publishes.</li>
            </ol>
            <p class="muted small">The file is built from the site's data of {data.generated_on}{saved.base ? ` and ${saved.base.name}` : ""}. If <code>locations.json</code> changed on GitHub since then, download it there, use "Load file…" here (your edits are kept) and export again, so nothing is reverted.</p>
            <p class="muted small">Your edits stay in this browser until you discard them, so you can keep going after the commit is merged.</p>
          </div>
          <div class="dlg-foot">
            <button onClick={() => { if (confirm("Discard every change? Do this once the exported file is committed.")) { update({ edits: {} }); exportDlg.current?.close(); } }}>Discard my edits</button>
            <button class="primary" onClick={() => exportDlg.current?.close()}>Done</button>
          </div>
        </div>
      </dialog>
      {toast && <div class="toast" role="status">{toast}</div>}
    </div>
  );
}

function Panel({ r, m, all, data, edited, areaName, setField, reset, close }: {
  r: EditorRecord; m: ManualLocation; all: { r: EditorRecord; m: ManualLocation }[]; data: EditorData; edited: boolean;
  areaName: (c: string | null) => string; setField: (f: EditableField, v: unknown) => void; reset: () => void; close: () => void;
}) {
  const airport = airportName(r);
  const town = townName(r);
  const mode = m.display_name === null ? "airport" : m.display_name === town ? "town" : "custom";
  const [custom, setCustom] = useState(mode === "custom" ? m.display_name ?? "" : "");
  const [customOn, setCustomOn] = useState(mode === "custom");
  const pick = customOn ? "custom" : mode;
  const warns = warnings(r, m, all);

  return (
    <div>
      <div class="panel-top">
        <div>
          <h2>{shownName(m, r)}</h2>
          <p class="muted small" style="margin:2px 0 0">
            <code>{m.id}</code>{r.site_name && r.site_name !== shownName(m, r) ? <> · site now shows “{r.site_name}”</> : null}
            {!r.site_name && " · not on the site"}
          </p>
        </div>
        <span class="ed-actions">
          {edited && <button onClick={() => { reset(); setCustomOn(false); }}>Reset</button>}
          <button class="close-panel" onClick={close} aria-label="Close">Close</button>
        </span>
      </div>

      <section>
        <h3>Name shown on the site</h3>
        <div class="name-opts" role="radiogroup">
          <label class="name-opt">
            <input type="radio" name="nm" checked={pick === "airport"} disabled={!airport} onChange={() => { setCustomOn(false); setField("display_name", null); }} />
            <span class="v">{airport ?? "—"}</span><span class="muted small">Airport name (FAA)</span>
          </label>
          <label class="name-opt">
            <input type="radio" name="nm" checked={pick === "town"} disabled={!town} onChange={() => { setCustomOn(false); setField("display_name", town); }} />
            <span class="v">{town ?? "—"}</span><span class="muted small">Town name (FAA city)</span>
          </label>
          <label class="name-opt">
            <input type="radio" name="nm" checked={pick === "custom"} onChange={() => { setCustomOn(true); const v = custom || shownName(m, r); setCustom(v); setField("display_name", v); }} />
            <span class="muted small">Custom name</span>
            {pick === "custom" && (
              <input type="text" value={custom} aria-label="Custom name" onInput={(e) => { setCustom(e.currentTarget.value); setField("display_name", e.currentTarget.value); }} />
            )}
          </label>
        </div>
        {pick === "custom" && !custom.trim() && <p class="warn small">Empty: the airport name is used.</p>}
        {warns.map((w) => <p class="warn small">{w}</p>)}
      </section>

      <section>
        <h3>Study area</h3>
        <div class="field">
          <select value={m.study_area ?? ""} onChange={(e) => setField("study_area", e.currentTarget.value || null)} aria-label="Study area">
            <option value="">None</option>
            {[...data.study_areas].sort((a, b) => a.name.localeCompare(b.name)).map((a) => <option value={a.code}>{a.name} ({a.code})</option>)}
          </select>
        </div>
      </section>

      <section>
        <h3>Tier</h3>
        <div class="seg">
          <button aria-pressed={m.tier === "primary"} onClick={() => setField("tier", "primary")}>Primary</button>
          <button aria-pressed={m.tier === "secondary"} onClick={() => setField("tier", "secondary")}>Supplementary</button>
        </div>
      </section>

      <section>
        <h3>Status</h3>
        <div class="seg">
          {STATUSES.map((s) => <button aria-pressed={m.status === s} onClick={() => setField("status", s)}>{STATUS_LABEL[s]}</button>)}
        </div>
        <p class="muted small" style="margin:6px 0 0">The public site shows approved locations only. Excluded keeps the id but never publishes it.</p>
      </section>

      <section>
        <h3>Notes</h3>
        <textarea value={m.notes} onInput={(e) => setField("notes", e.currentTarget.value)} aria-label="Notes" />
      </section>

      <section>
        <h3>FAA data (read only)</h3>
        {r.faa ? (
          <dl class="facts">
            <dt>Identifiers</dt><dd>{r.faa.faa_id ?? "—"}{r.faa.icao_id ? ` / ${r.faa.icao_id}` : ""}</dd>
            <dt>FAA name</dt><dd>{r.faa.faa_name}</dd>
            <dt>City</dt><dd>{r.faa.city}</dd>
            <dt>Type</dt><dd>{TYPE_LABEL(r.faa.facility_type)}</dd>
            <dt>Position</dt><dd>{r.faa.lat.toFixed(4)}, {r.faa.lon.toFixed(4)}</dd>
            <dt>Area</dt><dd>{areaName(m.study_area)}</dd>
          </dl>
        ) : <p class="muted small">No FAA match yet.</p>}
      </section>

      <section>
        <h3>Input list (unverified hint)</h3>
        <p class="small" style="margin:0">{m.input.name} ({m.input.lookup_code}), area {m.input.study_area || "—"}</p>
      </section>

      {m.review_notes.length > 0 && (
        <section>
          <h3>Review notes</h3>
          <ul class="notes">{m.review_notes.map((n) => <li>{n}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

render(<App />, document.getElementById("app")!);
