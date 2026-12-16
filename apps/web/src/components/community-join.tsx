import { useNavigate, useRouterState } from "@tanstack/react-router";
import { Ticket } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { trpcClient } from "@/utils/trpc";

// The fragment never goes into server access logs, referrers, tRPC GETs,
// OAuth redirects or the Better Auth payload. No durable browser storage.
export function useCommunityJoin() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const hash = useRouterState({ select: state => state.location.hash });
  const [token, setToken] = useState("");
  const [selected, setSelected] = useState(false);
  const [preview, setPreview] = useState<{ aurora: boolean } | null | undefined>();

  useEffect(() => {
    if (!hash.startsWith("join=")) return;
    const value = hash.slice(5);
    setToken(/^[A-Za-z0-9_-]{43}$/.test(value) ? value : "invalid");
    setPreview(undefined);
    setSelected(false);
    void navigate({ to: ".", hash: "", search: true, replace: true });
  }, [hash, navigate]);

  useEffect(() => {
    if (!token) return;
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
      setPreview(null);
      return;
    }
    let ignore = false;
    void trpcClient.beta.community.preview.mutate({ token }).then(
      result => { if (!ignore) setPreview(result); },
      () => { if (!ignore) setPreview(null); },
    );
    return () => { ignore = true; };
  }, [token]);

  async function finish(accountId: string | undefined) {
    if (!selected || !token || !preview) return;
    // The account already exists at this point. Never send the user back
    // through sign-up if a link was revoked, used or expired in the meantime.
    const result = accountId
      ? await trpcClient.beta.community.accept.mutate({ accountId, token }).catch(() => null)
      : null;
    if (result?.accepted) toast.success(t("auth.joinSuccess"));
    else toast.info(t("auth.joinUnavailable"));
  }

  const card = !token ? null : preview === undefined
    ? <p role="status" className="text-sm">{t("beta7.inviteChecking")}</p>
    : !preview ? <p role="status" className="text-sm">{t("auth.joinUnavailable")}</p>
    : (
      <label className={"flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm leading-6 " +
        (preview.aurora ? "border-transparent bg-linear-to-r from-indigo-900 via-violet-800 to-teal-900 text-white"
          : "border-border bg-muted/40 text-foreground")}>
        <input type="checkbox" checked={selected} onChange={event => setSelected(event.target.checked)}
          className="mt-1 size-5 shrink-0" />
        <span>{t("auth.joinAccept")}</span>
        <Ticket aria-hidden="true" className="mt-1 size-5 shrink-0" />
      </label>
    );
  return { card, finish };
}
