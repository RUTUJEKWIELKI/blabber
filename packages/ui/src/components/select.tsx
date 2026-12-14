import { cn } from "@blabber/ui/lib/utils";
import { ChevronDownIcon } from "lucide-react";
import * as React from "react";

/**
 * Native select, styled like Input. Native on purpose: the OS picker
 * is the accessible, zoom-safe, no-portal option on touch devices,
 * and it can never clip inside cards or fullscreen.
 */
function Select({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <span data-slot="select-wrapper" className="relative block w-full min-w-0">
      <select
        data-slot="select"
        className={cn(
          "min-h-11 w-full min-w-0 appearance-none rounded-(--radius-control) border border-input bg-card py-2 pr-10 pl-3.5 text-base transition-[border-color,box-shadow,background-color] duration-(--duration-fast) motion-reduce:transition-none outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground aria-invalid:border-destructive aria-invalid:ring-1 aria-invalid:ring-destructive/20 md:text-body dark:aria-invalid:ring-destructive/40",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDownIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </span>
  );
}

export { Select };
