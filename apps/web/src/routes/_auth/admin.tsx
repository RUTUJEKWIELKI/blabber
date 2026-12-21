import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Activity, ArrowLeft, Award, ChartColumn, CircleHelp, FileText, Flag, Gamepad2, History, LayoutDashboard, Megaphone, MessagesSquare, Scale, Search, ShieldCheck, Siren, Users, Wrench } from "lucide-react";
import { z } from "zod";
import { optionalStringParam } from "@/lib/search-params";
import { useState } from "react";
import { toast } from "sonner";

import { AppealsTab, CommunitiesTab, PostsTab, ReportsTab } from "@/components/admin/content-tabs";
import { CommunityGameQueue } from "@/components/admin/community-game-queue";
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
  validateSearch: z.object({ tab: optionalStringParam(32) }),
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.admin") }] }),
});

type TabId =
  | "dashboard" | "users" | "posts" | "communities" | "games" | "reports" | "appeals"
  | "badges" | "announcements" | "questions" | "flags" | "errors" | "audit" | "beta" | "monitoring";

const TABS: Array<{ id: TabId; label: MessageKey; permission: string }> = [
  { id: "dashboard", label: "admin.tabDashboard", permission: "dashboard.view" },
  { id: "users", label: "admin.tabUsers", permission: "users.view" },
  { id: "posts", label: "admin.tabPosts", permission: "posts.moderate" },
  { id: "communities", label: "admin.tabCommunities", permission: "communities.moderate" },
  { id: "games", label: "nav.play", permission: "communities.moderate" },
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

const icons = {
  dashboard: LayoutDashboard, users: Users, posts: FileText, communities: MessagesSquare, games: Gamepad2,
  reports: Flag, appeals: Scale, badges: Award, announcements: Megaphone, questions: CircleHelp,
  flags: Wrench, errors: Siren, audit: History, beta: ChartColumn, monitoring: Activity,
};

const groups: { label: MessageKey; tabs: TabId[] }[] = [
  { label: "service.moderation", tabs: ["reports", "appeals", "users", "posts", "communities", "games"] },
  { label: "service.manage", tabs: ["announcements", "questions", "badges", "beta"] },
  { label: "service.system", tabs: ["monitoring", "flags", "errors", "audit"] },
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

function AdminPage() {
  const { t, language } = useI18n();
  const me = useQuery(trpc.admin.me.queryOptions());
  const { tab: requested } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [filter, setFilter] = useState("");
  const allowed = TABS.filter(item => hasPermission(me.data?.permissions ?? [], item.permission));
  const active = allowed.find(item => item.id === requested) ?? allowed[0];
  const tab = active?.id;
  const matches = allowed.filter(item =>
    (t(item.label) + (item.id === "flags" ? " " + t("admin.maintenanceTitle") : ""))
      .toLocaleLowerCase(language).includes(filter.trim().toLocaleLowerCase(language)),
  );
  function navItem(item: typeof TABS[number]) {
    const Icon = icons[item.id];
    return (
      <Link key={item.id} to="/admin" search={{ tab: item.id }}
        onClick={() => setFilter("")}
        className={`flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium hover:bg-muted ${tab === item.id ? "bg-accent text-primary-text font-semibold" : "text-muted-foreground"}`}
        activeOptions={{ exact: true, includeSearch: true }}>
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        {t(item.label)}
      </Link>
    );
  }

  return (
    <main className="admin-console">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2.5 sm:px-6 sm:py-3">
        <h1 className="flex min-w-0 items-center gap-2.5 text-lg leading-tight font-bold tracking-tight">
          <ShieldCheck className="size-9 shrink-0 rounded-control bg-accent p-2 text-primary-text" aria-hidden="true" />
          <span className="min-w-0 wrap-anywhere">{t("admin.title")}</span>
        </h1>
        <Link to="/home" className="flex min-h-11 items-center gap-2 rounded-control px-2.5 text-sm font-medium text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
          <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
          {t("nav.homeShort")}
        </Link>
      </header>
      <section className={me.data?.isStaff ? "admin-workspace" : "mx-auto max-w-3xl p-5"}>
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
            <nav aria-label={t("admin.title")} className="min-w-0 border-border bg-card p-3 lg:border-r">
              <Select className="w-full lg:hidden" aria-label={t("admin.title")} value={tab}
                onChange={event => void navigate({ search: { tab: event.target.value } })}>
                {allowed.map(item => <option key={item.id} value={item.id}>{t(item.label)}</option>)}
              </Select>
              <section className="hidden lg:block">
                <label className="mb-3 flex min-h-11 items-center gap-2 rounded-control bg-muted px-3 focus-within:ring-2 focus-within:ring-ring">
                  <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <input type="search" className="w-full min-w-0 bg-transparent text-sm outline-none"
                    placeholder={t("service.find")} aria-label={t("service.find")} value={filter}
                    onChange={event => setFilter(event.target.value)} />
                </label>
                {matches.filter(item => item.id === "dashboard").map(navItem)}
                {groups.map(group => {
                  const entries = group.tabs.flatMap(id => matches.filter(item => item.id === id));
                  return entries.length ? (
                    <section key={group.label}>
                      <h2 className="mt-4 mb-1 px-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t(group.label)}</h2>
                      {entries.map(navItem)}
                    </section>
                  ) : null;
                })}
                {matches.length === 0 && <p role="status" className="p-3 text-sm text-muted-foreground">{t("admin.empty")}</p>}
              </section>
            </nav>
            <section key={tab} className="admin-body min-w-0 p-4 sm:p-6">
              <h2 className="mb-4 text-xl font-semibold">{active && t(active.label)}</h2>
              {tab === "dashboard" && <DashboardTab permissions={me.data.permissions} />}
              {tab === "users" && <UsersTab permissions={me.data.permissions} />}
              {tab === "posts" && <PostsTab />}
              {tab === "communities" && <CommunitiesTab />}
              {tab === "games" && <CommunityGameQueue viewerId={me.data.id} />}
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
            </section>
          </>
        )}
      </section>
    </main>
  );
}
