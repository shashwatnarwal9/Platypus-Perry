// Section 12's console API. It needs no sign-in (the user's ask, 24 Dec; docs/decisions.md): a visitor works as a desk of
// their own, and the ops password adds reveal and the eval conversations. The queue, one conversation, takeover and the
// desk's actions, reveal, Try it, metrics, and the live feed. Reads use stored records only; the desk's writes and Try it
// are the only TMS calls made from here.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { ACTIONS, allows, type BrandRules } from "../core/brand.js";
import type { Lang } from "../core/lang.js";
import { computeMetrics, type MetricRow } from "../core/metrics.js";
import type { OpType } from "../core/policy.js";
import { istDate } from "../core/slots.js";
import { addressText, promiseGuard } from "../core/templates.js";
import { type ConversationView, display, type HomeView, LANDED, type LiveFeedItem, type LiveRow, type LiveView, type QueueRow, RTO_REASONS, type Source, stageCounts, trackerSteps } from "../core/view.js";
import { BrandConfig, withDefaults } from "./brands.js";
import { chatToken } from "./crypto.js";
import type { OutreachMode } from "./feed.js";
import { claimNdr, deskMessage, deskWrite, type EngineDeps, handBack, simulateLoss, skipAhead, startConversation, takeOver } from "./engine.js";
import { log, maskPhones } from "./log.js";
import { auditLog, brandConfigs, conversations, llmCalls, messages, ndrs, shipments, tenants, timelineEvents, tmsOperations } from "./schema.js";

// Hears the "console" NOTIFY channel (migration 0004) and calls back with a conversation id; resolves to unlisten.
export type Listen = (onId: (id: string) => void) => Promise<() => Promise<void>>;
export interface ConsoleOpts {
  sessionSecret?: string | undefined; // SESSION_SECRET: blank or unset, a random key and sign-ins end at each restart
  opsPassword?: string | undefined; // OPS_PASSWORD: adds reveal and the eval conversations; without it nobody signs in
  liveTenantId?: string | undefined; // the TMS_API_KEY tenant: Try it makes its sandbox NDRs there
  secure: boolean; // Secure cookies (production)
  listen?: Listen | undefined;
  kickDue?: () => void; // run the due job now (Try it's "Skip ahead")
  goLiveAt?: Date | undefined; // NDRs that failed before this are the seeded backlog (metrics)
  outreachMode?: OutreachMode | undefined; // which live NDRs are eligible (metrics)
  usdInr?: number | undefined; // USD_INR (section 17): the paid LLM figure's dollar rate
}
interface Session {
  email: string; // the audit log's actor: the work email, or "Desk 3FA2" for a visitor who never signed in
  open: boolean; // never signed in: everything but reveal and the eval conversations
  exp: number;
}

