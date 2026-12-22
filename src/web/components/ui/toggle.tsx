// shadcn/ui Toggle, restyled as the toggle chip (UI §6): a pill with a 2 px ink border, ink when on.
import { cva, type VariantProps } from "class-variance-authority";
import { Toggle as TogglePrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

const toggleVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap font-button text-body-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:stroke-[1.75]",
  {
    variants: {
      variant: {
        chip: "h-9 rounded-full border-2 border-ink bg-surface-card px-3 text-ink data-[state=on]:bg-ink data-[state=on]:text-on-ink",
        segment: "h-10 px-4 text-ink hover:bg-note-butter data-[state=on]:bg-ink data-[state=on]:text-on-ink",
      },
    },
    defaultVariants: { variant: "chip" },
  },
);

function Toggle({ className, variant, ...props }: React.ComponentProps<typeof TogglePrimitive.Root> & VariantProps<typeof toggleVariants>) {
  return <TogglePrimitive.Root data-slot="toggle" className={cn(toggleVariants({ variant, className }))} {...props} />;
}

export { Toggle, toggleVariants };
