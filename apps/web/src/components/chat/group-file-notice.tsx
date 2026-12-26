import { FileDown } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { groupFileNotice } from "@/lib/i18n/group-file-notice";

/** Inform before an existing action; this has no confirmation or permission side effects. */
export function GroupFileNotice({ id, fullRow, kind = "beforeChange" }: {
  id: string;
  fullRow?: boolean;
  kind?: "beforeChange" | "beforeJoin";
}) {
  const { language } = useI18n();
  return <p id={id} role="note" className={`my-2 flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm leading-5 text-muted-foreground${fullRow ? " w-full" : ""}`}>
    <FileDown aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
    <span className="min-w-0 [overflow-wrap:anywhere]">{groupFileNotice(language)[kind]}</span>
  </p>;
}
