import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { AppealsTab, CommunitiesTab, PostsTab, ReportsTab } from "@/components/admin/content-tabs";
import { DashboardTab } from "@/components/admin/dashboard-tab";
import { AnnouncementsTab, BadgesTab, FlagsTab, QuestionsTab } from "@/components/admin/manage-tabs";
import {
  ErrorLine,
  LoadingLine,
  hasPermission,
  inputCls,
  labelCls,
  panelCls,
  useAdminInvalidate,
} from "@/components/admin/shared";
import { AuditTab, ErrorsTab } from "@/components/admin/system-tabs";
import { UsersTab } from "@/components/admin/users-tab";
import { AdminMonitoringTab } from "@/components/admin-monitoring";
import { AdminBetaTab } from "@/components/beta7/admin-beta-tab";
import { formatDateTime } from "@/lib/format";
import { translate, useI18n, type MessageKey } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/admin")({
  component: AdminPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.admin") }] }),
});

type TabId =
  | "dashboard" | "users" | "posts" | "communities" | "reports" | "appeals"
  | "badges" | "announcements" | "questions" | "flags" | "errors" | "audit" | "beta" | "monitoring";

const TABS: Array<{ id: TabId; label: MessageKey; permission: string }> = [
  { id: "dashboard", label: "admin.tabDashboard", permission: "dashboard.view" },
  { id: "users", label: "admin.tabUsers", permission: "users.view" },
  { id: "posts", label: "admin.tabPosts", permission: "posts.moderate" },
  { id: "communities", label: "admin.tabCommunities", permission: "communities.moderate" },
  { id: "reports", label: "admin.tabReports", permission: "reports.review" },
  { id: "appeals", label: "admin.tabAppeals", permission: "appeals.review" },
  { id: "badges", label: "admin.tabBadges", permission: "badges.manage" },
  { id: "announcements", label: "admin.tabAnnouncements", permission: "announcements.manage" },
  { id: "questions", label: "admin.tabQuestions", permission: "questions.manage" },
  { id: "flags", label: "admin.tabFlags", permission: "flags.manage" },
  { id: "errors", label: "admin.tabErrors", permission: "errors.view" },
  { id: "audit", label: "admin.tabAudit", permission: "audit.view" },
  // Beta management is admin-only server-side; flags.manage is admin-only too.
  { id: "beta", label: "beta7.adminTab", permission: "flags.manage" },
  // Monitoring is admin-only server-side ("system.view" is admin-only).
  { id: "monitoring", label: "monitoring.tab", permission: "system.view" },
];

/** Appeal status enum values -> dictionary labels (admin.status*). */
const APPEAL_STATUS_KEYS: Record<string, MessageKey> = {
  open: "admin.statusOpen",
  accepted: "admin.statusAccepted",
  rejected: "admin.statusRejected",
};

function AppealForm() {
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
                  {APPEAL_STATUS_KEYS[appeal.status] ? t(APPEAL_STATUS_KEYS[appeal.status]!) : appeal.status}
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

function AdminPage() {
  const { t, language } = useI18n();
  const me = useQuery(trpc.admin.me.queryOptions());
  const [tab, setTab] = useState<TabId>("dashboard");

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <header className="sticky top-0 z-(--layer-sticky) -mx-1 bg-background/90 px-1 py-3 backdrop-blur-sm flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[21px] leading-7 font-[650] tracking-[-0.01em]">{t("admin.title")}</h1>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">{t("admin.subtitle")}</p>
        </div>
        <Link
          to="/home"
          className="inline-flex min-h-11 items-center rounded-xl border border-border px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("nav.homeShort")}
        </Link>
      </header>

      <div className="mt-6">
        {me.isPending ? (
          <LoadingLine />
        ) : me.isError || !me.data ? (
          <ErrorLine />
        ) : !me.data.isStaff ? (
          <div className="space-y-4">
            <section className={panelCls} role="alert">
              <h2 className="text-xl font-semibold tracking-tight">
                {me.data.suspended ? t("admin.suspendedTitle") : t("admin.deniedTitle")}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {me.data.suspended && me.data.suspendedUntil
                  ? t("admin.suspendedUntil", { date: formatDateTime(me.data.suspendedUntil, language) })
                  : t("admin.deniedBody")}
              </p>
              {me.data.suspensionReason && (
                <p className="mt-2 text-sm text-destructive">{me.data.suspensionReason}</p>
              )}
            </section>
            <AppealForm />
          </div>
        ) : (
          <>
            <nav aria-label={t("admin.title")} className="flex flex-wrap gap-1 border-b border-border pb-3">
              {TABS.filter((item) => hasPermission(me.data.permissions, item.permission)).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-current={tab === item.id ? "page" : undefined}
                  onClick={() => setTab(item.id)}
                  className={
                    tab === item.id
                      ? "inline-flex min-h-11 items-center rounded-full bg-primary px-3 text-sm font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      : "inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  }
                >
                  {t(item.label)}
                </button>
              ))}
            </nav>
            <div className="mt-5">
              {tab === "dashboard" && <DashboardTab permissions={me.data.permissions} />}
              {tab === "users" && <UsersTab permissions={me.data.permissions} />}
              {tab === "posts" && <PostsTab />}
              {tab === "communities" && <CommunitiesTab />}
              {tab === "reports" && <ReportsTab />}
              {tab === "appeals" && <AppealsTab permissions={me.data.permissions} />}
              {tab === "badges" && <BadgesTab />}
              {tab === "announcements" && <AnnouncementsTab />}
              {tab === "questions" && <QuestionsTab />}
              {tab === "flags" && <FlagsTab />}
              {tab === "errors" && <ErrorsTab />}
              {tab === "audit" && <AuditTab />}
              {tab === "beta" && <AdminBetaTab />}
              {tab === "monitoring" && <AdminMonitoringTab />}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
