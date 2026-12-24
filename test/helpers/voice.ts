// Ring Rescue's mock telephony provider: it records each dial and answers like Twilio's Calls API. Webhooks are
// posted by the test itself (world.twilio), signed with this auth token the way Twilio signs them.
import type { Dial, VoiceProvider } from "../../src/server/voice.js";

export const TEST_TO = "+919876543221"; // the test person's phone (VOICE_TEST_TO); "+91 98•••21" on screen

export interface MockVoice extends VoiceProvider {
  dialled: (Dial & { sid: string })[];
  fail: string | null; // the error the next dials get
}
export function mockVoice(): MockVoice {
  const dialled: MockVoice["dialled"] = [];
  const p: MockVoice = {
    accountSid: `AC${"0".repeat(32)}`,
    authToken: "mock-twilio-auth-token",
    dialled,
    fail: null,
    async dial(d: Dial) {
      if (p.fail) return { ok: false as const, error: p.fail };
      const sid = `CA${String(dialled.length + 1).padStart(32, "0")}`;
      dialled.push({ ...d, sid });
      return { ok: true as const, sid, events: true };
    },
  };
  return p;
}
