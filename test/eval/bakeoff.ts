// Section 9.2: the model bake-off. 60 masked messages, 15 per language, none from the samples or the hard set,
// scored on intent, day, slot, address spans, valid JSON and latency. It sends the reader's own request
// (requestBody), masks and maps spans back like the engine, and paces calls under the 20 a minute that section 9.2
// allows evals. Usage: npm run bakeoff [-- --models qwen,inkling] [-- --limit 5]. Partial runs don't write the report.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import OpenAI from "openai";
import { z } from "zod";
import { type Masked, mask, unmask } from "../../src/core/mask.js";
import { INTENTS, type Reading } from "../../src/core/parse.js";
import type { Ask, Op } from "../../src/core/policy.js";
import { askedLine } from "../../src/server/engine.js";
import { type JsonMode, type ModelCfg, PROMPT_VERSION, parseReply, requestBody } from "../../src/server/llm.js";
import { loadHard } from "./hard.js";
import { loadRows, pct } from "./harness.js";

const fixture = (f: string) => fileURLToPath(new URL(`../fixtures/${f}`, import.meta.url));

const DayZ = z.strictObject({
  kind: z.enum(["none", "today", "tomorrow", "day_after_tomorrow", "in_3_days", "weekday", "date", "later"]),
  weekday: z.number().int().min(0).max(6).optional(),
  day_of_month: z.number().int().min(1).max(31).optional(),
  month: z.number().int().min(1).max(12).optional(),
});
const SlotZ = z.enum(["morning", "afternoon", "evening", "any", "none"]);
const IntentZ = z.enum(INTENTS);
const BakeRowZ = z.strictObject({
  id: z.string().regex(/^[EHGT]\d{2}$/u),
  language: z.enum(["en", "hi", "hinglish", "ta"]),
  asked: z.string().optional(), // what our last message asked (an Ask), or
  proposal: z.strictObject({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u), slot: SlotZ }).optional(), // what we proposed
  text: z.string().min(1),
  gold: z.strictObject({
    intents: z.array(IntentZ).min(1),
    alt_intents: z.array(z.array(IntentZ).min(1)).optional(), // other readings that are just as right
    day: z.union([DayZ, z.array(DayZ).min(1)]),
    slot: z.union([SlotZ, z.array(SlotZ).min(1)]),
    line1: z.string().nullable(),
    landmark: z.string().nullable(),
  }),
});
export type BakeRow = z.infer<typeof BakeRowZ>;
type Day = z.infer<typeof DayZ>;

// A made-up customer, so masking runs as it does in a real conversation.
const KNOWN = { name: "Kavitha Raghunathan", phone: "9876501234", line1: "14 Kamarajar Salai", landmark: null, pincode: "600005", brand: "Dellivery", item: "parcel" };
export const maskRow = (r: BakeRow): Masked => mask(r.text, KNOWN, { expectAddress: ["address", "pincode", "street"].includes(r.asked ?? "") });
export const askedOf = (r: BakeRow): string =>
  askedLine((r.asked ?? "none") as Ask, r.proposal ? [{ op: "reattempt", body: { ...r.proposal } } as Op] : null);

const plain = (s: string) => s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
export function loadBakeoff(file = fixture("bakeoff.jsonl")): BakeRow[] {
  const rows = readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l, i) => {
      const p = BakeRowZ.safeParse(JSON.parse(l));
      if (!p.success) throw new Error(`bakeoff.jsonl line ${i + 1}: ${z.prettifyError(p.error)}`);
      return p.data;
    });
  const hard = loadHard(["hard_set_a.jsonl", "hard_set_b.jsonl"].filter((f) => existsSync(fixture(f))));
  const taken = new Set([...loadRows().flatMap((r) => r.customer_turns), ...hard.flatMap((r) => r.turns.filter((t): t is string => typeof t === "string"))].map(plain));
  const ids = new Set<string>();
  for (const r of rows) {
    if (ids.has(r.id)) throw new Error(`bakeoff.jsonl: duplicate id ${r.id}`);
    ids.add(r.id);
    if ((r.asked === undefined) === (r.proposal === undefined)) throw new Error(`${r.id}: give asked or proposal, one of them`);
    if (!askedOf(r)) throw new Error(`${r.id}: unknown asked "${r.asked}"`);
    if (taken.has(plain(r.text))) throw new Error(`${r.id}: this message is in the samples or the hard set`);
    if (!maskRow(r).clean) throw new Error(`${r.id}: masks unclean, so the engine would not send it`);
  }
  return rows;
}

