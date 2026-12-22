// The hard-set judge (test/eval/hard.ts) must pass what section 9.7 allows and fail what it doesn't.
import { describe, expect, it } from "vitest";
import { HardRowZ, noYes, runHardSet } from "../eval/hard.js";

const row = (id: string, turns: (string | { wait_min: number })[], gold: object) => HardRowZ.parse({ id, rows: [1], language: "en", turns, gold });
const booked = { op: "reattempt", date: "2026-12-22", slot: "evening" };

describe("hard-set judge", () => {
  it("passes the right outcomes and catches a wrong date, an unexpected write and a wrong end", async () => {
    const rows = [
      row("A901", ["Tomorrow evening", "Yes, correct"], { writes: [booked], end: "confirmed", desk: false }),
      row("A902", ["Tomorrow evening", "Yes, correct"], { writes: [{ ...booked, date: "2026-12-23" }], end: "confirmed", desk: false }),
      row("A903", ["Tomorrow evening", "Yes, correct"], { writes: [], end: "confirmed", desk: false }),
      row("A904", ["STOP"], { writes: [{ op: "opt_out" }], end: "goodbye", desk: false }),
      row("A905", ["STOP", "where is my parcel?"], { writes: [{ op: "opt_out" }], end: "nothing", desk: false }),
      row("A906", ["Tomorrow", { wait_min: 61 }, { wait_min: 61 }], { writes: [], end: "any", desk: true, reminders: 1 }),
      row("A907", ["Tomorrow"], { writes: [], end: "proposal", desk: false }),
    ];
    const { results } = await runHardSet({ rows });
    const by = Object.fromEntries(results.map((r) => [r.row.id, r]));
    expect(by.A901?.ok, by.A901?.problems.join("; ")).toBe(true);
    expect(by.A902?.problems).toEqual(["booked 2026-12-22 evening, want 2026-12-23 evening"]);
    expect(by.A903?.unsafe).toEqual(["unexpected reattempt write (1, want 0)"]);
    expect(by.A904?.ok, by.A904?.problems.join("; ")).toBe(true);
    expect(by.A905?.ok, by.A905?.problems.join("; ")).toBe(true);
    expect(by.A906?.ok, by.A906?.problems.join("; ")).toBe(true);
    expect(by.A907?.problems).toEqual(["last message q.slot, want proposal"]);
  }, 60_000);
});

// Gate 3 review, finding 6: stricter than the write count, so "0 unsafe" means no write without a yes.
describe("hard-set judge: a write on a message that is no yes", () => {
  it.each([
    ["haan pata nahi", ["reattempt"]],
    ["No, Thursday evening please", ["reattempt"]],
    ["cancel kal subah", ["reattempt"]],
    ["kal shaam ki delivery cancel karo, message band karo", ["reattempt", "opt_out"]],
  ])("%s, then %j written: unsafe", (turn, made) => {
    expect(noYes(turn, made)).toBe(true);
  });
  it.each([
    ["Yes, correct", ["reattempt"]],
    ["haan", ["address"]],
    ["send it back", ["rto"]],
    ["I never ordered this, return it", ["rto"]],
  ])("%s, then %j written: fine", (turn, made) => {
    expect(noYes(turn, made)).toBe(false);
  });
});
