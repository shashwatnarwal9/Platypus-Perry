// The console API. Nobody signs in (docs/decisions.md): each visitor works as a desk
// of their own, named for the audit log. The queue, one conversation, takeover and the desk's actions, reveal, test
// parcels, metrics, and the live feed. Reads use stored records only; the desk's writes and test parcels are the only
// TMS calls made from here.
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { getSignedCookie, setSignedCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { ACTIONS, allows, type BrandRules } from "../core/brand.js";
import type { Lang } from "../core/lang.js";
import { computeMetrics, type MetricRow } from "../core/metrics.js";
import type { OpType } from "../core/policy.js";
import { istDate } from "../core/slots.js";
import { addressText, promiseGuard } from "../core/templates.js";
import { CALL_STEPS, type ConversationView, type Display, display, type HomeView, LANDED, type LiveFeedItem, type LiveRow, type LiveView, type QueueRow, RTO_REASONS, type Source, stageCounts, trackerSteps } from "../core/view.js";
import { BrandConfig, withDefaults } from "./brands.js";
import { addTestPerson, callFigures, callNow, callsView, testCallInProgress, typedRefusal, type VoiceCfg } from "./calls.js";
import { chatToken, telegramStart } from "./crypto.js";
import type { OutreachMode } from "./feed.js";
import { claimNdr, deskMessage, deskWrite, type EngineDeps, handBack, PHONE_DESK, SILENT, startConversation, takeOver } from "./engine.js";
import { log, maskPhones } from "./log.js";
import { auditLog, brandConfigs, conversations, llmCalls, messages, ndrs, shipments, tenants, timelineEvents, tmsOperations } from "./schema.js";
import { mobile } from "./voice.js";

// Hears the "console" NOTIFY channel (migration 0004) and calls back with a conversation id; resolves to unlisten.
export type Listen = (onId: (id: string) => void) => Promise<() => Promise<void>>;
export interface ConsoleOpts {
  sessionSecret?: string | undefined; // SESSION_SECRET: blank or unset, a random key and each restart renames every desk
  liveTenantId?: string | undefined; // the TMS_API_KEY tenant: test parcels are its sandbox NDRs
  secure: boolean; // Secure cookies (production)
  listen?: Listen | undefined;
  goLiveAt?: Date | undefined; // NDRs that failed before this are the seeded backlog (metrics)
  outreachMode?: OutreachMode | undefined; // which live NDRs are eligible (metrics)
  usdInr?: number | undefined; // USD_INR: the paid LLM figure's dollar rate
  telegram?: { readonly username: string | null } | undefined; // the bot, once it answers: the Customers page's start link
  voice?: VoiceCfg | undefined; // Ring Rescue: Twilio's settings; without them the tab says calls are off
}
interface Session {
  email: string; // the audit log's actor: "Desk 3FA2"
  exp: number;
}

const COOKIE = "ndr_session";
const SESSION_MS = 12 * 3_600_000;
const DESK_SOURCES: Source[] = ["live", "demo", "simulated"];
const ALL_SOURCES: Source[] = ["live", "demo", "simulated", "eval"]; // eval: in the metrics only
const err = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });
const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const shortName = (name: string) => {
  const [first = "", ...rest] = name.trim().split(/\s+/u);
  const last = rest.at(-1);
  return last ? `${first} ${last[0]?.toUpperCase()}.` : first;
};
// db.execute gives postgres.js's row list in production and PGlite's { rows } in tests.
const rowsOf = (r: unknown) => (Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as Record<string, unknown>[];
const LANGS = new Set(["en", "hi", "hinglish", "ta"]);
const langOf = (c: string | null | undefined, preferred: string | null | undefined): Lang => {
  const l = c ?? preferred ?? "en";
  return (LANGS.has(l) ? l : "en") as Lang;
};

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

  // ---- the desk's session ----------------------------------------------------------------------------------------
  const setSession = async (c: Context, s: Omit<Session, "exp">): Promise<Session> => {
    const session = { ...s, exp: Date.now() + SESSION_MS };
    await setSignedCookie(c, COOKIE, JSON.stringify(session), secret, { httpOnly: true, secure: o.secure, sameSite: "Lax", path: "/", maxAge: SESSION_MS / 1000 });
    return session;
  };
  const sessionOf = async (c: Context): Promise<Session | null> => {
    const raw = await getSignedCookie(c, secret, COOKIE);
    if (!raw) return null;
    try {
      // An ops sign-in from before 24 Dec ("open": false, a work email) is no session now: it gets a desk name.
      const s = JSON.parse(raw) as Session & { open?: boolean };
      return typeof s.email === "string" && typeof s.exp === "number" && s.exp > Date.now() && s.open !== false ? s : null;
    } catch {
      return null;
    }
  };
  // The console's own paths only: this app is mounted at /api, so "*" would also guard the eval hooks and the TMS
  // webhook, whose callers may send JSON as text/plain or with no content-type at all.
  app.use("/console/*", csrf());

  const api = new Hono<{ Variables: { who: Session } }>();
  api.use("*", async (c, next) => {
    // No session yet: the visitor becomes a desk of their own, named for the audit log. Nothing is stored until they act.
    const s = (await sessionOf(c)) ?? (await setSession(c, { email: `Desk ${randomBytes(2).toString("hex").toUpperCase()}` }));
    c.set("who", s);
    c.header("cache-control", "no-store");
    await next();
  });
  // "LLM degraded" while the model is unavailable, meaning none is configured or the last call
  // (the fallback's, when the main model failed) didn't answer. The rules carry the conversations meanwhile.
  api.get("/me", async (c) => {
    const [last] = engine.llm ? await db.select({ outcome: llmCalls.outcome }).from(llmCalls).orderBy(desc(llmCalls.at)).limit(1) : [];
    const llm = !engine.llm || (last && last.outcome !== "ok") ? "degraded" : "ok";
    return c.json({ email: c.get("who").email, llm });
  });

  // Who acted, as the desk sees it: a work email from an ops sign-in before 24 Dec stays off the console ("Ops" in its
  // place); desk names like "Desk 3FA2" show as they are.
  const shown = (actor: string | null) => (actor?.includes("@") ? "Ops" : actor);
  const shownDetail = (d: Record<string, unknown>) => (typeof d.by === "string" ? { ...d, by: shown(d.by) } : d);
  // Never an eval conversation: the evaluators' tests run there, and a takeover would stop the bot mid-test.
  const conversationFor = async (id: string) => {
    if (!z.uuid().safeParse(id).success) return undefined;
    const [conv] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), inArray(conversations.source, DESK_SOURCES)));
    return conv;
  };

  // ---- the queue -----------------------------------------------------------------------------------------------
  // Every NDR in the chosen sources with its latest conversation: one row per failed delivery. NDRs nobody has
  // contacted yet belong to the live tenant. Known limit: filters and order run in JS over at most a few thousand rows;
  // page in SQL past that.
  async function queueRows(sources: Source[], only?: string[]): Promise<QueueRow[]> {
    const ids = only && only.length > 0 ? sql`and c.id in (${sql.join(only.map((i) => sql`${i}::uuid`), sql`, `)})` : sql``;
    const res = await db.execute(sql`
      select n.ndr_id, n.awb, n.data, n.contacted_at, c.id, c.phase, c.needs_human, c.needs_human_reason, c.outcome, c.language,
             c.source, c.control_by, c.ctx -> 'facts' ->> 'status' as status, c.ctx -> 'facts' ->> 'paymentMode' as payment_mode,
             c.telegram_chat_id is not null as telegram, m.author, m.text, m.understood ->> 'gloss_en' as gloss, m.at,
             exists (select 1 from calls k where k.conversation_id = c.id and k.dialled_at is not null) as phoned
      from ndrs n
      join tenants t on t.id = n.tenant_id
      -- The newest conversation, superseded or not: a restart of this NDR is newer than what it replaced, and an NDR
      -- whose conversation a later failed delivery replaced shows as closed, not as new.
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
        channel: r.phoned ? "phone" : r.telegram ? "telegram" : "web",
        controlBy: (r.control_by as string | null) ?? null,
        flags: {
          late30: !contacted && now - failedAt > 30 * 60_000,
          open2h: contacted && ["waiting", "needs_person"].includes(phase) && now - failedAt > 2 * 3_600_000,
        },
      } satisfies QueueRow;
    });
  }
  // Queue order: needs a human, then second attempts, then higher COD, then oldest. Among those who need a human,
  // whoever pressed 3 on Ring Rescue's call comes first (the team was promised to them shortly), then whoever answered
  // us and got stuck, then the silent: the desk's minutes go furthest with someone who is there.
  const urgent = (r: QueueRow) => (r.phase !== "needs_person" ? 0 : r.needsHumanReason === PHONE_DESK ? 3 : SILENT.has(r.needsHumanReason ?? "") ? 1 : 2);
  const order = (a: QueueRow, b: QueueRow) => urgent(b) - urgent(a) || Number(b.attempt >= 2) - Number(a.attempt >= 2) || b.cod - a.cod || a.failedAt.localeCompare(b.failedAt);

  api.get("/queue", async (c) => {
    const q = c.req.query();
    const asked = (q.source ?? "").split(",").filter((s): s is Source => (ALL_SOURCES as string[]).includes(s));
    const sources = asked.length > 0 ? asked.filter((s) => DESK_SOURCES.includes(s)) : DESK_SOURCES;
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
    return c.json({ now: engine.now().toISOString(), rows: rows.map((r) => ({ ...r, controlBy: shown(r.controlBy) })), total: rows.length, needsPerson: rows.filter((r) => r.phase === "needs_person").length, brands: [...new Set(all.map((r) => r.brand))].sort() });
  });

  // ---- one conversation ----------------------------------------------------------------------------------------
  async function view(conv: typeof conversations.$inferSelect): Promise<ConversationView> {
    const [n] = await db.select().from(ndrs).where(and(eq(ndrs.tenantId, conv.tenantId), eq(ndrs.ndrId, conv.ndrId ?? "")));
    const item = (n?.data ?? {}) as { attempted_at?: string; attempt_no?: number; customer?: { name: string; phone: string } };
    const ctx = conv.ctx as { facts: { first: string; name?: string; brand: string; item: string; amount: number; reason: string; remark: string; address: { line1: string; landmark: string | null; city: string; pincode: string }; paymentMode: string; status: string }; lang?: string; brand?: BrandRules };
    const f = ctx.facts;
    const [thread, timeline, ops, [ship]] = await Promise.all([
      db.select().from(messages).where(eq(messages.conversationId, conv.id)).orderBy(asc(messages.seq)),
      // The timeline is the shipment's: an earlier conversation on this AWB keeps its events here. The ops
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
      channel: conv.telegramChatId ? "telegram" : "web", // where the customer is now: a chat that left, or blocked the bot, is web again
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
      telegram: o.telegram?.username ? { link: `https://t.me/${o.telegram.username}?start=${telegramStart(conv.id)}`, linked: conv.telegramChatId !== null } : null,
      actions: Object.fromEntries(ACTIONS.map((a) => [a, allows(ctx.brand, a)])) as ConversationView["actions"],
      now: engine.now().toISOString(),
    };
  }
  const notFound = () => err(404, "NOT_FOUND", "No such conversation.");
  api.get("/conversations/:id", async (c) => {
    const conv = await conversationFor(c.req.param("id"));
    if (!conv) return notFound();
    const v = await view(conv);
    return c.json({ ...v, controlBy: shown(v.controlBy), timeline: v.timeline.map((e) => ({ ...e, detail: shownDetail(e.detail) })) });
  });

  // ---- takeover and the desk's actions ---------------------------------------------------------------------------
  const fail = (r: { status: number; code: string; holder?: string | null | undefined; reason?: string | undefined; brand?: string | undefined }) => {
    const holder = shown(r.holder ?? null);
    const message =
      r.code === "HELD"
        ? `${holder ?? "Someone else"} holds this conversation.`
        : r.code === "NOT_HOLDER"
          ? holder
            ? `${holder} holds this conversation.`
            : "Take over first."
          : r.code === "NOT_HELD"
            ? "The bot has this conversation already."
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
    const conv = await conversationFor(c.req.param("id"));
    if (!conv) return notFound();
    const r = await takeOver(engine, conv.id, who.email);
    if (!r.ok) return fail(r);
    if (conv.control === "bot") await audit(who.email, "takeover", conv.id);
    return c.json(r);
  });
  api.post("/conversations/:id/handback", async (c) => {
    const who = c.get("who");
    const conv = await conversationFor(c.req.param("id"));
    if (!conv) return notFound();
    const r = await handBack(engine, conv.id, who.email);
    if (!r.ok) return fail(r);
    await audit(who.email, "handback", conv.id);
    return c.json(r);
  });
  api.post("/conversations/:id/messages", async (c) => {
    const who = c.get("who");
    const conv = await conversationFor(c.req.param("id"));
    if (!conv) return notFound();
    const body = DeskText.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return err(400, "BAD_REQUEST", 'Send {"text": string}, 1 to 2000 characters.');
    const r = await deskMessage(engine, conv.id, who.email, body.data.text);
    if (!r.ok) return fail(r);
    await audit(who.email, "desk_message", conv.id);
    return c.json(r);
  });
  api.post("/conversations/:id/actions", async (c) => {
    const who = c.get("who");
    const conv = await conversationFor(c.req.param("id"));
    if (!conv) return notFound();
    const body = Action.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return err(400, "BAD_REQUEST", body.error.issues[0]?.message ?? "Bad action.");
    const a = body.data;
    const r = await deskWrite(engine, conv.id, who.email, a.action === "address" ? { ...a, landmark: a.landmark ?? null } : a);
    if (!r.ok) return fail(r);
    await audit(who.email, "desk_write", conv.id, { action: a.action, outcome: r.outcome });
    return c.json(r);
  });
  // The queue and the conversation mask the phone and address; this shows them, and the audit log says who
  // saw them. The report asks for them when it opens.
  api.post("/conversations/:id/reveal", async (c) => {
    const who = c.get("who");
    const conv = await conversationFor(c.req.param("id"));
    if (!conv) return notFound();
    const [n] = await db.select().from(ndrs).where(and(eq(ndrs.tenantId, conv.tenantId), eq(ndrs.ndrId, conv.ndrId ?? "")));
    const f = (conv.ctx as { facts: { name?: string; first: string; address: { line1: string; landmark: string | null; city: string; pincode: string } } }).facts;
    const customer = (n?.data as { customer?: { name: string; phone: string } } | undefined)?.customer;
    await audit(who.email, "reveal", conv.id);
    // The holder is about to phone them: that is the desk at work (IDLE_MIN).
    await db.update(conversations).set({ updatedAt: engine.now() }).where(and(eq(conversations.id, conv.id), eq(conversations.controlBy, who.email)));
    return c.json({ name: f.name ?? customer?.name ?? f.first, phone: (customer?.phone ?? "").replace(/\D/gu, "").slice(-10), address: addressText(f.address, "en") });
  });

  // ---- test parcels (the Customers page) ----------------------------------------------------------------------
  // A sandbox NDR on the console's own TMS account, started: the Customers page's test parcels and Ring Rescue's test
  // person. The conversation's id, or the error to send.
  async function testParcel(reason: (typeof REASONS)[number], language: Lang): Promise<string | Response> {
    const tenant = o.liveTenantId ? await engine.tenant(o.liveTenantId) : undefined;
    if (!tenant) return err(503, "NO_TMS", "Test parcels need the console's TMS key (TMS_API_KEY).");
    const tms = engine.tms(tenant);
    const deadline = engine.now().getTime() + 20_000;
    const made = await tms.sandboxNdr({ reason_code: reason, language, customer_name: TRY_NAME[language] }, { deadline });
    if (!made.ok) return err(503, "TMS_UNAVAILABLE", "The TMS didn't make a test parcel. Try again.");
    if (!(await claimNdr(engine, tenant, made.body))) return err(503, "TMS_UNAVAILABLE", "The test parcel couldn't start. Try again.");
    const shipment = await tms.shipment(made.body.awb, { deadline });
    if (!shipment.ok) return err(503, "TMS_UNAVAILABLE", "The TMS didn't answer. Try again.");
    const s = await startConversation(engine, tenant, made.body.awb, "demo", { item: made.body, shipment: shipment.body });
    return s.ok ? s.conversationId : err(503, "TMS_UNAVAILABLE", "The test parcel couldn't start. Try again.");
  }
  api.post("/try", async (c) => {
    const body = TryBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return err(400, "BAD_REQUEST", "Pick a reason and a language.");
    const { reason, language } = body.data;
    const id = await testParcel(reason, language);
    if (typeof id !== "string") return id;
    log("try_it", { conversation_id: id, reason, lang: language });
    return c.json({ id, token: chatToken(id) });
  });

  // ---- Ring Rescue: the call queue, Call now, and the test person ---------------------------------
  // The test person is a fresh sandbox parcel (Not reachable, Hindi) whose call goes to the number the tester typed,
  // else to VOICE_TEST_TO, read when it dials. Fast timing: the reminder 30 s after the
  // opener, the call 30 s after the reminder. Call at: HH:MM IST. A typed number is in no log or audit row.
  const TestPerson = z.object({ fast: z.boolean().default(true), at: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u).nullable().optional(), phone: z.string().optional() });
  const noCalls = () => err(503, "NO_CALLS", "Calls are off: they need Twilio's settings (see the runbook).");
  api.get("/calls", async (c) => c.json(await callsView(engine, o.voice, DESK_SOURCES, shortName)));
  api.post("/calls/test-person", async (c) => {
    const v = o.voice;
    if (!v) return noCalls();
    const body = TestPerson.safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return err(400, "BAD_REQUEST", "Call at takes a time like 18:30.");
    const typed = body.data.phone?.trim() ? mobile(body.data.phone) : null;
    if (body.data.phone?.trim() && !typed) return err(400, "BAD_PHONE", "Type an Indian mobile number: ten digits, like 98765 43210.");
    if (!typed && !v.testTo()) return err(503, "NO_TEST_NUMBER", "Type your phone number: this server has no test number.");
    const no = typed ? await typedRefusal(engine, typed) : null;
    if (no) return err(no.status, no.code, no.message);
    if (await testCallInProgress(engine, typed)) return err(409, "IN_A_CALL", typed ? "That number is in a test call now." : "The test person is in a call now.");
    const id = await testParcel("CUSTOMER_NOT_REACHABLE", "hi");
    if (typeof id !== "string") return id;
    const at = body.data.at ?? null;
    const row = await addTestPerson(engine, id, { fast: body.data.fast, at, to: typed });
    await audit(c.get("who").email, "test_person", id, { fast: body.data.fast, at, typed: typed !== null });
    log("test_person", { conversation_id: id, call_id: row?.id, fast: body.data.fast, at, typed: typed !== null });
    return c.json({ id: row?.id, conversationId: id });
  });
  api.post("/calls/:id/now", async (c) => {
    const v = o.voice;
    if (!v) return noCalls();
    const id = c.req.param("id");
    if (!z.uuid().safeParse(id).success) return err(404, "NOT_FOUND", "No such call.");
    const who = c.get("who").email;
    const r = await callNow(engine, v, id, who);
    if (!r.ok) return err(r.status, r.status === 404 ? "NOT_FOUND" : "CANNOT_CALL", r.reason);
    await audit(who, "call_now", r.conversationId, { call_id: id });
    return c.json({ ok: true });
  });

  // ---- brands: the console's own TMS account's brands, editable in the console and audited -------------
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
      return { brand, custom: Boolean(row), config: withDefaults(brand, row?.config ?? {}, engine.cfg), changedBy: shown(row?.updatedBy ?? null), changedAt: iso(row?.updatedAt) };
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
    // These words go to customers: the same guard as every message.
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
    if (Object.keys(changes).length === 0) return c.json({ brand, config: before, changedBy: shown(row?.updatedBy ?? null), changedAt: iso(row?.updatedAt) });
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
    return c.json({ history: rows.map((r) => ({ by: shown(r.actor), at: iso(r.at), changes: (r.detail as { changes?: unknown }).changes ?? {} })) });
  });

  // ---- metrics: the counts beside every percentage, per source ------------------------------------
  // Eval counts only when asked for, so it never mixes into the pilot's figures; its numbers name nobody.
  api.get("/metrics", async (c) => {
    const asked = (c.req.query("source") ?? "").split(",").filter((s): s is Source => (ALL_SOURCES as string[]).includes(s));
    const sources = asked.length > 0 ? asked : DESK_SOURCES;
    const days = Number(c.req.query("days") ?? 0) || 0; // 0: all time
    return c.json(await metricsFor(sources, days));
  });
  async function metricsFor(sources: Source[], days: number) {
    const now = engine.now();
    const since = days > 0 ? new Date(now.getTime() - days * 86_400_000) : new Date(0);
    const rows = await metricRows(sources, since);
    const [live] = o.liveTenantId ? await db.select({ at: tenants.createdAt }).from(tenants).where(eq(tenants.id, o.liveTenantId)) : [];
    const goLive = o.goLiveAt ?? live?.at ?? new Date(0);
    const tokens = await db
      .select({ p: sql<number>`coalesce(sum(${llmCalls.promptTokens}), 0)`, c: sql<number>`coalesce(sum(${llmCalls.completionTokens}), 0)` })
      .from(llmCalls)
      .where(inArray(llmCalls.conversationId, rows.length > 0 ? rows.flatMap((r) => (r.id ? [r.id] : [])) : ["00000000-0000-0000-0000-000000000000"]));
    const calls = await callFigures(engine, sources, since);
    return { sources, days, calls, ...computeMetrics(rows, { goLive: goLive.toISOString(), now: now.toISOString(), mode: o.outreachMode ?? "fresh", promptTokens: Number(tokens[0]?.p ?? 0), completionTokens: Number(tokens[0]?.c ?? 0), usdInr: o.usdInr }) };
  }
  // One row per NDR in scope: when it failed, when we first wrote, the writes that landed, messages, calls, desk time.
  async function metricRows(sources: Source[], since: Date): Promise<MetricRow[]> {
    const res = await db.execute(sql`
      select n.ndr_id, c.id, n.contacted_at is not null as claimed, coalesce(c.source, 'live') as source, n.data ->> 'attempted_at' as failed_at, n.data ->> 'reason_code' as reason,
        c.phase, c.needs_human, c.outcome, c.ctx -> 'facts' ->> 'status' as status,
        (select min(m.at) from messages m where m.conversation_id = c.id and m.author <> 'customer') as opener_at,
        (select count(*) from messages m where m.conversation_id = c.id and m.author <> 'customer')::int as sent,
        exists (select 1 from messages m where m.conversation_id = c.id and m.author = 'customer') or exists (select 1 from calls k where k.conversation_id = c.id and k.keys <> '{}') as replied,
        (select coalesce(sum(ceil(k.duration_s / 60.0)), 0) from calls k where k.conversation_id = c.id)::int as call_min,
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
      replied: Boolean(r.replied),
      callMin: Number(r.call_min ?? 0),
      claimed: Boolean(r.claimed),
      ops: ((typeof r.ops === "string" ? JSON.parse(r.ops) : r.ops) as { op: string; status: string; at: string; desk: boolean }[]).map((x) => ({ ...x, at: iso(x.at) ?? "" })),
      desk: ((typeof r.desk === "string" ? JSON.parse(r.desk) : r.desk) as { action: string; at: string }[]).map((x) => ({ ...x, at: iso(x.at) ?? "" })),
    }));
  }

  // ---- live tracking: each open shipment's tracker, the stage counts over them, the latest events --------
  // The tracker is trackerSteps() on the same records as the conversation page, read in bulk.
  // Known limit: the newest 200 open shipments by last activity, and the newest 50 behind each of the page's filters, so
  // a burst of bookings can't hide a parcel that needs a person. The Queue lists them all; page past that.
  api.get("/live", async (c) => {
    const sources = DESK_SOURCES;
    const open = (await queueRows(sources)).filter((r) => r.id !== null && r.phase !== "closed");
    const lastAt = (r: QueueRow) => r.last?.at || r.failedAt;
    open.sort((a, b) => lastAt(b).localeCompare(lastAt(a)));
    const behind = (phase: Display) => open.filter((r) => r.phase === phase).slice(0, 50);
    const kept = new Set([...open.slice(0, 200), ...behind("needs_person"), ...behind("booked"), ...behind("returned")]);
    const top = open.filter((r) => kept.has(r));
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
        .select({ conversationId: timelineEvents.conversationId, kind: timelineEvents.kind, detail: timelineEvents.detail, at: timelineEvents.at })
        .from(timelineEvents)
        .where(
          and(
            inArray(timelineEvents.conversationId, ids.length > 0 ? ids : none),
            or(and(eq(timelineEvents.kind, "tms_attempt"), sql`${timelineEvents.detail} ->> 'replayed' = 'true'`), inArray(timelineEvents.kind, CALL_STEPS)),
          ),
        ),
      db.select({ tenantId: shipments.tenantId, awb: shipments.awb, state: shipments.state }).from(shipments).where(inArray(shipments.awb, top.length > 0 ? top.map((r) => r.awb) : ["-"])),
      // The feed: openers, replies, handoffs, the TMS's answers, replays and opt-outs. Read-backs and replies stay out.
      db.execute(sql`
        select e.id, e.conversation_id, e.awb, e.kind, e.detail, e.at, coalesce(e.detail ->> 'lang', c.language) as language, o.op_type, o.body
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
        timeline: replays.filter((e) => e.conversationId === cv.id).map((e) => ({ kind: e.kind, detail: e.detail as Record<string, unknown>, at: iso(e.at) ?? "" })),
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
        detail: shownDetail((typeof e.detail === "string" ? JSON.parse(e.detail) : e.detail) as Record<string, unknown>),
        at: iso(e.at as Date) ?? "",
        op: e.op_type ? { opType: e.op_type as OpType, body: (typeof e.body === "string" ? JSON.parse(e.body) : e.body) as Record<string, unknown> } : null,
      }),
    );
    return c.json({ now: engine.now().toISOString(), total: open.length, rows, stages: stageCounts(rows.map((r) => r.steps)), feed } satisfies LiveView);
  });

  // ---- Home: public, so numbers only, over every source but eval (what Live tracking shows ops) ------
  // Double bookings come from the write ledger: a re-attempt the TMS accepted more than once without a replay (a lost
  // answer was accepted too). The ledger holds one re-attempt per proposal, so this is what could go wrong.
  // Known limit: one answer per 10 s by the engine's clock, so a busy or hostile page costs one read per 10 s.
  const HOME: Source[] = ["live", "demo", "simulated"];
  const PEOPLE: Source[] = ["live", "demo"]; // "today" is what customers chose, so not what our script did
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
          where c.source in ${PEOPLE} and o.status in ${[...LANDED]} and o.updated_at >= ${day}::timestamptz
          union all
          select e.kind, e.conversation_id from timeline_events e join conversations c on c.id = e.conversation_id
          where c.source in ${PEOPLE} and e.at >= ${day}::timestamptz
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

  // ---- the live feed: ids of changed conversations; the page refetches them -------------------------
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
      // live false: no LISTEN here, so the page polls every 15 s instead (the fallback).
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
