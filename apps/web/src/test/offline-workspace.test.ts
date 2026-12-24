import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { SUPPORTED_LANGUAGES } from "../lib/preferences";

const source = readFileSync("public/offline.js", "utf8");

function openOffline(tags: string[], stored: string | null, theme: string, deny = false) {
  const elements = new Map<string, { textContent: string; addEventListener: ReturnType<typeof vi.fn> }>();
  const document = { documentElement: { lang: "", dataset: {} as Record<string, string> }, title: "", getElementById(id: string) {
    if (!elements.has(id)) elements.set(id, { textContent: "", addEventListener: vi.fn() });
    return elements.get(id)!;
  } };
  const reload = vi.fn();
  runInNewContext(source, {
    document, navigator: { languages: tags }, window: { location: { reload } },
    localStorage: { getItem(key: string) { if (deny) throw new Error("storage unavailable"); return key === "vite-ui-theme" ? theme : stored; } },
  });
  return { document, elements, reload };
}

describe("standalone offline workspace", () => {
  it.each(SUPPORTED_LANGUAGES)("uses the stored %s language without network or React", (language) => {
    const { document, elements } = openOffline(["en"], language, "dark");
    expect(document.documentElement.lang).toBe(language);
    expect(document.documentElement.dataset.theme).toBe("dark");
    for (const id of ["offline-heading", "offline-body", "offline-retry"]) expect(elements.get(id)?.textContent.trim()).toBeTruthy();
  });

  it("falls back to the device script, tolerates denied storage, and never retries without a click", () => {
    const { document, elements, reload } = openOffline(["zh-TW"], null, "light", true);
    expect(document.documentElement.lang).toBe("zh-Hant");
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(reload).not.toHaveBeenCalled();
    const [event, handler] = elements.get("offline-retry")!.addEventListener.mock.calls[0]!;
    expect(event).toBe("click"); handler(); expect(reload).toHaveBeenCalledTimes(1);
  });
});
