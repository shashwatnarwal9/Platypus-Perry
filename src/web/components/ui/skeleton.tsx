// shadcn/ui Skeleton, restyled: a sunken block that pulses (still when reduced motion is on).
import type * as React from "react";
import { cn } from "@/lib/utils";

const Skeleton = ({ className, ...props }: React.ComponentProps<"div">) => <div data-slot="skeleton" aria-hidden="true" className={cn("animate-pulse rounded-sm bg-surface-sunken", className)} {...props} />;

export { Skeleton };
