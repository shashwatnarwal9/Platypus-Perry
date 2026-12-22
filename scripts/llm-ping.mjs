// One test call to the LLM endpoint (Gate 0). Prints status, latency and the reply, never the key.
// Usage: node --env-file=.env scripts/llm-ping.mjs [model]
const base = process.env.LLM_BASE_URL ?? "https://integrate.api.nvidia.com/v1";
const key = process.env.LLM_API_KEY;
if (!key) {
  console.error("LLM_API_KEY is not set: put it in .env and run with node --env-file=.env");
  process.exit(1);
}
const model = process.argv[2] ?? process.env.LLM_MODEL ?? "nvidia/nemotron-3.5-super-vl-120b-a12b";
const extra = process.env.LLM_EXTRA && !process.argv[2] ? JSON.parse(process.env.LLM_EXTRA) : {}; // e.g. reasoning off (section 9.2)
const t0 = performance.now();
const res = await fetch(`${base}/chat/completions`, {
  method: "POST",
  headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
  body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply with one word: pong" }], max_tokens: 16, temperature: 0, ...extra }),
  signal: AbortSignal.timeout(30_000),
}).catch((e) => e);
if (res instanceof Error) {
  console.log(JSON.stringify({ status: res.name, model, ms: Math.round(performance.now() - t0) }));
  process.exit(1);
}
const body = await res.json().catch(() => null);
console.log(
  JSON.stringify({
    status: res.status,
    model,
    ms: Math.round(performance.now() - t0),
    reply: body?.choices?.[0]?.message?.content ?? body?.error ?? body,
    usage: body?.usage,
  }),
);
process.exitCode = res.ok ? 0 : 1;
