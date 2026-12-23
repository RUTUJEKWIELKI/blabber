import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { RefreshCw, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import { authClient } from "@/lib/auth-client";
import { trpc } from "@/utils/trpc";
import { getServerOrigin } from "@/lib/server-url";
import { useI18n } from "@/lib/i18n";
import { maintenanceKey, readMaintenance } from "@/lib/maintenance";

export function MaintenanceNotice({ message }: { message: string }) {
  const { t } = useI18n();
  return (
    <section role="status" className="rounded-panel border border-border bg-card p-6 text-center shadow-(--shadow-card)">
      <Wrench className="mx-auto mb-4 size-10 rounded-xl bg-accent p-2 text-primary-text" aria-hidden="true" />
      <h2 className="v3-title">{t("admin.maintenanceTitle")}</h2>
      <p className="mt-3 text-sm leading-6 whitespace-pre-wrap wrap-anywhere text-muted-foreground">
        {message.trim() || t("service.pause")}
      </p>
    </section>
  );
}

function StaffAccess() {
  const { t } = useI18n();
  const { data: session } = authClient.useSession();
  const me = useQuery({ ...trpc.admin.me.queryOptions(), enabled: !!session, retry: false });
  if (!session || !me.data?.isStaff) return null;
  return <Link to="/admin" className="self-center py-2 text-sm text-primary-text hover:underline">{t("admin.title")}</Link>;
}

export function MaintenanceGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const path = useLocation({ select: location => location.pathname });
  const exempt = ["/admin", "/login", "/register", "/forgot-password", "/reset-password", "/verify-email", "/terms", "/privacy", "/community-guidelines", "/cookies", "/compare"].includes(path.replace(/\/$/, "") || "/");
  const status = useQuery({
    queryKey: maintenanceKey,
    // Public, read-only and unlike /health subject to the maintenance hook.
    queryFn: async ({ signal }) => {
      const response = await fetch(`${getServerOrigin()}/trpc/beta.config`, { signal, cache: "no-store" });
      const notice = await readMaintenance(response);
      if (notice) return notice;
      if (!response.ok || !(await response.json()).result) throw new Error("Status unavailable");
      return null;
    },
    enabled: !exempt,
    staleTime: 0,
    retry: false,
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
  });

  if (exempt || !status.data) return children;
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-4 p-5">
      <MaintenanceNotice message={status.data.message} />
      <button type="button" disabled={status.isFetching} onClick={() => void status.refetch()}
        className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 self-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground">
        <RefreshCw className="size-4" aria-hidden="true" />
        {t("common.tryAgain")}
      </button>
      <StaffAccess />
    </main>
  );
}
