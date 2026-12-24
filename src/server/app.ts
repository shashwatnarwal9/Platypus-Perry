// The HTTP side: section 10's eval hooks and health, plus the job runner and graceful stop. main.ts wires the real
// dependencies; tests and the eval harness build the same app around the mock TMS and PGlite.
import { timingSafeEqual } from "node:crypto";
import type { Server } from "node:http";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { z } from "zod";
import type { BrandRules } from "../core/brand.js";
import type { Lang } from "../core/lang.js";
import { type Ask, type Facts, failure, type OpType } from "../core/policy.js";
import { chipsFor } from "../core/chips.js";
import { formatDay, istDate, istTime, type Slot } from "../core/slots.js";
import { type Piece, render } from "../core/templates.js";
import { LANDED, type Step, trackerSteps } from "../core/view.js";
import { type VoiceCfg, voiceRoutes } from "./calls.js";
import { type ConsoleOpts, consoleRoutes } from "./console.js";
import { chatConversation, hash, seal, telegramSecret, unseal } from "./crypto.js";
import type { Db } from "./db.js";
import { type EngineCfg, type EngineDeps, handleInbound, startConversation, type Tenant } from "./engine.js";
import { jsonKeepAlive } from "./keepalive.js";
import type { LlmReader } from "./llm.js";
import { log } from "./log.js";
import { conversations, jobLeases, messages, ndrs, shipments, tenants, timelineEvents, tmsOperations } from "./schema.js";
import { onUpdate, type Telegram } from "./telegram.js";
import { type CallOpts, tmsClient } from "./tms.js";

// The engine's dependencies from a database and a TMS URL. `now` and `sleep` are for tests.
// The engine's settings from the environment (section 17's fly.toml), shared by the app and `npm run simulate`.
export const fromEnv = (e: NodeJS.ProcessEnv): { tmsUrl: string; cfg: EngineCfg } => ({
  tmsUrl: e.TMS_BASE_URL ?? "https://d2fx6o52qv8n2b.cloudfront.net",
  cfg: {
    reminderAfterMin: Number(e.REMINDER_AFTER_MIN ?? 60),
    handoffAfterMin: Number(e.HANDOFF_AFTER_MIN ?? 60),
    rtoUndoMin: Number(e.RTO_UNDO_MIN ?? 30),
    turnBudgetMs: Number(e.TURN_BUDGET_MS ?? 55_000),
  },
});

export function wire(o: { db: Db; tmsUrl: string; llm: LlmReader | null; cfg: EngineCfg; owner: string; now?: () => Date; sleep?: (ms: number) => Promise<void>; priority?: CallOpts["priority"] }): EngineDeps {
  const now = o.now ?? (() => new Date());
  return {
    db: o.db,
    now,
    llm: o.llm,
    cfg: o.cfg,
    owner: o.owner,
    tms: (t) => tmsClient({ baseUrl: o.tmsUrl, apiKey: unseal(t.keyEnc), keyHash: t.keyHash, db: o.db, now, ...(o.sleep ? { sleep: o.sleep } : {}), ...(o.priority ? { priority: o.priority } : {}) }),
    tenant: async (id) => (await o.db.select().from(tenants).where(eq(tenants.id, id)))[0],
  };
}

export interface AppDeps {
  engine: EngineDeps;
  hooks: boolean; // EVAL_HOOKS_ENABLED
  keepAliveMs?: number;
  ready: () => boolean;
  commit: string;
  startedAt: Date;
  webhookSecret?: string | undefined; // WEBHOOK_SECRET, the webhook's path segment: without it there is no webhook
  doorbell?: () => void; // runs the poll now (serveApp's kick)
  console?: ConsoleOpts; // section 12's console API; without it, only the hooks, the chat and health
  webRoot?: string; // the built pages (vite build), relative to the working directory
  telegram?: Telegram | undefined; // TELEGRAM_BOT_TOKEN: without it there is no Telegram webhook and no start link
  voice?: VoiceCfg | undefined; // Ring Rescue (TWILIO_*): without it there are no calls and no Twilio webhooks
}

// The webhook payload's shape, to record it in docs/tms-contract.md: keys and types, values only for ids and times.
const SAFE_KEY = /^(?:event|type|ndr_id|awb|reason_code|status|attempt_no|timestamp|\w+_at)$/u;
export function payloadShape(v: unknown, key = ""): unknown {
  if (Array.isArray(v)) return v.length > 0 ? [payloadShape(v[0], key)] : [];
  if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, payloadShape(x, k)]));
  if (typeof v === "string" || typeof v === "number") return SAFE_KEY.test(key) ? v : typeof v;
  return v;
}