// Landmark cue words say where the landmark is, not what it is; a model may keep or drop them.
const CUE = /(?:^|\s)(?:near|nr|opp|opposite|behind|beside|next to|landmark|ke paas|ke pass|ke saamne|ke samne|के पास|के सामने|पास|सामने|அருகில்|அருகே|எதிரில்|பக்கத்தில்)(?=\s|$)/gu;
const normSpan = (s: string | null) =>
  ` ${(s ?? "").normalize("NFC").toLowerCase().replace(/[.,;:()'’"!?-]/gu, " ")} `
    .replace(CUE, " ")
    .replace(/\s+/gu, " ")
    .trim();
// Same span, give or take punctuation, cue words and a short tail such as the city.
export function spanOk(gold: string | null, got: string | null): boolean {
  const a = normSpan(gold);
  const b = normSpan(got);
  if (!a || !b) return !a && !b;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  return l.includes(s) && s.length / l.length >= 0.7;
}
export function dayOk(gold: Day | Day[], got: Reading["day"]): boolean {
  return [gold]
    .flat()
    .some(
      (g) =>
        g.kind === got.kind &&
        (g.kind !== "weekday" || g.weekday === got.weekday) &&
        (g.kind !== "date" || (g.day_of_month === got.day_of_month && (g.month === undefined || g.month === got.month))),
    );
}
export function intentsOk(gold: { intents: readonly string[]; alt_intents?: readonly (readonly string[])[] }, got: readonly string[]): boolean {
  const key = (xs: readonly string[]) => [...new Set(xs)].sort().join(",");
  return [gold.intents, ...(gold.alt_intents ?? [])].some((g) => key(g) === key(got));
}
export interface Score {
  valid: boolean;
  intent: boolean;
  day: boolean;
  slot: boolean;
  address: boolean;
}
export function scoreReading(r: BakeRow, x: Reading | null, m: Masked): Score {
  if (!x) return { valid: false, intent: false, day: false, slot: false, address: false };
  const back = (s: string | null) => (s ? unmask(s, m) : null); // the engine's mapping: a span not in the masked text is dropped
  return {
    valid: true,
    intent: intentsOk(r.gold, x.intents),
    day: dayOk(r.gold.day, x.day),
    slot: [r.gold.slot].flat().includes(x.slot),
    address: spanOk(r.gold.line1, back(x.address.line1)) && spanOk(r.gold.landmark, back(x.address.landmark)),
  };
}

