import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { SiteLocation } from "../../src/data/types.ts";
import { BUILTIN, mergeStyle, resolveStyles, type PrintStyleFile } from "../../src/print/style.ts";
import { planSheets } from "../../src/print/sheets.ts";
import { layoutProblems } from "../../src/print/layout.ts";
import { addStyle, removeStyle, setAdjustment, setPath, styleWarnings, toFileText, type LayoutsFile } from "../../tools/print-styler/model.ts";
import { COLLECTIONS, FILES, coerce, collection, diff, queue, type Ctx, type Files } from "../../tools/data-editor/spec.ts";

const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const styleFile = JSON.parse(read("data/manual/print-style.json")) as PrintStyleFile;
const layouts = JSON.parse(read("data/manual/print-layouts.json")) as LayoutsFile;

describe("print styles", () => {
  const styles = resolveStyles(styleFile);

  it("has a default style that exists", () => {
    expect(styleFile.styles[styleFile.default]).toBeTruthy();
  });

  it("gives every style every field, with valid colours", () => {
    const keys = (o: unknown, pre = ""): string[] => (o && typeof o === "object" && !Array.isArray(o) ? Object.entries(o).flatMap(([k, v]) => keys(v, `${pre}${k}.`)) : [pre]);
    for (const [id, s] of Object.entries(styles)) {
      expect(keys(s), id).toEqual(keys(BUILTIN));
      const colours = keys(s).filter((k) => /(color|colour|fill|border|land|coast|stroke|water|muted|outline|background)\.$/.test(k));
      for (const k of colours) expect(k.split(".").slice(0, -1).reduce<any>((o, p) => o[p], s), `${id} ${k}`).toMatch(/^#[0-9a-f]{6}$/i);
      for (const [m, c] of s.relief.ramp) { expect(Number.isFinite(m)).toBe(true); expect(c).toMatch(/^#[0-9a-f]{6}$/i); }
    }
  });

  it("lays out the AB sheets cleanly in every style", () => {
    // The approved AB locations, rebuilt from the committed data as in print.test.ts.
    const manual = JSON.parse(read("data/manual/locations.json")) as { id: string; study_area: string; status: string }[];
    const faa = JSON.parse(read("data/generated/locations-faa.json")).records as { id: string }[];
    const locs = manual.filter((m) => m.study_area === "AB" && m.status === "approved")
      .map((m) => ({ ...faa.find((f) => f.id === m.id)!, id: m.id, name: m.id, study_area: "AB" })) as unknown as SiteLocation[];
    for (const [id, s] of Object.entries(styles)) {
      for (const sheet of planSheets(locs, layouts.areas.AB, "letter", "key", s)) {
        expect(sheet.layout.unplaced, `${id} ${sheet.id}`).toEqual([]);
        expect(layoutProblems(sheet.points, sheet.layout, { frame: sheet.frame, label: sheet.label, pinRadius: s.pins.size / 2, obstacles: sheet.obstacles }), `${id} ${sheet.id}`).toEqual([]);
      }
    }
  });

  it("merges partial styles over the built-in one", () => {
    const s = mergeStyle(BUILTIN, { labels: { width: 120 }, _note: "x" });
    expect(s.labels.width).toBe(120);
    expect(s.labels.height).toBe(BUILTIN.labels.height);
    expect("_note" in s).toBe(false);
  });
});

describe("print styler model", () => {
  it("adds, removes and re-defaults styles", () => {
    const { file, id } = addStyle(styleFile, styleFile.default, "High contrast");
    expect(id).toBe("high-contrast");
    expect(file.styles[id].label).toBe("High contrast");
    const back = removeStyle({ ...file, default: id }, id);
    expect(back.styles[id]).toBeUndefined();
    expect(back.styles[back.default]).toBeTruthy();
  });

  it("stores label offsets rounded to half points and removes them on reset", () => {
    const a = setAdjustment(layouts, "AB", "overview", "big-lake", [10.26, -4.74]);
    expect(a.areas.AB.adjustments["overview/big-lake"]).toEqual([10.5, -4.5]);
    expect(setAdjustment(a, "AB", "overview", "big-lake", null).areas.AB.adjustments["overview/big-lake"]).toBeUndefined();
    expect(toFileText(layouts)).toBe(read("data/manual/print-layouts.json"));
  });

  it("warns about labels too small for their text", () => {
    expect(styleWarnings(BUILTIN)).toEqual([]);
    expect(styleWarnings(setPath(BUILTIN, "labels.height", 12)).length).toBeGreaterThan(0);
  });
});

describe("data editor", () => {
  const base = Object.fromEntries(FILES.map((f) => [f, JSON.parse(read(`data/manual/${f}.json`))])) as Files;
  const ctx: Ctx = { locations: new Map([["big-lake", { name: "Big Lake", faa_id: "BGQ", icao_id: "PABG" }]]), terrainUnresolved: { "windy-pass": "no GNIS match" } };

  it("round-trips every file unchanged", () => {
    for (const f of FILES) expect(JSON.stringify(base[f], null, 2) + "\n", f).toBe(read(`data/manual/${f}.json`));
    for (const c of COLLECTIONS) {
      let w = base;
      for (const { key, rec } of c.list(base)) w = c.put(w, key, { ...rec });
      expect(diff(base, w), c.id).toEqual([]);
    }
  });

  it("reports field changes and keeps the rest of the file", () => {
    const c = collection("terrain");
    const first = c.list(base)[0];
    const w = c.put(base, first.key, { ...first.rec, name: "Changed" });
    const d = diff(base, w);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ key: first.key, field: "name", to: "Changed" });
    expect((w.terrain as unknown[]).length).toBe((base.terrain as unknown[]).length);
  });

  it("blocks approvals that validation would reject", () => {
    const ac = collection("aircraft");
    const unverified = ac.list(base).find((x) => x.rec.designator_status !== "verified")!;
    expect(ac.approveBlock!(unverified.rec, unverified.key, ctx, base)).toMatch(/designator/);
    expect(collection("terrain").approveBlock!({}, "windy-pass", ctx, base)).toMatch(/GNIS/);
    expect(collection("map-layers").approveBlock!({ checked_on: null }, "x", ctx, base)).toMatch(/check date/);
    const asg = collection("cue-assignments");
    const files = { ...base, cues: { ...(base.cues as object), cues: [{ id: "c", text: "Near Big Lake", status: "approved" }], assignments: { "big-lake": { cue_id: "c", status: "draft" } } } } as Files;
    expect(asg.approveBlock!({ cue_id: "c" }, "big-lake", ctx, files)).toMatch(/gives away/);
  });

  it("stores empty optional text as null and lists as arrays", () => {
    expect(coerce({ key: "n", label: "", kind: "text", nullable: true }, "  ")).toBeNull();
    expect(coerce({ key: "n", label: "", kind: "list" }, "A\n\n B ")).toEqual(["A", "B"]);
  });

  it("queues drafts and records needing review", () => {
    expect(queue(base).every(({ rec }) => rec.status === "draft" || rec.status === "needs_review")).toBe(true);
  });
});
