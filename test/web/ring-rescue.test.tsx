// Ring Rescue (the calls brief, section 2) on the rendered components: the timers tick from the server's clock and
// freeze when the call ends, each callback becomes a step with its time, every outcome has its words, and Call now
// says why it can't.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { callingHours } from "../../src/core/slots";
import type { CallRow, EventView } from "../../src/core/view";
import { callStep as stepText } from "../../src/web/components/timeline";
import { clock } from "../../src/web/lib/time";
import { CallDetail, CallItem, dueText, lastHeard, statusOf, talkSeconds } from "../../src/web/pages/ring-rescue";

const T0 = Date.parse("2026-12-21T05:00:00Z"); // Monday 10:30 IST
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
let n = 0;
const e = (kind: string, s: number, detail: Record<string, unknown> = {}): EventView => ({ id: ++n, kind, detail: { call_id: "k1", ...detail }, at: at(s) });
const row = (over: Partial<CallRow> = {}): CallRow => ({
  id: "k1",
  conversationId: "c1",
  awb: "DLVS0000AAAA",
  customer: "Asha V.",
  lang: "hi",
  brand: "boAt",
  reason: "CUSTOMER_NOT_REACHABLE",
  status: "queued",
  outcome: null,
  testPerson: false,
  dueAt: at(30),
  reminderAt: null,
  silentSince: at(-3600),
  dialledAt: null,
  answeredAt: null,
  endedAt: null,
  durationS: null,
  keys: [],
  blocked: null,
  canCall: { ok: true, reason: null },
  events: [e("call_queued", 0, { due: at(30) })],
  ...over,
});
const BOOKED = [
  e("call_queued", 0, { due: at(30) }),
  e("call_dialling", 30),
  e("call_ringing", 32),
  e("call_answered", 40),
  e("call_menu", 40),
  e("call_key", 52, { key: "1", meaning: "tomorrow evening" }),
  e("call_readback", 52, { date: "2026-12-22", slot: "evening" }),
  e("call_key", 60, { key: "1", meaning: "confirmed" }),
  e("call_booked", 61, { result: "done", date: "2026-12-22", slot: "evening" }),
  e("call_ended", 78, { outcome: "booked", duration_s: 38 }),
];
const answered = row({ status: "answered", dialledAt: at(30), answeredAt: at(40), events: BOOKED.slice(0, 5) });
const booked = row({ status: "ended", outcome: "booked", dialledAt: at(30), answeredAt: at(40), endedAt: at(78), durationS: 38, keys: ["1", "1"], events: BOOKED });
const detail = (r: CallRow, s: number) => renderToStaticMarkup(<CallDetail r={r} now={T0 + s * 1000} onCallNow={() => {}} onTakeOver={() => {}} />);

describe("the live timers", () => {
  it("the call's mm:ss ticks while connected and freezes when it ends", () => {
    expect(talkSeconds(row(), T0 + 60_000)).toBe(0); // not connected yet
    expect(talkSeconds(answered, T0 + 45_000)).toBe(5);
    expect(talkSeconds(answered, T0 + 50_000)).toBe(10);
    expect(talkSeconds(booked, T0 + 3_600_000)).toBe(38); // Twilio's duration, however late we look
    expect(talkSeconds({ ...booked, durationS: null }, T0 + 3_600_000)).toBe(38); // or answered to ended
    expect([clock(5), clock(38), clock(605), clock(38, false)]).toEqual(["00:05", "00:38", "10:05", "0:38"]);
    expect(detail(answered, 45)).toContain(">00:05<");
    expect(detail(answered, 50)).toContain(">00:10<");
    expect(detail(booked, 3600)).toContain(">00:38<");
  });

  it("the due time counts down; a waiting test person counts down to its reminder; a sandbox customer keeps its time, not dialled", () => {
    expect(dueText(row(), T0)).toEqual({ text: "in 0:30", at: at(30) });
    expect(dueText(row(), T0 + 25_000).text).toBe("in 0:05");
    expect(dueText(row(), T0 + 31_000).text).toBe("Due now");
    expect(dueText(row({ dueAt: at(3 * 3600 + 5) }), T0).text).toBe("in 3:00:05");
    expect(dueText(row({ status: "waiting", testPerson: true, dueAt: null, reminderAt: at(25) }), T0)).toEqual({ text: "Reminder in 0:25", at: at(25) });
    expect(dueText(row({ blocked: "Sandbox: not dialled" }), T0 + 40_000)).toEqual({ text: "Not dialled", at: at(30) });
    expect(dueText(row(), T0 + 31_000, false).text).toBe("Waits for 10:00"); // a real customer outside calling hours
    expect(dueText(row({ testPerson: true }), T0 + 31_000, false).text).toBe("Due now"); // the test person doesn't wait
  });

  it("silent for: since the customer's last message, answer or key, ticking", () => {
    expect(lastHeard(row())).toBe(at(-3600));
    expect(lastHeard(answered)).toBe(at(40));
    expect(lastHeard(booked)).toBe(at(60)); // the last key
    const item = (r: CallRow, s: number) => renderToStaticMarkup(<CallItem r={r} now={T0 + s * 1000} open selected={false} onSelect={() => {}} />);
    expect(item(row(), 0)).toContain("1:00:00");
    expect(item(row(), 5)).toContain("1:00:05");
  });

  it("calling hours: open from 10:00 to 19:00 IST, and when they open next", () => {
    expect(callingHours(new Date(T0))).toEqual({ open: true, next: null });
    expect(callingHours(new Date("2026-12-21T13:30:00Z"))).toEqual({ open: false, next: "2026-12-22T04:30:00.000Z" }); // 19:00 Monday: Tuesday 10:00
    expect(callingHours(new Date("2026-12-21T03:00:00Z"))).toEqual({ open: false, next: "2026-12-21T04:30:00.000Z" }); // 08:30: today 10:00
  });
});

