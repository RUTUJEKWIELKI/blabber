import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { CalendarHeart } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { optionalStringParam } from "@/lib/search-params";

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
import { LightGrid } from "@/components/unique/light-grid";
import { PersonLine, UniqueNotifications } from "@/components/unique/shared";
import { formatDate } from "@/lib/format";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/daily")({
  component: DailyPage,
  validateSearch: z.object({ question: optionalStringParam(200) }),
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.daily") }] }),
});

function AnswerList({
  answers,
}: {
  answers: Array<{ id: string; content: string; isMine: boolean; author: any }>;
}) {
  const { t } = useI18n();
  if (!answers.length) return <EmptyBox>{t("unique.dailyNoAnswers")}</EmptyBox>;
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
      {answers.map((answer) => (
        <li key={answer.id} className="px-4 py-3">
          <PersonLine user={answer.author} />
          <p className="mt-1 text-sm leading-6">{answer.content}</p>
        </li>
      ))}
    </ul>
  );
}

function DailyPage() {
  const { t, tError, language } = useI18n();
  const navigate = Route.useNavigate();
  const { question: archiveId } = Route.useSearch();
  const invalidate = useInvalidate();
  const [view, setView] = useState<"today" | "archive" | "propose">("today");
  const today = useQuery(trpc.unique.dailyToday.queryOptions());
  const similar = useQuery(trpc.unique.dailySimilar.queryOptions());
  const archive = useQuery({ ...trpc.unique.dailyArchive.queryOptions({ limit: 30 }), enabled: !archiveId && view === "archive" });
  const archiveQuestion = useQuery({
    ...trpc.unique.dailyArchiveQuestion.queryOptions({ questionId: archiveId ?? "" }),
    enabled: Boolean(archiveId),
  });
  const myProposals = useQuery({ ...trpc.unique.myProposals.queryOptions(), enabled: !archiveId && view === "propose" });
  const adminMe = useQuery(trpc.admin.me.queryOptions());
  const moderation = useQuery({
    ...trpc.unique.moderateProposals.queryOptions(),
    enabled: !archiveId && view === "propose" && Boolean((adminMe.data as { isStaff?: boolean } | undefined)?.isStaff),
  });

  const [answer, setAnswer] = useState("");
  const [proposal, setProposal] = useState("");
  useEffect(() => {
    if (today.data?.myAnswer) setAnswer(today.data.myAnswer.content);
  }, [today.data?.myAnswer?.id]);

  const onError = (error: unknown) => toast.error(tError(error as never));
  const saveAnswer = useMutation(
    trpc.unique.dailyAnswer.mutationOptions({
      onSuccess: async () => {
        toast.success(t("unique.dailyAnswerSaved"));
        await invalidate();
      },
      onError,
    }),
  );
  const deleteAnswer = useMutation(
    trpc.unique.dailyDeleteAnswer.mutationOptions({
      onSuccess: async () => {
        setAnswer("");
        await invalidate();
      },
      onError,
    }),
  );
  const propose = useMutation(
    trpc.unique.proposeQuestion.mutationOptions({
      onSuccess: async () => {
        setProposal("");
        toast.success(t("unique.dailyProposed"));
        await invalidate();
      },
      onError,
    }),
  );
  const review = useMutation(
    trpc.unique.reviewProposal.mutationOptions({
      onSuccess: async () => {
        toast.success(t("unique.dailyReviewed"));
        await invalidate();
      },
      onError,
    }),
  );

  const question = today.data?.question;
  const pendingProposals = (moderation.data ?? []).filter((p) => p.status === "pending");

  return (
    <SocialAppShell activePage="explore">
      <section className="discovery-desk">
        <DiscoveryHeading icon={CalendarHeart} title={t("unique.dailyTitle")} subtitle={t("unique.dailySubtitle")}>
          {!archiveId && <DeskModes label={t("unique.dailyTitle")} value={view} onChange={setView} options={[
            {key:"today", label:"chat.today"},
            {key:"archive", label:"unique.dailyArchive"},
            {key:"propose", label:"unique.dailyPropose"},
          ]} />}
        </DiscoveryHeading>
        <UniqueNotifications />

        {archiveId ? (
          <div className="mt-6">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-11 rounded-full font-semibold"
              onClick={() => {setView("today"); void navigate({ search: {} });}}
            >
              {t("unique.dailyBackToToday")}
            </Button>
            {archiveQuestion.isPending ? (
              <LoadingLine />
            ) : archiveQuestion.isError ? (
              <div className="mt-4">
                <ErrorLine />
              </div>
            ) : (
              archiveQuestion.data && (
                <>
                  <div className={`${panelCls} mt-4`}>
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      {formatDate(archiveQuestion.data.question.scheduledFor, language, {
                        day: "numeric",
                        month: "long",
                        year: "numeric",
                      })}
                    </p>
                    <h2 className="mt-1 text-[21px] leading-7 font-[650] tracking-[-0.01em]">
                      {archiveQuestion.data.question.text}
                    </h2>
                  </div>
                  <h3 className="mt-6 text-[17px] leading-6 font-semibold">
                    {t("unique.dailyAnswers")} ·{" "}
                    {t("unique.dailyArchiveAnswers", { count: archiveQuestion.data.answerCount })}
                  </h3>
                  <div className="mt-3">
                    <AnswerList answers={archiveQuestion.data.answers} />
                  </div>
                </>
              )
            )}
          </div>
        ) : (
          <>
            <div hidden={view !== "today"}>
            {today.isPending ? (
              <LoadingLine />
            ) : today.isError ? (
              <div className="mt-6">
                <ErrorLine />
              </div>
            ) : !question ? (
              <div className={`${panelCls} mt-6`}>
                <h2 className="flex items-center gap-2 text-[17px] leading-6 font-semibold">
                  <CalendarHeart className="size-5 text-primary-text" aria-hidden="true" />
                  {t("unique.dailyNoQuestion")}
                </h2>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  {t("unique.dailyNoQuestionBody")}
                </p>
                <Button type="button" variant="outline" className="mt-3 min-h-11" onClick={() => setView("propose")}>{t("unique.dailyPropose")}</Button>
              </div>
            ) : (
              <>
                <div className={`${panelCls} mt-6`}>
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {formatDate(question.scheduledFor, language, {
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                    })}
                  </p>
                  <h2 className="mt-1 text-[21px] leading-7 font-[650] tracking-[-0.01em]">{question.text}</h2>
                  <form
                    className="mt-4 space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      saveAnswer.mutate({ content: answer.trim() });
                    }}
                  >
                    <label className={labelCls}>
                      {t("unique.dailyYourAnswer")}
                      <textarea
                        value={answer}
                        maxLength={1000}
                        rows={3}
                        required
                        onChange={(e) => setAnswer(e.target.value)}
                        placeholder={t("unique.dailyAnswerPlaceholder")}
                        className={`${inputCls} py-2`}
                      />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="submit"
                        className="min-h-11 rounded-full font-semibold"
                        disabled={saveAnswer.isPending || !answer.trim()}
                      >
                        {t("unique.dailySaveAnswer")}
                      </Button>
                      {today.data?.myAnswer && (
                        <Button
                          type="button"
                          variant="ghost"
                          className="min-h-11 text-destructive rounded-full font-semibold"
                          disabled={deleteAnswer.isPending}
                          onClick={() => deleteAnswer.mutate()}
                        >
                          {t("unique.dailyDeleteAnswer")}
                        </Button>
                      )}
                    </div>
                  </form>
                </div>

                <h3 className="mt-8 text-[17px] leading-6 font-semibold">
                  {t("unique.dailySimilar")}
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">{t("unique.dailySimilarBody")}</p>
                {similar.isPending ? (
                  <LoadingLine />
                ) : similar.isError ? <ErrorLine /> : similar.data?.needsAnswer ? (
                  <div className="mt-3">
                    <EmptyBox>{t("unique.dailyNeedsAnswer")}</EmptyBox>
                  </div>
                ) : !similar.data?.people.length ? (
                  <div className="mt-3">
                    <EmptyBox>{t("unique.dailySimilarEmpty")}</EmptyBox>
                  </div>
                ) : (
                  <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
                    {similar.data.people.map((person, index) => (
                      <li key={person.author?.id ?? index} className="px-4 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <PersonLine user={person.author} />
                          <span className="text-sm font-semibold text-primary-text">
                            {t("unique.dailyScore", { score: person.score })}
                          </span>
                        </div>
                        <p className="mt-1 text-sm leading-6">{person.content}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t("unique.dailySharedWords", { list: person.sharedTokens.join(", ") })}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}

                <h3 className="mt-8 text-[17px] leading-6 font-semibold">
                  {t("unique.dailyAnswers")} ·{" "}
                  {t("unique.dailyArchiveAnswers", { count: today.data?.answerCount ?? 0 })}
                </h3>
                <div className="mt-3">
                  <AnswerList answers={today.data?.answers ?? []} />
                </div>
              </>
            )}

            <LightGrid />
            <Link to="/play" search={{}} className="mt-4 inline-flex min-h-11 items-center rounded-md text-sm font-semibold text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring">{t("nav.play")}</Link>

            </div>
            {view === "archive" && <>
            <h3 className="mt-8 text-[17px] leading-6 font-semibold">{t("unique.dailyArchive")}</h3>
            {archive.isPending ? (
              <LoadingLine />
            ) : archive.isError ? <ErrorLine /> : !archive.data?.items.length ? (
              <div className="mt-3">
                <EmptyBox>{t("unique.dailyArchiveEmpty")}</EmptyBox>
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
                {archive.data.items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => void navigate({ search: { question: item.id } })}
                      className="flex min-h-11 w-full cursor-pointer flex-wrap items-center gap-2 px-4 py-3 text-left hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{item.text}</span>
                        <span className="block text-xs text-muted-foreground">
                          {formatDate(item.scheduledFor, language, {
                            day: "numeric",
                            month: "long",
                            year: "numeric",
                          })}{" "}
                          · {t("unique.dailyArchiveAnswers", { count: item.answerCount })}
                          {item.iAnswered && <> · {t("unique.dailyYouAnswered")}</>}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            </>}
            {view === "propose" && <>
            <div className={`${panelCls} mt-8`}>
              <h3 className="text-[17px] leading-6 font-semibold">{t("unique.dailyPropose")}</h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                {t("unique.dailyProposeBody")}
              </p>
              <form
                className="mt-3 space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  propose.mutate({ text: proposal.trim() });
                }}
              >
                <label className={labelCls}>
                  {t("unique.dailyPropose")}
                  <input
                    value={proposal}
                    maxLength={240}
                    required
                    onChange={(e) => setProposal(e.target.value)}
                    placeholder={t("unique.dailyProposePlaceholder")}
                    className={inputCls}
                  />
                </label>
                <Button
                  type="submit"
                  className="min-h-11 rounded-full font-semibold"
                  disabled={propose.isPending || proposal.trim().length < 8}
                >
                  {t("unique.dailyProposeSend")}
                </Button>
              </form>
              {(myProposals.data?.length ?? 0) > 0 && (
                <>
                  <h4 className="mt-5 text-sm font-semibold">{t("unique.dailyMyProposals")}</h4>
                  <ul className="mt-2 space-y-2">
                    {myProposals.data!.map((item) => (
                      <li key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="min-w-0 flex-1">{item.text}</span>
                        <span className="text-xs font-medium text-muted-foreground">
                          {item.status === "approved"
                            ? t("unique.dailyProposalApproved")
                            : item.status === "rejected"
                              ? t("unique.dailyProposalRejected")
                              : t("unique.dailyProposalPending")}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>

            {pendingProposals.length > 0 && (
              <div className={`${panelCls} mt-6`}>
                <h3 className="text-[17px] leading-6 font-semibold">
                  {t("unique.dailyModeration")}
                </h3>
                <ul className="mt-3 space-y-4">
                  {pendingProposals.map((item) => (
                    <li key={item.id}>
                      <p className="text-sm font-medium">{item.text}</p>
                      <PersonLine user={item.author} />
                      <div className="mt-1 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          className="min-h-11 rounded-full font-semibold"
                          disabled={review.isPending}
                          onClick={() =>
                            review.mutate({ proposalId: item.id, decision: "approved" })
                          }
                        >
                          {t("unique.dailyApprove")}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="min-h-11 rounded-full font-semibold"
                          disabled={review.isPending}
                          onClick={() =>
                            review.mutate({ proposalId: item.id, decision: "rejected" })
                          }
                        >
                          {t("unique.dailyReject")}
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            </>}
          </>
        )}
      </section>
    </SocialAppShell>
  );
}
