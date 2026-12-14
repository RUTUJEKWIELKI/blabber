import { useMutation } from "@tanstack/react-query";
import { MessageSquareText, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { useI18n, type MessageKey } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

const CATEGORIES = [
  { value: "bug", labelKey: "beta7.feedbackBug" },
  { value: "idea", labelKey: "beta7.feedbackIdea" },
  { value: "question", labelKey: "beta7.feedbackQuestion" },
  { value: "other", labelKey: "beta7.feedbackOther" },
] as const;

const inputCls =
  "mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base text-foreground focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 focus-visible:outline-none";

/** In-app feedback (Etap Beta 7): floating button + dialog -> beta.submitFeedback. */
export function FeedbackDialog() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]["value"]>("bug");
  const [message, setMessage] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const submit = useMutation(
    trpc.beta.submitFeedback.mutationOptions({
      onSuccess: () => {
        toast.success(t("beta7.feedbackSent"));
        setMessage("");
        setOpen(false);
      },
      onError: () => toast.error(t("beta7.feedbackError")),
    }),
  );

  useEffect(() => {
    if (open) textareaRef.current?.focus();
  }, [open ]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open ]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 inline-flex min-h-11 max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full border border-border bg-card px-3 text-sm font-semibold shadow-[0_16px_40px_rgba(16,24,40,0.14)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:bottom-6"
      >
        <MessageSquareText aria-hidden="true" size={17} />
        {t("beta7.feedbackOpen")}
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 grid place-items-end bg-black/40 p-0 sm:place-items-center sm:p-6"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="beta7-feedback-title"
            className="max-h-[92dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-panel border border-border bg-card shadow-[0_16px_40px_rgba(16,24,40,0.14)] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:rounded-2xl sm:pb-5"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="beta7-feedback-title" className="text-[21px] leading-7 font-[650] tracking-[-0.01em]">
                  {t("beta7.feedbackTitle")}
                </h2>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("beta7.feedbackBody")}</p>
              </div>
              <button
                type="button"
                aria-label={t("beta7.feedbackClose")}
                onClick={() => setOpen(false)}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <X aria-hidden="true" size={18} />
              </button>
            </div>

            <form
              className="mt-4 space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                submit.mutate({
                  category,
                  message: message.trim(),
                  pagePath: window.location.pathname,
                });
              }}
            >
              <label className="block text-sm font-semibold">
                {t("beta7.feedbackCategory")}
                <select
                  value={category}
                  onChange={(event) => setCategory(event.target.value as typeof category)}
                  className={inputCls}
                >
                  {CATEGORIES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {t(item.labelKey as MessageKey)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-semibold">
                {t("beta7.feedbackMessage")}
                <textarea
                  ref={textareaRef}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  required
                  minLength={3}
                  maxLength={4000}
                  rows={5}
                  placeholder={t("beta7.feedbackPlaceholder")}
                  className={`${inputCls} py-2 leading-6`}
                />
              </label>
              <button
                type="submit"
                disabled={submit.isPending || message.trim().length < 3}
                className="inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {t(submit.isPending ? "beta7.feedbackSending" : "beta7.feedbackSend")}
              </button>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
