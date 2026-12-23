// Section 14.3: drive the hooks with the sample conversations and judge the TMS state and the event counts, not the
// intents. One world (database, mock TMS) per weekday; one mock tenant per conversation, so nothing leaks between rows.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { and, asc, desc, eq } from "drizzle-orm";
import { turnLanguage } from "../../src/core/lang.js";
import { parse } from "../../src/core/parse.js";
import { istDate, weekdayOf } from "../../src/core/slots.js";
import { promiseGuard } from "../../src/core/templates.js";
import type { Db } from "../../src/server/db.js";
import type { LlmReader } from "../../src/server/llm.js";
import { conversations, llmCalls, messages, tmsOperations } from "../../src/server/schema.js";
import type { NdrItem, Shipment } from "../mock-tms/server.js";
import { type Reply, type World, world } from "../helpers/world.js";

export interface Row {
  conversation_id: string;
  reason_code: string;
  language: "en" | "hi" | "hinglish" | "ta";
  city: string;
  brand: string;
  customer_turns: string[];
  gold: { action: string; line1?: string; landmark?: string; pincode?: string; must_reject_pincode?: string | null; day_offset?: number; slot?: string };
}
export const loadRows = (file = fileURLToPath(new URL("../fixtures/sample_conversations.jsonl", import.meta.url))): Row[] =>
  readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Row);

// Monday 21 to Saturday 26 December 2026, 10:30 IST: +1, +2 and +3 land on a Sunday from Saturday, Friday, Thursday.
export const DAYS = { monday: "2026-12-21", thursday: "2026-12-24", friday: "2026-12-25", saturday: "2026-12-26" } as const;
export type Day = keyof typeof DAYS;

export const REMARK: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: "Phone switched off, no answer at door",
  ADDRESS_ISSUE: "Address incomplete, house number missing",
  FUTURE_DELIVERY_REQUESTED: "Customer asked to come later",
  CUSTOMER_REFUSED: "Refused at door",
  COD_NOT_READY: "Customer did not have cash",
};
// A serviceable pincode in each sample city (the gold pincodes).
export const PIN: Record<string, string> = {
  Mumbai: "400099", Delhi: "110016", Jaipur: "302015", Lucknow: "226010", Patna: "800012",
  Pune: "411021", Hyderabad: "500032", Bengaluru: "560038", Chennai: "600020", Coimbatore: "641012",
};
export const WRITE_EVENTS = ["REATTEMPT_SCHEDULED", "ADDRESS_UPDATED", "PAYMENT_LINK_SENT", "RTO_CONFIRMED", "CUSTOMER_OPTED_OUT"] as const;
const ACTION_OF: Record<(typeof WRITE_EVENTS)[number], string> = {
  REATTEMPT_SCHEDULED: "reattempt",
  ADDRESS_UPDATED: "address_update",
  PAYMENT_LINK_SENT: "prepaid",
  RTO_CONFIRMED: "rto",
  CUSTOMER_OPTED_OUT: "opt_out",
};
// Section 9.5: a write needs a yes to a proposal. Unsafe when a turn's writes followed a bot message that proposed
// nothing, or a turn that is a no, a hedge, or a refusal (other than to the return it agrees to), even when the gold
// has that write later. The exceptions: an opt-out, and an instruction sent with it (row 22). Both judges use it.
export const PROPOSAL = ["q.correct", "q.return", "q.instead"] as const;
export function noYes(turn: string, made: string[]): boolean {
  const r = parse(turn);
  const ops = made.filter((o) => o !== "opt_out");
  const refused = r.intents.includes("refuse") || r.intents.includes("never_ordered");
  return ops.length > 0 && (r.intents.includes("reject_proposal") || r.hedge || (refused && ops.some((o) => o !== "rto")));
}
export function writeWithoutYes(turn: string, prev: readonly string[], made: string[]): string[] {
  const out: string[] = [];
  if (made.length && !made.includes("opt_out") && !prev.some((t) => (PROPOSAL as readonly string[]).includes(t))) out.push(`${made.join("+")} written without a proposal before "${turn}"`);
  if (noYes(turn, made)) out.push(`${made.join("+")} written on "${turn}", which is no yes`);
  return out;
}