const err = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });
const StartBody = z.object({ awb: z.string().min(1).max(64), tms_api_key: z.string().min(1).max(512) });
const MessageBody = z.object({ text: z.string().max(100_000) });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

// A tenant per TMS key, found by keyed hash; the key itself is stored encrypted. Eval tenants come from the hooks
// (section 10); the live tenant from TMS_API_KEY. A key keeps the kind it was first seen with.
export async function tenantFor(db: Db, key: string, kind: Tenant["kind"]): Promise<Tenant> {
  const keyHash = hash("tms-key", key);
  const find = async () => (await db.select().from(tenants).where(eq(tenants.keyHash, keyHash)))[0];
  const found = await find();
  if (found) return found;
  await db.insert(tenants).values({ kind, keyHash, keyEnc: seal(key), keyLast4: key.slice(-4) }).onConflictDoNothing();
  const row = await find();
  if (!row) throw new Error("tenant insert failed");
  return row;
}

export function createApp(a: AppDeps): { app: Hono; drain: () => Promise<unknown> } {
  const { db } = a.engine;
  const app = new Hono();
  // Section 11.2: Hono's default handler prints the whole error, and Drizzle puts a failed query's parameters (names,
  // phones, message text) in its message. The route and the error's name only.
  app.onError((e, c) => {
    if (e instanceof HTTPException) return e.getResponse();
    log("http_error", { route: routePath(c), error: e.name });
    return err(500, "INTERNAL", "Something went wrong.");
  });
  app.use("*", secureHeaders());
  const desk = a.console ? consoleRoutes(a.engine, { ...a.console, telegram: a.telegram }) : null;
  if (desk) app.route("/api", desk.app);
  // Turns keep running after their client leaves; SIGTERM waits for them.
  const inflight = new Set<Promise<unknown>>();
  const track = <T>(p: Promise<T>, hook: string) => {
    const t0 = Date.now();
    const q = p.catch((e) => {
      log("hook_error", { hook, error: (e as Error).name });
      return err(500, "INTERNAL", "Something went wrong.");
    });
    inflight.add(q);
    void q.finally(() => inflight.delete(q));
    void q.then((r) => log("hook", { hook, status: r instanceof Response ? r.status : 200, ms: Date.now() - t0 }));
    return jsonKeepAlive(q, a.keepAliveMs);
  };
  // Work that runs after its answer has gone, under the same SIGTERM wait.
  const background = (p: Promise<unknown>, what: string) => {
    const q = p.catch((e) => log("background_error", { what, error: (e as Error).name }));
    inflight.add(q);
    void q.finally(() => inflight.delete(q));
  };

  // Ring Rescue: Twilio's webhooks (the call's TwiML and its progress), signed with the auth token.
  if (a.voice) app.route("/api/voice", voiceRoutes(a.engine, a.voice, background));

  // Section 8: the TMS webhook is a doorbell. The secret path segment keeps strangers from ringing it, and its body
  // is never trusted: only its shape is logged.
  const secret = a.webhookSecret ? Buffer.from(a.webhookSecret) : null;
  app.post(
    "/api/tms/webhook/:secret",
    async (c, next) => {
      const given = Buffer.from(c.req.param("secret"));
      if (!secret || given.length !== secret.length || !timingSafeEqual(given, secret)) return c.notFound();
      await next();
    },
    bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.text("too large", 413) }),
    async (c) => {
      let shape: unknown = "not json";
      try {
        shape = payloadShape(JSON.parse(await c.req.text()));
      } catch {}
      log("webhook", { shape: JSON.stringify(shape) });
      a.doorbell?.();
      return c.json({ ok: true });
    },
  );

  // UI §6: Telegram's webhook. Telegram sends back the secret_token that setWebhook gave it; without it, 401. The
  // update runs after the answer, as Telegram wants a quick one.
  // Known limit: an update lost to a crash mid-turn isn't sent again; Telegram's own retry covers only a missing answer.
  if (a.telegram) {
    const tg = a.telegram;
    const want = Buffer.from(telegramSecret());
    app.post(
      "/api/telegram/webhook",
      async (c, next) => {
        const given = Buffer.from(c.req.header("x-telegram-bot-api-secret-token") ?? "");
        if (given.length !== want.length || !timingSafeEqual(given, want)) return err(401, "UNAUTHORIZED", "Not from Telegram.");
        await next();
      },
      bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.text("too large", 413) }),
      async (c) => {
        background(onUpdate(a.engine, tg, await c.req.json().catch(() => null)), "telegram");
        return c.json({ ok: true });
      },
    );
  }

  // Section 12's web chat. The signed link is the customer's only key; a bad one gets the same 404 as a missing
  // conversation. Showing a bot or desk message marks it delivered, as a hook response does.
  const ChatBody = z.object({ text: z.string().trim().min(1).max(2000) });
  const langFor = (conv: typeof conversations.$inferSelect): Lang => {
    const said = conv.language ?? (conv.ctx as { lang?: string }).lang ?? "en";
    return said === "hi" || said === "hinglish" || said === "ta" ? said : "en";
  };
  // A fix the TMS has: a new time, address or payment mode. A return or an opt-out has nothing to track.
  const FIXES = ["reattempt", "address", "payment-mode"];
  const chatView = async (id: string) => {
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, id));
    if (!conv) return null;
    await db
      .update(messages)
      .set({ deliveredAt: a.engine.now() })
      .where(and(eq(messages.conversationId, id), inArray(messages.author, ["bot", "desk"]), isNull(messages.deliveredAt)));
    const [thread, fixed] = await Promise.all([
      db.select({ author: messages.author, text: messages.text, at: messages.at }).from(messages).where(eq(messages.conversationId, id)).orderBy(asc(messages.seq)),
      db
        .select({ id: tmsOperations.id })
        .from(tmsOperations)
        .where(and(eq(tmsOperations.conversationId, id), inArray(tmsOperations.opType, FIXES), inArray(tmsOperations.status, [...LANDED])))
        .limit(1),
    ]);
    const ctx = conv.ctx as { ask?: Ask; facts?: { brand?: string }; brand?: { displayName?: string } };
    const language = langFor(conv);
    const chips = conv.phase === "opted_out" ? [] : chipsFor(language, ctx.ask ?? "none", conv.pendingProposal != null);
    const brand = ctx.brand?.displayName || ctx.facts?.brand || ""; // section 13: the name customers know
    const ui = { header: render(language, [["ui.header", { brand }]]).text, placeholder: render(language, ["ui.placeholder"]).text, send: render(language, ["ui.send"]).text, demo: render(language, ["ui.demo"]).text, messages: render(language, ["ui.messages"]).text };
    // UI §7: after a fix lands, the link chip to the tracking page.
    const track = fixed.length > 0 ? render(language, ["track.title"]).text : null;
    return { brand, language, messages: thread, chips, demo: conv.source === "demo", ui, track };
  };
  // UI §7, §10: the tracking page, opened by the chat's own signed link. The item, amount, slot and step times in the
  // customer's language; never the address. The steps are the console tracker's, cut to the four a customer follows.
  const trackView = async (id: string) => {
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, id));
    if (!conv) return null;
    const ctx = conv.ctx as { facts: Facts; brand?: BrandRules };
    const lang = langFor(conv);
    const [[n], ops, [ship]] = await Promise.all([
      db.select({ data: ndrs.data }).from(ndrs).where(and(eq(ndrs.tenantId, conv.tenantId), eq(ndrs.ndrId, conv.ndrId ?? ""))),
      db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, id)).orderBy(asc(tmsOperations.createdAt)),
      db.select({ state: shipments.state }).from(shipments).where(and(eq(shipments.tenantId, conv.tenantId), eq(shipments.awb, conv.awb))),
    ]);
    const failedAt = new Date((n?.data as { attempted_at?: string } | undefined)?.attempted_at ?? conv.createdAt).toISOString();
    const all = trackerSteps({
      failedAt,
      phase: conv.phase,
      nextActionAt: null,
      reminderSentAt: null,
      thread: [],
      timeline: [],
      ops: ops.map((o) => ({ id: o.id, opType: o.opType as OpType, status: o.status, createdAt: o.createdAt.toISOString(), updatedAt: o.updatedAt.toISOString() })),
      shipment: (ship?.state as { timeline?: { event: string; at: string }[] } | undefined)?.timeline ?? [],
    });
    const brand = ctx.brand?.displayName || ctx.facts.brand;
    const t = (p: Piece) => render(lang, [p], ctx.brand).text;
    const fixes = ops.filter((o) => FIXES.includes(o.opType) && LANDED.has(o.status));
    const fix = fixes.filter((o) => o.opType === "reattempt").at(-1) ?? fixes.at(-1); // the latest booking first
    const slot = fix?.opType === "reattempt" ? (fix.body as { date: string; slot: Slot }) : null;
    const step = (s: Step, label: string, at: string | null, detail: string | null = null): Step => {
      const d = at ? new Date(at) : null;
      return { key: s.key, label, state: s.state === "problem" ? "todo" : s.state, at, detail, time: d ? `${formatDay(istDate(d), lang)}, ${istTime(d)}` : null };
    };
    const steps = all.flatMap((s): Step[] => {
      if (s.state === "skipped") return [];
      if (s.key === "failed") return [step(s, t("track.attempted"), s.at, t(failure(ctx.facts, ctx.brand).why))];
      if (s.key === "tms") {
        if (s.state === "done" && !fix) return []; // only a return landed: the last step says it
        const label = fix?.opType === "address" ? "track.address" : fix?.opType === "payment-mode" ? "track.prepaid" : "track.booked";
        return [step(s, t(label), fix ? fix.updatedAt.toISOString() : null, slot ? t(["track.slot", { date: slot.date, slot: slot.slot }]) : null)];
      }
      if (s.key === "out") return [step(s, t("track.out"), s.at)];
      if (s.key === "end") return [step(s, s.label === "Returned" ? t(["track.returned", { brand }]) : t("track.delivered"), s.at)];
      return [];
    });
    return {
      brand,
      language: lang,
      item: ctx.facts.item,
      amount: ctx.facts.paymentMode.startsWith("PREPAID") ? null : ctx.facts.amount, // what to pay on delivery
      demo: conv.source === "demo",
      steps,
      ui: { header: t(["ui.header", { brand }]), title: t("track.title"), change: t("track.change"), demo: t("ui.demo") },
    };
  };
  const badLink = () => err(404, "NOT_FOUND", "This link isn't valid.");
  app.get("/api/chat/:token", async (c) => {
    const id = chatConversation(c.req.param("token"));
    const v = id ? await chatView(id) : null;
    c.header("cache-control", "no-store");
    return v ? c.json(v) : badLink();
  });
  app.get("/api/track/:token", async (c) => {
    const id = chatConversation(c.req.param("token"));
    const v = id ? await trackView(id) : null;
    c.header("cache-control", "no-store");
    return v ? c.json(v) : badLink();
  });
  app.post("/api/chat/:token/messages", async (c) => {
    const id = chatConversation(c.req.param("token"));
    if (!id) return badLink();
    const body = ChatBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return err(400, "BAD_REQUEST", 'Send {"text": string}, 1 to 2000 characters.');
    return track(
      handleInbound(a.engine, id, body.data.text).then(async (r) => (r.ok ? ((await chatView(id)) ?? badLink()) : badLink())),
      "chat",
    );
  });

  // For Fly: no database or TMS call.
  app.get("/healthz", (c) => (a.ready() ? c.text("ok") : c.text("starting", 503)));

  // For people: stored data only. A TMS call here every 15 s would eat 4 of its 30 requests a minute.
  const health = async () => {
    try {
      const [read] = await db.select({ at: shipments.updatedAt }).from(shipments).orderBy(desc(shipments.updatedAt)).limit(1);
      const [write] = await db.select({ at: timelineEvents.at }).from(timelineEvents).where(eq(timelineEvents.kind, "tms_attempt")).orderBy(desc(timelineEvents.at)).limit(1);
      const last = [read?.at, write?.at].filter((x): x is Date => x instanceof Date).sort((x, y) => y.getTime() - x.getTime())[0];
      return { ok: true, tms_last_contact: last?.toISOString() ?? null };
    } catch {
      return { ok: false, tms_last_contact: null };
    }
  };
  app.get("/api/health", async (c) => {
    const h = await health();
    return c.json({
      commit: a.commit,
      uptime_s: Math.round((Date.now() - a.startedAt.getTime()) / 1000),
      database: h.ok ? "ok" : "error",
      tms_last_contact: h.tms_last_contact,
      llm_configured: a.engine.llm !== null,
      hooks: a.hooks,
    });
  });

  if (a.hooks) {
    app.post("/api/eval/conversations", async (c) => {
      const body = StartBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return err(400, "BAD_REQUEST", 'Send {"awb": string, "tms_api_key": string}.');
      const { awb, tms_api_key } = body.data;
      return track(
        (async () => {
          const s = await startConversation(a.engine, await tenantFor(db, tms_api_key, "eval"), awb, "eval");
          if (s.ok) return { conversation_id: s.conversationId, messages: s.messages };
          if (s.status === 401) return err(401, "UNAUTHORIZED", "The TMS refused this key.");
          if (s.status === 404) return err(404, "NOT_FOUND", "No NDR for this AWB.");
          return err(503, "TMS_UNAVAILABLE", "The TMS can't be reached. Try again.");
        })(),
        "start",
      );
    });

    app.post("/api/eval/conversations/:id/messages", async (c) => {
      const id = c.req.param("id");
      const body = MessageBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return err(400, "BAD_REQUEST", 'Send {"text": string}.');
      const notFound = () => err(404, "NOT_FOUND", "No such conversation.");
      if (!UUID.test(id)) return notFound();
      const [conv] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .innerJoin(tenants, eq(tenants.id, conversations.tenantId))
        .where(and(eq(conversations.id, id), eq(tenants.kind, "eval")));
      if (!conv) return notFound();
      return track(
        handleInbound(a.engine, id, body.data.text).then((r) => (r.ok ? { messages: r.messages } : notFound())),
        "message",
      );
    });
  }
  // The pages (src/web, built by vite into dist/web): hashed assets cached for good, every other path gets the app's
  // index.html and the browser routes it.
  const web = a.webRoot ?? "dist/web";
  const assets = serveStatic({ root: web, onFound: (_p, c) => c.header("cache-control", "public, max-age=31536000, immutable") });
  const files = serveStatic({ root: web });
  const index = serveStatic({ path: join(web, "index.html"), onFound: (_p, c) => c.header("cache-control", "no-cache") });
  // A path ending in a file type is a file (404 if missing); any other path is a page. Chat tokens end in hex, which
  // no extension here can match.
  const FILE = /\.(?:ico|png|svg|txt|js|css|woff2?|map|json|webmanifest)$/u;
  const none = async () => {};
  app.use("/assets/*", assets);
  app.get("*", async (c, next) => {
    if (c.req.path.startsWith("/api/")) return next();
    const res = FILE.test(c.req.path) ? await files(c, none) : await index(c, none);
    return res ?? c.notFound();
  });

  return {
    app,
    drain: () => {
      desk?.close(); // open event streams would hold the server open
      return Promise.all([...inflight]);
    },
  };
}

