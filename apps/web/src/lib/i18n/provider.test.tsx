import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useMemo } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getLanguage, setLanguage } from "../preferences";
import { I18nProvider, loadDictionary, translate, useI18n } from "./index";

function Label() {
  const { t } = useI18n();
  const label = useMemo(() => t("settings.language"), [t]);
  return <h1>{label}</h1>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setLanguage("en");
  window.localStorage.removeItem("incommon:language");
  document.title = "";
  window.history.replaceState(null, "", "/");
});

describe("public-entry locale updates", () => {
  it("applies lazy translations to memoized text, title and description, including changes in another tab", async () => {
    window.history.replaceState(null, "", "/");
    const meta = document.createElement("meta");
    meta.name = "description";
    document.head.append(meta);
    try {
      setLanguage("pt-BR");
      render(<I18nProvider><Label /></I18nProvider>);
      expect(await screen.findByRole("heading", { name: "Idioma" })).toBeTruthy();
      expect(document.documentElement.lang).toBe("pt-BR");
      await waitFor(() => {
        expect(document.title).toBe(translate("pt-BR", "meta.title"));
        expect(meta.content).toBe(translate("pt-BR", "meta.landingDescription"));
      });

      window.history.replaceState(null, "", "/register");
      act(() => {
        window.localStorage.setItem("incommon:language", "ja");
        window.dispatchEvent(new StorageEvent("storage", { key: "incommon:language" }));
      });
      expect(await screen.findByRole("heading", { name: "言語" })).toBeTruthy();
      await waitFor(() => expect(document.title).toBe("アカウント作成 | incommon"));
      expect(document.documentElement.lang).toBe("ja");
    } finally {
      meta.remove();
    }
  });

  it("keeps the most recent choice even if a previous chunk is still pending", async () => {
    window.history.replaceState(null, "", "/login");
    setLanguage("tr");
    render(<I18nProvider><Label /></I18nProvider>);
    act(() => setLanguage("pl"));
    await act(() => loadDictionary("tr"));
    expect(screen.getByRole("heading", { name: translate("pl", "settings.language") })).toBeTruthy();
    expect(document.title).toBe(translate("pl", "title.signIn"));
    expect(document.documentElement.lang).toBe("pl");
  });

  it("honors a selection in memory if a browser refuses to save it", async () => {
    setLanguage("en");
    render(<I18nProvider><Label /></I18nProvider>);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage unavailable", "SecurityError");
    });
    act(() => setLanguage("it"));
    expect(await screen.findByRole("heading", { name: "Lingua" })).toBeTruthy();
    expect(getLanguage()).toBe("it");
    expect(document.documentElement.lang).toBe("it");
    expect(window.localStorage.getItem("incommon:language")).toBe("en");
  });
});
