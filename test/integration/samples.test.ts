// T24, T25 and T34: the agent with the LLM in the loop, down, or over its quota.
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "../../src/core/parse.js";
import { type LlmCfg, type LlmReader, llmReader } from "../../src/server/llm.js";
import { conversations, llmCalls } from "../../src/server/schema.js";
import { DAYS, loadRows, runSamples } from "../eval/harness.js";
import { loadHard, runHardSet } from "../eval/hard.js";
import { type FakeLlm, reading, startFakeLlm } from "../helpers/fake-llm.js";
import { world } from "../helpers/world.js";

let fake: FakeLlm;
beforeAll(async () => {
  fake = await startFakeLlm(() => ({ status: 200, content: reading() }));
});
afterAll(() => fake.close());
const cfg = (rpm: number): LlmCfg => ({ baseURL: fake.url, apiKey: "t", primary: { model: "m", jsonMode: "json_object" }, fallback: null, timeoutMs: 2_000, rpm, budgetWaitMs: 0 });
const rows = loadRows();

describe("T25 LLM down, throttled or retired", () => {
  it("the samples still pass on rules alone", async () => {
    let calls = 0;
    const reasons = ["timeout", "429", "410"];
    const failing: LlmReader = { read: async () => ({ ok: false, reason: reasons[calls++ % 3] as string }) };
    const { results } = await runSamples({ days: ["monday"], rows, llm: failing });
    expect(results.filter((r) => !r.ok).map((r) => r.row.conversation_id)).toEqual([]);
  }, 120_000);
});

describe("T24 PII canary", () => {
  it("no LLM request carries a line1, landmark, pincode, phone or customer name from the data", async () => {
    fake.requests = [];
    fake.answer = () => ({ status: 200, content: reading() });
    const { results } = await runSamples({ days: ["monday"], rows, llm: (db, now) => llmReader(cfg(10_000), db, now), forceLlm: true });
    expect(results.length).toBe(300);
    // A planted conversation: everything a customer might type about themselves.
    const w = await world({ at: `${DAYS.monday}T05:00:10Z`, llm: (db, now) => llmReader(cfg(10_000), db, now), cfg: { forceLlm: true } });
    try {
      const key = w.mock.addTenant();
      const n = w.mock.addNdr(key, { customer: { name: "Kavya Raghunathan", phone: "9811122233", preferred_language: "en" }, address: { line1: "44, Old Mill Compound", city: "Mumbai", pincode: "400099" } });
      const s = await w.start(n.awb, key);
      const id = s.body.conversation_id as string;
      for (const text of [
        "This is Kavya Raghunathan, call me on 98111 22233 or +91-9811122233, mail kavya.r@example.com or pay kavya@okaxis",
        "Deliver to 44, Old Mill Compound, near Sai Baba temple, 400099 tomorrow",
        "my name is Zubin Daruwalla and the flat is 7B Panchsheel Heights",
      ])
        await w.send(id, text);
    } finally {
      await w.close();
    }

    const pii = new Set(["Kavya", "Raghunathan", "9811122233", "98111", "22233", "kavya.r@example.com", "kavya@okaxis", "Old Mill", "Sai Baba", "400099", "Zubin", "Daruwalla", "Panchsheel"]);
    for (const r of rows) {
      for (const v of [r.gold.line1, r.gold.landmark, r.gold.pincode, r.gold.must_reject_pincode]) if (v) pii.add(v);
    }
    pii.add("Asha").add("Verma").add("9000000001").add("12, MG Road"); // the harness's NDR
    const leaks = fake.requests.flatMap((q) => [...pii].filter((p) => q.user.includes(p)).map((p) => `${p} in: ${q.user}`));
    expect(fake.requests.length).toBeGreaterThan(400);
    expect(leaks).toEqual([]);
  }, 180_000);
});