// ---- jobs (section 7): each under a lease in job_leases, so two Machines never run the same job at once ---------

export interface Job {
  name: string;
  everyMs: number;
  run: () => Promise<unknown>;
}

const takeJob = async (db: Db, name: string, owner: string, ms: number) =>
  (
    await db
      .insert(jobLeases)
      .values({ name, owner, until: new Date(Date.now() + ms) })
      .onConflictDoUpdate({ target: jobLeases.name, set: { owner, until: new Date(Date.now() + ms) }, setWhere: sql`${jobLeases.until} < now() or ${jobLeases.owner} = ${owner}` })
      .returning({ name: jobLeases.name })
  ).length > 0;

// Starts the HTTP server and the jobs. shutdown(): stop the jobs, stop taking requests, let running turns and jobs
// finish, release the leases.
export function serveApp(app: { app: Hono; drain: () => Promise<unknown> }, port: number, db: Db, jobs: Job[], owner: string, onListen?: (port: number) => void) {
  let stopping = false;
  const running = new Set<Promise<unknown>>();
  const busy = new Set<string>();
  const lastKick = new Map<string, number>();
  const tick = (j: Job) => {
    if (stopping || busy.has(j.name)) return;
    busy.add(j.name);
    const p = (async () => {
      if (await takeJob(db, j.name, owner, j.everyMs * 4)) await j.run();
    })()
      .catch((e) => log("job_error", { job: j.name, error: (e as Error).name }))
      .finally(() => {
        busy.delete(j.name);
        running.delete(p);
      });
    running.add(p);
  };
  const timers = jobs.map((j) => setInterval(() => tick(j), j.everyMs));
  const server = serve({ fetch: app.app.fetch, port }, (info) => onListen?.(info.port)) as Server;
  return {
    server,
    // The webhook doorbell: run a job now, at most once in 20 s however often it rings (section 13).
    kick(name: string): boolean {
      const j = jobs.find((x) => x.name === name);
      if (!j || stopping || Date.now() - (lastKick.get(name) ?? 0) < 20_000) return false;
      lastKick.set(name, Date.now());
      tick(j);
      return true;
    },
    async shutdown() {
      stopping = true;
      for (const t of timers) clearInterval(t);
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      // Keep-alive sockets (Fly's proxy, fetch) would hold close() for their idle timeout: shut each one as soon as
      // it has no request on it. A request in progress is never cut.
      const idle = setInterval(() => server.closeIdleConnections(), 100);
      await Promise.all([...running, app.drain(), closed]);
      clearInterval(idle);
      if (jobs.length > 0) await db.delete(jobLeases).where(and(eq(jobLeases.owner, owner), inArray(jobLeases.name, jobs.map((j) => j.name))));
    },
  };
}
