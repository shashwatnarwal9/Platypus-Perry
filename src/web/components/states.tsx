// UI §6: loading, empty and error states for every list and card.
import { AlertTriangle, Inbox } from "lucide-react";
import type * as React from "react";
import { errorText } from "../lib/api";
import { Button } from "./ui/button";
import { Skeleton } from "./ui/skeleton";

// label null: busy, with no words, for a page that doesn't know its reader's language yet (the customer chat).
export const Loading = ({ rows = 4, label = "Loading" }: { rows?: number; label?: string | null }) => (
  <div {...(label === null ? { "aria-busy": true } : { role: "status", "aria-label": label })} className="flex flex-col gap-2 p-4">
    {Array.from({ length: rows }, (_, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity
      <Skeleton key={i} className="h-6 w-full" />
    ))}
  </div>
);

export const Empty = ({ title, children }: { title: string; children?: React.ReactNode }) => (
  <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
    <Inbox className="size-6 text-muted" strokeWidth={1.75} aria-hidden />
    <p className="font-label font-semibold">{title}</p>
    {children && <div className="text-body-sm text-muted">{children}</div>}
  </div>
);

export const ErrorState = ({ error, retry }: { error: unknown; retry?: () => void }) => (
  <div role="alert" className="flex flex-col items-center gap-3 px-6 py-10 text-center">
    <AlertTriangle className="size-6 text-red" strokeWidth={1.75} aria-hidden />
    <p className="font-label font-semibold">{errorText(error)}</p>
    {retry && (
      <Button size="sm" onClick={retry}>
        Try again
      </Button>
    )}
  </div>
);
