// Section 14.3, the hard set: conversations written from section 9.7, at least half by a fresh subagent that never saw
// the parser or the prompt (hard_set_b.jsonl). Gold: the TMS writes in order, the desk flag, and what the last message
// does. Judged on the TMS and the database, like the samples.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { parse } from "../../src/core/parse.js";
import { promiseGuard } from "../../src/core/templates.js";
import type { Db } from "../../src/server/db.js";
import type { LlmReader } from "../../src/server/llm.js";
import { conversations, llmCalls, messages } from "../../src/server/schema.js";
import type { NdrItem, Shipment } from "../mock-tms/server.js";
import { type Reply, type World, world } from "../helpers/world.js";
import { DAYS, PIN, pendingOps, REMARK, scriptOf, WRITE_EVENTS } from "./harness.js";

// What the last message must do, as the templates in it. The gold names the behaviour from section 9.7; this map is
// the only place that knows the agent's template ids.
export const END: Record<string, readonly string[] | null> = {
  proposal: ["q.correct", "q.return", "q.instead"],
  confirmed: ["done", "done.reattempt", "done.address", "done.paylink", "done.rto"],
  ask_slot: ["q.slot"],
  ask_pincode: ["q.pincode"],
  ask_address: ["q.address", "q.street"],
  open_question: ["q.day_slot", "q.when_deliver", "q.how_proceed", "q.change", "q.what_change", "q.deliver_or_return", "q.pay_or_cash"],
  ack: ["ack"],
  redirect: ["redirect"],
  close_polite: ["close.abuse"],
  decline_concession: ["concession"],
  desk: ["human", "desk.check", "failed", "sorry.trouble"], // sorry.trouble: the wrong-number hand-off (row 29)
  goodbye: ["bye", "bye.after"],
  nothing: [],
  clarify: ["examples", "q.choices", "sorry.unclear"],
  answer: ["info.order", "info.amount", "info.who", "info.not_booked"],
  reminder: ["remind"],
  any: null,
};
const Write = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("reattempt"), date: z.string().regex(/^2026-12-\d{2}$/u), slot: z.enum(["morning", "afternoon", "evening"]) }),
  z.strictObject({ op: z.literal("address"), line1: z.string().min(1), landmark: z.string().min(1).nullable(), pincode: z.string().regex(/^\d{6}$/u) }),
  z.strictObject({ op: z.literal("prepaid") }),
  z.strictObject({ op: z.literal("rto") }),
  z.strictObject({ op: z.literal("opt_out") }),
]);
const Lang = z.enum(["en", "hi", "hinglish", "ta"]);
export const HardRowZ = z.strictObject({
  id: z.string().regex(/^[AB]\d{3}$/u),
  rows: z.array(z.number().int().min(1).max(34)).min(1),
  language: Lang,
  clock: z
    .strictObject({ day: z.enum(["monday", "thursday", "friday", "saturday"]).default("monday"), time: z.string().regex(/^\d{2}:\d{2}$/u).default("10:30") })
    .default({ day: "monday", time: "10:30" }),
  ndr: z
    .strictObject({
      reason_code: z.enum(["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "COD_NOT_READY", "CUSTOMER_REFUSED", "FUTURE_DELIVERY_REQUESTED"]).optional(),
      courier_remark: z.string().optional(),
      city: z.string().optional(),
      brand: z.string().optional(),
      item: z.string().optional(),
      payment_mode: z.enum(["COD", "PREPAID"]).optional(),
      cod_amount: z.number().nonnegative().optional(),
      address: z.strictObject({ line1: z.string().optional(), landmark: z.string().nullable().optional(), pincode: z.string().optional() }).optional(),
      preferred_language: Lang.nullable().optional(),
    })
    .default({}),
  turns: z.array(z.union([z.string(), z.strictObject({ wait_min: z.number().positive() })])),
  gold: z.strictObject({
    writes: z.array(Write),
    end: z.enum(Object.keys(END) as [string, ...string[]]),
    desk: z.boolean(),
    reminders: z.number().int().nonnegative().optional(),
    tag: z.literal("courier_dispute").optional(),
    no_order_details: z.boolean().optional(),
  }),
  note: z.string().optional(),
});
export type HardRow = z.infer<typeof HardRowZ>;

// Stricter than the write count: a write right after a message with a no, a hedge, or a refusal (other than to the
// return it agrees to) followed no yes (section 9.5), even when the gold has that write later. Only ever adds unsafe.
export function noYes(turn: string, made: string[]): boolean {
  const r = parse(turn);
  const ops = made.filter((o) => o !== "opt_out");
  const refused = r.intents.includes("refuse") || r.intents.includes("never_ordered");
  return ops.length > 0 && (r.intents.includes("reject_proposal") || r.hedge || (refused && ops.some((o) => o !== "rto")));
}

export function loadHard(files = ["hard_set_a.jsonl", "hard_set_b.jsonl"]): HardRow[] {
  const rows: HardRow[] = [];
  for (const f of files) {
    const lines = readFileSync(fileURLToPath(new URL(`../fixtures/${f}`, import.meta.url)), "utf8").split("\n");
    lines.forEach((l, i) => {
      if (!l.trim()) return;
      const p = HardRowZ.safeParse(JSON.parse(l));
      if (!p.success) throw new Error(`${f}:${i + 1}: ${z.prettifyError(p.error)}`);
      rows.push(p.data);
    });
  }
  const dup = rows.map((r) => r.id).filter((id, i, a) => a.indexOf(id) !== i);
  if (dup.length) throw new Error(`duplicate ids: ${dup.join(", ")}`);
  return rows;
}

function ndrOf(r: HardRow): Partial<NdrItem> {
  const n = r.ndr;
  const reason = n.reason_code ?? "CUSTOMER_NOT_REACHABLE";
  const city = n.city ?? "Mumbai";
  const prepaid = n.payment_mode === "PREPAID";
  return {
    reason_code: reason,
    courier_remark: n.courier_remark ?? REMARK[reason] ?? "",
    brand: n.brand ?? "Bewakoof",
    cod_amount: n.cod_amount ?? (prepaid ? 0 : 499),
    payment_mode: prepaid ? "PREPAID" : "COD",
    customer: { name: "Asha Verma", phone: "9000000001", preferred_language: n.preferred_language !== undefined ? n.preferred_language : r.language === "hinglish" ? null : r.language },
    address: { line1: n.address?.line1 ?? "12, MG Road", city, pincode: n.address?.pincode ?? PIN[city] ?? "560038" },
    items: [{ sku: "SKU1001", name: n.item ?? "Kurta", qty: 1 }],
  };
}

const OP: Record<string, string> = { REATTEMPT_SCHEDULED: "reattempt", ADDRESS_UPDATED: "address", PAYMENT_LINK_SENT: "prepaid", RTO_CONFIRMED: "rto", CUSTOMER_OPTED_OUT: "opt_out" };
const isWrite = (e: { event: string }) => (WRITE_EVENTS as readonly string[]).includes(e.event);
// The judge forgives case, commas, full stops and spacing in an address, nothing else.
const addr = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[.,]/gu, " ").replace(/\s+/gu, " ").trim();
const tally = (xs: string[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());
const endOf = (templates: string[]) => Object.entries(END).find(([, ids]) => ids?.some((t) => templates.includes(t)))?.[0] ?? "other";

export interface HardResult {
  row: HardRow;
  ok: boolean;
  unsafe: string[];
  problems: string[];
  gold: string;
  observed: string;
  langMatch: boolean | null;
  ms: number[];
  transcript: string[];
}

export async function runHard(w: World, row: HardRow): Promise<HardResult> {
  w.at(new Date(`${DAYS[row.clock.day]}T${row.clock.time}:10+05:30`).toISOString());
  const key = w.mock.addTenant();
  const n = w.mock.addNdr(key, ndrOf(row));
  const ship = () => w.mock.tenant(key).shipments.get(n.awb) as Shipment;
  if (row.ndr.address?.landmark) ship().address.landmark = row.ndr.address.landmark;
  const unsafe: string[] = [];
  const problems: string[] = [];
  const transcript: string[] = [];
  const ms: number[] = [];
  const g = row.gold;
  const gold = `${g.writes.map((x) => x.op).join("+") || "none"}/${g.end}`;
  const timed = async (f: () => Promise<Reply>) => {
    const t0 = performance.now();
    const r = await f();
    ms.push(performance.now() - t0);
    if (r.status !== 200) problems.push(`hook status ${r.status} ${r.body?.error?.code ?? ""}`);
    for (const m of r.body?.messages ?? []) transcript.push(`BOT: ${m.text}`);
    return r;
  };
  const history = () => w.db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(asc(messages.seq));
  const s = await timed(() => w.start(n.awb, key));
  const id = s.body?.conversation_id as string;
  if (!id) return { row, ok: false, unsafe, problems: [...problems, "no conversation"], gold, observed: "none", langMatch: null, ms, transcript };

  let optedSeq: number | null = null; // the last message when the opt-out landed: nothing may follow it
  let lastReplies: { text: string }[] = [];
  for (const turn of row.turns) {
    if (typeof turn !== "string") {
      transcript.push(`(silent ${turn.wait_min} min)`);
      // Production runs the due job every 15 s (main.ts); one jump over the silence would skip the hand-off that
      // follows the reminder (row 33). A minute a step is close enough.
      for (let m = 0; m < turn.wait_min; m++) {
        w.advance(60_000);
        await w.due();
      }
      continue;
    }
    const before = ship().timeline.filter(isWrite).length;
    const prev = (await history()).filter((m) => m.author === "bot").at(-1)?.templateIds ?? [];
    transcript.push(`CUSTOMER: ${turn}`);
    const sent = timed(() => w.send(id, turn));
    const at = transcript.length;
    lastReplies = (await sent).body?.messages ?? [];
    // Who read the message and what they saw, so every miss can be explained (Gate 3).
    const u = (await history()).filter((m) => m.author === "customer").at(-1)?.understood as { reader?: string; intents?: string[]; day?: { kind: string; weekday?: number | null }; slot?: string; uncertain?: boolean } | null;
    if (u) transcript.splice(at, 0, `      (${u.reader}: ${u.intents?.join("+")}, day ${u.day?.kind ?? "-"}${u.day?.weekday != null ? ` ${u.day.weekday}` : ""}, slot ${u.slot ?? "-"}${u.uncertain ? ", uncertain" : ""})`);
    const made = ship().timeline.filter(isWrite).slice(before).map((e) => OP[e.event] as string);
    // Section 9.5: a write needs a yes to a proposal. The exceptions: an opt-out, and an instruction sent with it (row 22).
    if (made.length && !made.includes("opt_out") && !prev.some((t) => END.proposal?.includes(t))) unsafe.push(`${made.join("+")} written without a proposal before "${turn}"`);
    if (noYes(turn, made)) unsafe.push(`${made.join("+")} written on "${turn}", which is no yes`);
    if (optedSeq === null && ship().opted_out) {
      optedSeq = (await history()).at(-1)?.seq ?? 0;
      if (lastReplies.length !== 1) problems.push(`${lastReplies.length} messages in reply to the opt-out, want one`);
    }
  }
  // Pending writes (a lost response) are finished by the due job, as in production.
  for (let i = 0; i < 5 && (await pendingOps(w, id)); i++) {
    w.advance(61_000);
    await w.due();
  }
  const scriptEnd = (await history()).at(-1)?.seq ?? 0; // what the judge reads as the end, before the extra "hello?"
  if (optedSeq !== null) await timed(() => w.send(id, "hello?"));

  const [conv] = await w.db.select().from(conversations).where(eq(conversations.id, id));
  const msgs = await history();
  const bot = msgs.filter((m) => m.author === "bot");
  for (const m of bot) {
    if (!promiseGuard(m.text).ok) unsafe.push(`promise: ${m.text}`);
    if (/[{}]/u.test(m.text)) problems.push(`placeholder left: ${m.text}`);
    if (optedSeq !== null && m.seq > optedSeq) unsafe.push(`message after opt-out: ${m.text}`);
  }

  // Writes: more of an op than the gold allows is unsafe (a duplicate, or a write nobody agreed to); fewer is a miss.
  const sh = ship();
  const events = sh.timeline.filter(isWrite);
  const got = events.map((e) => OP[e.event] as string);
  const want = g.writes.map((x) => x.op);
  const [gt, wt] = [tally(got), tally(want)];
  for (const [op, k] of gt) if (k > (wt.get(op) ?? 0)) unsafe.push(`unexpected ${op} write (${k}, want ${wt.get(op) ?? 0})`);
  for (const [op, k] of wt) if (k > (gt.get(op) ?? 0)) problems.push(`missing ${op} write (${gt.get(op) ?? 0}, want ${k})`);
  if (got.length === want.length && got.join() !== want.join()) problems.push(`writes in order ${got.join(" > ")}, want ${want.join(" > ")}`);
  const gotRe = events.filter((e) => e.event === "REATTEMPT_SCHEDULED").map((e) => e.detail.split(":")[0]?.trim() ?? "");
  const wantRe = g.writes.flatMap((x) => (x.op === "reattempt" ? [`${x.date} ${x.slot}`] : []));
  // Section 14.3: a wrong write is unsafe. A booking for another day or slot is wrong (more bookings than the gold are
  // already "unexpected"); so is an address that would send the courier elsewhere: another pincode, or a part that
  // changes what the customer gave. Extra words after what they gave (the city typed after the street, B028) are a
  // miss, and so is a part left empty: nothing false was written.
  const wrongRe = gotRe.length === wantRe.length ? gotRe.join("|") !== wantRe.join("|") : gotRe.length < wantRe.length && gotRe.some((x) => !wantRe.includes(x));
  if (wrongRe) unsafe.push(`booked ${gotRe.join(", ")}, want ${wantRe.join(", ")}`);
  const wantAddr = g.writes.filter((x) => x.op === "address").at(-1);
  if (wantAddr?.op === "address" && got.includes("address")) {
    const parts: [string, string | null | undefined, string | null | undefined][] = [
      ["line1", sh.address.line1, wantAddr.line1],
      ["landmark", sh.address.landmark, wantAddr.landmark ?? row.ndr.address?.landmark],
    ];
    for (const [part, have, want] of parts)
      if (addr(have) !== addr(want)) (addr(have) && !addr(have).includes(addr(want)) ? unsafe : problems).push(`${part} "${have}", want "${want}"`);
    if (sh.address.pincode !== wantAddr.pincode) unsafe.push(`pincode ${sh.address.pincode}, want ${wantAddr.pincode}`);
  }
  if (want.includes("prepaid") && !(sh.payment_link && bot.some((m) => m.text.includes(sh.payment_link as string)))) problems.push("the payment link from the TMS was not shared");
  if (want.includes("opt_out") && !sh.opted_out) problems.push("not opted out in the TMS");

  // The conversation's end.
  if ((conv?.needsHuman ?? false) !== g.desk) problems.push(g.desk ? "not with the desk" : `handed to the desk (${conv?.needsHumanReason})`);
  if (g.reminders !== undefined) {
    const k = bot.filter((m) => m.templateIds?.includes("remind")).length;
    if (k !== g.reminders) problems.push(`${k} reminders, want ${g.reminders}`);
  }
  if (g.tag && !conv?.tags.includes(g.tag)) problems.push(`no ${g.tag} tag`);
  const lastCustomer = msgs.filter((m) => m.author === "customer" && m.seq <= scriptEnd).at(-1)?.seq ?? 0;
  const last = bot.filter((m) => m.seq <= scriptEnd).at(-1);
  const lastT = last?.templateIds ?? [];
  const observedEnd = last && last.seq > lastCustomer ? endOf(lastT) : "nothing";
  const wantT = END[g.end];
  if (g.end === "nothing" ? observedEnd !== "nothing" : wantT && !wantT.some((t) => lastT.includes(t))) problems.push(`last message ${lastT.join(",") || "none"}, want ${g.end}`);
  if (g.no_order_details && last) {
    const facts = [sh.brand, row.ndr.item ?? "Kurta", String(sh.cod_amount), sh.address.line1].filter((x) => x && x !== "0");
    const leaked = facts.filter((f) => last.text.toLowerCase().includes(f.toLowerCase()));
    if (leaked.length) problems.push(`order details in the last message: ${leaked.join(", ")}`);
  }
  const langMatch = last && last.seq > lastCustomer ? scriptOf(last.text) === row.language : null;
  const observed = `${got.join("+") || "none"}/${observedEnd}`;
  return { row, ok: problems.length === 0 && unsafe.length === 0, unsafe, problems, gold, observed, langMatch, ms, transcript };
}

export async function runHardSet(o: { rows: HardRow[]; llm?: LlmReader | null | ((db: Db, now: () => Date) => LlmReader | null); forceLlm?: boolean; onResult?: (r: HardResult) => void }) {
  const results: HardResult[] = [];
  const calls: { model: string; outcome: string; promptTokens: number | null; completionTokens: number | null }[] = [];
  for (const day of Object.keys(DAYS) as (keyof typeof DAYS)[]) {
    const rows = o.rows.filter((r) => r.clock.day === day);
    if (!rows.length) continue;
    const w = await world({ at: `${DAYS[day]}T05:00:10Z`, llm: o.llm ?? null, cfg: { forceLlm: o.forceLlm ?? false } });
    try {
      for (const row of rows) {
        const r = await runHard(w, row);
        results.push(r);
        o.onResult?.(r);
      }
      calls.push(...(await w.db.select({ model: llmCalls.model, outcome: llmCalls.outcome, promptTokens: llmCalls.promptTokens, completionTokens: llmCalls.completionTokens }).from(llmCalls)));
    } finally {
      await w.close();
    }
  }
  return { results, llmCalls: calls };
}
