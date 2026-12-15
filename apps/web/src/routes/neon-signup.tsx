import { Button } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { createAuthClient } from "@neon/auth";
import { BetterAuthReactAdapter } from "@neon/auth/react/adapters";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";

import AuthPageShell from "@/components/auth-page-shell";
import { ENV } from "@/env";
import { useI18n, type MessageKey } from "@/lib/i18n";

const client = ENV.VITE_NEON_AUTH_URL
  ? createAuthClient(ENV.VITE_NEON_AUTH_URL, { adapter: BetterAuthReactAdapter() })
  : null;

export const Route = createFileRoute("/neon-signup")({
  beforeLoad: () => {
    if (!client) throw notFound();
  },
  component: RouteComponent,
});

function RouteComponent() {
  return client && <AuthPageShell><NeonEmailAuth auth={client} /></AuthPageShell>;
}

function NeonEmailAuth({ auth }: { auth: NonNullable<typeof client> }) {
  const { t } = useI18n();
  const { data: session, isPending: sessionPending } = auth.useSession();
  const [signup, setSignup] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<MessageKey>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const credentials = { email: String(form.get("email")).trim(), password: String(form.get("password")) };
    const failure = signup ? "auth.signUpFailed" : "auth.signInFailed";
    setBusy(true);
    setStatus(undefined);
    try {
      const result = signup
        ? await auth.signUp.email({
            ...credentials,
            name: String(form.get("name")).trim(),
            callbackURL: window.location.origin + "/neon-signup",
          })
        : await auth.signIn.email(credentials);
      if (result.error) {
        setStatus(failure);
      } else if (signup && !result.data?.token) {
        setStatus("account.verificationSent");
        setSignup(false);
      }
    } catch {
      setStatus(failure);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setStatus(undefined);
    try {
      const result = await auth.signOut();
      if (result.error) setStatus("profilePage.signOutError");
    } catch {
      setStatus("profilePage.signOutError");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <h1 className="text-xl font-semibold">{"Neon Auth"}</h1>
      {sessionPending ? null : session?.user ? (
        <section className="space-y-3">
          <p>{session.user.email}</p>
          <Button type="button" disabled={busy} onClick={() => void signOut()}>{t("profilePage.signOut")}</Button>
        </section>
      ) : (
        <form className="space-y-3" onSubmit={submit}>
          {signup && <label className="block">{t("common.name")}<Input name="name" autoComplete="name" required /></label>}
          <label className="block">{t("common.email")}<Input name="email" type="email" autoComplete="email" required /></label>
          <label className="block">
            {t("common.password")}
            <Input name="password" type="password" autoComplete={signup ? "new-password" : "current-password"} minLength={8} required />
          </label>
          <Button type="submit" disabled={busy}>{signup ? t("auth.signUpButton") : t("auth.signInButton")}</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => { setSignup(!signup); setStatus(undefined); }}>
            {signup ? t("auth.signInLink") : t("auth.signUpLink")}
          </Button>
        </form>
      )}
      {status && <p role="status">{t(status)}</p>}
    </section>
  );
}
