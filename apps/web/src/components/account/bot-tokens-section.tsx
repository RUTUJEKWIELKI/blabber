import { Button } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { Bot, ChevronDown, Copy, Eye, EyeOff, KeyRound, Terminal } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import z from "zod";

import { authClient } from "@/lib/auth-client";
import { getBotApiBaseUrl } from "@/lib/bot-api-url";
import { formatDate } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { getServerOrigin } from "@/lib/server-url";
import { requestStepUp } from "@/lib/step-up";

const scopes = ["posts:read", "posts:write"] as const;
type Scope = (typeof scopes)[number];
const credential = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]+$/),
  name: z.string(),
  scopes: z.array(z.enum(scopes)),
  expiresAt: z.iso.datetime(),
});
type Credential = z.infer<typeof credential>;
const issued = z.object({ credential, token: z.string().regex(/^ibot_(?:[A-Za-z0-9_-]{43}|[A-Za-z0-9_-]{64})$/) });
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
} = {}, retried = false) {
  const path = options.id ? "/" + encodeURIComponent(options.id) : "";
  const response = await fetch(getServerOrigin() + "/api/bots/v1/tokens" + path, {
    method,
    credentials: "include",
    cache: "no-store",
    redirect: "error",
    signal: options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(15_000)])
      : AbortSignal.timeout(15_000),
    ...(options.body && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options.body),
    }),
  });
  if (method === "DELETE" && response.status === 204) return;
  const data = await response.json().catch(() => null);
  // Issuing a token needs a fresh identity confirmation (step-up):
  // ask once, then retry the issuance exactly once.
  if (method === "POST" && !retried && response.status === 403 && data?.error === "step_up_required") {
    if (await requestStepUp()) return request(method, options, true);
    throw new TokenError("error.stepUpRequired");
  }
  if (method === "DELETE" && response.status === 404 && data?.error === "not_found") return;
  if (response.status === 401) throw new TokenError("error.authRequired");
  if (response.status === 429) throw new TokenError("botTokens.slowDown");
  if (data?.error === "token_limit") throw new TokenError("botTokens.limit");
  if (data?.error === "account_unavailable") throw new TokenError("botTokens.blocked");
  if (response.status === 503 && data?.error === "bot_setup_required") throw new TokenError("botTokens.setup");
  if (response.status === 503 && data?.error === "maintenance") throw new TokenError("service.pause");
  if (response.status === 403 && data?.error === "invalid_origin") throw new TokenError("botTokens.origin");
  // An unsuccessful GET never means that issuance or revocation took place.
  // Never send a second mutation just because the original reply was lost.
  if (!response.ok || method === "DELETE") {
    throw new TokenError(method === "GET" ? "botTokens.listFailed"
      : method === "POST" ? "botTokens.issueUnknown" : "botTokens.revokeUnknown");
  }
  return data;
}

function CopyAction({ value, example = false }: { value: string; example?: boolean }) {
  const { t } = useI18n();
  const [notice, setNotice] = useState<MessageKey | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setNotice("account.copied");
    } catch {
      setNotice("share.couldNotCopy");
    }
  }

  return (
    <>
      <Button type="button" variant={example ? "outline" : "default"} onClick={() => void copy()}>
        <Copy aria-hidden="true" />
        {t(example ? "botTokens.copyExample" : "common.copy")}
      </Button>
      {notice && <small className="order-last basis-full text-sm" role="status">{t(notice)}</small>}
    </>
  );
}

export function OneTimeToken({ token, onClose, message = "botTokens.secret" }: {
  token: string;
  onClose: () => void;
  message?: MessageKey;
}) {
  const { t } = useI18n();
  const [revealed, setRevealed] = useState(false);
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => { notice.current?.focus(); }, []);
  return (
    <section className="rounded-xl border border-primary/40 bg-accent p-4 text-sm">
      <p ref={notice} tabIndex={-1} role="status" className="leading-6">{t(message)}</p>
      <p className="my-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-2 text-foreground">
        <code dir="ltr" translate="no" aria-hidden={!revealed}
          className="min-w-0 grow basis-40 select-all break-all p-1">
          {revealed ? token : "•••• •••• ••••"}
        </code>
        <Button type="button" variant="ghost" size="sm" onClick={() => setRevealed(!revealed)}>
          {revealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          {t(revealed ? "botTokens.hide" : "botTokens.show")}
        </Button>
      </p>
      <footer className="flex flex-wrap gap-2">
        <CopyAction value={token} />
        <Button type="button" variant="outline" onClick={onClose}>{t("common.close")}</Button>
      </footer>
    </section>
  );
}

// The example is independent of the issuance response. Never put a real
// credential or a user-controlled token name in the copied source.
function connectionExample() {
  const api = getBotApiBaseUrl();
  if (!api) return null;
  return `const token = process.env.INCOMMON_TOKEN;
if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) throw new Error("INCOMMON_TOKEN");
const response = await fetch(${JSON.stringify(api + "/me")}, {
  headers: { Authorization: "Bearer " + token },
  redirect: "error",
  signal: AbortSignal.timeout(10000),
});
console.log("HTTP", response.status);
if (!response.ok) process.exitCode = 1;`;
}

