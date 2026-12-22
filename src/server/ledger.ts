// Section 8: the write path. Customer, desk and background writes all use it.
// One UUID per confirmed decision, key "{awb}:{op_type}:{operation_id}", never a payload hash: evening, morning,
// evening again must reach the TMS as three writes (T09). Unique (proposal_id, op_type) stops two quick yeses (T11).
import { randomUUID } from "node:crypto";
import { and, eq, inArray, lt, ne, sql } from "drizzle-orm";
import { slotProblem } from "../core/slots.js";
import type { Db } from "./db.js";
import { conversations, shipments, timelineEvents, tmsOperations } from "./schema.js";
import { type Attempt, type CallOpts, OP_TYPES, type OpType, type TmsClient, type WriteResult } from "./tms.js";

export interface Proposal {
  id: string;
  ops: { op: OpType; body: Record<string, unknown> }[];
}
export interface LedgerDeps {
  db: Db;
  tms: TmsClient;
  tenantId: string;
  now: () => Date;
}
export type Operation = typeof tmsOperations.$inferSelect;
export type Decision =
  | { ok: true; operations: Operation[]; repeated: boolean }
  | { ok: false; reason: "no_conversation" | "not_pending" | "control_moved" | "opted_out" | "BAD_DATE" | "SUNDAY" | "BAD_SLOT" | "SLOT_OVER" };
type OpStatus = "pending" | "done" | "noop" | "reconciled" | "failed" | "superseded";

// A newer decision replaces older ones still pending on the same AWB, so the due job can't send them after it
// (§9.7 rows 14 and 26: only the final one). Payment mode is one-way and an opt-out is never taken back.
const REPLACES: Record<OpType, OpType[]> = { reattempt: ["reattempt", "rto"], rto: ["reattempt", "rto"], address: ["address"], "payment-mode": [], "opt-out": [] };
export interface Executed {
  outcome: "done" | "pending" | "failed"; // pending: tell the customer it is being saved, never that it is done
  ops: { op: OpType; status: OpStatus; code: string | null }[];
}

// Does this state show the operation's effect? Skips no-ops, verifies write bodies, reconciles after lost responses.
type State = Pick<WriteResult, "status" | "next_attempt" | "address" | "payment_mode" | "opted_out">;
function reached(op: OpType, body: Record<string, unknown>, s: State): boolean {
  if (op === "reattempt") return s.status === "REATTEMPT_SCHEDULED" && s.next_attempt?.date === body.date && s.next_attempt?.slot === body.slot;
  if (op === "address")
    return s.address.line1 === body.line1 && s.address.pincode === body.pincode && (s.address.landmark ?? null) === (body.landmark ?? null) && (body.city === undefined || s.address.city === body.city);
  if (op === "payment-mode") return s.payment_mode.startsWith("PREPAID");
  if (op === "rto") return s.status === "RTO_CONFIRMED";
  return s.opted_out;
}

