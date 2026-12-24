import { Button } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { Textarea } from "@blabber/ui/components/textarea";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Bot, BotMessageSquare, KeyRound, Plus } from "lucide-react";
import { useId, useRef, useState } from "react";

import { OneTimeToken } from "@/components/account/bot-tokens-section";
import { authClient } from "@/lib/auth-client";
import { getBotApiBaseUrl } from "@/lib/bot-api-url";
import { formatDateTime } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { trpcErrorCode } from "@/lib/query-retry";
import { trpcClient } from "@/utils/trpc";

type ManagedBot = Awaited<ReturnType<typeof trpcClient.botAccount.list.query>>[number];

export function BotAccountsSection({ ownerId }: { ownerId: string }) {
  const { t } = useI18n();
  const session = authClient.useSession();
  return (
    <section aria-label={t("botAccounts.title")} className="mt-5 min-w-0 rounded-2xl border border-border bg-card p-4 text-sm shadow-(--shadow-card) sm:p-6 lg:col-span-full">
      <h2 id="developer-bot-accounts" tabIndex={-1} className="v3-section-title flex items-center gap-2 font-semibold">
        <BotMessageSquare aria-hidden="true" className="size-5 shrink-0 text-primary-text" />
        {t("botAccounts.title")}
      </h2>
      {session.isPending ? (
        <p role="status">{t("common.checkingSession")}</p>
      ) : session.data?.user.id === ownerId ? (
        <BotManager key={ownerId} ownerId={ownerId} />
      ) : (
        <p role="alert">{t("error.authRequired")}</p>
      )}
    </section>
  );
}

function BotManager({ ownerId }: { ownerId: string }) {
  const { t, formatNumber } = useI18n();
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ["managedBots", ownerId],
    queryFn: async ({ signal }) => {
      const [permissions, bots] = await Promise.all([
        trpcClient.botAccount.permissions.query(undefined, { signal }),
        trpcClient.botAccount.list.query(undefined, { signal }),
      ]);
      return { ...permissions, bots: bots.filter((bot) => bot.canManage && bot.owner.id === ownerId) };
    },
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });

  if (list.isPending) return <p role="status">{t("common.loading")}</p>;
  if (list.isError) {
    return (
      <footer className="mt-3 flex flex-wrap items-center gap-3">
        <p role="alert">{t("botAccounts.failed")}</p>
        <Button type="button" variant="outline" disabled={list.isFetching} onClick={() => void list.refetch()}>
          {t("common.tryAgain")}
        </Button>
      </footer>
    );
  }
  const { canCreate, limit, bots } = list.data;
  const editing = (creating && canCreate) || bots.some((bot) => bot.id === selected);
  const close = () => { setSelected(null); setCreating(false); };
  const refresh = async () => { await list.refetch(); };

  return (
    <>
      <header className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose leading-6 text-muted-foreground">
          {t(canCreate ? "botAccounts.intro" : "botAccounts.restricted")}
        </p>
        {canCreate && (
          <section className="flex flex-wrap items-center gap-3">
            <small className="text-sm text-muted-foreground">{formatNumber(bots.length)} / {formatNumber(limit)}</small>
            <Button type="button" disabled={editing || bots.length >= limit} onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />{t("botAccounts.new")}
            </Button>
          </section>
        )}
      </header>
      {creating && canCreate && <BotEditor canEdit close={close} refresh={refresh} />}
      <ul className="divide-y divide-border">
        {bots.map((bot) => (
          <li key={bot.id} className="mt-3 min-w-0 pt-3">
            <header className="flex flex-wrap items-center gap-3">
              <Bot aria-hidden="true" className="size-11 shrink-0 rounded-xl bg-accent p-2.5 text-primary-text" />
              <h3 className="min-w-0 grow basis-40">
                <Link to="/bots/$botId" params={{ botId: bot.id }} className="rounded-md font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                  <bdi>{bot.name}</bdi> <ArrowUpRight aria-hidden="true" className="inline size-4" />
                </Link>
                <code className="mt-0.5 block text-xs text-muted-foreground" dir="ltr" translate="no">@{bot.handle}</code>
              </h3>
              <strong className={bot.enabled ? "text-primary-text" : "text-muted-foreground"}>
                {t(bot.enabled ? "botAccounts.enabled" : "botAccounts.disabled")}
              </strong>
              <Button type="button" variant="outline" disabled={editing}
                aria-expanded={selected === bot.id} aria-label={t("botAccounts.manageNamed", { handle: bot.handle })} onClick={() => setSelected(bot.id)}>
                {t("botAccounts.manage")}
              </Button>
            </header>
            {selected === bot.id && <BotEditor key={String(canCreate)} canEdit={canCreate} bot={bot} close={close} refresh={refresh} />}
          </li>
        ))}
      </ul>
    </>
  );
}

