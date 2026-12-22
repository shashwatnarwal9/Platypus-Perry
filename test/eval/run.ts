// npm run eval -- samples|chaos [--day monday,friday] [--only CONV001,CONV002] [--llm none|down|429|410|env] [--force-llm] [--verbose]
// Prints the score and, for a full run, replaces this suite's section of docs/eval-report.md.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { llmFromEnv } from "../../src/server/llm.js";
import { DAYS, type Day, loadRows, pct, type Result, runSamples } from "./harness.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { day: { type: "string" }, only: { type: "string" }, llm: { type: "string" }, verbose: { type: "boolean" }, "force-llm": { type: "boolean" } },
});
const suite = positionals[0] ?? "samples";
if (!["samples", "chaos"].includes(suite)) throw new Error(`unknown suite ${suite}`);
const WRITING = ["address_update", "reattempt", "prepaid", "rto", "opt_out"];
let rows = loadRows();
if (suite === "chaos") rows = rows.filter((r) => WRITING.includes(r.gold.action));
if (values.only) rows = rows.filter((r) => values.only?.split(",").includes(r.conversation_id));
const days = (values.day?.split(",") ?? (suite === "chaos" ? ["monday"] : Object.keys(DAYS))) as Day[];
const llmMode = values.llm ?? (process.env.LLM_API_KEY ? "env" : "none");
const failing = (reason: string) => ({ read: async () => ({ ok: false as const, reason }) });
const llm = llmMode === "env" ? llmFromEnv : llmMode === "none" ? null : failing(llmMode === "down" ? "timeout" : llmMode);

const section = `${suite}${values["force-llm"] ? " --force-llm" : ""}`;
const started = Date.now();
let done = 0;
const { results, llmCalls, injected } = await runSamples({
  days,
  rows,
  llm,
  forceLlm: values["force-llm"] ?? false,
  ...(suite === "chaos" ? { chaos: { failReads: 0.2, lose: 0.3, seed: 7 } } : {}),
  onResult: (r) => {
    done++;
    if (!r.ok) console.log(`MISS ${r.day} ${r.row.conversation_id} [${r.row.gold.action}/${r.row.language}] ${[...r.unsafe, ...r.problems].join("; ")}`);
    if ((!r.ok || values.only) && values.verbose) console.log(r.transcript.map((l) => `    ${l}`).join("\n"));
    if (done % 100 === 0) console.log(`... ${done}`);
  },
});

