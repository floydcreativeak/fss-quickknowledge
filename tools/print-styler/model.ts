/**
 * Print styler: pure helpers (no DOM), shared by the page and its unit test.
 * Works on copies of data/manual/print-style.json and data/manual/print-layouts.json.
 */
import { BUILTIN, mergeStyle, type PrintStyle, type PrintStyleFile } from "../../src/print/style.ts";
import type { AreaLayout } from "../../src/print/sheets.ts";

export interface LayoutsFile { _note?: string; areas: Record<string, AreaLayout> }

type Field =
  | { path: string; label: string; kind: "number"; min: number; max: number; step: number; unit?: string }
  | { path: string; label: string; kind: "color" | "text" | "bool" }
  | { path: string; label: string; kind: "select"; options: [string, string][] };
export interface Group { id: string; title: string; hint?: string; fields: Field[] }

const n = (path: string, label: string, min: number, max: number, step: number, unit = "pt"): Field => ({ path, label, kind: "number", min, max, step, unit });
const c = (path: string, label: string): Field => ({ path, label, kind: "color" });
const b = (path: string, label: string): Field => ({ path, label, kind: "bool" });
const t = (path: string, label: string): Field => ({ path, label, kind: "text" });

const FONT_OPTIONS: [string, string][] = [
  ["system-ui, sans-serif", "System sans-serif"],
  ["Helvetica, Arial, sans-serif", "Helvetica / Arial"],
  ["Georgia, 'Times New Roman', serif", "Georgia (serif)"],
  ["IBM Plex Mono, monospace", "IBM Plex Mono"],
  ["ui-monospace, Menlo, Consolas, monospace", "System monospace"],
];

const nameFields = (k: "water" | "lake" | "range" | "peak", label: string): Field[] => [
  n(`names.${k}.size`, `${label} size`, 4, 16, 0.5), c(`names.${k}.color`, `${label} colour`),
  b(`names.${k}.italic`, `${label} italic`), n(`names.${k}.spacing`, `${label} letter spacing`, 0, 4, 0.1),
];

/** The controls, grouped as they appear in the styler. Labels and pins affect label placement. */
export const GROUPS: Group[] = [
  { id: "page", title: "Page and frame", hint: "Margins and bands around the map. Larger bands make the map smaller.", fields: [
    n("page.margin", "Outer margin", 12, 72, 1), n("page.header", "Header band", 24, 90, 1), n("page.footer", "Footer band", 30, 110, 1),
    c("page.background", "Paper colour"), c("page.frame_color", "Map frame colour"), n("page.frame_width", "Map frame width", 0, 4, 0.1),
  ] },
  { id: "header", title: "Header", fields: [
    n("header.title_size", "Title size", 8, 28, 0.5), { path: "header.title_weight", label: "Title weight", kind: "select", options: [["400", "Regular"], ["600", "Semibold"], ["700", "Bold"]] },
    c("header.title_color", "Title colour"), n("header.subtitle_size", "Subtitle size", 6, 14, 0.5), c("header.subtitle_color", "Subtitle colour"),
    b("header.name_date", "Name and date line"),
  ] },
  { id: "labels", title: "Location labels", hint: "Box size changes where labels fit. Answer-key text is squeezed to fit the box.", fields: [
    n("labels.width", "Box width", 50, 180, 1), n("labels.height", "Box height", 14, 50, 1), n("labels.radius", "Corner radius", 0, 10, 0.5),
    c("labels.fill", "Box fill"), c("labels.border", "Box border"), n("labels.border_width", "Border width", 0, 3, 0.1),
    n("labels.name_size", "Name size (answer key)", 5, 14, 0.5), n("labels.id_size", "Identifier size (answer key)", 5, 14, 0.5), c("labels.text_color", "Text colour"),
    c("labels.leader_color", "Leader line colour"), n("labels.leader_width", "Leader line width", 0.2, 3, 0.1),
    n("labels.badge_width", "Number badge width", 12, 40, 1), n("labels.badge_height", "Number badge height", 10, 30, 1), n("labels.number_size", "Number size", 6, 16, 0.5),
  ] },
  { id: "pins", title: "Pins", fields: [
    n("pins.size", "Pin size", 5, 16, 0.5), c("pins.color", "Pin colour"), c("pins.muted", "Pins labelled elsewhere"), c("pins.outline", "Pin outline"),
  ] },
  { id: "map", title: "Map without relief", hint: "Land and coastline show when shaded relief is off.", fields: [
    c("map.land", "Land"), c("map.coast", "Coastline"), n("map.coast_width", "Coastline width", 0, 3, 0.1),
    c("map.lake_fill", "Lake fill"), c("map.lake_stroke", "Lake outline"),
    c("map.inset_color", "Inset box colour"), n("map.inset_width", "Inset box width", 0.2, 3, 0.1), t("map.inset_dash", "Inset box dashes (e.g. 4 2)"), n("map.inset_caption_size", "Inset caption size", 5, 14, 0.5),
  ] },
  { id: "relief", title: "Shaded relief", hint: "Elevation tint stops are below. Keep it pale so handwriting stays readable.", fields: [
    c("relief.water", "Water"), n("relief.hillshade", "Hillshade strength", 0, 1, 0.01, ""),
  ] },
  { id: "names", title: "Water and mountain names", fields: [
    n("names.halo", "White halo width", 0, 6, 0.1),
    ...nameFields("water", "Water"), ...nameFields("lake", "Lake"), ...nameFields("range", "Range"), ...nameFields("peak", "Peak"),
  ] },
  { id: "footer", title: "Footer and answers", fields: [
    n("footer.size", "Footer text size", 5, 10, 0.5), c("footer.color", "Footer colour"), b("footer.legend", "Pin shape legend"),
    n("answers.row", "Answer row height", 14, 36, 1), n("answers.size", "Answer text size", 6, 14, 0.5), c("answers.line_color", "Answer line colour"),
  ] },
  { id: "fonts", title: "Fonts", hint: "Fonts the printing computer has. Monospace is for identifiers.", fields: [
    { path: "fonts.sans", label: "Text font", kind: "select", options: FONT_OPTIONS },
    { path: "fonts.mono", label: "Identifier font", kind: "select", options: FONT_OPTIONS },
  ] },
];

