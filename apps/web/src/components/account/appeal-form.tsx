import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { inputCls, labelCls, panelCls, useAdminInvalidate } from "@/components/admin/shared";
import { formatDateTime } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

/** Appeal status enum values -> dictionary labels (admin.status*). */
const APPEAL_STATUS_KEYS: Record<string, MessageKey> = {
  open: "admin.statusOpen",
  accepted: "admin.statusAccepted",
  rejected: "admin.statusRejected",
};

export function AppealForm() {
  const { t, tError, language } = useI18n();
  const invalidate = useAdminInvalidate();
  const [kind, setKind] = useState<"suspension" | "warning" | "post_removal" | "other">("suspension");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const mine = useQuery(trpc.admin.myAppeals.queryOptions());
  const create = useMutation(
    trpc.admin.createAppeal.mutationOptions({
      onSuccess: async () => {
        toast.success(t("admin.appealSubmitted"));
        setSubject("");
        setBody("");
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  return (
    <div className="space-y-4">
      <form
        className={panelCls}
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ kind, subject: subject.trim(), body: body.trim() });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelCls}>
            {t("admin.colKind")}
            <Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={inputCls}>
              <option value="suspension">{t("admin.appealKindSuspension")}</option>
              <option value="warning">{t("admin.appealKindWarning")}</option>
              <option value="post_removal">{t("admin.appealKindPostRemoval")}</option>
              <option value="other">{t("admin.appealKindOther")}</option>
            </Select>
          </label>
          <label className={labelCls}>
            {t("admin.appealSubject")}
            <input value={subject} onChange={(e) => setSubject(e.target.value)} required minLength={3} maxLength={160} className={inputCls} />
          </label>
          <label className={`${labelCls} sm:col-span-2`}>
            {t("admin.appealBody")}
            <textarea value={body} onChange={(e) => setBody(e.target.value)} required minLength={10} maxLength={4000} rows={4} className={inputCls} />
          </label>
        </div>
        <Button type="submit" size="sm" className="mt-3 min-h-11 rounded-full font-semibold" disabled={create.isPending}>
          {t("admin.appealSubmit")}
        </Button>
      </form>

      {mine.data && (mine.data as unknown as any[]).length > 0 && (
        <section className={panelCls}>
          <h2 className="text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("admin.myAppeals")}</h2>
          <ul className="mt-3 space-y-3 text-sm">
            {(mine.data as unknown as any[]).map((appeal: any) => (
              <li key={appeal.id} className="border-b border-border pb-3 last:border-0">
                <span className="font-semibold">{appeal.subject}</span>
                <span className="block text-xs text-muted-foreground tabular-nums">
                  {formatDateTime(appeal.createdAt, language)}
                  {" · "}
                  {APPEAL_STATUS_KEYS[appeal.status] ? t(APPEAL_STATUS_KEYS[appeal.status]!) : t("common.unknown")}
                </span>
                {appeal.reviewNote && <span className="mt-1 block text-muted-foreground">{appeal.reviewNote}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
