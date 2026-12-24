// shadcn/ui ToggleGroup, restyled as the segmented control (UI §6): one bordered box, the chosen segment in ink.
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import type * as React from "react";
import { toggleVariants } from "@/components/ui/toggle";
import { cn } from "@/lib/utils";

function ToggleGroup({ className, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Root>) {
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      className={cn("flex w-fit items-stretch divide-x-2 divide-ink overflow-hidden rounded-md border-2 border-ink bg-surface-card shadow-hard", className)}
      {...props}
    />
  );
}

function ToggleGroupItem({ className, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  // Two chosen segments side by side (type="multiple") keep a light line between them, or they read as one.
  return <ToggleGroupPrimitive.Item data-slot="toggle-group-item" className={cn(toggleVariants({ variant: "segment" }), "focus-visible:z-10 data-[state=on]:has-[+[data-state=on]]:border-e-surface-card", className)} {...props} />;
}

export { ToggleGroup, ToggleGroupItem };
