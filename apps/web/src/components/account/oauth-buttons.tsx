import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { getAuthDestination } from "@/lib/auth-destination";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

const PROVIDERS = [
  { id: "google", labelKey: "account.oauthGoogle" },
  { id: "github", labelKey: "account.oauthGitHub" },
  { id: "apple", labelKey: "account.oauthApple" },
] as const satisfies ReadonlyArray<{ id: string; labelKey: MessageKey }>;

/**
 * OAuth buttons, rendered only for providers the server actually has
 * keys for (account.providers). No keys = no buttons, no dead ends.
 */
export function OAuthButtons({ returnTo, identityFlow = false }: { returnTo?: string; identityFlow?: boolean }) {
  const { t, tError } = useI18n();
  const providers = useQuery(trpc.account.providers.queryOptions());
  const [busy, setBusy] = useState<string | null>(null);
  const configured = PROVIDERS.filter((provider) => providers.data?.providers[provider.id]);
  if (!configured.length) return null;

  async function start(provider: string) {
    setBusy(provider);
    try {
      const result: any = await (authClient as any).signIn.social({
        provider,
        callbackURL: `${window.location.origin}${identityFlow ? "/identity/login" : getAuthDestination(returnTo)}`,
      });
      if (result?.error) throw new Error(result.error.message);
      if (result?.data?.url) window.location.assign(result.data.url);
    } catch (error) {
      toast.error(tError(error));
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto mt-4 w-full max-w-md">
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-border" />
        <span className="text-xs text-muted-foreground">{t("account.oauthOr")}</span>
        <span className="h-px flex-1 bg-border" />
      </div>
      <div className="mt-4 grid gap-2">
        {configured.map((provider) => (
          <Button
            key={provider.id}
            type="button"
            variant="outline"
            className="min-h-11 w-full rounded-full font-semibold"
            disabled={busy !== null}
            onClick={() => void start(provider.id)}
          >
            {t(provider.labelKey)}
          </Button>
        ))}
      </div>
    </div>
  );
}

export function ForgotPasswordLink() {
  const { t } = useI18n();
  return (
    <p className="mx-auto mt-2 w-full max-w-md text-center text-sm">
      <Link to="/forgot-password" className="inline-flex min-h-11 items-center rounded-lg px-2 font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring">
        {t("account.forgotPassword")}
      </Link>
    </p>
  );
}