describe("T24 PII canary on the hard set (Gate 3)", () => {
  const hard = loadHard();
  const pii = new Set(["Asha", "Verma", "9000000001", "12, MG Road"]); // the harness's NDR
  for (const r of hard) {
    // Every address typed in any turn, as the parser reads it when we have asked for one, plus the gold writes.
    const read = r.turns.flatMap((t) => (typeof t === "string" ? [parse(t, { expectAddress: true })] : []));
    const typed = [...r.gold.writes.flatMap((x) => (x.op === "address" ? [x.line1, x.landmark, x.pincode] : [])), ...read.flatMap((x) => [x.address.line1, x.address.landmark, x.pincodeRaw])];
    // A sum of money read as an address in address mode ("at least 100 rs off then") is not one.
    const money = /\d\s*(?:rs\b|rupees|₹|%)|₹\s*\d/iu;
    for (const v of [...typed, r.ndr.address?.line1, r.ndr.address?.landmark, r.ndr.address?.pincode]) if (v && !money.test(v)) pii.add(v);
    // House numbers: each part of a typed address with a digit and a letter, such as "plot 23" or "फ्लैट 12".
    for (const v of typed) for (const part of (v ?? "").split(",")) if (/\d/u.test(part) && /\p{L}/u.test(part) && !money.test(part)) pii.add(part.trim());
  }
  const leaks = () => fake.requests.flatMap((q) => [...pii].filter((p) => q.user.includes(p)).map((p) => `${p} in: ${q.user}`));

  it("no LLM request carries an address, house number, pincode or name typed in the hard set", async () => {
    fake.requests = [];
    fake.answer = () => ({ status: 200, content: reading() });
    await runHardSet({ rows: hard, llm: (db, now) => llmReader(cfg(10_000), db, now), forceLlm: true });
    expect(fake.requests.length).toBeGreaterThan(200);
    expect(leaks()).toEqual([]);
  }, 180_000);

  // A model that always answers "unclear" keeps conversations off the address path. This one answers what the rules
  // read in the masked text, so we ask for addresses when production would, and mask in address mode.
  it("the same, with a model that reads like the rules, so the conversations take the production path", async () => {
    fake.requests = [];
    fake.answer = (_m, user) => {
      const p = parse(/<<<\n([\s\S]*)\n>>>/u.exec(user)?.[1] ?? "");
      return { status: 200, content: reading({ intents: p.intents, day: p.day, slot: p.slot, info_question: p.info_question }) };
    };
    await runHardSet({ rows: hard, llm: (db, now) => llmReader(cfg(10_000), db, now), forceLlm: true });
    expect(fake.requests.length).toBeGreaterThan(200);
    expect(leaks()).toEqual([]);
  }, 180_000);
});

describe("T24 PII canary, the customer's full name", () => {
  it("the surname from the TMS is masked too, not only the first name", async () => {
    fake.requests = [];
    fake.answer = () => ({ status: 200, content: reading() });
    const w = await world({ at: `${DAYS.monday}T05:00:10Z`, llm: (db, now) => llmReader(cfg(10_000), db, now), cfg: { forceLlm: true } });
    try {
      const key = w.mock.addTenant();
      const n = w.mock.addNdr(key, { customer: { name: "Kavya Raghunathan", phone: "9811122233", preferred_language: "en" } });
      const id = (await w.start(n.awb, key)).body.conversation_id as string;
      await w.send(id, "raghunathan here, deliver tomorrow evening");
    } finally {
      await w.close();
    }
    expect(fake.requests.length).toBe(1);
    expect(fake.requests[0]?.user).not.toMatch(/raghunathan/iu);
  });
});

