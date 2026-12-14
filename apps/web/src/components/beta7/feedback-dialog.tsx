import { useMutation } from "@tanstack/react-query";
import { OverlayPortal } from "@blabber/ui/components/overlay";
import { Select } from "@blabber/ui/components/select";
import { MessageSquareText, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { MINI_CHAT_STATE_EVENT } from "@/components/chat/chat-api";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { useModal } from "@/lib/use-modal";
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
  const [miniChatOpen, setMiniChatOpen] = useState(false);
  useEffect(() => {
    const onMiniChat = (event: Event) =>
      setMiniChatOpen(Boolean((event as CustomEvent).detail?.open));
    window.addEventListener(MINI_CHAT_STATE_EVENT, onMiniChat);
    return () => window.removeEventListener(MINI_CHAT_STATE_EVENT, onMiniChat);
  }, []);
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

  const dialogRef = useModal(open, () => setOpen(false));

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-(--layer-floating) inline-flex min-h-11 max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full border border-border bg-card px-3 text-sm font-semibold shadow-(--shadow-dialog) transition-[right] duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:bottom-6 ${miniChatOpen ? "md:right-[26rem]" : ""}`}
      >
        <MessageSquareText aria-hidden="true" size={17} />
        {t("beta7.feedbackOpen")}
      </button>

      {open ? (
        <OverlayPortal>
        <div
          className="fixed inset-0 z-(--layer-overlay) grid place-items-end bg-black/40 p-0 sm:place-items-center sm:p-6"
          onClick={() => setOpen(false)}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="beta7-feedback-title"
            className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-panel border border-border bg-card shadow-(--shadow-dialog) sm:rounded-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex shrink-0 items-start justify-between gap-4 px-5 pt-5 pb-3">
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
              className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-5"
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
                <Select
                  value={category}
                  onChange={(event) => setCategory(event.target.value as typeof category)}
                  className={inputCls}
                >
                  {CATEGORIES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {t(item.labelKey as MessageKey)}
                    </option>
                  ))}
                </Select>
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
        </OverlayPortal>
      ) : null}
    </>
  );
}
