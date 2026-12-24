import { Button } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { useEffect, useState } from "react";
import z from "zod";

import { registryLabels } from "@/lib/i18n/dev-console";
import { useI18n } from "@/lib/i18n";
import { getServerOrigin } from "@/lib/server-url";
import { requestStepUp } from "@/lib/step-up";

const appSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  name: z.string(),
  redirectUri: z.string(),
  createdAt: z.string(),
});
const listSchema = z.object({ apps: z.array(appSchema) });
const createdSchema = z.object({ app: appSchema });
type App = z.infer<typeof appSchema>;

function request(path = "", init?: RequestInit) {
  return fetch(getServerOrigin() + "/api/oauth/apps" + path, {
    ...init,
    credentials: "include",
    cache: "no-store",
    redirect: "error",
  });
}

export function BotOAuthAppsSection({ ownerId, standalone = false }: { ownerId: string; standalone?: boolean }) {
  return <AppPanel key={ownerId} standalone={standalone} />;
}

function AppPanel({ standalone }: { standalone: boolean }) {
  const { t, language, formatNumber } = useI18n();
  const [registered, empty] = registryLabels(language);
  const [apps, setApps] = useState<App[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [redirectUri, setRedirectUri] = useState("");
  const [removingId, setRemovingId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void request("", { signal: controller.signal }).then(async (res) => {
      if (res.status === 404) {
        if (!controller.signal.aborted) {
          setUnavailable(true);
          setApps(null);
          setError(false);
        }
        return;
      }
      if (!res.ok) throw new Error("load");
      const data = listSchema.parse(await res.json());
      if (!controller.signal.aborted) {
        setUnavailable(false);
        setApps(data.apps);
        setError(false);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [revision]);

  async function create() {
    setBusy(true);
    setError(false);
    try {
      const init = {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), redirectUri: redirectUri.trim() }),
      };
      let res = await request("", init);
      // Registering an app needs a fresh identity confirmation.
      if (res.status === 403) {
        const data = await res.clone().json().catch(() => null);
        if (data?.error === "step_up_required" && (await requestStepUp())) {
          res = await request("", init);
        }
      }
      if (res.status !== 201) throw new Error("create");
      const { app } = createdSchema.parse(await res.json());
      setApps((items) => [app, ...(items ?? [])]);
      setName("");
      setRedirectUri("");
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError(false);
    try {
      const res = await request("/" + encodeURIComponent(id), { method: "DELETE" });
      if (res.status !== 204) throw new Error("remove");
      setApps((items) => items?.filter((item) => item.id !== id) ?? []);
      setRemovingId(null);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  if (!standalone && apps === null && !error) return null;
  const Heading = standalone ? "h1" : "h2";
  return (
    <section className={standalone ? "portal-registry mt-2" : "mt-4 min-w-0 rounded-2xl border border-border bg-card p-4 sm:p-6"} aria-labelledby="bot-oauth-apps-title">
      <header className={standalone ? "rounded-2xl border border-border border-t-2 border-t-primary bg-card p-4 sm:p-6" : undefined}>
      <Heading className={standalone ? "text-2xl leading-tight font-bold tracking-tight sm:text-3xl" : "font-semibold"} id="bot-oauth-apps-title">{t("botOAuth.title")}</Heading>
      <p className="mt-1 text-sm text-muted-foreground">{t("botOAuth.body")}</p>
      </header>
      {standalone && apps === null && !error && <p role="status" className="mt-4 text-sm">{t(unavailable ? "botOAuth.unavailable" : "common.loading")}</p>}
      {error && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm">{t("botOAuth.failed")}</p>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setRevision((n) => n + 1)}>
            {t("botOAuth.reload")}
          </Button>
        </div>
      )}
      {apps && (
        <div className={standalone ? "portal-registry-grid" : undefined}>
          <form className="mt-3 grid gap-2" onSubmit={(event) => {
            event.preventDefault();
            if (!busy && name.trim() && redirectUri.trim()) void create();
          }}>
            {standalone && <h2 className="portal-registry-title">{t("botOAuth.create")}</h2>}
            <label className="text-sm" htmlFor="bot-oauth-name">{t("botOAuth.name")}</label>
            <Input required id="bot-oauth-name" maxLength={64} value={name} onChange={(event) => setName(event.target.value)} />
            <label className="text-sm" htmlFor="bot-oauth-redirect">{t("botOAuth.redirect")}</label>
            <Input required id="bot-oauth-redirect" type="url" maxLength={2048} value={redirectUri} onChange={(event) => setRedirectUri(event.target.value)} />
            <Button className="justify-self-start" type="submit" disabled={busy}>{t("botOAuth.create")}</Button>
          </form>
          <section className={standalone ? "portal-app-list mt-3" : "mt-4"}>
          <h2 className="portal-registry-title">{registered} <span>{formatNumber(apps.length)}</span></h2>
          {!apps.length && <p className="mt-3 text-sm text-muted-foreground">{empty}</p>}
          <ul className="mt-3 grid gap-3">
            {apps.map((app) => (
              <li key={app.id} className="min-w-0 rounded-lg bg-muted p-3">
                <p className="break-all font-medium">{app.name}</p>
                <p className="mt-1 break-all text-sm">{t("botOAuth.clientId")} <code dir="ltr" translate="no">{app.id}</code></p>
                <p className="break-all text-sm">{t("botOAuth.redirect")}: {app.redirectUri}</p>
                {removingId === app.id ? (
                  <div className="mt-2 grid gap-2">
                    <p role="status" className="text-sm">{t("botOAuth.confirm")}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove(app.id)}>{t("botOAuth.remove")}</Button>
                      <Button type="button" variant="outline" disabled={busy} onClick={() => setRemovingId(null)}>{t("common.cancel")}</Button>
                    </div>
                  </div>
                ) : (
                  <Button className="mt-2" type="button" variant="outline" disabled={busy} onClick={() => setRemovingId(app.id)}>{t("botOAuth.remove")}</Button>
                )}
              </li>
            ))}
          </ul>
          </section>
        </div>
      )}
    </section>
  );
}
