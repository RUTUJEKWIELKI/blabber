import { Link } from "@tanstack/react-router";
import { Bookmark, Hash, KeyRound, UserRound } from "lucide-react";
import type { ReactNode } from "react";

import { BrandWordmark } from "@/components/brand-wordmark";
import { PublicPolicyLinks } from "@/components/public-policy-links";
import { PublicPreferences } from "@/components/public-preferences";
import { useI18n } from "@/lib/i18n";
import styles from "./auth-page-shell.module.css";

const entryFeatures = [
  ["auth.shellFeature1", UserRound],
  ["auth.shellFeature2", Bookmark],
  ["auth.shellFeature3", Hash],
] as const;

/** Keep every auth form first in reading order. Recovery is deliberately quieter. */
export default function AuthPageShell({ children, registration = false, recovery = false }: {
  children: ReactNode;
  registration?: boolean;
  recovery?: boolean;
}) {
  const { t, language } = useI18n();
  return (
    <main lang={language} className={styles.page}>
      <a href="#account-form" className={styles.skip}>{t("nav.skipToContent")}</a>
      <header className={styles.top}>
        <Link to="/" className={`${styles.brand} inline-flex min-h-11`}><BrandWordmark /></Link>
        <PublicPreferences />
      </header>
      <div className={styles.workspace} data-register={registration || undefined} data-recovery={recovery || undefined}>
        <div id="account-form" tabIndex={-1} className={`${styles.form} @container/auth`}>
          {recovery && <span className={styles.recoveryMark} aria-hidden="true"><KeyRound size={20} /></span>}
          {children}
        </div>
        {!recovery && <aside className={styles.index} aria-labelledby="entry-heading">
          <div className={styles.leaf} aria-hidden="true"><i /><i /><i /><i /></div>
          <div>
            <h2 id="entry-heading">{t("auth.shellTitle")}</h2>
            <p>{t("auth.shellBody")}</p>
          </div>
          <ul>{entryFeatures.map(([key, Icon]) => <li key={key}><Icon size={18} aria-hidden="true" />{t(key)}</li>)}</ul>
        </aside>}
      </div>
      <footer className="mx-auto w-full max-w-6xl px-5 pb-5 sm:px-8">
        <PublicPolicyLinks className="justify-center" />
      </footer>
    </main>
  );
}
