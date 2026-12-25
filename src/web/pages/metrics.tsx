// Metrics: every percentage with its count, a source filter and a note so simulated traffic never passes as
// real, and the figures Stitch left out. Definitions: src/core/metrics.ts. Loaded on demand (Recharts).
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { AlarmClock, CircleCheck, Clock, IndianRupee, Package, Phone } from "lucide-react";
import * as React from "react";
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, XAxis, YAxis, type YAxisTickContentProps } from "recharts";
import { best, forecast, type Plan, sentBack, steps } from "../../core/economics";
import { DEFINITIONS, type Metrics as M, metricsPath, PRICES } from "../../core/metrics";
import { playedNote, REASON_LABEL, type Source, SOURCE_LABEL } from "../../core/view";
import { ErrorState, Loading } from "../components/states";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { Progress } from "../components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group";
import { api } from "../lib/api";
import { mins, rupees } from "../lib/time";
import { cn, REPO, useSessionState } from "../lib/utils";

type Res = M & { sources: string[]; days: number; played: number; calls: { placed: number; answered: number; booked: number; desk: number; minutes: number } };
const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim();
const pct = (p: number | null) => (p === null ? "—" : `${Math.round(p)}%`);

// Eval is the evaluators' traffic: its figures only, never its conversations (the console lists leave it out).
const SOURCES: Source[] = ["live", "demo", "simulated", "eval"];
// Counted at first: what Home counts, over all time, so the two pages agree. Eval only when picked.
const FIRST: Source[] = ["live", "demo", "simulated"];
const named = (s: string[]) => new Intl.ListFormat("en-GB", { type: "conjunction" }).format(s.map((x) => SOURCE_LABEL[x as Source] ?? x));