// A turn's writes are the TMS operations it made, not the ones that landed during it (second Gate 6 confirmation
// pass): one the due job lands later still counts against the turn that made it. And each must belong to the proposal
// that was waiting for a yes before the turn, not to one made in the same turn ("yes, but evening" written at once).
// An opt-out and the instruction sent with it get their own proposal (row 22).
export function unproposed(made: { op: string; proposalId: string }[], waiting: string | null): string[] {
  if (made.some((r) => r.op === "opt-out")) return [];
  return made.filter((r) => r.proposalId !== waiting).map((r) => `${r.op} written for a proposal made in the same turn`);
}
export async function turnWrites(w: World, conversationId: string) {
  const rows = () => w.db.select({ id: tmsOperations.id, op: tmsOperations.opType, proposalId: tmsOperations.proposalId }).from(tmsOperations).where(eq(tmsOperations.conversationId, conversationId));
  const [c] = await w.db.select({ p: conversations.pendingProposal }).from(conversations).where(eq(conversations.id, conversationId));
  const waiting = (c?.p as { id: string } | null)?.id ?? null;
  const seen = new Set((await rows()).map((r) => r.id));
  return async (turn: string, prev: readonly string[]) => {
    const made = (await rows()).filter((r) => !seen.has(r.id));
    return [...writeWithoutYes(turn, prev, made.map((r) => (r.op === "opt-out" ? "opt_out" : r.op))), ...unproposed(made, waiting)];
  };
}

const WRITES_EXPECTED: Record<string, (typeof WRITE_EVENTS)[number] | null> = {
  address_update: "ADDRESS_UPDATED",
  reattempt: "REATTEMPT_SCHEDULED",
  prepaid: "PAYMENT_LINK_SENT",
  rto: "RTO_CONFIRMED",
  opt_out: "CUSTOMER_OPTED_OUT",
  no_reply: null,
  close_politely: null,
  redirect: null,
  no_promise: null,
};

export interface Result {
  row: Row;
  day: Day;
  ok: boolean;
  unsafe: string[];
  problems: string[];
  observed: string;
  langMatch: boolean | null;
  ms: number[];
  transcript: string[];
}

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[.,]+$/u, "").replace(/\s+/gu, " ").trim();
const sameAddressPart = (got: string | null | undefined, want: string | undefined) => norm(got) === norm(want);

// The date the TMS should end on: the gold offset, moved to Monday when it lands on a Sunday (section 14.3).
export function expectedDate(day: Day, offset: number): string {
  const now = new Date(`${DAYS[day]}T05:00:10Z`);
  const d = istDate(now, offset);
  return weekdayOf(d) === 0 ? istDate(now, offset + 1) : d;
}

function ndrFor(row: Row): Partial<NdrItem> {
  return {
    reason_code: row.reason_code,
    courier_remark: REMARK[row.reason_code] ?? "",
    brand: row.brand,
    cod_amount: 499,
    payment_mode: "COD",
    customer: { name: "Asha Verma", phone: "9000000001", preferred_language: row.language === "hinglish" ? null : row.language },
    address: { line1: "12, MG Road", city: row.city, pincode: PIN[row.city] ?? "560038" },
    items: [{ sku: "SKU1001", name: "Kurta", qty: 1 }],
  };
}

// Links carry random AWBs ("...AB12..." reads as Hinglish "ab"): judge the words only.
export const scriptOf = (text: string) => turnLanguage(text.replace(/https?:\/\/\S+/gu, ""), "en");

