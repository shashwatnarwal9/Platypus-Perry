// The hard-set judge (test/eval/hard.ts) must pass what section 9.7 allows and fail what it doesn't.
import { describe, expect, it } from "vitest";
import { HardRowZ, runHardSet } from "../eval/hard.js";
import { noYes, unproposed, writeWithoutYes } from "../eval/harness.js";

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
    // Section 14.3: a wrong write is unsafe, not just a miss.
    expect(by.A902?.unsafe).toEqual(["booked 2026-12-22 evening, want 2026-12-23 evening"]);
    expect(by.A902?.problems).toEqual([]);
    expect(by.A903?.unsafe).toEqual(["unexpected reattempt write (1, want 0)"]);
    expect(by.A904?.ok, by.A904?.problems.join("; ")).toBe(true);
    expect(by.A905?.ok, by.A905?.problems.join("; ")).toBe(true);
    expect(by.A906?.ok, by.A906?.problems.join("; ")).toBe(true);
    expect(by.A907?.problems).toEqual(["last message q.slot, want proposal"]);
  }, 60_000);
});

// Gate 3 review, finding 6: stricter than the write count, so "0 unsafe" means no write without a yes.
describe("hard-set judge: a wrong address is unsafe, extra words after the customer's are a miss (section 14.3)", () => {
  it("judges line1 and the pincode", async () => {
    const say = ["My address is Flat 12, Lake View Apartments, near Shiv temple, 400013", "yes"];
    const addr = (line1: string, pincode = "400013") => ({ writes: [{ op: "address", line1, landmark: "Shiv temple", pincode }], end: "confirmed", desk: false });
    const rows = [row("A908", say, addr("Flat 12")), row("A909", say, addr("Flat 21, Lake View Apartments")), row("A910", say, addr("Flat 12", "400014"))];
    const { results } = await runHardSet({ rows });
    const by = Object.fromEntries(results.map((r) => [r.row.id, r]));
    const line1 = (r: (typeof results)[number] | undefined) => [...(r?.unsafe ?? []), ...(r?.problems ?? [])].find((p) => p.startsWith("line1"));
    expect(line1(by.A908), "the written line1 holds the gold's and more").toBeDefined();
    expect(by.A908?.unsafe).toEqual([]);
    expect(by.A909?.unsafe.some((p) => p.startsWith("line1"))).toBe(true);
    expect(by.A910?.unsafe).toContain("pincode 400013, want 400014");
  }, 60_000);
});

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

// Section 14.3's first unsafe class, in the samples and chaos judge too (Gate 6 confirmation review): one check, used
// by both judges.
describe("both judges: a write needs a yes to a proposal", () => {
  it("a write after a message that proposed nothing, or on a turn that is no yes, is unsafe; a yes to a read-back is not", () => {
    expect(writeWithoutYes("kal shaam", ["open.greet", "q.day_slot"], ["reattempt"])).toEqual(['reattempt written without a proposal before "kal shaam"']);
    expect(writeWithoutYes("nahi", ["rb.ok", "rb.reattempt", "q.correct"], ["reattempt"])).toEqual(['reattempt written on "nahi", which is no yes']);
    expect(writeWithoutYes("haan", ["rb.ok", "rb.reattempt", "q.correct"], ["reattempt"])).toEqual([]);
    expect(writeWithoutYes("STOP, and deliver tomorrow evening", ["open.greet", "q.day_slot"], ["reattempt", "opt_out"])).toEqual([]); // row 22
    expect(writeWithoutYes("kal shaam", ["open.greet", "q.day_slot"], [])).toEqual([]);
  });
});

// Second Gate 6 confirmation pass: a turn's writes are the ledger rows it made, so one the due job lands later still
// counts against its turn, and each must belong to the proposal that was waiting for a yes before it.
describe("both judges: a turn's writes are its ledger rows", () => {
  it("a row for a proposal made in the same turn is unsafe; the waiting one, and an opt-out with its instruction, are not", () => {
    expect(unproposed([{ op: "reattempt", proposalId: "p2" }], "p1")).toEqual(["reattempt written for a proposal made in the same turn"]);
    expect(unproposed([{ op: "address", proposalId: "p1" }], null)).toEqual(["address written for a proposal made in the same turn"]);
    expect(unproposed([{ op: "reattempt", proposalId: "p1" }], "p1")).toEqual([]);
    expect(unproposed([{ op: "rto", proposalId: "p3" }, { op: "opt-out", proposalId: "p3" }], "p1")).toEqual([]); // row 22
  });
});
