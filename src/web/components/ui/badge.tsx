// shadcn/ui Badge, restyled as the tag (UI §6): 4 px corners, label caps, one line. Tones follow UI §5's status
// colours: green done, amber waiting, red needs a person, blue bot, purple returned. `case: "keep"` is for brand
// names and anything else whose own case matters (UI §6: brand names keep their own case).
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva("inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-sm px-2 py-0.5 font-label text-label-caps [&>svg]:size-3 [&>svg]:stroke-[1.75]", {
  variants: {
    tone: {
      sky: "bg-note-sky text-ink",
      mint: "bg-note-mint text-green",
      butter: "bg-note-butter text-amber-text",
      red: "bg-note-red text-red",
      purple: "bg-note-purple text-purple",
      blue: "bg-note-blue text-blue",
      sunken: "bg-surface-sunken text-ink",
      replayed: "border border-amber bg-note-butter text-amber-text",
    },
    case: { upper: "uppercase", keep: "normal-case tracking-normal" },
  },
  defaultVariants: { tone: "sky", case: "upper" },
});

function Badge({ className, tone, case: letterCase, ...props }: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" data-tone={tone} className={cn(badgeVariants({ tone, case: letterCase }), className)} {...props} />;
}

export { Badge, badgeVariants };
