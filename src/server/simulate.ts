// Section 12: sample conversations played through the real pipeline, tagged `simulated`, so the console has something
// to show. Each sample gets a fresh sandbox NDR on the console's TMS account, its opener, then the customer's turns
// from the pilot pack, a pause apart. The caller wires the engine at background priority (src/simulate.ts), so
// customers and openers always go first.
import { eq } from "drizzle-orm";
import type { Lang } from "../core/lang.js";
import { claimNdr, type EngineDeps, handleInbound, startConversation, type Tenant } from "./engine.js";
import { log } from "./log.js";
import { conversations } from "./schema.js";

export interface Sample {
  conversation_id: string;
  reason_code: string;
  language: Lang;
  customer_turns: string[];
}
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
  if (tenant.kind !== "live") throw new Error("simulate runs on the console's own TMS account only, never an eval tenant (section 8)");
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
