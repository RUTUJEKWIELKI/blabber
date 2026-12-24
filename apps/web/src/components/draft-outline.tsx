import { useMemo, type RefObject } from "react";
import { useI18n } from "@/lib/i18n";
import { creatorDeskCopy } from "@/lib/i18n/creator-desk";
import { draftOutline } from "@/lib/creator-desk";
import "./creator-desk.css";

export function DraftOutline({ source, mode, parts, field }: {
  source: string; mode: "article" | "thread"; parts: readonly string[]; field: RefObject<HTMLTextAreaElement | null>;
}) {
  const { language, formatNumber } = useI18n();
  const entries = useMemo(() => draftOutline(source, parts, mode), [source, parts, mode]);
  if (entries.length < 2) return null;
  return <details className="creator-outline"><summary>{creatorDeskCopy(language).outline} · {formatNumber(entries.length)}</summary>
    <ol>{entries.map((entry,i) => <li key={entry.start}><button type="button" onClick={() => {
      const input = field.current;
      if (!input || input.value !== source) return;
      input.focus();
      input.setSelectionRange(entry.start, entry.end, "forward");
    }}><span>{formatNumber(i+1)}</span><span>{entry.title}</span></button></li>)}</ol>
  </details>;
}
