import { cn } from "@blabber/ui/lib/utils";
import type { KeyboardEvent } from "react";

/** One tab stop, automatic activation, including the feed's Quiet Mode restrictions. */
export function moveContentTab(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const { key, currentTarget } = event;
  if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(key)) return;
  const tabs = Array.from(currentTarget.querySelectorAll<HTMLButtonElement>(':scope > button[role="tab"]:not(:disabled)'));
  const current = tabs.findIndex((tab) => tab === event.target);
  if (current < 0) return;
  event.preventDefault();
  const rtl = currentTarget.closest("[dir]")?.getAttribute("dir") === "rtl";
  const delta = (key === "ArrowRight") !== rtl ? 1 : -1;
  const next = key === "Home" ? 0 : key === "End" ? tabs.length - 1 : (current + delta + tabs.length) % tabs.length;
  if (current !== next) {
    tabs[next]?.focus();
    tabs[next]?.click();
  }
}

/**
 * Scroll only the strip on narrow screens. Do not mount panels for every
 * option: they contain independently queried feeds and unsaved form state.
 */
export function ContentTabs<T extends string>({
  label, tabs, active, onChange, panelId, className,
}: {
  label: string;
  tabs: readonly { id: T; label: string; disabled?: boolean }[];
  active: T;
  onChange: (tab: T) => void;
  panelId: string;
  className?: string;
}) {
  return (
    <section
      role="tablist"
      aria-label={label}
      onKeyDown={moveContentTab}
      className={cn("flex min-w-0 max-w-full items-stretch gap-1 overflow-x-auto overscroll-x-contain rounded-2xl border border-border bg-card p-1 shadow-(--shadow-card)", className)}
    >
      {tabs.map(({ id, label: title, disabled }) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={`${panelId}-${id}`}
          aria-controls={panelId}
          aria-selected={id === active}
          tabIndex={id === active ? 0 : -1}
          disabled={disabled}
          onClick={() => onChange(id)}
          className="min-h-11 shrink-0 grow cursor-pointer rounded-xl px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 aria-selected:bg-accent aria-selected:font-semibold aria-selected:text-primary-text motion-reduce:transition-none"
        >
          {title}
        </button>
      ))}
    </section>
  );
}
