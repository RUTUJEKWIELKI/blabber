import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { appearanceWorkbenchCopy } from "@/lib/i18n/appearance-workbench";
import { SUPPORTED_LANGUAGES } from "@/lib/preferences";
import { DEFAULT_PERSONALIZATION } from "@/lib/beta5";
import { markPersonalizationThemeApplied, migrateThemePreferences } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "reader" } } }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
}));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("./beta7/chrome", () => ({ Beta7Chrome: () => null }));
vi.mock("./account/account-section", () => ({ AccountSecuritySection: () => null }));
vi.mock("./account/passkey-section", () => ({ PasskeySection: () => null }));
vi.mock("./account/trash-section", () => ({ TrashSection: () => null }));
vi.mock("./settings-sections", async (importOriginal) => ({
  ...await importOriginal<typeof import("./settings-sections")>(),
  AccountSection: () => null, AuthorStatsSection: () => null, DiscoverySection: () => null,
  ProfileExtrasSection: () => null, SafetySection: () => null,
}));

const save = vi.fn<(input: unknown) => Promise<Response>>();

beforeEach(() => {
  localStorage.clear();
  migrateThemePreferences();
  markPersonalizationThemeApplied();
  localStorage.setItem("incommon:language", "en");
  save.mockReset();
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url.includes("personalizationSave")) return save(JSON.parse(String(init.body))["0"]);
    if (url.includes("beta5.personalization")) return Promise.resolve(Response.json([{ result: { data: DEFAULT_PERSONALIZATION } }]));
    return Promise.resolve(Response.json([{ result: { data: null } }]));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  document.documentElement.style.removeProperty("--primary");
  delete document.documentElement.dataset.reduceMotion;
});

async function openAppearance(primary?: string, cached = true) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (cached) queryClient.setQueryData(trpc.beta5.personalization.queryKey(), {
    ...DEFAULT_PERSONALIZATION, theme: { primary, radius: 16 }, updatedAt: null,
  });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/settings?section=appearance"] }),
    context: { queryClient, trpc },
  });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return within(await screen.findByRole("tabpanel", { name: "Appearance" }));
}

