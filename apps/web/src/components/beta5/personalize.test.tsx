import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { applyPersonalization, clearPersonalizationTheme, DEFAULT_PERSONALIZATION, type Personalization } from "@/lib/beta5";
import { markPersonalizationThemeApplied, migrateThemePreferences, setAccent, setLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

import { Personalize } from "./personalize";

const root = document.documentElement;
const result = (data: unknown) => Response.json([{ result: { data } }]);
const submit = () => screen.getByRole("button", { name: "Save" });
const accent = () => screen.getByRole("textbox", { name: "Accent color" });
const sample = () => screen.getByRole("img", { name: "Live preview" });

beforeEach(() => {
  localStorage.clear();
  migrateThemePreferences();
  markPersonalizationThemeApplied();
  setLanguage("en");
  setAccent("blue");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  clearPersonalizationTheme();
  delete root.dataset.accent;
});

function open(overrides: Partial<Personalization> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let account = { ...DEFAULT_PERSONALIZATION, ...overrides };
  const read = vi.fn(async () => result(account));
  const write = vi.fn(async (prefs: Personalization) => {
    account = prefs;
    return result({ saved: true });
  });
  // Keep the real query + mutation transport and intercept only HTTP.
  vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
    url.includes("personalizationSave") ? write(JSON.parse(String(init.body))["0"]) : read());
  render(<QueryClientProvider client={client}><Personalize /></QueryClientProvider>);
  return { client, read, write, user: userEvent.setup() };
}

