// shadcn/ui Label, restyled in label caps.
import { Label as LabelPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

function Label({ className, ...props }: React.ComponentProps<typeof LabelPrimitive.Root>) {
  return <LabelPrimitive.Root data-slot="label" className={cn("flex select-none items-center gap-2 font-label text-label-caps text-muted uppercase", className)} {...props} />;
}

export { Label };
