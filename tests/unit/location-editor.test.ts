import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { ManualLocation } from "../../src/data/types.ts";
import { applyPatch, changeSummary, exportLocations, listChanges, normalizeEdits, parseLocationsFile, rebase, shownName, warnings, type EditorRecord } from "../../tools/location-editor/model.ts";

const manual = JSON.parse(readFileSync(new URL("../../data/manual/locations.json", import.meta.url), "utf8")) as ManualLocation[];
const rec = (m: ManualLocation, faa_name: string, city: string, faa_id = "ABC"): EditorRecord => ({
  manual: m, faa: { faa_name, city, faa_id, icao_id: null, facility_type: "airport", lat: 60, lon: -150 }, site_name: null, cue: null,
});
const records = manual.map((m) => rec(m, m.id.toUpperCase(), "TOWN " + m.id.toUpperCase()));

describe("location editor", () => {
  it("exports the committed file byte for byte when nothing changed", () => {
    expect(exportLocations(records, {})).toBe(readFileSync(new URL("../../data/manual/locations.json", import.meta.url), "utf8"));
  });

  it("changes only the edited fields and keeps key order", () => {
    const id = manual[0].id;
    const edits = normalizeEdits(manual, { [id]: { display_name: "  Adak   Town ", tier: manual[0].tier } });
    expect(edits).toEqual({ [id]: { display_name: "  Adak   Town " } });
    const out = JSON.parse(exportLocations(records, edits)) as ManualLocation[];
    expect(out[0].display_name).toBe("Adak Town");
    expect(Object.keys(out[0])).toEqual(Object.keys(manual[0]));
    expect(out.slice(1)).toEqual(manual.slice(1));
    expect(changeSummary(records, listChanges(records, edits))).toContain(`${id}: name`);
  });

  it("treats an empty custom name as the airport name", () => {
    expect(normalizeEdits(manual, { [manual[0].id]: { display_name: "   " } })).toEqual({});
  });

  it("warns when the name gives away the cue or the identifier", () => {
    const r: EditorRecord = { ...rec(manual[0], "ADAK", "ADAK ISLAND", "ADK"), cue: "Near Adak Island" };
    const m = applyPatch(r.manual, { display_name: "Adak Island" });
    expect(shownName(m, r)).toBe("Adak Island");
    expect(warnings(r, m, [{ r, m }]).join(" ")).toMatch(/cue/);
    expect(warnings(r, applyPatch(r.manual, { display_name: "ADK Field" }), []).join(" ")).toMatch(/identifier/);
  });

  it("loads a locations.json file as the base, keeping FAA fields by id", () => {
    const file = parseLocationsFile(JSON.stringify([{ ...manual[1], notes: "x" }]));
    const next = rebase(records, file);
    expect(next).toHaveLength(1);
    expect(next[0].manual.notes).toBe("x");
    expect(next[0].faa).toEqual(records[1].faa);
    expect(() => parseLocationsFile("{}")).toThrow();
  });
});