export default function Metrics() {
  const [picked, setPicked] = useSessionState<string[]>("metrics:sources", FIRST);
  const chosen = SOURCES.filter((s) => picked.includes(s));
  const on = chosen.length > 0 ? chosen : FIRST;
  const [days, setDays] = useSessionState("metrics:days", 0);
  const q = useQuery({ queryKey: ["metrics", on.join(","), days], queryFn: () => api<Res>(metricsPath(on.join(","), days)), placeholderData: keepPreviousData });
  React.useEffect(() => {
    document.title = "Metrics · Dellivery NDR Rescue";
  }, []);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-4">
        <h1 className="font-display text-display-lg">Metrics</h1>
        <ToggleGroup type="multiple" value={on} onValueChange={(v) => v.length > 0 && setPicked(v)} aria-label="Source" className="sm:ml-auto">
          {SOURCES.map((s) => (
            <ToggleGroupItem key={s} value={s}>
              {SOURCE_LABEL[s]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <NativeSelect aria-label="Period" value={String(days)} onChange={(e) => setDays(Number(e.target.value))}>
          <NativeSelectOption value="1">Last 24 h</NativeSelectOption>
          <NativeSelectOption value="7">Last 7 days</NativeSelectOption>
          <NativeSelectOption value="0">All time</NativeSelectOption>
        </NativeSelect>
      </div>
      {q.isPending ? <Loading rows={8} label="Loading the metrics" /> : q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} /> : <Board m={q.data} />}
    </div>
  );
}

const ICON_TONE: Record<string, string> = { "bg-blue": "text-blue", "bg-amber": "text-amber-text", "bg-green": "text-green", "bg-purple": "text-purple", "bg-ink": "text-ink" };
function Stat({ icon: Icon, tone, title, value, children }: { icon: typeof Phone; tone: string; title: string; value: string; children?: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col items-center gap-1 rounded-md border-2 border-ink bg-surface-card px-6 pt-0 pb-5 text-center shadow-hard">
      <span aria-hidden className={cn("mb-4 h-1 w-full", tone)} />
      <Icon className={cn("size-6", ICON_TONE[tone])} strokeWidth={1.75} aria-hidden />
      <h2 className="font-label font-semibold">{title}</h2>
      <p className="font-number text-number-lg">{value}</p>
      <div className="text-body-sm text-muted">{children}</div>
      {title in DEFINITIONS && <p className="mt-3 w-full border-t border-dashed border-ink/30 pt-3 text-body-sm text-ink">{DEFINITIONS[title as keyof typeof DEFINITIONS]}</p>}
    </section>
  );
}

function Board({ m }: { m: Res }) {
  const per = m.cost;
  const limitPos = Math.min(100, ((per.today.withDesk ?? 0) / 12) * 100);
  return (
    <>
      <p className="text-body-sm text-muted">
        {m.eligible} eligible NDRs from {named(m.sources)}: open, not opted out, inside outreach mode <span className="font-mono">{m.mode}</span>. Every percentage shows its count.
      </p>
      {m.played > 0 && (
        <p className="rounded-md border-2 border-ink bg-note-butter px-4 py-3">
          {m.sources.includes("simulated") ? `${playedNote(m.played)} Switch Simulated off to leave them out.` : `Not counted here: ${m.played.toLocaleString("en-IN")} where our script answered for the customer. Switch Simulated on to add them.`}
        </p>
      )}
      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
        <Stat icon={Phone} tone="bg-blue" title="Contacted" value={pct(m.contacted.pct)}>
          {m.contacted.n} of {m.contacted.of}
        </Stat>
        <Stat icon={AlarmClock} tone="bg-amber" title="Contacted within 30 min" value={pct(m.within30.pct)}>
          {m.within30.n} of {m.within30.of} that failed after go-live
          <br />
          Backlog from before go-live: {m.backlog.n}, {m.backlog.contacted} contacted
        </Stat>
        <Stat icon={CircleCheck} tone="bg-green" title="Resolved" value={pct(m.resolved.pct)}>
          {m.resolved.n} of {m.resolved.of} contacted · bot {m.resolved.bot}, desk {m.resolved.desk}
        </Stat>
        <Stat icon={Package} tone="bg-green" title="Rescued" value={pct(m.rescued.pct)}>
          {m.rescued.n} of {m.rescued.of} contacted
          <br />
          {m.rescued.replied.n} of the {m.rescued.replied.of} who replied{m.rescued.replied.pct === null ? "" : ` (${pct(m.rescued.replied.pct)})`}
          <br />
          with a re-attempt booked: {m.rescued.reattempt}
        </Stat>
        <Stat icon={Clock} tone="bg-purple" title="Median time to resolve" value={mins(m.medianMin.fromFailed)}>
          from the failed attempt, {mins(m.medianMin.fromOpener)} from the opener
          <br />
          Backlog from before go-live: {mins(m.medianMin.backlog)}
        </Stat>
        <Stat icon={IndianRupee} tone="bg-ink" title="Cost per rescued" value={per.today.withoutDesk === null ? "—" : rupees(per.today.withoutDesk)}>
          today, on the free LLM key · {per.today.withDesk === null ? "—" : rupees(per.today.withDesk)} with desk time
          <br />
          at a paid LLM price: {per.paid.withoutDesk === null ? "—" : rupees(per.paid.withoutDesk)} · {per.paid.withDesk === null ? "—" : rupees(per.paid.withDesk)} with desk time
          <span className="relative mt-3 block h-2 w-full rounded-full border border-ink bg-surface-sunken" aria-hidden>
            <span className="absolute -top-1 h-4 w-0.5 bg-red" style={{ left: `${(PRICES.limit / 12) * 100}%` }} />
            {per.today.withDesk !== null && <span className="absolute -top-1 size-3.5 -translate-x-1/2 rounded-full bg-ink" style={{ left: `${limitPos}%` }} />}
          </span>
          <span className="mt-1 flex justify-between font-mono text-mono-sm">
            <span>₹0</span>
            <span className="text-red">₹{PRICES.limit} limit</span>
            <span>₹12</span>
          </span>
          an RTO costs ₹{PRICES.rto[0]}–{PRICES.rto[1]}
        </Stat>
      </div>
      <section aria-label="Ring Rescue calls" className="rounded-md border-2 border-ink bg-surface-card p-6 shadow-hard">
        <h2 className="mb-4 font-headline text-headline-md">Ring Rescue calls</h2>
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
          {(
            [
              ["Calls placed", m.calls.placed],
              ["Answered", m.calls.answered],
              ["Booked by phone", m.calls.booked],
              ["Handed to the desk", m.calls.desk],
              ["Minutes used", m.calls.minutes],
            ] as const
          ).map(([label, n]) => (
            <li key={label}>
              <div className="font-number text-number-md tabular-nums">{n}</div>
              <div className="whitespace-nowrap text-body-sm">{label}</div>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-body-sm text-muted">Each call is counted in minutes started, as telephony bills it, and priced into the cost per rescue at ₹{PRICES.callPerMin} a minute plus GST.</p>
      </section>
      <Goals m={m} />
      <div className="grid gap-6 xl:grid-cols-2">
        <section aria-label="Rescues by hour" className="rounded-md border-2 border-ink bg-surface-card p-6 shadow-hard">
          <h2 className="mb-4 font-headline text-headline-md">Rescues by hour</h2>
          <ByHour m={m} />
        </section>
        <section aria-label="Outcomes by reason" className="rounded-md border-2 border-ink bg-surface-card p-6 shadow-hard">
          <h2 className="mb-4 font-headline text-headline-md">Outcomes by reason</h2>
          <ByReason m={m} />
        </section>
      </div>
      <Forecast />
    </>
  );
}

// What 1,000 failed deliveries should cost, and how many are rescued (src/core/economics.ts): today beside this service,
// then what each step adds. The README's "Unit economics" has the same two tables. Below the measured figures and
// labelled, so nobody reads it as one of them.
const PLANS = forecast("expected");
const RUN = best(PLANS);
const whole = (n: number) => Math.round(n).toLocaleString("en-IN");
const SIDES: [string, (p: Plan) => string][] = [
  ["Parcels rescued", (p) => whole(p.rescued)],
  ["What the work costs", (p) => `₹${whole(p.cost)}`],
  ["Cost of one rescue", (p) => `₹${p.perRescue.toFixed(2)}`],
  ["Parcels sent back to the seller", (p) => sentBack(p).join(" to ")],
  ["Freight saved, minus the cost", (p) => `₹${whole(p.saved)}`],
];
export function Forecast() {
  return (
    <section aria-label="Forecast for 1,000 failed deliveries" className="rounded-md border-2 border-ink bg-surface-card p-6 shadow-hard">
      <h2 className="mb-2 font-headline text-headline-md">Forecast for 1,000 failed deliveries</h2>
      <p className="mb-4 max-w-[90ch] text-body-sm text-muted">
        What a rescue should cost once real customers can answer. Nobody knows yet how many will, so this is a forecast, not a measurement.{" "}
        <a className="text-blue underline underline-offset-4" href={`${REPO}#unit-economics-what-a-rescue-costs`}>
          Where the numbers come from
        </a>
      </p>
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Sheet mint="column" head={["For 1,000 failed deliveries", (PLANS[0] as Plan).name, "This service"]} rows={SIDES.map(([name, of]) => [name, of(PLANS[0] as Plan), of(RUN)])} />
        <div>
          <Sheet
            mint="row"
            head={["Step", "Rescues", "Costs"]}
            rows={[
              ...steps(PLANS)
                .slice(0, PLANS.indexOf(RUN))
                .map((x, i) => [`${i + 1}. ${x.name}`, `${i ? "+" : ""}${whole(x.rescued)}`, `₹${whole(x.cost)}`]),
              ["Together", whole(RUN.rescued), `₹${whole(RUN.cost)}`],
            ]}
          />
          <p className="mt-3 text-body-sm text-muted">It stops there: phoning every other silent customer would cost more than the freight it saves.</p>
        </div>
      </div>
    </section>
  );
}
// Names on the left, figures on the right, the last column or the last row picked out.
function Sheet({ head, rows, mint }: { head: string[]; rows: string[][]; mint: "column" | "row" }) {
  const on = (r: number, c: number) => (mint === "row" ? r === rows.length - 1 : c === head.length - 1) && "bg-note-mint font-semibold";
  return (
    <div className="overflow-x-auto rounded-md border-2 border-ink">
      <Table>
        <TableHeader>
          <TableRow>
            {head.map((h, c) => (
              <TableHead key={h} scope="col" className={cn("whitespace-normal py-2 max-md:px-2", c > 0 && "text-right")}>
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((cells, r) => (
            <TableRow key={cells[0]}>
              {cells.map((x, c) => (
                <TableCell key={head[c]} className={cn("py-2 max-md:px-2 max-md:whitespace-normal", c > 0 && "text-right tabular-nums", on(r, c))}>
                  {x}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function Goals({ m }: { m: Pick<M, "returned" | "medianMin"> }) {
  const rtoRate = m.returned.pct;
  const median = m.medianMin.fromFailed;
  return (
    <section aria-label="Against the client's goals" className="rounded-md border-2 border-ink bg-surface-card p-6 shadow-hard">
      <h2 className="mb-4 font-headline text-headline-md">Against the client's goals</h2>
      <Goal label="Returned (RTO) of contacted" value={pct(rtoRate)} note={`${m.returned.n} of ${m.returned.of} · goal below 24%`} bar={rtoRate ?? 0} goal={24} barClassName={rtoRate !== null && rtoRate > 24 ? "bg-amber" : "bg-green"} />
      <Goal label="Re-attempt success" value="—" note="waiting for delivery results from the TMS" bar={0} goal={70} />
      <Goal label="Median time to resolve" value={mins(median)} note="goal under 2 h" bar={Math.min(100, ((median ?? 0) / 120) * 100)} goal={100} barClassName={median !== null && median > 120 ? "bg-amber" : "bg-green"} />
    </section>
  );
}

function Goal({ label, value, note, bar, goal, barClassName }: { label: string; value: string; note: string; bar: number; goal: number; barClassName?: string }) {
  return (
    // A phone stacks it: label and value, then the bar, then the note.
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-hairline py-3 last:border-0 md:grid-cols-[minmax(0,220px)_180px_minmax(0,1fr)_minmax(0,260px)] md:gap-y-4">
      <span className="font-label font-semibold">{label}</span>
      <span className="whitespace-nowrap font-number text-number-md">{value}</span>
      <Progress value={bar} goal={goal} barClassName={barClassName} aria-label={label} className="max-md:col-span-2" />
      <span className="text-body-sm text-muted max-md:col-span-2 md:text-right">{note}</span>
    </div>
  );
}

function ByHour({ m }: { m: Res }) {
  const data = m.byHour.map((h) => ({ hour: String(h.hour).padStart(2, "0"), rescued: h.rescued }));
  if (m.rescued.n === 0) return <p className="py-10 text-center text-muted">No rescues in this period yet.</p>;
  return (
    <div className="h-64" role="img" aria-label={`Rescues by hour of the day, IST: ${data.filter((d) => d.rescued > 0).map((d) => `${d.hour}:00 ${d.rescued}`).join(", ")}`}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 16, right: 0, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={token("hairline")} />
          <XAxis dataKey="hour" tickLine={false} axisLine={{ stroke: token("ink"), strokeWidth: 2 }} tick={{ fontFamily: "IBM Plex Mono", fontSize: 12, fill: token("muted") }} interval={1} />
          <YAxis hide allowDecimals={false} />
          <Bar dataKey="rescued" fill={token("green")} stroke={token("ink")} strokeWidth={2} isAnimationActive={false}>
            <LabelList dataKey="rescued" position="top" formatter={(v: unknown) => (Number(v) > 0 ? String(v) : "")} style={{ fontFamily: "IBM Plex Mono", fontSize: 12, fill: token("muted") }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function ByReason({ m }: { m: Res }) {
  const data = m.byReason.map((r) => ({ ...r, name: REASON_LABEL[r.reason] ?? r.reason }));
  if (data.length === 0) return <p className="py-10 text-center text-muted">No NDRs in this period.</p>;
  const keys = [
    ["rescued", "green", "Rescued"],
    ["waiting", "amber", "Waiting"],
    ["desk", "red", "With the desk"],
    ["returned", "purple", "Returned"],
  ] as const;
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4">
        <div className="h-[220px]">
          <ResponsiveContainer>
            <BarChart data={data} layout="vertical" margin={{ top: 0, right: 8, bottom: 0, left: 0 }} barSize={18}>
              <XAxis type="number" hide allowDecimals={false} />
              <YAxis
                type="category"
                dataKey="name"
                width={120}
                tickLine={false}
                axisLine={false}
                tick={(p: YAxisTickContentProps) => (
                  // One line, never wrapped: Recharts' own tick wraps when it thinks the axis is too narrow.
                  <text x={p.x} y={p.y} dy={4} textAnchor="end" fontFamily="Work Sans" fontSize={13} fill={token("ink")}>
                    {String(p.payload?.value ?? "")}
                  </text>
                )}
              />
              {keys.map(([k, c]) => (
                <Bar key={k} dataKey={k} stackId="a" fill={token(c)} stroke={token("ink")} strokeWidth={2} isAnimationActive={false} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
        <ul className="flex h-[220px] flex-col justify-around font-mono text-mono-sm text-muted" aria-label="Rescued / waiting / with the desk / returned">
          {data.map((r) => (
            <li key={r.reason}>
              {r.rescued}/{r.waiting}/{r.desk}/{r.returned}
            </li>
          ))}
        </ul>
      </div>
      <ul className="mt-4 flex flex-wrap gap-4 border-t border-hairline pt-3 text-body-sm">
        {keys.map(([k, c, l]) => (
          <li key={k} className="flex items-center gap-1.5">
            <span aria-hidden className="size-3 rounded-sm border border-ink" style={{ background: `var(--color-${c})` }} />
            {l}
          </li>
        ))}
      </ul>
    </>
  );
}
