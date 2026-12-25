// Sample conversations played through the real pipeline, tagged `simulated`, so the console has something
// to show. Each sample gets a fresh sandbox NDR on the console's TMS account, its opener, then the customer's turns
// from the pilot pack, a pause apart. The caller wires the engine at background priority (src/simulate.ts), so
// customers and openers always go first.
// playQueue (below) plays the customer on the parcels already in the queue instead.
import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { chipsFor } from "../core/chips.js";
import type { Lang } from "../core/lang.js";
import type { Ask, Ctx, Proposal } from "../core/policy.js";
import { claimNdr, type EngineDeps, event, handleInbound, SILENT, startConversation, type Tenant } from "./engine.js";
import { log } from "./log.js";
import { conversations, ndrs } from "./schema.js";
import type { NdrItem } from "./tms.js";

export interface Sample {
  conversation_id: string;
  reason_code: string;
  language: Lang;
  customer_turns: string[];
  gold: { action: string };
}
const liveOnly = (t: Tenant) => {
  if (t.kind !== "live") throw new Error("simulate runs on the console's own TMS account only, never an eval tenant");
};
// Made-up customers, a few per language, so the queue doesn't show one name ten times.
const NAMES: Record<Lang, string[]> = {
  en: ["Asha Verma", "Neil D'Souza", "Priya Nair"],
  hi: ["Ravi Sharma", "Sunita Yadav", "Amit Gupta"],
  hinglish: ["Rohan Mehta", "Neha Kapoor", "Vikram Singh"],
  ta: ["Kavitha Raman", "Arjun Subramanian", "Meena Krishnan"],
};

// A different reason or language each time before any repeats, so a short run still shows the variety.
export function pick(rows: Sample[], count: number): Sample[] {
  const groups = new Map<string, Sample[]>();
  for (const r of rows) groups.set(`${r.reason_code}/${r.language}`, [...(groups.get(`${r.reason_code}/${r.language}`) ?? []), r]);
  const out: Sample[] = [];
  for (let i = 0; out.length < count && out.length < rows.length; i++)
    for (const g of groups.values()) {
      const r = g[i];
      if (r && out.length < count) out.push(r);
    }
  return out;
}

export async function simulate(d: EngineDeps, tenant: Tenant, samples: Sample[], o: { pauseMs: number; sleep?: (ms: number) => Promise<void> }) {
  liveOnly(tenant);
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const tms = d.tms(tenant);
  const done: { sample: string; reason: string; language: Lang; id: string; awb: string; phase: string }[] = [];
  for (const [i, s] of samples.entries()) {
    const deadline = () => ({ deadline: d.now().getTime() + 5 * 60_000 }); // background work waits for room, minutes if need be
    const names = NAMES[s.language];
    const made = await tms.sandboxNdr({ reason_code: s.reason_code, language: s.language, customer_name: names[i % names.length] as string }, deadline());
    if (!made.ok) throw new Error(`the TMS didn't make a sandbox NDR (${made.kind})`);
    if (!(await claimNdr(d, tenant, made.body))) throw new Error("outreach took the new sandbox NDR first: run it again");
    const shipment = await tms.shipment(made.body.awb, deadline());
    if (!shipment.ok) throw new Error(`the TMS didn't answer for the new sandbox NDR (${shipment.kind})`);
    const started = await startConversation(d, tenant, made.body.awb, "simulated", { item: made.body, shipment: shipment.body });
    if (!started.ok) throw new Error(`the conversation didn't start (${started.status})`);
    for (const text of s.customer_turns) {
      await sleep(o.pauseMs);
      await handleInbound(d, started.conversationId, text);
    }
    const [c] = await d.db.select({ phase: conversations.phase }).from(conversations).where(eq(conversations.id, started.conversationId));
    const phase = c?.phase ?? "unknown";
    log("simulated", { conversation_id: started.conversationId, sample: s.conversation_id, reason: s.reason_code, lang: s.language, turns: s.customer_turns.length, phase });
    done.push({ sample: s.conversation_id, reason: s.reason_code, language: s.language, id: started.conversationId, awb: made.body.awb, phase });
    if (i < samples.length - 1) await sleep(o.pauseMs);
  }
  return done;
}

// ---- the queue, played to the end (`npm run simulate -- --queue`) ------------------------------------------------
// A sandbox customer can't write back, so a parcel waits in the queue for an answer that never comes. This types the
// answers until the parcel is booked. The rest is the real thing: the reading, the read-back, the yes and the TMS
// writes. Nobody should take these for a customer's own words, so the conversation becomes `simulated` and its timeline
// says from where.

type Conv = typeof conversations.$inferSelect;
type State = Pick<Conv, "phase" | "control" | "needsHuman" | "needsHumanReason">;
const MIN = 60_000;
const OPEN = ["awaiting_customer", "collecting", "confirming"];
// The bot's to answer: not booked, returned or stopped, not with the desk, and nobody asked for a person.
const botsTurn = (c: State) => c.control === "bot" && OPEN.includes(c.phase) && (!c.needsHuman || SILENT.has(c.needsHumanReason ?? ""));

