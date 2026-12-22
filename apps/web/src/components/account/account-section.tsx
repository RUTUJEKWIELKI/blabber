import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, KeyRound, MailCheck, MonitorSmartphone, ShieldAlert, Users } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { GroupInvitePreference } from "@/components/group-invite-preference";
import { SettingsChoiceRow } from "@/components/settings-choice-row";
import { authClient, leaveViewerSession } from "@/lib/auth-client";
import { formatDate, formatDateTime, formatDeviceName } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { qrSvg } from "@/lib/qr";
import { requestStepUp } from "@/lib/step-up";
import { trpc, trpcClient } from "@/utils/trpc";

/**
 * Account security & privacy center (Etap 5, docs/account.md), rendered
 * as one more section on the settings page. Auth mechanics go through
 * better-auth's client (verification mail, TOTP 2FA, multi-session);
 * app-side state goes through trpc.account.
 */

const SAVED_ACCOUNTS_KEY = "incommon.savedAccounts";
const inputCls =
  "mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 focus-visible:outline-none";

type SavedAccount = { id: string; email: string; name: string; username: string | null };

function readSavedAccounts(): SavedAccount[] {
  try {
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((a) => a && a.id && a.email) : [];
  } catch {
    return [];
  }
}

function Block({ title, body, icon, children }: { title: string; body?: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="border-t border-border py-5 first:border-t-0 first:pt-0 last:pb-0">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        {icon}
        {title}
      </h3>
      {body && <p className="mt-1 text-sm leading-6 text-muted-foreground">{body}</p>}
      <div className="mt-3">{children}</div>
    </div>
  );
}

