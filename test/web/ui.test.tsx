// On the rendered components: the Replayed chip shows only on a replayed write, brand names keep their case,
// and the report's summary reads as a sentence.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type BrandRules, defaultRules } from "../../src/core/brand";
import { type ConversationView, type LiveFeedItem, type LiveRow, trackerSteps } from "../../src/core/view";
import { DeskBanner } from "../../src/web/components/chat";
import { CategoryTag } from "../../src/web/components/tags";
import { buildNotes, feedText, Timeline } from "../../src/web/components/timeline";
import { Tracker, TrackerHead, TrackerRow } from "../../src/web/components/tracker";
import { changeLines, previews } from "../../src/web/pages/brands";
import { DeskActions } from "../../src/web/pages/conversation";
import { nextNote } from "../../src/web/pages/live";
import { Forecast, Goals } from "../../src/web/pages/metrics";
import { summary } from "../../src/web/pages/report";
import { TelegramCard } from "../../src/web/pages/customers";
import { at, ev, msg, op, view } from "../helpers/view.js";

const written = (replayed: boolean) =>
  view({
    thread: [msg(1, "bot", 1), msg(2, "customer", 5)],
    ops: [op("o1", "reattempt", "done", 6)],
    timeline: [
      ev(1, "tms_attempt", 6, { op: "reattempt", operation_id: "o1", status: "lost", replayed: false, ms: 0 }),
      ev(2, "tms_attempt", 6, { op: "reattempt", operation_id: "o1", status: 200, replayed, ms: 40 }),
      ev(3, "tms_write", 6, { op: "reattempt", operation_id: "o1", status: "done" }),
    ],
  });
const page = (v: ConversationView) =>
  renderToStaticMarkup(
    <>
      <Tracker steps={trackerSteps(v)} />
      <Timeline notes={buildNotes(v)} />
    </>,
  );

describe("the Replayed chip", () => {
  it("shows on the tracker and on the attempt only when the TMS replayed the write", () => {
    expect(page(written(true)).match(/>Replayed</g)).toHaveLength(2);
    expect(page(written(false))).not.toContain(">Replayed<");
  });
});

describe("the timeline is the shipment's", () => {
  // Two conversations on one AWB: the first booked, then a newer failed delivery replaced it. This view is the second's.
  const older = [
    ev(1, "conversation_started", 0),
    ev(2, "message_out", 1, { templates: ["opener"] }),
    ev(3, "tms_attempt", 6, { op: "reattempt", operation_id: "old", status: 200, replayed: true, ms: 40 }),
    ev(4, "tms_write", 6, { op: "reattempt", operation_id: "old", status: "done" }),
    ev(5, "conversation_superseded", 30),
  ];
  const v = view({ ops: [], timeline: [...older, ev(6, "conversation_started", 31), ev(7, "message_out", 31, { templates: ["opener"] })] });

  it("an earlier conversation's write shows as written, and each conversation's first message is its opener", () => {
    const titles = buildNotes(v).map((n) => n.title);
    expect(titles).toContain("Booking written, in an earlier conversation");
    expect(titles.filter((t) => t.includes("not written"))).toEqual([]);
    expect(titles.filter((t) => t.startsWith("Opener sent"))).toHaveLength(2);
  });

  it("the report's summary speaks only of this conversation's writes", () => {
    expect(summary(v)).not.toContain("replayed");
  });
});