describe("the live events", () => {
  it("each callback is a step, in the brief's words", () => {
    expect(BOOKED.map(stepText)).toEqual(["Queued", "Dialling", "Ringing", "Answered", "Menu played", "Pressed 1: tomorrow evening", "Read back", "Pressed 1: confirmed", "Booked (TMS confirmed)", "Call ended (0:38)"]);
    expect([e("call_test_person", 0, { fast: true }), e("call_test_person", 0, { fast: true, to: "+91 98•••33" })].map(stepText)).toEqual(["Test person added", "Test person added: calls +91 98•••33"]);
  });

  it("a new event shows up as a step with its time, and is read out to a screen reader", () => {
    const before = detail(answered, 45);
    const after = detail({ ...answered, events: BOOKED.slice(0, 7) }, 53);
    expect(before).not.toContain("Pressed 1: tomorrow evening");
    expect(after).toContain("Pressed 1: tomorrow evening");
    expect(after).toMatch(/aria-live="polite"[^>]*>Read back</);
    expect(after).toContain(`dateTime="${at(52)}"`);
  });

  it("the keys pressed show as keypad chips, with what they meant", () => {
    const html = detail(booked, 100);
    expect(html.match(/<kbd[^>]*>1<\/kbd>/g)).toHaveLength(2);
    expect(html).toContain("tomorrow evening");
    expect(html).toContain("confirmed");
  });

  it("the unhappy paths", () => {
    const ended = (outcome: string, extra = {}) => stepText(e("call_ended", 90, { outcome, ...extra }));
    expect(ended("no_answer")).toBe("No answer");
    expect(ended("busy")).toBe("Busy");
    expect(ended("hung_up", { duration_s: 12 })).toBe("Hung up (0:12)");
    expect(ended("failed", { reason: "Twilio 21219" })).toBe("Failed (Twilio 21219)");
    expect(ended("failed")).toBe("Failed");
    expect(stepText(e("call_key", 50, { key: "3", meaning: "needs a person" }))).toBe("Pressed 3: needs a person");
    expect(stepText(e("call_key", 50, { key: "9", meaning: "opted out" }))).toBe("Pressed 9: opted out");
    expect(stepText(e("call_key", 50, { key: null, meaning: "no key" }))).toBe("No key pressed");
    expect(stepText(e("call_key", 50, { key: "5", meaning: "not on the menu" }))).toBe("Pressed 5: not on the menu");
    expect(stepText(e("call_book_failed", 61, { result: "refused" }))).toBe("Booking failed");
    expect(stepText(e("call_saving", 61))).toBe("Saving to the TMS");
    expect(stepText(e("call_cancelled", 20, { reason: "replied" }))).toBe("Not called: the customer replied");
    expect(stepText(e("call_not_dialled", 30))).toBe("Sandbox: not dialled");
    expect(stepText(e("call_now", 10, { by: "Desk 3FA2" }))).toBe("Call now, by Desk 3FA2");
  });
});

describe("every outcome", () => {
  it("has its chip", () => {
    const label = (status: CallRow["status"], outcome: string | null = null) => statusOf(row({ status, outcome })).label;
    expect([label("waiting"), label("queued"), label("dialling"), label("ringing"), label("answered")]).toEqual(["Waiting", "Queued", "Dialling", "Ringing", "On the call"]);
    expect(["booked", "saving", "desk", "opted_out", "no_answer", "busy", "hung_up", "failed", "no_key", "book_failed"].map((o) => label("ended", o))).toEqual([
      "Booked by phone",
      "Saving",
      "Needs a person",
      "Opted out",
      "No answer",
      "Busy",
      "Hung up",
      "Failed",
      "No key pressed",
      "Booking failed",
    ]);
    expect(label("cancelled", "replied")).toBe("Not called");
  });

  it("the detail says what happened next", () => {
    expect(detail(booked, 100)).toContain("Booked by phone");
    expect(detail(row({ status: "ended", outcome: "desk", events: [] }), 100)).toContain("Needs a person: asked for the desk by phone");
    expect(detail(row({ status: "ended", outcome: "no_answer", events: [] }), 100)).toContain("No answer: with the desk");
    expect(detail(row({ status: "ended", outcome: "opted_out", events: [] }), 100)).toContain("Opted out by phone");
  });
});

describe("Call now", () => {
  it("is disabled with its reason, which a screen reader hears with the button", () => {
    const html = detail(row({ blocked: "Sandbox: not dialled", canCall: { ok: false, reason: "Sandbox: not dialled" } }), 40);
    const button = html.match(/<button[^>]*>(?:(?!<\/button>).)*Call now<\/button>/)?.[0] ?? "";
    expect(button).toContain(' disabled=""'); // the attribute, not the disabled: styles in its class
    const described = button.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(described).toBeTruthy();
    expect(html).toContain(`id="${described}"`);
    expect(html).toMatch(new RegExp(`id="${described}"[^>]*>Sandbox: not dialled<`));
  });

  it("is on for a call that can be placed", () => {
    const button = detail(row(), 0).match(/<button[^>]*>(?:(?!<\/button>).)*Call now<\/button>/)?.[0] ?? "";
    expect(button).not.toContain(' disabled=""');
  });
});