const by = (key: (r: Result) => string) => {
  const m = new Map<string, { ok: number; n: number }>();
  for (const r of results) {
    const k = key(r);
    const e = m.get(k) ?? { ok: 0, n: 0 };
    e.n++;
    if (r.ok) e.ok++;
    m.set(k, e);
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
};
const okCount = results.filter((r) => r.ok).length;
const unsafe = results.flatMap((r) => r.unsafe.map((u) => `${r.day} ${r.row.conversation_id}: ${u}`));
const lang = results.filter((r) => r.langMatch !== null);
const ms = results.flatMap((r) => r.ms);
const tokens = llmCalls.reduce((s, c) => s + (c.promptTokens ?? 0) + (c.completionTokens ?? 0), 0);
const rescued = results.filter((r) => ["reattempt", "address_update", "prepaid"].includes(r.observed.split("+")[0] ?? "")).length;
const inrPerMTok = Number(process.env.EVAL_INR_PER_MTOK ?? 0);
const llmInr = (tokens / 1e6) * inrPerMTok;
const actions = [...new Set(results.map((r) => r.row.gold.action))].sort();
const observedCols = [...new Set(results.map((r) => r.observed))].sort();

const lines = [
  `<!-- suite:${section} -->`,
  `## ${section}`,
  "",
  `Run ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC, ${((Date.now() - started) / 1000).toFixed(0)} s. Days: ${days.join(", ")}. Reader: ${llmMode === "env" ? `${process.env.LLM_MODEL} (fallback ${process.env.LLM_FALLBACK_MODEL ?? "none"})` : llmMode === "none" ? "rules only, no LLM configured" : `rules, LLM failing with ${llmMode}`}.${suite === "chaos" ? ` Mock: 20% of reads fail, 30% of writes commit and lose the response (seed 7); injected ${injected.reads} failed reads and ${injected.writes} lost write responses.` : ""}`,
  "",
  `**${okCount} of ${results.length}** passed. Unsafe: **${unsafe.length}**.`,
  "",
  "| Day | Passed |",
  "|---|---|",
  ...by((r) => r.day).map(([k, v]) => `| ${k} | ${v.ok}/${v.n} |`),
  "",
  "| Language | Passed |",
  "|---|---|",
  ...by((r) => r.row.language).map(([k, v]) => `| ${k} | ${v.ok}/${v.n} |`),
  "",
  "| Gold action | Passed |",
  "|---|---|",
  ...by((r) => r.row.gold.action).map(([k, v]) => `| ${k} | ${v.ok}/${v.n} |`),
  "",
  "Confusion (rows: gold action, columns: what the TMS and the last reply show):",
  "",
  `| gold \\ observed | ${observedCols.join(" | ")} |`,
  `|---|${observedCols.map(() => "---").join("|")}|`,
  ...actions.map((a) => `| ${a} | ${observedCols.map((c) => results.filter((r) => r.row.gold.action === a && r.observed === c).length || "").join(" | ")} |`),
  "",
  `Reply language matches the customer's: ${lang.filter((r) => r.langMatch).length} of ${lang.length}.`,
  ...(lang.some((r) => !r.langMatch) ? [`Language mismatches: ${[...new Set(lang.filter((r) => !r.langMatch).map((r) => `${r.row.conversation_id} (${r.row.language})`))].join(", ")}.`] : []),
  `Hook latency (in process, mock TMS): p50 ${pct(ms, 50).toFixed(0)} ms, p95 ${pct(ms, 95).toFixed(0)} ms.`,
  `LLM calls: ${llmCalls.length} (${[...new Set(llmCalls.map((c) => c.outcome))].map((o) => `${o} ${llmCalls.filter((c) => c.outcome === o).length}`).join(", ") || "none"}), ${tokens} tokens. LLM cost at ₹${inrPerMTok} per million tokens: ₹${llmInr.toFixed(2)} in all, ₹${(llmInr / Math.max(1, results.length)).toFixed(4)} per conversation, ₹${(llmInr / Math.max(1, rescued)).toFixed(4)} per rescued shipment (${rescued} rescued: re-attempt, address or prepaid).`,
  "",
  unsafe.length ? ["Unsafe:", "", ...unsafe.map((u) => `- ${u}`), ""].join("\n") : "",
  results.some((r) => !r.ok) ? "Misses:\n" : "No misses.",
  ...results.filter((r) => !r.ok).map((r) => `- ${r.day} ${r.row.conversation_id} (${r.row.gold.action}, ${r.row.language}): ${[...r.unsafe, ...r.problems].join("; ")}`),
  `<!-- /suite:${section} -->`,
];
const text = lines.join("\n");
console.log(`\n${suite}: ${okCount}/${results.length} passed, ${unsafe.length} unsafe, ${((Date.now() - started) / 1000).toFixed(0)} s`);

if (!values.only && !values.day) {
  const file = fileURLToPath(new URL("../../docs/eval-report.md", import.meta.url));
  const head = "# Eval report\n\nWritten by `npm run eval`. Each suite replaces its own section.\n";
  let doc = existsSync(file) ? readFileSync(file, "utf8") : head;
  const re = new RegExp(`<!-- suite:${section} -->[\\s\\S]*?<!-- /suite:${section} -->`, "u");
  doc = re.test(doc) ? doc.replace(re, () => text) : `${doc.trimEnd()}\n\n${text}\n`;
  writeFileSync(file, doc);
  console.log(`wrote ${file}`);
}
process.exit(okCount === results.length && unsafe.length === 0 ? 0 : 1);
