import { IconButton } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowUpRight, BookOpen, CodeXml, Copy } from "lucide-react";
import { Fragment, useState } from "react";

import { BotAccountsSection } from "@/components/account/bot-accounts-section";
import { BotTokensSection } from "@/components/account/bot-tokens-section";
import { RoomHeading } from "@/components/room-heading";
import SocialAppShell from "@/components/social-app-shell";
import { getBotApiBaseUrl } from "@/lib/bot-api-url";
import { translate, useI18n, type MessageKey } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/developers")({
  component: DeveloperSettings,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.developers") }] }),
});

const endpoints = [
  { path: "GET /me", scope: null, description: "developers.me" },
  { path: "GET /posts", scope: "posts:read", description: "botTokens.read" },
  { path: "POST /posts", scope: "posts:write", description: "botTokens.write" },
] as const;

function ApiReference() {
  const { t } = useI18n();
  const baseUrl = getBotApiBaseUrl();
  const [notice, setNotice] = useState<MessageKey | null>(null);

  async function copyUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setNotice("account.copied");
    } catch {
      setNotice("share.couldNotCopy");
    }
  }

  return (
    <aside aria-labelledby="bot-api-reference" className="min-w-0 rounded-2xl border border-border bg-card p-4 text-sm shadow-(--shadow-card) sm:p-5 lg:col-span-3">
      <h2 id="bot-api-reference" className="v3-section-title flex items-center gap-2 font-semibold">
        <CodeXml aria-hidden="true" className="size-5 shrink-0 text-primary-text" />
        {t("developers.reference")}
      </h2>
      {baseUrl && (
        <>
          <h3 className="mt-4 font-medium">{t("developers.baseUrl")}</h3>
          <section className="mt-2 flex items-center gap-1 rounded-xl border border-border bg-accent pl-3">
            <code dir="ltr" translate="no" className="min-w-0 flex-1 select-all break-all text-xs leading-5">{baseUrl}</code>
            <IconButton
              type="button"
              label={t("developers.copyUrl")}
              title={t("developers.copyUrl")}
              variant="ghost"
              onClick={() => void copyUrl(baseUrl)}
              onBlur={() => setNotice(null)}
            >
              <Copy aria-hidden="true" />
            </IconButton>
          </section>
          {notice && <p role="status" className="mt-1 text-muted-foreground">{t(notice)}</p>}
        </>
      )}
      <dl className="mt-4">
        {endpoints.map(({ path, scope, description }) => (
          <Fragment key={path}>
            <dt className="flex flex-wrap items-baseline justify-between gap-2 border-t border-border pt-3">
              <code dir="ltr" translate="no" className="font-semibold">{path}</code>
              {scope && <code dir="ltr" translate="no" className="text-xs text-primary-text">{scope}</code>}
            </dt>
            <dd className="mt-1 mb-3 leading-5 text-muted-foreground">{t(description)}</dd>
          </Fragment>
        ))}
      </dl>
      <div className="mt-4 grid gap-2">
        {[
          { path: "/docs/first-bot", label: t("developers.guide") },
          { path: "/docs/bot-oauth", label: `${t("developers.reference")} · ${t("botOAuth.title")}` },
          { path: "/apps#identity-apps", label: t("botOAuth.identityTitle") },
        ].map(({ path, label }) => (
          <a key={path} href={path} className="flex min-h-11 items-center gap-2 rounded-xl bg-accent px-3 py-2 font-semibold text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring">
            <BookOpen aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0 wrap-anywhere">{label}</span>
            <ArrowUpRight aria-hidden="true" className="ms-auto size-4 shrink-0" />
          </a>
        ))}
      </div>
    </aside>
  );
}

function DeveloperSettings() {
  const { t } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const profile = useQuery(trpc.user.profile.queryOptions({ userId: user.id }));

  return (
    <SocialAppShell>
      <article className="mx-auto grid max-w-5xl min-w-0 gap-4 wrap-anywhere py-4 sm:py-6 lg:grid-cols-8 lg:items-start lg:gap-5">
        <header className="lg:col-span-full">
          <Link
            to="/settings"
            search={{ section: "account" }}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg text-sm font-medium text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
            {t("settings.accountTitle")}
          </Link>
          <RoomHeading title={t("nav.developers")} subtitle={t("developers.intro")} icon={CodeXml}
            actions={<Link to="/apps" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-4 font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
              {t("botOAuth.title")}<ArrowUpRight aria-hidden="true" className="size-4" />
            </Link>}
          />
        </header>
        <section className="grid min-w-0 gap-4 [&>section]:mt-0 lg:col-span-5 lg:gap-5">
          <BotAccountsSection ownerId={user.id} />
          <BotTokensSection ownerId={user.id} isPrivate={profile.data?.isPrivate} />
        </section>
        <ApiReference />
      </article>
    </SocialAppShell>
  );
}
