import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { MessageCircleQuestion } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  EmptyBox,
  ErrorLine,
  LoadingLine,
  inputCls,
  labelCls,
  panelCls,
  useInvalidate,
} from "@/components/extras/shared";
import { DiscoveryHeading, DeskModes } from "@/components/discovery/desk";
import SocialAppShell from "@/components/social-app-shell";
import { PersonLine, UniqueNotifications, UserPicker, type UniquePerson } from "@/components/unique/shared";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/ask")({
  component: AskPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.ask") }] }),
});

function statusLabel(status: string, t: ReturnType<typeof useI18n>["t"]) {
  switch (status) {
    case "answered":
      return t("unique.askStatusAnswered");
    case "rejected":
      return t("unique.askStatusRejected");
    case "hidden":
      return t("unique.askStatusHidden");
    default:
      return t("unique.askStatusPending");
  }
}

function AskPage() {
  const { t, tError } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const invalidate = useInvalidate();
  const [view, setView] = useState<"inbox" | "compose" | "sent">("inbox");
  const inbox = useQuery(trpc.unique.myAskInbox.queryOptions());
  const sent = useQuery({ ...trpc.unique.mySentAsks.queryOptions(), enabled: view === "sent" });
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [target, setTarget] = useState<UniquePerson[]>([]);
  const [question, setQuestion] = useState("");
  const [anonymous, setAnonymous] = useState(false);

  const onError = (error: unknown) => toast.error(tError(error as never));
  const answer = useMutation(
    trpc.unique.answerAsk.mutationOptions({
      onSuccess: async () => {
        toast.success(t("unique.askAnswered"));
        await invalidate();
      },
      onError,
    }),
  );
  const reject = useMutation(
    trpc.unique.rejectAsk.mutationOptions({
      onSuccess: async () => {
        toast.success(t("unique.askRejected"));
        await invalidate();
      },
      onError,
    }),
  );
  const hide = useMutation(
    trpc.unique.hideAsk.mutationOptions({ onSuccess: () => void invalidate(), onError }),
  );
  const ask = useMutation(
    trpc.unique.askUser.mutationOptions({
      onSuccess: async () => {
        setQuestion("");
        setTarget([]);
        setAnonymous(false);
        setView("sent");
        toast.success(t("unique.askSentOk"));
        await invalidate();
      },
      onError,
    }),
  );

  const pending = (inbox.data ?? []).filter((item) => item.status === "pending");
  const answered = (inbox.data ?? []).filter((item) => item.status === "answered");
  const hidden = (inbox.data ?? []).filter((item) => item.status === "hidden");

  return (
    <SocialAppShell activePage="explore">
      <section className="discovery-desk">
        <DiscoveryHeading icon={MessageCircleQuestion} title={t("unique.askTitle")} subtitle={t("unique.askSubtitle")}>
          <DeskModes label={t("unique.askTitle")} value={view} onChange={setView} options={[
            {key: "inbox", label: "unique.askInbox", count: inbox.isSuccess ? pending.length : undefined},
            {key: "compose", label: "unique.askSomeone"},
            {key: "sent", label: "unique.askSent"},
          ]} />
        </DiscoveryHeading>
        <UniqueNotifications />

        {view === "inbox" && <>
        <h2 className="mt-8 flex items-center gap-2 text-[17px] leading-6 font-semibold">
          <MessageCircleQuestion className="size-5 text-primary-text" aria-hidden="true" />
          {t("unique.askInbox")}
        </h2>
        {inbox.isPending ? (
          <LoadingLine />
        ) : inbox.isError ? (
          <div className="mt-3">
            <ErrorLine />
          </div>
        ) : !pending.length && !answered.length && !hidden.length ? (
          <div className="mt-3">
            <EmptyBox>{t("unique.askInboxEmpty")}</EmptyBox>
          </div>
        ) : (
          <ul className="mt-3 space-y-3">
            {pending.map((item) => (
              <li key={item.id} className={panelCls}>
                <p dir="auto" className="whitespace-pre-line text-base font-semibold [overflow-wrap:anywhere]">{item.question}</p>
                <div className="mt-1">
                  {item.isAnonymous ? (
                    <span className="text-sm text-muted-foreground">
                      {t("unique.askFromAnonymous")}
                    </span>
                  ) : (
                    <PersonLine user={item.asker} />
                  )}
                </div>
                <label className={`${labelCls} mt-3`}>
                  {t("unique.askAnswerLabel")}
                  <textarea
                    value={answers[item.id] ?? ""}
                    maxLength={2000}
                    rows={3}
                    onChange={(e) =>
                      setAnswers((prev) => ({ ...prev, [item.id]: e.target.value }))
                    }
                    className={`${inputCls} py-2`}
                  />
                </label>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    className="min-h-11 rounded-full font-semibold"
                    disabled={answer.isPending || !(answers[item.id] ?? "").trim()}
                    onClick={() =>
                      answer.mutate({ askId: item.id, answer: (answers[item.id] ?? "").trim() })
                    }
                  >
                    {t("unique.askAnswerSend")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11 text-destructive rounded-full font-semibold"
                    disabled={reject.isPending}
                    onClick={() => reject.mutate({ askId: item.id })}
                  >
                    {t("unique.askReject")}
                  </Button>
                </div>
              </li>
            ))}
            {hidden.map((item) => (
              <li key={item.id} className={panelCls}>
                <p dir="auto" className="whitespace-pre-line text-base font-semibold [overflow-wrap:anywhere]">{item.question}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {item.isAnonymous ? t("unique.askFromAnonymous") : item.asker?.name} ·{" "}
                  {statusLabel(item.status, t)}
                </p>
                <p dir="auto" className="mt-3 whitespace-pre-line border-s-2 border-primary/30 ps-3 text-sm leading-6 [overflow-wrap:anywhere]">{item.answer}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-3 min-h-11 rounded-full font-semibold"
                  disabled={hide.isPending}
                  onClick={() => hide.mutate({ askId: item.id, hidden: false })}
                >
                  {t("unique.askUnhide")}
                </Button>
              </li>
            ))}
            {answered.map((item) => (
              <li key={item.id} className={panelCls}>
                <p dir="auto" className="whitespace-pre-line text-base font-semibold [overflow-wrap:anywhere]">{item.question}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {item.isAnonymous ? t("unique.askFromAnonymous") : item.asker?.name} ·{" "}
                  {statusLabel(item.status, t)}
                </p>
                <p dir="auto" className="mt-3 whitespace-pre-line border-s-2 border-primary/30 ps-3 text-sm leading-6 [overflow-wrap:anywhere]">{item.answer}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-3 min-h-11 rounded-full font-semibold"
                  disabled={hide.isPending}
                  onClick={() => hide.mutate({ askId: item.id, hidden: true })}
                >
                  {t("unique.askHide")}
                </Button>
              </li>
            ))}
          </ul>
        )}

        </>}
        {view === "compose" && <>
        <div className={`${panelCls} mt-8`}>
          <h2 className="text-[17px] leading-6 font-semibold">{t("unique.askSomeone")}</h2>
          <form
            className="mt-3 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (target[0]) {
                ask.mutate({
                  recipientId: target[0].id,
                  question: question.trim(),
                  anonymous,
                });
              }
            }}
          >
            <UserPicker
              hideVisibleLabel
              label={t("unique.askSomeone")}
              placeholder={t("unique.askSearchPlaceholder")}
              selected={target}
              onChange={setTarget}
              max={1}
              excludeIds={[user.id]}
            />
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
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={anonymous ? "default" : "outline"}
                className="min-h-11 rounded-full font-semibold"
                aria-pressed={anonymous}
                onClick={() => setAnonymous((v) => !v)}
              >
                {t("unique.askAnonymousToggle")}
              </Button>
              <Button
                type="submit"
                className="min-h-11 rounded-full font-semibold"
                disabled={ask.isPending || !target.length || question.trim().length < 3}
              >
                {t("unique.askSend")}
              </Button>
            </div>
          </form>
        </div>

        </>}
        {view === "sent" && <>
        <h2 className="mt-8 text-[17px] leading-6 font-semibold">{t("unique.askSent")}</h2>
        {sent.isPending ? (
          <LoadingLine />
        ) : sent.isError ? (
          <div className="mt-3"><ErrorLine /></div>
        ) : !sent.data?.length ? (
          <div className="mt-3">
            <EmptyBox>{t("unique.askSentEmpty")}</EmptyBox>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
            {sent.data.map((item) => (
              <li key={item.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <PersonLine user={item.recipient} />
                  <span className="text-xs font-medium text-muted-foreground">
                    {statusLabel(item.status, t)}
                    {item.isAnonymous && <> · {t("unique.askAnonymous")}</>}
                  </span>
                </div>
                <p dir="auto" className="mt-2 whitespace-pre-line text-sm font-semibold [overflow-wrap:anywhere]">{item.question}</p>
                {item.answer && <p dir="auto" className="mt-2 whitespace-pre-line border-s-2 border-primary/30 ps-3 text-sm leading-6 [overflow-wrap:anywhere]">{item.answer}</p>}
              </li>
            ))}
          </ul>
        )}

        </>}
      </section>
    </SocialAppShell>
  );
}
