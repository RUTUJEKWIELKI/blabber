import { Button } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { BookOpen, Fingerprint } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import z from "zod";

import { useI18n, type MessageKey } from "@/lib/i18n";
import { getServerOrigin } from "@/lib/server-url";
import { requestStepUp } from "@/lib/step-up";

const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,256}$/);
const clientSchema = z.object({ clientId: identifier, name: z.string(), redirectUri: z.string() });
const grantSchema = z.object({ id: identifier, clientId: identifier, name: z.string(), scopes: z.array(z.string()) });
const clients = z.object({ apps: z.array(clientSchema) });
const grants = z.object({ grants: z.array(grantSchema) });
type Panel = { apps: z.infer<typeof clientSchema>[]; grants: z.infer<typeof grantSchema>[] };
type Target = { type: "app" | "grant"; id: string };

function request(path: string, init?: RequestInit) {
  return fetch(getServerOrigin() + "/api/identity/" + path, {
    ...init, credentials: "include", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
  });
}

/** Identity clients are unrelated to personal tokens or delegated Bot API clients. */
export function IdentityAppsSection({ ownerId }: { ownerId: string }) {
  return <IdentityPanel key={ownerId} />;
}

function IdentityPanel() {
  const { t } = useI18n();
  const [data, setData] = useState<Panel | null>(null);
  const [off, setOff] = useState(false);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [name, setName] = useState("");
  const [callback, setCallback] = useState("");
  const [target, setTarget] = useState<Target | null>(null);
  const [busy, setBusy] = useState(false);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => { operation.current?.abort(); }, []);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    setData(null);
    setNotice(null);
    void (async () => {
      const first = await request("apps", { signal });
      if (signal.aborted) return;
      if (first.status === 404) { setOff(true); return; }
      if (!first.ok) throw new Error();
      const { apps } = clients.parse(await first.json());
      const second = await request("grants", { signal });
      if (!second.ok) throw new Error();
      const connected = grants.parse(await second.json());
      if (!signal.aborted) { setData({ apps, grants: connected.grants }); setOff(false); }
    })().catch(() => { if (!signal.aborted) setNotice("botOAuth.failed"); });
    return () => controller.abort();
  }, [revision]);

  async function mutate(path: string, init: RequestInit, isCreate = false) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setNotice(null);
    const signal = controller.signal;
    try {
      let res = await request(path, { ...init, signal });
      if (res.status === 403 && !signal.aborted) {
        const problem = await res.clone().json().catch(() => null);
        if (problem?.error === "step_up_required") {
          if (!await requestStepUp() || signal.aborted) return;
          res = await request(path, { ...init, signal });
        }
      }
      if (!res.ok) throw new Error();
      if (signal.aborted) return;
      if (isCreate) { setName(""); setCallback(""); }
      setTarget(null);
      setData(null);
      setRevision((n) => n + 1);
    } catch {
      // A disconnected request may have committed; refresh before retrying.
      if (!signal.aborted) { setData(null); setTarget(null); setNotice("botOAuth.failed"); }
    } finally {
      if (!signal.aborted) { operation.current = null; setBusy(false); }
    }
  }

  function removal(type: Target["type"], id: string) {
    const label = type === "app" ? "botOAuth.remove" : "botOAuth.disconnect";
    if (target?.type !== type || target.id !== id) {
      return <Button type="button" className="self-start" variant="outline" disabled={busy} onClick={() => setTarget({ type, id })}>{t(label)}</Button>;
    }
    return <div className="grid gap-2">
      <p className="text-sm" role="status">{t(type === "app" ? "botOAuth.identityRemove" : "botOAuth.disconnectConfirm")}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => setTarget(null)}>{t("common.cancel")}</Button>
        <Button type="button" variant="destructive" disabled={busy} onClick={() => void mutate((type === "app" ? "apps/" : "grants/") + encodeURIComponent(id), { method: "DELETE" })}>{t(label)}</Button>
      </div>
    </div>;
  }

  return <section id="identity-apps" aria-labelledby="identity-apps-title" className="mt-4 min-w-0 scroll-mt-20 rounded-2xl border border-border bg-card p-4 sm:p-6">
    <h2 id="identity-apps-title" className="flex items-center gap-2 text-lg font-semibold"><Fingerprint aria-hidden="true" className="size-5 shrink-0 text-primary-text" />{t("botOAuth.identityTitle")}</h2>
    <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("botOAuth.identityBody")}</p>
    <a className="mt-1 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring" href="/docs/sign-in-with-incommon"><BookOpen aria-hidden="true" className="size-4" />{t("botOAuth.integrationGuide")}</a>
    {notice ? <div className="mt-2 grid justify-items-start gap-2"><p role="alert">{t(notice)}</p><Button type="button" variant="outline" onClick={() => setRevision((n) => n + 1)}>{t("botOAuth.reload")}</Button></div> :
      !data && <p role="status" className="mt-2 text-sm">{t(off ? "botOAuth.unavailable" : "common.loading")}</p>}
    {data && <>
      <form className="mt-3 grid gap-2 border-t border-border pt-4" onSubmit={(event) => {
        event.preventDefault();
        if (name.trim().length >= 2 && callback.trim()) void mutate("apps", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ name:name.trim(), redirectUri:callback.trim() }) }, true);
      }}>
        <label htmlFor="identity-app-name" className="text-sm font-medium">{t("botOAuth.name")}</label>
        <Input required id="identity-app-name" minLength={2} maxLength={64} value={name} onChange={(e) => setName(e.target.value)} />
        <label htmlFor="identity-app-callback" className="mt-1 text-sm font-medium">{t("botOAuth.redirect")}</label>
        <Input required id="identity-app-callback" type="url" dir="ltr" maxLength={2048} value={callback} onChange={(e) => setCallback(e.target.value)} />
        <Button type="submit" className="mt-1 justify-self-start" disabled={busy || name.trim().length < 2 || !callback.trim()}>{t("botOAuth.create")}</Button>
      </form>
      {data.apps.length ? <ul className="mt-4 grid gap-2">{data.apps.map((app) => <li key={app.clientId} className="grid min-w-0 justify-items-start gap-2 rounded-xl border border-border p-3">
        <strong className="wrap-anywhere"><bdi>{app.name}</bdi></strong>
        <p className="text-sm wrap-anywhere">{t("botOAuth.clientId")} <code className="select-all" dir="ltr" translate="no">{app.clientId}</code></p>
        <p className="text-sm wrap-anywhere">{t("botOAuth.redirect")}: <bdi dir="ltr">{app.redirectUri}</bdi></p>
        {removal("app", app.clientId)}
      </li>)}</ul> : <p className="mt-3 text-sm text-muted-foreground">{t("botOAuth.identityEmpty")}</p>}
      <h3 className="mt-6 border-t border-border pt-4 font-semibold">{t("botOAuth.connections")}</h3>
      {data.grants.length ? <ul className="mt-2 grid gap-2">{data.grants.map((grant) => <li key={grant.id} className="grid min-w-0 justify-items-start gap-2 rounded-xl border border-border p-3">
        <strong className="wrap-anywhere"><bdi>{grant.name}</bdi></strong>
        <p className="text-sm wrap-anywhere">{t("botOAuth.clientId")} <code dir="ltr" translate="no">{grant.clientId}</code></p>
        {removal("grant", grant.id)}
      </li>)}</ul> : <p className="mt-1 text-sm text-muted-foreground">{t("botOAuth.noConnections")}</p>}
    </>}
  </section>;
}
