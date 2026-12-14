"use client";

import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { cn } from "@blabber/ui/lib/utils";

function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        // 44x28 visual track; the pseudo-element extends the hit
        // area to the 44px target token without moving layout.
        "relative inline-flex h-7 w-11 shrink-0 items-center rounded-full border border-control-border bg-muted px-0.5 transition-colors duration-(--duration-fast) motion-reduce:transition-none outline-none after:absolute after:-inset-y-2 after:inset-x-0 focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 data-checked:border-primary data-checked:bg-primary",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-5 rounded-full bg-card shadow-(--shadow-card) transition-transform duration-(--duration-fast) motion-reduce:transition-none data-checked:translate-x-4.5"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
