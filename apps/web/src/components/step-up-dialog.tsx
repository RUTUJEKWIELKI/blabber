import { Button } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { ModalOverlay } from "@blabber/ui/components/overlay";
import { Fingerprint, ShieldCheck, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { useI18n } from "@/lib/i18n";
import { registerStepUpHandler, STEP_UP_INVALID_MESSAGE } from "@/lib/step-up";
import { trpcClient } from "@/utils/trpc";

type Method = "password" | "totp" | "backupCode";

type Status = Awaited<ReturnType<typeof trpcClient.account.stepUpStatus.query>>;

const PROVIDER_NAMES: Record<string, string> = {
  google: "Google",
  github: "GitHub",
  apple: "Apple",
};

/**
 * Global step-up confirmation dialog. Mounted once in the root; the
 * tRPC link (and REST bot-token calls) ask for it through
 * requestStepUp() whenever the server refuses a sensitive action
 * with "Step-up authentication required", then retry once.
 *
 * Password/TOTP/backup-code proofs mint a short server-side grant.
 * Passkey and OAuth accounts confirm by signing in again, which
 * produces a fresh session the same server gate accepts — OAuth
 * re-sign-in redirects away and back, so the user retries the action
 * afterwards (the fresh session lets it through).
 */
export function StepUpDialogHost() {
  const { t, tError } = useI18n();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [method, setMethod] = useState<Method>("password");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const resolver = useRef<((confirmed: boolean) => void) | null>(null);

  const close = useCallback((confirmed: boolean) => {
    setOpen(false);
    setSecret("");
    setInvalid(false);
    setBusy(false);
    resolver.current?.(confirmed);
    resolver.current = null;
  }, []);

  useEffect(() => {
    registerStepUpHandler(
      () =>
        new Promise<boolean>((resolve) => {
          resolver.current = resolve;
          setStatus(null);
          setSecret("");
          setInvalid(false);
          setOpen(true);
          trpcClient.account.stepUpStatus
            .query()
            .then((next) => {
              setStatus(next);
              setMethod(next.methods.password ? "password" : "totp");
              if (next.confirmed) {
                // Already confirmed (e.g. a grant from another tab):
                // no dialog needed.
                close(true);
              }
            })
            .catch(() => setStatus(null));
        }),
    );
    return () => registerStepUpHandler(null);
  }, [close]);

  if (!open) return null;

  const methods = status?.methods;
  const grantMinutes = status?.grantMinutes ?? 5;
  const secretMethods: Method[] = [
    ...(methods?.password ? (["password"] as const) : []),
    ...(methods?.totp ? (["totp", "backupCode"] as const) : []),
  ];
  const hasAnyMethod =
    secretMethods.length > 0 ||
    Boolean(methods?.passkey) ||
    (methods?.oauthProviders.length ?? 0) > 0;

  async function confirmSecret() {
    if (!secret.trim() || busy) return;
    setBusy(true);
    setInvalid(false);
    try {
      await trpcClient.account.stepUp.mutate({ method, secret: secret.trim() });
      close(true);
    } catch (error) {
      if (error instanceof Error && error.message === STEP_UP_INVALID_MESSAGE) {
        setInvalid(true);
      } else {
        toast.error(tError(error));
      }
      setBusy(false);
    }
  }

  async function confirmPasskey() {
    if (busy) return;
    setBusy(true);
    try {
      const result: any = await (authClient as any).signIn.passkey();
      if (result?.error) throw new Error(result.error.message);
      // Fresh session: the retried call passes the server gate.
      close(true);
    } catch (error) {
      toast.error(tError(error));
      setBusy(false);
    }
  }

  async function confirmOAuth(provider: string) {
    if (busy) return;
    setBusy(true);
    try {
      const result: any = await (authClient as any).signIn.social({
        provider,
        callbackURL: window.location.href,
      });
      if (result?.error) throw new Error(result.error.message);
      if (result?.data?.url) window.location.assign(result.data.url);
    } catch (error) {
      toast.error(tError(error));
      setBusy(false);
    }
  }

  const methodLabel = (value: Method) =>
    value === "password"
      ? t("stepUp.password")
      : value === "totp"
        ? t("stepUp.totp")
        : t("stepUp.backupCode");

  return (
    <ModalOverlay
      open={open}
      onClose={() => close(false)}
      aria-label={t("stepUp.title")}
      sheet
      className="w-full max-w-md rounded-t-[16px] bg-background p-5 sm:rounded-[16px]"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <ShieldCheck className="size-5" aria-hidden="true" />
          {t("stepUp.title")}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("common.close")}
          onClick={() => close(false)}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        {t("stepUp.body", { minutes: grantMinutes })}
      </p>

      {status && !hasAnyMethod ? (
        <p className="mt-4 text-sm text-muted-foreground">{t("stepUp.noMethod")}</p>
      ) : null}

      {secretMethods.length > 0 ? (
        <div className="mt-4 grid gap-3">
          {secretMethods.length > 1 ? (
            <div className="flex flex-wrap gap-2" role="tablist" aria-label={t("stepUp.title")}>
              {secretMethods.map((value) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant={method === value ? "default" : "outline"}
                  className="rounded-full"
                  onClick={() => {
                    setMethod(value);
                    setSecret("");
                    setInvalid(false);
                  }}
                >
                  {methodLabel(value)}
                </Button>
              ))}
            </div>
          ) : null}
          <label className="grid gap-1 text-sm font-medium">
            {methodLabel(method)}
            <Input
              type={method === "password" ? "password" : "text"}
              autoComplete={method === "password" ? "current-password" : "one-time-code"}
              inputMode={method === "totp" ? "numeric" : undefined}
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void confirmSecret();
              }}
              autoFocus
            />
          </label>
          {invalid ? (
            <p className="text-sm text-destructive" role="alert">
              {t("stepUp.invalid")}
            </p>
          ) : null}
          <Button
            type="button"
            className="min-h-11 w-full rounded-full font-semibold"
            disabled={busy || !secret.trim()}
            onClick={() => void confirmSecret()}
          >
            {t("stepUp.confirm")}
          </Button>
        </div>
      ) : null}

      {methods?.passkey ? (
        <Button
          type="button"
          variant="outline"
          className="mt-3 min-h-11 w-full rounded-full font-semibold"
          disabled={busy}
          onClick={() => void confirmPasskey()}
        >
          <Fingerprint className="size-4" aria-hidden="true" />
          {t("stepUp.passkey")}
        </Button>
      ) : null}

      {methods?.oauthProviders.map((provider) => (
        <Button
          key={provider}
          type="button"
          variant="outline"
          className="mt-3 min-h-11 w-full rounded-full font-semibold"
          disabled={busy}
          onClick={() => void confirmOAuth(provider)}
        >
          {t("stepUp.oauth", { provider: PROVIDER_NAMES[provider] ?? provider })}
        </Button>
      ))}

      <Button
        type="button"
        variant="ghost"
        className="mt-3 min-h-11 w-full rounded-full"
        onClick={() => close(false)}
      >
        {t("common.cancel")}
      </Button>
    </ModalOverlay>
  );
}
