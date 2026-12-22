// An OpenAI-compatible chat completions server for tests. `answer` decides each reply from the model name and the
// user prompt; every request body is kept, so the PII canary (T24) can read exactly what would have left us.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type FakeAnswer = { status: 200; content: string } | { status: number } | { delayMs: number; content: string };
export interface FakeLlm {
  url: string; // base URL, ending in /v1
  requests: { model: string; system: string; user: string }[];
  answer: (model: string, user: string) => FakeAnswer;
  close(): Promise<void>;
}

export async function startFakeLlm(answer: FakeLlm["answer"]): Promise<FakeLlm> {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { model: string; messages: { role: string; content: string }[] };
    const user = body.messages.find((m) => m.role === "user")?.content ?? "";
    fake.requests.push({ model: body.model, system: body.messages.find((m) => m.role === "system")?.content ?? "", user });
    const a = fake.answer(body.model, user);
    const send = (content: string) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "fake",
          object: "chat.completion",
          created: 0,
          model: body.model,
          choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
          usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
        }),
      );
    };
    if ("delayMs" in a) return void setTimeout(() => (res.destroyed ? undefined : send(a.content)), a.delayMs);
    if (a.status !== 200) {
      res.writeHead(a.status, { "content-type": "application/json" });
      return void res.end(JSON.stringify({ error: { message: "fake", code: a.status } }));
    }
    send((a as { content: string }).content);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const fake: FakeLlm = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    requests: [],
    answer,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
  return fake;
}

// A reading the schema accepts. Tests override what they need.
export const reading = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    language: "en",
    intents: ["unclear"],
    day: { kind: "none" },
    slot: "none",
    address: { line1: null, landmark: null },
    info_question: null,
    gloss_en: "unclear",
    confidence: 0.5,
    ...over,
  });