function ConnectionExample() {
  const { t } = useI18n();
  const example = connectionExample();
  if (!example) return null;
  return (
    <details className="group mt-5 border-t border-border pt-3">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md font-semibold focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <Terminal aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        {t("botTokens.example")}
        <ChevronDown aria-hidden="true" className="ml-auto size-4 shrink-0 group-open:rotate-180" />
      </summary>
      <p className="text-sm leading-6 text-muted-foreground">{t("botTokens.exampleBody")}</p>
      <pre className="my-3 max-w-full rounded-xl bg-muted p-3 text-xs leading-5 wrap-anywhere whitespace-pre-wrap" dir="ltr" translate="no">
        <code>{example}</code>
      </pre>
      <footer className="flex flex-wrap items-center gap-2">
        <CopyAction example value={example} />
      </footer>
    </details>
  );
}

function ScopeOption({ scope, checked, onChange }: {
  scope: Scope;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const read = scope === "posts:read";
  return (
    <label className="grid min-w-0 cursor-pointer grid-cols-[auto_1fr] grid-rows-[auto_1fr_auto] items-start gap-x-3 gap-y-1 rounded-xl border border-border p-3 hover:bg-muted/60 has-checked:border-ring has-checked:bg-accent/50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring">
      <input type="checkbox" className="row-span-3 mt-1 size-4 accent-primary" checked={checked}
        aria-labelledby={id} aria-describedby={id + "-hint"}
        onChange={(event) => onChange(event.target.checked)} />
      <strong id={id} className="font-semibold">{t(read ? "botTokens.read" : "botTokens.write")}</strong>
      <small id={id + "-hint"} className="text-sm leading-5 text-muted-foreground">{t(read ? "botTokens.readHint" : "botTokens.writeHint")}</small>
      <code className="mt-1 text-xs text-muted-foreground" dir="ltr" translate="no">{scope}</code>
    </label>
  );
}

function TokenPanel({ isPrivate }: { isPrivate?: boolean }) {
  const { t, language, formatNumber } = useI18n();
  const [tokens, setTokens] = useState<Credential[] | null>(null);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<Scope[]>(["posts:read"]);
  const [acknowledged, setAcknowledged] = useState(false);
  const pageVersion = useRef(0);
  const [secret, setSecret] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const hide = () => {
      pageVersion.current++;
      setSecret(null);
      setAcknowledged(false);
    };
    window.addEventListener("pagehide", hide);
    request("GET", { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      const result = listed.safeParse(data);
      if (!result.success) throw new TokenError("botTokens.invalidList");
      setTokens(result.data.tokens);
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err instanceof TokenError ? err.key : "botTokens.network");
    });
    return () => {
      controller.abort();
      window.removeEventListener("pagehide", hide);
    };
  }, [revision]);

  const blocked = isPrivate || error === "botTokens.blocked";
  const publishing = selected.includes("posts:write");
  const invalidName = Boolean(name) && (!name.trim() || name.length > 64 || /\p{Cc}/u.test(name));
  const canCreate = tokens && tokens.length < 10 && !blocked && !busy && !confirmId &&
    name.length > 0 && !invalidName && selected.length > 0 && (!publishing || acknowledged);

  async function change(id?: string) {
    if (!tokens || busy || secret || (id ? confirmId !== id : !canCreate)) return;
    setBusy(true);
    setError(null);
    try {
      if (id) {
        await request("DELETE", { id });
        setTokens(tokens.filter((item) => item.id !== id));
      } else {
        const version = pageVersion.current;
        const data = issued.parse(await request("POST", { body: { name: name.trim(), scopes: selected } }));
        setTokens([data.credential, ...tokens]);
        if (pageVersion.current === version) setSecret(data.token);
        setAcknowledged(false);
        setName("");
        setSelected(["posts:read"]);
      }
    } catch (err) {
      // If the server committed but the reply was lost, let the user
      // reconcile via GET rather than automatically issuing a second token.
      const key = err instanceof TokenError ? err.key : id ? "botTokens.revokeUnknown" : "botTokens.issueUnknown";
      setAcknowledged(false);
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
      <section className="mt-4 space-y-3 rounded-xl border border-border bg-muted p-4 text-sm">
        <p role="alert" className="leading-6 wrap-anywhere">{t(error)}</p>
        <Button type="button" variant="outline" onClick={() => { setError(null); setRevision(revision + 1); }}>
          {t("botTokens.reload")}
        </Button>
      </section>
    );
  }

  return (
    <section aria-busy={busy} className="mt-5 min-w-0 text-sm wrap-anywhere">
      {secret ? (
        <OneTimeToken token={secret} onClose={() => setSecret(null)} />
      ) : blocked || tokens.length >= 10 ? (
        <p role="status" className="rounded-xl bg-muted p-3 leading-6">
          {t(blocked ? "botTokens.blocked" : "botTokens.limit")}
        </p>
      ) : (
        <form onSubmit={(event) => { event.preventDefault(); void change(); }}>
          <fieldset disabled={busy || Boolean(confirmId)} className="min-w-0 space-y-4">
            <section>
              <header className="flex items-center justify-between gap-2 font-semibold">
                <label htmlFor="bot-token-name">{t("botTokens.name")}</label>
                <small className="font-normal text-muted-foreground tabular-nums" aria-hidden="true">{formatNumber(name.length)}/{formatNumber(64)}</small>
              </header>
              <Input id="bot-token-name" autoComplete="off" maxLength={64} required value={name}
                placeholder={t("botTokens.placeholder")} aria-invalid={invalidName}
                aria-describedby={invalidName ? "bot-name-error" : undefined}
                className="mt-2" onChange={(event) => setName(event.target.value)} />
              {invalidName && <p className="mt-1 text-destructive" id="bot-name-error">{t("botTokens.nameError")}</p>}
            </section>
            <fieldset className="grid min-w-0 gap-2 @lg:grid-cols-2">
              <legend className="mb-2 font-semibold">{t("botTokens.permissions")}</legend>
              {scopes.map((scope) => (
                <ScopeOption key={scope} scope={scope} checked={selected.includes(scope)}
                  onChange={(checked) => {
                    setSelected(checked ? [...selected, scope] : selected.filter((item) => item !== scope));
                    if (scope === "posts:write") setAcknowledged(false);
                  }} />
              ))}
            </fieldset>
            {!selected.length && <p role="status" className="text-muted-foreground">{t("botTokens.pick")}</p>}
            {publishing && (
              <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-3 font-medium">
                <input type="checkbox" required className="mt-1 size-4 shrink-0 accent-primary"
                  checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
                {t("botTokens.acknowledge")}
              </label>
            )}
            <Button className="w-full @sm:w-auto" type="submit" disabled={!canCreate}>
              <KeyRound aria-hidden="true" />
              {t("botTokens.create")}
            </Button>
          </fieldset>
        </form>
      )}
      {busy && <p role="status" className="mt-3">{t("common.saving")}</p>}
      <header className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-5">
        <h3 className="font-semibold">{t("botTokens.active")}</h3>
        <small className="rounded-full bg-muted px-2 py-1 text-xs font-medium tabular-nums">{formatNumber(tokens.length)} / {formatNumber(10)}</small>
      </header>
      {!tokens.length && <p className="mt-2 text-muted-foreground">{t("botTokens.empty")}</p>}
      <ul className="divide-y divide-border">
        {tokens.map((item) => (
          <li key={item.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3 last:pb-0">
            <section className="min-w-0 grow basis-44">
              <strong className="block text-base font-semibold wrap-anywhere"><bdi>{item.name}</bdi></strong>
              <time dateTime={item.expiresAt} className="block text-muted-foreground">
                {t("settings.expires", { date: formatDate(item.expiresAt, language) })}
              </time>
              <p className="mt-2 flex flex-wrap gap-1">
                {item.scopes.map((scope) => <code key={scope} dir="ltr" translate="no" className="rounded bg-muted px-2 py-1 text-xs">{scope}</code>)}
              </p>
            </section>
            {confirmId === item.id ? (
              <section className="w-full space-y-3 rounded-xl border border-destructive/40 p-3">
                <p role="alert" className="wrap-anywhere">{t("botTokens.confirm", { name: item.name })}</p>
                <footer className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmId(null)}>{t("common.cancel")}</Button>
                  <Button type="button" variant="destructive" disabled={busy} onClick={() => void change(item.id)}>{t("account.revoke")}</Button>
                </footer>
              </section>
            ) : (
              <Button type="button" variant="outline" disabled={busy || Boolean(secret) || Boolean(confirmId)}
                aria-label={t("botTokens.revoke", { name: item.name })} onClick={() => setConfirmId(item.id)}>
                {t("account.revoke")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {/* Avoid replacing a just-copied secret with example code. */}
      {!secret && !blocked && <ConnectionExample />}
    </section>
  );
}

export function BotTokensSection({ ownerId, isPrivate }: { ownerId: string; isPrivate?: boolean }) {
  const { t } = useI18n();
  const session = authClient.useSession();
  return (
    <section aria-label={t("botTokens.title")} className="@container mt-6 min-w-0 rounded-2xl border border-border bg-card p-4 shadow-(--shadow-card) sm:p-6">
      <h2 id="settings-account-bots" tabIndex={-1} className="v3-section-title flex items-center gap-2 font-semibold">
        <Bot className="size-5 text-primary-text" aria-hidden="true" />
        {t("botTokens.title")}
      </h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("botTokens.body")}</p>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("botTokens.passwordNote")}</p>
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
