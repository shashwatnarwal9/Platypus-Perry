// shadcn/ui Progress, restyled as the progress bar against a goal (UI §6): a flat bar in a 2 px ink box, with an
// optional goal marker.
import { Progress as ProgressPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

function Progress({ className, value, goal, barClassName, ...props }: React.ComponentProps<typeof ProgressPrimitive.Root> & { goal?: number; barClassName?: string }) {
  return (
    <ProgressPrimitive.Root data-slot="progress" value={value} className={cn("relative h-4 w-full overflow-visible rounded-sm border-2 border-ink bg-surface-sunken", className)} {...props}>
      <ProgressPrimitive.Indicator data-slot="progress-indicator" className={cn("h-full bg-green", barClassName)} style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%` }} />
      {goal !== undefined && <span aria-hidden="true" className="absolute -top-1.5 -bottom-1.5 w-0.5 bg-ink" style={{ left: `${goal}%` }} />}
    </ProgressPrimitive.Root>
  );
}

export { Progress };
