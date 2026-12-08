/**
 * Location editor: pure logic (no DOM), shared by the page and its unit test.
 *
 * The editor reads data/editor.json (written by `npm run data:build`), keeps the owner's edits apart
 * from that base data, and exports a complete data/manual/locations.json for a manual commit.
 * Nothing here writes to the site's own data.
 */
import { cueRevealsAnswer, displayCase } from "../../src/lib/rules.ts";
import type { FacilityType, ManualLocation, RecordStatus } from "../../src/data/types.ts";

export interface EditorRecord {
  manual: ManualLocation;
  faa: { faa_name: string; city: string; faa_id: string | null; icao_id: string | null; facility_type: FacilityType; lat: number; lon: number } | null;
  /** The name the built site shows (null when the location isn't on the site). */
  site_name: string | null;
  cue: string | null;
}

export interface EditorData {
  build: "public" | "preview";
  generated_on: string;
  nasr_cycle: string;
  study_areas: { code: string; name: string }[];
  /** Terrain id → why the GNIS step couldn't place it (used by the data editor). */
  terrain_unresolved?: Record<string, string>;
  records: EditorRecord[];
}

/** Fields the editor may change. Everything else (id, match, input, review notes) is kept as committed. */
export const EDITABLE = ["display_name", "study_area", "tier", "status", "notes"] as const;
export type EditableField = (typeof EDITABLE)[number];
export type Patch = Partial<Pick<ManualLocation, EditableField>>;
export type Edits = Record<string, Patch>;

export const STATUSES: RecordStatus[] = ["draft", "needs_review", "approved", "excluded"];

export const airportName = (r: EditorRecord): string | null => (r.faa ? displayCase(r.faa.faa_name) : null);
export const townName = (r: EditorRecord): string | null => (r.faa ? displayCase(r.faa.city) : null);

/** The name the site would show for a record (display_name wins over the FAA name). */
export function shownName(m: ManualLocation, r: EditorRecord): string {
  return m.display_name ?? airportName(r) ?? m.id;
}

/** Tidy a value as it will be stored: names are trimmed and an empty name means "use the airport name". */
function clean<K extends EditableField>(field: K, value: ManualLocation[K]): ManualLocation[K] {
  if (field === "display_name") {
    const v = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : null;
    return (v ? v : null) as ManualLocation[K];
  }
  return value;
}

/** Apply one record's patch, keeping key order so the exported file diffs cleanly. */
export function applyPatch(m: ManualLocation, patch: Patch | undefined): ManualLocation {
  if (!patch) return m;
  const next = { ...m };
  for (const f of EDITABLE) if (f in patch) (next as Record<string, unknown>)[f] = clean(f, patch[f] as never);
  return next;
}

/** Drop patch fields that equal the base record, and patches left empty. */
export function normalizeEdits(base: ManualLocation[], edits: Edits): Edits {
  const byId = new Map(base.map((m) => [m.id, m]));
  const out: Edits = {};
  for (const [id, patch] of Object.entries(edits)) {
    const m = byId.get(id);
    if (!m) continue;
    const kept: Patch = {};
    for (const f of EDITABLE) {
      if (!(f in patch)) continue;
      if (clean(f, patch[f] as never) !== m[f]) (kept as Record<string, unknown>)[f] = patch[f];
    }
    if (Object.keys(kept).length) out[id] = kept;
  }
  return out;
}

export interface Change { id: string; name: string; field: EditableField; from: unknown; to: unknown }

export function listChanges(records: EditorRecord[], edits: Edits): Change[] {
  const changes: Change[] = [];
  for (const r of records) {
    const patch = edits[r.manual.id];
    if (!patch) continue;
    const next = applyPatch(r.manual, patch);
    for (const f of EDITABLE) if (next[f] !== r.manual[f]) changes.push({ id: r.manual.id, name: shownName(next, r), field: f, from: r.manual[f], to: next[f] });
  }
  return changes;
}

const LABEL: Record<EditableField, string> = { display_name: "name", study_area: "study area", tier: "tier", status: "status", notes: "notes" };
const show = (v: unknown) => (v === null || v === "" ? "(none)" : String(v));

/** A plain-text summary, usable as a commit message. */
export function changeSummary(records: EditorRecord[], changes: Change[]): string {
  const ids = new Set(changes.map((c) => c.id));
  const lines = changes.map((c) => {
    if (c.field === "display_name") {
      const r = records.find((x) => x.manual.id === c.id)!;
      const from = (c.from as string | null) ?? `${airportName(r) ?? c.id} (airport name)`;
      const to = (c.to as string | null) ?? `${airportName(r) ?? c.id} (airport name)`;
      return `- ${c.id}: name ${from} -> ${to}`;
    }
    return `- ${c.id}: ${LABEL[c.field]} ${show(c.from)} -> ${show(c.to)}`;
  });
  return `Update ${ids.size} location${ids.size === 1 ? "" : "s"} (location editor)\n\n${lines.join("\n")}\n`;
}

/** The complete data/manual/locations.json, formatted as the scripts write it. */
export function exportLocations(records: EditorRecord[], edits: Edits): string {
  return JSON.stringify(records.map((r) => applyPatch(r.manual, edits[r.manual.id])), null, 2) + "\n";
}

/** Warnings for one edited record, given every record after edits. */
export function warnings(r: EditorRecord, next: ManualLocation, all: { m: ManualLocation; r: EditorRecord }[]): string[] {
  const out: string[] = [];
  const name = shownName(next, r);
  if (r.cue && r.faa && cueRevealsAnswer(r.cue, { name, faa_id: r.faa.faa_id, icao_id: r.faa.icao_id }))
    out.push(`The cue "${r.cue}" contains this name, so validation will fail. Change the name or the cue.`);
  if (next.status !== "excluded") {
    const same = all.filter((x) => x.m.id !== next.id && x.m.status !== "excluded" && shownName(x.m, x.r) === name);
    if (same.length) out.push(`Same name as ${same.map((x) => x.m.id).join(", ")}: the site will add the town in brackets.`);
  }
  const words = ` ${name.toUpperCase().replace(/[^A-Z0-9]+/g, " ")} `;
  if (r.faa && [r.faa.faa_id, r.faa.icao_id].some((c) => c && words.includes(` ${c.toUpperCase()} `)))
    out.push("The name contains this location's identifier, which gives the answer away on flash cards.");
  if (!r.faa) out.push("No FAA match yet: this location isn't on the site.");
  return out;
}

/** Read a data/manual/locations.json file (for example a previous export) as the new base. */
export function parseLocationsFile(text: string): ManualLocation[] {
  const data = JSON.parse(text) as unknown;
  if (!Array.isArray(data) || !data.every((x) => x && typeof x === "object" && typeof (x as ManualLocation).id === "string" && "display_name" in (x as object)))
    throw new Error("This isn't a data/manual/locations.json file (expected a list of location records).");
  return data as ManualLocation[];
}

/**
 * Use a loaded file as the base: its records replace the built ones by id (FAA fields are kept),
 * and records only in the file are added without FAA fields. Order follows the file.
 */
export function rebase(records: EditorRecord[], file: ManualLocation[]): EditorRecord[] {
  const byId = new Map(records.map((r) => [r.manual.id, r]));
  return file.map((m) => {
    const r = byId.get(m.id);
    return r ? { ...r, manual: m } : { manual: m, faa: null, site_name: null, cue: null };
  });
}
