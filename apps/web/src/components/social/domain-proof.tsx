import { Button } from "@blabber/ui/components/button";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Copy, Globe } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import { inputCls, labelCls } from "../extras/shared";

type Proof = {
  domain: string | null;
  domainVerified: boolean;
  domainVerifiedAt: string | null;
  domainExpiresAt: string | null;
};

type OwnerProof = Proof & { pendingDomain: string | null; domainToken: string | null };

// Expire cached claims too, even with no route changes or background polling.
function useCurrentProof(data?: Proof) {
  const expiry = data?.domainExpiresAt ? Date.parse(data.domainExpiresAt) : 0;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiry || expiry <= now) return;
    const refresh = () => setNow(Date.now());
    const timer = setTimeout(refresh, Math.max(0, Math.min(86_400_000, expiry - Date.now())));
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [expiry, now]);
  return Boolean(data?.domainVerified && data.domain && data.domainVerifiedAt && expiry > now);
}

function ProofDates({ data }: { data: Proof }) {
  const { t, language } = useI18n();
  if (!data.domainVerifiedAt || !data.domainExpiresAt) return null;
  return (
    <p className="text-sm leading-5 text-muted-foreground">
      {t("social.domainDates", {
        date: formatDateTime(data.domainVerifiedAt, language, { dateStyle: "medium", timeStyle: "short" }),
        expiry: formatDateTime(data.domainExpiresAt, language, { dateStyle: "medium", timeStyle: "short" }),
      })}
    </p>
  );
}

export function ProfileDomain({ data }: { data: Proof }) {
  const { t } = useI18n();
  const current = useCurrentProof(data);
  if (!current || !data.domain) return null;
  return (
    <details className="group min-w-0 max-w-full rounded-xl border border-border bg-card text-sm open:basis-full">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-3 font-medium focus-visible:outline-2 focus-visible:outline-ring">
        <Globe aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{t("social.domainVerifiedAs", { domain: data.domain })}</span>
        <ChevronDown aria-hidden="true" className="ml-auto size-4 shrink-0 group-open:rotate-180" />
      </summary>
      <section className="space-y-1 px-3 pb-3">
        <p>{t("social.domainExplanation")}</p>
        <ProofDates data={data} />
      </section>
    </details>
  );
}

function ProofRecord({ label, value }: { label: string; value: string }) {
  const { t } = useI18n();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t("account.copied"));
    } catch {
      toast.error(t("share.couldNotCopy"));
    }
  };
  return (
    <div className="min-w-0">
      <dt className="flex flex-wrap items-center justify-between gap-1 font-medium">
        <span>{label}</span>
        <Button size="sm" type="button" variant="ghost" aria-label={`${t("common.copy")}: ${label}`} onClick={copy}>
          <Copy aria-hidden="true" className="size-4" /> {t("common.copy")}
        </Button>
      </dt>
      <dd className="rounded-lg border border-border bg-card p-3">
        <code dir="ltr" translate="no" className="block font-mono text-xs leading-5 break-all select-all">{value}</code>
      </dd>
    </div>
  );
}

