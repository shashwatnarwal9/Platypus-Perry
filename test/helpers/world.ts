// One in-process system for integration tests and the eval harness: a fresh database, the mock TMS, the engine and
// the hooks app, on one frozen clock that moves only when a test (or the TMS client's sleep) moves it.
import { createApp, wire } from "../../src/server/app.js";
import type { Db } from "../../src/server/db.js";
import { type EngineCfg, runDue } from "../../src/server/engine.js";
import type { LlmReader } from "../../src/server/llm.js";
import { startMockTms } from "../mock-tms/server.js";
import { testDb } from "./db.js";

export const CFG: EngineCfg = { reminderAfterMin: 60, handoffAfterMin: 60, rtoUndoMin: 30, turnBudgetMs: 55_000 };
export type Reply = { status: number; body: { conversation_id?: string; messages?: { text: string }[]; error?: { code: string } } };

export async function world(o: { at: string; ndrs?: number; hooks?: boolean; llm?: LlmReader | null | ((db: Db, now: () => Date) => LlmReader | null); cfg?: Partial<EngineCfg> }) {
  let clock = Date.parse(o.at);
  const now = () => new Date(clock);
  const t = await testDb();
  const mock = await startMockTms({ now, ndrs: o.ndrs ?? 1 });
  const sleep = async (ms: number) => {
    clock += ms;
  };
  const llm = typeof o.llm === "function" ? o.llm(t.db, now) : (o.llm ?? null);
  const engine = wire({ db: t.db, tmsUrl: mock.url, llm, cfg: { ...CFG, ...o.cfg }, owner: "test", now, sleep });
  const { app, drain } = createApp({ engine, hooks: o.hooks ?? true, ready: () => true, commit: "test", startedAt: new Date() });
  const post = async (path: string, body: unknown): Promise<Reply> => {
    const res = await app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: text.trim() ? JSON.parse(text) : null };
  };
  return {
    db: t.db,
    second: t.second,
    mock,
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
    async close() {
      await drain();
      await mock.close();
      await t.close();
    },
  };
}
export type World = Awaited<ReturnType<typeof world>>;
