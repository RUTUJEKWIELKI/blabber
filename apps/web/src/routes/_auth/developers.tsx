import { IconButton } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowUpRight, BookOpen, CodeXml, Copy } from "lucide-react";
import { Fragment, useState } from "react";

import { BotAccountsSection } from "@/components/account/bot-accounts-section";
import { BotTokensSection } from "@/components/account/bot-tokens-section";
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
    <aside aria-labelledby="bot-api-reference" className="mt-4 min-w-0 rounded-2xl border border-border bg-card p-5 text-sm shadow-(--shadow-card) sm:p-6 lg:col-span-3 lg:mt-6">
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
      <a
        href="https://github.com/RUTUJEKWIELKI/blabber/blob/master/apps/fumadocs/content/docs/first-bot.mdx"
        target="_blank"
        rel="noreferrer noopener"
        className="mt-4 flex min-h-11 items-center gap-2 rounded-xl bg-accent px-3 py-2 font-semibold text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring"
      >
        <BookOpen aria-hidden="true" className="size-4 shrink-0" />
        {t("developers.guide")}
        <ArrowUpRight aria-hidden="true" className="ml-auto size-4 shrink-0" />
      </a>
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
      <article className="mx-auto max-w-5xl min-w-0 wrap-anywhere py-4 sm:py-6 lg:grid lg:grid-cols-8 lg:items-start lg:gap-x-5">
        <header className="lg:col-span-full">
          <Link
            to="/settings"
            search={{ section: "account" }}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg text-sm font-medium text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
            {t("settings.accountTitle")}
          </Link>
          <h1 className="v3-title">{t("nav.developers")}</h1>
          <p className="mt-2 max-w-prose text-sm leading-6 text-muted-foreground">{t("developers.intro")}</p>
        </header>
        <BotAccountsSection ownerId={user.id} />
        <section className="min-w-0 lg:col-span-5">
          <BotTokensSection ownerId={user.id} isPrivate={profile.data?.isPrivate} />
        </section>
        <ApiReference />
      </article>
    </SocialAppShell>
  );
}
