// Section 11.2: the logs carry ids, intents, template ids, status codes and timings, and nothing a customer typed.
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { type World, world } from "../helpers/world.js";

let w: World;
beforeAll(async () => {
  w = await world({ at: "2026-12-21T05:00:10Z" });
});
afterAll(() => w.close());

it("a turn logs the hook, the reading and the reply, and no text, name, phone, address or key", async () => {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((s: string) => void lines.push(s));
  process.env.LOG = "on";
  const key = w.mock.addTenant();
  try {
    const n = w.mock.addNdr(key, { reason_code: "ADDRESS_ISSUE", customer: { name: "Kavya Raghunathan", phone: "9811122233", preferred_language: "en" } });
    const id = (await w.start(n.awb, key)).body.conversation_id as string;
    await w.send(id, "Flat 7B, Panchsheel Heights, near Sai Baba temple, 400099, call me on 9811122233");
  } finally {
    process.env.LOG = "off";
    spy.mockRestore();
  }
  const events = lines.map((l) => (JSON.parse(l) as { event: string }).event);
  expect(events).toEqual(expect.arrayContaining(["hook", "message_in", "message_out"]));
  const all = lines.join("\n");
  for (const secret of ["Kavya", "Raghunathan", "9811122233", "Panchsheel", "Sai Baba", "400099", key]) expect(all).not.toContain(secret);
});
