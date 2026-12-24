import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

const inputCls =
  "mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 focus-visible:outline-none";

function Shell({ title, body, children }: { title: string; body: string; children: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <section className="w-full">
      <h1 className="text-[26px] font-semibold leading-8 tracking-[-0.01em]">{title}</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{body}</p>
      {children}
      <p className="mt-5 border-t border-border pt-2 text-sm">
        <Link to="/login" search={{ returnTo: undefined }} className="inline-flex min-h-11 items-center gap-2 rounded-lg font-semibold text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
          <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />{t("account.backToLogin")}
        </Link>
      </p>
    </section>
  );
}

export function ForgotPasswordForm() {
  const { t, tError } = useI18n();
  const providers = useQuery(trpc.account.providers.queryOptions());
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const result: any = await (authClient as any).requestPasswordReset({
        email: email.trim(),
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (result?.error) throw new Error(result.error.message);
      setSent(true);
    } catch (error) {
      toast.error(tError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell title={t("account.forgotTitle")} body={t("account.forgotBody")}>
      {providers.data && !providers.data.smtpConfigured && (
        <p role="status" className="mt-3 rounded-xl border border-border bg-muted px-4 py-3 text-sm text-muted-foreground">
          {t("account.smtpOff")}
        </p>
      )}
      {sent ? (
        <p role="status" className="mt-4 text-sm font-medium">
          {t("account.resetSent")}
        </p>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-4">
          <label className="block text-sm font-medium">
            {t("account.emailLabel")}
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={inputCls}
            />
          </label>
          <Button type="submit" className="min-h-11 w-full rounded-full font-semibold" disabled={busy || !email.trim()}>
            {t("account.sendResetLink")}
          </Button>
        </form>
      )}
    </Shell>
  );
}

export function ResetPasswordForm({ token }: { token?: string }) {
  const { t, tError } = useI18n();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!token) return;
    setBusy(true);
    try {
      const result: any = await (authClient as any).resetPassword({ newPassword: password, token });
      if (result?.error) throw new Error(result.error.message);
      toast.success(t("account.passwordResetDone"));
      await navigate({ to: "/login", search: { returnTo: undefined } });
    } catch (error) {
      toast.error(tError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell title={t("account.resetTitle")} body={t("account.resetBody")}>
      {!token ? (
        <>
          <p role="alert" className="mt-4 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive">
            {t("account.invalidResetLink")}
          </p>
          <Link to="/forgot-password" className="mt-3 inline-flex min-h-11 items-center rounded-lg font-semibold text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
            {t("account.forgotTitle")}
          </Link>
        </>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-4">
          <label className="block text-sm font-medium">
            {t("settings.newPassword")}
            <input
              type="password"
              autoComplete="new-password"
              required
              minLength={12}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={inputCls}
            />
          </label>
          <Button type="submit" className="min-h-11 w-full rounded-full font-semibold" disabled={busy || password.length < 12}>
            {t("account.resetButton")}
          </Button>
        </form>
      )}
    </Shell>
  );
}
