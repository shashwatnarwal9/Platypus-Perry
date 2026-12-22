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

it("an error in a console route is logged by its name only: Drizzle puts a failed query's parameters in the message", async () => {
  const lines: string[] = [];
  const spyLog = vi.spyOn(console, "log").mockImplementation((s: string) => void lines.push(String(s)));
  const spyErr = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" ")));
  const desk = await w.signIn("ops");
  const db = w.db as unknown as Record<"select" | "execute", unknown>;
  const [select, execute] = [db.select, db.execute];
  process.env.LOG = "on";
  try {
    const fail = () => {
      throw new Error('Failed query: select * from ndrs where awb = $1\nparams: ["Kavya Raghunathan","9811122233"]');
    };
    [db.select, db.execute] = [fail, fail];
    const res = await w.app.request("/api/console/queue", { headers: { cookie: desk.cookie } });
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: { code: "INTERNAL" } });
  } finally {
    [db.select, db.execute] = [select, execute];
    process.env.LOG = "off";
    spyLog.mockRestore();
    spyErr.mockRestore();
  }
  const all = lines.join("\n");
  expect(all).not.toContain("Kavya");
  expect(all).not.toContain("9811122233");
  expect(all).toContain("http_error");
});