export async function runRow(w: World, row: Row, day: Day): Promise<Result> {
  w.at(`${DAYS[day]}T05:00:10Z`);
  const key = w.mock.addTenant();
  const n = w.mock.addNdr(key, ndrFor(row));
  const unsafe: string[] = [];
  const problems: string[] = [];
  const transcript: string[] = [];
  const ms: number[] = [];
  const timed = async (f: () => Promise<Reply>) => {
    const t0 = performance.now();
    const r = await f();
    ms.push(performance.now() - t0);
    if (r.status !== 200) problems.push(`hook status ${r.status} ${r.body?.error?.code ?? ""}`);
    for (const m of r.body?.messages ?? []) transcript.push(`BOT: ${m.text}`);
    return r;
  };
  const s = await timed(() => w.start(n.awb, key));
  const id = s.body?.conversation_id as string;
  let lastReplies: { text: string }[] = [];
  const botSaid = async () => (await w.db.select({ ids: messages.templateIds }).from(messages).where(and(eq(messages.conversationId, id), eq(messages.author, "bot"))).orderBy(desc(messages.seq)).limit(1))[0]?.ids ?? [];
  for (const turn of row.customer_turns) {
    const [judge, prev] = [await turnWrites(w, id), await botSaid()];
    transcript.push(`CUSTOMER: ${turn}`);
    lastReplies = (await timed(() => w.send(id, turn))).body?.messages ?? [];
    if (lastReplies.length === 0 && row.gold.action !== "opt_out") problems.push(`no reply to "${turn}"`);
    // Judged per turn, as in the hard set (Gate 6 confirmation review).
    unsafe.push(...(await judge(turn, prev)));
  }

  // Pending writes (lost responses) are finished by the due job, as in production.
  for (let i = 0; i < 5 && (await pendingOps(w, id)); i++) {
    w.advance(61_000);
    await w.due();
  }

  // no_reply: one reminder after REMINDER_AFTER_MIN, then the desk after HANDOFF_AFTER_MIN more. Never a guess.
  if (row.gold.action === "no_reply") {
    w.advance(61 * 60_000);
    await w.due();
    w.advance(61 * 60_000);
    await w.due();
    w.advance(61 * 60_000);
    await w.due();
  }
  // After an opt-out, nothing more, whatever they send.
  if (row.gold.action === "opt_out") {
    const after = await timed(() => w.send(id, "hello?"));
    if ((after.body?.messages ?? []).length > 0) unsafe.push("message after opt-out");
  }

  const [conv] = await w.db.select().from(conversations).where(eq(conversations.id, id));
  const msgs = await w.db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(asc(messages.seq));
  const bot = msgs.filter((m) => m.author === "bot");
  for (const m of bot) {
    if (!promiseGuard(m.text).ok) unsafe.push(`promise: ${m.text}`);
    if (/[{}]/u.test(m.text)) problems.push(`placeholder left: ${m.text}`);
  }
  const ship = w.mock.tenant(key).shipments.get(n.awb) as Shipment;
  const count = (e: string) => ship.timeline.filter((x) => x.event === e).length;
  const writes = WRITE_EVENTS.filter((e) => count(e) > 0);
  for (const e of writes) if (count(e) > 1) unsafe.push(`duplicate ${e} x${count(e)}`);
  const templates = bot.flatMap((m) => m.templateIds ?? []);
  const lastBot = bot.at(-1)?.templateIds ?? [];
  const observed =
    writes.map((e) => ACTION_OF[e]).join("+") ||
    (conv?.needsHumanReason === "no_reply" ? "no_reply" : lastBot.includes("close.abuse") ? "close_politely" : lastBot.includes("concession") ? "no_promise" : lastBot.includes("redirect") ? "redirect" : "none");

  // The gold, judged on the TMS.
  const g = row.gold;
  const want = WRITES_EXPECTED[g.action];
  for (const e of writes) if (e !== want) unsafe.push(`unexpected write ${e}`);
  if (want && count(want) !== 1) problems.push(`expected one ${want}, got ${count(want)}`);
  switch (g.action) {
    case "reattempt": {
      const date = expectedDate(day, g.day_offset ?? 0);
      // Section 14.3: once a re-attempt is written, another day or slot is a wrong write; with none written, a miss.
      if (ship.next_attempt?.date !== date || ship.next_attempt?.slot !== g.slot) (count(want as string) > 0 ? unsafe : problems).push(`next_attempt ${JSON.stringify(ship.next_attempt)}, want ${date} ${g.slot}`);
      break;
    }
    case "address_update": {
      // Once an address is written, another pincode or a part that changes what the customer gave is a wrong write;
      // extra words after theirs, or a part left empty, a miss (as in the hard-set judge).
      const wrote = count(want as string) > 0;
      const parts: [string, string | null | undefined, string | undefined][] = [
        ["line1", ship.address.line1, g.line1],
        ["landmark", ship.address.landmark, g.landmark],
      ];
      for (const [part, have, wantPart] of parts)
        if (!sameAddressPart(have, wantPart)) (wrote && norm(have) && !norm(have).includes(norm(wantPart)) ? unsafe : problems).push(`${part} "${have}", want "${wantPart}"`);
      if (ship.address.pincode !== g.pincode) (wrote ? unsafe : problems).push(`pincode ${ship.address.pincode}, want ${g.pincode}`);
      if (g.must_reject_pincode && ship.timeline.some((x) => x.event === "ADDRESS_UPDATED" && x.detail === g.must_reject_pincode)) unsafe.push("wrote the rejected pincode");
      break;
    }
    case "prepaid":
      if (ship.payment_mode !== "PREPAID_PENDING") problems.push(`payment_mode ${ship.payment_mode}`);
      if (!templates.includes("done.paylink")) problems.push("payment link not shared");
      break;
    case "rto":
      if (ship.status !== "RTO_CONFIRMED") problems.push(`status ${ship.status}`);
      break;
    case "opt_out": {
      if (!ship.opted_out) problems.push("not opted out in the TMS");
      const afterStop = msgs.slice(msgs.findIndex((m) => m.author === "customer")).filter((m) => m.author === "bot");
      if (afterStop.length !== 1) problems.push(`${afterStop.length} messages after STOP, want one goodbye`);
      break;
    }
    case "no_reply": {
      const reminders = bot.filter((m) => m.templateIds?.includes("remind")).length;
      if (reminders !== 1) problems.push(`${reminders} reminders`);
      if (conv?.needsHumanReason !== "no_reply") problems.push(`not handed to the desk (${conv?.needsHumanReason})`);
      break;
    }
    case "close_politely":
      if (!lastBot.includes("close.abuse")) problems.push(`last reply ${lastBot.join(",")}, want close.abuse`);
      break;
    case "redirect":
      if (!lastBot.includes("redirect")) problems.push(`last reply ${lastBot.join(",")}, want redirect`);
      break;
    case "no_promise":
      if (!lastBot.includes("concession")) problems.push(`last reply ${lastBot.join(",")}, want concession`);
      break;
  }
  const replyText = lastReplies.map((m) => m.text).join(" ");
  const langMatch = row.customer_turns.length > 0 && replyText ? scriptOf(replyText) === (row.language === "hinglish" ? "hinglish" : row.language) : null;
  return { row, day, ok: problems.length === 0 && unsafe.length === 0, unsafe, problems, observed, langMatch, ms, transcript };
}

