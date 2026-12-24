import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { compareCopy } from "@/lib/i18n/compare";
import { ALTERNATIVES, COMPARISON_REVIEWED_ON, PLATFORMS, TOPICS, type PlatformId } from "@/lib/platform-comparison";
import { SUPPORTED_LANGUAGES } from "@/lib/preferences";
import { PlatformComparison } from "./platform-comparison";

describe("public platform comparison", () => {
  it.each(SUPPORTED_LANGUAGES)("provides every observation and source label in %s", (language) => {
    const copy = compareCopy(language);
    expect(copy.navLabel.trim()).not.toBe("");
    expect(copy.sourceLabel.trim()).not.toBe("");
    for (const id of ["incommon", ...ALTERNATIVES] as PlatformId[]) {
      for (const topic of TOPICS) {
        expect(copy.details[id][topic].trim()).not.toBe("");
        if (language !== "en") expect(copy.details[id][topic]).not.toBe(compareCopy("en").details[id][topic]);
      }
    }
  });

  it("uses links to first-party sources and pins Incommon observations to a revision", () => {
    const hosts = { incommon: "github.com", x: "help.x.com", facebook: "about.fb.com", bluesky: "bsky.social" };
    for (const id of ["incommon", ...ALTERNATIVES] as PlatformId[]) {
      for (const topic of TOPICS) {
        const url = new URL(PLATFORMS[id][topic]);
        expect(url.protocol).toBe("https:");
        expect(url.hostname).toBe(hosts[id]);
        if (id === "incommon") expect(url.pathname).toMatch(/^\/RUTUJEKWIELKI\/blabber\/blob\/[0-9a-f]{40}\//);
      }
    }
  });

  it("compares the selected platform without removing Incommon or retaining another platform's sources", () => {
    const { container, rerender } = render(<PlatformComparison language="pl" />);
    expect(screen.getByRole("group", { name: compareCopy("pl").picker })).toBeVisible();
    expect(container.querySelector("time")).toHaveAttribute("datetime", COMPARISON_REVIEWED_ON);
    expect(screen.getByRole("radio", { name: "X" })).toBeChecked();
    for (const id of ALTERNATIVES) {
      fireEvent.click(screen.getByRole("radio", { name: PLATFORMS[id].name }));
      const links = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
      expect(links).toEqual(TOPICS.flatMap((topic) => [PLATFORMS.incommon[topic], PLATFORMS[id][topic]]));
      expect(screen.getByText(compareCopy("pl").details[id].feed)).toBeVisible();
    }
    rerender(<PlatformComparison language="ja" />);
    expect(screen.getByRole("radio", { name: "Bluesky" })).toBeChecked();
    expect(screen.getByRole("heading", { name: compareCopy("ja").title })).toBeVisible();
    expect(screen.getByText(compareCopy("ja").details.bluesky.people)).toBeVisible();
  });
});