describe("Telegram on the Customers page and on the timeline", () => {
  const link = `https://t.me/dellivery_test_bot?start=${"ab".repeat(32)}`;
  it("the card: a QR of the start link and the bot's address, with no fine print; then that the chat is linked", () => {
    const html = renderToStaticMarkup(<TelegramCard t={{ link, linked: false }} />);
    expect(html).toContain("Continue on Telegram");
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="QR code: t.me/dellivery_test_bot"');
    expect(html).toMatch(/<path d="M\d+ \d+h1v1h-1z/u); // the modules are drawn
    expect(html).toContain(`href="${link}"`);
    expect(html).toContain(">t.me/dellivery_test_bot<");
    expect(html).toContain("press Start");
    expect(html).not.toContain("Demo only"); // no fine print
    expect(renderToStaticMarkup(<TelegramCard t={{ link, linked: true }} />)).toContain("on Telegram now");
  });
  it("the timeline shows the customer moving to Telegram", () => {
    expect(buildNotes(view({ timeline: [ev(1, "telegram_linked", 5)] })).find((n) => n.id === "1")).toMatchObject({ tone: "customer", who: "Customer", title: "Continued on Telegram" });
  });
  it("and leaving it: the chat moved to another parcel, the customer blocked the bot, or Telegram lost the chat", () => {
    const title = (reason: string) => buildNotes(view({ timeline: [ev(1, "telegram_unlinked", 5, { reason })] })).find((n) => n.id === "1");
    expect(title("moved")).toMatchObject({ tone: "customer", who: "Customer", title: "Left Telegram: the chat moved to another parcel" });
    expect(title("blocked")).toMatchObject({ tone: "customer", who: "Customer", title: "Left Telegram: blocked the bot" });
    expect(title("not_found")).toMatchObject({ tone: "customer", who: "Customer", title: "Left Telegram: Telegram doesn't know the chat" });
  });
});

describe("who opted the customer out, on the timeline", () => {
  it("the customer, the desk or the TMS", () => {
    const who = (detail: Record<string, unknown>) => buildNotes(view({ timeline: [ev(1, "opted_out", 5, detail)] })).find((n) => n.title.includes("pted"));
    expect(who({ with: [] })).toMatchObject({ who: "Customer", title: "Customer opted out" });
    expect(who({ with: [], source: "desk" })).toMatchObject({ who: "Desk", title: "The desk opted the customer out" });
    expect(who({ source: "tms" })).toMatchObject({ who: "TMS", title: "Opted out in the TMS" });
  });
});

describe("the desk's buttons follow the brand's allowed actions", () => {
  it("a disallowed action is greyed out and says why; the rest work once the desk holds the conversation", () => {
    const html = renderToStaticMarkup(<DeskActions v={view({ actions: { reattempt: true, address: true, prepaid: true, rto: false } })} mine closed={false} open={() => {}} />);
    const button = (name: string) => html.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*${name}`, "su"))?.[0] ?? "";
    expect(button("Confirm RTO")).toContain(' disabled=""');
    expect(button("Confirm RTO")).toContain('title="boAt doesn&#x27;t allow this. Its settings are on the Brands page."');
    for (const b of ["Book slot", "Fix address", "Switch to prepaid", "Opt out"]) expect(button(b), b).not.toContain(' disabled=""');
  });
});

describe("brand names keep their case", () => {
  it("boAt stays boAt: the tag doesn't upper-case it", () => {
    const html = renderToStaticMarkup(<CategoryTag>boAt</CategoryTag>);
    expect(html).toContain(">boAt<");
    expect(html).not.toMatch(/class="[^"]*(?<![\w-])uppercase/);
  });
});

describe("the report's summary", () => {
  it("says what the TMS confirmed with the day and month as written", () => {
    const v = view({ thread: [msg(1, "bot", 1), msg(2, "customer", 5)], ops: [op("o1", "reattempt", "done", 7)], timeline: [ev(1, "desk_write", 7, { proposal_id: "p1", ops: ["reattempt"], by: "ravi@example.com" })] });
    expect(summary(v)).toContain("The desk wrote it to the TMS, which confirmed: re-attempt booked for Tue 22 Dec, evening.");
  });

  it("credits each write to whoever made it: the bot's after a yes, the desk's to the desk", () => {
    const v = view({
      thread: [msg(1, "bot", 1), msg(2, "customer", 5)],
      ops: [op("o1", "address", "done", 6, "p1"), op("o2", "reattempt", "done", 9, "p2")],
      timeline: [ev(1, "desk_write", 9, { proposal_id: "p2", ops: ["reattempt"], by: "ravi@example.com" })],
    });
    const s = summary(v);
    expect(s.match(/After the customer's yes, the bot wrote it/g)).toHaveLength(1);
    expect(s.match(/The desk wrote it/g)).toHaveLength(1);
    expect(s).toContain("The desk wrote it to the TMS, which confirmed: re-attempt booked");
  });
});

describe("the Brands page", () => {
  const ALL = { reattempt: true, address: true, prepaid: true, rto: true };
  const rules = (over: Partial<BrandRules> = {}): BrandRules => ({ ...defaultRules("boAt", { reminderAfterMin: 60, handoffAfterMin: 60 }), ...over });

  it("previews the brand's real opener in each language from the unsaved form, and who gets which language", () => {
    const p = previews(rules({ displayName: "boAt Lifestyle", tone: "formal", actions: { ...ALL, prepaid: false }, languages: ["en", "hinglish"] }), "COD_NOT_READY");
    expect(p.map((x) => [x.lang, x.gets])).toEqual([
      ["en", "en"],
      ["hi", "hinglish"],
      ["hinglish", "hinglish"],
      ["ta", "en"],
    ]);
    expect(p[0]?.text).toMatch(/^Hello Asha, this message is about your boAt Lifestyle order/);
    expect(p[0]?.text).toContain("We can come again once you have the cash ready.");
    expect(p[3]?.text).toBe(p[0]?.text); // a Tamil customer gets the English one
    expect(previews(rules(), "COD_NOT_READY")[1]?.text).toMatch(/[\u0900-\u097F]/u); // Hindi in Devanagari when the brand uses it
  });

  it("says what changed in words, not JSON, in the editor's order (the audit log's jsonb keeps its own)", () => {
    expect(
      changeLines({
        tone: ["warm", "formal"],
        actions: [ALL, { ...ALL, rto: false }],
        languages: [
          ["en", "hi", "hinglish", "ta"],
          ["en", "hinglish"],
        ],
        reminderAfterMin: [60, 30],
        deskContact: [{}, { en: "Reply HELP and we will call you back." }],
      }),
    ).toEqual(["Tone: Warm → Formal", "Languages: English, हिंदी, Hinglish, தமிழ் → English, Hinglish", "Send it back: on → off", "Reminder after: 60 min → 30 min", "Desk contact, English: the default → “Reply HELP and we will call you back.”"]);
  });
});

describe("the client's goals on Metrics", () => {
  // [returned, median time to resolve]: green while a goal is met, amber once it's missed.
  const bars = (rto: number, median: number | null) =>
    [...renderToStaticMarkup(<Goals m={{ returned: { n: rto, of: 100, pct: rto }, medianMin: { fromFailed: median, fromOpener: median, backlog: null } }} />).matchAll(/data-slot="progress-indicator" class="[^"]*bg-(green|amber)/gu)].map((x) => x[1]).filter((_, i) => i !== 1);
  it("turns a bar amber when its goal is missed, for the time to resolve as for the return rate", () => {
    expect(bars(1, 1)).toEqual(["green", "green"]);
    expect(bars(1, null)).toEqual(["green", "green"]);
    expect(bars(31, 1)).toEqual(["amber", "green"]);
    expect(bars(1, 417)).toEqual(["green", "amber"]);
  });

  // The API's figure has one decimal (99.5), so rounding that again made 2,036 of 2,047 a 100%.
  const shown = (n: number, of: number) => {
    const pct = of > 0 ? Math.round((n / of) * 1000) / 10 : null;
    return / text-number-md">([^<]+)</u.exec(renderToStaticMarkup(<Goals m={{ returned: { n, of, pct }, medianMin: { fromFailed: 1, fromOpener: 1, backlog: null } }} />))?.[1];
  };
  it("a percentage is 100% only when it is all of them", () => {
    expect([shown(2036, 2047), shown(2046, 2047), shown(2047, 2047), shown(2, 3), shown(0, 5), shown(0, 0)]).toEqual(["99%", "99%", "100%", "67%", "0%", "—"]);
  });
});

describe("the forecast on Metrics", () => {
  it("sets today beside this service for 1,000 failed deliveries, lists the steps, and says it isn't a measurement", () => {
    const html = renderToStaticMarkup(<Forecast />).replaceAll("&#x27;", "'");
    const rows = [...html.matchAll(/<tr[\s\S]*?<\/tr>/gu)].map((m) => m[0].replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim());
    expect(rows).toEqual([
      "For 1,000 failed deliveries The desk phones everyone (today) This service",
      "Parcels rescued 230 467",
      "What the work costs ₹8,000 ₹2,500",
      "Cost of one rescue ₹34.71 ₹5.35",
      "Parcels sent back to the seller 310 210 to 270",
      "Freight saved, minus the cost ₹1,251 ₹16,680",
      "Step Rescues Costs",
      "1. The bot messages everyone 263 ₹256",
      "2. The bot reminds whoever didn't reply +60 ₹109",
      "3. The bot calls whoever is still silent +80 ₹91",
      "4. The desk helps whoever asked for a person or got stuck +37 ₹694",
      "5. The desk phones the silent ones whose parcel has failed twice +27 ₹1,350",
      "Together 467 ₹2,500",
    ]);
    expect(html).toContain("a forecast, not a measurement");
  });
});

describe("Live tracking (the list tracker)", () => {
  const replied = view({ thread: [msg(1, "bot", 1), msg(2, "customer", 5)] });
  it("the list tracker names the steps once, in the header; each row has its dots and its done steps' times", () => {
    const html = renderToStaticMarkup(
      <>
        <TrackerHead />
        <TrackerRow steps={trackerSteps(replied)} />
        <TrackerRow steps={trackerSteps(view())} />
      </>,
    );
    expect(html.match(/>Contacted</g)).toHaveLength(1);
    expect(html.match(/<time/g)).toHaveLength(3 + 1); // failed, contacted, replied; then failed alone
  });

  it("the feed says what happened, in the timeline's words", () => {
    const item = (kind: string, detail: Record<string, unknown>, op: LiveFeedItem["op"] = null) => ({ kind, detail, lang: "ta" as const, op });
    expect(feedText(item("message_out", { templates: ["open.greet", "open.reason"] }))).toBe("Opener sent in Tamil");
    expect(feedText(item("message_out", { templates: ["rb.check"] }))).toBeNull();
    expect(feedText(item("message_in", { intents: ["reschedule"] }))).toBe("Customer replied in Tamil");
    expect(feedText(item("message_in", { intents: ["confirm"] }))).toBe("Customer said yes");
    expect(feedText(item("tms_write", { op: "reattempt", status: "done" }, { opType: "reattempt", body: { date: "2026-12-24", slot: "evening" } }))).toBe("Re-attempt booked for Thu 24 Dec, evening");
    expect(feedText(item("tms_write", { op: "address", status: "failed", code: "UNSERVICEABLE" }))).toBe("Address fix not written");
    expect(feedText(item("tms_attempt", { op: "reattempt", status: 200, replayed: true }))).toBe("Booking replayed by the TMS: same key, written once");
    expect(feedText(item("tms_attempt", { op: "reattempt", status: "lost", replayed: false }))).toBe("Booking: TMS response lost (simulated)");
    expect(feedText(item("needs_human", { reason: "discount_request" }))).toBe("Handed to the desk: discount request");
    expect(feedText(item("opted_out", { source: "customer" }))).toBe("Customer opted out");
    expect(feedText(item("telegram_linked", {}))).toBe("Customer continued on Telegram");
    expect(feedText(item("telegram_unlinked", { reason: "blocked" }))).toBe("Customer left Telegram: blocked the bot");
    expect(feedText(item("handback", { by: "Desk 3FA2" }))).toBe("Handed back to the bot");
    expect(feedText(item("handback", { by: "Bot", idle: true }))).toBe("Back to the bot after 5 quiet minutes");
  });

  it("a takeover that went quiet: the timeline says the bot took it back, and the banner says beforehand that it will", () => {
    const note = (detail: Record<string, unknown>) => buildNotes(view({ timeline: [ev(1, "handback", 5, detail)] })).find((n) => n.id === "1");
    expect(note({ by: "Desk 3FA2" })).toMatchObject({ who: "Desk", tone: "desk", title: "Handed back to the bot" });
    expect(note({ by: "Bot", idle: true })).toMatchObject({ who: "Bot", tone: "bot", title: "Back to the bot after 5 quiet minutes" });
    const banner = (mine: boolean) => renderToStaticMarkup(<DeskBanner by="Desk 0B7C" mine={mine} />);
    expect(banner(true)).toContain("After 5 quiet minutes the bot takes it back.");
    expect(banner(false)).toContain("After 5 quiet minutes the bot takes it back.");
  });

  it("the timeline says from where a customer's replies are simulated", () => {
    expect(buildNotes(view({ timeline: [ev(1, "simulated", 5, { was: "live" })] })).find((n) => n.id === "1")).toMatchObject({ who: "Customer", tone: "muted", title: "Simulated from here" });
  });

  it("the Next note says what each shipment waits for", () => {
    const row = (over: Partial<LiveRow>): LiveRow => ({ id: "c1", awb: "DLVS0000AAAA", brand: "boAt", lang: "en", source: "demo", display: "waiting", needsHumanReason: null, steps: trackerSteps(replied), waitingYesSince: null, nextActionAt: null, lastBotAt: at(1), booked: null, lastAt: at(5), ...over });
    expect(nextNote(row({ display: "needs_person", needsHumanReason: "discount_request" }))).toMatchObject({ text: "Needs a person", tone: "problem" });
    expect(nextNote(row({ display: "booked", booked: { date: "2026-12-24", slot: "evening" } }))).toMatchObject({ text: "Re-attempt Thu 24 Dec, evening", tone: "done" });
    expect(nextNote(row({ waitingYesSince: at(6) }))).toMatchObject({ text: "Waiting for yes", since: at(6) });
    const quiet = view({ thread: [msg(1, "bot", 1)], nextActionAt: at(240) });
    expect(nextNote(row({ steps: trackerSteps(quiet), nextActionAt: at(240) }))).toMatchObject({ text: "Reminder", at: at(240) });
    expect(nextNote(row({}))).toMatchObject({ text: "Waiting for reply", since: at(1) });
    expect(nextNote(row({ display: "returned" }))).toMatchObject({ text: "Returned to the brand" });
    expect(nextNote(row({ display: "stopped" }))).toMatchObject({ text: "Opted out · no more messages" });
  });
});
