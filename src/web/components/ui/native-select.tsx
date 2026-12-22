// shadcn/ui NativeSelect, restyled. A native <select>: keyboard, screen readers and phones work as they should.
import { ChevronDownIcon } from "lucide-react";
import type * as React from "react";
import { cn } from "@/lib/utils";

function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    // The wrapper fits the select, or fills the row when the caller asks for w-full (so the chevron stays at its edge).
    <div className={cn("relative w-fit has-[select:disabled]:opacity-50", className?.split(" ").includes("w-full") && "w-full")} data-slot="native-select-wrapper">
      <select
        data-slot="native-select"
        className={cn(
          "h-11 w-full min-w-0 cursor-pointer appearance-none whitespace-nowrap rounded-md border-2 border-ink bg-surface-card pr-9 pl-3 font-body text-body-sm text-ink outline-none disabled:cursor-not-allowed",
          className,
        )}
        {...props}
      />
      <ChevronDownIcon className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 stroke-[1.75] text-ink" aria-hidden="true" />
    </div>
  );
}

const NativeSelectOption = (props: React.ComponentProps<"option">) => <option data-slot="native-select-option" {...props} />;

export { NativeSelect, NativeSelectOption };
