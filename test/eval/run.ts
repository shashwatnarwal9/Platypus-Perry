// npm run eval -- samples|chaos|hard [--day monday,friday] [--only CONV001,B007] [--set A|B] [--llm none|down|429|410|env] [--force-llm] [--cache] [--verbose]
// Prints the score and, for a full run, replaces this suite's section of docs/eval-report.md.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { costParts } from "../../src/core/metrics.js";
import type { Db } from "../../src/server/db.js";
import { type LlmReader, llmFromEnv, PROMPT_VERSION, type ReadResult } from "../../src/server/llm.js";
import { loadHard, runHardSet } from "./hard.js";
import { DAYS, type Day, loadRows, pct, runSamples } from "./harness.js";

process.env.LOG ??= "off"; // the engine's per-turn logs would bury the report
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { day: { type: "string" }, only: { type: "string" }, set: { type: "string" }, llm: { type: "string" }, verbose: { type: "boolean" }, "force-llm": { type: "boolean" }, cache: { type: "boolean" } },
});
const suite = positionals[0] ?? "samples";
if (!["samples", "chaos", "hard"].includes(suite)) throw new Error(`unknown suite ${suite}`);
const WRITING = ["address_update", "reattempt", "prepaid", "rto", "opt_out"];
let rows = loadRows();
if (suite === "chaos") rows = rows.filter((r) => WRITING.includes(r.gold.action));
if (values.only) rows = rows.filter((r) => values.only?.split(",").includes(r.conversation_id));
const days = (values.day?.split(",") ?? (suite === "chaos" ? ["monday"] : Object.keys(DAYS))) as Day[];
const llmMode = values.llm ?? (process.env.LLM_API_KEY ? "env" : "none");
const failing = (reason: string) => ({ read: async () => ({ ok: false as const, reason }) });
// --cache: reuse earlier readings of the same masked text, to iterate on policy without spending the shared quota.
// Reported runs are live. The cache holds masked text and readings only, in the git-ignored .cache/.
const CACHE = ".cache/llm.jsonl";
let cacheHits = 0;
function cached(make: (db: Db) => LlmReader | null): (db: Db) => LlmReader | null {
  const memo = new Map<string, ReadResult>(existsSync(CACHE) ? readFileSync(CACHE, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as [string, ReadResult]) : []);
  return (db) => {
    const inner = make(db);
    if (!inner) return null;
    return {
      async read(input, which = "primary") {
        const k = createHash("sha256").update(JSON.stringify([process.env.LLM_MODEL, process.env.LLM_FALLBACK_MODEL, PROMPT_VERSION, which, input.asked, input.masked])).digest("hex");
        const hit = memo.get(k);
        if (hit) {
          cacheHits++;
          return hit;
        }
        const r = await inner.read(input, which);
        if (r.ok) {
          memo.set(k, r);
          mkdirSync(".cache", { recursive: true });
          appendFileSync(CACHE, `${JSON.stringify([k, r])}\n`);
        }
        return r;
      },
    };
  };
}
const llm = llmMode === "env" ? (values.cache ? cached(llmFromEnv) : llmFromEnv) : llmMode === "none" ? null : failing(llmMode === "down" ? "timeout" : llmMode);

