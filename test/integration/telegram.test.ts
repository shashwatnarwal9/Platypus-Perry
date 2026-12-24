// UI §5 and §6: Telegram, a second way into the same engine (section 7). The Customers page shows a start link; Start links that
// Telegram chat to the conversation; from then on the chat's messages go through handleInbound like the web chat's,
// and the outbox job sends the bot's and the desk's messages there. A fake Telegram API answers here.
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { telegramSecret } from "../../src/server/crypto.js";
import { conversations, messages } from "../../src/server/schema.js";
import { deliver, telegramClient } from "../../src/server/telegram.js";
import { type World, world } from "../helpers/world.js";

const TOKEN = "123456789:TEST-telegram-token-never-logged";
const HOOK_URL = "https://dellivery.test/api/telegram/webhook";
function fakeTelegram() {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const fail: { method: string; status: number; description?: string; chat?: string }[] = [];
  let n = 0;
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const method = String(url).split("/").at(-1) ?? "";
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    calls.push({ method, body });
    const i = fail.findIndex((x) => x.method === method && (x.chat === undefined || x.chat === String(body.chat_id)));
    const f = i >= 0 ? fail.splice(i, 1)[0] : undefined;
    if (f) return Response.json({ ok: false, error_code: f.status, description: f.description ?? "Internal Server Error" }, { status: f.status });
    const result = method === "getMe" ? { id: 1, is_bot: true, username: "dellivery_test_bot" } : method === "sendMessage" ? { message_id: ++n } : true;
    return Response.json({ ok: true, result });
  }) as typeof globalThis.fetch;
  const client = telegramClient(TOKEN, { base: "https://telegram.test", fetch });
  // Every sendMessage to a chat since a mark, failed ones included.
  const sentSince = (mark: number, chat: number) =>
    calls
      .slice(mark)
      .filter((c) => c.method === "sendMessage" && String(c.body.chat_id) === String(chat))
      .map((c) => ({ chat: String(c.body.chat_id), text: String(c.body.text) }));
  return { client, calls, fail, sentSince };
}

let w: World;
let tg: ReturnType<typeof fakeTelegram>;
beforeAll(async () => {
  tg = fakeTelegram();
  await tg.client.setup(HOOK_URL); // the setup test checks what it does
  w = await world({ at: "2026-12-21T05:00:10Z", telegram: tg.client }); // Monday 10:30 IST
});
afterAll(() => w.close());

let u = 0;
const update = (chat: number, text: string) => ({ update_id: ++u, message: { message_id: u, date: 1798000000, chat: { id: chat, type: "private" }, from: { id: chat, is_bot: false, first_name: "Test" }, text } });
const hook = (body: unknown, secret: string | null = telegramSecret()) =>
  w.app.request("/api/telegram/webhook", { method: "POST", headers: { "content-type": "application/json", ...(secret === null ? {} : { "x-telegram-bot-api-secret-token": secret }) }, body: JSON.stringify(body) });
const thread = (id: string) => w.db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(asc(messages.seq));
const linkedChat = async (id: string) => (await w.db.select({ chat: conversations.telegramChatId }).from(conversations).where(eq(conversations.id, id)))[0]?.chat ?? null;
type Desk = Awaited<ReturnType<World["desk"]>>;
const tryIt = async (desk: Desk) => (await desk.post("/api/console/try", { reason: "CUSTOMER_NOT_REACHABLE", language: "hinglish" })).body.id as string;
const codeOf = async (desk: Desk, id: string) => ((await desk.get(`/api/console/conversations/${id}`)).body.telegram.link as string).split("start=")[1];
// The timeline says when a chat leaves a conversation, which also tells the console (its channel goes back to web).
const unlinked = async (desk: Desk, id: string) =>
  ((await desk.get(`/api/console/conversations/${id}`)).body.timeline as { kind: string; detail: unknown }[]).filter((e) => e.kind === "telegram_unlinked").map((e) => e.detail);
async function linked(desk: Desk, chat: number) {
  const id = await tryIt(desk);
  expect((await hook(update(chat, `/start ${await codeOf(desk, id)}`))).status).toBe(200);
  await vi.waitFor(async () => expect(await linkedChat(id)).toBe(String(chat)));
  return id;
}

