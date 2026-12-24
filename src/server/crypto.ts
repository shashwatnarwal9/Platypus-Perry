// TMS keys are encrypted at rest (AES-256-GCM); keys, phones and AWBs are compared by keyed hash.
// Both keys derive from APP_ENCRYPTION_KEY, which lives in Fly secrets and .env only.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

function derive(purpose: string): Buffer {
  const secret = process.env.APP_ENCRYPTION_KEY;
  if (!secret || secret.length < 32) throw new Error("APP_ENCRYPTION_KEY must be set, 32 characters or more");
  return Buffer.from(hkdfSync("sha256", secret, "", purpose, 32));
}

export const hash = (kind: "tms-key" | "phone" | "awb" | "chat" | "telegram" | "call", value: string) => createHmac("sha256", derive("hash")).update(`${kind}:${value}`).digest("hex");

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derive("seal"), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
}

export function unseal(sealed: string): string {
  const [iv, tag, body] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
  if (!iv || !tag || !body) throw new Error("not a sealed value");
  const decipher = createDecipheriv("aes-256-gcm", derive("seal"), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}

// The web chat's signed link (section 12): the conversation id and a MAC of it. It doesn't expire: the link is the
// customer's for as long as the conversation lives.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
export const chatToken = (conversationId: string) => `${conversationId}.${hash("chat", conversationId).slice(0, 32)}`;
export function chatConversation(token: string): string | null {
  const [id = "", mac = "", ...rest] = token.split(".");
  if (rest.length > 0 || !UUID.test(id)) return null;
  const want = Buffer.from(hash("chat", id).slice(0, 32));
  const got = Buffer.from(mac);
  return got.length === want.length && timingSafeEqual(got, want) ? id : null;
}

// Telegram's start code (UI §6): the chat link's id and MAC as 64 hex characters, the most a start parameter takes
// (A-Z, a-z, 0-9, _ and -). Anyone with it can talk as the customer, as with the web link.
export const telegramStart = (conversationId: string) => `${conversationId.replaceAll("-", "")}${hash("chat", conversationId).slice(0, 32)}`;
export function telegramConversation(code: string): string | null {
  if (!/^[0-9a-f]{64}$/u.test(code)) return null;
  const h = code.slice(0, 32);
  return chatConversation(`${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.${code.slice(32)}`);
}
// The webhook's secret_token: Telegram sends it back in a header with every update. Derived, so there is no secret
// more to set.
export const telegramSecret = () => hash("telegram", "webhook");
