import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MessageCircleQuestion } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { inputCls, labelCls, useInvalidate } from "@/components/extras/shared";
import { ProfileDisclosure } from "@/components/profile-folio";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";


/**
 * Ask Me section on a profile: answered questions (public) plus, for
 * other people's profiles, the ask form. Paired with the profile guestbook.
 */
export function AskProfileSection({
  userId,
  isSelf,
  previewAsOther = false,
}: {
  userId: string;
  isSelf: boolean;
  /** Owner preview: neither the ask form nor the owner inbox link. */
  previewAsOther?: boolean;
}) {
  const { t, tError } = useI18n();
  const invalidate = useInvalidate();
  const [question, setQuestion] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const asks = useQuery(trpc.unique.profileAsks.queryOptions({ userId, limit: 10 }));
  const ask = useMutation(
    trpc.unique.askUser.mutationOptions({
      onSuccess: async () => {
        setQuestion("");
        toast.success(t("unique.askSentOk"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  return (
    <ProfileDisclosure icon={MessageCircleQuestion} label={t("unique.askProfileTitle")}>
      {asks.isPending ? (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          {t("common.loading")}
        </p>
      ) : asks.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          {t("extras.loadError")}
          <Button type="button" variant="outline" size="sm" onClick={() => void asks.refetch()}>{t("common.tryAgain")}</Button>
        </div>
      ) : !asks.data?.length ? (
        <p className="mt-2 text-sm text-muted-foreground">{t("unique.askProfileEmpty")}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {asks.data.map((item) => (
            <li key={item.id} className="py-2.5 first:pt-0 last:pb-0 wrap-anywhere">
              <p className="text-sm font-medium">{item.question}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {item.isAnonymous ? t("unique.askFromAnonymous") : item.asker?.name}
              </p>
              <p className="mt-1 text-[15px] leading-[1.45] font-normal">{item.answer}</p>
            </li>
          ))}
        </ul>
      )}

      {!isSelf && !previewAsOther && (
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            ask.mutate({ recipientId: userId, question: question.trim(), anonymous });
          }}
        >
          <label className={labelCls}>
            {t("unique.askQuestionLabel")}
            <textarea
              value={question}
              maxLength={500}
              rows={2}
              required
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={t("unique.askQuestionPlaceholder")}
              className={`${inputCls} py-2`}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={anonymous ? "default" : "outline"}
              className="min-h-11 rounded-full font-medium"
              aria-pressed={anonymous}
              onClick={() => setAnonymous((v) => !v)}
            >
              {t("unique.askAnonymousToggle")}
            </Button>
            <Button type="submit" size="sm" className="min-h-11 rounded-full font-medium" disabled={ask.isPending || question.trim().length < 3}>
              {t("unique.askSend")}
            </Button>
          </div>
        </form>
      )}

      {isSelf && !previewAsOther && (
        <p className="mt-3 text-sm">
          <Link to="/ask" className="inline-flex min-h-11 items-center rounded-md font-medium text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
            {t("unique.askInbox")}
          </Link>
        </p>
      )}
    </ProfileDisclosure>
  );
}
