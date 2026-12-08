/**
 * Data editor: which files and fields it edits, and the rules it checks before approving.
 * Pure (no DOM), shared by the page and its unit test. The rules mirror scripts/validate.ts,
 * so a file exported from here passes CI.
 */
import { cueRevealsAnswer } from "../../src/lib/rules.ts";

export const FILES = ["cues", "terrain", "aircraft", "study-areas", "map-layers"] as const;
export type FileId = (typeof FILES)[number];
export type Files = Record<FileId, unknown>;
export type Rec = Record<string, unknown>;
export const STATUSES = ["draft", "needs_review", "approved", "excluded"] as const;
export const STATUS_LABEL: Record<string, string> = { draft: "Draft", needs_review: "Needs review", approved: "Approved", excluded: "Excluded" };

export interface FieldSpec {
  key: string;
  label: string;
  kind: "text" | "textarea" | "enum" | "bool" | "list" | "date" | "ref";
  options?: readonly string[];
  /** Empty input stores null instead of "". */
  nullable?: boolean;
  /** For kind "ref": the collection whose keys are the choices. */
  ref?: string;
  help?: string;
}

/** What the editor knows about the rest of the site (from data/editor.json). */
export interface Ctx {
  locations: Map<string, { name: string; faa_id: string | null; icao_id: string | null }>;
  terrainUnresolved: Record<string, string>;
}

export interface Collection {
  id: string;
  title: string;
  file: FileId;
  blurb: string;
  list(files: Files): { key: string; rec: Rec }[];
  /** Replace (or add) one record, returning new files. */
  put(files: Files, key: string, rec: Rec): Files;
  name(rec: Rec, key: string, ctx: Ctx): string;
  sub?(rec: Rec, key: string, ctx: Ctx, files: Files): string;
  fields: FieldSpec[];
  /** Field (in the raw record) that must never change: the permanent id. */
  idField?: string;
  hasStatus: boolean;
  /** Why this record can't be approved yet (null: it can). */
  approveBlock?(rec: Rec, key: string, ctx: Ctx, files: Files): string | null;
  warnings?(rec: Rec, key: string, ctx: Ctx, files: Files): string[];
  add?: { label: string; placeholder: string; make(files: Files, input: string, ctx: Ctx): { key: string; rec: Rec } | string };
}

const arr = (files: Files, f: FileId) => files[f] as Rec[];
const obj = (files: Files, f: FileId) => files[f] as Rec;

/** A collection stored as an array of records with an id field (optionally under a property of the file). */
function arrayColl(file: FileId, idField: string, under?: string) {
  const get = (files: Files) => (under ? (obj(files, file)[under] as Rec[]) : arr(files, file));
  return {
    list: (files: Files) => get(files).map((rec) => ({ key: String(rec[idField]), rec })),
    put(files: Files, key: string, rec: Rec): Files {
      const list = get(files);
      const i = list.findIndex((r) => String(r[idField]) === key);
      const next = i < 0 ? [...list, rec] : list.map((r, j) => (j === i ? rec : r));
      return { ...files, [file]: under ? { ...obj(files, file), [under]: next } : next };
    },
    idField,
  };
}

/** A collection stored as an object keyed by id (optionally under a property of the file). */
function mapColl(file: FileId, under?: string, skip = (k: string) => k.startsWith("_")) {
  const get = (files: Files) => (under ? (obj(files, file)[under] as Record<string, Rec>) : (obj(files, file) as Record<string, Rec>));
  return {
    list: (files: Files) => Object.entries(get(files)).filter(([k]) => !skip(k)).map(([key, rec]) => ({ key, rec })),
    put(files: Files, key: string, rec: Rec): Files {
      const next = { ...get(files), [key]: rec };
      return { ...files, [file]: under ? { ...obj(files, file), [under]: next } : next };
    },
  };
}