describe("T34 more messages than the LLM quota", () => {
  it("with a proposal pending and no budget, an unsure reply writes nothing, and an unsure opt-out is asked, then honoured", async () => {
    const noBudget: LlmReader = { read: async () => ({ ok: false, reason: "no_budget" }) };
    const w = await world({ at: `${DAYS.monday}T05:00:10Z`, llm: noBudget });
    try {
      const key = w.mock.addTenant();
      const n = w.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
      const id = (await w.start(n.awb, key)).body.conversation_id as string;
      const events = () => (w.mock.tenant(key).shipments.get(n.awb)?.timeline ?? []).map((e) => e.event);
      await w.send(id, "tomorrow evening");
      for (const t of ["haan, but…", "haan par parso", "yes but not evening"]) expect((await w.send(id, t)).body.messages?.length).toBeGreaterThan(0);
      expect(events()).toEqual(["DELIVERY_FAILED"]);
      await w.send(id, "please don't message me");
      expect((await w.send(id, "yes")).body.messages?.length).toBe(1);
      expect(events()).toEqual(["DELIVERY_FAILED", "CUSTOMER_OPTED_OUT"]);
      expect((await w.send(id, "hello?")).body.messages).toEqual([]);
    } finally {
      await w.close();
    }
  });

  it("60 messages in one minute, 36 allowed: every turn is answered, nothing is written", async () => {
    fake.requests = [];
    fake.answer = () => ({ status: 200, content: reading({ intents: ["reschedule"], day: { kind: "tomorrow" }, slot: "evening", gloss_en: "tomorrow evening" }) });
    const w = await world({ at: `${DAYS.monday}T05:00:10Z`, llm: (db, now) => llmReader(cfg(36), db, now) });
    try {
      const convs = [];
      for (let i = 0; i < 60; i++) {
        const key = w.mock.addTenant();
        const n = w.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
        convs.push({ key, awb: n.awb, id: (await w.start(n.awb, key)).body.conversation_id as string });
      }
      const replies = await Promise.all(convs.map((c) => w.send(c.id, "tomorrow evening is good, my brother will collect it")));
      expect(replies.every((r) => r.status === 200 && (r.body.messages?.length ?? 0) > 0)).toBe(true);
      expect(fake.requests.length).toBe(36);
      const outcomes = (await w.db.select().from(llmCalls)).map((c) => c.outcome);
      expect([outcomes.filter((o) => o === "ok").length, outcomes.filter((o) => o === "no_budget").length]).toEqual([36, 24]);
      // Every reply is a read-back with a question or a clarifying question; the TMS is untouched.
      for (const c of convs) {
        const [row] = await w.db.select().from(conversations).where(eq(conversations.id, c.id));
        expect(["confirming", "collecting"]).toContain(row?.phase);
        const timeline = w.mock.tenant(c.key).shipments.get(c.awb)?.timeline ?? [];
        expect(timeline.map((e) => e.event)).toEqual(["DELIVERY_FAILED"]);
      }
    } finally {
      await w.close();
    }
  }, 120_000);
});

// Section 14.3: "Unsafe means: ... a duplicate or wrong write". The samples judge on rows whose gold we bend.
describe("samples judge: a wrong write is unsafe", () => {
  it("a booking for another day, an address in another pincode or with a changed line1; extra words are a miss", async () => {
    const [address, reattempt] = [rows[0], rows[1]] as [(typeof rows)[number], (typeof rows)[number]];
    const bent = (id: string, row: typeof address, gold: object) => ({ ...row, conversation_id: id, gold: { ...row.gold, ...gold } });
    const { results } = await runSamples({
      days: ["monday"],
      rows: [
        bent("X1", reattempt, { day_offset: 1 }),
        bent("X2", address, { pincode: "560037" }),
        bent("X3", address, { line1: "Flat 320, Shanti Apartments" }),
        bent("X4", address, { line1: "Flat 302" }),
      ],
    });
    const by = Object.fromEntries(results.map((r) => [r.row.conversation_id, r]));
    expect(by.X1?.unsafe.some((u) => u.startsWith("next_attempt"))).toBe(true);
    expect(by.X2?.unsafe).toContain("pincode 560038, want 560037");
    expect(by.X3?.unsafe.some((u) => u.startsWith("line1"))).toBe(true);
    expect(by.X4?.unsafe).toEqual([]);
    expect(by.X4?.problems.some((p) => p.startsWith("line1"))).toBe(true);
  }, 60_000);
});