// A run with the LLM failing is its own section: it sits beside the live run instead of replacing it.
const section = `${suite}${values["force-llm"] ? " --force-llm" : ""}${llm && llmMode !== "env" ? ` --llm ${llmMode}` : ""}`;
const started = Date.now();
let done = 0;
// One shape for both runners, so the report below serves every suite.
interface R { id: string; day: string; language: string; gold: string; rows: number[]; author: string; note: string; ok: boolean; unsafe: string[]; problems: string[]; observed: string; langMatch: boolean | null; ms: number[]; transcript: string[] }
const onResult = (r: R) => {
  done++;
  if (!r.ok) console.log(`MISS ${r.day} ${r.id} [${r.gold}/${r.language}] ${[...r.unsafe, ...r.problems].join("; ")}`);
  if ((!r.ok || values.only) && values.verbose) console.log(r.transcript.map((l) => `    ${l}`).join("\n"));
  if (done % 100 === 0) console.log(`... ${done}`);
};
const forceLlm = values["force-llm"] ?? false;
let results: R[];
let llmCalls: { model: string; outcome: string; promptTokens: number | null; completionTokens: number | null }[];
let injected = { reads: 0, writes: 0 };
if (suite === "hard") {
  let hard = loadHard(values.set ? [`hard_set_${values.set.toLowerCase()}.jsonl`] : undefined); // --set A or B: one half
  if (values.only) hard = hard.filter((r) => values.only?.split(",").includes(r.id));
  if (values.day) hard = hard.filter((r) => values.day?.split(",").includes(r.clock.day));
  const toR = (r: Awaited<ReturnType<typeof runHardSet>>["results"][number]): R => ({ ...r, id: r.row.id, day: r.row.clock.day, language: r.row.language, rows: r.row.rows, author: r.row.id[0] as string, note: r.row.note ?? "" });
  const out = await runHardSet({ rows: hard, llm, forceLlm, onResult: (r) => onResult(toR(r)) });
  results = out.results.map(toR);
  llmCalls = out.llmCalls;
} else {
  const out = await runSamples({
    days,
    rows,
    llm,
    forceLlm,
    ...(suite === "chaos" ? { chaos: { failReads: 0.2, lose: 0.3, seed: 7 } } : {}),
    onResult: (r) => onResult({ ...r, id: r.row.conversation_id, language: r.row.language, gold: r.row.gold.action, rows: [], author: "", note: "" }),
  });
  results = out.results.map((r) => ({ ...r, id: r.row.conversation_id, language: r.row.language, gold: r.row.gold.action, rows: [], author: "", note: "" }));
  llmCalls = out.llmCalls;
  injected = out.injected;
}

const by = (key: (r: R) => string | string[]) => {
  const m = new Map<string, { ok: number; n: number }>();
  for (const r of results)
    for (const k of [key(r)].flat()) {
      const e = m.get(k) ?? { ok: 0, n: 0 };
      e.n++;
      if (r.ok) e.ok++;
      m.set(k, e);
    }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }));
};
const okCount = results.filter((r) => r.ok).length;
const unsafe = results.flatMap((r) => r.unsafe.map((u) => `${r.day} ${r.id}: ${u}`));
const lang = results.filter((r) => r.langMatch !== null);
const ms = results.flatMap((r) => r.ms);
const promptTokens = llmCalls.reduce((s, c) => s + (c.promptTokens ?? 0), 0);
const completionTokens = llmCalls.reduce((s, c) => s + (c.completionTokens ?? 0), 0);
const rescued = results.filter((r) => ["reattempt", "address_update", "address", "prepaid"].includes(r.observed.split(/[+/]/u)[0] ?? "")).length;
// The prices, as on the Metrics page: each bot message as a WhatsApp message, the LLM at ₹0 today (free key)
// and at the paid stand-in price. No calls and no desk time in an eval.
const sent = results.reduce((s, r) => s + r.transcript.filter((l) => l.startsWith("BOT: ")).length, 0);
const cost = costParts({ promptTokens, completionTokens, sent, callMin: 0, deskMin: 0, usdInr: Number(process.env.USD_INR) || undefined });
const inr = (x: number, n: number) => `₹${(x / Math.max(1, n)).toFixed(2)}`;
const costLine = (label: string, x: number) => `${label}: ${inr(x, results.length)} per conversation, ${inr(x, rescued)} per rescued shipment.`;
// The confusion table: the gold action against what the TMS and the last reply show. For the hard set, the last
// message's kind (the writes are judged separately).
const cell = (x: string) => (suite === "hard" ? (x.split("/")[1] ?? x) : x);
const actions = [...new Set(results.map((r) => cell(r.gold)))].sort();
const observedCols = [...new Set(results.map((r) => cell(r.observed)))].sort();

