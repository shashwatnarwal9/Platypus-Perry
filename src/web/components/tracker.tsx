// UI §6 status tracker: horizontal (console, Try it) and vertical (phones). The same short names everywhere, every
// done step with its time (UI §8.7). Steps come from trackerSteps() in core/view.ts.
import { Check, X } from "lucide-react";
import type { Step } from "../../core/view";
import { cn } from "../lib/utils";
import { when } from "../lib/time";
import { ReplayedChip } from "./tags";

function Dot({ state }: { state: Step["state"] }) {
  const base = "relative z-10 grid size-6 shrink-0 place-items-center rounded-full border-2 bg-surface-card";
  if (state === "done")
    return (
      <span className={cn(base, "border-green bg-green text-on-ink")}>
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

// "auto": vertical on a phone, horizontal from md up. The hidden one is display:none, so screen readers get one.
export function Tracker({ steps, orientation = "horizontal", className }: { steps: Step[]; orientation?: "horizontal" | "vertical" | "auto"; className?: string }) {
  if (orientation === "auto")
    return (
      <>
        <Tracker steps={steps} orientation="vertical" className={cn("md:hidden", className)} />
        <Tracker steps={steps} className={cn("max-md:hidden", className)} />
      </>
    );
  const lit = (i: number) => steps[i]?.state === "done" && steps[i + 1]?.state === "done";
  if (orientation === "vertical")
    return (
      <ol className={cn("flex flex-col", className)} aria-label="Delivery progress">
        {steps.map((s, i) => (
          <li key={s.key} className="relative flex gap-3 pb-6 last:pb-0">
            {i < steps.length - 1 && <span aria-hidden className={cn("absolute top-6 left-[11px] h-full w-0.5", lit(i) ? "bg-green" : "bg-hairline")} />}
            <Dot state={s.state} />
            <div className="min-w-0">
              <div className={cn("font-label font-semibold", s.state === "todo" || s.state === "skipped" ? "text-muted" : "text-ink")}>
                {s.label}
                <span className="sr-only">: {STATE_TEXT[s.state]}</span>
              </div>
              {(s.at || s.state === "skipped") && <div className="font-mono text-mono-sm text-muted">{s.at ? when(s.at) : "skipped"}</div>}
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
          {i < steps.length - 1 && <span aria-hidden className={cn("absolute top-[11px] left-1/2 h-0.5 w-full", lit(i) ? "bg-green" : "bg-hairline")} />}
          <Dot state={s.state} />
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
