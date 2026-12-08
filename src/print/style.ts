/**
 * Printable map styles: colours, sizes and fonts for the sheets (not their content).
 *
 * data/manual/print-style.json holds named styles and which one is the default. It's edited with
 * the print styler (tools/print-styler) and committed; the site reads it at build time. Any field a
 * style leaves out falls back to BUILTIN, so older files keep working when fields are added.
 */
import styleFile from "../../data/manual/print-style.json";

export interface NameStyle { size: number; color: string; italic: boolean; spacing: number }

export interface PrintStyle {
  label: string;
  fonts: { sans: string; mono: string };
  page: { margin: number; header: number; footer: number; background: string; frame_color: string; frame_width: number };
  header: { title_size: number; title_weight: number; title_color: string; subtitle_size: number; subtitle_color: string; name_date: boolean };
  map: { land: string; coast: string; coast_width: number; lake_fill: string; lake_stroke: string; inset_color: string; inset_width: number; inset_dash: string; inset_caption_size: number };
  /** Shaded relief: elevation tint stops [metres, colour], water colour and hillshade strength (0–1). */
  relief: { ramp: [number, string][]; water: string; hillshade: number };
  pins: { size: number; color: string; muted: string; outline: string };
  labels: {
    width: number; height: number; radius: number; fill: string; border: string; border_width: number;
    name_size: number; id_size: number; text_color: string; leader_color: string; leader_width: number;
    badge_width: number; badge_height: number; number_size: number;
  };
  names: { halo: number; water: NameStyle; lake: NameStyle; range: NameStyle; peak: NameStyle };
  footer: { size: number; color: string; legend: boolean };
  answers: { row: number; size: number; line_color: string };
}

export interface PrintStyleFile { _note?: string; default: string; styles: Record<string, Partial<PrintStyle>> }

/** The original look of the sheets. Every style is merged over this. */
export const BUILTIN: PrintStyle = {
  label: "Standard",
  fonts: { sans: "system-ui, sans-serif", mono: "IBM Plex Mono, monospace" },
  page: { margin: 24, header: 40, footer: 54, background: "#ffffff", frame_color: "#222222", frame_width: 0.8 },
  header: { title_size: 13, title_weight: 400, title_color: "#111111", subtitle_size: 9, subtitle_color: "#111111", name_date: true },
  map: { land: "#ffffff", coast: "#8a8a8a", coast_width: 0.6, lake_fill: "#d3e3ef", lake_stroke: "#7d97ab", inset_color: "#555555", inset_width: 0.8, inset_dash: "4 2", inset_caption_size: 8 },
  relief: {
    ramp: [[0, "#ecf3e1"], [200, "#e6efd6"], [600, "#eee9d0"], [1200, "#ebe0c8"], [2000, "#e7dcd0"], [3000, "#f0edea"], [5000, "#ffffff"]],
    water: "#ddeaf3",
    hillshade: 0.27,
  },
  pins: { size: 8, color: "#111111", muted: "#9a9a9a", outline: "#ffffff" },
  labels: {
    width: 104, height: 26, radius: 2, fill: "#ffffff", border: "#222222", border_width: 0.7,
    name_size: 7.5, id_size: 7, text_color: "#111111", leader_color: "#444444", leader_width: 0.6,
    badge_width: 18, badge_height: 14, number_size: 8.5,
  },
  names: {
    halo: 2.4,
    water: { size: 9, color: "#33658f", italic: true, spacing: 0 },
    lake: { size: 7.5, color: "#33658f", italic: true, spacing: 0 },
    range: { size: 7.5, color: "#7a5a3a", italic: false, spacing: 1.6 },
    peak: { size: 7, color: "#5e4630", italic: false, spacing: 0 },
  },
  footer: { size: 7, color: "#111111", legend: true },
  answers: { row: 19, size: 9, line_color: "#777777" },
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Deep-merge a partial style over a base (arrays and values replace). */
export function mergeStyle<T>(base: T, over: unknown): T {
  if (!isObj(base) || !isObj(over)) return (over === undefined ? base : over) as T;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) if (!k.startsWith("_")) out[k] = k in base ? mergeStyle((base as Record<string, unknown>)[k], v) : v;
  return out as T;
}

/** Resolve every style in a file over BUILTIN. */
export function resolveStyles(file: PrintStyleFile): Record<string, PrintStyle> {
  return Object.fromEntries(Object.entries(file.styles).map(([id, s]) => [id, mergeStyle(BUILTIN, s)]));
}

export const STYLE_FILE = styleFile as unknown as PrintStyleFile;
export const STYLES = resolveStyles(STYLE_FILE);
export const DEFAULT_STYLE_ID = STYLE_FILE.styles[STYLE_FILE.default] ? STYLE_FILE.default : Object.keys(STYLE_FILE.styles)[0];
export const DEFAULT_STYLE: PrintStyle = STYLES[DEFAULT_STYLE_ID] ?? BUILTIN;

/** Short stable key for caching renders that depend on a style (relief images). */
export function styleKey(s: unknown): string {
  const t = JSON.stringify(s);
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (Math.imul(31, h) + t.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [255, 255, 255];
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
