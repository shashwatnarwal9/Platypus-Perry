// shadcn/ui Kbd, restyled: mono on a sunken key.
import type * as React from "react";
import { cn } from "@/lib/utils";

function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return <kbd data-slot="kbd" className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded-sm border border-current/40 px-1 font-mono text-[11px] opacity-80", className)} {...props} />;
}

export { Kbd };
