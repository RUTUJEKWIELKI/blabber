import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Target } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  EmptyBox,
  ErrorLine,
  LoadingLine,
  inputCls,
  labelCls,
  panelCls,
  useInterestName,
  useInvalidate,
} from "@/components/extras/shared";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

/** Common goals: create, browse, join/leave (Common Ground 2.0). */
export function GoalsSection() {
  const { t, tError, language } = useI18n();
  const interestName = useInterestName();
  const invalidate = useInvalidate();
  const [mineOnly, setMineOnly] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [interestSlug, setInterestSlug] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const catalog = useQuery(trpc.unique.interestCatalog2.queryOptions());
  const goals = useQuery(trpc.unique.listGoals.queryOptions({ mineOnly }));

  const onError = (error: unknown) => toast.error(tError(error as never));
  const create = useMutation(
    trpc.unique.createGoal.mutationOptions({
      onSuccess: async () => {
        setTitle("");
        setDescription("");
        setTargetDate("");
        toast.success(t("unique.goalCreated"));
        await invalidate();
      },
      onError,
    }),
  );
  const join = useMutation(
    trpc.unique.joinGoal.mutationOptions({ onSuccess: () => void invalidate(), onError }),
  );
  const leave = useMutation(
    trpc.unique.leaveGoal.mutationOptions({ onSuccess: () => void invalidate(), onError }),
  );
  const remove = useMutation(
    trpc.unique.deleteGoal.mutationOptions({ onSuccess: () => void invalidate(), onError }),
  );

  return (
    <section aria-label={t("unique.goalsTitle")}>
      <h2 className="mt-8 flex items-center gap-2 text-[17px] leading-6 font-semibold">
        <Target className="size-5 text-primary-text" aria-hidden="true" />
        {t("unique.goalsTitle")}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("unique.goalsBody")}</p>

      <div className="mt-3 flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={mineOnly ? "default" : "outline"}
          className="min-h-11 rounded-full font-semibold"
          aria-pressed={mineOnly}
          onClick={() => setMineOnly((v) => !v)}
        >
          {t("unique.goalMineOnly")}
        </Button>
      </div>

      {goals.isPending ? (
        <LoadingLine />
      ) : goals.isError ? (
        <div className="mt-3">
          <ErrorLine />
        </div>
      ) : !goals.data?.length ? (
        <div className="mt-3">
          <EmptyBox>{t("unique.goalEmpty")}</EmptyBox>
        </div>
      ) : (
        <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
          {goals.data.map((goal) => (
            <li key={goal.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{goal.title}</span>
                {goal.description && (
                  <span className="block text-sm text-muted-foreground">{goal.description}</span>
                )}
                <span className="block text-xs text-muted-foreground">
                  {t("unique.goalMembers", { count: goal.memberCount })}
                  {goal.interestSlug && <> · {interestName(goal.interestSlug)}</>}
                  {goal.targetDate && (
                    <> · {formatDate(goal.targetDate, language, { day: "numeric", month: "long", year: "numeric" })}</>
                  )}
                  {goal.creator && <> · {goal.creator.name}</>}
                </span>
              </span>
              {goal.joined ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-11 rounded-full font-semibold"
                  disabled={leave.isPending}
                  onClick={() => leave.mutate({ goalId: goal.id })}
                >
                  {t("unique.goalLeave")}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  className="min-h-11 rounded-full font-semibold"
                  disabled={join.isPending}
                  onClick={() => join.mutate({ goalId: goal.id })}
                >
                  {t("unique.goalJoin")}
                </Button>
              )}
              {goal.isCreator && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="min-h-11 text-destructive rounded-full font-semibold"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate({ goalId: goal.id })}
                >
                  {t("unique.goalDelete")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <form
        className={`${panelCls} mt-4 space-y-3`}
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({
            title: title.trim(),
            description: description.trim() || undefined,
            interestSlug: interestSlug || undefined,
            targetDate: targetDate ? new Date(`${targetDate}T12:00:00`).toISOString() : undefined,
            isPublic: true,
          });
        }}
      >
        <h3 className="text-base font-semibold">{t("unique.goalCreate")}</h3>
        <label className={labelCls}>
          {t("unique.goalTitleLabel")}
          <input value={title} maxLength={120} required onChange={(e) => setTitle(e.target.value)} className={inputCls} />
        </label>
        <label className={labelCls}>
          {t("unique.goalDescLabel")}
          <textarea value={description} maxLength={600} rows={2} onChange={(e) => setDescription(e.target.value)} className={`${inputCls} py-2`} />
        </label>
        <div className="flex flex-wrap gap-3">
          <label className={`${labelCls} min-w-44 flex-1`}>
            {t("unique.goalInterestLabel")}
            <Select value={interestSlug} onChange={(e) => setInterestSlug(e.target.value)} className={inputCls}>
              <option value="">{t("unique.goalNoInterest")}</option>
              {(catalog.data?.all ?? []).map((slug) => (
                <option key={slug} value={slug}>
                  {interestName(slug)}
                </option>
              ))}
            </Select>
          </label>
          <label className={`${labelCls} min-w-44 flex-1`}>
            {t("unique.goalTargetLabel")}
            <input type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} className={inputCls} />
          </label>
        </div>
        <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={create.isPending || title.trim().length < 3}>
          {t("unique.goalCreateBtn")}
        </Button>
      </form>
    </section>
  );
}
