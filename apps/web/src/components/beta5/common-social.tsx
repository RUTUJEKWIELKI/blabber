import { CreateDisclosure } from "@/components/create-disclosure";
import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MapPin, Target, Trophy, Vote } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { EmptyBox, ErrorLine, inputCls, labelCls, LoadingLine, panelCls } from "@/components/extras/shared";
import { GoalsSection } from "@/components/unique/goals-section";
import { UserAvatar } from "@/components/user-avatar";
import { formatDate, formatRelativeTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

function ProgressBar({ percent, label }: { percent: number; label: string }) {
  return (
    <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted" role="progressbar"
      aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
    </div>
  );
}

/* ---------------- Common Goals with progress ---------------- */

export function GoalsProgress() {
  const { t, tError, language } = useI18n();
  const queryClient = useQueryClient();
  const invalidate = () => void queryClient.invalidateQueries();
  const onError = (error: unknown) => toast.error(tError(error as never));
  const goals = useQuery(trpc.beta5.goalsWithProgress.queryOptions());
  const [openGoal, setOpenGoal] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [note, setNote] = useState("");
  const checkins = useQuery({
    ...trpc.beta5.goalCheckins.queryOptions({ goalId: openGoal ?? "" }),
    enabled: Boolean(openGoal),
  });
  const checkin = useMutation(trpc.beta5.goalCheckinAdd.mutationOptions({
    onSuccess: () => { toast.success(t("beta5.saved")); setNote(""); invalidate(); },
    onError,
  }));

  return (
    <div>
      <GoalsSection />
      <section aria-label={t("beta5.goalProgress", { percent: 0 })} className="mt-8">
        <h2 className="flex items-center gap-2 text-[17px] leading-6 font-semibold">
          <Target className="size-5 text-primary-text" aria-hidden="true" />
          {t("unique.goalsTitle")}
        </h2>
        {goals.isPending ? <LoadingLine /> : goals.isError ? <div className="mt-3"><ErrorLine /></div>
          : !goals.data?.length ? <div className="mt-3"><EmptyBox>{t("unique.goalEmpty")}</EmptyBox></div>
          : (
            <ul className="mt-3 space-y-3">
              {goals.data.map((goal) => (
                <li key={goal.id} className={panelCls}>
                  <p className="font-semibold">{goal.title}</p>
                  {goal.description && <p className="mt-0.5 text-sm text-muted-foreground">{goal.description}</p>}
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t("unique.goalMembers", { count: goal.memberCount })}
                    {goal.targetDate ? ` · ${formatDate(goal.targetDate, language)}` : ""}
                  </p>
                  <ProgressBar percent={goal.progress}
                    label={t("beta5.goalProgress", { percent: goal.progress })} />
                  <p className="mt-1 text-sm">{t("beta5.goalProgress", { percent: goal.progress })}</p>
                  {goal.joined && (
                    <div className="mt-3">
                      <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold"
                        aria-expanded={openGoal === goal.id}
                        onClick={() => {
                          setOpenGoal(openGoal === goal.id ? null : goal.id);
                          setProgress(goal.myProgress ?? 0);
                        }}>
                        {t("beta5.goalCheckin")}
                      </Button>
                      {openGoal === goal.id && (
                        <div className="mt-3">
                          <label className={labelCls}>{t("beta5.goalMyProgress")}: {progress}
                            <input type="range" min={0} max={100} value={progress}
                              aria-label={t("beta5.goalMyProgress")} className="mt-1 min-h-11 w-full"
                              onChange={(e) => setProgress(Number(e.target.value))} />
                          </label>
                          <label className={labelCls}>{t("beta5.goalNote")}
                            <input value={note} onChange={(e) => setNote(e.target.value)}
                              maxLength={280} className={inputCls} />
                          </label>
                          <Button type="button" className="mt-2 min-h-11 rounded-full font-semibold" disabled={checkin.isPending}
                            onClick={() => checkin.mutate({
                              goalId: goal.id, progress,
                              ...(note.trim() ? { note: note.trim() } : {}),
                            })}>
                            {t("beta5.goalCheckin")}
                          </Button>
                          <h3 className="mt-4 text-sm font-semibold">{t("beta5.goalCheckins")}</h3>
                          {checkins.isPending ? <LoadingLine /> : (
                            <ul className="mt-2 space-y-2">
                              {(checkins.data ?? []).map((entry) => (
                                <li key={entry.id} className="flex items-start gap-2 text-sm">
                                  {entry.author && <UserAvatar name={entry.author.name} image={entry.author.image} size="sm" />}
                                  <span>
                                    <span className="font-semibold">{entry.author?.name}</span>{" "}
                                    {entry.progress}%{" "}
                                    <span className="text-muted-foreground">
                                      {formatRelativeTime(entry.createdAt, language)}
                                    </span>
                                    {entry.note && <span className="block text-muted-foreground">{entry.note}</span>}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
      </section>
    </div>
  );
}

/* ---------------- Common Polls ---------------- */

export function CommonPolls() {
  const { t, tError, language } = useI18n();
  const queryClient = useQueryClient();
  const invalidate = () => void queryClient.invalidateQueries();
  const onError = (error: unknown) => toast.error(tError(error as never));
  const polls = useQuery(trpc.beta5.pollsList.queryOptions());
  const [question, setQuestion] = useState("");
  const [optionsText, setOptionsText] = useState("");
  const [mode, setMode] = useState<"single" | "multi" | "ranked">("single");
  const [anonymous, setAnonymous] = useState(false);
  const [closesAt, setClosesAt] = useState("");
  const [ballots, setBallots] = useState<Record<string, string[]>>({});

  const create = useMutation(trpc.beta5.pollCreate.mutationOptions({
    onSuccess: () => {
      toast.success(t("beta5.saved"));
      setQuestion(""); setOptionsText(""); setClosesAt("");
      invalidate();
    },
    onError,
  }));
  const vote = useMutation(trpc.beta5.pollVote.mutationOptions({
    onSuccess: () => { toast.success(t("extras.voteSaved")); invalidate(); },
    onError,
  }));
  const remove = useMutation(trpc.beta5.pollDelete.mutationOptions({ onSuccess: invalidate, onError }));

  const toggleOption = (pollId: string, pollMode: string, optionId: string) => {
    setBallots((prev) => {
      const current = prev[pollId] ?? [];
      if (pollMode === "single") return { ...prev, [pollId]: [optionId] };
      return {
        ...prev,
        [pollId]: current.includes(optionId)
          ? current.filter((id) => id !== optionId)
          : [...current, optionId],
      };
    });
  };

  return (
    <div className="space-y-6">
      <CreateDisclosure label={t("beta5.pollCreate")} panelClassName="mt-3">
      <form className={panelCls}
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({
            question: question.trim(),
            options: optionsText.split("\n").map((s) => s.trim()).filter(Boolean),
            mode, anonymous,
            ...(closesAt ? { closesAt: new Date(closesAt).toISOString() } : {}),
          });
        }}>
        <h2 className="flex items-center gap-2 text-[17px] leading-6 font-semibold">
          <Vote className="size-5 text-primary-text" aria-hidden="true" /> {t("beta5.pollCreate")}
        </h2>
        <label className={`${labelCls} mt-3`}>{t("beta5.pollQuestion")}
          <input value={question} onChange={(e) => setQuestion(e.target.value)}
            required minLength={3} maxLength={200} className={inputCls} />
        </label>
        <label className={`${labelCls} mt-3`}>{t("beta5.pollOptions")}
          <textarea value={optionsText} onChange={(e) => setOptionsText(e.target.value)}
            required rows={4} className={inputCls} />
        </label>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className={labelCls}>{t("beta5.pollMode")}
            <Select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} className={inputCls}>
              <option value="single">{t("beta5.pollSingle")}</option>
              <option value="multi">{t("beta5.pollMulti")}</option>
              <option value="ranked">{t("beta5.pollRanked")}</option>
            </Select>
          </label>
          <label className={labelCls}>{t("beta5.pollCloses")}
            <input type="datetime-local" value={closesAt}
              onChange={(e) => setClosesAt(e.target.value)} className={inputCls} />
          </label>
          <label className="flex min-h-11 items-center gap-2 self-end text-sm">
            <input type="checkbox" checked={anonymous}
              onChange={(e) => setAnonymous(e.target.checked)} className="size-4" />
            {t("beta5.pollAnonymous")}
          </label>
        </div>
        <Button type="submit" className="mt-3 min-h-11 rounded-full font-semibold" disabled={create.isPending}>
          {t("beta5.create")}
        </Button>
      </form>
      </CreateDisclosure>

      {polls.isPending ? <LoadingLine /> : polls.isError ? <ErrorLine />
        : !polls.data?.length ? <EmptyBox>{t("beta5.pollEmpty")}</EmptyBox>
        : (
          <ul className="space-y-3">
            {polls.data.map((poll) => {
              const ballot = ballots[poll.id] ?? poll.myBallot
                .slice()
                .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
                .map((b) => b.optionId);
              return (
                <li key={poll.id} className={panelCls}>
                  <p className="font-semibold">{poll.question}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {poll.mode === "single" ? t("beta5.pollSingle")
                      : poll.mode === "multi" ? t("beta5.pollMulti") : t("beta5.pollRanked")}
                    {" · "}{t("beta5.pollVoters", { count: poll.voterCount })}
                    {poll.anonymous ? ` · ${t("beta5.pollAnonymous")}` : ""}
                    {poll.closed ? ` · ${t("beta5.pollClosed")}` : ""}
                    {poll.author ? ` · ${poll.author.name}` : ""}
                    {" · "}{formatRelativeTime(poll.createdAt, language)}
                  </p>
                  {poll.mode === "ranked" && !poll.closed && (
                    <p className="mt-1 text-xs text-muted-foreground">{t("beta5.pollRankHint")}</p>
                  )}
                  <ul className="mt-3 space-y-2">
                    {poll.options.map((option) => {
                      const rankIndex = ballot.indexOf(option.id);
                      const selected = rankIndex >= 0;
                      return (
                        <li key={option.id}>
                          <button type="button" disabled={poll.closed}
                            aria-pressed={selected}
                            onClick={() => toggleOption(poll.id, poll.mode, option.id)}
                            className={`flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-xl border px-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default ${selected ? "border-primary bg-primary/10 font-semibold text-primary-text" : "border-border bg-card"}`}>
                            {poll.mode === "ranked" && selected && (
                              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                                {rankIndex + 1}
                              </span>
                            )}
                            <span className="min-w-0 flex-1 truncate">{option.label}</span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">
                              {option.percent}% · {poll.mode === "ranked" ? option.score : option.votes}
                            </span>
                          </button>
                          <ProgressBar percent={option.percent} label={option.label} />
                        </li>
                      );
                    })}
                  </ul>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {!poll.closed && (
                      <Button type="button" className="min-h-11 rounded-full font-semibold"
                        disabled={!ballot.length || vote.isPending}
                        onClick={() => vote.mutate({
                          pollId: poll.id,
                          ballot: ballot.map((optionId, i) => ({
                            optionId,
                            rank: poll.mode === "ranked" ? i + 1 : null,
                          })),
                        })}>
                        {t("beta5.pollVote")}
                      </Button>
                    )}
                    {poll.mine && (
                      <Button type="button" variant="ghost" className="min-h-11 text-destructive rounded-full font-semibold"
                        onClick={() => remove.mutate({ pollId: poll.id })}>
                        {t("common.delete")}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
    </div>
  );
}

/* ---------------- Common Map (region only) ---------------- */

export function CommonMap() {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const invalidate = () => void queryClient.invalidateQueries();
  const onError = (error: unknown) => toast.error(tError(error as never));
  const mine = useQuery(trpc.beta5.mapMe.queryOptions());
  const regions = useQuery(trpc.beta5.mapRegions.queryOptions());
  const [region, setRegion] = useState("");
  // Opt-in (A29): never pre-check sharing location; the saved value
  // replaces this once loaded, and Save stays disabled until then so
  // a slow load cannot overwrite an existing opt-in/out choice.
  const [visible, setVisible] = useState(false);
  const [selectedRegion, setSelectedRegion] = useState<string | null>(null);
  useEffect(() => {
    if (!mine.data) return;
    setRegion(mine.data.region ?? "");
    setVisible(mine.data.visible);
  }, [mine.data]);
  const people = useQuery({
    ...trpc.beta5.mapPeople.queryOptions({ region: selectedRegion ?? "" }),
    enabled: Boolean(selectedRegion),
  });
  const save = useMutation(trpc.beta5.mapSave.mutationOptions({
    onSuccess: () => { toast.success(t("beta5.mapSaved")); invalidate(); },
    onError,
  }));
  const maxCount = Math.max(1, ...(regions.data ?? []).map((r) => r.count));

  return (
    <div className="space-y-6">
      <form className={panelCls}
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ region: region.trim() || null, visible });
        }}>
        <h2 className="flex items-center gap-2 text-[17px] leading-6 font-semibold">
          <MapPin className="size-5 text-primary-text" aria-hidden="true" /> {t("beta5.mapRegion")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("beta5.mapPrivacy")}</p>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className={`${labelCls} min-w-0 flex-[1_1_14rem]`}>{t("beta5.mapRegion")}
            <input value={region} onChange={(e) => setRegion(e.target.value)}
              placeholder={t("beta5.mapRegionPlaceholder")} maxLength={80} className={inputCls} />
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={visible}
              onChange={(e) => setVisible(e.target.checked)} className="size-4" />
            {t("beta5.mapVisible")}
          </label>
          <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={save.isPending || mine.isPending}>
            {t("common.save")}
          </Button>
        </div>
      </form>

      <section className={panelCls} aria-label={t("beta5.tabMap")}>
        {regions.isPending ? <LoadingLine /> : regions.isError ? <ErrorLine />
          : !regions.data?.length ? <EmptyBox>{t("beta5.mapEmpty")}</EmptyBox>
          : (
            <ul className="space-y-2">
              {regions.data.map((entry) => (
                <li key={entry.region || "other"}>
                  <button type="button"
                    disabled={!entry.region}
                    aria-pressed={selectedRegion === entry.region}
                    onClick={() => setSelectedRegion(
                      selectedRegion === entry.region ? null : entry.region,
                    )}
                    className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default">
                    <span className="w-40 shrink-0 truncate font-medium">
                      {entry.region || t("beta5.mapOtherRegion")}
                    </span>
                    <span className="h-3 min-w-4 rounded-full bg-primary"
                      style={{ width: `${Math.max(4, (entry.count / maxCount) * 45)}%` }}
                      aria-hidden="true" />
                    <span className="tabular-nums text-muted-foreground">{entry.count}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        {selectedRegion && (
          <div className="mt-4 border-t border-border pt-3">
            <h3 className="text-sm font-semibold">
              {t("beta5.mapPeopleIn", { region: selectedRegion })}
            </h3>
            {people.isPending ? <LoadingLine /> : (
              <ul className="mt-2 space-y-2">
                {(people.data ?? []).map((person) => (
                  <li key={person.id}>
                    <Link to="/users/$userId" params={{ userId: person.id }}
                      className="flex min-h-11 items-center gap-2 rounded-xl focus-visible:outline-2 focus-visible:outline-ring">
                      <UserAvatar name={person.name} image={person.image} size="sm" />
                      <span className="text-sm font-medium">{person.name}</span>
                      {person.username && (
                        <span className="text-sm text-muted-foreground">@{person.username}</span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

/* ---------------- Common Challenges ---------------- */

export function CommonChallenges() {
  const { t, tError, language } = useI18n();
  const queryClient = useQueryClient();
  const invalidate = () => void queryClient.invalidateQueries();
  const onError = (error: unknown) => toast.error(tError(error as never));
  const challenges = useQuery(trpc.beta5.challengesList.queryOptions());
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [unit, setUnit] = useState("");
  const [goalCount, setGoalCount] = useState(7);
  const [endsAt, setEndsAt] = useState("");

  const create = useMutation(trpc.beta5.challengeCreate.mutationOptions({
    onSuccess: () => {
      toast.success(t("beta5.saved"));
      setTitle(""); setDescription(""); setEndsAt("");
      invalidate();
    },
    onError,
  }));
  const join = useMutation(trpc.beta5.challengeJoin.mutationOptions({ onSuccess: invalidate, onError }));
  const checkin = useMutation(trpc.beta5.challengeCheckin.mutationOptions({ onSuccess: invalidate, onError }));
  const remove = useMutation(trpc.beta5.challengeDelete.mutationOptions({ onSuccess: invalidate, onError }));

  const phaseLabel = (phase: string) =>
    phase === "active" ? t("beta5.challengePhaseActive")
      : phase === "upcoming" ? t("beta5.challengePhaseUpcoming")
      : t("beta5.challengePhaseEnded");

  return (
    <div className="space-y-6">
      <CreateDisclosure label={t("beta5.challengeCreate")} panelClassName="mt-3">
      <form className={panelCls}
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({
            title: title.trim(),
            ...(description.trim() ? { description: description.trim() } : {}),
            unit: unit.trim() || "times",
            goalCount,
            endsAt: new Date(endsAt).toISOString(),
          });
        }}>
        <h2 className="flex items-center gap-2 text-[17px] leading-6 font-semibold">
          <Trophy className="size-5 text-primary-text" aria-hidden="true" /> {t("beta5.challengeCreate")}
        </h2>
        <label className={`${labelCls} mt-3`}>{t("beta5.challengeTitleField")}
          <input value={title} onChange={(e) => setTitle(e.target.value)}
            required minLength={3} maxLength={120} className={inputCls} />
        </label>
        <label className={`${labelCls} mt-3`}>{t("beta5.description")}
          <textarea value={description} onChange={(e) => setDescription(e.target.value)}
            rows={2} maxLength={500} className={inputCls} />
        </label>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className={labelCls}>{t("beta5.challengeGoal")}
            <input type="number" min={1} max={10000} value={goalCount}
              onChange={(e) => setGoalCount(Number(e.target.value))} className={inputCls} />
          </label>
          <label className={labelCls}>{t("beta5.challengeUnit")}
            <input value={unit} onChange={(e) => setUnit(e.target.value)}
              maxLength={30} className={inputCls} />
          </label>
          <label className={labelCls}>{t("beta5.challengeEnds")}
            <input type="datetime-local" required value={endsAt}
              onChange={(e) => setEndsAt(e.target.value)} className={inputCls} />
          </label>
        </div>
        <Button type="submit" className="mt-3 min-h-11 rounded-full font-semibold" disabled={create.isPending}>
          {t("beta5.create")}
        </Button>
      </form>
      </CreateDisclosure>

      {challenges.isPending ? <LoadingLine /> : challenges.isError ? <ErrorLine />
        : !challenges.data?.length ? <EmptyBox>{t("beta5.challengeEmpty")}</EmptyBox>
        : (
          <ul className="space-y-3">
            {challenges.data.map((challenge) => (
              <li key={challenge.id} className={panelCls}>
                <p className="font-semibold">{challenge.title}</p>
                {challenge.description && (
                  <p className="mt-0.5 text-sm text-muted-foreground">{challenge.description}</p>
                )}
                <p className="mt-1 text-sm text-muted-foreground">
                  {phaseLabel(challenge.phase)} ·{" "}
                  {t("beta5.challengeParticipants", { count: challenge.participantCount })} ·{" "}
                  {formatDate(challenge.endsAt, language)}
                  {challenge.creator ? ` · ${challenge.creator.name}` : ""}
                </p>
                {challenge.joined && (
                  <>
                    <ProgressBar percent={challenge.percent} label={challenge.title} />
                    <p className="mt-1 text-sm">
                      {t("beta5.challengeProgress", {
                        progress: challenge.myProgress,
                        goal: challenge.goalCount,
                        unit: challenge.unit,
                      })}
                    </p>
                  </>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {challenge.joined ? (
                    <>
                      <Button type="button" className="min-h-11 rounded-full font-semibold"
                        disabled={challenge.phase === "ended" || checkin.isPending}
                        onClick={() => checkin.mutate({ id: challenge.id, delta: 1 })}>
                        {t("beta5.challengeCheckin")}
                      </Button>
                      <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold"
                        onClick={() => join.mutate({ id: challenge.id, joined: false })}>
                        {t("beta5.challengeLeave")}
                      </Button>
                    </>
                  ) : (
                    <Button type="button" className="min-h-11 rounded-full font-semibold"
                      disabled={challenge.phase === "ended"}
                      onClick={() => join.mutate({ id: challenge.id, joined: true })}>
                      {t("beta5.challengeJoin")}
                    </Button>
                  )}
                  {challenge.mine && (
                    <Button type="button" variant="ghost" className="min-h-11 text-destructive rounded-full font-semibold"
                      onClick={() => remove.mutate({ id: challenge.id })}>
                      {t("common.delete")}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
