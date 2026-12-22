// Section 11.2: one logger, structured JSON, redacting. Never message text, names, addresses, keys or
// Authorization headers; phones appear as 91670•••21. Log ids, intents, template ids, status codes and timings.
const DROP = /^(?:text|message|messages|name|first|address|line1|landmark|phone|key|api_?key|tms_api_key|authorization|gloss(?:_en)?|masked)$/iu;
export const maskPhones = (s: string) => s.replace(/(?<!\d)(\d{5})\d{3}(\d{2})(?!\d)/gu, "$1•••$2");

export function redact(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (DROP.test(k)) continue;
    out[k] = typeof v === "string" ? maskPhones(v) : v;
  }
  return out;
}

// LOG=off keeps tests and evals quiet (thousands of turns); production logs everything below.
export const log = (event: string, fields: Record<string, unknown> = {}) => {
  if (process.env.LOG !== "off") console.log(JSON.stringify({ t: new Date().toISOString(), event, ...redact(fields) }));
};
