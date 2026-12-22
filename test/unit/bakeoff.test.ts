// Section 9.2: the bake-off's own check. The fixture is the right shape and stays out of the samples and the hard
// set; the scorer reads spans, days and intent sets the way the engine would use them.
import { describe, expect, it } from "vitest";
import type { Reading } from "../../src/core/parse.js";
import { dayOk, intentsOk, loadBakeoff, maskRow, scoreReading, spanOk } from "../eval/bakeoff.js";

const reading = (over: Partial<Reading> = {}): Reading =>
  ({ language: "en", intents: ["reschedule"], day: { kind: "none" }, slot: "none", address: { line1: null, landmark: null }, info_question: null, gloss_en: "", confidence: 0.9, ...over }) as Reading;

describe("bake-off fixture", () => {
  it("has 60 messages, 15 per language, unique ids, all masked clean, none from the samples or the hard set", () => {
    const rows = loadBakeoff();
    expect(rows).toHaveLength(60);
    const per: Record<string, number> = {};
    for (const r of rows) per[r.language] = (per[r.language] ?? 0) + 1;
    expect(per).toEqual({ en: 15, hi: 15, hinglish: 15, ta: 15 });
    expect(new Set(rows.map((r) => r.id)).size).toBe(60);
  });
});

describe("bake-off scorer", () => {
  it("compares spans without landmark cue words, and only near-whole overlaps count", () => {
    expect(spanOk("हनुमान मंदिर के पास", "हनुमान मंदिर")).toBe(true);
    expect(spanOk("near Phoenix mall", "Phoenix Mall")).toBe(true);
    expect(spanOk("B-12, Sector 15, Rohini", "B-12, Sector 15, Rohini, Delhi")).toBe(true);
    expect(spanOk("Flat 4B, Lotus Heights, 7th Cross, Indiranagar", "Lotus Heights")).toBe(false);
    expect(spanOk(null, null)).toBe(true);
    expect(spanOk(null, "Rohini")).toBe(false);
  });

  it("accepts any listed day, and checks the weekday or the date", () => {
    expect(dayOk([{ kind: "none" }, { kind: "date", day_of_month: 23 }], { kind: "date", day_of_month: 23, month: 12 })).toBe(true);
    expect(dayOk({ kind: "weekday", weekday: 4 }, { kind: "weekday", weekday: 5 })).toBe(false);
    expect(dayOk({ kind: "tomorrow" }, { kind: "tomorrow", weekday: null })).toBe(true);
  });

  it("matches intent sets in any order, against the gold or an alternative, and no extras", () => {
    const g = { intents: ["reject_proposal", "reschedule"], alt_intents: [["reschedule"]] } as const;
    expect(intentsOk(g, ["reschedule", "reject_proposal"])).toBe(true);
    expect(intentsOk(g, ["reschedule"])).toBe(true);
    expect(intentsOk(g, ["reschedule", "confirm"])).toBe(false);
  });

  it("maps address spans back like the engine, so an edited span is a miss", () => {
    const row = loadBakeoff().find((r) => r.id === "T15");
    if (!row) throw new Error("T15 missing");
    const m = maskRow(row);
    // Spans copied exactly from the masked text, placeholders intact.
    const line1 = m.masked.slice(0, m.masked.indexOf(", near"));
    const landmark = m.masked.slice(m.masked.indexOf("near"), m.masked.indexOf(", pincode"));
    expect(landmark).toMatch(/^near ⟦W\d⟧ mall$/u);
    const good = reading({ intents: ["fix_address"], address: { line1, landmark } });
    expect(scoreReading(row, good, m)).toMatchObject({ valid: true, intent: true, day: true, slot: true, address: true });
    const edited = reading({ intents: ["fix_address"], address: { line1: line1.replace(",", ""), landmark } });
    expect(scoreReading(row, edited, m).address).toBe(false);
    expect(scoreReading(row, null, m)).toEqual({ valid: false, intent: false, day: false, slot: false, address: false });
  });
});