describe("Telegram", () => {
  it("the webhook takes only Telegram's secret header", async () => {
    const mark = tg.calls.length;
    expect((await hook(update(5550001, "hello"), null)).status).toBe(401);
    expect((await hook(update(5550001, "hello"), "wrong")).status).toBe(401);
    expect(tg.calls.length).toBe(mark); // nothing ran
    expect((await hook(update(5550001, "hello"))).status).toBe(200);
    await vi.waitFor(() => expect(tg.sentSince(mark, 5550001)).toHaveLength(1)); // its answer, sent in the background
  });

  it("Start with the page's code links the chat: the opener goes there, then each reply, once; the log holds none of it", async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((s: string) => void lines.push(s));
    process.env.LOG = "on";
    try {
      const desk = await w.desk();
      const id = await tryIt(desk);
      const v = (await desk.get(`/api/console/conversations/${id}`)).body;
      expect([v.channel, v.telegram]).toEqual(["web", { link: expect.stringMatching(/^https:\/\/t\.me\/dellivery_test_bot\?start=[0-9a-f]{64}$/u), linked: false }]);
      const mark = tg.calls.length;
      expect((await hook(update(5551001, `/start ${await codeOf(desk, id)}`))).status).toBe(200);
      await vi.waitFor(async () => expect(await linkedChat(id)).toBe("5551001"));
      await deliver(w.engine, tg.client);
      const [opener] = await thread(id);
      expect(tg.sentSince(mark, 5551001)).toEqual([{ chat: "5551001", text: opener?.text }]);

      expect((await hook(update(5551001, "kal shaam"))).status).toBe(200);
      await vi.waitFor(async () => expect((await thread(id)).map((m) => m.author)).toEqual(["bot", "customer", "bot"]), { timeout: 5_000 }); // the opener, kal shaam, the read-back
      await deliver(w.engine, tg.client);
      await deliver(w.engine, tg.client); // nothing new: a sent message never goes twice
      const all = await thread(id);
      expect(all.filter((m) => m.author === "customer").map((m) => m.text)).toEqual(["kal shaam"]);
      expect(tg.sentSince(mark, 5551001)).toEqual(all.filter((m) => m.author !== "customer").map((m) => ({ chat: "5551001", text: m.text })));
      expect(tg.sentSince(mark, 5551001)).toHaveLength(2); // the opener and the read-back
      expect((await thread(id)).every((m) => m.author === "customer" || m.deliveredAt !== null)).toBe(true);

      const after = (await desk.get(`/api/console/conversations/${id}`)).body;
      expect([after.channel, after.telegram.linked]).toEqual(["telegram", true]);
      expect((await desk.get(`/api/console/queue?ids=${id}`)).body.rows.map((r: { channel: string }) => r.channel)).toEqual(["telegram"]);
      expect((await desk.get(`/api/console/queue?ids=${id}&channel=web`)).body.rows).toEqual([]);
    } finally {
      process.env.LOG = "off";
      spy.mockRestore();
    }
    const log = lines.join("\n");
    for (const secret of [TOKEN, "5551001", "kal shaam", "telegram.test"]) expect(log).not.toContain(secret);
    expect(lines.map((l) => (JSON.parse(l) as { event: string }).event)).toEqual(expect.arrayContaining(["telegram_linked", "telegram_in", "telegram_sent"]));
  });

  it("a send that fails is tried again on the next run", async () => {
    const desk = await w.desk();
    const mark = tg.calls.length;
    const id = await linked(desk, 5551002);
    tg.fail.push({ method: "sendMessage", status: 500, chat: "5551002" });
    await deliver(w.engine, tg.client);
    expect(tg.sentSince(mark, 5551002)).toHaveLength(1); // the attempt that failed
    await deliver(w.engine, tg.client);
    await deliver(w.engine, tg.client);
    const [opener] = await thread(id);
    expect(tg.sentSince(mark, 5551002)).toEqual([1, 2].map(() => ({ chat: "5551002", text: opener?.text })));
  });

  it("a bad code, a bare Start or a chat with no conversation gets one short answer and links nothing", async () => {
    const mark = tg.calls.length;
    const said = ["/start 00ff", "/start", "hello?"];
    for (const [i, text] of said.entries()) {
      await hook(update(5551003, text));
      await vi.waitFor(() => expect(tg.sentSince(mark, 5551003)).toHaveLength(i + 1));
    }
    const answers = tg.sentSince(mark, 5551003);
    expect(answers.map((a) => a.chat)).toEqual(["5551003", "5551003", "5551003"]);
    expect(answers[0]?.text).toMatch(/link isn't valid/u);
    expect(answers[1]?.text).toMatch(/Open the link/u);
    expect(answers[2]?.text).toBe(answers[1]?.text);
    expect(await w.db.select().from(conversations).where(eq(conversations.telegramChatId, "5551003"))).toEqual([]);
  });

  it("Start from another test moves the chat there: one conversation per Telegram chat", async () => {
    const desk = await w.desk();
    const a = await linked(desk, 5551004);
    const b = await linked(desk, 5551004);
    expect(await linkedChat(a)).toBeNull();
    expect(await unlinked(desk, a)).toEqual([{ reason: "moved" }]);
    expect(await unlinked(desk, b)).toEqual([]);
    await hook(update(5551004, "kal subah"));
    await vi.waitFor(async () => expect((await thread(b)).map((m) => m.author)).toEqual(["bot", "customer", "bot"]), { timeout: 5_000 }); // kal subah and its answer
    expect((await thread(a)).some((m) => m.author === "customer")).toBe(false);
  });

  it("the desk's own messages reach Telegram too", async () => {
    const desk = await w.desk();
    const id = await linked(desk, 5551005);
    await deliver(w.engine, tg.client);
    const mark = tg.calls.length;
    expect((await desk.post(`/api/console/conversations/${id}/takeover`)).status).toBe(200);
    expect((await desk.post(`/api/console/conversations/${id}/messages`, { text: "Hello, this is Ravi from the delivery team." })).status).toBe(200);
    await deliver(w.engine, tg.client);
    expect(tg.sentSince(mark, 5551005)).toEqual([{ chat: "5551005", text: "Hello, this is Ravi from the delivery team." }]);
  });

  it("a customer who blocked the bot: the chat is unlinked, and the web link still works", async () => {
    const desk = await w.desk();
    const id = await linked(desk, 5551006);
    tg.fail.push({ method: "sendMessage", status: 403, description: "Forbidden: bot was blocked by the user", chat: "5551006" });
    await deliver(w.engine, tg.client);
    expect(await linkedChat(id)).toBeNull();
    const v = (await desk.get(`/api/console/conversations/${id}`)).body;
    expect([v.channel, v.telegram.linked]).toEqual(["web", false]);
    expect(await unlinked(desk, id)).toEqual([{ reason: "blocked" }]);
    expect((await w.app.request(`/api/chat/${v.token}`)).status).toBe(200);
  });

  it("a chat Telegram doesn't know (400) is unlinked too, so it isn't tried every 2 s for ever; our own token failing (401) unlinks nobody", async () => {
    const desk = await w.desk();
    const gone = await linked(desk, 5551007);
    const kept = await linked(desk, 5551008);
    tg.fail.push({ method: "sendMessage", status: 400, description: "Bad Request: chat not found", chat: "5551007" });
    tg.fail.push({ method: "sendMessage", status: 401, description: "Unauthorized", chat: "5551008" });
    await deliver(w.engine, tg.client);
    expect(await linkedChat(gone)).toBeNull();
    expect(await linkedChat(kept)).toBe("5551008");
    expect(await unlinked(desk, gone)).toEqual([{ reason: "not_found" }]);
    expect(await unlinked(desk, kept)).toEqual([]);
    const mark = tg.calls.length;
    await deliver(w.engine, tg.client);
    expect(tg.sentSince(mark, 5551007)).toEqual([]);
    expect(tg.sentSince(mark, 5551008)).toHaveLength(1); // the opener, once the token works again
  });

  it("setup: getMe, then setWebhook with the secret, until both answer; with no webhook URL, getMe alone", async () => {
    const t = fakeTelegram();
    t.fail.push({ method: "getMe", status: 502 });
    expect(await t.client.setup(HOOK_URL)).toBe(false);
    expect(t.client.username).toBeNull();
    t.fail.push({ method: "setWebhook", status: 400 });
    expect(await t.client.setup(HOOK_URL)).toBe(false);
    expect(t.client.username).toBeNull(); // no link while Telegram can't reach the webhook
    expect(await t.client.setup(HOOK_URL)).toBe(true);
    expect(t.client.username).toBe("dellivery_test_bot");
    expect(t.calls.map((c) => c.method)).toEqual(["getMe", "getMe", "setWebhook", "getMe", "setWebhook"]);
    expect(t.calls.at(-1)?.body).toEqual({ url: HOOK_URL, secret_token: telegramSecret(), allowed_updates: ["message"] });
    expect(await t.client.setup(HOOK_URL)).toBe(true); // done: no more calls
    expect(t.calls).toHaveLength(5);
    const local = fakeTelegram(); // not on Fly: never point the bot's webhook somewhere else
    expect(await local.client.setup(null)).toBe(true);
    expect(local.calls.map((c) => c.method)).toEqual(["getMe"]);
  });

  it("with no token, there is no webhook and no link", async () => {
    const off = await world({ at: "2026-12-21T05:00:10Z" });
    try {
      const r = await off.app.request("/api/telegram/webhook", { method: "POST", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": telegramSecret() }, body: "{}" });
      expect(r.status).toBe(404);
      const desk = await off.desk();
      const id = await tryIt(desk);
      expect((await desk.get(`/api/console/conversations/${id}`)).body.telegram).toBeNull();
    } finally {
      await off.close();
    }
  });
});
