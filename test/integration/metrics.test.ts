// T30: the metrics the console shows equal SQL on a seeded database. The figures below come from SQL written here,
// apart from the code under test, and a few are worked out by hand too, so the SQL can't be wrong the same way.
// Definitions: DEFINITIONS in src/core/metrics.ts. Go-live is the world's start; OUTREACH_MODE is fresh.
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Metrics, metricsPath } from "../../src/core/metrics.js";
import { auditLog, calls, conversations, llmCalls, messages, ndrs, tenants, timelineEvents, tmsOperations } from "../../src/server/schema.js";
import { type World, world } from "../helpers/world.js";

const G = "2026-12-21T05:00:10Z"; // go-live
const MIN = 60_000;
const at = (min: number) => new Date(Date.parse(G) + min * MIN);
const rowsOf = (r: unknown) => (Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as Record<string, unknown>[];

type Op = { op: string; status: string; min: number; desk?: boolean };
interface Seed {
  tenant?: string;
  source?: "live" | "demo" | "simulated" | "eval"; // none: no conversation
  reason: string;
  failed: number; // minutes from go-live
  claimed?: boolean;
  phase?: string;
  needsHuman?: boolean;
  msgs?: ["customer" | "bot" | "desk", number][];
  ops?: Op[];
  desk?: ["takeover" | "handback", number][];
  call?: { s: number | null; keys?: string[] }; // a Ring Rescue call: seconds on the line, keys pressed
  tokens?: [number, number];
  superseded?: Omit<Seed, "reason" | "failed" | "superseded">; // an older conversation for the same NDR
}

let w: World;
let evalTenant = "";
let n = 0;
async function conv(tenantId: string, awb: string, ndrId: string, s: Omit<Seed, "reason" | "failed" | "superseded">, outcome: string | null, created: Date) {
  const [c] = await w.db
    .insert(conversations)
    .values({ tenantId, awb, ndrId, source: s.source as string, phase: s.phase ?? "awaiting_customer", needsHuman: s.needsHuman ?? false, outcome, createdAt: created })
    .returning({ id: conversations.id });
  const id = c?.id as string;
  let seq = 0;
  for (const [author, min] of s.msgs ?? []) await w.db.insert(messages).values({ conversationId: id, seq: ++seq, author, text: "x", at: at(min) });
  for (const o of s.ops ?? []) {
    const opId = randomUUID();
    const proposalId = randomUUID();
    await w.db.insert(tmsOperations).values({ id: opId, tenantId, conversationId: id, proposalId, awb, opType: o.op, body: {}, idempotencyKey: `${awb}:${o.op}:${opId}`, status: o.status, createdAt: at(o.min - 1), updatedAt: at(o.min) });
    if (o.desk) await w.db.insert(timelineEvents).values({ tenantId, awb, conversationId: id, kind: "desk_write", detail: { proposal_id: proposalId }, at: at(o.min - 1) });
  }
  for (const [action, min] of s.desk ?? []) await w.db.insert(auditLog).values({ actor: "desk@example.com", action, conversationId: id, at: at(min) });
  if (s.call) await w.db.insert(calls).values({ tenantId, ndrId, awb, conversationId: id, status: "ended", durationS: s.call.s, keys: s.call.keys ?? [] });
  if (s.tokens) await w.db.insert(llmCalls).values({ conversationId: id, model: "m", outcome: "ok", ms: 100, promptTokens: s.tokens[0], completionTokens: s.tokens[1], at: at(0) });
}
async function seed(s: Seed) {
  const tenantId = s.tenant ?? w.live.id;
  const ndrId = `NDR-T30-${++n}`;
  const awb = `DLVT30${String(n).padStart(4, "0")}`;
  const failed = at(s.failed);
  await w.db.insert(ndrs).values({
    tenantId,
    ndrId,
    awb,
    phoneHash: "h",
    data: { ndr_id: ndrId, awb, reason_code: s.reason, attempted_at: failed.toISOString() },
    firstSeenAt: failed,
    lastSeenAt: failed,
    contactedAt: s.claimed || s.source ? failed : null,
  });
  if (s.superseded) await conv(tenantId, awb, ndrId, s.superseded, "superseded", at(s.failed + 1));
  if (s.source) await conv(tenantId, awb, ndrId, s, null, at(s.failed + 2));
}

beforeAll(async () => {
  w = await world({ at: G });
  const [e] = await w.db.insert(tenants).values({ kind: "eval", keyHash: "t30-eval", keyEnc: "x", keyLast4: "t30e" }).returning({ id: tenants.id });
  evalTenant = e?.id as string;
  const A = "CUSTOMER_NOT_REACHABLE";
  const B = "ADDRESS_ISSUE";
  const C = "COD_NOT_READY";
  const rows: Seed[] = [
    { source: "live", reason: A, failed: 10, msgs: [["bot", 15], ["customer", 20], ["bot", 21]], ops: [{ op: "reattempt", status: "done", min: 40 }], tokens: [1000, 200] }, // booked by the bot
    { source: "live", reason: B, failed: 20, msgs: [["bot", 70], ["customer", 75], ["bot", 76]], ops: [{ op: "address", status: "done", min: 90 }] }, // late opener; address only
    { source: "live", reason: A, failed: 5, msgs: [["bot", 8], ["customer", 12], ["desk", 35]], desk: [["takeover", 30], ["handback", 50]], ops: [{ op: "reattempt", status: "done", min: 45, desk: true }] }, // booked by the desk
    { source: "live", reason: C, failed: 30, msgs: [["bot", 31], ["customer", 40], ["bot", 41]], ops: [{ op: "rto", status: "done", min: 100 }] }, // returned
    { source: "live", reason: B, failed: 12, msgs: [["bot", 13]], ops: [{ op: "payment-mode", status: "done", min: 20 }, { op: "rto", status: "reconciled", min: 60 }] }, // prepaid, then returned
    { source: "live", reason: C, failed: 75, msgs: [["bot", 76], ["customer", 80], ["bot", 81]], ops: [{ op: "rto", status: "done", min: 90 }, { op: "reattempt", status: "done", min: 119 }] }, // returned, then undone by a re-attempt: rescued
    { source: "live", reason: B, failed: -2 * 24 * 60, msgs: [["bot", 2], ["customer", 4], ["bot", 5]], ops: [{ op: "reattempt", status: "done", min: 6 }] }, // failed two days ago: not in the last 24 h
    { source: "live", reason: A, failed: 40, phase: "confirming", needsHuman: true, msgs: [["bot", 41], ["customer", 45], ["bot", 46]], ops: [{ op: "reattempt", status: "failed", min: 50 }] }, // the write failed
    { reason: C, failed: 50 }, // in the feed, not contacted yet
    { reason: A, failed: -3 * 24 * 60 }, // seeded backlog older than a day at go-live: outside fresh
    { source: "live", reason: B, failed: -120, msgs: [["bot", 1]], call: { s: null } }, // backlog inside fresh, contacted at go-live; nobody picked up
    { reason: A, failed: 15, claimed: true }, // outreach found it closed: not open
    { source: "live", reason: C, failed: 25, phase: "opted_out" }, // opted out before any opener
    { source: "live", reason: A, failed: 35, msgs: [["bot", 38]], call: { s: 30 }, superseded: { source: "live", phase: "closed", msgs: [["bot", 36]], ops: [{ op: "reattempt", status: "done", min: 37 }] } },
    { source: "live", reason: B, failed: 45, msgs: [["bot", 46]], ops: [{ op: "reattempt", status: "pending", min: 55 }] }, // not landed
    { source: "live", reason: C, failed: 55, msgs: [["bot", 56]], ops: [{ op: "payment-mode", status: "noop", min: 60 }] }, // already prepaid: confirmed
    { source: "live", reason: A, failed: 60, msgs: [["bot", 61], ["desk", 105]], desk: [["takeover", 100]], call: { s: 61, keys: ["3"] } }, // pressed 3, and the desk still holds it
    { source: "live", reason: B, failed: 65, phase: "opted_out", msgs: [["bot", 66], ["customer", 70], ["bot", 70]] }, // opted out after the opener
    { source: "demo", reason: A, failed: 60, msgs: [["bot", 60], ["customer", 61], ["bot", 61]], ops: [{ op: "reattempt", status: "done", min: 62 }], tokens: [500, 100] },
    { source: "simulated", reason: C, failed: 70, msgs: [["bot", 71]] },
    { source: "simulated", reason: A, failed: -3 * 24 * 60, msgs: [["bot", 100], ["customer", 101], ["bot", 101]], ops: [{ op: "reattempt", status: "done", min: 102 }] }, // backlog, its customer played after go-live
    { tenant: evalTenant, source: "eval", reason: A, failed: 80, msgs: [["bot", 80]], ops: [{ op: "reattempt", status: "done", min: 85 }], tokens: [9999, 9999] },
  ];
  for (const r of rows) await seed(r);
  await w.db.insert(llmCalls).values({ conversationId: null, model: "m", outcome: "ok", ms: 1, promptTokens: 7777, completionTokens: 7777, at: at(0) });
  w.at(at(180).toISOString());
});
afterAll(() => w.close());

type Figures = Record<"eligible" | "contacted" | "post" | "within30" | "backlog" | "backlog_contacted" | "resolved" | "resolved_desk" | "replied" | "rescued" | "rescued_replied" | "rescued_reattempt" | "returned" | "sent" | "median_failed" | "median_opener" | "median_backlog", number>;
// The same figures, straight from the tables: one source list, NDRs that failed in the last `days` (0: all time).
async function fromSql(sources: string[], mode: "off" | "fresh" | "all", days: number) {
  const now = at(180).toISOString();
  const since = new Date(days > 0 ? Date.parse(now) - days * 24 * 60 * MIN : 0).toISOString();
  const landed = sql`o.status in ('done', 'noop', 'reconciled')`;
  const base = sql`
    with s as (
      select n.ndr_id, n.data ->> 'reason_code' as reason, (n.data ->> 'attempted_at')::timestamptz as failed_at, n.contacted_at, t.kind,
        c.id as cid, coalesce(c.source, 'live') as source, c.phase, c.needs_human,
        (select min(m.at) from messages m where m.conversation_id = c.id and m.author in ('bot', 'desk')) as opener_at,
        (select count(*) from messages m where m.conversation_id = c.id and m.author in ('bot', 'desk'))::int as sent,
        exists (select 1 from messages m where m.conversation_id = c.id and m.author = 'customer') or exists (select 1 from calls k where k.conversation_id = c.id and cardinality(k.keys) > 0) as replied,
        (select max(o.updated_at) from tms_operations o where o.conversation_id = c.id and ${landed} and o.op_type = 'rto') as rto_at,
        (select min(o.updated_at) from tms_operations o where o.conversation_id = c.id and ${landed} and o.op_type in ('reattempt', 'rto')) as resolved_at,
        (select exists (select 1 from timeline_events e where e.kind = 'desk_write' and e.detail ->> 'proposal_id' = o.proposal_id::text)
           from tms_operations o where o.conversation_id = c.id and ${landed} and o.op_type in ('reattempt', 'rto') order by o.updated_at limit 1) as by_desk
      from ndrs n
      join tenants t on t.id = n.tenant_id
      left join conversations c on c.tenant_id = n.tenant_id and c.ndr_id = n.ndr_id and c.outcome is distinct from 'superseded'
      where ((c.id is null and t.kind = 'live' and ${sources.includes("live")}) or c.source in ${sources}) and (n.data ->> 'attempted_at')::timestamptz >= ${since}::timestamptz
    ),
    f as (
      select s.*,
        (select min(o.updated_at) from tms_operations o where o.conversation_id = s.cid and ${landed} and o.op_type in ('reattempt', 'address', 'payment-mode') and o.updated_at > coalesce(s.rto_at, '-infinity')) as fixed_at,
        exists (select 1 from tms_operations o where o.conversation_id = s.cid and ${landed} and o.op_type = 'reattempt' and o.updated_at > coalesce(s.rto_at, '-infinity')) as booked
      from s
    ),
    e as (
      select *, opener_at is not null as contacted, fixed_at is not null as rescued, rto_at is not null and fixed_at is null as returned, failed_at < ${G}::timestamptz as backlog from f
      where case when cid is null then contacted_at is null and (${mode} = 'all' or (${mode} = 'fresh' and failed_at >= ${G}::timestamptz - interval '1 day'))
                 else not (phase = 'opted_out' and sent = 0) end
    )`;
  const [m] = rowsOf(
    await w.db.execute(sql`${base}
    select count(*)::int as eligible,
      count(*) filter (where contacted)::int as contacted,
      count(*) filter (where not backlog)::int as post,
      count(*) filter (where not backlog and opener_at <= failed_at + interval '30 minutes')::int as within30,
      count(*) filter (where backlog)::int as backlog,
      count(*) filter (where backlog and contacted)::int as backlog_contacted,
      count(*) filter (where contacted and resolved_at is not null)::int as resolved,
      count(*) filter (where contacted and resolved_at is not null and by_desk)::int as resolved_desk,
      count(*) filter (where contacted and replied)::int as replied,
      count(*) filter (where contacted and rescued)::int as rescued,
      count(*) filter (where contacted and rescued and replied)::int as rescued_replied,
      count(*) filter (where contacted and rescued and booked)::int as rescued_reattempt,
      count(*) filter (where contacted and returned)::int as returned,
      coalesce(sum(sent), 0)::int as sent,
      percentile_cont(0.5) within group (order by (extract(epoch from resolved_at - failed_at) / 60)::float8) filter (where contacted and resolved_at is not null and source <> 'simulated' and not backlog) as median_failed,
      percentile_cont(0.5) within group (order by (extract(epoch from resolved_at - opener_at) / 60)::float8) filter (where contacted and resolved_at is not null and source <> 'simulated' and not backlog) as median_opener,
      percentile_cont(0.5) within group (order by (extract(epoch from resolved_at - failed_at) / 60)::float8) filter (where contacted and resolved_at is not null and source <> 'simulated' and backlog) as median_backlog
    from e`),
  ) as Figures[];
  const [d] = rowsOf(
    await w.db.execute(sql`${base}
    select coalesce(sum(extract(epoch from coalesce(nxt, ${now}::timestamptz) - at) / 60), 0)::float8 as desk_min from (
      select a.action, a.at, lead(a.at) over (partition by a.conversation_id order by a.at) as nxt
      from audit_log a where a.action in ('takeover', 'handback') and a.conversation_id in (select cid from e)
    ) x where action = 'takeover'`),
  );
  const [k] = rowsOf(
    await w.db.execute(sql`${base}
    select coalesce(sum(ceil(duration_s / 60.0)), 0)::int as call_min from calls where conversation_id in (select cid from e)`),
  );
  const [t] = rowsOf(
    await w.db.execute(sql`${base}
    select coalesce(sum(prompt_tokens), 0)::int as p, coalesce(sum(completion_tokens), 0)::int as c from llm_calls where conversation_id in (select cid from e)`),
  );
  const hours = rowsOf(
    await w.db.execute(sql`${base}
    select extract(hour from (fixed_at at time zone 'UTC') + interval '330 minutes')::int as hour, count(*)::int as n from e where rescued group by 1`),
  );
  const reasons = rowsOf(
    await w.db.execute(sql`${base}
    select reason,
      count(*) filter (where rescued)::int as rescued,
      count(*) filter (where returned)::int as returned,
      count(*) filter (where not rescued and not returned and needs_human and phase not in ('closed', 'opted_out'))::int as desk,
      count(*) filter (where not rescued and not returned and not (coalesce(needs_human, false) and phase not in ('closed', 'opted_out')))::int as waiting
    from e group by reason order by reason`),
  );
  return { m: m as Figures, deskMin: Number(d?.desk_min), callMin: Number(k?.call_min), p: Number(t?.p), c: Number(t?.c), hours, reasons };
}

type Api = Metrics & { sources: string[]; days: number };
const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 1000) / 10 : null);
const near = (x: number | null, digits = 6) => (x === null ? null : expect.closeTo(x, digits));
// Every figure the page shows, against the SQL, in one comparison that names the view when it fails.
function same(api: Api, { m, deskMin, callMin, p, c, hours, reasons }: Awaited<ReturnType<typeof fromSql>>, view: string) {
  const messagesInr = m.sent * 0.115 * 1.18;
  const callsInr = callMin * 0.38 * 1.18;
  const bot = messagesInr + callsInr; // what a rescue costs before the model and the desk
  const llmPaidInr = ((p / 1e6) * 0.1 + (c / 1e6) * 0.5) * 92.35;
  const per = (inr: number) => near(m.rescued > 0 ? inr / m.rescued : null, 2);
  expect(api, view).toMatchObject({
    eligible: m.eligible,
    contacted: { n: m.contacted, of: m.eligible, pct: pct(m.contacted, m.eligible) },
    within30: { n: m.within30, of: m.post, pct: pct(m.within30, m.post) },
    backlog: { n: m.backlog, contacted: m.backlog_contacted },
    resolved: { n: m.resolved, of: m.contacted, pct: pct(m.resolved, m.contacted), bot: m.resolved - m.resolved_desk, desk: m.resolved_desk },
    rescued: { n: m.rescued, of: m.contacted, pct: pct(m.rescued, m.contacted), reattempt: m.rescued_reattempt, replied: { n: m.rescued_replied, of: m.replied, pct: pct(m.rescued_replied, m.replied) } },
    returned: { n: m.returned, of: m.contacted, pct: pct(m.returned, m.contacted) },
    medianMin: { fromFailed: near(m.median_failed), fromOpener: near(m.median_opener), backlog: near(m.median_backlog) },
    cost: {
      today: { withDesk: per(bot + deskMin * 2), withoutDesk: per(bot) },
      paid: { withDesk: per(llmPaidInr + bot + deskMin * 2), withoutDesk: per(llmPaidInr + bot) },
      parts: { llmTodayInr: 0, llmPaidInr: near(llmPaidInr), messagesInr: near(messagesInr), callsInr: near(callsInr), callMin, deskInr: near(deskMin * 2), deskMin: near(deskMin), sent: m.sent, promptTokens: p, completionTokens: c },
    },
    byHour: Array.from({ length: 24 }, (_, hour) => ({ hour, rescued: Number(hours.find((h) => h.hour === hour)?.n ?? 0) })),
    byReason: reasons,
  });
}

