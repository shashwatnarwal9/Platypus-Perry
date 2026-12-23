import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hash } from "../../src/server/crypto.js";
import type { Db } from "../../src/server/db.js";
import { decide, execute, type LedgerDeps, type Proposal } from "../../src/server/ledger.js";
import { conversations, tenants, timelineEvents, tmsOperations } from "../../src/server/schema.js";
import { tmsClient } from "../../src/server/tms.js";
import { REAL_POSTGRES, testDb } from "../helpers/db.js";
import { type MockTms, startMockTms } from "../mock-tms/server.js";

let clock = Date.parse("2026-12-21T05:00:10Z"); // Monday 10:30 IST
const now = () => new Date(clock);
const sleep = async (ms: number) => {
  clock += ms;
};
const TUESDAY = "2026-12-22";

let t: Awaited<ReturnType<typeof testDb>>;
let mock: MockTms;
let key = "";
let tenantId = "";
beforeAll(async () => {
  t = await testDb();
  mock = await startMockTms({ now, ndrs: 120 });
});
afterAll(async () => {
  await mock.close();
  await t.close();
});
beforeEach(async () => {
  clock = Date.parse("2026-12-21T05:00:10Z");
  key = mock.addTenant();
  mock.fail = { reads: 0, writes: 0, writeMode: "500" };
  const [row] = await t.db.insert(tenants).values({ kind: "eval", keyHash: hash("tms-key", key), keyEnc: "-", keyLast4: key.slice(-4) }).returning();
  tenantId = row?.id as string;
});

// Attempts time out in real time, so a busy machine could cut one that isn't meant to hang and add an attempt (seen
// under load): the client's own 5 s, and 1 s only where the TMS is made to hang.
const client = (db: Db = t.db, attemptTimeoutMs = 5_000) => tmsClient({ baseUrl: mock.url, apiKey: key, keyHash: hash("tms-key", key), db, now, sleep, attemptTimeoutMs });
const deps = (db: Db = t.db, attemptTimeoutMs?: number): LedgerDeps => ({ db, tms: client(db, attemptTimeoutMs), tenantId, now });
const awb = (i: number) => mock.tenant(key).ndrs[i]?.awb as string;
const tmsEvents = (a: string, event: string) => mock.tenant(key).shipments.get(a)?.timeline.filter((e) => e.event === event) ?? [];
const opsOf = (proposalId: string) => t.db.select().from(tmsOperations).where(eq(tmsOperations.proposalId, proposalId));
const reattempt = (slot: string, date = TUESDAY): Proposal["ops"][number] => ({ op: "reattempt", body: { date, slot, note: "test" } });

// A conversation with a pending proposal, as the agent leaves it after asking "shall I book ...?".
async function propose(a: string, ops: Proposal["ops"], conversationId?: string) {
  const proposal: Proposal = { id: randomUUID(), ops };
  if (conversationId) {
    await t.db.update(conversations).set({ pendingProposal: proposal }).where(eq(conversations.id, conversationId));
    return { conversationId, proposalId: proposal.id };
  }
  const [row] = await t.db.insert(conversations).values({ tenantId, awb: a, source: "eval", pendingProposal: proposal }).returning();
  return { conversationId: row?.id as string, proposalId: proposal.id };
}
async function confirmed(a: string, ops: Proposal["ops"]) {
  const p = await propose(a, ops);
  const d = await decide(deps(), p.conversationId, p.proposalId, 0);
  if (!d.ok) throw new Error(`decide refused: ${d.reason}`);
  return { ...p, operations: d.operations };
}

