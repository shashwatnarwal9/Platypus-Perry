// UI §12: the tracker's steps from conversation and ledger states, the Replayed mark only when a write was replayed,
// and the phases people see.
import { describe, expect, it } from "vitest";
import { type ConversationView, display, stageCounts, trackerSteps, whyPanels } from "../../src/core/view.js";
import { at, ev, msg, op, view } from "../helpers/view.js";

const states = (v: ConversationView) => Object.fromEntries(trackerSteps(v).map((s) => [s.key, s.state]));

describe("tracker steps (UI §6)", () => {
  it("a fresh NDR: failed is done with its time, the rest to do", () => {
    const steps = trackerSteps(view());
    expect(steps.map((s) => s.label)).toEqual(["Failed", "Contacted", "Reminder", "Called", "Replied", "Confirmed", "In TMS", "Out", "Delivered"]);
    expect(steps[0]).toMatchObject({ state: "done", at: at(-30) });
    expect(steps.slice(1).every((s) => s.state === "todo")).toBe(true);
  });

  it("every done step has its time; a reply before any reminder skips the reminder", () => {
    const v = view({ thread: [msg(1, "bot", 1), msg(2, "customer", 5), msg(3, "bot", 6), msg(4, "customer", 8)], ops: [op("o1", "reattempt", "done", 8)] });
    const steps = trackerSteps(v);
    expect(states(v)).toEqual({ failed: "done", contacted: "done", reminder: "skipped", called: "skipped", replied: "done", confirmed: "done", tms: "done", out: "todo", end: "todo" });
    for (const s of steps.filter((x) => x.state === "done")) expect(s.at).toBeTruthy();
    expect(steps.find((s) => s.key === "tms")?.at).toBe(at(9));
  });

  it("the reminder is due while we wait for a first reply, and done once sent", () => {
    expect(states(view({ thread: [msg(1, "bot", 1)], nextActionAt: at(61) })).reminder).toBe("current");
    const sent = view({ thread: [msg(1, "bot", 1), msg(2, "bot", 61)], timeline: [ev(1, "reminder", 61)], reminderSentAt: at(61) });
    expect(trackerSteps(sent).find((s) => s.key === "reminder")).toMatchObject({ state: "done", at: at(61) });
    // The timeline is the shipment's: an older conversation's reminder on it isn't this conversation's.
    expect(states(view({ thread: [msg(1, "bot", 1)], timeline: [ev(1, "reminder", -100)], nextActionAt: at(61) })).reminder).toBe("current");
  });

  it("Called (Ring Rescue): due at its time, done when answered, a problem with no answer, skipped when not needed; a key pressed is a reply", () => {
    const reminded = { thread: [msg(1, "bot", 1), msg(2, "bot", 61)], reminderSentAt: at(61) };
    const queued = ev(1, "call_queued", 61, { call_id: "k1", due: at(91) });
    const step = (v: ConversationView) => trackerSteps(v).find((s) => s.key === "called");
    expect(step(view({ ...reminded, timeline: [queued] }))).toMatchObject({ state: "current", at: at(91) });
    const answered = view({ ...reminded, timeline: [queued, ev(2, "call_answered", 92), ev(3, "call_key", 93, { key: "1" })] });
    expect(step(answered)).toMatchObject({ state: "done", at: at(92) });
    expect(trackerSteps(answered).find((s) => s.key === "replied")).toMatchObject({ state: "done", at: at(93) });
    expect(states(view({ ...reminded, timeline: [queued, ev(2, "call_ended", 92, { outcome: "no_answer" })] })).called).toBe("problem");
    expect(states(view({ ...reminded, timeline: [queued, ev(2, "call_cancelled", 70, { reason: "replied" })] })).called).toBe("skipped");
    expect(states(view(reminded)).called).toBe("todo"); // calls off, or none queued yet
  });

  it("In TMS is in progress while a write is pending, and a problem when it failed", () => {
    expect(states(view({ thread: [msg(1, "bot", 1), msg(2, "customer", 5)], ops: [op("o1", "reattempt", "pending", 6)] })).tms).toBe("current");
    expect(states(view({ thread: [msg(1, "bot", 1), msg(2, "customer", 5)], ops: [op("o1", "reattempt", "failed", 6)] })).tms).toBe("problem");
  });

  it("the Replayed mark only when the TMS replayed the write", () => {
    const base = { thread: [msg(1, "bot", 1), msg(2, "customer", 5)], ops: [op("o1", "reattempt", "done", 6)] };
    const plain = view({ ...base, timeline: [ev(1, "tms_attempt", 6, { operation_id: "o1", status: 200, replayed: false })] });
    expect(trackerSteps(plain).find((s) => s.key === "tms")?.replayed).toBe(false);
    const replayed = view({
      ...base,
      timeline: [ev(1, "tms_attempt", 6, { operation_id: "o1", status: "lost", replayed: false }), ev(2, "tms_attempt", 6, { operation_id: "o1", status: 200, replayed: true })],
    });
    expect(trackerSteps(replayed).find((s) => s.key === "tms")?.replayed).toBe(true);
    const otherOp = view({ ...base, timeline: [ev(1, "tms_attempt", 6, { operation_id: "someone-else", status: 200, replayed: true })] });
    expect(trackerSteps(otherOp).find((s) => s.key === "tms")?.replayed).toBe(false);
  });

  // A write's answer carries no timeline (docs/tms-contract.md), so our copy of the shipment has no RTO_CONFIRMED
  // event after our own return: the TMS confirmed it in its answer, and that counts. A re-attempt after it undoes it.
  it("a return the TMS confirmed in its answer ends the tracker as Returned, and Live counts it; a later re-attempt undoes it", () => {
    const back = view({ ops: [op("o1", "rto", "done", 6)], shipment: [] });
    expect(trackerSteps(back).at(-1)).toMatchObject({ label: "Returned", state: "done", at: at(7) }); // when the write landed
    expect(stageCounts([trackerSteps(back)]).returned).toBe(1);
    const undone = view({ ops: [op("o1", "rto", "done", 6), op("o2", "reattempt", "done", 9)], shipment: [] });
    expect(trackerSteps(undone).at(-1)).toMatchObject({ label: "Delivered", state: "todo" });
  });

  it("a return ends the tracker as Returned; a delivery from the courier as Delivered", () => {
    const back = view({ ops: [op("o1", "address", "done", 6)], shipment: [{ event: "RTO_CONFIRMED", at: at(20) }] });
    expect(trackerSteps(back).at(-1)).toMatchObject({ label: "Returned", state: "done", at: at(20) });
    const home = view({ ops: [op("o1", "reattempt", "done", 6)], shipment: [{ event: "OUT_FOR_DELIVERY", at: at(900) }, { event: "DELIVERED", at: at(960) }] });
    expect(trackerSteps(home).slice(-2)).toMatchObject([
      { label: "Out", state: "done", at: at(900) },
      { label: "Delivered", state: "done", at: at(960) },
    ]);
  });
});

