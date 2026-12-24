import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { MaintenanceNotice } from "@/components/maintenance";
import { formatDate, formatDateOnly } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import {
  ConfirmButton,
  EmptyLine,
  ErrorLine,
  LoadingLine,
  SectionTitle,
  RecordCell,
  TableWrap,
  inputCls,
  labelCls,
  panelCls,
  tdCls,
  thCls,
  useAdminMutationOptions,
} from "./shared";

export function BadgesTab() {
  const { t, formatNumber } = useI18n();
  const options = useAdminMutationOptions("admin.saved");
  const list = useQuery(trpc.admin.listBadges.queryOptions());
  const save = useMutation(trpc.admin.saveBadge.mutationOptions(options));
  const remove = useMutation(trpc.admin.deleteBadge.mutationOptions(options));
  const award = useMutation(trpc.admin.awardBadge.mutationOptions(options));
  const revoke = useMutation(trpc.admin.revokeBadge.mutationOptions(options));

  const [editingId, setEditingId] = useState<string | null>(null);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [icon, setIcon] = useState("");
  const [color, setColor] = useState("");
  const [awardUserId, setAwardUserId] = useState<Record<string, string>>({});

  function resetForm() {
    setEditingId(null);
    setSlug("");
    setName("");
    setDescription("");
    setIcon("");
    setColor("");
  }

  return (
    <div className="space-y-4">
      <form
        className={panelCls}
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(
            {
              id: editingId ?? undefined,
              slug: slug.trim(),
              name: name.trim(),
              description: description.trim() || undefined,
              icon: icon.trim() || undefined,
              color: color.trim() || undefined,
            },
            { onSuccess: resetForm },
          );
        }}
      >
        <SectionTitle>{editingId ? t("common.edit") : t("admin.badgeNew")}</SectionTitle>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className={labelCls}>
            {t("admin.colSlug")}
            <input value={slug} onChange={(e) => setSlug(e.target.value)} required maxLength={41} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("admin.badgeName")}
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("admin.badgeDescription")}
            <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("admin.badgeIcon")}
            <input value={icon} onChange={(e) => setIcon(e.target.value)} maxLength={8} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("admin.badgeColor")}
            <input value={color} onChange={(e) => setColor(e.target.value)} maxLength={32} className={inputCls} />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="submit" size="sm" className="min-h-11 rounded-full font-semibold" disabled={save.isPending}>
            {t("common.save")}
          </Button>
          {editingId && (
            <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={resetForm}>
              {t("common.cancel")}
            </Button>
          )}
        </div>
      </form>

      {list.isPending ? (
        <LoadingLine />
      ) : list.isError || !list.data ? (
        <ErrorLine />
      ) : list.data.length === 0 ? (
        <EmptyLine />
      ) : (
        <TableWrap records>
          <thead role="rowgroup">
            <tr role="row" className="border-b border-border">
              <th scope="col" className={thCls}>{t("common.name")}</th>
              <th scope="col" className={thCls}>{t("admin.colSlug")}</th>
              <th scope="col" className={thCls}>{t("admin.badgeDescription")}</th>
              <th scope="col" className={thCls}>{t("admin.colHolders")}</th>
              <th scope="col" className={thCls}>{t("admin.colActions")}</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {(list.data as unknown as any[]).map((badge: any) => (
              <tr role="row" key={badge.id} className="border-b border-border last:border-0">
                <RecordCell label={t("common.name")} className={tdCls}>
                  <span className="font-semibold">
                    {badge.icon ? `${badge.icon} ` : ""}
                    {badge.name}
                  </span>
                </RecordCell>
                <RecordCell label={t("admin.colSlug")} className={tdCls}>{badge.slug}</RecordCell>
                <RecordCell label={t("admin.badgeDescription")} className={tdCls}>{badge.description ?? "—"}</RecordCell>
                <RecordCell label={t("admin.colHolders")} className={`${tdCls} tabular-nums`}>{formatNumber(badge.holderCount)}</RecordCell>
                <RecordCell label={t("admin.colActions")} className={tdCls}>
                  <span className="flex min-w-0 flex-col gap-2">
                    <input
                      value={awardUserId[badge.id] ?? ""}
                      onChange={(e) => setAwardUserId((prev) => ({ ...prev, [badge.id]: e.target.value }))}
                      placeholder={t("admin.badgeAwardUserId")}
                      aria-label={t("admin.badgeAwardUserId")}
                      className={inputCls}
                    />
                    <span className="flex flex-wrap gap-2">
                      <ConfirmButton
                        label={t("admin.actionAward")}
                        disabled={award.isPending || !(awardUserId[badge.id] ?? "").trim()}
                        onConfirm={() =>
                          award.mutate({ userId: (awardUserId[badge.id] ?? "").trim(), badgeId: badge.id })
                        }
                      />
                      <ConfirmButton
                        label={t("admin.actionRevoke")}
                        disabled={revoke.isPending || !(awardUserId[badge.id] ?? "").trim()}
                        onConfirm={() =>
                          revoke.mutate({ userId: (awardUserId[badge.id] ?? "").trim(), badgeId: badge.id })
                        }
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="min-h-11 rounded-full font-semibold"
                        onClick={() => {
                          setEditingId(badge.id);
                          setSlug(badge.slug);
                          setName(badge.name);
                          setDescription(badge.description ?? "");
                          setIcon(badge.icon ?? "");
                          setColor(badge.color ?? "");
                        }}
                      >
                        {t("common.edit")}
                      </Button>
                      <ConfirmButton
                        label={t("common.delete")}
                        variant="destructive"
                        disabled={remove.isPending}
                        onConfirm={() => remove.mutate({ id: badge.id })}
                      />
                    </span>
                  </span>
                </RecordCell>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
    </div>
  );
}

function levelKey(level: string): MessageKey {
  if (level === "warning") return "admin.levelWarning";
  if (level === "critical") return "admin.levelCritical";
  return "admin.levelInfo";
}

export function AnnouncementsTab() {
  const { t, language } = useI18n();
  const options = useAdminMutationOptions("admin.saved");
  const list = useQuery(trpc.admin.listAnnouncements.queryOptions());
  const save = useMutation(trpc.admin.saveAnnouncement.mutationOptions(options));
  const remove = useMutation(trpc.admin.deleteAnnouncement.mutationOptions(options));

  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [level, setLevel] = useState<"info" | "warning" | "critical">("info");
  const [isActive, setIsActive] = useState(true);
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");

  function resetForm() {
    setEditingId(null);
    setTitle("");
    setBody("");
    setLevel("info");
    setIsActive(true);
    setStartsAt("");
    setEndsAt("");
  }

  return (
    <div className="space-y-4">
      <form
        className={panelCls}
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(
            {
              id: editingId ?? undefined,
              title: title.trim(),
              body: body.trim(),
              level,
              isActive,
              startsAt: startsAt ? new Date(startsAt).toISOString() : null,
              endsAt: endsAt ? new Date(endsAt).toISOString() : null,
            },
            { onSuccess: resetForm },
          );
        }}
      >
        <SectionTitle>{editingId ? t("common.edit") : t("admin.announcementNew")}</SectionTitle>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className={labelCls}>
            {t("admin.announcementTitle")}
            <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={160} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("admin.colLevel")}
            <Select value={level} onChange={(e) => setLevel(e.target.value as typeof level)} className={inputCls}>
              <option value="info">{t("admin.levelInfo")}</option>
              <option value="warning">{t("admin.levelWarning")}</option>
              <option value="critical">{t("admin.levelCritical")}</option>
            </Select>
          </label>
          <label className={`${labelCls} sm:col-span-2`}>
            {t("admin.announcementBody")}
            <textarea value={body} onChange={(e) => setBody(e.target.value)} required maxLength={2000} rows={3} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("admin.announcementStarts")}
            <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("admin.announcementEnds")}
            <input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} className={inputCls} />
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="size-4 accent-primary" />
            {t("admin.colActive")}
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="submit" size="sm" className="min-h-11 rounded-full font-semibold" disabled={save.isPending}>
            {t("common.save")}
          </Button>
          {editingId && (
            <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={resetForm}>
              {t("common.cancel")}
            </Button>
          )}
        </div>
      </form>

      {list.isPending ? (
        <LoadingLine />
      ) : list.isError || !list.data ? (
        <ErrorLine />
      ) : list.data.length === 0 ? (
        <EmptyLine />
      ) : (
        <TableWrap records>
          <thead role="rowgroup">
            <tr role="row" className="border-b border-border">
              <th scope="col" className={thCls}>{t("admin.announcementTitle")}</th>
              <th scope="col" className={thCls}>{t("admin.colLevel")}</th>
              <th scope="col" className={thCls}>{t("admin.colActive")}</th>
              <th scope="col" className={thCls}>{t("admin.colCreated")}</th>
              <th scope="col" className={thCls}>{t("admin.colActions")}</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {(list.data as unknown as any[]).map((item: any) => (
              <tr role="row" key={item.id} className="border-b border-border last:border-0">
                <RecordCell label={t("admin.announcementTitle")} className={`${tdCls} max-w-md`}>
                  <span className="font-semibold">{item.title}</span>
                  <span className="mt-1 line-clamp-2 block text-muted-foreground">{item.body}</span>
                </RecordCell>
                <RecordCell label={t("admin.colLevel")} className={tdCls}>{t(levelKey(item.level))}</RecordCell>
                <RecordCell label={t("admin.colActive")} className={tdCls}>{item.isActive ? t("admin.yes") : t("admin.no")}</RecordCell>
                <RecordCell label={t("admin.colCreated")} className={`${tdCls} tabular-nums`}>{formatDate(item.createdAt, language)}</RecordCell>
                <RecordCell label={t("admin.colActions")} className={tdCls}>
                  <span className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="min-h-11 rounded-full font-semibold"
                      onClick={() => {
                        setEditingId(item.id);
                        setTitle(item.title);
                        setBody(item.body);
                        setLevel(item.level as typeof level);
                        setIsActive(item.isActive);
                        setStartsAt(item.startsAt ? item.startsAt.slice(0, 16) : "");
                        setEndsAt(item.endsAt ? item.endsAt.slice(0, 16) : "");
                      }}
                    >
                      {t("common.edit")}
                    </Button>
                    <ConfirmButton
                      label={t("common.delete")}
                      variant="destructive"
                      disabled={remove.isPending}
                      onConfirm={() => remove.mutate({ id: item.id })}
                    />
                  </span>
                </RecordCell>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
    </div>
  );
}

export function QuestionsTab() {
  const { t, language } = useI18n();
  const options = useAdminMutationOptions("admin.saved");
  const list = useQuery(trpc.admin.listDailyQuestions.queryOptions());
  const save = useMutation(trpc.admin.saveDailyQuestion.mutationOptions(options));
  const remove = useMutation(trpc.admin.deleteDailyQuestion.mutationOptions(options));

  const [editingId, setEditingId] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [date, setDate] = useState("");
  const [isActive, setIsActive] = useState(true);

  function resetForm() {
    setEditingId(null);
    setText("");
    setDate("");
    setIsActive(true);
  }

  return (
    <div className="space-y-4">
      <form
        className={panelCls}
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(
            { id: editingId ?? undefined, text: text.trim(), date, isActive },
            { onSuccess: resetForm },
          );
        }}
      >
        <SectionTitle>{editingId ? t("common.edit") : t("admin.questionNew")}</SectionTitle>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className={labelCls}>
            {t("admin.questionText")}
            <input value={text} onChange={(e) => setText(e.target.value)} required maxLength={500} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("admin.questionDate")}
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className={inputCls} />
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="size-4 accent-primary" />
            {t("admin.colActive")}
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="submit" size="sm" className="min-h-11 rounded-full font-semibold" disabled={save.isPending}>
            {t("common.save")}
          </Button>
          {editingId && (
            <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={resetForm}>
              {t("common.cancel")}
            </Button>
          )}
        </div>
      </form>

      {list.isPending ? (
        <LoadingLine />
      ) : list.isError || !list.data ? (
        <ErrorLine />
      ) : list.data.length === 0 ? (
        <EmptyLine />
      ) : (
        <TableWrap records>
          <thead role="rowgroup">
            <tr role="row" className="border-b border-border">
              <th scope="col" className={thCls}>{t("admin.questionDate")}</th>
              <th scope="col" className={thCls}>{t("admin.questionText")}</th>
              <th scope="col" className={thCls}>{t("admin.colActive")}</th>
              <th scope="col" className={thCls}>{t("admin.colActions")}</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {(list.data as unknown as any[]).map((item: any) => (
              <tr role="row" key={item.id} className="border-b border-border last:border-0">
                <RecordCell label={t("admin.questionDate")} className={`${tdCls} tabular-nums`}>{formatDateOnly(item.scheduledFor.slice(0, 10), language)}</RecordCell>
                <RecordCell label={t("admin.questionText")} className={`${tdCls} max-w-md`}>{item.text}</RecordCell>
                <RecordCell label={t("admin.colActive")} className={tdCls}>{item.isActive ? t("admin.yes") : t("admin.no")}</RecordCell>
                <RecordCell label={t("admin.colActions")} className={tdCls}>
                  <span className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="min-h-11 rounded-full font-semibold"
                      onClick={() => {
                        setEditingId(item.id);
                        setText(item.text);
                        setDate(item.scheduledFor.slice(0, 10));
                        setIsActive(item.isActive);
                      }}
                    >
                      {t("common.edit")}
                    </Button>
                    <ConfirmButton
                      label={t("common.delete")}
                      variant="destructive"
                      disabled={remove.isPending}
                      onConfirm={() => remove.mutate({ id: item.id })}
                    />
                  </span>
                </RecordCell>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
    </div>
  );
}

export function FlagsTab() {
  const { t, language } = useI18n();
  const options = useAdminMutationOptions("admin.saved");
  const list = useQuery(trpc.admin.listFlags.queryOptions());
  const setFlag = useMutation(trpc.admin.setFlag.mutationOptions(options));

  const [key, setKey] = useState("");
  const [description, setDescription] = useState("");
  const [draft, setDraft] = useState<string | null>(null);

  const maintenance = (list.data as unknown as any[] | undefined)?.find((flag: any) => flag.key === "maintenance");
  const savedMessage = typeof maintenance?.value?.message === "string" ? maintenance.value.message : "";
  const maintenanceMessage = draft ?? savedMessage;
  const otherFlags = ((list.data ?? []) as unknown as any[]).filter((flag: any) => flag.key !== "maintenance");

  return (
    <div className="space-y-4">
      <section className={panelCls}>
        <SectionTitle>{t("admin.maintenanceTitle")}</SectionTitle>
        <p className="mt-1 text-sm text-muted-foreground">{t("admin.maintenanceBody")}</p>
        <p className="mt-2 text-sm font-semibold">
          {list.isPending ? t("common.loading") : list.isError ? t("admin.loadError") : maintenance?.enabled ? t("admin.maintenanceOn") : t("admin.maintenanceOff")}
        </p>
        <label className={`${labelCls} mt-3`}>
          {t("admin.maintenanceMessage")}
          <input
            value={maintenanceMessage}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={500}
            className={inputCls}
          />
        </label>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer py-2 font-medium text-primary-text">{t("service.preview")}</summary>
          <MaintenanceNotice message={maintenanceMessage} />
        </details>
        <div className="mt-3 flex flex-wrap gap-3">
          <Button type="button" variant="outline"
            disabled={!maintenance || list.isError || setFlag.isPending || savedMessage === maintenanceMessage.trim()}
            onClick={() => setFlag.mutate({
              key: "maintenance", enabled: maintenance.enabled, message: maintenanceMessage.trim() || null,
            }, { onSuccess: () => setDraft(null) })}>
            {t("common.save")}
          </Button>
          <ConfirmButton
            label={maintenance?.enabled ? t("common.off") : t("common.on")}
            variant={maintenance?.enabled ? "outline" : "destructive"}
            disabled={setFlag.isPending || !maintenance || list.isError}
            onConfirm={() =>
              setFlag.mutate({
                key: "maintenance",
                enabled: !maintenance?.enabled,
                message: maintenanceMessage.trim() || null,
              }, { onSuccess: () => setDraft(null) })
            }
          />
        </div>
      </section>

      <form
        className={panelCls}
        onSubmit={(e) => {
          e.preventDefault();
          setFlag.mutate(
            { key: key.trim(), enabled: false, description: description.trim() || null },
            {
              onSuccess: () => {
                setKey("");
                setDescription("");
              },
            },
          );
        }}
      >
        <SectionTitle>{t("admin.flagNew")}</SectionTitle>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className={labelCls}>
            {t("admin.colKey")}
            <input value={key} onChange={(e) => setKey(e.target.value)} required pattern="(?!maintenance$)[a-z][a-z0-9_\-]{1,60}" maxLength={61} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("admin.flagDescription")}
            <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} className={inputCls} />
          </label>
        </div>
        <div className="mt-3">
          <Button type="submit" size="sm" className="min-h-11 rounded-full font-semibold" disabled={setFlag.isPending}>
            {t("common.save")}
          </Button>
        </div>
      </form>

      {list.isPending ? (
        <LoadingLine />
      ) : list.isError || !list.data ? (
        <ErrorLine />
      ) : otherFlags.length === 0 ? (
        <EmptyLine />
      ) : (
        <TableWrap records>
          <thead role="rowgroup">
            <tr role="row" className="border-b border-border">
              <th scope="col" className={thCls}>{t("admin.colKey")}</th>
              <th scope="col" className={thCls}>{t("admin.flagDescription")}</th>
              <th scope="col" className={thCls}>{t("admin.colEnabled")}</th>
              <th scope="col" className={thCls}>{t("admin.colCreated")}</th>
              <th scope="col" className={thCls}>{t("admin.colActions")}</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {otherFlags.map((flag: any) => (
              <tr role="row" key={flag.key} className="border-b border-border last:border-0">
                <RecordCell label={t("admin.colKey")} className={`${tdCls} font-mono`}>{flag.key}</RecordCell>
                <RecordCell label={t("admin.flagDescription")} className={tdCls}>{flag.description ?? "—"}</RecordCell>
                <RecordCell label={t("admin.colEnabled")} className={tdCls}>{flag.enabled ? t("admin.yes") : t("admin.no")}</RecordCell>
                <RecordCell label={t("admin.colCreated")} className={`${tdCls} tabular-nums`}>{formatDate(flag.updatedAt, language)}</RecordCell>
                <RecordCell label={t("admin.colActions")} className={tdCls}>
                  <ConfirmButton
                    label={flag.enabled ? t("common.off") : t("common.on")}
                    disabled={setFlag.isPending}
                    onConfirm={() => setFlag.mutate({ key: flag.key, enabled: !flag.enabled })}
                  />
                </RecordCell>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
    </div>
  );
}
