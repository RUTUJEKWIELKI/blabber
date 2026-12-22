import { HStack, Stack } from "@astryxdesign/core/Stack";
import { useId, useState } from "react";

import { LandingDemo } from "@/components/landing-demo";
import { useI18n } from "@/lib/i18n";
import { productLandingCopy } from "@/lib/i18n/product-landing";

import { AccessLink, type LandingAccess, SignInLink } from "./landing-actions";
import "./landing-hero.css";

const previewThemes = [
  ["dark", "common.themeDark"],
  ["light", "common.themeLight"],
  ["system", "common.themeSystem"],
] as const;

type PreviewTheme = (typeof previewThemes)[number][0];

export function LandingHero({ access }: { access: LandingAccess }) {
  const { t, language } = useI18n();
  const copy = productLandingCopy(language);
  const themeName = useId();
  // This is a sample window, not a shortcut to changing account preferences.
  const [theme, setTheme] = useState<PreviewTheme>("dark");

  return (
    <section aria-labelledby="landing-title" className="product-launch">
      <div className="product-launch-inner">
        <header className="product-intro">
          <h1 id="landing-title">{copy.headline} <span className="landing-ink">{copy.continuation}</span></h1>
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

        <Stack className="product-preview" data-preview-theme={theme}>
          <HStack
            role="radiogroup"
            aria-label={`${t("landing.preview")}: ${t("common.themeToggle")}`}
            justify="center"
            align="center"
            wrap="wrap"
            gap={2}
            className="product-preview-themes"
          >
            {previewThemes.map(([value, label]) => (
              <label key={value} className="product-preview-option" data-swatch={value}>
                <input
                  type="radio"
                  name={themeName}
                  value={value}
                  checked={theme === value}
                  aria-controls="podglad"
                  onChange={() => setTheme(value)}
                />
                <span aria-hidden="true" className="product-preview-swatch" />
                <bdi>{t(label)}</bdi>
              </label>
            ))}
          </HStack>
          <LandingDemo />
        </Stack>
      </div>
    </section>
  );
}
