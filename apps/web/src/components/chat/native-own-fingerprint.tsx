import { useId, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@blabber/ui/components/button";
import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { useI18n } from "@/lib/i18n";
import { nativeDmCopy } from "@/lib/i18n/native-dm";
import { nativeDmOfflineCopy } from "@/lib/i18n/native-dm-offline";

type Props = { ownerId: string; fingerprint: string; explainExchange?: boolean; publicCodeHint?: string };

/** Only accepts the current browser's public device fingerprint. No peer
 * directory, recovery material, clipboard reads or external sharing API. */
export function NativeOwnFingerprint(props: Props) {
  const cache = useQueryClient();
  const viewer = useSyncExternalStore(subscribeViewer, () => cachedViewer(cache));
  return viewer === props.ownerId && /^[A-Za-z0-9_-]{43}$/.test(props.fingerprint)
    ? <Field key={props.ownerId + ":" + props.fingerprint} {...props} isCurrent={() => cachedViewer(cache) === props.ownerId}/>
    : null;
}

function Field({ fingerprint, explainExchange, publicCodeHint, isCurrent }: Props & { isCurrent: () => boolean }) {
  const { language } = useI18n();
  const copy = nativeDmOfflineCopy(language);
  const inputRef = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const [feedback, setFeedback] = useState<"copied" | "manual" | null>(null);
  async function copyOwn() {
    const field = inputRef.current;
    if (!field || !isCurrent()) return;
    try {
      // Write the local value exactly as shown, only on an explicit click.
      await navigator.clipboard.writeText(fingerprint);
      if (field === inputRef.current && isCurrent()) setFeedback("copied");
    } catch {
      if (field !== inputRef.current || !isCurrent()) return;
      field.focus();
      field.select();
      setFeedback("manual");
    }
  }

  return <div className="min-w-0 space-y-1">
    <label htmlFor={fieldId} className="text-sm font-semibold">{nativeDmCopy(language).fingerprint}</label>
    {explainExchange && <p id={fieldId + "-hint"} className="text-sm leading-5 text-muted-foreground">{publicCodeHint ? <>{publicCodeHint} </> : null}{copy.exchange}</p>}
    <div className="flex flex-wrap items-center gap-2">
      <input id={fieldId} ref={inputRef} value={fingerprint} readOnly dir="ltr"
        aria-describedby={explainExchange ? fieldId + "-hint" : undefined}
        autoComplete="off" autoCapitalize="none" spellCheck={false}
        className="min-h-11 w-full min-w-0 flex-auto rounded-lg border border-border bg-muted px-2 font-mono text-sm sm:w-auto"/>
      <Button type="button" className="min-h-11 max-w-full whitespace-normal" variant="outline" onClick={() => void copyOwn()}>{copy.copy}</Button>
    </div>
    <p role="status" className="text-sm text-muted-foreground">{feedback ? copy[feedback] : null}</p>
  </div>;
}