export function DomainSettings({ data, userId }: { data?: OwnerProof; userId: string }) {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ action: "replace" | "remove"; token: string | null } | null>(null);
  const current = useCurrentProof(data);
  const host = data?.pendingDomain ?? null;
  const token = data?.domainToken ?? null;
  const value = draft ?? host ?? "";
  const changed = value.trim().toLowerCase() !== host;
  const action = confirm?.token === token ? confirm.action : null;

  const refresh = () => queryClient.invalidateQueries({ queryKey: trpc.social.profileMeta.queryKey({ userId }) });
  const onError = async (error: unknown) => {
    setConfirm(null);
    toast.error(tError(error));
    await refresh();
  };
  const reset = async () => {
    setConfirm(null);
    setDraft(null);
    await refresh();
  };
  const start = useMutation(trpc.social.domainStart.mutationOptions({ onSuccess: reset, onError }));
  const remove = useMutation(trpc.social.domainRemove.mutationOptions({ onSuccess: reset, onError }));
  // The live region below reports the result without a toast covering actions on small screens.
  const verify = useMutation(trpc.social.domainVerify.mutationOptions({ onSuccess: refresh, onError }));
  const busy = !data || start.isPending || verify.isPending || remove.isPending;
  const submit = () => start.mutate({ domain: value.trim(), expectedToken: token });
  const result = verify.variables?.expectedToken === token && verify.data?.domain === host ? verify.data : null;

  return (
    <section aria-labelledby="profile-domain-title" className="min-w-0 space-y-4 border-t border-border pt-5 [overflow-wrap:anywhere]">
      <header className="space-y-1">
        <h3 id="profile-domain-title" className="text-base font-semibold">{t("social.domainTitle")}</h3>
        <p className="text-sm leading-6 text-muted-foreground">{t("social.domainBody")}</p>
      </header>
      <div className="grid min-w-0 items-end gap-2 @lg:grid-cols-[1fr_auto]">
        <label className={labelCls}>
          {t("social.domainLabel")}
          <input dir="ltr" value={value} maxLength={253} disabled={busy} autoCapitalize="none" spellCheck={false}
            onChange={(e) => { setDraft(e.target.value); setConfirm(null); }}
            placeholder="example.com" className={`${inputCls} min-w-0`} />
        </label>
        <Button type="button" size="sm" variant="outline" disabled={busy || !value.trim() || (!changed && Boolean(token)) || Boolean(action)}
          onClick={() => host && changed ? setConfirm({ action: "replace", token }) : submit()}>
          {t("social.domainStart")}
        </Button>
      </div>
      {host && data && (
        <section className="min-w-0 space-y-3 rounded-xl border border-border bg-muted/50 p-4 text-sm">
          <header className="space-y-1">
            <h4 className="flex items-center gap-2 font-semibold">
              <Globe aria-hidden="true" className="size-4 shrink-0" />
              <bdi dir="ltr" translate="no">{host}</bdi>
            </h4>
            <p className="font-medium">
              {current ? t("social.domainVerified") : data.domainVerifiedAt ? t("social.domainExpired") : t("social.domainPending")}
            </p>
            {current && <ProofDates data={data} />}
          </header>
          {token && (
            <details key={`${host}-${current}`} open={!current} className="min-w-0">
              <summary className="cursor-pointer rounded-lg py-2 font-medium focus-visible:outline-2 focus-visible:outline-ring">
                {t("social.domainRecords")}
              </summary>
              <p className="leading-5 text-muted-foreground">{t("social.domainInstructions", { domain: host })}</p>
              <dl className="grid min-w-0 gap-2 pt-2">
                <ProofRecord label={t("social.domainTxtRecord")} value={`incommon-verify=${token}`} />
                <ProofRecord label={t("social.domainMetaTag")} value={`<meta name="incommon-verify" content="${token}">`} />
              </dl>
            </details>
          )}
          <p role="status" className="text-muted-foreground empty:hidden">
            {verify.isPending ? t("common.loading") :
              result?.reason === "unavailable" ? t("social.domainUnavailable") :
              result?.verified === false ? t("social.domainNotVerifiedYet") :
              current && result?.method ? t("social.domainMethod", { method: result.method === "dns" ? t("social.domainTxtRecord") : t("social.domainMetaTag") }) : null}
          </p>
          {action ? (
            <div className="space-y-2" role="group">
              <p role="alert">{action === "replace"
                ? t("social.domainReplace", { domain: host, next: value.trim() })
                : t("social.domainRemove", { domain: host })}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setConfirm(null)}>{t("common.cancel")}</Button>
                <Button type="button" size="sm" disabled={busy} onClick={() => action === "replace" ? submit() : remove.mutate({ expectedToken: token })}>
                  {action === "replace" ? t("social.domainStart") : t("common.delete")}
                </Button>
              </div>
            </div>
          ) : (
            <footer className="flex flex-wrap items-center gap-2">
              {token && (
                <Button type="button" size="sm" disabled={busy || changed} onClick={() => verify.mutate({ expectedToken: token })}>
                  {t("social.domainVerify")}
                </Button>
              )}
              {changed && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setDraft(null)}>{t("common.cancel")}</Button>}
              <Button type="button" size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" disabled={busy || changed}
                onClick={() => setConfirm({ action: "remove", token })}>
                {t("common.delete")}
              </Button>
            </footer>
          )}
        </section>
      )}
    </section>
  );
}
