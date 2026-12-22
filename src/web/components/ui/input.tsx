// shadcn/ui Input, restyled: card fill, 2 px ink border.
import type * as React from "react";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-11 w-full min-w-0 rounded-md border-2 border-ink bg-surface-card px-3 font-body text-body-sm text-ink outline-none placeholder:text-muted disabled:cursor-not-allowed disabled:border-hairline disabled:bg-surface-sunken disabled:text-muted aria-invalid:border-red",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