export function getPath(o: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined), o);
}

/** Immutable set by dotted path. */
export function setPath<T>(o: T, path: string, value: unknown): T {
  const [k, ...rest] = path.split(".");
  const base = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
  return { ...base, [k]: rest.length ? setPath(base[k], rest.join("."), value) : value } as T;
}

export const resolve = (s: Partial<PrintStyle> | undefined): PrintStyle => mergeStyle(BUILTIN, s ?? {});

export function slug(label: string, taken: string[]): string {
  const base = label.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "style";
  let id = base, i = 2;
  while (taken.includes(id)) id = `${base}-${i++}`;
  return id;
}

/** Problems with a style that would make sheets hard to use (warnings, not errors). */
export function styleWarnings(s: PrintStyle): string[] {
  const out: string[] = [];
  if (s.labels.name_size + s.labels.id_size + 3 > s.labels.height) out.push("Answer-key text is taller than the label box: raise the box height or lower the text sizes.");
  if (s.labels.number_size + 2 > s.labels.badge_height) out.push("Numbers are taller than their badges.");
  if (s.page.header < s.header.title_size + s.header.subtitle_size + 8) out.push("The header band is too short for the title and subtitle.");
  if (s.page.footer < 2 * (s.footer.size + 2) + 24) out.push("The footer band may be too short for the sources and terrain credit.");
  if (s.labels.height < 22) out.push("Label boxes under about 22 pt tall leave little room to write a name and code by hand.");
  return out;
}

export function addStyle(file: PrintStyleFile, from: string, label: string): { file: PrintStyleFile; id: string } {
  const id = slug(label, Object.keys(file.styles));
  return { id, file: { ...file, styles: { ...file.styles, [id]: { ...resolve(file.styles[from]), label } } } };
}

export function removeStyle(file: PrintStyleFile, id: string): PrintStyleFile {
  const styles = { ...file.styles };
  delete styles[id];
  const left = Object.keys(styles);
  return { ...file, styles, default: file.default === id ? left[0] : file.default };
}

/** Round a label offset to half points, as stored in print-layouts.json. */
export const roundOffset = (v: number) => Math.round(v * 2) / 2;

export function setAdjustment(file: LayoutsFile, area: string, sheet: string, loc: string, offset: [number, number] | null): LayoutsFile {
  const a = file.areas[area] ?? { insets: [], adjustments: {} };
  const adjustments = { ...a.adjustments };
  const key = `${sheet}/${loc}`;
  if (offset) adjustments[key] = [roundOffset(offset[0]), roundOffset(offset[1])];
  else delete adjustments[key];
  return { ...file, areas: { ...file.areas, [area]: { ...a, adjustments } } };
}

export const toFileText = (data: unknown) => JSON.stringify(data, null, 2) + "\n";

export function isStyleFile(x: unknown): x is PrintStyleFile {
  return !!x && typeof x === "object" && typeof (x as PrintStyleFile).default === "string" && typeof (x as PrintStyleFile).styles === "object";
}
export function isLayoutsFile(x: unknown): x is LayoutsFile {
  return !!x && typeof x === "object" && typeof (x as LayoutsFile).areas === "object" && !("styles" in (x as object));
}