// Parcels waiting for a customer: those already contacted, then those nobody has written to, newest failure first. Not
// a chat on Telegram (a real phone), nor one touched in the last hour (somebody may be trying it).
async function waiting(d: EngineDeps, tenant: Tenant, ndrId?: string) {
  const c = d.db.selectDistinctOn([conversations.ndrId]).from(conversations).where(eq(conversations.tenantId, tenant.id)).orderBy(conversations.ndrId, desc(conversations.createdAt)).as("c");
  const idle = and(isNull(c.telegramChatId), lt(c.updatedAt, new Date(d.now().getTime() - 60 * MIN)));
  const rows = await d.db
    .select({ ndrId: ndrs.ndrId, awb: ndrs.awb, data: ndrs.data, id: c.id, phase: c.phase, control: c.control, needsHuman: c.needsHuman, needsHumanReason: c.needsHumanReason })
    .from(ndrs)
    .leftJoin(c, eq(c.ndrId, ndrs.ndrId))
    .where(and(eq(ndrs.tenantId, tenant.id), ndrId ? eq(ndrs.ndrId, ndrId) : undefined, or(and(isNull(c.id), isNull(ndrs.contactedAt)), idle)))
    .orderBy(isNull(c.id), desc(sql`${ndrs.data} ->> 'attempted_at'`));
  return rows.filter((r) => r.id === null || botsTurn(r as State));
}

// The customer's next message. The first is the pack's, for the same reason and language; then an answer to what the
// bot asked, from the chat's quick replies. They want the parcel: a yes to what is read back, unless that is a return
// or an end to the messages. An address is the pack's too, with the parcel's own pincode. `i` varies the words.
const FIXED = ["reattempt", "address_update", "prepaid"]; // the pack's customers who still wanted it
function nextWords(c: Conv, samples: Sample[], i: number): string {
  const { lang, ask, facts } = c.ctx as Ctx;
  const read = c.pendingProposal as Proposal | null;
  if (read) return chipsFor(lang, ask, true)[read.ops.some((o) => o.op === "rto" || o.op === "opt-out") ? 1 : 0] as string;
  if (ask === "pincode") return facts.address.pincode;
  const pack = (reason: string) => samples.filter((s) => s.reason_code === reason && s.language === lang && FIXED.includes(s.gold.action)).map((s) => (s.customer_turns[0] ?? "").replace(/\d{5,6}/u, facts.address.pincode));
  const chips = (a: Ask) => chipsFor(lang, a, false).slice(0, a === "deliver_or_return" ? 1 : -1); // never "Return it" or STOP
  const said = ask === "address" || ask === "street" ? pack("ADDRESS_ISSUE") : c.phase === "awaiting_customer" ? pack(facts.reason) : [];
  const words = [said, chips(ask), chips("day_slot")].find((w) => w.length > 0) as string[];
  return words[i % words.length] as string;
}

// One parcel at a time, so it can stop anywhere and be run again: each is looked up again just before it is played, and
// one already booked is not on the list. The rules read all of this, so the model's calls stay with real visitors, and
// a turn waits minutes, not seconds, for room in the TMS quota.
export async function playQueue(deps: EngineDeps, tenant: Tenant, samples: Sample[], o: { limit?: number | undefined } = {}): Promise<{ played: number; booked: number }> {
  liveOnly(tenant);
  const d: EngineDeps = { ...deps, llm: null, cfg: { ...deps.cfg, turnBudgetMs: 5 * MIN } };
  const done = { played: 0, booked: 0 };
  let failures = 0;
  for (const [i, { ndrId }] of (await waiting(d, tenant)).slice(0, o.limit).entries()) {
    try {
      const [p] = await waiting(d, tenant, ndrId);
      if (!p) continue;
      let id = p.id;
      if (!id) {
        const item = p.data as NdrItem;
        const s = await d.tms(tenant).shipment(p.awb, { deadline: d.now().getTime() + 5 * MIN });
        if (!s.ok || s.body.status !== "NDR" || !(await claimNdr(d, tenant, item))) continue; // no answer, closed since, or outreach has it
        const started = await startConversation(d, tenant, p.awb, "live", { item, shipment: s.body });
        if (!started.ok) continue;
        id = started.conversationId;
      }
      const read = async (cid: string) => (await d.db.select().from(conversations).where(eq(conversations.id, cid)))[0];
      let c = await read(id);
      if (!c || !botsTurn(c)) continue; // opted out before we ever wrote
      if (c.source !== "simulated") {
        await d.db.update(conversations).set({ source: "simulated" }).where(eq(conversations.id, id));
        await event(d, c, "simulated", { was: c.source });
      }
      for (let turn = 0; c && botsTurn(c) && turn < 8; turn++) {
        await handleInbound(d, id, nextWords(c, samples, i));
        c = await read(id);
      }
      done.played++;
      if (c?.phase === "resolved") done.booked++;
      log("simulated", { conversation_id: id, reason: (p.data as NdrItem).reason_code, lang: c?.language, phase: c?.phase });
      failures = 0;
    } catch (e) {
      log("simulate_error", { ndr_id: ndrId, error: (e as Error).name });
      if (++failures >= 5) throw e; // the database is away: run it again later
    }
  }
  return done;
}
