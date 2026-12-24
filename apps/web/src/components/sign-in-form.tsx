import { Button } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { Label } from "@blabber/ui/components/label";
import { useForm } from "@tanstack/react-form";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, CircleAlert, Eye, EyeOff, Lock, Mail } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import z from "zod";

import { authClient } from "@/lib/auth-client";
import { getAuthDestination } from "@/lib/auth-destination";
import { useI18n } from "@/lib/i18n";

import Loader from "./loader";

const inputIconClass =
  "pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground";

export default function SignInForm({ returnTo, identityFlow = false }: { returnTo?: string; identityFlow?: boolean }) {
  const { t, tMessage } = useI18n();
  const navigate = useNavigate();
  const { isPending } = authClient.useSession();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  // Etap 5: set when better-auth answers twoFactorRedirect after password.
  const [twoFactorPending, setTwoFactorPending] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const form = useForm({
    defaultValues: {
      email: "",
      password: "",
    },
    onSubmit: async ({ value }) => {
      setErrorMessage(null);
      try {
        await authClient.signIn.email(
          {
            email: value.email,
            password: value.password,
          },
          {
            onSuccess: (context: any) => {
              if (context?.data?.twoFactorRedirect) {
                setTwoFactorPending(true);
                return;
              }
              if (identityFlow) {
                // Better Auth follows the provider-generated continuation, not a returnTo parameter.
                if (context?.data?.redirect !== true || !context.data.url) setErrorMessage("botOAuth.identityInvalid");
                return;
              }
              navigate({ href: getAuthDestination(returnTo) });
              toast.success(t("auth.signedIn"));
            },
            onError: (error) => {
              setErrorMessage(error.error.message || "auth.signInFailed");
            },
          },
        );
      } catch {
        setErrorMessage("auth.signInConnection");
      }
    },
    validators: {
      onSubmit: z.object({
        email: z.email("validation.email"),
        password: z.string().min(1, "validation.passwordRequired"),
      }),
    },
  });

  if (isPending) {
    return <Loader />;
  }

  async function verifyTwoFactor(event: React.FormEvent) {
    event.preventDefault();
    setVerifying(true);
    setErrorMessage(null);
    try {
      const client = authClient as any;
      const result = useBackupCode
        ? await client.twoFactor.verifyBackupCode({ code: twoFactorCode.trim() })
        : await client.twoFactor.verifyTotp({ code: twoFactorCode.trim() });
      if (result?.error) throw new Error(result.error.message);
      if (identityFlow) {
        if (result?.data?.redirect !== true || !result.data.url) setErrorMessage("botOAuth.identityInvalid");
        return;
      }
      navigate({ href: getAuthDestination(returnTo) });
      toast.success(t("auth.signedIn"));
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "auth.signInFailed");
    } finally {
      setVerifying(false);
    }
  }

  if (twoFactorPending) {
    return (
      <div className="w-full">
        <div className="mb-7">
          <h1 className="text-[26px] font-semibold leading-8 tracking-[-0.01em]">
            {t("account.twoFactorVerifyTitle")}
          </h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {t("account.twoFactorVerifyBody")}
          </p>
        </div>
        <form onSubmit={(event) => void verifyTwoFactor(event)} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="two-factor-code">
              {useBackupCode ? t("account.backupCodesTitle") : t("account.twoFactorCode")}
            </Label>
            <Input
              id="two-factor-code"
              autoComplete="one-time-code"
              inputMode={useBackupCode ? "text" : "numeric"}
              className="min-h-11 text-base rounded-xl"
              value={twoFactorCode}
              onChange={(event) => setTwoFactorCode(event.target.value)}
            />
          </div>
          <Button type="submit" size="lg" className="min-h-12 w-full text-base font-semibold rounded-full" disabled={verifying || !twoFactorCode.trim()}>
            {t("account.verify")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 w-full rounded-full font-semibold"
            onClick={() => {
              setUseBackupCode((value) => !value);
              setTwoFactorCode("");
            }}
          >
            {useBackupCode ? t("account.useTotpCode") : t("account.useBackupCode")}
          </Button>
        </form>
        {errorMessage && (
          <div className="mt-5 flex gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p>{tMessage(errorMessage)}</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="mb-7">
        <h1 className="text-[26px] font-semibold leading-8 tracking-[-0.01em]">
          {t("auth.welcomeBack")}<span aria-hidden="true" className="text-primary-text">.</span>
        </h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {t("auth.signInBody")}
        </p>
      </div>

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          form.handleSubmit();
        }}
        className="space-y-5"
      >
        <div>
          <form.Field name="email">
            {(field) => (
              <div className="space-y-2">
                <Label htmlFor={field.name}>{t("common.email")}</Label>
                <div className="relative">
                  <Mail className={`size-4 ${inputIconClass}`} aria-hidden="true" />
                  <Input
                    id={field.name}
                    name={field.name}
                    type="email"
                    autoComplete="email"
                    inputMode="email"
                    placeholder="you@example.com"
                    className="min-h-11 pl-11 text-base rounded-xl"
                    aria-invalid={field.state.meta.errors.length > 0}
                    aria-describedby={field.state.meta.errors.length > 0 ? `${field.name}-error` : undefined}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                  />
                </div>
                {field.state.meta.errors.length > 0 && (
                  <p id={`${field.name}-error`} className="text-sm text-destructive" role="alert">
                    {field.state.meta.errors.map((error) => tMessage(error?.message)).join(" ")}
                  </p>
                )}
              </div>
            )}
          </form.Field>
        </div>

        <div>
          <form.Field name="password">
            {(field) => (
              <div className="space-y-2">
                <Label htmlFor={field.name}>{t("common.password")}</Label>
                <div className="relative">
                  <Lock className={`size-4 ${inputIconClass}`} aria-hidden="true" />
                  <Input
                    id={field.name}
                    name={field.name}
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    className="min-h-11 pl-11 pr-12 text-base rounded-xl"
                    aria-invalid={field.state.meta.errors.length > 0}
                    aria-describedby={field.state.meta.errors.length > 0 ? `${field.name}-error` : undefined}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? t("common.hidePassword") : t("common.showPassword")}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((visible) => !visible)}
                    className="absolute right-0 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {showPassword ? (
                      <EyeOff className="size-4" aria-hidden="true" />
                    ) : (
                      <Eye className="size-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                {field.state.meta.errors.length > 0 && (
                  <p id={`${field.name}-error`} className="text-sm text-destructive" role="alert">
                    {field.state.meta.errors.map((error) => tMessage(error?.message)).join(" ")}
                  </p>
                )}
              </div>
            )}
          </form.Field>
        </div>

        <form.Subscribe
          selector={(state) => ({ canSubmit: state.canSubmit, isSubmitting: state.isSubmitting })}
        >
          {({ canSubmit, isSubmitting }) => (
            <Button
              type="submit"
              size="lg"
              className="min-h-12 w-full text-[15px] font-semibold rounded-full"
              disabled={!canSubmit || isSubmitting}
            >
              {isSubmitting ? (
                t("auth.signingIn")
              ) : (
                <>
                  {t("auth.signInButton")}
                  <ArrowRight className="size-4" aria-hidden="true" />
                </>
              )}
            </Button>
          )}
        </form.Subscribe>
      </form>

      {errorMessage && (
        <div
          className="mt-5 flex gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          role="alert"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>{tMessage(errorMessage)}</p>
        </div>
      )}

      {!identityFlow && <div className="mt-7 border-t border-border pt-5 text-center">
        <p className="text-sm text-muted-foreground">
          {t("auth.needAccount")}{" "}
          <Link
            to="/register"
            search={{ returnTo }}
            className="inline-flex min-h-11 items-center rounded-xl px-1 font-semibold text-primary-text underline-offset-4 transition-colors hover:bg-muted hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("auth.signUpLink")}
          </Link>
        </p>
      </div>}
    </div>
  );
}
