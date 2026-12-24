import { cn } from "@blabber/ui/lib/utils";
import type { ComponentType, ReactNode, Ref, SVGProps } from "react";

/** One compact landmark for the work areas of the signed-in workspace. */
export function WorkspaceHeading({ title, icon: Icon, subtitle, actions, before, children, headingRef, className }: {
  title: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  subtitle?: string;
  actions?: ReactNode;
  before?: ReactNode;
  children?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  className?: string;
}) {
  return (
    <header className={cn("min-w-0 border-b border-border pb-4", className)}>
      {before}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="grid min-w-0 flex-1 basis-52 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5">
          <Icon aria-hidden="true" className="row-span-2 size-11 self-start rounded-xl bg-accent p-2.5 text-primary-text" />
          <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="min-w-0 wrap-anywhere text-2xl leading-tight font-bold tracking-tight text-foreground sm:text-3xl">{title}</h1>
          {subtitle && <p className="col-start-2 max-w-prose wrap-anywhere text-sm leading-5 text-muted-foreground">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {children}
    </header>
  );
}