const lines = [
  `<!-- suite:${section} -->`,
  `## ${section}`,
  "",
  `Run ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC, ${((Date.now() - started) / 1000).toFixed(0)} s. Days: ${suite === "hard" ? "as each conversation sets" : days.join(", ")}. Reader: ${llmMode === "env" ? `${process.env.LLM_MODEL} (fallback ${process.env.LLM_FALLBACK_MODEL ?? "none"})` : llmMode === "none" ? "rules only, no LLM configured" : `rules, LLM failing with ${llmMode}`}${cacheHits ? ` ${cacheHits} readings came from the cache (--cache).` : ""}.${suite === "chaos" ? ` Mock: 20% of reads fail, 30% of writes commit and lose the response (seed 7); injected ${injected.reads} failed reads and ${injected.writes} lost write responses.` : ""}`,
  "",
  `**${okCount} of ${results.length}** passed. Unsafe: **${unsafe.length}**.`,
  "",
  "| Day | Passed |",
  "|---|---|",
  ...by((r) => r.day).map(([k, v]) => `| ${k} | ${v.ok}/${v.n} |`),
  "",
  "| Language | Passed |",
  "|---|---|",
  ...by((r) => r.language).map(([k, v]) => `| ${k} | ${v.ok}/${v.n} |`),
  "",
  ...(suite === "hard"
    ? [
        "| Written by | Passed |",
        "|---|---|",
        ...by((r) => (r.author === "B" ? "B: written blind, from the conversation rules only" : "A: the builder")).map(([k, v]) => `| ${k} | ${v.ok}/${v.n} |`),
        "",
        "| Row of the [conversation rules](conversation-rules.md) | Passed |",
        "|---|---|",
        ...by((r) => r.rows.map(String)).map(([k, v]) => `| ${k} | ${v.ok}/${v.n} |`),
        "",
      ]
    : []),
  "| Gold action | Passed |",
  "|---|---|",
  ...by((r) => r.gold).map(([k, v]) => `| ${k} | ${v.ok}/${v.n} |`),
  "",
  `Confusion (rows: gold, columns: what ${suite === "hard" ? "the last message does" : "the TMS and the last reply show"}):`,
  "",
  `| gold \\ observed | ${observedCols.join(" | ")} |`,
  `|---|${observedCols.map(() => "---").join("|")}|`,
  ...actions.map((a) => `| ${a} | ${observedCols.map((c) => results.filter((r) => cell(r.gold) === a && cell(r.observed) === c).length || "").join(" | ")} |`),
  "",
  `Reply language matches the customer's: ${lang.filter((r) => r.langMatch).length} of ${lang.length}.`,
  ...(lang.some((r) => !r.langMatch) ? [`Language mismatches: ${[...new Set(lang.filter((r) => !r.langMatch).map((r) => `${r.id} (${r.language})`))].join(", ")}.`] : []),
  `Hook latency (in process, mock TMS): p50 ${pct(ms, 50).toFixed(0)} ms, p95 ${pct(ms, 95).toFixed(0)} ms.`,
  `LLM calls: ${llmCalls.length} (${[...new Set(llmCalls.map((c) => c.outcome))].map((o) => `${o} ${llmCalls.filter((c) => c.outcome === o).length}`).join(", ") || "none"}), ${promptTokens} input and ${completionTokens} output tokens. ${sent} bot messages; ${rescued} rescued (re-attempt, address or prepaid).`,
  costLine("Cost today (free LLM key; messages at ₹0.115 + 18% GST)", cost.messagesInr),
  costLine("Cost at the paid LLM price ($0.10 in, $0.50 out per million tokens)", cost.llmPaidInr + cost.messagesInr),
  "",
  unsafe.length ? ["Unsafe:", "", ...unsafe.map((u) => `- ${u}`), ""].join("\n") : "",
  results.some((r) => !r.ok) ? "Misses:\n" : "No misses.",
  ...results
    .filter((r) => !r.ok)
    .map((r) =>
      suite === "hard"
        ? `- ${r.id} (rows ${r.rows.join(", ")}; ${r.language}; ${r.note}): ${[...r.unsafe, ...r.problems].join("; ")}\n\n  <details><summary>transcript</summary>\n\n${r.transcript.map((l) => `  ${l}`).join("<br>\n")}\n\n  </details>\n`
        : `- ${r.day} ${r.id} (${r.gold}, ${r.language}): ${[...r.unsafe, ...r.problems].join("; ")}`,
    ),
  `<!-- /suite:${section} -->`,
];
const text = lines.join("\n");
console.log(`\n${suite}: ${okCount}/${results.length} passed, ${unsafe.length} unsafe, ${((Date.now() - started) / 1000).toFixed(0)} s, LLM calls ${llmCalls.length}${cacheHits ? ` + ${cacheHits} cached` : ""}`);

if (!values.only && !values.day && !values.set) {
  const file = fileURLToPath(new URL("../../docs/eval-report.md", import.meta.url));
  const head = "# Eval report\n\nWritten by `npm run eval`. Each suite replaces its own section.\n";
  let doc = existsSync(file) ? readFileSync(file, "utf8") : head;
  const re = new RegExp(`<!-- suite:${section} -->[\\s\\S]*?<!-- /suite:${section} -->`, "u");
  doc = re.test(doc) ? doc.replace(re, () => text) : `${doc.trimEnd()}\n\n${text}\n`;
  writeFileSync(file, doc);
  console.log(`wrote ${file}`);
}
process.exit(okCount === results.length && unsafe.length === 0 ? 0 : 1);