export function slugify(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

const status: FieldSpec = { key: "status", label: "Status", kind: "enum", options: STATUSES };
/** Cues have no "excluded": an unused cue simply isn't assigned. */
const cueStatus: FieldSpec = { ...status, options: ["draft", "needs_review", "approved"] };
const cueText = (files: Files, id: unknown) => (obj(files, "cues").cues as Rec[]).find((c) => c.id === id);

export const COLLECTIONS: Collection[] = [
  {
    id: "cue-texts", title: "Cue texts", file: "cues", hasStatus: true,
    blurb: "The shared list of approximate-location cues. A cue shows publicly only when its text and its assignment are both approved.",
    ...arrayColl("cues", "id", "cues"),
    name: (r) => String(r.text),
    sub: (r, k, _c, files) => {
      const n = Object.values(obj(files, "cues").assignments as Record<string, Rec>).filter((a) => a.cue_id === k).length;
      return `${k} · used by ${n} location${n === 1 ? "" : "s"}`;
    },
    fields: [{ key: "text", label: "Cue text", kind: "textarea", help: "Must not contain a location's full name or code." }, cueStatus],
    add: {
      label: "Add a cue", placeholder: "Cue text, e.g. Northwest of Anchorage",
      make(files, input) {
        const text = input.trim();
        if (!text) return "Type the cue text.";
        const id = slugify(text);
        if ((obj(files, "cues").cues as Rec[]).some((c) => c.id === id)) return `A cue with the id ${id} already exists.`;
        return { key: id, rec: { id, text, status: "draft" } };
      },
    },
  },
  {
    id: "cue-assignments", title: "Cue assignments", file: "cues", hasStatus: true,
    blurb: "Which cue each location uses. Approve the assignment and its cue text for it to show publicly.",
    ...mapColl("cues", "assignments"),
    name: (_r, k, ctx) => ctx.locations.get(k)?.name ?? k,
    sub: (r, k, _c, files) => `${k} · "${String(cueText(files, r.cue_id)?.text ?? r.cue_id)}"`,
    fields: [{ key: "cue_id", label: "Cue", kind: "ref", ref: "cue-texts" }, cueStatus],
    warnings(r, k, ctx, files) {
      const out: string[] = [];
      const c = cueText(files, r.cue_id);
      if (!c) out.push(`Unknown cue ${String(r.cue_id)}.`);
      else {
        const l = ctx.locations.get(k);
        if (l && cueRevealsAnswer(String(c.text), l)) out.push(`"${String(c.text)}" gives away this location's name or code: validation will fail.`);
        if (r.status === "approved" && c.status !== "approved") out.push("The assignment is approved but its cue text isn't, so the cue stays hidden publicly.");
      }
      if (!ctx.locations.has(k)) out.push("No location has this id.");
      return out;
    },
    approveBlock(r, k, ctx, files) {
      const c = cueText(files, r.cue_id);
      const l = ctx.locations.get(k);
      if (c && l && cueRevealsAnswer(String(c.text), l)) return "the cue gives away the location's name or code";
      return null;
    },
    add: {
      label: "Assign a cue", placeholder: "Location id, e.g. big-lake",
      make(files, input, ctx) {
        const key = input.trim();
        if (!ctx.locations.has(key)) return `No location has the id "${key}". Pick one from the list.`;
        if ((obj(files, "cues").assignments as Record<string, Rec>)[key]) return "That location already has a cue: edit it instead.";
        const first = (obj(files, "cues").cues as Rec[])[0];
        return { key, rec: { cue_id: first?.id ?? "", status: "draft" } };
      },
    },
  },
  {
    id: "terrain", title: "Terrain features", file: "terrain", hasStatus: true,
    blurb: "Passes, peaks, ranges, water and AAWU place names to study. Positions come from USGS GNIS: after changing a name or GNIS id, `npm run data:terrain` must run before approval. New features need that step too, so add them with Claude.",
    ...arrayColl("terrain", "id"),
    name: (r) => String(r.name),
    sub: (r, k) => `${k} · ${String(r.kind)} · region ${String(r.region)}`,
    fields: [
      { key: "name", label: "Name", kind: "text" },
      { key: "kind", label: "Kind", kind: "enum", options: ["pass", "peak", "range", "water", "lake", "river", "place"] },
      { key: "region", label: "GNIS search region", kind: "enum", options: ["ak", "sc", "se", "n", "sw", "al", "sp", "tv"] },
      { key: "aawu_name", label: "AAWU map name", kind: "text", nullable: true, help: "As printed on the AAWU reference maps, if it's on them." },
      { key: "gnis_names", label: "GNIS names to match", kind: "list", help: "One per line." },
      { key: "gnis_id", label: "GNIS feature id", kind: "text", nullable: true, help: "Pins the match when the name is ambiguous." },
      { key: "nasr_faa_id", label: "NASR FAA id", kind: "text", nullable: true, help: "For airstrips GNIS doesn't list." },
      { key: "notes", label: "Notes", kind: "textarea", nullable: true },
      status,
    ],
    approveBlock: (_r, k, ctx) => (ctx.terrainUnresolved[k] ? `not placed yet: ${ctx.terrainUnresolved[k]}` : null),
    warnings: (_r, k, ctx) => (ctx.terrainUnresolved[k] ? [`GNIS couldn't place it: ${ctx.terrainUnresolved[k]}`] : []),
  },
  {
    id: "aircraft", title: "Aircraft", file: "aircraft", hasStatus: true,
    blurb: "Aircraft types. Approval needs a designator verified against FAA JO 7360.1. Drawings, tags and variant notes are in Raw JSON.",
    ...arrayColl("aircraft", "id"),
    name: (r) => String(r.name),
    sub: (r, k) => `${k} · ${String(r.designator)}${r.designator_status === "verified" ? "" : " (unverified)"}`,
    fields: [
      { key: "name", label: "Name", kind: "text" },
      { key: "designator", label: "Type designator", kind: "text" },
      { key: "designator_status", label: "Designator", kind: "enum", options: ["unverified", "verified"], help: "Verified means checked against FAA JO 7360.1." },
      { key: "owner_list", label: "On the owner's list", kind: "bool" },
      { key: "notes", label: "Notes", kind: "textarea", nullable: true },
      status,
    ],
    approveBlock: (r) => (r.designator_status !== "verified" ? "its designator isn't verified against FAA JO 7360.1" : null),
  },
  {
    id: "study-areas", title: "Study area names", file: "study-areas", hasStatus: false,
    blurb: "Names of the study areas (codes are permanent). Names show publicly once the file's status is approved.",
    ...arrayColl("study-areas", "code", "areas"),
    name: (r) => String(r.name),
    sub: (_r, k) => k,
    fields: [{ key: "name", label: "Name", kind: "text" }],
  },
  {
    id: "study-area-settings", title: "Study area settings", file: "study-areas", hasStatus: true,
    blurb: "Whether the area names are approved, and the suggested study order.",
    list: (files) => [{ key: "settings", rec: obj(files, "study-areas") }],
    put: (files, _k, rec) => ({ ...files, "study-areas": rec }),
    name: () => "Study area names",
    sub: (r) => `Suggested order: ${((r.suggested_order as string[]) ?? []).join(", ") || "none"}`,
    fields: [
      { key: "status", label: "Names status", kind: "enum", options: ["draft", "needs_review", "approved"] },
      { key: "suggested_order", label: "Suggested order (codes)", kind: "list", help: "One code per line." },
    ],
  },
  {
    id: "map-layers", title: "Map layers", file: "map-layers", hasStatus: true,
    blurb: "Outside tile layers. Approval needs the date the service was checked.",
    ...mapColl("map-layers"),
    name: (r, k) => String(r.title ?? k),
    sub: (_r, k) => k,
    fields: [
      { key: "title", label: "Title", kind: "text" },
      { key: "attribution", label: "Attribution", kind: "text" },
      { key: "page", label: "Source page", kind: "text" },
      { key: "checked_on", label: "Checked on", kind: "date", nullable: true },
      { key: "notes", label: "Notes", kind: "textarea", nullable: true },
      status,
    ],
    approveBlock: (r) => (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.checked_on ?? "")) ? "it needs a check date" : null),
  },
];

