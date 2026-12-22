// UI §6 frames: the phone, the cork board with its label, the pinned note, and the logo.
import { Package } from "lucide-react";
import type * as React from "react";
import { cn } from "../lib/utils";

export const PhoneFrame = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <div className={cn("relative mx-auto flex h-[720px] w-full max-w-[380px] flex-col overflow-hidden rounded-phone border-[10px] border-ink bg-surface-card shadow-hard-lg", className)}>
    <span aria-hidden className="absolute top-0 left-1/2 z-10 h-5 w-28 -translate-x-1/2 rounded-b-lg bg-ink" />
    {children}
  </div>
);

export const CorkBoard = ({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) => (
  <section aria-label={label} className={cn("cork rounded-md border-[6px] border-cork-frame p-4 shadow-hard", className)}>
    <h2 className="mb-3 inline-block rounded-sm bg-cork-frame px-3 py-0.5 font-hand text-hand-md text-on-ink">{label}</h2>
    <div className="flex flex-col gap-4">{children}</div>
  </section>
);

export const PinnedNote = ({ children, tone = "butter", className }: { children: React.ReactNode; tone?: "butter" | "sky" | "mint"; className?: string }) => (
  <div className={cn("relative rounded-sm p-4 shadow-paper", tone === "butter" ? "bg-note-butter" : tone === "sky" ? "bg-note-sky" : "bg-note-mint", className)}>
    <span aria-hidden className="absolute -top-1.5 left-1/2 size-3 -translate-x-1/2 rounded-full border border-ink/30 bg-red" />
    {children}
  </div>
);

export const Logo = ({ className }: { className?: string }) => (
  <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-full border-2 border-ink bg-surface-card", className)}>
    <Package className="size-5" strokeWidth={1.75} />
  </span>
);
