import { Button } from "@blabber/ui/components/button";
import { useLocation } from "@tanstack/react-router";
import { Fingerprint } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type z from "zod";

import { BrandWordmark } from "@/components/brand-wordmark";
import { PublicPreferences } from "@/components/public-preferences";
import SignInForm from "@/components/sign-in-form";
import { useI18n } from "@/lib/i18n";
import { consentDestination, consentSummary, requestSummary, signedRequest } from "@/lib/identity-interaction";
import { getServerOrigin } from "@/lib/server-url";

import { ForgotPasswordLink, OAuthButtons } from "./oauth-buttons";
import { PasskeySignInButton } from "./passkey-section";

type Summary = z.infer<typeof requestSummary>;
type Review = z.infer<typeof consentSummary>;
type Step = "login" | "consent";
function post(path: string, body: unknown, signal: AbortSignal, ticket?: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  if (ticket) headers["X-Identity-Consent"] = ticket;
  return fetch(getServerOrigin() + path, { method: "POST", headers, body: JSON.stringify(body),
    credentials: "include", cache: "no-store", referrerPolicy: "no-referrer", redirect: "error", signal });
}

export function IdentityInteraction({ step }: { step: Step }) {
  // Use browser bytes, not router-decoded search: ba_param repeats.
  const href = useLocation({ select: (location) => location.href });
  const query = typeof window === "undefined" ? null : signedRequest(window.location.search);
  return <Interaction key={step + href} step={step} query={query} />;
}

export function Interaction({ step, query, navigate = (url) => window.location.assign(url) }: {
  step: Step; query: string | null; navigate?: (url: string) => void;
}) {
  const { t, language } = useI18n();
  const [summary, setSummary] = useState<Summary | Review | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const decision = useRef<AbortController | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    setSummary(null); setFailed(false);
    if (query) void (async () => {
      const isReview = step === "consent";
      const r = await post(isReview ? "/api/identity/preview" : "/api/identity/request", { oauth_query: query }, ctrl.signal);
      if (!r.ok) throw new Error();
      const next = (isReview ? consentSummary : requestSummary).parse(await r.json());
      if (!ctrl.signal.aborted) setSummary(next);
    })().catch(() => { if (!ctrl.signal.aborted) setFailed(true); });
    return () => { ctrl.abort(); decision.current?.abort(); };
  }, [step, query]);

  const review = summary && "consentTicket" in summary ? summary as Review : null;
  async function decide(accept: boolean) {
    if (decision.current || !review || !query) return;
    const ctrl = new AbortController();
    decision.current = ctrl;
    setBusy(true);
    try {
      const r = await post("/api/auth/oauth2/consent", { accept, oauth_query: query }, ctrl.signal, review.consentTicket);
      if (!r.ok) throw new Error();
      const url = consentDestination(await r.json(), review.redirectUri);
      if (!url) throw new Error();
      if (!ctrl.signal.aborted) navigate(url);
    } catch {
      // The response might have been lost after approval. Never resubmit the same decision automatically.
      if (!ctrl.signal.aborted) { setFailed(true); setSummary(null); }
    }
  }

  return <main lang={language} className="mx-auto min-h-dvh w-full max-w-xl px-4 py-4 text-foreground sm:py-12">
    <header className="mb-5 flex min-h-11 items-center justify-between gap-3"><BrandWordmark /><PublicPreferences /></header>
    <div className="rounded-2xl border border-border bg-card p-5 shadow-(--shadow-card) sm:p-8">
      <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight"><Fingerprint aria-hidden="true" className="size-6 shrink-0 text-primary-text" />{t("botOAuth.identityTitle")}</h1>
      {failed || !query ? <p role="alert" className="mt-4 text-sm leading-6">{t("botOAuth.identityInvalid")}</p> :
        !summary ? <p role="status" className="mt-4 text-sm">{t("common.loading")}</p> : <>
          <div className="my-4 grid min-w-0 gap-2 rounded-xl border border-border bg-muted/40 p-4">
            <dl className="min-w-0 space-y-3">
              <div><dt className="text-sm text-muted-foreground">{t("botOAuth.name")}</dt><dd className="wrap-anywhere font-semibold"><bdi>{summary.name}</bdi></dd></div>
              <div><dt className="text-sm text-muted-foreground">{t("botOAuth.redirect")}</dt><dd dir="ltr" className="mt-1 wrap-anywhere"><strong>{new URL(summary.redirectUri).host}</strong><span className="block text-xs text-muted-foreground">{summary.redirectUri}</span></dd></div>
              {review && <div><dt className="text-sm text-muted-foreground">{t("nav.groupAccount")}</dt><dd className="wrap-anywhere font-semibold"><bdi>{review.account.name}</bdi></dd></div>}
            </dl>
          </div>
          {step === "login" ? <><SignInForm identityFlow /><PasskeySignInButton identityFlow /><OAuthButtons identityFlow /><ForgotPasswordLink /></> :
            review && <>
              <p className="text-sm leading-6">{t("botOAuth.identityReview")}</p>
              <ul className="my-3 list-disc space-y-1 ps-5 text-sm"><li>{t("botOAuth.identitySubject")}</li>
                {review.scopes.includes("profile") && <li>{t("botOAuth.identityProfile")}</li>}</ul>
              <div className="mt-6 grid gap-2 sm:grid-cols-2" aria-busy={busy}>
                <Button type="button" className="min-h-11" variant="outline" disabled={busy} onClick={() => void decide(false)}>{t("chat.decline")}</Button>
                <Button type="button" className="min-h-11" disabled={busy} onClick={() => void decide(true)}>{t("chat.accept")}</Button>
              </div>
            </>}
        </>}
    </div>
  </main>;
}