describe("write ledger (section 8)", () => {
  for (const [i, mode, words] of [[1, "500", "returns 500"], [2, "hang", "hangs"], [3, "drop", "drops the connection"]] as const) {
    it(`T0${i + 1}: a write commits, then ${words}: exactly one event`, async () => {
      const a = awb(i);
      const { proposalId } = await confirmed(a, [reattempt("evening")]);
      mock.fail = { reads: 0, writes: 1, writeMode: mode };
      expect((await execute(deps(t.db, mode === "hang" ? 1_000 : undefined), proposalId)).outcome).toBe("done");
      expect(tmsEvents(a, "REATTEMPT_SCHEDULED")).toHaveLength(1);
      expect(await opsOf(proposalId)).toMatchObject([{ status: "done", attempts: 2 }]);
    });
  }

  it("T05: every retry fails but the write had landed: reconciled, one event", async () => {
    const a = awb(4);
    const { proposalId } = await confirmed(a, [reattempt("evening")]);
    mock.fail = { reads: 0, writes: 99, writeMode: "500" };
    expect((await execute(deps(), proposalId)).outcome).toBe("done");
    expect(await opsOf(proposalId)).toMatchObject([{ status: "reconciled" }]);
    expect(tmsEvents(a, "REATTEMPT_SCHEDULED")).toHaveLength(1);
  });

  it("T09: evening, then morning, then evening again: the TMS ends on evening", async () => {
    const a = awb(5);
    let conversationId: string | undefined;
    for (const slot of ["evening", "morning", "evening"]) {
      const p = await propose(a, [reattempt(slot)], conversationId);
      conversationId = p.conversationId;
      expect((await decide(deps(), p.conversationId, p.proposalId, 0)).ok).toBe(true);
      expect((await execute(deps(), p.proposalId)).outcome).toBe("done");
    }
    expect(mock.tenant(key).shipments.get(a)?.next_attempt).toEqual({ date: TUESDAY, slot: "evening" });
    expect(tmsEvents(a, "REATTEMPT_SCHEDULED")).toHaveLength(3);
  });

  it("T10: a replayed body with the wrong slot is caught by the verify step", async () => {
    const a = awb(6);
    const { proposalId, operations } = await confirmed(a, [reattempt("morning")]);
    await client().write(a, "reattempt", { date: TUESDAY, slot: "evening", note: "collision" }, operations[0]?.idempotencyKey as string);
    expect((await execute(deps(), proposalId)).outcome).toBe("failed");
    expect(await opsOf(proposalId)).toMatchObject([{ status: "failed", error: "MISMATCH" }]);
    const alerts = await t.db.select().from(timelineEvents).where(eq(timelineEvents.kind, "tms_mismatch"));
    expect(alerts.map((e) => e.awb)).toContain(a);
  });

  it("T10: a replayed body for another AWB is caught by the verify step", async () => {
    const [a, other] = [awb(7), awb(8)];
    const { proposalId, operations } = await confirmed(a, [{ op: "rto", body: { reason: "customer refused" } }]);
    await client().write(other, "rto", { reason: "collision" }, operations[0]?.idempotencyKey as string);
    expect((await execute(deps(), proposalId)).outcome).toBe("failed");
    expect(mock.tenant(key).shipments.get(a)?.status).toBe("NDR");
  });

  it(`T11: two yeses in parallel make one operation${REAL_POSTGRES ? "" : " (PGlite: serialised, run with TEST_DATABASE_URL for real locks)"}`, async () => {
    const a = awb(9);
    const p = await propose(a, [reattempt("afternoon")]);
    const both = await Promise.all([decide(deps(), p.conversationId, p.proposalId, 0), decide(deps(t.second()), p.conversationId, p.proposalId, 0)]);
    expect(both.map((d) => d.ok)).toEqual([true, true]);
    expect(await opsOf(p.proposalId)).toHaveLength(1);
    await Promise.all([execute(deps(), p.proposalId), execute(deps(t.second()), p.proposalId)]);
    expect(tmsEvents(a, "REATTEMPT_SCHEDULED")).toHaveLength(1);
  });

  // The due job (runDue in engine.ts) finishes a pending row with this same execute() and its stored key.
  it("T12: the process dies after the POST and before saving: the next run leaves one event", async () => {
    const a = awb(10);
    const { proposalId, operations } = await confirmed(a, [reattempt("evening")]);
    const op = operations[0];
    await client().write(a, "reattempt", op?.body as object, op?.idempotencyKey as string); // the POST before the crash
    clock += 61_000;
    expect((await execute(deps(), proposalId, { priority: "background" })).outcome).toBe("done");
    expect(await opsOf(proposalId)).toMatchObject([{ status: "done" }]);
    expect(tmsEvents(a, "REATTEMPT_SCHEDULED")).toHaveLength(1);
  });

  it("sends in section 8 order: address before re-attempt", async () => {
    const a = awb(11);
    const { proposalId } = await confirmed(a, [reattempt("evening"), { op: "address", body: { line1: "12 AB Road", landmark: "near the temple", pincode: "560038" } }]);
    expect((await execute(deps(), proposalId)).outcome).toBe("done");
    expect(mock.tenant(key).shipments.get(a)?.timeline.map((e) => e.event)).toEqual(["DELIVERY_FAILED", "ADDRESS_UPDATED", "REATTEMPT_SCHEDULED"]);
  });

  it("skips a write the shipment already shows: no second payment link", async () => {
    const a = awb(12);
    const first = await confirmed(a, [{ op: "payment-mode", body: { mode: "prepaid" } }]);
    await execute(deps(), first.proposalId);
    const second = await confirmed(a, [{ op: "payment-mode", body: { mode: "prepaid" } }]);
    expect((await execute(deps(), second.proposalId)).outcome).toBe("done");
    expect(await opsOf(second.proposalId)).toMatchObject([{ status: "noop" }]);
    expect(tmsEvents(a, "PAYMENT_LINK_SENT")).toHaveLength(1);
  });

  it("refuses to decide: no longer pending, desk took over, slot over at confirmation", async () => {
    const a = awb(13);
    const p = await propose(a, [reattempt("evening", "2026-12-21")]);
    expect(await decide(deps(), p.conversationId, randomUUID(), 0)).toMatchObject({ ok: false, reason: "not_pending" });
    expect(await decide(deps(), p.conversationId, p.proposalId, 1)).toMatchObject({ ok: false, reason: "control_moved" });
    clock = Date.parse("2026-12-21T11:30:00Z"); // 17:00 IST: last call for today's evening
    expect(await decide(deps(), p.conversationId, p.proposalId, 0)).toMatchObject({ ok: false, reason: "SLOT_OVER" });
    expect(await opsOf(p.proposalId)).toHaveLength(0);
  });
  it("an opt-out goes through whoever is in control (section 9.1 step 8): a stale control version doesn't stop it", async () => {
    const a = awb(19);
    const p = await propose(a, [{ op: "opt-out", body: {} }]);
    expect(await decide(deps(), p.conversationId, p.proposalId, 1)).toMatchObject({ ok: true });
    const withInstruction = await propose(awb(20), [{ op: "rto", body: { reason: "CUSTOMER_REFUSED" } }, { op: "opt-out", body: {} }]);
    expect(await decide(deps(), withInstruction.conversationId, withInstruction.proposalId, 1)).toMatchObject({ ok: false, reason: "control_moved" });
  });
  it("a newer decision supersedes an older one still pending on the same AWB: the TMS ends on the newer", async () => {
    const a = awb(14);
    const first = await propose(a, [reattempt("evening")]);
    await decide(deps(), first.conversationId, first.proposalId, 0);
    mock.fail = { reads: 99, writes: 0, writeMode: "500", unwritten: 99 }; // nothing lands, and no GET can tell
    expect((await execute(deps(), first.proposalId)).outcome).toBe("pending");
    mock.fail = { reads: 0, writes: 0, writeMode: "500" };
    const second = await propose(a, [reattempt("morning")], first.conversationId);
    await decide(deps(), second.conversationId, second.proposalId, 0);
    expect((await execute(deps(), second.proposalId)).outcome).toBe("done");
    expect(await opsOf(first.proposalId)).toMatchObject([{ status: "superseded" }]); // so the due job never picks it up
    expect(mock.tenant(key).shipments.get(a)?.next_attempt).toEqual({ date: TUESDAY, slot: "morning" });
    expect(tmsEvents(a, "REATTEMPT_SCHEDULED")).toHaveLength(1);
  });

  it("row 22: the opt-out goes out even when the instruction before it is refused", async () => {
    const a = awb(15);
    const { proposalId } = await confirmed(a, [{ op: "address", body: { line1: "B-17", landmark: null, pincode: "400021" } }, { op: "opt-out", body: {} }]);
    const r = await execute(deps(), proposalId);
    expect(r.ops).toEqual([{ op: "address", status: "failed", code: "BAD_ADDRESS" }, { op: "opt-out", status: "done", code: null }]);
    expect(mock.tenant(key).shipments.get(a)?.opted_out).toBe(true);
  });

  it("row 22: the opt-out goes out even while the instruction before it is still pending", async () => {
    const a = awb(16);
    const { proposalId } = await confirmed(a, [reattempt("evening"), { op: "opt-out", body: {} }]);
    mock.fail = { reads: 1, writes: 0, writeMode: "500", unwritten: 5 }; // all 5 re-attempt tries fail unwritten
    const r = await execute(deps(), proposalId);
    expect(r).toEqual({ outcome: "pending", ops: [{ op: "reattempt", status: "pending", code: null }, { op: "opt-out", status: "done", code: null }] });
    expect(mock.tenant(key).shipments.get(a)?.opted_out).toBe(true);
  });

  it("deciding an opt-out leaves the conversation opted out", async () => {
    const a = awb(17);
    const p = await propose(a, [{ op: "opt-out", body: {} }]);
    await t.db.update(conversations).set({ phase: "opted_out" }).where(eq(conversations.id, p.conversationId));
    expect((await decide(deps(), p.conversationId, p.proposalId, 0)).ok).toBe(true);
    const [c] = await t.db.select().from(conversations).where(eq(conversations.id, p.conversationId));
    expect(c?.phase).toBe("opted_out");
  });

  it("one turn deadline covers the write, its retries and the reconcile GET", async () => {
    const a = awb(18);
    const { proposalId } = await confirmed(a, [reattempt("evening")]);
    mock.fail = { reads: 99, writes: 99, writeMode: "hang" };
    const tms = tmsClient({ baseUrl: mock.url, apiKey: key, keyHash: hash("tms-key", key), db: t.db, attemptTimeoutMs: 5_000 });
    const started = Date.now();
    expect((await execute({ ...deps(), tms, now: () => new Date() }, proposalId, { deadline: started + 1_000 })).outcome).toBe("pending");
    expect(Date.now() - started).toBeLessThan(1_800);
  });
});