const COOKIE = "ndr_session";
const SESSION_MS = 12 * 3_600_000;
const DESK_SOURCES: Source[] = ["live", "demo", "simulated"];
const ALL_SOURCES: Source[] = ["live", "demo", "simulated", "eval"];
const err = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });
const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const shortName = (name: string) => {
  const [first = "", ...rest] = name.trim().split(/\s+/u);
  const last = rest.at(-1);
  return last ? `${first} ${last[0]?.toUpperCase()}.` : first;
};
const sha = (s: string) => createHash("sha256").update(s).digest();
// db.execute gives postgres.js's row list in production and PGlite's { rows } in tests.
const rowsOf = (r: unknown) => (Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as Record<string, unknown>[];
const LANGS = new Set(["en", "hi", "hinglish", "ta"]);
const langOf = (c: string | null | undefined, preferred: string | null | undefined): Lang => {
  const l = c ?? preferred ?? "en";
  return (LANGS.has(l) ? l : "en") as Lang;
};

const SignIn = z.object({ email: z.email().max(200), password: z.string().min(1).max(200) });
const DeskText = z.object({ text: z.string().trim().min(1).max(2000) });
const Action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("book"), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u), slot: z.enum(["morning", "afternoon", "evening"]) }),
  // The TMS refuses a line1 under 5 characters (docs/tms-contract.md).
  z.object({ action: z.literal("address"), line1: z.string().trim().min(5).max(200), landmark: z.string().trim().max(120).nullable().optional(), pincode: z.string().regex(/^\d{6}$/u) }),
  z.object({ action: z.literal("prepaid") }),
  z.object({ action: z.literal("rto"), reason: z.enum(RTO_REASONS) }),
  z.object({ action: z.literal("optout") }),
]);
const REASONS = ["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "FUTURE_DELIVERY_REQUESTED", "CUSTOMER_REFUSED", "COD_NOT_READY"] as const;
const TryBody = z.object({ reason: z.enum(REASONS), language: z.enum(["en", "hi", "hinglish", "ta"]) });
// Test parcels get a plausible name in their language: the opener greets them by first name.
const TRY_NAME: Record<Lang, string> = { en: "Asha Verma", hi: "Ravi Sharma", hinglish: "Rohan Mehta", ta: "Kavitha Raman" };

export function consoleRoutes(engine: EngineDeps, o: ConsoleOpts) {
  const { db } = engine;
  const app = new Hono<{ Variables: { who: Session } }>();
  const secret = o.sessionSecret || randomBytes(32).toString("hex");
  const audit = (actor: string, action: string, conversationId: string | null, detail: Record<string, unknown> = {}) =>
    db.insert(auditLog).values({ actor, action, conversationId, detail, at: engine.now() });

  // ---- sign-in -----------------------------------------------------------------------------------------------
  const setSession = async (c: Context, s: Omit<Session, "exp">): Promise<Session> => {
    const session = { ...s, exp: Date.now() + SESSION_MS };
    await setSignedCookie(c, COOKIE, JSON.stringify(session), secret, { httpOnly: true, secure: o.secure, sameSite: "Lax", path: "/", maxAge: SESSION_MS / 1000 });
    return session;
  };
  const sessionOf = async (c: Context): Promise<Session | null> => {
    const raw = await getSignedCookie(c, secret, COOKIE);
    if (!raw) return null;
    try {
      const s = JSON.parse(raw) as Session;
      return typeof s.email === "string" && typeof s.open === "boolean" && typeof s.exp === "number" && s.exp > Date.now() ? s : null;
    } catch {
      return null;
    }
  };
  // ponytail: one failure counter for the whole process. 20 wrong passwords in 10 minutes close ops sign-in until
  // the window ends (the console still works without it); per-address counting if that ever locks out real people.
  let fails: number[] = [];
  // The console's own paths only: this app is mounted at /api, so "*" would also guard the eval hooks and the TMS
  // webhook, whose callers may send JSON as text/plain or with no content-type at all.
  app.use("/auth/*", csrf());
  app.use("/console/*", csrf());
  app.post("/auth/signin", async (c) => {
    const body = SignIn.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return err(400, "BAD_REQUEST", "Send a work email and the password.");
    if (!o.opsPassword) return err(503, "OPS_SIGNIN_OFF", "Ops sign-in isn't set up here. The console works without it.");
    fails = fails.filter((t) => t > Date.now() - 600_000);
    if (fails.length >= 20) return err(429, "TOO_MANY", "Too many wrong passwords. Try again in a few minutes.");
    if (!timingSafeEqual(sha(body.data.password), sha(o.opsPassword))) {
      fails.push(Date.now());
      return err(401, "BAD_PASSWORD", "That password isn't right.");
    }
    const email = body.data.email.trim().toLowerCase();
    await audit(email, "sign_in", null);
    await setSession(c, { email, open: false });
    return c.json({ email, open: false });
  });
  app.post("/auth/signout", (c) => {
    deleteCookie(c, COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  const api = new Hono<{ Variables: { who: Session } }>();
  api.use("*", async (c, next) => {
    // No session yet: the visitor becomes a desk of their own, named for the audit log. Nothing is stored until they act.
    const s = (await sessionOf(c)) ?? (await setSession(c, { email: `Desk ${randomBytes(2).toString("hex").toUpperCase()}`, open: true }));
    c.set("who", s);
    c.header("cache-control", "no-store");
    await next();
  });
  // Section 9.2 rule 7: "LLM degraded" while the model is unavailable, meaning none is configured or the last call
  // (the fallback's, when the main model failed) didn't answer. The rules carry the conversations meanwhile.
  api.get("/me", async (c) => {
    const [last] = engine.llm ? await db.select({ outcome: llmCalls.outcome }).from(llmCalls).orderBy(desc(llmCalls.at)).limit(1) : [];
    const llm = !engine.llm || (last && last.outcome !== "ok") ? "degraded" : "ok";
    return c.json({ email: c.get("who").email, open: c.get("who").open, llm });
  });

  // What a session may see: the desk with no sign-in everything but eval, where the evaluators' tests run and a
  // takeover would stop the bot mid-test; ops everything, eval only when asked.
  const visible = (s: Session): Source[] => (s.open ? DESK_SOURCES : ALL_SOURCES);
  // Who acted, as a session may see it: a signed-in person's work email stays off the open console ("Ops" in its
  // place); desk names like "Desk 3FA2" show as they are.
  const shown = (s: Session, actor: string | null) => (s.open && actor?.includes("@") ? "Ops" : actor);
  const shownDetail = (s: Session, d: Record<string, unknown>) => (typeof d.by === "string" ? { ...d, by: shown(s, d.by) } : d);
  const conversationFor = async (s: Session, id: string) => {
    if (!z.uuid().safeParse(id).success) return undefined;
    const [conv] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), inArray(conversations.source, visible(s))));
    return conv;
  };

  // ---- the queue -----------------------------------------------------------------------------------------------
  // Every NDR in the chosen sources with its latest conversation: one row per failed delivery. NDRs nobody has
  // contacted yet belong to the live tenant. ponytail: filters and order run in JS over at most a few thousand rows;
  // page in SQL past that.
  async function queueRows(sources: Source[], only?: string[]): Promise<QueueRow[]> {
    const ids = only && only.length > 0 ? sql`and c.id in (${sql.join(only.map((i) => sql`${i}::uuid`), sql`, `)})` : sql``;
    const res = await db.execute(sql`
      select n.ndr_id, n.awb, n.data, n.contacted_at, c.id, c.phase, c.needs_human, c.needs_human_reason, c.outcome, c.language,
             c.source, c.control_by, c.ctx -> 'facts' ->> 'status' as status, c.ctx -> 'facts' ->> 'paymentMode' as payment_mode,
             c.ctx ->> 'channel' as channel, m.author, m.text, m.understood ->> 'gloss_en' as gloss, m.at
      from ndrs n
      join tenants t on t.id = n.tenant_id
      -- The newest conversation, superseded or not: a restart of this NDR is newer than what it replaced, and an NDR
      -- whose conversation a later failed delivery replaced shows as closed, not as new (Gate 6 review).
      left join lateral (
        select * from conversations c where c.tenant_id = n.tenant_id and c.ndr_id = n.ndr_id
        order by c.created_at desc limit 1
      ) c on true
      left join lateral (select author, text, understood, at from messages m where m.conversation_id = c.id order by m.seq desc limit 1) m on true
      where ((c.id is null and t.kind = 'live' and ${sources.includes("live")}) or c.source in ${sources}) ${ids}`);
    const now = engine.now().getTime();
    return rowsOf(res).map((r) => {
      const n = r.data as { brand: string; reason_code: string; attempt_no: number; attempted_at: string; payment_mode: string; cod_amount: number; customer: { name: string; preferred_language: string | null } };
      const phase = r.id ? display({ phase: String(r.phase), needsHuman: Boolean(r.needs_human), outcome: (r.outcome as string | null) ?? null, status: (r.status as string | null) ?? undefined }) : "new";
      const failedAt = new Date(n.attempted_at).getTime();
      const contacted = r.contacted_at !== null || r.id !== null;
      const prepaid = String(r.payment_mode ?? n.payment_mode).startsWith("PREPAID");
      const who = r.author as "customer" | "bot" | "desk" | null;
      return {
        ndrId: String(r.ndr_id),
        awb: String(r.awb),
        id: (r.id as string | null) ?? null,
        customer: shortName(n.customer.name),
        brand: n.brand,
        reason: n.reason_code,
        lang: langOf(r.language as string | null, n.customer.preferred_language),
        phase,
        needsHumanReason: (r.needs_human_reason as string | null) ?? null,
        last: who ? { who, text: maskPhones(String((who === "customer" ? r.gloss : null) ?? r.text)), at: iso(r.at as Date) ?? "" } : null,
        failedAt: new Date(failedAt).toISOString(),
        attempt: n.attempt_no,
        cod: prepaid ? 0 : n.cod_amount,
        source: ((r.source as Source | null) ?? "live") as Source,
        channel: r.channel === "telegram" ? "telegram" : "web",
        controlBy: (r.control_by as string | null) ?? null,
        flags: {
          late30: !contacted && now - failedAt > 30 * 60_000,
          open2h: contacted && ["waiting", "needs_person"].includes(phase) && now - failedAt > 2 * 3_600_000,
        },
      } satisfies QueueRow;
    });
  }
  // Section 12's order: needs a human, then second attempts, then higher COD, then oldest.
  const order = (a: QueueRow, b: QueueRow) =>
    Number(b.phase === "needs_person") - Number(a.phase === "needs_person") || Number(b.attempt >= 2) - Number(a.attempt >= 2) || b.cod - a.cod || a.failedAt.localeCompare(b.failedAt);

  api.get("/queue", async (c) => {
    const who = c.get("who");
    const q = c.req.query();
    const asked = (q.source ?? "").split(",").filter((s): s is Source => (ALL_SOURCES as string[]).includes(s));
    const sources = asked.length > 0 ? asked.filter((s) => visible(who).includes(s)) : visible(who).filter((s) => s !== "eval");
    const only = q.ids ? q.ids.split(",").filter((i) => z.uuid().safeParse(i).success) : undefined;
    if (sources.length === 0 || (q.ids !== undefined && only?.length === 0)) return c.json({ rows: [], total: 0, needsPerson: 0, brands: [] });
    const all = await queueRows(sources, only);
    const needle = (q.q ?? "").trim().toUpperCase();
    const rows = all
      .filter(
        (r) =>
          (!q.phase || r.phase === q.phase) &&
          (!q.reason || r.reason === q.reason) &&
          (!q.brand || r.brand === q.brand) &&
          (!q.lang || r.lang === q.lang) &&
          (!q.channel || r.channel === q.channel) &&
          (!needle || r.awb.toUpperCase().includes(needle)) &&
          r.phase !== "closed",
      )
      .sort(order);
    return c.json({ now: engine.now().toISOString(), rows: rows.map((r) => ({ ...r, controlBy: shown(who, r.controlBy) })), total: rows.length, needsPerson: rows.filter((r) => r.phase === "needs_person").length, brands: [...new Set(all.map((r) => r.brand))].sort() });
  });

  // ---- one conversation ----------------------------------------------------------------------------------------
  async function view(conv: typeof conversations.$inferSelect): Promise<ConversationView> {
    const [n] = await db.select().from(ndrs).where(and(eq(ndrs.tenantId, conv.tenantId), eq(ndrs.ndrId, conv.ndrId ?? "")));
    const item = (n?.data ?? {}) as { attempted_at?: string; attempt_no?: number; customer?: { name: string; phone: string } };
    const ctx = conv.ctx as { facts: { first: string; name?: string; brand: string; item: string; amount: number; reason: string; remark: string; address: { line1: string; landmark: string | null; city: string; pincode: string }; paymentMode: string; status: string }; lang?: string; channel?: string; loseResponse?: boolean; brand?: BrandRules };
    const f = ctx.facts;
    const [thread, timeline, ops, [ship]] = await Promise.all([
      db.select().from(messages).where(eq(messages.conversationId, conv.id)).orderBy(asc(messages.seq)),
      // The timeline is the shipment's (section 1): an earlier conversation on this AWB keeps its events here. The ops
      // stay this conversation's: the Why panels and the tracker explain its own decisions.
      db.select().from(timelineEvents).where(and(eq(timelineEvents.tenantId, conv.tenantId), eq(timelineEvents.awb, conv.awb))).orderBy(asc(timelineEvents.id)),
      db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, conv.id)).orderBy(asc(tmsOperations.createdAt)),
      db.select().from(shipments).where(and(eq(shipments.tenantId, conv.tenantId), eq(shipments.awb, conv.awb))),
    ]);
    const pending = conv.pendingProposal as ConversationView["pending"];
    return {
      id: conv.id,
      awb: conv.awb,
      source: conv.source as Source,
      channel: ctx.channel === "telegram" ? "telegram" : "web",
      phase: conv.phase,
      display: display({ phase: conv.phase, needsHuman: conv.needsHuman, outcome: conv.outcome, status: f.status }),
      control: conv.control === "human" ? "human" : "bot",
      controlVersion: conv.controlVersion,
      controlBy: conv.controlBy,
      needsHuman: conv.needsHuman,
      needsHumanReason: conv.needsHumanReason,
      language: langOf(conv.language, ctx.lang),
      tags: conv.tags,
      customer: shortName(f.name ?? item.customer?.name ?? f.first),
      phone: maskPhones((item.customer?.phone ?? "").replace(/\D/gu, "").slice(-10)),
      address: { masked: `•••, ${f.address.city} ${f.address.pincode}`.trim(), city: f.address.city, pincode: f.address.pincode },
      brand: f.brand,
      item: f.item,
      cod: f.paymentMode.startsWith("PREPAID") ? 0 : f.amount,
      paymentMode: f.paymentMode,
      reason: f.reason,
      remark: f.remark,
      attempt: item.attempt_no ?? 1,
      failedAt: iso(item.attempted_at) ?? iso(conv.createdAt) ?? "",
      pending: pending ? { id: pending.id, ops: pending.ops } : null,
      nextActionAt: iso(conv.nextActionAt),
      reminderSentAt: iso(conv.reminderSentAt),
      createdAt: iso(conv.createdAt) ?? "",
      thread: thread.map((m) => {
        const u = m.understood as { gloss_en?: string; reader?: string } | null;
        return { seq: m.seq, author: m.author, text: maskPhones(m.text), at: iso(m.at) ?? "", gloss: u?.gloss_en ? maskPhones(u.gloss_en) : null, reader: u?.reader ?? null, templateIds: m.templateIds };
      }),
      timeline: timeline.map((e) => ({ id: e.id, kind: e.kind, detail: e.detail as Record<string, unknown>, at: iso(e.at) ?? "" })),
      ops: ops.map((x) => ({
        id: x.id,
        proposalId: x.proposalId,
        opType: x.opType as ConversationView["ops"][number]["opType"],
        body: x.body as Record<string, unknown>,
        key: x.idempotencyKey,
        status: x.status,
        attempts: x.attempts,
        error: x.error,
        createdAt: iso(x.createdAt) ?? "",
        updatedAt: iso(x.updatedAt) ?? "",
      })),
      shipment: ((ship?.state as { timeline?: { event: string; at: string }[] } | undefined)?.timeline ?? []).map((e) => ({ event: e.event, at: e.at })),
      token: chatToken(conv.id),
      simulateLoss: conv.source === "demo" && ctx.loseResponse === true,
      actions: Object.fromEntries(ACTIONS.map((a) => [a, allows(ctx.brand, a)])) as ConversationView["actions"],
      now: engine.now().toISOString(),
    };
  }
  const notFound = () => err(404, "NOT_FOUND", "No such conversation.");
  api.get("/conversations/:id", async (c) => {
    const who = c.get("who");
    const conv = await conversationFor(who, c.req.param("id"));
    if (!conv) return notFound();
    const v = await view(conv);
    return c.json({ ...v, controlBy: shown(who, v.controlBy), timeline: v.timeline.map((e) => ({ ...e, detail: shownDetail(who, e.detail) })) });
  });

  // ---- takeover and the desk's actions ---------------------------------------------------------------------------
  const fail = (who: Session, r: { status: number; code: string; holder?: string | null | undefined; reason?: string | undefined; brand?: string | undefined }) => {
    const holder = shown(who, r.holder ?? null);
    const message =
      r.code === "HELD"
        ? `${holder ?? "Someone else"} holds this conversation.`
        : r.code === "NOT_HOLDER"
          ? holder
            ? `${holder} holds this conversation.`
            : "Take over first."
          : r.code === "OPTED_OUT"
            ? "The customer opted out: nothing more can be sent."
            : r.code === "PROMISE"
              ? `Not sent: ${r.reason}. Nobody may promise a refund, a discount or free delivery.`
              : r.code === "NOT_ALLOWED"
                ? `${r.brand ?? "This brand"} doesn't allow this. Its settings are on the Brands page.`
                : r.code;
    return err(r.status, r.code, message);
  };
  api.post("/conversations/:id/takeover", async (c) => {
    const who = c.get("who");
    const conv = await conversationFor(who, c.req.param("id"));
    if (!conv) return notFound();
    const r = await takeOver(engine, conv.id, who.email);
    if (!r.ok) return fail(who, r);
    if (conv.control === "bot") await audit(who.email, "takeover", conv.id);
    return c.json(r);
  });
  api.post("/conversations/:id/handback", async (c) => {
    const who = c.get("who");
    const conv = await conversationFor(who, c.req.param("id"));
    if (!conv) return notFound();
    const r = await handBack(engine, conv.id, who.email);
    if (!r.ok) return fail(who, r);
    await audit(who.email, "handback", conv.id);
    return c.json(r);
  });
  api.post("/conversations/:id/messages", async (c) => {
    const who = c.get("who");
    const conv = await conversationFor(who, c.req.param("id"));
    if (!conv) return notFound();
    const body = DeskText.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return err(400, "BAD_REQUEST", 'Send {"text": string}, 1 to 2000 characters.');
    const r = await deskMessage(engine, conv.id, who.email, body.data.text);
    if (!r.ok) return fail(who, r);
    await audit(who.email, "desk_message", conv.id);
    return c.json(r);
  });
  api.post("/conversations/:id/actions", async (c) => {
    const who = c.get("who");
    const conv = await conversationFor(who, c.req.param("id"));
    if (!conv) return notFound();
    const body = Action.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return err(400, "BAD_REQUEST", body.error.issues[0]?.message ?? "Bad action.");
    const a = body.data;
    const r = await deskWrite(engine, conv.id, who.email, a.action === "address" ? { ...a, landmark: a.landmark ?? null } : a);
    if (!r.ok) return fail(who, r);
    await audit(who.email, "desk_write", conv.id, { action: a.action, outcome: r.outcome });
    return c.json(r);
  });
  api.post("/conversations/:id/reveal", async (c) => {
    const who = c.get("who");
    // A customer's phone and address stay behind the password: the console itself is open to anyone with the link.
    if (who.open) return err(403, "OPS_PASSWORD", "Showing a customer's phone and address needs the ops password.");
    const conv = await conversationFor(who, c.req.param("id"));
    if (!conv) return notFound();
    const [n] = await db.select().from(ndrs).where(and(eq(ndrs.tenantId, conv.tenantId), eq(ndrs.ndrId, conv.ndrId ?? "")));
    const f = (conv.ctx as { facts: { name?: string; first: string; address: { line1: string; landmark: string | null; city: string; pincode: string } } }).facts;
    const customer = (n?.data as { customer?: { name: string; phone: string } } | undefined)?.customer;
    await audit(who.email, "reveal", conv.id);
    return c.json({ name: f.name ?? customer?.name ?? f.first, phone: (customer?.phone ?? "").replace(/\D/gu, "").slice(-10), address: addressText(f.address, "en") });
  });

  // ---- Try it ----------------------------------------------------------------------------------------------------
  api.post("/try", async (c) => {
    const body = TryBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return err(400, "BAD_REQUEST", "Pick a reason and a language.");
    const tenant = o.liveTenantId ? await engine.tenant(o.liveTenantId) : undefined;
    if (!tenant) return err(503, "NO_TMS", "Try it needs the console's TMS key (TMS_API_KEY).");
    const tms = engine.tms(tenant);
    const deadline = engine.now().getTime() + 20_000;
    const { reason, language } = body.data;
    const made = await tms.sandboxNdr({ reason_code: reason, language, customer_name: TRY_NAME[language] }, { deadline });
    if (!made.ok) return err(503, "TMS_UNAVAILABLE", "The TMS didn't make a test parcel. Try again.");
    if (!(await claimNdr(engine, tenant, made.body))) return err(503, "TMS_UNAVAILABLE", "The test parcel couldn't start. Try again.");
    const shipment = await tms.shipment(made.body.awb, { deadline });
    if (!shipment.ok) return err(503, "TMS_UNAVAILABLE", "The TMS didn't answer. Try again.");
    const s = await startConversation(engine, tenant, made.body.awb, "demo", { item: made.body, shipment: shipment.body });
    if (!s.ok) return err(503, "TMS_UNAVAILABLE", "The test parcel couldn't start. Try again.");
    log("try_it", { conversation_id: s.conversationId, reason, lang: language });
    return c.json({ id: s.conversationId, token: chatToken(s.conversationId) });
  });
  api.post("/try/:id/skip", async (c) => {
    const conv = await conversationFor(c.get("who"), c.req.param("id"));
    if (conv?.source !== "demo") return notFound();
    if (!(await skipAhead(engine, conv.id))) return err(409, "NOTHING_DUE", "Nothing is waiting on this test now.");
    o.kickDue?.();
    return c.json({ ok: true });
  });
  api.post("/conversations/:id/simulate-loss", async (c) => {
    const conv = await conversationFor(c.get("who"), c.req.param("id"));
    if (conv?.source !== "demo") return notFound();
    const on = ((await c.req.json().catch(() => null)) as { on?: unknown } | null)?.on === true;
    await simulateLoss(engine, conv.id, on);
    return c.json({ on });
  });

  // ---- brands (section 13): the console's own TMS account's brands, editable in the console and audited -------------
  // Every brand the account has sent an NDR for, and any with a config.
  const noBrands = () => err(503, "NO_TMS", "Brands need the console's TMS key (TMS_API_KEY).");
  api.get("/brands", async (c) => {
    const tenantId = o.liveTenantId;
    if (!tenantId) return noBrands();
    const [rows, seen] = await Promise.all([
      db.select().from(brandConfigs).where(eq(brandConfigs.tenantId, tenantId)),
      db.selectDistinct({ brand: sql<string>`${ndrs.data} ->> 'brand'` }).from(ndrs).where(eq(ndrs.tenantId, tenantId)),
    ]);
    const names = [...new Set([...seen.map((r) => r.brand), ...rows.map((r) => r.brand)])].filter(Boolean).sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));
    const brands = names.map((brand) => {
      const row = rows.find((r) => r.brand === brand);
      return { brand, custom: Boolean(row), config: withDefaults(brand, row?.config ?? {}, engine.cfg), changedBy: shown(c.get("who"), row?.updatedBy ?? null), changedAt: iso(row?.updatedAt) };
    });
    return c.json({ brands });
  });
  api.post("/brands/:brand", async (c) => {
    const who = c.get("who");
    const tenantId = o.liveTenantId;
    if (!tenantId) return noBrands();
    const brand = c.req.param("brand").trim();
    if (!brand || brand.length > 100) return err(400, "BAD_REQUEST", "No such brand.");
    const body = BrandConfig.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return err(400, "BAD_REQUEST", body.error.issues[0]?.message ?? "Bad config.");
    const next = body.data;
    // These words go to customers: the same guard as every message (section 11.4).
    for (const text of [next.displayName, ...Object.values(next.deskContact)]) {
      const g = promiseGuard(text ?? "", { strict: true });
      if (!g.ok) return err(422, "PROMISE", `Not saved: ${g.reason}. Nobody may promise a refund, a discount or free delivery.`);
    }
    const [row] = await db.select().from(brandConfigs).where(and(eq(brandConfigs.tenantId, tenantId), eq(brandConfigs.brand, brand)));
    const before = withDefaults(brand, row?.config ?? {}, engine.cfg);
    const changes = Object.fromEntries(
      // Compared as values: jsonb keeps keys in its own order.
      (Object.keys(next) as (keyof typeof next)[]).filter((k) => !isDeepStrictEqual(before[k], next[k])).map((k) => [k, [before[k], next[k]]]),
    );
    if (Object.keys(changes).length === 0) return c.json({ brand, config: before, changedBy: shown(who, row?.updatedBy ?? null), changedAt: iso(row?.updatedAt) });
    const at = engine.now();
    await db
      .insert(brandConfigs)
      .values({ tenantId, brand, config: next, updatedBy: who.email, updatedAt: at })
      .onConflictDoUpdate({ target: [brandConfigs.tenantId, brandConfigs.brand], set: { config: next, updatedBy: who.email, updatedAt: at } });
    await audit(who.email, "brand_config", null, { brand, changes });
    return c.json({ brand, config: next, changedBy: who.email, changedAt: iso(at) });
  });
  api.get("/brands/:brand/history", async (c) => {
    const brand = c.req.param("brand").trim();
    const rows = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "brand_config"), sql`${auditLog.detail} ->> 'brand' = ${brand}`))
      .orderBy(desc(auditLog.at), desc(auditLog.id));
    return c.json({ history: rows.map((r) => ({ by: shown(c.get("who"), r.actor), at: iso(r.at), changes: (r.detail as { changes?: unknown }).changes ?? {} })) });
  });

  // ---- metrics (section 12): the counts beside every percentage, per source ------------------------------------
  api.get("/metrics", async (c) => {
    const who = c.get("who");
    const asked = (c.req.query("source") ?? "").split(",").filter((s): s is Source => (ALL_SOURCES as string[]).includes(s));
    const sources = asked.length > 0 ? asked.filter((s) => visible(who).includes(s)) : visible(who).filter((s) => s !== "eval");
    const days = Number(c.req.query("days") ?? 0) || 0; // 0: all time
    return c.json(await metricsFor(sources, days));
  });
  async function metricsFor(sources: Source[], days: number) {
    const now = engine.now();
    const since = days > 0 ? new Date(now.getTime() - days * 86_400_000) : new Date(0);
    const rows = sources.length === 0 ? [] : await metricRows(sources, since);
    const [live] = o.liveTenantId ? await db.select({ at: tenants.createdAt }).from(tenants).where(eq(tenants.id, o.liveTenantId)) : [];
    const goLive = o.goLiveAt ?? live?.at ?? new Date(0);
    const tokens = await db
      .select({ p: sql<number>`coalesce(sum(${llmCalls.promptTokens}), 0)`, c: sql<number>`coalesce(sum(${llmCalls.completionTokens}), 0)` })
      .from(llmCalls)
      .where(inArray(llmCalls.conversationId, rows.length > 0 ? rows.flatMap((r) => (r.id ? [r.id] : [])) : ["00000000-0000-0000-0000-000000000000"]));
    return { sources, days, ...computeMetrics(rows, { goLive: goLive.toISOString(), now: now.toISOString(), mode: o.outreachMode ?? "fresh", promptTokens: Number(tokens[0]?.p ?? 0), completionTokens: Number(tokens[0]?.c ?? 0), usdInr: o.usdInr }) };
  }
  // One row per NDR in scope: when it failed, when we first wrote, the writes that landed, messages sent, desk time.
  async function metricRows(sources: Source[], since: Date): Promise<MetricRow[]> {
    const res = await db.execute(sql`
      select n.ndr_id, c.id, n.contacted_at is not null as claimed, coalesce(c.source, 'live') as source, n.data ->> 'attempted_at' as failed_at, n.data ->> 'reason_code' as reason,
        c.phase, c.needs_human, c.outcome, c.ctx -> 'facts' ->> 'status' as status,
        (select min(m.at) from messages m where m.conversation_id = c.id and m.author <> 'customer') as opener_at,
        (select count(*) from messages m where m.conversation_id = c.id and m.author <> 'customer')::int as sent,
        (select coalesce(json_agg(json_build_object('op', o.op_type, 'status', o.status, 'at', o.updated_at, 'desk', exists (
            select 1 from timeline_events e where e.conversation_id = c.id and e.kind = 'desk_write' and e.detail ->> 'proposal_id' = o.proposal_id::text))
          order by o.updated_at), '[]'::json)
         from tms_operations o where o.conversation_id = c.id) as ops,
        (select coalesce(json_agg(json_build_object('action', a.action, 'at', a.at) order by a.at), '[]'::json)
         from audit_log a where a.conversation_id = c.id and a.action in ('takeover', 'handback')) as desk
      from ndrs n
      join tenants t on t.id = n.tenant_id
      left join lateral (
        select * from conversations c where c.tenant_id = n.tenant_id and c.ndr_id = n.ndr_id and coalesce(c.outcome, '') <> 'superseded'
        order by c.created_at desc limit 1
      ) c on true
      where ((c.id is null and t.kind = 'live' and ${sources.includes("live")}) or c.source in ${sources})
        and (n.data ->> 'attempted_at')::timestamptz >= ${since.toISOString()}::timestamptz`);
    return rowsOf(res).map((r) => ({
      id: (r.id as string | null) ?? null,
      source: r.source as Source,
      reason: String(r.reason ?? ""),
      phase: (r.phase as string | null) ?? null,
      needsHuman: Boolean(r.needs_human),
      outcome: (r.outcome as string | null) ?? null,
      status: (r.status as string | null) ?? null,
      failedAt: iso(r.failed_at as string) ?? "",
      openerAt: iso(r.opener_at as string | null),
      sent: Number(r.sent ?? 0),
      claimed: Boolean(r.claimed),
      ops: ((typeof r.ops === "string" ? JSON.parse(r.ops) : r.ops) as { op: string; status: string; at: string; desk: boolean }[]).map((x) => ({ ...x, at: iso(x.at) ?? "" })),
      desk: ((typeof r.desk === "string" ? JSON.parse(r.desk) : r.desk) as { action: string; at: string }[]).map((x) => ({ ...x, at: iso(x.at) ?? "" })),
    }));
  }

  // ---- live tracking (UI §7): each open shipment's tracker, the stage counts over them, the latest events --------
  // The tracker is trackerSteps() on the same records as the conversation page, read in bulk.
  // ponytail: the newest 200 open shipments by last activity; page past that.
  api.get("/live", async (c) => {
    const who = c.get("who");
    const sources = visible(who).filter((s) => s !== "eval");
    const open = (await queueRows(sources)).filter((r) => r.id !== null && r.phase !== "closed");
    const lastAt = (r: QueueRow) => r.last?.at || r.failedAt;
    const top = open.sort((a, b) => lastAt(b).localeCompare(lastAt(a))).slice(0, 200);
    const ids = top.map((r) => r.id as string);
    const none = ["00000000-0000-0000-0000-000000000000"];
    const [convs, firsts, ops, replays, ships, events] = await Promise.all([
      db.select().from(conversations).where(inArray(conversations.id, ids.length > 0 ? ids : none)),
      db
        .select({
          id: messages.conversationId,
          opener: sql<Date | null>`min(${messages.at}) filter (where ${messages.author} <> 'customer')`,
          reply: sql<Date | null>`min(${messages.at}) filter (where ${messages.author} = 'customer')`,
          lastBot: sql<Date | null>`max(${messages.at}) filter (where ${messages.author} <> 'customer')`,
        })
        .from(messages)
        .where(inArray(messages.conversationId, ids.length > 0 ? ids : none))
        .groupBy(messages.conversationId),
      db.select().from(tmsOperations).where(inArray(tmsOperations.conversationId, ids.length > 0 ? ids : none)).orderBy(asc(tmsOperations.createdAt)),
      db
        .select({ conversationId: timelineEvents.conversationId, kind: timelineEvents.kind, detail: timelineEvents.detail })
        .from(timelineEvents)
        .where(and(inArray(timelineEvents.conversationId, ids.length > 0 ? ids : none), eq(timelineEvents.kind, "tms_attempt"), sql`${timelineEvents.detail} ->> 'replayed' = 'true'`)),
      db.select({ tenantId: shipments.tenantId, awb: shipments.awb, state: shipments.state }).from(shipments).where(inArray(shipments.awb, top.length > 0 ? top.map((r) => r.awb) : ["-"])),
      // The feed: openers, replies, handoffs, the TMS's answers, replays and opt-outs. Read-backs and replies stay out.
      db.execute(sql`
        select e.id, e.conversation_id, e.awb, e.kind, e.detail, e.at, c.language, o.op_type, o.body
        from timeline_events e
        join conversations c on c.id = e.conversation_id
        left join tms_operations o on o.id::text = e.detail ->> 'operation_id'
        where c.source in ${sources}
          and (e.kind in ('message_in', 'reminder', 'needs_human', 'opted_out', 'takeover', 'handback', 'desk_write', 'tms_write', 'late_confirmation')
            or (e.kind = 'message_out' and e.detail -> 'templates' @> '["open.greet"]'::jsonb)
            or (e.kind = 'tms_attempt' and (e.detail ->> 'replayed' = 'true' or e.detail ->> 'status' = 'lost')))
        order by e.id desc limit 30`),
    ]);
    const conv = new Map(convs.map((x) => [x.id, x]));
    const first = new Map(firsts.map((x) => [x.id, x]));
    const rows = top.flatMap((r): LiveRow[] => {
      const cv = conv.get(r.id as string);
      if (!cv) return [];
      const m = first.get(cv.id);
      const mine = ops.filter((o) => o.conversationId === cv.id);
      const ship = ships.find((s) => s.tenantId === cv.tenantId && s.awb === cv.awb);
      const steps = trackerSteps({
        failedAt: r.failedAt,
        phase: cv.phase,
        nextActionAt: iso(cv.nextActionAt),
        reminderSentAt: iso(cv.reminderSentAt),
        thread: [...(m?.opener ? [{ author: "bot" as const, at: iso(m.opener) ?? "" }] : []), ...(m?.reply ? [{ author: "customer" as const, at: iso(m.reply) ?? "" }] : [])],
        timeline: replays.filter((e) => e.conversationId === cv.id).map((e) => ({ kind: e.kind, detail: e.detail as Record<string, unknown> })),
        ops: mine.map((o) => ({ id: o.id, opType: o.opType as OpType, status: o.status, createdAt: iso(o.createdAt) ?? "", updatedAt: iso(o.updatedAt) ?? "" })),
        shipment: ((ship?.state as { timeline?: { event: string; at: string }[] } | undefined)?.timeline ?? []).map((e) => ({ event: e.event, at: e.at })),
      });
      const slot = mine.filter((o) => o.opType === "reattempt" && LANDED.has(o.status)).at(-1)?.body as { date: string; slot: string } | undefined;
      return [
        {
          id: cv.id,
          awb: r.awb,
          brand: r.brand,
          lang: r.lang,
          source: r.source,
          display: r.phase,
          needsHumanReason: r.needsHumanReason,
          steps,
          waitingYesSince: cv.pendingProposal ? iso(m?.lastBot) : null,
          nextActionAt: iso(cv.nextActionAt),
          lastBotAt: iso(m?.lastBot),
          booked: slot ? { date: slot.date, slot: slot.slot } : null,
          lastAt: lastAt(r),
        },
      ];
    });
    const feed = rowsOf(events).map(
      (e): LiveFeedItem => ({
        id: Number(e.id),
        conversationId: String(e.conversation_id),
        awb: String(e.awb),
        lang: langOf(e.language as string | null, null),
        kind: String(e.kind),
        detail: shownDetail(who, (typeof e.detail === "string" ? JSON.parse(e.detail) : e.detail) as Record<string, unknown>),
        at: iso(e.at as Date) ?? "",
        op: e.op_type ? { opType: e.op_type as OpType, body: (typeof e.body === "string" ? JSON.parse(e.body) : e.body) as Record<string, unknown> } : null,
      }),
    );
    return c.json({ now: engine.now().toISOString(), total: open.length, rows, stages: stageCounts(rows.map((r) => r.steps)), feed } satisfies LiveView);
  });

  // ---- Home (UI §7, §10): public, so numbers only, over every source but eval (what Live tracking shows ops) ------
  // Double bookings come from the write ledger: a re-attempt the TMS accepted more than once without a replay (a lost
  // answer was accepted too). The ledger holds one re-attempt per proposal, so this is what could go wrong.
  // ponytail: one answer per 10 s by the engine's clock, so a busy or hostile page costs one read per 10 s.
  const HOME: Source[] = ["live", "demo", "simulated"];
  let home: { at: number; p: Promise<HomeView> } | null = null;
  app.get("/home", async (c) => {
    const at = engine.now().getTime();
    if (!home || at - home.at >= 10_000) {
      const p = homeView();
      home = { at, p };
      p.catch(() => {
        if (home?.p === p) home = null;
      });
    }
    return c.json(await home.p);
  });
  async function homeView(): Promise<HomeView> {
    const day = `${istDate(engine.now())}T00:00:00+05:30`;
    const [m, rows, doubles, today] = await Promise.all([
      metricsFor(HOME, 0),
      queueRows(HOME),
      db.execute(sql`
        select count(distinct d.tenant_id::text || ':' || d.awb)::int as n from (
          select o.tenant_id, o.awb from tms_operations o
          join conversations c on c.id = o.conversation_id
          join timeline_events e on e.kind = 'tms_attempt' and e.detail ->> 'operation_id' = o.id::text
          where c.source in ${HOME} and o.op_type = 'reattempt' and e.detail ->> 'status' in ('200', 'lost') and e.detail ->> 'replayed' = 'false'
          group by o.id, o.tenant_id, o.awb having count(*) > 1
        ) d`),
      db.execute(sql`
        select k, count(distinct id)::int as n from (
          select o.op_type as k, o.conversation_id as id from tms_operations o join conversations c on c.id = o.conversation_id
          where c.source in ${HOME} and o.status in ${[...LANDED]} and o.updated_at >= ${day}::timestamptz
          union all
          select e.kind, e.conversation_id from timeline_events e join conversations c on c.id = e.conversation_id
          where c.source in ${HOME} and e.at >= ${day}::timestamptz
            and (e.kind = 'opted_out' or (e.kind = 'needs_human' and e.detail ->> 'reason' = 'asked_for_human'))
        ) x group by k`),
    ]);
    const open = rows.filter((r) => r.id !== null && r.phase !== "closed" && r.phase !== "stopped");
    const n = (k: string) => Number(rowsOf(today).find((r) => r.k === k)?.n ?? 0);
    return {
      rescued: m.rescued.n,
      contacted: m.contacted.n,
      waiting: open.filter((r) => r.phase === "waiting" && !r.controlBy).length,
      desk: open.filter((r) => r.phase === "needs_person" || r.controlBy).length,
      doubles: Number(rowsOf(doubles)[0]?.n ?? 0),
      today: { newTime: n("reattempt"), newAddress: n("address"), payOnline: n("payment-mode"), sendBack: n("rto"), person: n("needs_human"), stop: n("opted_out") },
    };
  }

  // ---- the live feed (section 12): ids of changed conversations; the page refetches them -------------------------
  const subs = new Set<(id: string) => void>();
  const closers = new Set<() => void>();
  let listening: Promise<unknown> | null = null;
  const hear = () => {
    if (!o.listen || listening) return;
    listening = o.listen((id) => {
      for (const s of subs) s(id);
    }).catch((e) => {
      log("listen_error", { error: (e as Error).name });
      listening = null;
    });
  };
  api.get("/events", (c) =>
    streamSSE(c, async (stream) => {
      const changed = new Set<string>();
      const sub = (id: string) => changed.add(id);
      subs.add(sub);
      hear();
      let stop: () => void = () => {};
      const done = new Promise<void>((r) => {
        stop = r;
      });
      stream.onAbort(stop);
      closers.add(stop);
      // live false: no LISTEN here, so the page polls every 15 s instead (section 12's fallback).
      await stream.writeSSE({ event: "hello", data: JSON.stringify({ live: Boolean(o.listen) }) });
      const flush = setInterval(() => {
        if (changed.size === 0) return;
        const ids = [...changed];
        changed.clear();
        void stream.writeSSE({ event: "changed", data: JSON.stringify({ ids }) });
      }, 250);
      const ping = setInterval(() => void stream.write(": ping\n\n"), 15_000); // keeps proxies from closing it
      await done;
      clearInterval(flush);
      clearInterval(ping);
      subs.delete(sub);
      closers.delete(stop);
    }),
  );

  app.route("/console", api);
  return {
    app,
    // Shutdown: end every open event stream, so the server can close.
    close: () => {
      for (const stop of closers) stop();
    },
  };
}
