import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { buttonVariants } from "@blabber/ui/components/button";
import { afterEach, describe, expect, it } from "vitest";

import { applyPersonalization, DEFAULT_PERSONALIZATION } from "@/lib/beta5";
import { I18nProvider } from "@/lib/i18n";

import { PollView } from "./post-extras";
import type { FeedPost } from "./post-card";
import { BANNER_STYLES } from "./profile-header";
import { UserAvatar } from "./user-avatar";

import "@blabber/ui/globals.css";

afterEach(() => {
  document.documentElement.classList.remove("dark");
  window.localStorage.removeItem("incommon:language");
});

describe("global interaction + light/dark QA regressions", () => {
  it("avatar falls back to initials when the image fails to load", () => {
    const { container, rerender } = render(
      <UserAvatar name="Ada Lovelace" image="https://example.invalid/gone.png" />,
    );
    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    fireEvent.error(img!);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("AL")).toBeTruthy();

    // A different image URL is retried, not stuck on the fallback.
    rerender(<UserAvatar name="Ada Lovelace" image="https://example.invalid/new.png" />);
    expect(container.querySelector("img")?.getAttribute("src")).toContain("new.png");
  });

  it("poll bar width is a raw CSS number even in decimal-comma locales", () => {
    window.localStorage.setItem("incommon:language", "pl");
    const post = {
      id: "p1",
      poll: {
        endsAt: null,
        totalVotes: 3,
        myOptionId: null,
        options: [
          { id: "a", label: "Tak", votes: 1, percent: 33.3 },
          { id: "b", label: "Nie", votes: 2, percent: 66.7 },
        ],
      },
    } as unknown as FeedPost;
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider>
          <PollView post={post} />
        </I18nProvider>
      </QueryClientProvider>,
    );
    const bars = [...container.querySelectorAll<HTMLElement>("[aria-hidden='true']")].filter(
      (el) => el.style.width,
    );
    expect(bars.map((el) => el.style.width)).toEqual(["33.3%", "66.7%"]);
    // Visible percent stays localized.
    expect(container.textContent).toContain("33,3%");
  });

  it("banner colours are fixed hues, not theme-flipping tokens", () => {
    // clay was bg-destructive/80 (salmon in dark), ink was
    // bg-foreground (white in dark).
    expect(BANNER_STYLES.clay).toBe("bg-[#9A3B1E]");
    expect(BANNER_STYLES.ink).toBe("bg-[#26221C]");
  });

  it("buttons wrap long labels and keep a reachable disabled cursor", () => {
    const classes = buttonVariants();
    expect(classes).not.toContain("whitespace-nowrap");
    expect(classes).toContain("max-w-full");
    expect(classes).not.toContain("disabled:pointer-events-none");
    expect(classes).toContain("disabled:cursor-not-allowed");
  });

  it("primary-text and shadow tokens exist in both themes", () => {
    const light = getComputedStyle(document.documentElement);
    expect(light.getPropertyValue("--primary-text").trim()).toBe("#0B6FAE");
    expect(light.getPropertyValue("--destructive-foreground").trim()).toBe("#FFFFFF");
    expect(light.getPropertyValue("--shadow-popover").trim()).toContain("16 24 40");
    expect(light.getPropertyValue("--shadow-dialog").trim()).toContain("16 24 40");

    document.documentElement.classList.add("dark");
    const dark = getComputedStyle(document.documentElement);
    expect(dark.getPropertyValue("--primary-text").trim()).toBe("#38AFF7");
    // Solid destructive fills in dark take ink text, not white (2.44:1).
    expect(dark.getPropertyValue("--destructive-foreground").trim()).toBe("#2A0E08");
    expect(dark.getPropertyValue("--shadow-popover").trim()).toContain("0 0 0");
    expect(dark.getPropertyValue("--shadow-dialog").trim()).toContain("0 0 0");
  });

  it("custom accent sets a theme-aware primary-text", () => {
    const root = document.createElement("html");
    applyPersonalization(
      { ...DEFAULT_PERSONALIZATION, theme: { primary: "#123abc" } },
      root,
      new Date(2026, 11, 14, 10, 0),
    );
    expect(root.style.getPropertyValue("--primary-text")).toContain("light-dark(");
    expect(root.style.getPropertyValue("--primary-text")).toContain("#123abc");
  });
});
