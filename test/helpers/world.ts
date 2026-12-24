// One in-process system for integration tests and the eval harness: a fresh database, the mock TMS, the engine and
// the hooks app, on one frozen clock that moves only when a test (or the TMS client's sleep) moves it.
import { createApp, tenantFor, wire } from "../../src/server/app.js";
import type { Db } from "../../src/server/db.js";
import { runCalls, type VoiceCfg } from "../../src/server/calls.js";
import { type EngineCfg, resumeProposal, runDue } from "../../src/server/engine.js";
import type { LlmReader } from "../../src/server/llm.js";
import type { Telegram } from "../../src/server/telegram.js";
import { twilioSignature } from "../../src/server/voice.js";
import { startMockTms } from "../mock-tms/server.js";
import { testDb } from "./db.js";
import { mockVoice, TEST_TO } from "./voice.js";

export const WEBHOOK_SECRET = "world-webhook-secret-0123456789";
const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
export const CFG: EngineCfg = { reminderAfterMin: 60, handoffAfterMin: 60, rtoUndoMin: 30, turnBudgetMs: 55_000 };
export type Reply = { status: number; body: { conversation_id?: string; messages?: { text: string }[]; error?: { code: string } } };

export const SESSION_SECRET = "test-session-secret-0123456789abcdef";

export async function world(o: { at: string; ndrs?: number; hooks?: boolean; llm?: LlmReader | null | ((db: Db, now: () => Date) => LlmReader | null); cfg?: Partial<EngineCfg>; webRoot?: string; sessionSecret?: string; telegram?: Telegram; voice?: { allowed?: string[]; unsignedTwiml?: boolean } }) {
  let clock = Date.parse(o.at);
  const now = () => new Date(clock);
  const t = await testDb();
  const mock = await startMockTms({ now, ndrs: o.ndrs ?? 1 });
  const sleep = async (ms: number) => {
    clock += ms;
  };
  const llm = typeof o.llm === "function" ? o.llm(t.db, now) : (o.llm ?? null);
  // Ring Rescue: calls are on with a provider (the mock here), 30 min after the reminder.
  const provider = o.voice ? mockVoice() : null;
  const engine = wire({ db: t.db, tmsUrl: mock.url, llm, cfg: { ...CFG, ...(provider ? { callAfterMin: 30 } : {}), ...o.cfg }, owner: "test", now, sleep });
  const voice: VoiceCfg | undefined = provider
    ? { provider, publicUrl: "https://calls.test", testTo: () => TEST_TO, allowed: () => new Set([TEST_TO, ...(o.voice?.allowed ?? [])]), unsignedTwiml: o.voice?.unsignedTwiml ?? false }
    : undefined;
  // The console's own TMS tenant (TMS_API_KEY in production): test parcels are its sandbox NDRs.
  const liveKey = mock.addTenant();
  let rung = 0; // doorbell rings
  const live = await tenantFor(t.db, liveKey, "live");
  const { app, drain } = createApp({
    engine,
    hooks: o.hooks ?? true,
    ready: () => true,
    commit: "test",
    ...(o.webRoot ? { webRoot: o.webRoot } : {}),
    startedAt: new Date(),
    webhookSecret: WEBHOOK_SECRET,
    ...(o.telegram ? { telegram: o.telegram } : {}),
    ...(voice ? { voice } : {}),
    doorbell: () => {
      rung++;
    },
    console: { sessionSecret: o.sessionSecret ?? SESSION_SECRET, liveTenantId: live.id, secure: false, listen: t.listen, goLiveAt: new Date(o.at), outreachMode: "fresh", voice },
  });
  // A browser at the desk and its session cookie on every request. Nobody signs in (the user's ask, 24 Dec): the
  // console makes the desk's session, and its name ("Desk 3FA2"), on the first call.
  const desk = async () => {
    const res = await app.request("/api/console/me");
    if (res.status !== 200) throw new Error(`no desk session: ${res.status}`);
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const { email } = (await res.json()) as { email: string };
    const call = async (path: string, init: RequestInit = {}) => {
      const r = await app.request(path, { ...init, headers: { cookie, ...(init.headers as Record<string, string>) } });
      const text = await r.text();
      return { status: r.status, body: text.trim() ? JSON.parse(text) : null };
    };
    return { cookie, email, get: (path: string) => call(path), post: (path: string, body: unknown = {}) => call(path, json(body)) };
  };
  const post = async (path: string, body: unknown): Promise<Reply> => {
    const res = await app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: text.trim() ? JSON.parse(text) : null };
  };
  // Twilio calling one of our webhooks: `url` is the public URL it was given, signed with the auth token unless
  // `sign` is false (no header) or a string (that header).
  const twilio = async (url: string, params: Record<string, string>, opts: { sign?: boolean | string } = {}) => {
    if (!provider) throw new Error("this world has no voice provider");
    const u = new URL(url);
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    if (opts.sign !== false) headers["x-twilio-signature"] = typeof opts.sign === "string" ? opts.sign : twilioSignature(provider.authToken, url, params);
    const r = await app.request(u.pathname + u.search, { method: "POST", headers, body: new URLSearchParams(params).toString() });
    return { status: r.status, text: await r.text() };
  };
  return {
    voice: provider,
    calls: () => {
      if (!voice) throw new Error("this world has no voice provider");
      return runCalls(engine, voice);
    },
    twilio,
    rung: () => rung,
    db: t.db,
    second: t.second,
    mock,
    live,
    liveKey,
    desk,
    engine,
    app,
    drain,
    now,
    at: (iso: string) => {
      clock = Date.parse(iso);
    },
    advance: (ms: number) => {
      clock += ms;
    },
    post,
    start: (awb: string, key: string) => post("/api/eval/conversations", { awb, tms_api_key: key }),
    send: (id: string, text: string) => post(`/api/eval/conversations/${id}/messages`, { text }),
    due: () => runDue(engine),
    resume: (proposalId: string, conversationId: string) => resumeProposal(engine, proposalId, conversationId),
    async close() {
      await drain();
      await mock.close();
      await t.close();
    },
  };
}
export type World = Awaited<ReturnType<typeof world>>;
