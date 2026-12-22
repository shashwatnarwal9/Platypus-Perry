import { describe, expect, it } from "vitest";
import { istDate, slotProblem } from "../../src/core/slots.js";

// 21 Dec 2026 is a Monday. IST = UTC + 05:30.
const at = (iso: string) => new Date(iso);
const mon0830 = at("2026-12-21T03:00:00Z");

describe("slotProblem (section 9.4)", () => {
  it("accepts today to +3 days", () => {
    expect(slotProblem("2026-12-21", "afternoon", mon0830)).toBeNull();
    expect(slotProblem("2026-12-24", "evening", mon0830)).toBeNull();
  });

  it("refuses yesterday and +4", () => {
    expect(slotProblem("2026-12-20", "morning", mon0830)).toBe("BAD_DATE");
    expect(slotProblem("2026-12-25", "morning", mon0830)).toBe("BAD_DATE");
  });

  it("refuses Sunday, which is +3 on a Thursday", () => {
    expect(slotProblem("2026-12-27", "morning", at("2026-12-24T03:00:00Z"))).toBe("SUNDAY");
  });

  it("refuses a same-day slot from its last call (morning 09:00, afternoon 13:00, evening 17:00)", () => {
    expect(slotProblem("2026-12-21", "morning", at("2026-12-21T03:29:00Z"))).toBeNull(); // 08:59
    expect(slotProblem("2026-12-21", "morning", at("2026-12-21T03:30:00Z"))).toBe("SLOT_OVER"); // 09:00
    expect(slotProblem("2026-12-21", "afternoon", at("2026-12-21T07:30:00Z"))).toBe("SLOT_OVER"); // 13:00
    expect(slotProblem("2026-12-21", "evening", at("2026-12-21T11:29:00Z"))).toBeNull(); // 16:59
    expect(slotProblem("2026-12-21", "evening", at("2026-12-21T11:30:00Z"))).toBe("SLOT_OVER"); // 17:00
    expect(slotProblem("2026-12-22", "morning", at("2026-12-21T11:30:00Z"))).toBeNull(); // tomorrow is fine
  });

  it("moves the day at 00:00 IST, not UTC", () => {
    expect(istDate(at("2026-12-21T18:29:59Z"))).toBe("2026-12-21");
    expect(istDate(at("2026-12-21T18:30:00Z"))).toBe("2026-12-22");
    expect(istDate(at("2026-12-21T18:30:00Z"), 3)).toBe("2026-12-25");
    expect(slotProblem("2026-12-21", "evening", at("2026-12-21T18:30:00Z"))).toBe("BAD_DATE");
  });

  it("refuses unknown slots and malformed dates", () => {
    expect(slotProblem("2026-12-22", "night", mon0830)).toBe("BAD_SLOT");
    expect(slotProblem("22/12/2026", "morning", mon0830)).toBe("BAD_DATE");
  });
});