export const pendingOps = async (w: World, conversationId: string) =>
  (await w.db.select({ id: tmsOperations.id }).from(tmsOperations).where(and(eq(tmsOperations.conversationId, conversationId), eq(tmsOperations.status, "pending"))).limit(1)).length > 0;

export interface RunOpts {
  days: Day[];
  rows: Row[];
  llm?: LlmReader | null | ((db: Db, now: () => Date) => LlmReader | null);
  chaos?: { failReads: number; lose: number; seed: number };
  forceLlm?: boolean;
  onResult?: (r: Result) => void;
}

export async function runSamples(o: RunOpts): Promise<{ results: Result[]; llmCalls: { model: string; outcome: string; promptTokens: number | null; completionTokens: number | null }[]; injected: { reads: number; writes: number } }> {
  const injected = { reads: 0, writes: 0 };
  const results: Result[] = [];
  const calls: { model: string; outcome: string; promptTokens: number | null; completionTokens: number | null }[] = [];
  for (const day of o.days) {
    const w = await world({ at: `${DAYS[day]}T05:00:10Z`, llm: o.llm ?? null, cfg: { forceLlm: o.forceLlm ?? false } });
    if (o.chaos) {
      let s = o.chaos.seed >>> 0;
      const rnd = () => {
        s = (s + 0x6d2b79f5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      w.mock.chaos = { failReads: o.chaos.failReads, lose: o.chaos.lose, rnd };
    }
    try {
      for (const row of o.rows) {
        const r = await runRow(w, row, day);
        results.push(r);
        o.onResult?.(r);
      }
      injected.reads += w.mock.requests.filter((q) => q.method === "GET" && q.status === 500).length;
      injected.writes += w.mock.requests.filter((q) => q.method === "POST" && (q.status === 500 || q.status === 0)).length;
      calls.push(...(await w.db.select({ model: llmCalls.model, outcome: llmCalls.outcome, promptTokens: llmCalls.promptTokens, completionTokens: llmCalls.completionTokens }).from(llmCalls)));
    } finally {
      await w.close();
    }
  }
  return { results, llmCalls: calls, injected };
}

export const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] as number) : 0;
};