describe("Settings → Appearance", () => {
  it("labels the local reading sample in every supported language without adding fake feed actions", async () => {
    const panel = await openAppearance();
    const sample = panel.getByText(appearanceWorkbenchCopy("en").preview).closest("figure")!;
    expect(sample).toHaveTextContent(appearanceWorkbenchCopy("en").sample);
    expect(within(sample).queryByRole("button")).toBeNull();
    expect(panel.getByRole("link", { name: "Personalize" })).toHaveAccessibleDescription(/sync them to your account/);
    const user = userEvent.setup();
    await user.click(panel.getByRole("combobox", { name: "Language" }));
    await user.click(await screen.findByRole("option", { name: "Polski" }));
    expect(sample).toHaveTextContent(appearanceWorkbenchCopy("pl").sample);
    for (const language of SUPPORTED_LANGUAGES) {
      expect(Object.values(appearanceWorkbenchCopy(language))).toHaveLength(5);
      expect(Object.values(appearanceWorkbenchCopy(language)).every(value => value.trim().length > 0)).toBe(true);
    }
    expect(new Set(SUPPORTED_LANGUAGES.map(language => appearanceWorkbenchCopy(language).sample)).size).toBeGreaterThan(20);
  });

  it("blocks only synced color choices on a failed account read and recovers on retry", async () => {
    let offline = true;
    vi.stubGlobal("fetch", (url: string) => {
      if (url.includes("personalization")) {
        if (offline) return Promise.reject(new Error("offline"));
        return Promise.resolve(Response.json([{ result: { data: DEFAULT_PERSONALIZATION } }]));
      }
      return Promise.resolve(Response.json([{ result: { data: null } }]));
    });
    const panel = await openAppearance(undefined, false);
    expect(await panel.findByRole("alert")).toHaveTextContent(/could not load/i);
    const clay = panel.getByRole("button", { name: "Clay" });
    expect(clay).toBeDisabled();
    expect(panel.getByRole("radio", { name: "Dark" })).toBeEnabled();
    offline = false;
    await userEvent.click(panel.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(clay).toBeEnabled());
  });

  it("supports keyboard theme selection, density previews and adjacent local controls", async () => {
    const user = userEvent.setup();
    const panel = await openAppearance();
    const light = panel.getByRole("radio", { name: "Light" });
    expect(light).toBeChecked();
    light.focus();
    await user.keyboard("{ArrowRight}");
    expect(panel.getByRole("radio", { name: "Dark" })).toBeChecked();
    expect(localStorage.getItem("vite-ui-theme")).toBe("dark");
    await user.click(panel.getByRole("radio", { name: "Compact" }));
    await user.click(panel.getByRole("radio", { name: "High" }));
    await user.click(panel.getByRole("radio", { name: "L" }));
    await user.click(panel.getByRole("radio", { name: "Absolute" }));
    await user.click(panel.getByRole("switch", { name: "Notification sound" }));
    expect(document.documentElement.dataset).toMatchObject({ density: "compact", contrast: "high", textSize: "l" });
    expect(localStorage.getItem("incommon:time-format")).toBe("absolute");
    expect(localStorage.getItem("incommon:sound-notifications")).toBe("true");
    expect(save).not.toHaveBeenCalled();
  });

  it("applies the local animation preference immediately from the keyboard", async () => {
    localStorage.setItem("incommon:reduce-motion", "true");
    const user = userEvent.setup();
    const panel = await openAppearance();
    const toggle = panel.getByRole("switch", { name: "Reduce animations" });
    expect(toggle).toBeChecked();
    expect(document.documentElement.dataset.reduceMotion).toBe("true");

    toggle.focus();
    await user.keyboard(" ");
    expect(toggle).not.toBeChecked();
    expect(document.documentElement.dataset.reduceMotion).toBe("false");
    expect(localStorage.getItem("incommon:reduce-motion")).toBe("false");

    await user.keyboard(" ");
    expect(toggle).toBeChecked();
    expect(document.documentElement.dataset.reduceMotion).toBe("true");
    expect(localStorage.getItem("incommon:reduce-motion")).toBe("true");
    expect(save).not.toHaveBeenCalled();
  });

  it("restores the selected browser-only wallpaper and the translated language picker", async () => {
    const user = userEvent.setup();
    const panel = await openAppearance();
    const background = panel.getByRole("switch", { name: "App background" });
    expect(background).not.toBeChecked();
    await user.click(background);
    await user.click(panel.getByRole("radio", { name: "Dusk" }));
    await user.click(background);
    expect(document.documentElement.dataset.wallpaper).toBe("off");
    expect(panel.queryByRole("radio", { name: "Dusk" })).not.toBeInTheDocument();
    await user.click(background);
    expect(panel.getByRole("radio", { name: "Dusk" })).toBeChecked();
    expect(document.documentElement.dataset.wallpaper).toBe("dusk");
    await user.click(panel.getByRole("combobox", { name: "Language" }));
    await user.click(await screen.findByRole("option", { name: "Polski" }));
    expect(await panel.findByRole("combobox", { name: "Język" })).toHaveTextContent("Polski");
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps the active custom color until saving succeeds and never overwrites unrelated values", async () => {
    const user = userEvent.setup();
    const panel = await openAppearance("#14b8a6");
    const ink = panel.getByRole("button", { name: "Ink" });
    const request = Promise.withResolvers<Response>();
    save.mockReturnValueOnce(request.promise);
    expect(panel.getByText("Custom")).toBeInTheDocument();
    expect(panel.getByText("#14B8A6")).toBeVisible();
    const presets = panel.getByRole("group", { name: "Accent color" });
    expect(presets).toHaveAccessibleDescription(/removes the synced color/);
    expect(panel.getByRole("link", { name: "Personalize" })).toHaveAttribute("href", "/personalize");
    await user.click(ink);
    await waitFor(() => expect(save).toHaveBeenCalledWith({ ...DEFAULT_PERSONALIZATION, theme: { radius: 16 } }));
    expect(ink).toBeDisabled();
    expect(ink).toHaveAttribute("aria-pressed", "false");
    request.resolve(Response.json([{ result: { data: { saved: true } } }]));
    await waitFor(() => expect(ink).toHaveAttribute("aria-pressed", "true"));
    expect(panel.queryByText("Custom")).not.toBeInTheDocument();
    expect(presets).toHaveAccessibleDescription(/Presets apply to this browser/);
    expect(document.documentElement.dataset.accent).toBe("ink");
  });

  it("does not revive a suppressed legacy theme when choosing a local preset", async () => {
    localStorage.setItem("incommon:theme-redesign-personalization", "pending");
    const user = userEvent.setup();
    const panel = await openAppearance("#14b8a6");
    expect(panel.queryByText("Custom")).not.toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: "Clay" }));
    expect(document.documentElement.dataset.accent).toBe("clay");
    expect(save).not.toHaveBeenCalled();
  });

  it("does not claim a preset was applied if clearing a custom color fails", async () => {
    const user = userEvent.setup();
    const panel = await openAppearance("#14b8a6");
    const clay = panel.getByRole("button", { name: "Clay" });
    save.mockRejectedValueOnce(new Error("offline"));
    await user.click(clay);
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    await waitFor(() => expect(clay).toBeEnabled());
    expect(clay).toHaveAttribute("aria-pressed", "false");
    expect(panel.getByText("Custom")).toBeInTheDocument();
    expect(localStorage.getItem("incommon:accent")).toBe("blue");
  });
});