export function AccountSecuritySection({ user }: { user: any }) {
  const { t, tError, language } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const status = useQuery(trpc.account.status.queryOptions());
  const providers = useQuery(trpc.account.providers.queryOptions());
  const sessions = useQuery(trpc.account.sessions.queryOptions());
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [totpUri, setTotpUri] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [totpCode, setTotpCode] = useState("");
  const [deviceSessions, setDeviceSessions] = useState<any[] | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState("");

  const invalidate = () => queryClient.invalidateQueries();
  const data = status.data;
  const enrollment = status.isError ? undefined : data?.twoFactorEnabled;

  // Remember this account locally (no credentials) for the switcher.
  useEffect(() => {
    if (!user?.id || !user?.email) return;
    const saved = readSavedAccounts().filter((account) => account.id !== user.id);
    saved.unshift({ id: user.id, email: user.email, name: user.name ?? "", username: user.username ?? null });
    try {
      localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(saved.slice(0, 5)));
    } catch {
      // storage unavailable; switcher still works via device sessions
    }
  }, [user?.id, user?.email, user?.name, user?.username]);

  const qr = useMemo(
    () => (totpUri ? qrSvg(totpUri, t("account.twoFactorTitle")) : null),
    [totpUri, t],
  );

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(tError(error));
    } finally {
      setBusy(false);
    }
  }

  const setVisibility = useMutation(
    trpc.account.setFieldVisibility.mutationOptions({
      onSuccess: async () => {
        toast.success(t("account.saved"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const updatePrivacy = useMutation(
    trpc.account.updatePrivacy.mutationOptions({
      onSuccess: async () => {
        toast.success(t("account.saved"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const revokeSession = useMutation(
    trpc.account.revokeSession.mutationOptions({
      onSuccess: async () => {
        toast.success(t("account.revoked"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const markSeen = useMutation(
    trpc.account.markLoginEventsSeen.mutationOptions({ onSuccess: () => invalidate() }),
  );
  const cancelDeletion = useMutation(
    trpc.account.cancelDeletion.mutationOptions({
      onSuccess: async () => {
        toast.success(t("account.deletionCancelled"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  const visibilityOptions = [
    { value: "everyone" as const, label: t("account.visEveryone") },
    { value: "followers" as const, label: t("account.visFollowers") },
    { value: "onlyMe" as const, label: t("account.visOnlyMe") },
  ];
  const audienceOptions = [
    { value: "everyone" as const, label: t("account.audEveryone") },
    { value: "following" as const, label: t("account.audFollowing") },
    { value: "nobody" as const, label: t("account.audNobody") },
  ];
  const fields: Array<{ field: "email" | "birthday" | "location" | "website" | "followers"; labelKey: MessageKey; fallback: string }> = [
    { field: "email", labelKey: "account.fieldEmail", fallback: "onlyMe" },
    { field: "birthday", labelKey: "account.fieldBirthday", fallback: "everyone" },
    { field: "location", labelKey: "account.fieldLocation", fallback: "everyone" },
    { field: "website", labelKey: "account.fieldWebsite", fallback: "everyone" },
    { field: "followers", labelKey: "account.fieldFollowers", fallback: "everyone" },
  ];

  return (
    <section aria-label={t("account.title")} className="mt-6 rounded-2xl border border-border bg-card shadow-(--shadow-card) p-5 sm:p-6">
      <h2 id="settings-account-security" tabIndex={-1} className="text-xl font-semibold">{t("account.title")}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("account.body")}</p>
      <div className="mt-4">
        {data?.migrationPending && (
          <p role="status" className="mb-4 rounded-xl border border-border bg-muted px-4 py-3 text-sm text-muted-foreground">
            {t("account.migrationPending")}
          </p>
        )}
        {data && data.unseenNewDeviceLogins > 0 && (
          <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            <span className="flex items-center gap-2">
              <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
              {t("account.newDeviceAlert")}
            </span>
            <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => markSeen.mutate()}>
              {t("account.markSeen")}
            </Button>
          </div>
        )}

        <Block title={t("account.emailTitle")} icon={<MailCheck className="size-4 text-primary-text" aria-hidden="true" />}>
          <p className="text-sm">
            <span className="font-medium">{data?.email ?? user?.email}</span>{" "}
            <span className="text-muted-foreground">
              {data?.emailVerified ? t("account.emailVerified") : t("account.emailUnverified")}
            </span>
          </p>
          {data && !data.emailVerified && (
            <>
              <p className="mt-1 text-sm text-muted-foreground">{t("account.emailUnverifiedBody")}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-2 min-h-11 rounded-full font-semibold"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const result: any = await (authClient as any).sendVerificationEmail({
                      email: data.email,
                      callbackURL: `${window.location.origin}/settings`,
                    });
                    if (result?.error) throw new Error(result.error.message);
                    toast.success(t("account.verificationSent"));
                  })
                }
              >
                {t("account.resendVerification")}
              </Button>
            </>
          )}
          {providers.data && !providers.data.smtpConfigured && (
            <p className="mt-2 text-sm text-muted-foreground">{t("account.smtpOff")}</p>
          )}
        </Block>

        <Block title={t("account.twoFactorTitle")} body={t("account.twoFactorBody")} icon={<KeyRound className="size-4 text-primary-text" aria-hidden="true" />}>
          <p className="text-sm text-muted-foreground">
            {typeof enrollment === "boolean" ? t(enrollment ? "common.on" : "common.off")
              : status.isPending ? t("common.loading") : t("settings.couldNotLoadSafety")}
          </p>
          {status.isError && (
            <button type="button" className="min-h-11 underline" onClick={() => void status.refetch()}>
              {t("common.tryAgain")}
            </button>
          )}
          <label className="mt-3 block max-w-sm text-sm font-medium">
            {t("account.twoFactorPassword")}
            <input
              type="password"
              autoComplete="current-password"
              disabled={typeof enrollment !== "boolean"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={inputCls}
            />
          </label>
          {enrollment === false && !totpUri && (
            <Button
              type="button"
              size="sm"
              className="mt-3 min-h-11 rounded-full font-semibold"
              disabled={busy || !password}
              onClick={() =>
                void run(async () => {
                  const result: any = await (authClient as any).twoFactor.enable({ password });
                  if (result?.error) throw new Error(result.error.message);
                  setTotpUri(result.data.totpURI);
                  setBackupCodes(result.data.backupCodes ?? []);
                })
              }
            >
              {t("account.enableTwoFactor")}
            </Button>
          )}
          {totpUri && (
            <div className="mt-3 space-y-3">
              <p className="text-sm text-muted-foreground">{t("account.scanQr")}</p>
              {qr && (
                <div
                  className="w-44 rounded-xl bg-white p-3 text-black"
                  dangerouslySetInnerHTML={{ __html: qr }}
                />
              )}
              <label className="block max-w-sm text-sm font-medium">
                {t("account.twoFactorCode")}
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={totpCode}
                  onChange={(event) => setTotpCode(event.target.value)}
                  className={inputCls}
                />
              </label>
              <Button
                type="button"
                size="sm"
                className="min-h-11 rounded-full font-semibold"
                disabled={busy || totpCode.trim().length < 6}
                onClick={() =>
                  void run(async () => {
                    const result: any = await (authClient as any).twoFactor.verifyTotp({ code: totpCode.trim() });
                    if (result?.error) throw new Error(result.error.message);
                    toast.success(t("account.twoFactorEnabledToast"));
                    setTotpUri(null);
                    setPassword("");
                    setTotpCode("");
                    await invalidate();
                  })
                }
              >
                {t("account.verifyAndEnable")}
              </Button>
            </div>
          )}
          {backupCodes.length > 0 && (
            <div className="mt-4 rounded-xl border border-border bg-muted p-4">
              <h4 className="text-sm font-semibold">{t("account.backupCodesTitle")}</h4>
              <p className="mt-1 text-sm text-muted-foreground">{t("account.backupCodesBody")}</p>
              <ul className="mt-2 grid grid-cols-2 gap-1 font-mono text-sm sm:grid-cols-3">
                {backupCodes.map((code) => (
                  <li key={code}>{code}</li>
                ))}
              </ul>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-3 min-h-11 rounded-full font-semibold"
                onClick={() => {
                  // Clipboard can reject (permission, insecure
                  // context); backup codes are shown only once, so
                  // a silent failure here loses them.
                  void navigator.clipboard
                    .writeText(backupCodes.join("\n"))
                    .then(() => toast.success(t("account.copied")))
                    .catch(() => toast.error(t("account.copyFailed")));
                }}
              >
                {t("account.copyBackupCodes")}
              </Button>
            </div>
          )}
          {enrollment === true && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-3 min-h-11 rounded-full font-semibold"
              disabled={busy || !password}
              onClick={() =>
                void run(async () => {
                  const result: any = await (authClient as any).twoFactor.disable({ password });
                  if (result?.error) throw new Error(result.error.message);
                  toast.success(t("account.twoFactorDisabledToast"));
                  setPassword("");
                  setBackupCodes([]);
                  await invalidate();
                })
              }
            >
              {t("account.disableTwoFactor")}
            </Button>
          )}
        </Block>

        {/* Passkeys live in their own section below (PasskeySection);
            a stale "not available on this server" block used to sit
            here next to a working Add form. */}

        <Block title={t("account.sessionsTitle")} body={t("account.sessionsBody")} icon={<MonitorSmartphone className="size-4 text-primary-text" aria-hidden="true" />}>
          <ul className="divide-y divide-border">
            {((sessions.data ?? []) as any[]).map((session: any) => (
              <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span>
                  <span className="font-medium">{formatDeviceName(session.userAgent, language)}</span>
                  {session.current && <span className="ml-2 text-muted-foreground">{t("account.currentSession")}</span>}
                  <span className="block text-muted-foreground">
                    {formatDateTime(session.createdAt, language)}
                  </span>
                </span>
                {!session.current && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-11 rounded-full font-semibold"
                    disabled={revokeSession.isPending}
                    onClick={() => revokeSession.mutate({ id: session.id })}
                  >
                    {t("account.revoke")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {data && data.loginEvents.length > 0 && (
            <>
              <h4 className="mt-4 text-sm font-semibold">{t("account.loginEventsTitle")}</h4>
              <ul className="mt-1 divide-y divide-border">
                {data.loginEvents.slice(0, 8).map((event: any) => (
                  <li key={event.id} className="py-2 text-sm">
                    <span className="font-medium">{formatDeviceName(event.userAgent, language)}</span>
                    {event.isNewDevice && <span className="ml-2 text-destructive">{t("account.newDevice")}</span>}
                    <span className="block text-muted-foreground">
                      {formatDateTime(event.createdAt, language)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Block>

        <Block title={t("account.multiTitle")} body={t("account.multiBody")} icon={<Users className="size-4 text-primary-text" aria-hidden="true" />}>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-11 rounded-full font-semibold"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const result: any = await (authClient as any).multiSession.listDeviceSessions();
                  if (result?.error) throw new Error(result.error.message);
                  setDeviceSessions(result?.data ?? []);
                })
              }
            >
              {t("account.multiTitle")}
            </Button>
            <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" render={<Link to="/login" search={{ returnTo: undefined }} />}>
              {t("account.addAccount")}
            </Button>
          </div>
          {deviceSessions && (
            <ul className="mt-2 divide-y divide-border">
              {deviceSessions.map((entry: any) => (
                <li key={entry.session.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <span>
                    <span className="font-medium">{entry.user.name}</span>
                    <span className="block text-muted-foreground">{entry.user.email}</span>
                  </span>
                  {entry.user.id !== user?.id && (
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-11 rounded-full font-semibold"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const result: any = await (authClient as any).multiSession.setActive({
                            sessionToken: entry.session.token,
                          });
                          if (result?.error) throw new Error(result.error.message);
                          leaveViewerSession();
                          window.location.assign("/home");
                        })
                      }
                    >
                      {t("account.switchAccount")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Block>

        <Block title={t("account.privacyTitle")} body={t("account.privacyBody")}>
          {!data && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("common.loading")}
            </p>
          )}
          {data && (
            <>
          {user?.id && <GroupInvitePreference key={user.id} viewerId={user.id} />}
          {fields.map(({ field, labelKey, fallback }) => (
            <SettingsChoiceRow
              key={field}
              label={t(labelKey)}
              value={(data?.fieldVisibility[field] ?? fallback) as "everyone" | "followers" | "onlyMe"}
              options={visibilityOptions}
              disabled={!data || setVisibility.isPending}
              onChange={(visibility) => setVisibility.mutate({ field, visibility })}
            />
          ))}
          <SettingsChoiceRow
            label={t("account.privateAccount")}
            value={data?.privacy.isPrivate ? "on" : "off"}
            options={[
              { value: "on", label: t("common.on") },
              { value: "off", label: t("common.off") },
            ]}
            disabled={!data || updatePrivacy.isPending}
            onChange={(value) => updatePrivacy.mutate({ isPrivate: value === "on" })}
          />
          <SettingsChoiceRow
            label={t("account.chatWhoCanMessage")}
            value={(data?.privacy.chatWhoCanMessage ?? "everyone") as "everyone" | "following" | "nobody"}
            options={audienceOptions}
            disabled={!data || updatePrivacy.isPending}
            onChange={(chatWhoCanMessage) => updatePrivacy.mutate({ chatWhoCanMessage })}
          />
          <SettingsChoiceRow
            label={t("account.chatWhoCanCall")}
            value={(data?.privacy.chatWhoCanCall ?? "everyone") as "everyone" | "following" | "nobody"}
            options={audienceOptions}
            disabled={!data || updatePrivacy.isPending}
            onChange={(chatWhoCanCall) => updatePrivacy.mutate({ chatWhoCanCall })}
          />
          <SettingsChoiceRow
            label={t("account.chatReadReceipts")}
            value={data?.privacy.chatReadReceipts === false ? "off" : "on"}
            options={[
              { value: "on", label: t("common.on") },
              { value: "off", label: t("common.off") },
            ]}
            disabled={!data || updatePrivacy.isPending}
            onChange={(value) => updatePrivacy.mutate({ chatReadReceipts: value === "on" })}
          />
          <SettingsChoiceRow
            label={t("account.chatShowActivity")}
            value={data?.privacy.chatShowActivity === false ? "off" : "on"}
            options={[
              { value: "on", label: t("common.on") },
              { value: "off", label: t("common.off") },
            ]}
            disabled={!data || updatePrivacy.isPending}
            onChange={(value) => updatePrivacy.mutate({ chatShowActivity: value === "on" })}
          />
            </>
          )}
        </Block>

        <Block title={t("stepUp.confirmIdentity")} body={t("stepUp.sectionBody")}>
          <StepUpButton />
        </Block>

        <Block title={t("settings.exportTitle")} body={t("account.exportBody")}>
          <p className="mb-3 text-sm text-muted-foreground">{t("account.exportManifestNote")}</p>
          <ExportButton />
        </Block>

        <Block title={t("account.dangerTitle")}>
          <h4 className="text-sm font-semibold">{t("account.deactivate")}</h4>
          <p className="mt-1 text-sm text-muted-foreground">{t("account.deactivateBody")}</p>
          <DeactivateButton navigate={navigate} />
          <h4 className="mt-6 text-sm font-semibold">{t("account.deleteAccount")}</h4>
          <p className="mt-1 text-sm text-muted-foreground">{t("account.deleteBody")}</p>
          {data?.deletion.status === "grace" || data?.deletion.status === "due" ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <p role="status" className="text-sm font-medium">
                {t("account.deletionScheduled", {
                  date: formatDate((data.deletion as any).deleteAfter, language),
                  days: (data.deletion as any).daysLeft,
                })}
              </p>
              <Button
                type="button"
                size="sm"
                className="min-h-11 rounded-full font-semibold"
                disabled={cancelDeletion.isPending}
                onClick={() => cancelDeletion.mutate()}
              >
                {t("account.cancelDeletion")}
              </Button>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="block text-sm font-medium">
                {t("account.deleteConfirmLabel")}
                <input
                  value={deleteConfirm}
                  onChange={(event) => setDeleteConfirm(event.target.value)}
                  className={inputCls}
                  autoComplete="off"
                />
              </label>
              <RequestDeletionButton confirm={deleteConfirm} />
            </div>
          )}
        </Block>
      </div>
    </section>
  );
}

function ExportButton() {
  const { t } = useI18n();
  const exportQuery = useQuery({ ...trpc.account.exportData.queryOptions(), enabled: false });
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="min-h-11 rounded-full font-semibold"
      disabled={exportQuery.isFetching}
      onClick={() =>
        void exportQuery.refetch().then((result) => {
          if (!result.data) {
            toast.error(t("settings.couldNotExport"));
            return;
          }
          const blob = new Blob([JSON.stringify(result.data, null, 2)], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = "incommon-my-data.json";
          anchor.click();
          URL.revokeObjectURL(url);
          const manifest = (result.data as any)?.manifest;
          const cut = manifest?.domains?.filter(
            (entry: any) => entry.truncated || entry.status === "unavailable",
          ).length ?? 0;
          if (manifest && !manifest.complete && cut > 0) {
            toast.warning(t("account.exportTruncated", { count: cut }));
          } else {
            toast.success(t("settings.exportDownloaded"));
          }
        })
      }
    >
      <Download className="size-4" aria-hidden="true" />{" "}
      {exportQuery.isFetching ? t("settings.preparing") : t("settings.downloadExport")}
    </Button>
  );
}

function StepUpButton() {
  const { t, language } = useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="min-h-11 rounded-full font-semibold"
      disabled={busy}
      onClick={() =>
        void (async () => {
          setBusy(true);
          try {
            if (await requestStepUp()) {
              const status = await trpcClient.account.stepUpStatus.query().catch(() => null);
              toast.success(
                status?.until
                  ? t("stepUp.confirmed", { time: formatDateTime(status.until, language) })
                  : t("stepUp.confirmIdentity"),
              );
            }
          } finally {
            setBusy(false);
          }
        })()
      }
    >
      <ShieldAlert className="size-4" aria-hidden="true" /> {t("stepUp.confirmIdentity")}
    </Button>
  );
}

function DeactivateButton({ navigate }: { navigate: ReturnType<typeof useNavigate> }) {
  const { t, tError } = useI18n();
  const deactivate = useMutation(
    trpc.account.deactivate.mutationOptions({
      onSuccess: async () => {
        leaveViewerSession();
        await (authClient as any).signOut().catch(() => undefined);
        await navigate({ to: "/login", search: { returnTo: undefined } });
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="mt-3 min-h-11 rounded-full font-semibold"
      disabled={deactivate.isPending}
      onClick={() => deactivate.mutate()}
    >
      {t("account.deactivate")}
    </Button>
  );
}

function RequestDeletionButton({ confirm }: { confirm: string }) {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const request = useMutation(
    trpc.account.requestDeletion.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="min-h-11 rounded-full font-semibold"
      disabled={confirm !== "DELETE" || request.isPending}
      onClick={() => request.mutate({ confirm: "DELETE" })}
    >
      {t("account.deleteAccount")}
    </Button>
  );
}