// The page asks for one source and a period (src/web/pages/metrics.tsx, through metricsPath), so T30 asks the same.
describe("T30: metrics on screen equal SQL on a seeded database", () => {
  it("the page's first view, live in the last 24 h: each figure and its count", async () => {
    const desk = await w.desk();
    const r = await desk.get(metricsPath("live", 1));
    expect(r.status).toBe(200);
    expect([r.body.sources, r.body.days]).toEqual([["live"], 1]);
    const s = await fromSql(["live"], "fresh", 1);
    same(r.body, s, "live, 1 day");

    // Worked out by hand from the seed, so the SQL above is checked too. Time to resolve runs to the write that closed
    // the NDR (its definition on the card): the undone return's return at 90, not the re-attempt at 119 that undid it.
    // From failed: 30, 40, 70, 48, 15; from the opener: 25, 37, 69, 47, 14.
    // Eight wrote or pressed a key, and four of them were rescued. The calls: 61 s and 30 s, billed as 2 and 1 minutes,
    // and one nobody answered.
    const { m, deskMin, callMin, p, c } = s;
    expect([m.eligible, m.contacted, m.post, m.within30, m.backlog, m.backlog_contacted]).toEqual([14, 13, 13, 11, 1, 1]);
    expect([m.resolved, m.resolved_desk, m.rescued, m.rescued_reattempt, m.returned]).toEqual([5, 1, 5, 3, 2]);
    expect([m.replied, m.rescued_replied, callMin]).toEqual([8, 4, 3]);
    expect([m.median_failed, m.median_opener, m.sent, deskMin, p, c]).toEqual([40, 37, 21, 100, 1000, 200]);
  });

  it("every view the page offers: each source and period, eval included (the Ops head's figures; no sign-in since 24 Dec)", async () => {
    const desk = await w.desk();
    for (const source of ["live", "demo", "simulated", "eval"] as const)
      for (const days of [1, 7, 0]) {
        const r = await desk.get(metricsPath(source, days));
        expect(r.body.sources, `${source}, ${days}`).toEqual([source]);
        same(r.body, await fromSql([source], "fresh", days), `${source}, ${days} days`);
      }

    // By hand: the period counts (the NDR that failed two days ago is in the last 7 days, not the last 24 h), and the
    // eval tenant's conversation shows under eval with its tokens.
    const week = await fromSql(["live"], "fresh", 7);
    expect([week.m.eligible, week.m.backlog, week.m.rescued]).toEqual([15, 2, 6]);
    expect([week.m.median_failed, week.m.median_backlog]).toEqual([40, 2886]); // two days of it from before go-live
    const e = await fromSql(["eval"], "fresh", 1);
    expect([e.m.eligible, e.m.resolved, e.p]).toEqual([1, 1, 9999]);
  });

  it("says on how many parcels our script answered for the customer, also when they are left out", async () => {
    const desk = await w.desk();
    const played = async (source: string, days: number) => (await desk.get(metricsPath(source, days))).body.played;
    expect(await Promise.all([played("simulated", 1), played("live", 1), played("live,demo,simulated", 0), played("live,demo", 0)])).toEqual([1, 1, 2, 2]);
  });

  it("what it looks up for each parcel is indexed: with 2,000 parcels booked, Home took 9.5 s without", async () => {
    const indexed = rowsOf(await w.db.execute(sql`select tablename as t, indexdef as def from pg_indexes where schemaname = 'public'`));
    const starts = (t: string, cols: string) => indexed.some((i) => i.t === t && String(i.def).includes(`(${cols}`));
    for (const t of ["messages", "calls", "audit_log", "tms_operations", "timeline_events"]) expect(starts(t, "conversation_id"), t).toBe(true);
    expect(starts("conversations", "tenant_id, ndr_id")).toBe(true);
  });

  it("eval traffic is never mixed in: it counts only when asked for", async () => {
    const desk = await w.desk();
    expect((await desk.get("/api/console/metrics")).body.sources).toEqual(["live", "demo", "simulated"]); // no source: all but eval
    expect((await desk.get(metricsPath("eval", 0))).body.eligible).toBeGreaterThan(0);
  });
});
