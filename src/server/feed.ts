// Feed sync. New NDRs are appended to the last page and closing ones shift later items towards page 1,
// so read from the last page back and upsert by ndr_id. Reading forwards skips NDRs (T13 shows it).
// Background priority, with minutes of deadline: a 2,000-NDR sweep is 41 requests, more than a minute's quota.
import { and, desc, eq, gt, isNull, lt, notExists, sql } from "drizzle-orm";
import { hash } from "./crypto.js";
import { type EngineDeps, startConversation, type Tenant } from "./engine.js";
import type { LedgerDeps } from "./ledger.js";
import { conversations, ndrs } from "./schema.js";
import type { CallOpts, NdrItem } from "./tms.js";

const PER_PAGE = 50;
const background = (d: LedgerDeps, opts: CallOpts): CallOpts => ({ priority: "background", deadline: d.now().getTime() + 10 * 60_000, ...opts });

// Upserts a page; returns how many NDRs were new.
async function store(d: LedgerDeps, items: NdrItem[]): Promise<number> {
  if (items.length === 0) return 0;
  const at = d.now();
  const rows = items.map((n) => ({
    tenantId: d.tenantId,
    ndrId: n.ndr_id,
    awb: n.awb,
    phoneHash: hash("phone", n.customer.phone.replace(/\D/g, "").slice(-10)),
    data: n,
    firstSeenAt: at,
    lastSeenAt: at,
  }));
  const out = await d.db
    .insert(ndrs)
    .values(rows)
    .onConflictDoUpdate({ target: [ndrs.tenantId, ndrs.ndrId], set: { lastSeenAt: at, data: sql`excluded.data` } })
    .returning({ fresh: sql<boolean>`xmax = 0` });
  return out.filter((r) => r.fresh).length;
}

// poll (every 60 s): page 1 for the total, then from the last page back until a page holds only known NDRs.
// A page that can't be read ends the poll with `incompleteAt`; pass it back as `mustReach` next time, so that
// poll reads past the pages it now knows down to the one it missed, instead of stopping at the last page.
export async function poll(d: LedgerDeps, opts: CallOpts = {}, mustReach = 0): Promise<{ fresh: number; pages: number; incompleteAt: number | null } | null> {
  const o = background(d, opts);
  const first = await d.tms.page(1, o);
  if (!first.ok) return null;
  let fresh = await store(d, first.body.data);
  let pages = 1;
  for (let p = Math.ceil(first.body.total / PER_PAGE); p > 1; p--) {
    const r = await d.tms.page(p, o);
    if (!r.ok) return { fresh, pages, incompleteAt: p };
    pages++;
    const n = await store(d, r.body.data);
    fresh += n;
    if (n === 0 && r.body.data.length > 0 && p <= (mustReach || Number.POSITIVE_INFINITY)) break; // all known, and past the missed page
  }
  return { fresh, pages, incompleteAt: null };
}

// The poll job: a page it couldn't read is carried to its next run, in memory. A restart loses it; the hourly sweep
// reads every page anyway.
export function pollJob(d: LedgerDeps): () => Promise<void> {
  let mustReach = 0;
  return async () => {
    const r = await poll(d, {}, mustReach);
    if (r) mustReach = r.incompleteAt === null ? 0 : Math.min(r.incompleteAt, mustReach || r.incompleteAt);
  };
}

// sweep (hourly): every page from the last to the first. Page 1 is read again at the end, because items shift into it.
export async function sweep(d: LedgerDeps, opts: CallOpts = {}): Promise<{ pages: number } | null> {
  const o = background(d, opts);
  const first = await d.tms.page(1, o);
  if (!first.ok) return null;
  let pages = 0;
  for (let p = Math.ceil(first.body.total / PER_PAGE); p >= 1; p--) {
    const r = await d.tms.page(p, o);
    if (!r.ok) return null; // a gap: the next sweep covers it
    await store(d, r.body.data);
    pages++;
  }
  return { pages };
}

export type OutreachMode = "off" | "fresh" | "all";

// outreach: openers for NDRs nobody has contacted, newest failure first. `fresh` means failed in the last 24 hours.
// One shipment GET each, at outreach priority (above the sweep, so its page reads never starve an opener): the feed
// already holds the NDR, and the shipment shows what the feed doesn't, an opt-out or an NDR closed since (a
// re-attempt booked, a return), which get no opener. The claim on the row comes first, so two processes never both
// send one (T33). Never on an eval tenant: it would eat the evaluators' quota.
export async function outreach(d: EngineDeps, tenant: Tenant, o: { mode: OutreachMode; max: number }): Promise<{ started: number }> {
  if (tenant.kind !== "live" || o.mode === "off") return { started: 0 };
  const unstarted = notExists(d.db.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.tenantId, ndrs.tenantId), eq(conversations.ndrId, ndrs.ndrId))));
  // A claim with no conversation ten minutes on: the app was stopped between the two (a deploy did it on 25 Dec). It
  // goes back if the feed has listed the NDR since. A parcel that closed has left the feed, and keeps its claim.
  await d.db.update(ndrs).set({ contactedAt: null }).where(and(eq(ndrs.tenantId, tenant.id), lt(ndrs.contactedAt, new Date(d.now().getTime() - 10 * 60_000)), gt(ndrs.lastSeenAt, ndrs.contactedAt), unstarted));
  const attempted = sql`(${ndrs.data}->>'attempted_at')::timestamptz`;
  const due = await d.db
    .select({ ndrId: ndrs.ndrId, awb: ndrs.awb, data: ndrs.data })
    .from(ndrs)
    .where(and(eq(ndrs.tenantId, tenant.id), isNull(ndrs.contactedAt), o.mode === "fresh" ? sql`${attempted} >= ${new Date(d.now().getTime() - 86_400_000).toISOString()}::timestamptz` : undefined))
    .orderBy(desc(attempted))
    .limit(o.max);
  const tms = d.tms(tenant);
  let started = 0;
  for (const n of due) {
    const row = and(eq(ndrs.tenantId, tenant.id), eq(ndrs.ndrId, n.ndrId));
    const [claimed] = await d.db.update(ndrs).set({ contactedAt: d.now() }).where(and(row, isNull(ndrs.contactedAt))).returning({ id: ndrs.ndrId });
    if (!claimed) continue; // another process has it
    // The next run tries again, unless a conversation got started. Anything that throws after the claim (a dropped
    // connection) gives it back too, so the customer still gets an opener.
    const release = () =>
      d.db
        .update(ndrs)
        .set({ contactedAt: null })
        .where(and(row, unstarted));
    try {
      const s = await tms.shipment(n.awb, { priority: "outreach", deadline: d.now().getTime() + 20_000 });
      if (!s.ok) {
        if (s.kind === "refused" && s.status === 404) continue; // no such shipment: leave it claimed
        await release();
        break; // the TMS is down, out of budget or refusing the key: no point asking for the rest now
      }
      if (s.body.status !== "NDR") continue;
      const out = await startConversation(d, tenant, n.awb, "live", { item: n.data as NdrItem, shipment: s.body });
      if (out.ok && out.messages.length > 0) started++;
    } catch (e) {
      await release().catch(() => {}); // the database may be the thing that failed
      throw e;
    }
  }
  return { started };
}