export const collection = (id: string) => COLLECTIONS.find((c) => c.id === id)!;

/** Store a form value the way the file keeps it. */
export function coerce(f: FieldSpec, v: unknown): unknown {
  if (f.kind === "bool") return !!v;
  if (f.kind === "list") return String(v ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
  const s = String(v ?? "");
  if (f.nullable && !s.trim()) return null;
  return s;
}

export interface Change { coll: Collection; key: string; field: string; from: unknown; to: unknown; added: boolean }

/** Field-level differences between the committed files and the working ones. */
export function diff(base: Files, work: Files): Change[] {
  const out: Change[] = [];
  for (const c of COLLECTIONS) {
    if (base[c.file] === work[c.file]) continue;
    const before = new Map(c.list(base).map((x) => [x.key, x.rec]));
    for (const { key, rec } of c.list(work)) {
      const old = before.get(key);
      if (!old) { out.push({ coll: c, key, field: "(new)", from: null, to: rec, added: true }); continue; }
      if (old === rec) continue;
      const fields = new Set([...Object.keys(old), ...Object.keys(rec)]);
      for (const f of fields) {
        if (c.id === "study-area-settings" && f === "areas") continue;
        if (JSON.stringify(old[f]) !== JSON.stringify(rec[f])) out.push({ coll: c, key, field: f, from: old[f], to: rec[f], added: false });
      }
    }
  }
  return out;
}

export const FILE_PATH = (f: FileId) => `data/manual/${f}.json`;
export const toFileText = (data: unknown) => JSON.stringify(data, null, 2) + "\n";

/** Records waiting on review: draft or needs review, across collections with a status. */
export function queue(files: Files): { coll: Collection; key: string; rec: Rec }[] {
  return COLLECTIONS.filter((c) => c.hasStatus).flatMap((c) =>
    c.list(files).filter(({ rec }) => rec.status === "draft" || rec.status === "needs_review").map(({ key, rec }) => ({ coll: c, key, rec })));
}