const actions = {
  enable: ["botAccounts.enable", "botAccounts.enableNote"],
  disable: ["botAccounts.disable", "botAccounts.disableNote"],
  issue: ["botAccounts.issue", "botAccounts.scope"],
  rotate: ["botAccounts.rotate", "botAccounts.rotateNote"],
  revoke: ["account.revoke", "botAccounts.revokeNote"],
} as const;
type Action = keyof typeof actions;

function BotEditor({ bot, canEdit, refresh, close }: {
  canEdit: boolean;
  bot?: ManagedBot;
  refresh: () => Promise<void>;
  close: () => void;
}) {
  const { t, language, formatNumber } = useI18n();
  const uid = useId();
  const [handle, setHandle] = useState(bot?.handle ?? "");
  const [name, setName] = useState(bot?.name ?? "");
  const [bio, setBio] = useState(bot?.bio ?? "");
  const [confirm, setConfirm] = useState<Action | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const changing = useRef(false);
  const activeUntil = bot?.tokenExpiresAt && new Date(bot.tokenExpiresAt).getTime() > Date.now() ? bot.tokenExpiresAt : null;
  const baseUrl = getBotApiBaseUrl();
  const inboxEndpoint = baseUrl && "GET " + baseUrl + "/inbox";
  const valid = /^[a-z0-9_]{3,30}$/.test(handle) && Boolean(name.trim());
  const changed = !bot || name.trim() !== bot.name || bio.trim() !== bot.bio;

  // Never send a one-time credential through a shared query or mutation cache.
  async function change(action: Action | "save") {
    if (changing.current || secret) return;
    if (!canEdit && action !== "disable" && action !== "revoke") return;
    changing.current = true;
    setBusy(true);
    setError(null);
    const api = trpcClient.botAccount;
    try {
      if (action === "save") {
        const fields = { name: name.trim(), bio: bio.trim() };
        if (bot) await api.update.mutate({ id: bot.id, ...fields });
        else await api.create.mutate({ handle, ...fields });
        close();
      } else if (bot) {
        const id = bot.id;
        switch (action) {
          case "enable":
          case "disable":
            await api.setEnabled.mutate({ id, enabled: action === "enable" });
            break;
          case "issue":
          case "rotate": {
            const result = await api.issueToken.mutate({ id });
            setSecret(result.token);
            break;
          }
          case "revoke":
            await api.revokeToken.mutate({ id });
            break;
        }
      }
    } catch (cause) {
      switch (trpcErrorCode(cause)) {
        case "CONFLICT": setError(bot ? "botAccounts.failed" : "botAccounts.conflict"); break;
        case "BAD_REQUEST": setError("botAccounts.invalid"); break;
        case "TOO_MANY_REQUESTS": setError("botTokens.slowDown"); break;
        case "FORBIDDEN": setError("botAccounts.restricted"); break;
        default: setError("botAccounts.failed");
      }
    } finally {
      setConfirm(null);
      await refresh();
      changing.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="mt-4 space-y-4 rounded-xl border border-border bg-muted/40 p-3 sm:p-5" aria-busy={busy}>
      {error && <p role="alert" className="text-destructive">{t(error)}</p>}
      {secret ? (
        <OneTimeToken token={secret} message="botAccounts.secret" onClose={() => setSecret(null)} />
      ) : confirm && bot ? (
        <>
          <p role="alert" className="leading-6">
            <strong dir="ltr" translate="no">@{bot.handle}</strong> · {t(actions[confirm][1])}
          </p>
          <footer className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy} variant="outline" onClick={() => setConfirm(null)}>{t("common.cancel")}</Button>
            <Button type="button" disabled={busy} variant={confirm === "enable" || confirm === "issue" ? "default" : "destructive"}
              onClick={() => void change(confirm)}>{t(actions[confirm][0])}</Button>
          </footer>
        </>
      ) : (
        <>
          <form onSubmit={(event) => {
            event.preventDefault();
            if (valid && changed) void change("save");
          }}>
            <fieldset disabled={busy || !canEdit} className="grid min-w-0 gap-4 sm:grid-cols-2">
              <label className="min-w-0 font-medium">
                {t("botAccounts.handle")}
                <Input className="mt-2 font-mono" autoComplete="off" autoCapitalize="none" spellCheck={false} required readOnly={Boolean(bot)}
                  aria-describedby={uid + "-hint"} dir="ltr" value={handle} minLength={3} maxLength={30} pattern="[a-z0-9_]{3,30}"
                  onChange={(event) => setHandle(event.target.value.toLowerCase())} />
                <small className="mt-1 block text-xs leading-5 font-normal text-muted-foreground" id={uid + "-hint"}>{t("botAccounts.handleHint")}</small>
              </label>
              <label className="min-w-0 font-medium">
                {t("botAccounts.name")}
                <Input className="mt-2" value={name} onChange={(event) => setName(event.target.value)} required maxLength={50} dir="auto" />
              </label>
              <label className="min-w-0 font-medium sm:col-span-full" htmlFor={uid + "-bio"}>
                {t("common.bio")} {t("common.optional")}
                <Textarea id={uid + "-bio"} value={bio} maxLength={300} dir="auto" className="mt-2" onChange={(event) => setBio(event.target.value)} />
              </label>
            </fieldset>
            <footer className="mt-3 flex flex-wrap items-center justify-end gap-2">
              <small className="mr-auto text-xs text-muted-foreground">{formatNumber(bio.length)} / {formatNumber(300)}</small>
              <Button type="button" variant="outline" disabled={busy} onClick={close}>{t(bot ? "common.close" : "common.cancel")}</Button>
              {canEdit && <Button type="submit" disabled={!valid || !changed || busy}>{t(bot ? "common.save" : "botAccounts.create")}</Button>}
            </footer>
          </form>
          {bot && (bot.enabled || canEdit) && (
            <footer className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
              <Button type="button" disabled={busy} variant={bot.enabled ? "destructive" : "default"} onClick={() => setConfirm(bot.enabled ? "disable" : "enable")}>
                {t(bot.enabled ? "botAccounts.disable" : "botAccounts.enable")}
              </Button>
              {bot.enabled && (
                <>
                  {canEdit && (
                    <Button type="button" disabled={busy} variant="outline" onClick={() => setConfirm(activeUntil ? "rotate" : "issue")}>
                      <KeyRound aria-hidden="true" />{t(activeUntil ? "botAccounts.rotate" : "botAccounts.issue")}
                    </Button>
                  )}
                  {activeUntil && (
                    <>
                      <Button type="button" disabled={busy} variant="destructive" onClick={() => setConfirm("revoke")}>{t("account.revoke")}</Button>
                      <p className="text-muted-foreground">{t("settings.expires", { date: formatDateTime(activeUntil, language) })}</p>
                    </>
                  )}
                  <p className="basis-full leading-6 text-muted-foreground">{t("botAccounts.scope")}</p>
                  {inboxEndpoint && <code className="select-all break-all text-xs" dir="ltr" translate="no">{inboxEndpoint}</code>}
                </>
              )}
            </footer>
          )}
        </>
      )}
    </section>
  );
}
