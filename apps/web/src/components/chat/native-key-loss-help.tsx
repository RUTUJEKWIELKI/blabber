import { useI18n } from "@/lib/i18n";
import { nativeKeyLossCopy } from "@/lib/i18n/native-key-loss";

/**
 * Information only. Opening this disclosure never reads a key,
 * contacts the API, or starts an account reset.
 */
export function NativeKeyLossHelp() {
  const { language } = useI18n();
  const copy = nativeKeyLossCopy(language);
  return (
    <details className="min-w-0 rounded-2xl border border-border bg-card text-sm text-foreground [overflow-wrap:anywhere]">
      <summary className="min-h-11 cursor-pointer rounded-2xl px-4 py-3 font-semibold marker:text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring sm:px-5">
        {copy.summary}
      </summary>
      <div className="space-y-4 border-t border-border p-4 leading-relaxed text-muted-foreground sm:p-5">
        <p>{copy.purpose}</p>
        <dl className="space-y-4">
          <div>
            <dt className="font-semibold text-foreground">{copy.workingTitle}</dt>
            <dd>{copy.workingBody}</dd>
          </div>
          <div>
            <dt className="font-semibold text-foreground">{copy.lostTitle}</dt>
            <dd className="space-y-1">
              <p>{copy.lostBody}</p>
              <p>{copy.resetWarning}</p>
            </dd>
          </div>
        </dl>
      </div>
    </details>
  );
}
