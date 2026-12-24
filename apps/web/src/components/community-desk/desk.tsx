import type { ReactNode } from "react";
import { CalendarDays, FolderKanban, Gamepad2, Inbox, LibraryBig, Sprout } from "lucide-react";
import "./desk.css";

const symbols = {
  boards: LibraryBig,
  events: CalendarDays,
  projects: FolderKanban,
  capsule: Inbox,
  common: Sprout,
  play: Gamepad2,
};

export function DeskLead({ area, title, description, children }: {
  area: keyof typeof symbols;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  const Mark = symbols[area];
  return <header className="cd-lead" data-area={area}>
    <span className="cd-mark" aria-hidden="true"><Mark strokeWidth={1.6} /></span>
    <div className="cd-lead-copy"><h1>{title}</h1><p>{description}</p></div>
    {children && <div className="cd-lead-action">{children}</div>}
  </header>;
}

/** Group the server's ordered results without re-sorting, fabricating dates, or relying on UTC month boundaries. */
export function agendaMonths<T extends { startsAt: string }>(entries: readonly T[], language: string) {
  const format = new Intl.DateTimeFormat(language, { month: "long", year: "numeric" });
  const result = new Map<string, { key: string; label: string; items: T[] }>();
  for (const entry of entries) {
    const at = new Date(entry.startsAt);
    const valid = Number.isFinite(at.getTime());
    const key = valid ? at.getFullYear() + ":" + at.getMonth() : "undated";
    const bucket = result.get(key) ?? { key, label: valid ? format.format(at) : "", items: [] };
    bucket.items.push(entry);
    result.set(key, bucket);
  }
  return Array.from(result.values());
}
