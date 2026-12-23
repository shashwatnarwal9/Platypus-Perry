// UI §6 status tracker: horizontal (console, Try it), vertical (phones), and the list version (Live tracking). The same
// short names everywhere, every done step with its time (UI §8.7). Steps come from trackerSteps() in core/view.ts.
import { Check, X } from "lucide-react";
import { STEP_KEYS, STEP_LABEL, type Step } from "../../core/view";
import { cn } from "../lib/utils";
import { when } from "../lib/time";
import { ReplayedChip } from "./tags";

function Dot({ state, returned = false }: { state: Step["state"]; returned?: boolean }) {
  const base = "relative z-10 grid size-6 shrink-0 place-items-center rounded-full border-2 bg-surface-card";
  if (state === "done")
    return (
      <span className={cn(base, returned ? "border-purple bg-purple text-on-ink" : "border-green bg-green text-on-ink")}>
        <Check className="size-3.5" strokeWidth={3} aria-hidden />
      </span>
    );
  if (state === "problem")
    return (
      <span className={cn(base, "border-red text-red")}>
        <X className="size-3.5" strokeWidth={3} aria-hidden />
      </span>
    );
  if (state === "current") return <span className={cn(base, "border-amber")} />;
  return <span className={cn(base, "border-hairline", state === "skipped" && "border-dashed")} />;
}

const STATE_TEXT: Record<Step["state"], string> = { done: "done", current: "next", problem: "needs attention", skipped: "skipped", todo: "not yet" };
const lit = (steps: Step[], i: number) => steps[i]?.state === "done" && steps[i + 1]?.state === "done";
const isReturn = (s: Step) => s.key === "end" && s.label === "Returned";
const cols = (n: number) => ({ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` });

// The list version (Live tracking, UI §6): one header row of step names, then rows of dots and times only. A time
// from another day takes two lines, so the columns stay narrow.
export function TrackerHead({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("grid", className)} style={cols(STEP_KEYS.length)}>
      {STEP_KEYS.map((k) => (
        <span key={k} className="whitespace-nowrap text-center font-label text-body-sm font-semibold text-muted">
          {STEP_LABEL[k]}
        </span>
      ))}
    </div>
  );
}
export function TrackerRow({ steps, className }: { steps: Step[]; className?: string }) {
  return (
    <ol className={cn("grid", className)} style={cols(steps.length)} aria-label="Delivery progress">
      {steps.map((s, i) => {
        const [d, t] = s.at ? when(s.at).split(" ") : [];
        return (
          <li key={s.key} className="relative flex flex-col items-center gap-1">
            {i < steps.length - 1 && <span aria-hidden className={cn("absolute top-[11px] left-1/2 h-0.5 w-full", lit(steps, i) ? "bg-green" : "bg-hairline")} />}
            <Dot state={s.state} returned={isReturn(s)} />
            <span className="sr-only">
              {s.label}: {STATE_TEXT[s.state]}
            </span>
            {s.at && (
              <time dateTime={s.at} className="flex flex-col items-center whitespace-nowrap font-mono text-mono-sm leading-tight text-muted max-lg:text-[10px]">
                <span>{d}</span>
                {t && <span>{t}</span>}
              </time>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// "auto": vertical on a phone, horizontal from md up. The hidden one is display:none, so screen readers get one.
// srState: false on the customer's page, whose words are all in the customer's language; there a step's time says it is done.
export function Tracker({ steps, orientation = "horizontal", className, srState = true }: { steps: Step[]; orientation?: "horizontal" | "vertical" | "auto"; className?: string; srState?: boolean }) {
  if (orientation === "auto")
    return (
      <>
        <Tracker steps={steps} orientation="vertical" className={cn("md:hidden", className)} />
        <Tracker steps={steps} className={cn("max-md:hidden", className)} />
      </>
    );
  if (orientation === "vertical")
    return (
      <ol className={cn("flex flex-col", className)} aria-label="Delivery progress">
        {steps.map((s, i) => (
          <li key={s.key} className="relative flex gap-3 pb-6 last:pb-0">
            {i < steps.length - 1 && <span aria-hidden className={cn("absolute top-6 left-[11px] h-full w-0.5", lit(steps, i) ? "bg-green" : "bg-hairline")} />}
            <Dot state={s.state} returned={isReturn(s)} />
            <div className="min-w-0">
              <div className={cn("font-label font-semibold", s.state === "todo" || s.state === "skipped" ? "text-muted" : "text-ink")}>
                {s.label}
                {srState && <span className="sr-only">: {STATE_TEXT[s.state]}</span>}
              </div>
              {s.detail && <div className="text-body-sm text-ink">{s.detail}</div>}
              {s.time ? (
                <div className="text-body-sm text-muted">{s.time}</div>
              ) : (
                (s.at || (srState && s.state === "skipped")) && <div className="font-mono text-mono-sm text-muted">{s.at ? when(s.at) : "skipped"}</div>
              )}
              {s.replayed && <ReplayedChip />}
            </div>
          </li>
        ))}
      </ol>
    );
  return (
    <ol className={cn("grid", className)} style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }} aria-label="Delivery progress">
      {steps.map((s, i) => (
        <li key={s.key} className="relative flex flex-col items-center gap-1.5 text-center">
          {i < steps.length - 1 && <span aria-hidden className={cn("absolute top-[11px] left-1/2 h-0.5 w-full", lit(steps, i) ? "bg-green" : "bg-hairline")} />}
          <Dot state={s.state} returned={isReturn(s)} />
          <span className={cn("whitespace-nowrap font-label text-body-sm font-semibold", s.state === "todo" || s.state === "skipped" ? "text-muted" : "text-ink")}>
            {s.label}
            <span className="sr-only">: {STATE_TEXT[s.state]}</span>
          </span>
          <span className="h-4 whitespace-nowrap font-mono text-mono-sm text-muted">{s.at ? when(s.at) : s.state === "skipped" ? "skipped" : ""}</span>
          {s.replayed && <ReplayedChip />}
        </li>
      ))}
    </ol>
  );
}
