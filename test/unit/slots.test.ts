import { describe, expect, it } from "vitest";
import { alternative, earliest, formatDay, istDate, resolveDay, slotProblem } from "../../src/core/slots.js";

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

const mon1030 = at("2026-12-21T05:00:00Z");
const thu = at("2026-12-24T05:00:00Z");
const fri = at("2026-12-25T05:00:00Z");
const sat = at("2026-12-26T05:00:00Z");

describe("days the customer names (section 9.4)", () => {
  it("resolves relative days, weekdays and dates in IST", () => {
    expect(resolveDay({ kind: "today" }, mon1030)).toBe("2026-12-21");
    expect(resolveDay({ kind: "tomorrow" }, mon1030)).toBe("2026-12-22");
    expect(resolveDay({ kind: "day_after_tomorrow" }, mon1030)).toBe("2026-12-23");
    expect(resolveDay({ kind: "in_3_days" }, mon1030)).toBe("2026-12-24");
    expect(resolveDay({ kind: "weekday", weekday: 4 }, mon1030)).toBe("2026-12-24");
    expect(resolveDay({ kind: "weekday", weekday: 1 }, mon1030)).toBe("2026-12-21");
    expect(resolveDay({ kind: "date", day_of_month: 25, month: 12 }, mon1030)).toBe("2026-12-25");
    expect(resolveDay({ kind: "date", day_of_month: 23 }, mon1030)).toBe("2026-12-23"); // "23 tareekh"
    expect(resolveDay({ kind: "date", day_of_month: 2, month: 1 }, mon1030)).toBe("2027-01-02");
    expect(resolveDay({ kind: "date", day_of_month: 31, month: 2 }, mon1030)).toBeNull();
    expect(resolveDay({ kind: "none" }, mon1030)).toBeNull();
    expect((resolveDay({ kind: "later" }, mon1030) ?? "") > "2026-12-24").toBe(true);
  });

  it("row 4: the next valid day with the same slot if it is inside the window, else the last valid day before it", () => {
    expect(alternative("2026-12-27", "evening", fri)).toBe("2026-12-28"); // Fri +2 is Sunday: Monday
    expect(alternative("2026-12-27", "evening", sat)).toBe("2026-12-28"); // Sat +1 is Sunday: Monday
    expect(alternative("2026-12-27", "evening", thu)).toBe("2026-12-26"); // Thu +3 is Sunday: Monday is outside, so Saturday
    expect(alternative("2026-12-21", "evening", at("2026-12-21T12:00:00Z"))).toBe("2026-12-22"); // evening over at 17:30
    expect(alternative("2026-12-30", "morning", mon1030)).toBe("2026-12-24"); // beyond +3
  });

  it("row 3: the earliest valid slot", () => {
    expect(earliest(mon1030)).toEqual({ date: "2026-12-21", slot: "afternoon" }); // 10:30: morning is over
    expect(earliest(mon1030, "morning")).toEqual({ date: "2026-12-22", slot: "morning" });
    expect(earliest(at("2026-12-26T12:00:00Z"))).toEqual({ date: "2026-12-28", slot: "morning" }); // Sat 17:30: Sunday skipped
  });

  it("read-backs show weekday and date in the customer's language", () => {
    expect(formatDay("2026-12-24", "en")).toBe("Thu, 24 Dec");
    expect(formatDay("2026-12-24", "hinglish")).toBe("Thursday, 24 Dec");
    expect(formatDay("2026-12-24", "hi")).toBe("गुरुवार, 24 दिसंबर");
    expect(formatDay("2026-12-24", "ta")).toBe("வியாழக்கிழமை (24 டிசம்பர்)");
  });
});
