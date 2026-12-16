import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { BarChart, errorSourceLabel } from "@/components/admin/shared";
import { formatDateOnly } from "../format";
import { setLanguage } from "../preferences";
import {
  applyLanguageToDocument, I18nProvider, loadDictionary, localizeError, titleKeyForPath, translate, useI18n,
} from "./index";

afterEach(() => {
  setLanguage("en");
  localStorage.removeItem("incommon:language");
  window.history.replaceState(null, "", "/");
  document.title = "";
});

it("leaves detail-route metadata in control of the router on language changes", () => {
  const socialTitle = document.createElement("meta");
  socialTitle.setAttribute("property", "og:title");
  socialTitle.content = "A particular post";
  document.head.append(socialTitle);
  try {
    for (const pathname of ["/posts/post-1", "/users/user-1", "/users/by-username/example"]) {
      window.history.replaceState(null, "", pathname);
      document.title = "Detail title";
      applyLanguageToDocument("pl");
      expect(document.documentElement.lang).toBe("pl");
      expect(document.title).toBe("Detail title");
      expect(socialTitle.content).toBe("A particular post");
    }
  } finally {
    socialTitle.remove();
  }
});

describe("language changes on utility screens", () => {
  it("uses route-specific titles even for nested and lazy-loaded routes", async () => {
    const titles = {
      "/admin": "title.admin", "/messages": "title.messages",
      "/messages/abc": "title.messages", "/ask": "title.ask", "/projects": "title.projects",
      "/personalize/": "beta5.titlePersonalize", "/onboarding": "design.onboardingTitle",
      "/time-capsule": "title.timeCapsule", "/media": "beta5.titleMedia",
      "/friends": "social.titleFriends", "/common": "beta5.titleCommon",
      "/live": "live.pageTitle", "/daily": "title.daily", "/help": "beta7.titleHelp",
      "/changelog": "beta7.titleChangelog", "/forgot-password": "title.forgotPassword",
      "/reset-password?token=example": "title.resetPassword", "/constructor": "meta.title",
    };
    for (const [path, title] of Object.entries(titles)) expect(titleKeyForPath(path), path).toBe(title);

    window.history.replaceState(null, "", "/personalize");
    setLanguage("en");
    render(<I18nProvider>{null}</I18nProvider>);
    expect(document.title).toBe(translate("en", "beta5.titlePersonalize"));
    await act(async () => { setLanguage("fr"); await loadDictionary("fr"); });
    expect(document.title).toBe(translate("fr", "beta5.titlePersonalize"));
    expect(document.title).not.toBe(translate("en", "beta5.titlePersonalize"));
  });

  it("localizes chart captions, accessible counts and errors without changing identifiers", () => {
    function Admin() {
      const { t } = useI18n();
      return (
        <>
          <select><option value="server">{errorSourceLabel("server", t)}</option></select>
          <BarChart data={[{ date: "2026-03-01", count: 12345 }]} />
        </>
      );
    }
    setLanguage("pl");
    render(<I18nProvider><Admin /></I18nProvider>);
    expect(screen.getByRole("option", { name: "Serwer" })).toHaveAttribute("value", "server");
    expect(screen.getByRole("img")).toHaveAccessibleName(
      `${formatDateOnly("2026-03-01", "pl")}: ${new Intl.NumberFormat("pl").format(12345)}`,
    );
    expect(localizeError("pl", new Error("That badge slug already exists")))
      .toBe("Inna odznaka ma już ten identyfikator.");
    for (const unknown of ["Internal details", "constructor", "__proto__"]) {
      expect(localizeError("pl", new Error(unknown))).toBe(translate("pl", "error.generic"));
    }
  });
});
