import { ArrowLeft, KeyRound, type LucideIcon } from "lucide-react";
import { NativeOfflineNotice } from "./native-connection-status";
import { createContext, useContext, type ReactNode } from "react";

// The protected Settings document provides its own title, breadcrumbs and
// landmark for every admission state. Outside it the legacy frame is unchanged.
export const NativeSettingsSectionTitle = createContext<string | null>(null);

/** Presentation only: safe to render before browser or account admission.
 * Keep navigation as full document links on either side of the crypto boundary. */
export function NativeWorkspaceFrame({ children, backHref, backLabel, kicker, title, description, icon: Icon = KeyRound }: {
  children: ReactNode; backHref: string; backLabel: string; kicker: string;
  title: string; description?: string; icon?: LucideIcon;
}) {
  const settingsTitle = useContext(NativeSettingsSectionTitle);
  if (settingsTitle !== null) return <section className="min-w-0 space-y-4">
    {title !== settingsTitle && <h2 className="text-lg font-semibold">{title}</h2>}
    <NativeOfflineNotice/>
    {children}
  </section>;
  return <main className="e2ee-workspace mx-auto min-h-dvh w-full max-w-4xl space-y-4 px-3 pb-12 text-foreground sm:space-y-5 sm:px-7 md:pt-3 [overflow-wrap:anywhere]">
    <nav className="flex items-center justify-between gap-3 border-b border-border py-2">
      <a href={backHref} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
        <ArrowLeft className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true"/>{backLabel}
      </a>
      <b dir="ltr" className="me-2 inline-flex shrink-0 items-baseline whitespace-nowrap text-lg font-bold tracking-tight" aria-label="incommon">incommon<span aria-hidden="true" className="text-primary-text">.</span></b>
    </nav>
    <header className="relative isolate overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-8">
      <i aria-hidden="true" className="pointer-events-none absolute -end-10 -top-14 -z-10 hidden size-52 rounded-full border border-primary/15 sm:block"/>
      <i aria-hidden="true" className="pointer-events-none absolute -end-2 -top-6 -z-10 hidden size-36 rounded-full border border-primary/20 sm:block"/>
      <p className="mb-3 inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-primary-text">
        <Icon className="size-4 shrink-0" aria-hidden="true"/>{kicker}
      </p>
      <h1 className="text-balance text-2xl font-bold tracking-tight sm:max-w-xl sm:text-4xl">{title}</h1>
      {description && <p className="mt-3 max-w-xl text-pretty text-sm leading-relaxed text-muted-foreground sm:text-base">{description}</p>}
    </header>
    <NativeOfflineNotice/>
    {children}
  </main>;
}

export const workspaceAction = "inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-xl border border-border px-4 py-2 text-start text-sm font-semibold text-primary-text hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";
export const workspaceCard = "min-w-0 space-y-3 rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5";
