// shadcn/ui Button, restyled (UI §5): 2 px ink border, 6 px corners, a hard 4 px shadow that the press takes away.
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md border-2 font-button text-button transition-[transform,box-shadow] disabled:pointer-events-none disabled:border-hairline disabled:bg-surface-sunken disabled:text-muted disabled:shadow-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:stroke-[1.75] [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        primary: "border-ink bg-ink text-on-ink shadow-hard active:translate-x-[2px] active:translate-y-[2px] active:shadow-none",
        secondary: "border-ink bg-surface-card text-ink shadow-hard hover:bg-note-butter active:translate-x-[2px] active:translate-y-[2px] active:shadow-none",
        danger: "border-red bg-surface-card text-red shadow-hard hover:bg-red/5 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none",
        link: "border-transparent px-0 text-blue underline-offset-4 hover:underline",
        ghost: "border-transparent text-ink hover:bg-surface-sunken",
      },
      size: {
        default: "h-11 px-5",
        sm: "h-9 px-3 text-body-sm font-semibold",
        icon: "size-9 p-0",
      },
    },
    defaultVariants: { variant: "secondary", size: "default" },
  },
);

function Button({ className, variant, size, asChild = false, type = "button", ...props }: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button";
  return <Comp data-slot="button" data-variant={variant} type={asChild ? undefined : type} className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}

export { Button, buttonVariants };
