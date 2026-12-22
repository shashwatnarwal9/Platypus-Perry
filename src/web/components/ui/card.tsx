// shadcn/ui Card, restyled (UI §5): card fill, 2 px ink border, 6 px corners, the hard 4 px shadow.
import type * as React from "react";
import { cn } from "@/lib/utils";

const Card = ({ className, ...props }: React.ComponentProps<"div">) => <div data-slot="card" className={cn("rounded-md border-2 border-ink bg-surface-card shadow-hard", className)} {...props} />;
const CardHeader = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div data-slot="card-header" className={cn("flex items-center justify-between gap-3 border-ink border-b-2 px-4 py-3", className)} {...props} />
);
const CardTitle = ({ className, ...props }: React.ComponentProps<"h2">) => <h2 data-slot="card-title" className={cn("whitespace-nowrap font-headline text-headline-sm text-ink", className)} {...props} />;
const CardContent = ({ className, ...props }: React.ComponentProps<"div">) => <div data-slot="card-content" className={cn("p-4", className)} {...props} />;

export { Card, CardContent, CardHeader, CardTitle };