// Step 1, in one transaction: lock the conversation, check the proposal is still pending, control hasn't moved and
// the customer hasn't opted out, re-check the slot against the clock, then one ledger row per write.
export async function decide(d: LedgerDeps, conversationId: string, proposalId: string, controlVersion: number): Promise<Decision> {
  return d.db.transaction(async (tx): Promise<Decision> => {
    const [conv] = await tx.select().from(conversations).where(eq(conversations.id, conversationId)).for("update");
    if (!conv) return { ok: false, reason: "no_conversation" };
    const existing = await tx.select().from(tmsOperations).where(eq(tmsOperations.proposalId, proposalId));
    if (existing.length > 0) return { ok: true, operations: existing, repeated: true };
    const proposal = conv.pendingProposal as Proposal | null;
    if (proposal?.id !== proposalId) return { ok: false, reason: "not_pending" };
    // An opt-out goes through whoever is in control (section 9.1 step 8); anything else stops once the desk takes over.
    if (conv.controlVersion !== controlVersion && proposal.ops.some((o) => o.op !== "opt-out")) return { ok: false, reason: "control_moved" };
    // Only the opt-out itself, and an instruction sent with it, may follow a STOP (section 9.5).
    if (conv.phase === "opted_out" && !proposal.ops.some((o) => o.op === "opt-out")) return { ok: false, reason: "opted_out" };
    for (const o of proposal.ops) {
      const problem = o.op === "reattempt" ? slotProblem(String(o.body.date), String(o.body.slot), d.now()) : null;
      if (problem) return { ok: false, reason: problem };
    }
    const at = d.now();
    const rows = proposal.ops.map((o) => {
      const id = randomUUID();
      // Section 8: every re-attempt's note leads back to the conversation (and holds nothing else). Stored with the op,
      // so a retry sends the same body.
      const body = o.op === "reattempt" ? { ...o.body, note: `Dellivery NDR Rescue ${conversationId.slice(0, 8)}` } : o.body;
      return { id, tenantId: conv.tenantId, conversationId, proposalId, awb: conv.awb, opType: o.op, body, idempotencyKey: `${conv.awb}:${o.op}:${id}`, createdAt: at, updatedAt: at };
    });
    const operations = await tx.insert(tmsOperations).values(rows).onConflictDoNothing().returning();
    const replaced = [...new Set(proposal.ops.flatMap((o) => REPLACES[o.op]))];
    if (replaced.length > 0) {
      const old = await tx
        .update(tmsOperations)
        .set({ status: "superseded", updatedAt: at })
        .where(and(eq(tmsOperations.tenantId, conv.tenantId), eq(tmsOperations.awb, conv.awb), eq(tmsOperations.status, "pending"), inArray(tmsOperations.opType, replaced), ne(tmsOperations.proposalId, proposalId)))
        .returning();
      if (old.length > 0)
        await tx.insert(timelineEvents).values(old.map((o) => ({ tenantId: o.tenantId, awb: o.awb, conversationId: o.conversationId, kind: "tms_superseded", detail: { op: o.opType, operation_id: o.id, by: proposalId }, at })));
    }
    // An opt-out phase is never undone here: the engine sets it before the opt-out is decided (§11.3).
    const phase = conv.phase === "opted_out" || proposal.ops.some((o) => o.op === "opt-out") ? "opted_out" : "writing";
    await tx.update(conversations).set({ pendingProposal: null, phase, updatedAt: at }).where(eq(conversations.id, conversationId));
    return { ok: true, operations, repeated: false };
  });
}

// Steps 2 to 6 for one ledger row.
async function sendOne(d: LedgerDeps, op: Operation, opts: CallOpts): Promise<{ status: OpStatus; code: string | null }> {
  const opType = op.opType as OpType;
  const body = op.body as Record<string, unknown>;
  const attempts: Attempt[] = [];
  const [known] = await d.db.select().from(shipments).where(and(eq(shipments.tenantId, op.tenantId), eq(shipments.awb, op.awb)));
  const state = known?.state as State | undefined;
  let status: OpStatus;
  let code: string | null = null;
  let result: unknown = null;
  let newState: unknown;
  if (state && reached(opType, body, state)) status = "noop";
  else {
    const r = await d.tms.write(op.awb, opType, body, op.idempotencyKey, { ...opts, onAttempt: (a) => attempts.push(a) });
    if (r.ok && r.body.awb === op.awb && reached(opType, body, r.body)) {
      [status, result, newState] = ["done", r.body, { ...(known?.state as object), ...r.body }];
    } else if (r.ok || r.kind === "bad_body") {
      [status, code, result] = ["failed", "MISMATCH", r.ok ? r.body : null]; // a 200 that doesn't match is a failure
    } else if (r.kind === "refused") {
      [status, code] = ["failed", r.code];
    } else {
      const g = await d.tms.shipment(op.awb, opts); // out of retries: one GET decides
      if (g.ok) newState = g.body;
      status = g.ok && reached(opType, body, g.body) ? "reconciled" : "pending";
    }
  }
  const at = d.now();
  await d.db.transaction(async (tx) => {
    await tx
      .update(tmsOperations)
      .set({ status, error: code, result, attempts: sql`${tmsOperations.attempts} + ${attempts.length}`, updatedAt: at })
      .where(eq(tmsOperations.id, op.id));
    if (newState)
      await tx
        .insert(shipments)
        .values({ tenantId: op.tenantId, awb: op.awb, state: newState, updatedAt: at })
        .onConflictDoUpdate({ target: [shipments.tenantId, shipments.awb], set: { state: newState, updatedAt: at } });
    const base = { tenantId: op.tenantId, awb: op.awb, conversationId: op.conversationId, at };
    await tx.insert(timelineEvents).values([
      ...attempts.map((a) => ({ ...base, kind: "tms_attempt", detail: { op: opType, operation_id: op.id, ...a } })),
      { ...base, kind: code === "MISMATCH" ? "tms_mismatch" : "tms_write", detail: { op: opType, operation_id: op.id, status, code } },
    ]);
  });
  if (code === "MISMATCH") console.error(JSON.stringify({ event: "tms_mismatch", awb: op.awb, op: opType, operation_id: op.id }));
  return { status, code };
}