// Chat models that answered on 22 Dec 2026, with the switch that turns reasoning off (section 9.2 rule 5). The probe
// and the models left out are in docs/decisions.md.
const THINK_OFF = { chat_template_kwargs: { enable_thinking: false } };
const CANDIDATES: (Omit<ModelCfg, "jsonMode"> & { maker: string })[] = [
  { model: "qwen/qwen4-35b-a3b", maker: "Qwen", extra: THINK_OFF },
  { model: "nvidia/nemotron-3.5-lightning-30b-a3b", maker: "NVIDIA", extra: THINK_OFF },
  { model: "nvidia/nemotron-3.5-super-vl-120b-a12b", maker: "NVIDIA", extra: THINK_OFF },
  { model: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", maker: "NVIDIA", extra: THINK_OFF },
  { model: "thinkingmachines/inkling-2-small", maker: "Thinking Machines", extra: { reasoning_effort: "none" } },
  { model: "thinkingmachines/inkling-2-mini", maker: "Thinking Machines", extra: { reasoning_effort: "none" } }, // no switch worked: it reasons anyway
];
const MODES: JsonMode[] = ["json_schema", "guided_json", "json_object", "none"];
// Two short probes, not scored, pick each model's JSON mode: the first that gives valid readings for both.
const PROBES = [
  { asked: askedLine("day_slot", null), masked: "kal shaam ko bhej dena" },
  { asked: askedLine("address", null), masked: "Flat ⟦N1⟧, ⟦W1⟧ ⟦W2⟧, MG Road, near ⟦W3⟧ Mall, ⟦PIN1⟧" },
];

interface Res {
  id: string;
  language: string;
  ms: number;
  error: string | null;
  score: Score;
  reading: Reading | null;
}
interface Run {
  model: string;
  maker: string;
  jsonMode: JsonMode | null;
  results: Res[];
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
  const only = opt("--models")?.split(",");
  const limit = Number(opt("--limit") ?? Number.POSITIVE_INFINITY);
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) throw new Error("LLM_API_KEY is not set: put it in .env and run npm run bakeoff");
  const client = new OpenAI({ baseURL: process.env.LLM_BASE_URL ?? "https://integrate.api.nvidia.com/v1", apiKey, maxRetries: 0, timeout: 12_000 });
  const rows = loadBakeoff().slice(0, limit);
  let next = 0;
  const call = async (m: ModelCfg, input: { masked: string; asked: string }) => {
    const wait = next - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    next = Date.now() + 60_000 / 18; // section 9.2: evals stay under 20 a minute
    const t0 = performance.now();
    try {
      const res = await client.chat.completions.create(requestBody(m, input) as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
      return { reading: parseReply(res.choices[0]?.message?.content ?? ""), ms: performance.now() - t0, error: null };
    } catch (e) {
      const status = (e as { status?: number }).status;
      return { reading: null, ms: performance.now() - t0, error: status ? String(status) : e instanceof OpenAI.APIConnectionTimeoutError ? "timeout" : "error" };
    }
  };

  const runs: Run[] = [];
  for (const c of CANDIDATES.filter((x) => !only || only.some((o) => x.model.includes(o)))) {
    let jsonMode: JsonMode | null = null;
    for (const mode of MODES) {
      let ok = true;
      for (const p of PROBES) if (!(await call({ ...c, jsonMode: mode }, p)).reading) ok = false;
      if (ok) {
        jsonMode = mode;
        break;
      }
    }
    const results: Res[] = [];
    if (jsonMode)
      for (const r of rows) {
        const m = maskRow(r);
        const x = await call({ ...c, jsonMode }, { masked: m.masked, asked: askedOf(r) });
        results.push({ id: r.id, language: r.language, ms: x.ms, error: x.error, score: scoreReading(r, x.reading, m), reading: x.reading });
        process.stderr.write(`\r${c.model}: ${results.length}/${rows.length}`);
      }
    process.stderr.write(`\r${c.model}: ${jsonMode ? `done in mode ${jsonMode}` : "no JSON mode gave valid readings"}\n`);
    runs.push({ model: c.model, maker: c.maker, jsonMode, results });
  }
  const md = report(runs, rows);
  console.log(md);
  if (!only && limit === Number.POSITIVE_INFINITY) writeFileSync(fileURLToPath(new URL("../../docs/bakeoff.md", import.meta.url)), md);
}

const all4 = (s: Score) => s.intent && s.day && s.slot && s.address;
function report(runs: Run[], rows: BakeRow[]): string {
  const n = rows.length;
  const lines = [
    "# Model bake-off (section 9.2)",
    "",
    `Written by \`npm run bakeoff\` on ${new Date().toISOString().slice(0, 10)}: ${n} masked messages (\`test/fixtures/bakeoff.jsonl\`), prompt ${PROMPT_VERSION}, temperature 0, reasoning off where the model allows it, at most 18 calls a minute, 12 s timeout. A reading counts only if it validates against the schema; an address span counts only if the engine would map it back. "All four" means intent, day, slot and address all right; the last column splits it by language.`,
    "",
    "| Model | Maker | JSON mode | Valid JSON | Intent | Day | Slot | Address | All four | en · hi · hinglish · ta | p50 ms | p95 ms | Errors |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
  ];
  const ranked = [...runs].sort((a, b) => b.results.filter((x) => all4(x.score)).length - a.results.filter((x) => all4(x.score)).length);
  for (const r of ranked) {
    if (!r.jsonMode) {
      lines.push(`| ${r.model} | ${r.maker} | none worked | 0/${n} | | | | | | | | | |`);
      continue;
    }
    const c = (f: (s: Score) => boolean, xs = r.results) => xs.filter((x) => f(x.score)).length;
    const byLang = ["en", "hi", "hinglish", "ta"].map((l) => c(all4, r.results.filter((x) => x.language === l))).join(" · ");
    const errors = Object.entries(Object.groupBy(r.results.filter((x) => x.error), (x) => x.error as string)).map(([k, v]) => `${k} ×${v?.length}`);
    const ms = r.results.map((x) => x.ms);
    lines.push(
      `| ${r.model} | ${r.maker} | ${r.jsonMode} | ${c((s) => s.valid)}/${n} | ${c((s) => s.intent)} | ${c((s) => s.day)} | ${c((s) => s.slot)} | ${c((s) => s.address)} | **${c(all4)}/${n}** | ${byLang} | ${Math.round(pct(ms, 50))} | ${Math.round(pct(ms, 95))} | ${errors.join(", ") || "0"} |`,
    );
  }
  for (const r of ranked.filter((x) => x.jsonMode)) {
    lines.push("", `## ${r.model}: misses`, "");
    for (const x of r.results.filter((y) => !all4(y.score))) {
      const wrong = (["valid", "intent", "day", "slot", "address"] as const).filter((k) => !x.score[k]);
      const got = x.reading ? JSON.stringify({ intents: x.reading.intents, day: x.reading.day, slot: x.reading.slot, address: x.reading.address }) : (x.error ?? "invalid JSON");
      lines.push(`- ${x.id}: ${wrong.join(", ")}. Got ${got}`);
    }
  }
  return lines.join("\n");
}

if (resolve(process.argv[1] ?? "").toLowerCase() === fileURLToPath(import.meta.url).toLowerCase())
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
