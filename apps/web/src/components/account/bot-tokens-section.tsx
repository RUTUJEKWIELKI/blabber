import { Button } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { Bot } from "lucide-react";
import { useEffect, useState } from "react";
import z from "zod";

import { authClient } from "@/lib/auth-client";
import { formatDate } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { getServerOrigin } from "@/lib/server-url";

const scopes = ["posts:read", "posts:write"] as const;
type Scope = (typeof scopes)[number];
const credential = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]+$/),
  name: z.string(),
  scopes: z.array(z.enum(scopes)),
  expiresAt: z.iso.datetime(),
});
type Credential = z.infer<typeof credential>;
const issued = z.object({ credential, token: z.string().regex(/^ibot_[A-Za-z0-9_-]{43}$/) });
const listed = z.object({ tokens: z.array(credential) });

class TokenError extends Error {
  constructor(readonly key: MessageKey) {
    super(key);
  }
}

// Do not pass an issuance response through the shared query/mutation cache.
// All management calls use the signed-in session, never the bot token.
async function request(method: "GET" | "POST" | "DELETE", options: {
  signal?: AbortSignal;
  id?: string;
  body?: { name: string; scopes: Scope[] };
} = {}) {
  const path = options.id ? "/" + encodeURIComponent(options.id) : "";
  const response = await fetch(getServerOrigin() + "/api/bots/v1/tokens" + path, {
    method,
    credentials: "include",
    cache: "no-store",
    redirect: "error",
    signal: options.signal,
    ...(options.body && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options.body),
    }),
  });
  if (method === "DELETE" && response.status === 204) return;
  const data = await response.json().catch(() => null);
  if (method === "DELETE" && response.status === 404 && data?.error === "not_found") return;
  if (response.status === 401) throw new TokenError("error.authRequired");
  if (response.status === 429) throw new TokenError("botTokens.slowDown");
  if (data?.error === "token_limit") throw new TokenError("botTokens.limit");
  if (data?.error === "account_unavailable") throw new TokenError("botTokens.blocked");
  if (!response.ok || method === "DELETE") throw new TokenError("botTokens.failed");
  return data;
}

function OneTimeToken({ token, onClose }: { token: string; onClose: () => void }) {
  const { t } = useI18n();
  const [notice, setNotice] = useState<MessageKey | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(token);
      setNotice("account.copied");
    } catch {
      setNotice("share.couldNotCopy");
    }
  }
  return (
    <div className="mt-4 rounded-xl border border-primary/40 bg-accent p-4 text-sm">
      <p role="status">{t("botTokens.secret")}</p>
      <code dir="ltr" translate="no" className="my-3 block select-all break-all rounded-lg bg-card p-3">{token}</code>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => void copy()}>{t("common.copy")}</Button>
        <Button type="button" variant="outline" onClick={onClose}>{t("common.close")}</Button>
      </div>
      {notice && <p role="status" className="mt-2">{t(notice)}</p>}
    </div>
  );
}

