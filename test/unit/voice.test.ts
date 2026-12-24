// Ring Rescue's telephony helpers: a phone number as a tester types it, and Twilio's Calls API refusing a call.
import { describe, expect, it } from "vitest";
import { mobile, twilio } from "../../src/server/voice.js";

describe("a phone number the tester types", () => {
  it("is an Indian mobile as people write it, in E.164", () => {
    for (const s of ["9811122233", "98111 22233", "098111-22233", "+91 98111 22233", "919811122233", " (+91) 98111.22233 "]) expect(mobile(s), s).toBe("+919811122233");
  });
  it("anything else is no number: a landline or short number, another country, a typo", () => {
    for (const s of ["", "12345", "5811122233", "981112223", "98111222334", "+1 415 555 0100", "+44 7911 123456", "0091 98111 22233"]) expect(mobile(s), s).toBeNull();
  });
});

describe("Twilio's Calls API", () => {
  const dial = { to: "+919811122233", answerUrl: "https://calls.test/a", statusUrl: "https://calls.test/s" };
  const answering = (...replies: [number, Record<string, unknown>][]) => {
    const sent: URLSearchParams[] = [];
    const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      sent.push(init?.body as URLSearchParams);
      const [status, body] = replies[Math.min(sent.length, replies.length) - 1] ?? [500, {}];
      return new Response(JSON.stringify(body), { status });
    }) as typeof globalThis.fetch;
    return { sent, provider: twilio({ accountSid: `AC${"0".repeat(32)}`, authToken: "token", from: "+15550000000", fetch }) };
  };

  it("a trial account's unverified number (21219) fails at once, in a few words, with no number in them", async () => {
    const message = "The number +919811122233 is unverified. Trial accounts cannot make calls to unverified numbers; verify +919811122233 at twilio.com/user/account/phone-numbers/verified, or purchase a Twilio number to dial unverified numbers.";
    const t = answering([400, { code: 21219, message, status: 400 }]);
    expect(await t.provider.dial(dial)).toEqual({ ok: false, error: "Twilio's trial rings only verified numbers" });
    expect(t.sent).toHaveLength(1);
  });

  it("other trial refusals go again with only To, Url and StatusCallback, and then report no Ringing", async () => {
    const t = answering([400, { code: 20003, message: "Trial accounts have limited parameter access", status: 400 }], [201, { sid: "CA1" }]);
    expect(await t.provider.dial(dial)).toEqual({ ok: true, sid: "CA1", events: false });
    expect(t.sent.map((p) => [...new Set(p.keys())].sort())).toEqual([
      ["From", "StatusCallback", "StatusCallbackEvent", "To", "Url"],
      ["StatusCallback", "To", "Url"],
    ]);
  });
});
