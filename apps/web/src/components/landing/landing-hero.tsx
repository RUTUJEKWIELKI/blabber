import { LandingDemo } from "@/components/landing-demo";
import { useI18n } from "@/lib/i18n";
import { productLandingCopy } from "@/lib/i18n/product-landing";

import { AccessLink, type LandingAccess, SignInLink } from "./landing-actions";

export function LandingHero({ access }: { access: LandingAccess }) {
  const { t, language } = useI18n();
  const copy = productLandingCopy(language);

  return (
    <section aria-labelledby="landing-title" className="product-launch">
      <div className="product-launch-inner">
        <header className="product-intro">
          <h1 id="landing-title">
            {copy.headline}{" "}
            <span className="product-intro-accent">
              {copy.continuation}
              <svg aria-hidden="true" viewBox="0 0 360 12" preserveAspectRatio="none" className="landing-ink">
                <path d="M2 9Q170 -4 358 6" fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
              </svg>
            </span>
          </h1>
          <p>{copy.summary}</p>
          {access === "pending" ? (
            <p role="status" className="product-intro-actions">{t("landing.checkingAccount")}</p>
          ) : (
            <div className="product-intro-actions">
              <AccessLink access={access} className="product-action product-action-main" showArrow />
              {access === "member"
                ? <a href="#podglad" className="product-action product-action-next">{t("landing.preview")}</a>
                : <SignInLink className="product-action product-action-next" />}
            </div>
          )}
        </header>

        <LandingDemo />
      </div>
    </section>
  );
}