function TokenPanel({ isPrivate }: { isPrivate?: boolean }) {
  const { t, language } = useI18n();
  const [tokens, setTokens] = useState<Credential[] | null>(null);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<Scope[]>(["posts:read"]);
  const [secret, setSecret] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const hide = () => setSecret(null);
    window.addEventListener("pagehide", hide);
    request("GET", { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setTokens(listed.parse(data).tokens);
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err instanceof TokenError ? err.key : "botTokens.failed");
    });
    return () => {
      controller.abort();
      window.removeEventListener("pagehide", hide);
    };
  }, [revision]);

  const blocked = isPrivate || error === "botTokens.blocked";
  const canCreate = tokens && tokens.length < 10 && !blocked && !busy && !confirmId &&
    name.trim().length > 0 && !/\p{Cc}/u.test(name) && selected.length > 0;

  async function change(id?: string) {
    if (!tokens || busy || secret || (id ? confirmId !== id : !canCreate)) return;
    setBusy(true);
    setError(null);
    try {
      if (id) {
        await request("DELETE", { id });
        setTokens(tokens.filter((item) => item.id !== id));
      } else {
        const data = issued.parse(await request("POST", { body: { name: name.trim(), scopes: selected } }));
        setTokens([data.credential, ...tokens]);
        setSecret(data.token);
        setName("");
        setSelected(["posts:read"]);
      }
    } catch (err) {
      // If the server committed but the reply was lost, let the user
      // reconcile via GET rather than automatically issuing a second token.
      const key = err instanceof TokenError ? err.key : "botTokens.failed";
      setError(key);
      if (key !== "botTokens.blocked") setTokens(null);
    } finally {
      setConfirmId(null);
      setBusy(false);
    }
  }

  if (!tokens) {
    if (!error) return <p role="status" className="mt-3">{t("common.loading")}</p>;
    return (
      <div className="mt-3 space-y-2">
        <p role="alert" className="text-sm text-destructive">{t(error)}</p>
        <Button type="button" variant="outline" onClick={() => { setError(null); setRevision(revision + 1); }}>
          {t("botTokens.reload")}
        </Button>
      </div>
    );
  }

  return (
    <div aria-busy={busy} className="mt-4 text-sm">
      {secret ? (
        <OneTimeToken token={secret} onClose={() => setSecret(null)} />
      ) : blocked || tokens.length >= 10 ? (
        <p role="status">{t(blocked ? "botTokens.blocked" : "botTokens.limit")}</p>
      ) : (
        <form onSubmit={(event) => { event.preventDefault(); void change(); }}>
          <fieldset disabled={busy || Boolean(confirmId)} className="min-w-0">
            <label htmlFor="bot-token-name" className="font-medium">{t("botTokens.name")}</label>
            <Input id="bot-token-name" autoComplete="off" maxLength={64} required value={name}
              className="mt-1 mb-2" onChange={(event) => setName(event.target.value)} />
            {scopes.map((scope) => (
              <label key={scope} className="flex min-h-11 cursor-pointer items-center gap-3">
                <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={selected.includes(scope)}
                  onChange={(event) => setSelected(event.target.checked
                    ? [...selected, scope] : selected.filter((item) => item !== scope))} />
                {t(scope === "posts:read" ? "botTokens.read" : "botTokens.write")}
              </label>
            ))}
            <Button className="mt-2" type="submit" disabled={!canCreate}>{t("botTokens.create")}</Button>
          </fieldset>
        </form>
      )}
      {busy && <p role="status" className="mt-3">{t("common.saving")}</p>}
      {!tokens.length && <p className="mt-4 text-muted-foreground">{t("botTokens.empty")}</p>}
      <ul className="mt-3 divide-y divide-border">
        {tokens.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="min-w-0">
              <strong className="block wrap-anywhere"><bdi>{item.name}</bdi></strong>
              <span className="text-muted-foreground">{t("settings.expires", { date: formatDate(item.expiresAt, language) })}</span>
              <div className="mt-1 flex flex-wrap gap-1">
                {item.scopes.map((scope) => <code key={scope} className="rounded bg-muted px-2 py-1 text-xs">{scope}</code>)}
              </div>
            </div>
            {confirmId === item.id ? (
              <div className="w-full space-y-2">
                <p role="alert" className="wrap-anywhere">{t("botTokens.confirm", { name: item.name })}</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmId(null)}>{t("common.cancel")}</Button>
                  <Button type="button" variant="destructive" disabled={busy} onClick={() => void change(item.id)}>{t("account.revoke")}</Button>
                </div>
              </div>
            ) : (
              <Button type="button" variant="outline" disabled={busy || Boolean(secret) || Boolean(confirmId)}
                aria-label={t("botTokens.revoke", { name: item.name })} onClick={() => setConfirmId(item.id)}>
                {t("account.revoke")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BotTokensSection({ ownerId, isPrivate }: { ownerId: string; isPrivate?: boolean }) {
  const { t } = useI18n();
  const session = authClient.useSession();
  return (
    <section aria-label={t("botTokens.title")} className="mt-6 min-w-0 rounded-2xl border border-border bg-card p-5 shadow-(--shadow-card) sm:p-6">
      <h2 className="flex items-center gap-2 text-[17px] font-semibold">
        <Bot className="size-5 text-primary-text" aria-hidden="true" />
        {t("botTokens.title")}
      </h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("botTokens.body")}</p>
      {session.isPending ? (
        <p role="status">{t("common.checkingSession")}</p>
      ) : session.data?.user.id === ownerId ? (
        <TokenPanel key={ownerId} isPrivate={isPrivate} />
      ) : (
        <p role="alert">{t("error.authRequired")}</p>
      )}
    </section>
  );
}
