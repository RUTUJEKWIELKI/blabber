import { ChevronDown, LifeBuoy, Search } from "lucide-react";
import { useState } from "react";
import styles from "@/components/public-support.module.css";
import { useMutation } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";

import { PublicShell } from "@/components/beta7/public-shell";
import { authClient } from "@/lib/auth-client";
import { HELP_FAQ, writeLocalTourState } from "@/lib/beta7";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/help")({
  component: HelpPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "beta7.titleHelp") }] }),
});

function HelpPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const term = query.trim().toLocaleLowerCase();
  const items = HELP_FAQ.filter(({ qKey, aKey }) => !term || [t(qKey), t(aKey)].some(value => value.toLocaleLowerCase().includes(term)));
  const { data: session } = authClient.useSession();
  const resetTour = useMutation(trpc.beta.setTourState.mutationOptions());

  return (
    <PublicShell>
      <section className={styles.support} aria-labelledby="help-title">
        <header className={styles.helpHeading}>
          <div className={styles.icon} aria-hidden="true"><LifeBuoy size={22} /></div>
          <div>
            <h1 id="help-title">{t("beta7.helpTitle")}</h1>
            <p className={styles.intro}>{t("beta7.helpBody")}</p>
          </div>
        </header>
        <label className={styles.search}>
          <Search size={18} aria-hidden="true" />
          <span className="sr-only">{t("nav.search")}</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("nav.search")} />
        </label>
        <div className={styles.faq}>
          {items.map(item => (
            <details key={item.qKey}>
              <summary>{t(item.qKey)}<ChevronDown size={18} aria-hidden="true" /></summary>
              <p>{t(item.aKey)}</p>
            </details>
          ))}
          {!items.length && <p role="status" className={styles.intro}>{t("chat.noResults")}</p>}
        </div>
      </section>
      <nav aria-label={t("beta7.navHelp")} className={styles.links}>
        <Link
          to="/changelog"
          className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("beta7.navChangelog")}
        </Link>
        <Link
          to="/status"
          className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("nav.status")}
        </Link>
        {session ? (
          <button
            type="button"
            className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={() => {
              writeLocalTourState(window.localStorage, {
                step: 0,
                dismissed: false,
                completed: false,
              });
              resetTour.mutate(
                { reset: true },
                { onSettled: () => void navigate({ to: "/home" }) },
              );
            }}
          >
            {t("beta7.helpTourRestart")}
          </button>
        ) : null}
      </nav>
    </PublicShell>
  );
}
