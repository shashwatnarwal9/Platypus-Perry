// UI §5 and §6: Telegram, a second way into the same engine (section 7). The Customers page shows t.me/<bot>?start=<code>; Start
// links that Telegram chat to the conversation, and from then on the chat's messages go through handleInbound like
// the web chat's. The outbox job sends every bot and desk message stored after the link, in order: replies,
// reminders and the desk's words alike. What stops a message (an opt-out, the promise guard) runs before it is
// stored, so the outbox never needs to ask.
// The token is in every API URL, so no URL is logged; nor is a chat id or anything a customer typed.
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import { telegramConversation, telegramSecret } from "./crypto.js";
import type { Db } from "./db.js";
import { type EngineDeps, event, handleInbound } from "./engine.js";
import { log } from "./log.js";
import { conversations, messages } from "./schema.js";

const INVALID = "This link isn't valid. Open it again from the message about your delivery.";
const HOW = "Open the link in the message about your delivery to talk to us here.";

type Sent = { ok: boolean; status: number; result?: unknown };
export type Telegram = ReturnType<typeof telegramClient>;
export function telegramClient(token: string, o: { base?: string; fetch?: typeof fetch } = {}) {
  const base = o.base ?? "https://api.telegram.org";
  const f = o.fetch ?? fetch;
  let username: string | null = null;
  const call = async (method: string, body: object): Promise<Sent> => {
    try {
      const r = await f(`${base}/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: unknown };
      return { ok: r.ok && j.ok === true, status: r.status, result: j.result };
    } catch {
      return { ok: false, status: 0 }; // a timeout or the network: the next run tries again
    }
  };
  return {
    call,
    // Known once setup has worked; until then the Customers page shows no link.
    get username() {
      return username;
    },
    // getMe, then setWebhook, until both answer. With no URL (not on Fly), getMe alone: a developer's run must
    // never point the bot's webhook away from production.
    async setup(url: string | null): Promise<boolean> {
      if (username) return true;
      const me = await call("getMe", {});
      if (!me.ok) {
        log("telegram_setup_failed", { method: "getMe", status: me.status });
        return false;
      }
      if (url) {
        const hook = await call("setWebhook", { url, secret_token: telegramSecret(), allowed_updates: ["message"] });
        if (!hook.ok) {
          log("telegram_setup_failed", { method: "setWebhook", status: hook.status });
          return false;
        }
      }
      username = (me.result as { username?: string } | undefined)?.username ?? null;
      log("telegram_on", { bot: username, webhook: url !== null });
      return username !== null;
    },
  };
}

// One update from the webhook. Text in a private chat only: groups, photos and stickers are left alone.
export async function onUpdate(d: EngineDeps, tg: Pick<Telegram, "call">, update: unknown) {
  const m = (update as { message?: { chat?: { id?: unknown; type?: unknown }; text?: unknown } } | null)?.message;
  if (m?.chat?.type !== "private" || typeof m.chat.id !== "number" || typeof m.text !== "string") return;
  const chat = String(m.chat.id);
  const start = /^\/start(?:@\w+)?(?:\s+(\S+))?$/u.exec(m.text.trim());
  if (start) {
    const id = start[1] ? telegramConversation(start[1]) : null;
    if (id && (await link(d, id, chat))) log("telegram_linked", { conversation_id: id });
    else await tg.call("sendMessage", { chat_id: chat, text: start[1] ? INVALID : HOW });
    return;
  }
  const [conv] = await d.db.select({ id: conversations.id }).from(conversations).where(eq(conversations.telegramChatId, chat)).limit(1);
  if (!conv) {
    await tg.call("sendMessage", { chat_id: chat, text: HOW });
    return;
  }
  log("telegram_in", { conversation_id: conv.id });
  await handleInbound(d, conv.id, m.text);
}

// One conversation per chat: a later Start moves the chat there. The latest bot or desk message goes again, so the
// customer sees what they are answering. Both timelines say so, which also tells the console: the one the chat left
// is on the web again.
async function link(d: EngineDeps, id: string, chat: string): Promise<boolean> {
  const [last] = await d.db
    .select({ seq: sql<number>`coalesce(max(${messages.seq}), 0)` })
    .from(messages)
    .where(and(eq(messages.conversationId, id), inArray(messages.author, ["bot", "desk"])));
  const after = Math.max(0, Number(last?.seq ?? 0) - 1);
  const [left, [conv]] = await d.db.transaction(async (tx) => [
    await tx.update(conversations).set({ telegramChatId: null }).where(and(eq(conversations.telegramChatId, chat), ne(conversations.id, id))).returning(),
    await tx.update(conversations).set({ telegramChatId: chat, telegramSentSeq: after }).where(eq(conversations.id, id)).returning(),
  ]);
  for (const c of left) await event(d, c, "telegram_unlinked", { reason: "moved" });
  if (!conv) return false;
  await event(d, conv, "telegram_linked", {});
  return true;
}

// The outbox (the "telegram" job, every 2 s, on one Machine at a time under its lease). A failed send waits for the
// next run. A 403 (the customer blocked the bot) or a 400 (a chat Telegram doesn't know) unlinks the chat, so it
// isn't tried every 2 s for ever, and the timeline says why; the web link still works. A 401 is our token, not the
// chat: nothing is unlinked.
// Known limit: a crash between a send and its count sends that message once more; Telegram has no idempotency key.
export async function deliver(d: { db: Db; now: () => Date }, tg: Pick<Telegram, "call">) {
  const due = await d.db
    .select({ id: conversations.id, chat: conversations.telegramChatId, seq: messages.seq, text: messages.text })
    .from(conversations)
    .innerJoin(messages, eq(messages.conversationId, conversations.id))
    .where(and(isNotNull(conversations.telegramChatId), gt(messages.seq, conversations.telegramSentSeq), inArray(messages.author, ["bot", "desk"])))
    .orderBy(asc(conversations.id), asc(messages.seq))
    .limit(100);
  const stuck = new Set<string>();
  const sent = new Map<string, number>();
  for (const m of due) {
    if (stuck.has(m.id)) continue; // keep the order: nothing after a failed message goes before it
    const r = await tg.call("sendMessage", { chat_id: m.chat, text: m.text });
    if (!r.ok) {
      stuck.add(m.id);
      log("telegram_send_failed", { conversation_id: m.id, status: r.status });
      if (r.status === 400 || r.status === 403) {
        const [gone] = await d.db
          .update(conversations)
          .set({ telegramChatId: null })
          .where(and(eq(conversations.id, m.id), eq(conversations.telegramChatId, m.chat ?? ""))) // a chat that moved here meanwhile stays
          .returning();
        if (gone) await event(d, gone, "telegram_unlinked", { reason: r.status === 403 ? "blocked" : "not_found" });
      }
      if (r.status === 429) break; // Telegram's flood limit: the next run goes on
      continue;
    }
    await d.db.update(conversations).set({ telegramSentSeq: m.seq }).where(and(eq(conversations.id, m.id), lt(conversations.telegramSentSeq, m.seq)));
    await d.db.update(messages).set({ deliveredAt: d.now() }).where(and(eq(messages.conversationId, m.id), eq(messages.seq, m.seq), isNull(messages.deliveredAt)));
    sent.set(m.id, (sent.get(m.id) ?? 0) + 1);
  }
  for (const [id, count] of sent) log("telegram_sent", { conversation_id: id, count });
}
