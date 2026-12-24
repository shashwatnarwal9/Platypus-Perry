import { describe, expect, it } from "vitest";
import { chatToken, hash, seal, telegramConversation, telegramSecret, telegramStart, unseal } from "../../src/server/crypto.js";

process.env.APP_ENCRYPTION_KEY ??= "test-only-secret-0123456789abcdef0123456789";

describe("crypto (keys at rest, keyed hashes)", () => {
  it("seals with a fresh IV each time and unseals back", () => {
    const a = seal("tms_key_abcd");
    expect(a).not.toBe(seal("tms_key_abcd"));
    expect(a).not.toContain("tms_key_abcd");
    expect(unseal(a)).toBe("tms_key_abcd");
  });

  it("refuses a tampered value", () => {
    const [iv, tag, body] = seal("tms_key_abcd").split(".");
    const flipped = Buffer.from(body as string, "base64url");
    flipped[0] = (flipped[0] as number) ^ 1;
    expect(() => unseal([iv, tag, flipped.toString("base64url")].join("."))).toThrow();
  });

  it("hashes deterministically, separately per kind", () => {
    expect(hash("phone", "9000000001")).toBe(hash("phone", "9000000001"));
    expect(hash("phone", "9000000001")).not.toBe(hash("awb", "9000000001"));
    expect(hash("phone", "9000000001")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("Telegram's start code: the chat link's id and MAC in 64 hex characters, and any change is refused", () => {
    const id = "0b9a6c1e-2f3d-4a5b-8c7d-9e0f1a2b3c4d";
    const code = telegramStart(id);
    expect(code).toMatch(/^[0-9a-f]{64}$/); // a start parameter takes at most 64 of A-Z, a-z, 0-9, _ and -
    expect(telegramConversation(code)).toBe(id);
    expect(telegramConversation(`${code.slice(0, 63)}${code.endsWith("0") ? "1" : "0"}`)).toBeNull();
    expect(telegramConversation(code.slice(0, 63))).toBeNull();
    expect(telegramConversation(`${code}0`)).toBeNull();
    expect(telegramConversation(code.toUpperCase())).toBeNull();
    expect(telegramConversation(chatToken(id))).toBeNull(); // the web link's own form isn't a start code
    expect(telegramSecret()).toMatch(/^[0-9a-f]{64}$/); // the webhook's secret_token: 1 to 256 of A-Z, a-z, 0-9, _ and -
    expect(telegramSecret()).not.toBe(code.slice(32));
  });
});