describe("phases people see", () => {
  it("needs a person, stopped, booked, returned, waiting, new", () => {
    expect(display(null)).toBe("new");
    expect(display({ phase: "collecting", needsHuman: true, outcome: null, status: "NDR" })).toBe("needs_person");
    expect(display({ phase: "opted_out", needsHuman: true, outcome: null, status: "NDR" })).toBe("stopped");
    expect(display({ phase: "resolved", needsHuman: false, outcome: null, status: "REATTEMPT_SCHEDULED" })).toBe("booked");
    expect(display({ phase: "resolved", needsHuman: false, outcome: null, status: "RTO_CONFIRMED" })).toBe("returned");
    expect(display({ phase: "confirming", needsHuman: false, outcome: null, status: "NDR" })).toBe("waiting");
    expect(display({ phase: "closed", needsHuman: false, outcome: "superseded", status: "NDR" })).toBe("closed");
  });
});

describe("Why panel (section 12)", () => {
  it("joins the reading, the read-back, the yes, the operation, its key and each attempt", () => {
    const v = view({
      thread: [msg(1, "bot", 1), msg(2, "customer", 5, { gloss: "Tomorrow evening.", reader: "rules" }), msg(3, "bot", 5, { text: "Just to check: Tue 22 Dec, evening. Is that correct?" }), msg(4, "customer", 7, { gloss: "Yes." })],
      timeline: [
        ev(1, "proposal", 5, { proposal_id: "p1", ops: ["reattempt"] }),
        ev(2, "tms_attempt", 7, { operation_id: "o1", status: "lost", ms: 120, replayed: false }),
        ev(3, "tms_attempt", 7, { operation_id: "o1", status: 200, ms: 90, replayed: true }),
      ],
      ops: [op("o1", "reattempt", "done", 7)],
    });
    const [why] = whyPanels(v);
    expect(why).toMatchObject({
      proposalId: "p1",
      by: "customer",
      understood: { gloss: "Tomorrow evening.", reader: "rules" },
      proposal: "Just to check: Tue 22 Dec, evening. Is that correct?",
      yes: { gloss: "Yes." },
      replayed: true,
    });
    expect(why?.attempts.map((a) => [a.status, a.replayed])).toEqual([
      ["lost", false],
      [200, true],
    ]);
  });

  it("a desk write says who made it, with no customer yes", () => {
    const v = view({ timeline: [ev(1, "desk_write", 7, { proposal_id: "p9", ops: ["reattempt"], by: "ravi@example.com" })], ops: [op("o9", "reattempt", "done", 7, "p9")] });
    const why = whyPanels(v)[0];
    expect(why).toMatchObject({ by: "desk", deskBy: "ravi@example.com", yes: null });
    expect(why?.rule).toContain("The desk booked it");
    expect(why?.rule).not.toContain("customer says yes"); // the desk decided; no read-back was answered
  });

  it("an instruction sent with an opt-out (row 22) was written without a read-back, and says so", () => {
    const v = view({
      thread: [msg(1, "bot", 1), msg(2, "customer", 5, { gloss: "Send it back and stop messaging me.", reader: "rules" })],
      timeline: [ev(1, "opted_out", 5, { with: ["rto"] })],
      ops: [op("o1", "rto", "done", 6, "p5"), op("o2", "opt-out", "done", 6, "p5")],
    });
    const why = whyPanels(v)[0];
    expect(why).toMatchObject({ by: "customer", yes: null, understood: { gloss: "Send it back and stop messaging me." } });
    expect(why?.rule).toContain("same message as an opt-out");
    expect(why?.rule).not.toContain("only after");
  });
});