describe("Personalize", () => {
  it("links directly to each editor without submitting the draft", async () => {
    const { user, write } = open();
    const index = await screen.findByRole("navigation", { name: "Personalize" });
    for (const link of within(index).getAllByRole("link")) {
      const target = document.querySelector(link.getAttribute("href")!);
      expect(target).toHaveTextContent(link.textContent!);
      expect(target).toHaveAttribute("tabindex", "-1");
    }
    await user.click(within(index).getByRole("link", { name: "Keyboard shortcuts" }));
    expect(write).not.toHaveBeenCalled();
  });

  it("previews edits locally, accepts a full hex typed one character at a time, and applies only after save", async () => {
    const { user, write } = open();
    await screen.findByRole("img", { name: "Live preview" });
    expect(submit()).toBeDisabled();
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    await user.type(accent(), "#12");
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
    expect(accent()).toBeInvalid();
    expect(submit()).toBeDisabled();
    await user.type(accent(), "abcd");
    expect(accent()).toHaveValue("#12abcd");
    expect(sample().querySelector("circle")).toHaveAttribute("fill", "#12ABCD");
    await user.type(screen.getByRole("textbox", { name: "Background color" }), "efe");
    const slider = screen.getByRole("slider");
    fireEvent.change(slider, { target: { value: "16" } });
    expect(sample().querySelector("rect")).toHaveAttribute("fill", "#EEFFEE");
    expect(sample().querySelector("rect[rx]")).toHaveAttribute("rx", "16");
    expect(slider).toHaveAttribute("aria-valuetext", "16 px");
    expect(root.style.getPropertyValue("--primary")).toBe("");
    expect(write).not.toHaveBeenCalled();
    await user.click(submit());
    await waitFor(() => expect(root.style.getPropertyValue("--primary")).toBe("#12ABCD"));
    expect(write).toHaveBeenCalledWith({
      ...DEFAULT_PERSONALIZATION, theme: { primary: "#12ABCD", background: "#EEFFEE", radius: 16 },
    });
    expect(root.style.getPropertyValue("--ring")).toBe("#12ABCD");
    expect(root.style.getPropertyValue("--background")).toBe("#EEFFEE");
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("keeps a custom accent during a failed keyboard preset save; retry changes only the accent", async () => {
    const initial = { ...DEFAULT_PERSONALIZATION, theme: { primary: "#14b8a6", radius: 16 }, defaultPage: "messages" };
    applyPersonalization(initial);
    const { user, write } = open(initial);
    write.mockRejectedValueOnce(new Error("offline"));
    const blue = await screen.findByRole("radio", { name: "Blue" });
    blue.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: "Clay" })).toBeChecked();
    expect(sample()).toHaveAttribute("data-accent", "clay");
    await user.click(submit());
    await waitFor(() => expect(write).toHaveBeenCalledOnce());
    await waitFor(() => expect(submit()).toBeEnabled());
    expect(root.style.getPropertyValue("--primary")).toBe("#14b8a6");
    expect(root.dataset.accent).toBe("blue");
    await user.click(submit());
    await waitFor(() => expect(root.dataset.accent).toBe("clay"));
    expect(write).toHaveBeenLastCalledWith({ ...initial, theme: { primary: "#B34700", radius: 16 } });
    expect(root.style.getPropertyValue("--primary")).toBe("");
  });

  it("keeps drafts through a refetch and language switch and discards to the latest account values", async () => {
    const { user, write, client } = open();
    await user.click(await screen.findByRole("radio", { name: "Ink" }));
    const current = { ...DEFAULT_PERSONALIZATION, theme: { primary: "#ab12cd" }, updatedAt: null };
    await act(async () => {
      client.setQueryData(trpc.beta5.personalization.queryKey(), current);
      setLanguage("pl");
    });
    const field = screen.getByRole("textbox", { name: "Kolor akcentu" });
    expect(field).toHaveValue("#101828");
    await user.click(screen.getByRole("button", { name: "Odrzuć zmiany" }));
    expect(field).toHaveValue("#ab12cd");
    expect(write).not.toHaveBeenCalled();
  });

  it("prevents identical clock boundaries and validates shortcut collisions; clearing sends no empty key", async () => {
    const { user, write } = open({ shortcuts: { home: "1" } });
    await user.click(await screen.findByRole("switch", { name: "Auto theme by time of day" }));
    const night = screen.getByLabelText("Dark from");
    fireEvent.change(night, { target: { value: "07:00" } });
    expect(night).toBeInvalid();
    expect(submit()).toBeDisabled();
    fireEvent.change(night, { target: { value: "22:30" } });
    const home = screen.getByRole("textbox", { name: "Shortcut for Home" });
    await user.clear(home);
    await user.type(home, "m");
    expect(home).toBeInvalid();
    expect(submit()).toBeDisabled();
    await user.clear(home);
    expect(home).toHaveAttribute("placeholder", "h");
    await user.click(submit());
    await waitFor(() => expect(write).toHaveBeenCalledWith({
      ...DEFAULT_PERSONALIZATION, autoTheme: true, darkStartMin: 1350,
    }));
  });

  it("reorders in the real More group, updates existing hidden links and excludes fixed or privileged links", async () => {
    const { user, write } = open({ hiddenModules: ["daily"] });
    await user.click(await screen.findByText(/Discover/));
    expect(screen.queryByRole("checkbox", { name: "Home" })).toBeNull();
    expect(screen.queryByText("Admin")).toBeNull();
    const daily = screen.getByRole("checkbox", { name: "Daily" });
    expect(daily).not.toBeChecked();
    await user.click(daily);
    await user.click(screen.getByRole("button", { name: "Move Daily up" }));
    const list = within(daily.closest("ol")!);
    expect(list.getAllByRole("checkbox")[0]).toBe(daily);
    await user.click(list.getByRole("checkbox", { name: "Custom feeds" }));
    await user.click(submit());
    await waitFor(() => expect(write).toHaveBeenCalledOnce());
    const data = write.mock.calls[0]![0];
    expect(data.sidebar.order?.slice(0, 2)).toEqual(["daily", "live"]);
    expect(data.hiddenModules).toEqual([]);
    expect(data.sidebar.hidden).toEqual(["feeds"]);
  });

  it("rejects unrelated JSON and imports a file only as a draft until Save", async () => {
    const { user, write } = open({ theme: { primary: "#14b8a6" } });
    const error = vi.spyOn(toast, "error");
    const file = await screen.findByLabelText("Import settings (JSON)", { selector: "input" });
    function upload(source: object) {
      const json = JSON.stringify(source);
      const data = new File([json], "settings.json", { type: "application/json" });
      Object.defineProperty(data, "text", { value: async () => json });
      return user.upload(file, data);
    }
    await upload({ other: "unrelated" });
    await waitFor(() => expect(error).toHaveBeenCalledOnce());
    expect(accent()).toHaveValue("#14b8a6");
    await upload({ defaultPage: "not-an-app-route" });
    await waitFor(() => expect(error).toHaveBeenCalledTimes(2));
    expect(submit()).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: "Clay" }));
    await upload({ theme: { primary: "not-a-color" } });
    await waitFor(() => expect(error).toHaveBeenCalledTimes(3));
    expect(accent()).toHaveValue("#B34700");
    await upload({ theme: { primary: "#101828" }, defaultPage: "bookmarks" });
    await waitFor(() => expect(screen.getByRole("radio", { name: "Ink" })).toBeChecked());
    expect(root.dataset.accent).toBe("blue");
    expect(write).not.toHaveBeenCalled();
    await user.click(submit());
    await waitFor(() => expect(root.dataset.accent).toBe("ink"));
    expect(write).toHaveBeenCalledWith({
      ...DEFAULT_PERSONALIZATION, theme: { primary: "#101828" }, defaultPage: "bookmarks",
    });
  });

  it("hides the form on a failed read instead of writing defaults and offers a retry", async () => {
    const { user, read, write } = open({ theme: { primary: "#ab12cd" } });
    read.mockRejectedValueOnce(new Error("offline"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("textbox", { name: "Accent color" })).toHaveValue("#ab12cd");
    expect(write).not.toHaveBeenCalled();
  });

  it("does not revive a suppressed theme on load and can explicitly return to this device’s accent", async () => {
    setAccent("ink");
    localStorage.setItem("incommon:theme-redesign-personalization", "pending");
    const { user, write } = open({ theme: { primary: "#14b8a6", background: "#abcdef" } });
    expect(await screen.findByText(/saved before the redesign/)).toBeInTheDocument();
    expect(write).not.toHaveBeenCalled();
    expect(root.dataset.accent).toBe("ink");
    await user.click(screen.getByRole("button", { name: "Reset theme" }));
    expect(sample()).toHaveAttribute("data-accent", "ink");
    await user.click(submit());
    await waitFor(() => expect(write).toHaveBeenCalledWith(DEFAULT_PERSONALIZATION));
    await waitFor(() => expect(screen.queryByText(/saved before the redesign/)).toBeNull());
    expect(root.dataset.accent).toBe("ink");
  });
});
