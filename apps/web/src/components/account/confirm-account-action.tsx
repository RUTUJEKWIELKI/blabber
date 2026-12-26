import { Button } from "@blabber/ui/components/button";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";

/** Inline, keyboard-reachable confirmation. Focusing Cancel makes Enter safe. */
export function ConfirmAccountAction({ label, question, disabled, descriptionId, onConfirm }: {
  label: string; question: string; disabled?: boolean; descriptionId?: string; onConfirm: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [armed, setArmed] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useLayoutEffect(() => {
    if (armed) cancel.current?.focus({ preventScroll: true });
    else if (returnFocus.current) {
      trigger.current?.focus({ preventScroll: true });
      returnFocus.current = false;
    }
  }, [armed]);
  const dismiss = () => { returnFocus.current = true; setArmed(false); };
  if (!armed) return <Button ref={trigger} type="button" size="sm" variant="outline" className="min-h-11"
    aria-describedby={descriptionId} disabled={disabled} onClick={() => setArmed(true)}>{label}</Button>;
  return <div className="account-confirmation" role="group" aria-labelledby={id} aria-describedby={descriptionId}
    onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); dismiss(); } }}>
    <p id={id}>{question}</p>
    <div><Button ref={cancel} type="button" size="sm" variant="outline" className="min-h-11"
      onClick={dismiss}>{t("common.cancel")}</Button>
      <Button type="button" size="sm" variant="destructive" className="min-h-11"
        disabled={disabled} onClick={() => { dismiss(); onConfirm(); }}>{label}</Button></div>
  </div>;
}
