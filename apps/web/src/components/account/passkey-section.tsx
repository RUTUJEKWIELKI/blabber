import { Button } from "@blabber/ui/components/button";
import { Fingerprint } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { getAuthDestination } from "@/lib/auth-destination";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

import { passkeySectionState } from "./passkey-state";

/**
 * Passkey management (Beta 1): list / add / remove credentials through
 * @better-auth/passkey's client actions. Registration and sign-in need a
 * secure context (HTTPS, or localhost in dev) — without one the section
 * explains instead of offering a button that can only fail.
 */

type PasskeyRow = {
  id: string;
  name?: string | null;
  createdAt?: string | Date | null;
  deviceType?: string | null;
  backedUp?: boolean | null;
};

const inputCls =
  "mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 focus-visible:outline-none";

export function passkeysSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    "PublicKeyCredential" in window
  );
}

export function PasskeySection() {
  const { t, tError, language } = useI18n();
  const [passkeys, setPasskeys] = useState<PasskeyRow[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const supported = passkeysSupported();
  const state = passkeySectionState({
    supported,
    loaded: passkeys !== null,
    loadFailed,
  });

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const client = authClient as any;
      const result =
        (await client.passkey?.listUserPasskeys?.()) ??
        (await client.listPasskeys?.());
      if (!result || result.error || !Array.isArray(result.data)) {
        throw new Error(result?.error?.message ?? "passkey-list-failed");
      }
      setPasskeys(result.data);
    } catch {
      setPasskeys(null);
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function add() {
    setBusy(true);
    try {
      const result: any = await (authClient as any).passkey.addPasskey({
        name: name.trim() || undefined,
      });
      if (result?.error) throw new Error(result.error.message);
      setName("");
      toast.success(t("beta1.passkeyAdded"));
      await load();
    } catch (error) {
      toast.error(tError(error));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    try {
      const result: any = await (authClient as any).passkey.deletePasskey({ id });
      if (result?.error) throw new Error(result.error.message);
      toast.success(t("beta1.passkeyDeleted"));
      await load();
    } catch (error) {
      toast.error(tError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label={t("beta1.passkeyTitle")}
      className="mt-6 rounded-2xl border border-border bg-card shadow-(--shadow-card) p-5 sm:p-6"
    >
      <h2 id="settings-account-passkeys" tabIndex={-1} className="flex items-center gap-2 text-[17px] leading-6 font-semibold">
        <Fingerprint className="size-5 text-primary-text" aria-hidden="true" />
        {t("beta1.passkeyTitle")}
      </h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("beta1.passkeyBody")}</p>

      {state === "unsupported" ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {t("beta1.passkeyUnsupported")}
        </p>
      ) : state === "loadFailed" ? (
        <div role="alert" className="mt-3">
          <p className="text-sm leading-6 text-muted-foreground">
            {t("beta1.passkeyLoadFailed")}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="mt-3 min-h-11 rounded-full font-semibold"
            onClick={() => void load()}
          >
            {t("common.tryAgain")}
          </Button>
        </div>
      ) : state === "loading" ? (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : (
        <>
          {passkeys !== null && passkeys.length === 0 && (
            <p className="mt-3 text-sm text-muted-foreground">{t("beta1.passkeyEmpty")}</p>
          )}
          {passkeys !== null && passkeys.length > 0 && (
            <ul className="mt-3 divide-y divide-border">
              {passkeys.map((passkey) => (
                <li key={passkey.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">
                      {passkey.name || t("beta1.passkeyUnnamed")}
                    </span>
                    {passkey.createdAt && (
                      <span className="block text-sm text-muted-foreground">
                        {t("beta1.passkeyCreated", {
                          date: formatDate(passkey.createdAt, language),
                        })}
                      </span>
                    )}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-11 rounded-full font-semibold"
                    disabled={busy}
                    onClick={() => void remove(passkey.id)}
                  >
                    {t("beta1.passkeyDelete")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="min-w-56 flex-1 text-sm font-medium">
              {t("beta1.passkeyName")}
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t("beta1.passkeyNamePlaceholder")}
                maxLength={60}
                className={inputCls}
              />
            </label>
            <Button
              type="button"
              className="min-h-11 rounded-full font-semibold"
              disabled={busy}
              onClick={() => void add()}
            >
              {t("beta1.passkeyAdd")}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

/** Passkey sign-in button for the login page (hidden when unsupported). */
export function PasskeySignInButton({ returnTo, identityFlow = false }: { returnTo?: string; identityFlow?: boolean }) {
  const { t, tError } = useI18n();
  const [busy, setBusy] = useState(false);
  if (!passkeysSupported()) return null;

  async function signIn() {
    setBusy(true);
    try {
      const result: any = await (authClient as any).signIn.passkey();
      if (result?.error) throw new Error(result.error.message);
      if (identityFlow) {
        if (result?.data?.redirect !== true || !result.data.url) {
          toast.error(t("botOAuth.identityInvalid"));
          setBusy(false);
        }
        return;
      }
      window.location.assign(getAuthDestination(returnTo));
    } catch (error) {
      toast.error(tError(error));
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto mt-4 w-full max-w-md">
      <Button
        type="button"
        variant="outline"
        className="min-h-11 w-full rounded-full font-semibold"
        disabled={busy}
        onClick={() => void signIn()}
      >
        <Fingerprint className="size-4" aria-hidden="true" />
        {t("beta1.passkeySignIn")}
      </Button>
    </div>
  );
}