// Sends a proposal's pending rows in section 8 order. Stops at the first that isn't finished: later writes may
// depend on it (a re-attempt must not go out before its address). After a failure the rest are skipped. The
// opt-out is the exception: it always goes out (row 22: the instruction first, then the opt-out, whatever happened).
// One deadline covers every attempt and the reconcile GET.
export async function execute(d: LedgerDeps, proposalId: string, opts: CallOpts = {}): Promise<Executed> {
  const o = { ...opts, deadline: opts.deadline ?? d.now().getTime() + 55_000 };
  const ids = await d.db.select({ id: tmsOperations.id, opType: tmsOperations.opType }).from(tmsOperations).where(eq(tmsOperations.proposalId, proposalId));
  ids.sort((a, b) => OP_TYPES.indexOf(a.opType as OpType) - OP_TYPES.indexOf(b.opType as OpType));
  const out: Executed["ops"] = [];
  let outcome: Executed["outcome"] = "done";
  for (const { id } of ids) {
    const [row] = await d.db.select().from(tmsOperations).where(eq(tmsOperations.id, id)); // fresh: a newer decision may have superseded it
    if (!row) continue;
    let r = { status: row.status as OpStatus, code: row.error };
    const free = outcome === "done" || row.opType === "opt-out";
    if (row.status === "pending" && free) r = await sendOne(d, row, o);
    else if (row.status === "pending" && outcome === "failed") {
      r = { status: "failed", code: "SKIPPED" };
      await d.db.update(tmsOperations).set({ status: "failed", error: "SKIPPED", updatedAt: d.now() }).where(eq(tmsOperations.id, row.id));
    }
    out.push({ op: row.opType as OpType, ...r });
    if (r.status === "failed") outcome = "failed";
    else if (r.status === "pending" && outcome === "done") outcome = "pending";
  }
  return { outcome, ops: out };
}

// The `due` job's part: finish rows left pending by retries that ran out or by a crash, with their stored keys.
// A row touched in the last minute may belong to a turn still sending, so it waits.
export async function resumePending(d: LedgerDeps, opts: CallOpts = {}): Promise<number> {
  const quiet = new Date(d.now().getTime() - 60_000);
  const rows = await d.db
    .selectDistinct({ proposalId: tmsOperations.proposalId })
    .from(tmsOperations)
    .where(and(eq(tmsOperations.tenantId, d.tenantId), eq(tmsOperations.status, "pending"), lt(tmsOperations.updatedAt, quiet)));
  for (const r of rows) await execute(d, r.proposalId, { priority: "background", ...opts });
  return rows.length;
}
