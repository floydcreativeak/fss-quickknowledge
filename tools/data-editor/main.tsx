/**
 * Data editor (support tool): cues, terrain, aircraft, study area names and map layers, plus a
 * review queue. Starts from the committed files in this build, keeps edits in this browser, and
 * exports changed files for a manual commit. It never changes the site by itself.
 */
import { render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import cues from "../../data/manual/cues.json";
import terrain from "../../data/manual/terrain.json";
import aircraft from "../../data/manual/aircraft.json";
import studyAreas from "../../data/manual/study-areas.json";
import mapLayers from "../../data/manual/map-layers.json";
import type { EditorData } from "../location-editor/model.ts";
import {
  COLLECTIONS, FILES, FILE_PATH, STATUSES, STATUS_LABEL, coerce, collection, diff, queue, toFileText,
  type Collection, type Ctx, type FieldSpec, type FileId, type Files, type Rec,
} from "./spec.ts";

const BASE = { cues, terrain, aircraft, "study-areas": studyAreas, "map-layers": mapLayers } as unknown as Files;
const STORE = "qk.data-editor";
const REPO = "https://github.com/floydcreativeak/fss-quickknowledge";

function loadWork(): Files {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? "") as Partial<Files>;
    return { ...BASE, ...Object.fromEntries(FILES.filter((f) => saved[f] !== undefined).map((f) => [f, saved[f]])) } as Files;
  } catch { return BASE; }
}
function saveWork(w: Files) {
  const changed = Object.fromEntries(FILES.filter((f) => JSON.stringify(w[f]) !== JSON.stringify(BASE[f])).map((f) => [f, w[f]]));
  try { localStorage.setItem(STORE, JSON.stringify(changed)); } catch { /* memory only */ }
}
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const show = (v: unknown) => (v === null || v === undefined || v === "" ? "(none)" : Array.isArray(v) ? v.join(", ") || "(none)" : typeof v === "object" ? JSON.stringify(v) : String(v));

