// shadcn/ui Textarea, restyled like Input.
import type * as React from "react";
import { cn } from "@/lib/utils";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "field-sizing-content min-h-11 w-full rounded-md border-2 border-ink bg-surface-card px-3 py-2 font-body text-body-sm text-ink outline-none placeholder:text-muted disabled:cursor-not-allowed disabled:border-hairline disabled:bg-surface-sunken",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
