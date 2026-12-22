import { describe, expect, it } from "vitest";
import { hash, seal, unseal } from "../../src/server/crypto.js";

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
});