function App() {
  const [work, setWorkState] = useState<Files>(loadWork);
  const [ctx, setCtx] = useState<Ctx>({ locations: new Map(), terrainUnresolved: {} });
  const [locList, setLocList] = useState<{ id: string; name: string }[]>([]);
  const [view, setView] = useState<string>("queue");
  const [sel, setSel] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [statusF, setStatusF] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const changesDlg = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const setWork = (w: Files) => { setWorkState(w); saveWork(w); };

  useEffect(() => {
    fetch(new URL("../../data/editor.json", location.href).href, { cache: "no-cache" }).then((r) => (r.ok ? r.json() as Promise<EditorData> : null)).then((d) => {
      if (!d) return;
      const locations = new Map<string, { name: string; faa_id: string | null; icao_id: string | null }>();
      for (const r of d.records) locations.set(r.manual.id, { name: r.manual.display_name ?? r.site_name ?? r.manual.input.name, faa_id: r.faa?.faa_id ?? null, icao_id: r.faa?.icao_id ?? null });
      setCtx({ locations, terrainUnresolved: d.terrain_unresolved ?? {} });
      setLocList([...locations].map(([id, l]) => ({ id, name: l.name })).sort((a, b) => a.name.localeCompare(b.name)));
    }, () => {});
  }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2600); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { setSel(null); setPicked(new Set()); }, [view]);

  const changes = useMemo(() => diff(BASE, work), [work]);
  const changedFiles = FILES.filter((f) => JSON.stringify(work[f]) !== JSON.stringify(BASE[f]));
  const changedKey = new Set(changes.map((c) => `${c.coll.id}|${c.key}`));

  const coll = view === "queue" ? null : collection(view);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const all = coll ? coll.list(work).map((x) => ({ coll, ...x })) : queue(work);
    return all.filter(({ coll: c, key, rec }) => {
      if (statusF && rec.status !== statusF) return false;
      if (!needle) return true;
      return [key, c.name(rec, key, ctx), c.sub?.(rec, key, ctx, work)].some((s) => s?.toLowerCase().includes(needle));
    });
  }, [coll, work, q, statusF, ctx]);
  const current = sel ? rows.find((r) => `${r.coll.id}|${r.key}` === sel) ?? null : null;

  const putRec = (c: Collection, key: string, rec: Rec) => setWork(c.put(work, key, rec));

  const setStatus = (items: { coll: Collection; key: string; rec: Rec }[], status: string) => {
    let w = work;
    const blocked: string[] = [];
    for (const it of items) {
      const rec = it.coll.list(w).find((x) => x.key === it.key)!.rec;
      const why = status === "approved" ? it.coll.approveBlock?.(rec, it.key, ctx, w) : null;
      if (why) { blocked.push(`${it.coll.name(rec, it.key, ctx)}: ${why}`); continue; }
      w = it.coll.put(w, it.key, { ...rec, status });
    }
    setWork(w);
    setPicked(new Set());
    if (blocked.length) alert(`Not approved:\n\n${blocked.join("\n")}`);
    else setToast(`${items.length} marked ${STATUS_LABEL[status].toLowerCase()}.`);
  };

  const onFile = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = "";
    let w = work;
    for (const f of files) {
      const id = FILES.find((x) => f.name === `${x}.json`);
      if (!id) { alert(`${f.name}: name it after the file it replaces (${FILES.map((x) => `${x}.json`).join(", ")}).`); return; }
      try { w = { ...w, [id]: JSON.parse(await f.text()) }; } catch { alert(`${f.name} isn't valid JSON.`); return; }
    }
    setWork(w);
    setToast("Loaded. Edits now start from that file.");
  };

  const pickedRows = rows.filter((r) => picked.has(`${r.coll.id}|${r.key}`));
  const queueCount = queue(work).length;

  return (
    <div class="ed de">
      <header class="ed-head">
        <div>
          <h1>Data editor</h1>
          <p class="muted small">
            Edit the site's study data and approve drafts. Changes stay in this browser and never change the site until you export and commit them.{" "}
            <a href="../">Support tools</a> · <a href="../../#/reference">Back to the site</a>
          </p>
        </div>
        <div class="ed-actions">
          <input ref={fileInput} type="file" accept=".json,application/json" multiple hidden onChange={onFile} />
          <button onClick={() => fileInput.current?.click()} title="Start from newer copies of the files, e.g. downloaded from GitHub">Load files…</button>
          <button class="primary" onClick={() => changesDlg.current?.showModal()} disabled={!changes.length}>Changes and export ({changes.length})</button>
        </div>
      </header>

      <div class="de-body">
        <nav class="de-nav" aria-label="Collections">
          <button aria-current={view === "queue"} onClick={() => setView("queue")}><span>Review queue</span><span class="count">{queueCount}</span></button>
          {COLLECTIONS.map((c) => (
            <button aria-current={view === c.id} onClick={() => setView(c.id)}>
              <span>{c.title}</span>
              <span class="count">{changes.some((x) => x.coll.id === c.id) && <span class="dot" title="Changed" />}{c.list(work).length}</span>
            </button>
          ))}
          <a class="navlink" href="../location-editor/">Locations → location editor</a>
          <a class="navlink" href="../print-styler/">Printable maps → print styler</a>
        </nav>

        <div class="ed-list">
          <div class="de-bar">
            <p class="small" style="margin:0">{coll ? coll.blurb : "Everything marked draft or needs review. Select records to approve them together; anything that can't be approved yet says why."}</p>
            <div class="de-filters">
              <input type="search" placeholder="Search" value={q} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Search" />
              {(view === "queue" || coll?.hasStatus) && (
                <select value={statusF} onChange={(e) => setStatusF(e.currentTarget.value)} aria-label="Status">
                  <option value="">All statuses</option>
                  {STATUSES.map((s) => <option value={s}>{STATUS_LABEL[s]}</option>)}
                </select>
              )}
              {coll?.add && <AddRecord coll={coll} work={work} ctx={ctx} locList={locList} onAdd={(key, rec) => { putRec(coll, key, rec); setSel(`${coll.id}|${key}`); }} />}
            </div>
            {(view === "queue" || coll?.hasStatus) && rows.length > 0 && (
              <div class="de-bulk">
                <label class="check"><input type="checkbox" checked={pickedRows.length === rows.length} onChange={(e) => setPicked(e.currentTarget.checked ? new Set(rows.map((r) => `${r.coll.id}|${r.key}`)) : new Set())} /> Select all ({rows.length})</label>
                <button disabled={!pickedRows.length} onClick={() => setStatus(pickedRows, "approved")}>Approve {pickedRows.length || ""}</button>
                <button disabled={!pickedRows.length} onClick={() => setStatus(pickedRows, "needs_review")}>Needs review</button>
              </div>
            )}
          </div>
          <div class="ed-count muted small">{rows.length} record{rows.length === 1 ? "" : "s"}</div>
          {rows.map(({ coll: c, key, rec }) => {
            const id = `${c.id}|${key}`;
            const block = c.approveBlock?.(rec, key, ctx, work);
            return (
              <div class={`de-row${sel === id ? " cur" : ""}`} key={id}>
                {c.hasStatus && <input type="checkbox" checked={picked.has(id)} aria-label={`Select ${c.name(rec, key, ctx)}`}
                  onChange={(e) => { const p = new Set(picked); if (e.currentTarget.checked) p.add(id); else p.delete(id); setPicked(p); }} />}
                <button class="ed-row" aria-current={sel === id} onClick={() => setSel(id)}>
                  <span class="nm">{c.name(rec, key, ctx)}</span>
                  <span class="sub muted small">{view === "queue" ? `${c.title} · ` : ""}{c.sub?.(rec, key, ctx, work) ?? key}{block && rec.status !== "approved" ? ` · can't approve: ${block}` : ""}</span>
                  <span class="tags">
                    {changedKey.has(id) && <span class="tag changed">Edited</span>}
                    {typeof rec.status === "string" && rec.status !== "approved" && <span class={`tag ${rec.status}`}>{STATUS_LABEL[rec.status] ?? rec.status}</span>}
                  </span>
                </button>
              </div>
            );
          })}
          {!rows.length && <p class="status-line muted">{view === "queue" ? "Nothing is waiting for review." : "No records match."}</p>}
        </div>

        <aside class={`ed-panel${current ? "" : " idle"}`} aria-label="Edit record">
          {current ? <Panel key={`${current.coll.id}|${current.key}`} c={current.coll} k={current.key} rec={current.rec} base={current.coll.list(BASE).find((x) => x.key === current.key)?.rec ?? null}
            work={work} ctx={ctx} onPut={(rec) => putRec(current.coll, current.key, rec)} close={() => setSel(null)} />
            : <p class="empty muted">Choose a record to edit it.</p>}
        </aside>
      </div>

      <dialog ref={changesDlg} onClick={(e) => { if (e.target === changesDlg.current) changesDlg.current?.close(); }}>
        <div class="dlg">
          <div class="dlg-head"><h2>Changes ({changes.length})</h2><button onClick={() => changesDlg.current?.close()}>Close</button></div>
          <div class="dlg-body">
            {changes.length ? (
              <table>
                <thead><tr><th>Record</th><th>Field</th><th>Was</th><th>Now</th></tr></thead>
                <tbody>
                  {changes.map((ch) => (
                    <tr key={`${ch.coll.id}${ch.key}${ch.field}`}>
                      <td><button class="link" onClick={() => { setView(ch.coll.id); setTimeout(() => setSel(`${ch.coll.id}|${ch.key}`)); changesDlg.current?.close(); }}>{ch.coll.title}: {ch.key}</button></td>
                      <td>{ch.field}</td><td>{ch.added ? "—" : show(ch.from)}</td><td>{ch.added ? "added" : show(ch.to)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p class="muted">No changes.</p>}
            <h3 class="sub">Export</h3>
            <p class="small">Download each changed file and commit it on GitHub in place of the current one (pencil icon → paste, or "Add file → Upload files" into <code>data/manual/</code>). Choose "Create a new branch" and open a pull request: CI checks the data, and merging publishes.</p>
            <div class="row-btns">
              {changedFiles.map((f) => <button class="primary" onClick={() => download(`${f}.json`, toFileText(work[f]))}>Download {f}.json</button>)}
            </div>
            <ul class="small">{changedFiles.map((f) => <li><code>{FILE_PATH(f)}</code> (<a href={`${REPO}/edit/main/${FILE_PATH(f)}`} target="_blank" rel="noopener">edit on GitHub</a>)</li>)}</ul>
            <p class="muted small">The files start from this build. If one changed on GitHub since, download it there, use "Load files…", and redo your edits, so nothing is reverted.</p>
          </div>
          <div class="dlg-foot">
            <button onClick={() => { if (confirm("Discard every change?")) { setWork(BASE); changesDlg.current?.close(); } }} disabled={!changes.length}>Discard all</button>
            <button class="primary" onClick={() => changesDlg.current?.close()}>Done</button>
          </div>
        </div>
      </dialog>
      {toast && <div class="toast" role="status">{toast}</div>}
    </div>
  );
}

function AddRecord({ coll, work, ctx, locList, onAdd }: { coll: Collection; work: Files; ctx: Ctx; locList: { id: string; name: string }[]; onAdd: (key: string, rec: Rec) => void }) {
  const [v, setV] = useState("");
  const listId = `add-${coll.id}`;
  const add = () => {
    const r = coll.add!.make(work, v, ctx);
    if (typeof r === "string") { alert(r); return; }
    setV("");
    onAdd(r.key, r.rec);
  };
  return (
    <span class="de-add">
      <input type="text" value={v} placeholder={coll.add!.placeholder} list={coll.id === "cue-assignments" ? listId : undefined} onInput={(e) => setV(e.currentTarget.value)} onKeyDown={(e) => e.key === "Enter" && add()} aria-label={coll.add!.label} />
      {coll.id === "cue-assignments" && <datalist id={listId}>{locList.map((l) => <option value={l.id}>{l.name}</option>)}</datalist>}
      <button onClick={add}>{coll.add!.label}</button>
    </span>
  );
}

function Panel({ c, k, rec, base, work, ctx, onPut, close }: { c: Collection; k: string; rec: Rec; base: Rec | null; work: Files; ctx: Ctx; onPut: (r: Rec) => void; close: () => void }) {
  const [raw, setRaw] = useState(() => JSON.stringify(rec, null, 2));
  const [rawErr, setRawErr] = useState<string | null>(null);
  useEffect(() => { setRaw(JSON.stringify(rec, null, 2)); }, [rec]);
  const warns = c.warnings?.(rec, k, ctx, work) ?? [];
  const block = c.approveBlock?.(rec, k, ctx, work);
  const set = (f: FieldSpec, v: unknown) => onPut({ ...rec, [f.key]: coerce(f, v) });
  const applyRaw = () => {
    try {
      const next = JSON.parse(raw) as Rec;
      if (!next || typeof next !== "object" || Array.isArray(next)) throw new Error("A record is a JSON object { … }.");
      if (c.idField && next[c.idField] !== rec[c.idField]) throw new Error(`The ${c.idField} can't change: ids are permanent.`);
      setRawErr(null);
      onPut(next);
    } catch (e) { setRawErr((e as Error).message); }
  };
  const editable = new Set(c.fields.map((f) => f.key));
  const others = Object.entries(rec).filter(([f]) => !editable.has(f) && f !== c.idField && !f.startsWith("_") && !(c.id === "study-area-settings" && f === "areas"));

  return (
    <div>
      <div class="panel-top">
        <div>
          <h2>{c.name(rec, k, ctx)}</h2>
          <p class="muted small" style="margin:2px 0 0">{c.title} · <code>{k}</code>{!base && " · new"}</p>
        </div>
        <span class="ed-actions">
          {base && JSON.stringify(base) !== JSON.stringify(rec) && <button onClick={() => onPut(base)}>Reset</button>}
          <button class="close-panel" onClick={close}>Close</button>
        </span>
      </div>
      {warns.map((w) => <p class="warn small">{w}</p>)}
      {c.fields.map((f) => (
        <section key={f.key}>
          <h3>{f.label}{base && JSON.stringify(base[f.key]) !== JSON.stringify(rec[f.key]) && <span class="dot" title={`Was: ${show(base[f.key])}`} />}</h3>
          <FieldInput f={f} value={rec[f.key]} work={work} ctx={ctx} onChange={(v) => set(f, v)} />
          {f.key === "status" && block && rec.status !== "approved" && <p class="muted small" style="margin:6px 0 0">Can't be approved yet: {block}.</p>}
          {f.key === "status" && block && rec.status === "approved" && <p class="warn small">Approved, but {block}: validation will fail.</p>}
          {f.help && <p class="muted small" style="margin:6px 0 0">{f.help}</p>}
        </section>
      ))}
      {others.length > 0 && (
        <section>
          <h3>Other fields (read only here)</h3>
          <dl class="facts">{others.map(([f, v]) => <><dt>{f}</dt><dd>{show(v)}</dd></>)}</dl>
        </section>
      )}
      <section>
        <details>
          <summary class="small">Edit raw JSON</summary>
          <p class="muted small">For fields without a form (drawings, tags, sources). Keep the same shape; the {c.idField ?? "key"} can't change.</p>
          <textarea class="raw" value={raw} onInput={(e) => setRaw(e.currentTarget.value)} spellcheck={false} aria-label="Raw JSON" />
          {rawErr && <p class="warn small">{rawErr}</p>}
          <button onClick={applyRaw}>Apply JSON</button>
        </details>
      </section>
    </div>
  );
}

function FieldInput({ f, value, work, ctx, onChange }: { f: FieldSpec; value: unknown; work: Files; ctx: Ctx; onChange: (v: unknown) => void }) {
  if (f.kind === "enum") {
    if (f.key === "status") return <div class="seg">{f.options!.map((o) => <button aria-pressed={value === o} onClick={() => onChange(o)}>{STATUS_LABEL[o] ?? o}</button>)}</div>;
    return <select value={String(value ?? "")} onChange={(e) => onChange(e.currentTarget.value)}>{f.options!.map((o) => <option value={o}>{o}</option>)}</select>;
  }
  if (f.kind === "ref") {
    const opts = collection(f.ref!).list(work).map(({ key, rec }) => [key, collection(f.ref!).name(rec, key, ctx)] as const);
    return <select value={String(value ?? "")} onChange={(e) => onChange(e.currentTarget.value)}>{opts.map(([k, n]) => <option value={k}>{n}</option>)}</select>;
  }
  if (f.kind === "bool") return <label class="check"><input type="checkbox" checked={!!value} onChange={(e) => onChange(e.currentTarget.checked)} /> Yes</label>;
  if (f.kind === "textarea") return <textarea value={String(value ?? "")} onInput={(e) => onChange(e.currentTarget.value)} />;
  if (f.kind === "list") return <textarea value={((value as string[]) ?? []).join("\n")} onChange={(e) => onChange(e.currentTarget.value)} />;
  if (f.kind === "date") return <input type="date" value={String(value ?? "")} onChange={(e) => onChange(e.currentTarget.value)} />;
  return <input type="text" value={String(value ?? "")} onInput={(e) => onChange(e.currentTarget.value)} style="width:100%" />;
}

render(<App />, document.getElementById("app")!);
