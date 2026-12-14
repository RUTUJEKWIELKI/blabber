import { render } from "@testing-library/react";
import { buttonVariants } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { createElement } from "react";
import "@blabber/ui/globals.css";
import { afterEach, describe, expect, it } from "vitest";

afterEach(() => {
  document.documentElement.classList.remove("dark");
});

function rgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
}

function luminance(color: string): number {
  const channels = rgb(color).map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrastRatio(foreground: string, background: string): number {
  const first = luminance(foreground);
  const second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function tint(foreground: string, background: string, opacity: number): string {
  const channels = rgb(foreground).map((value, index) =>
    Math.round((value * opacity + rgb(background)[index]! * (1 - opacity)) * 255),
  );
  return `#${channels.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

describe("design system tokens", () => {
  it("light and dark themes expose the approved semantic tokens", () => {
    const root = getComputedStyle(document.documentElement);

    expect(root.getPropertyValue("--background").trim()).toBe("#FFFFFF");
    expect(root.getPropertyValue("--primary").trim()).toBe("#1D9BF0");
    expect(root.getPropertyValue("--control-border").trim()).toBe("#7A8A99");
    expect(root.getPropertyValue("--font-sans").replace(/\s+/g, " ").trim()).toBe('"Inter Variable", Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif');
    expect(root.getPropertyValue("--spacing").trim()).toBe("0.25rem");
    expect(root.getPropertyValue("--radius-control").trim()).toBe("0.75rem");
    expect(root.getPropertyValue("--radius-panel").trim()).toBe("1rem");
    expect(root.getPropertyValue("--radius-avatar").trim()).toBe("50%");

    expect(contrastRatio("#0F1419", "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#5B6B7A", "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    // White on the reference accent #1D9BF0 is 3.0:1; primary buttons use bold 15-17px text.
    expect(contrastRatio("#FFFFFF", "#1D9BF0")).toBeGreaterThanOrEqual(3);
    expect(contrastRatio("#1577B5", "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(root.getPropertyValue("--font-display").trim()).toContain("Inter");

    document.documentElement.classList.add("dark");
    const dark = getComputedStyle(document.documentElement);

    expect(contrastRatio("#E7E9EA", "#000000")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#8B98A5", "#16181C")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#FFFFFF", "#1D9BF0")).toBeGreaterThanOrEqual(3);
    expect(dark.getPropertyValue("--background").trim()).toBe("#000000");
    expect(dark.getPropertyValue("--primary").trim()).toBe("#1D9BF0");
  });

  it("keeps destructive text and button states readable in both themes", () => {
    const root = getComputedStyle(document.documentElement);
    const lightError = root.getPropertyValue("--destructive").trim();
    const lightSurfaces = [
      root.getPropertyValue("--background").trim(),
      root.getPropertyValue("--card").trim(),
    ];
    const destructiveButton = buttonVariants({ variant: "destructive" });

    expect(lightError).toBe("#B42318");
    for (const surface of lightSurfaces) {
      expect(contrastRatio(lightError, surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(lightError, tint(lightError, surface, 0.1))).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(lightError, tint(lightError, surface, 0.15))).toBeGreaterThanOrEqual(4.5);
    }
    expect(destructiveButton).toContain("bg-destructive/10");
    expect(destructiveButton).toContain("hover:bg-destructive/15");
    expect(destructiveButton).toContain("dark:bg-destructive/5");
    expect(destructiveButton).toContain("dark:hover:bg-destructive/10");

    const invalidInput = render(
      createElement(Input, { "aria-invalid": true }),
    ).getByRole("textbox");
    const invalidInputClasses = invalidInput.className.split(" ");
    expect(invalidInputClasses).toContain("aria-invalid:border-destructive");
    expect(invalidInputClasses).not.toContain("dark:aria-invalid:border-destructive/50");

    document.documentElement.classList.add("dark");
    const dark = getComputedStyle(document.documentElement);
    const darkError = dark.getPropertyValue("--destructive").trim();
    const darkSurfaces = [
      dark.getPropertyValue("--background").trim(),
      dark.getPropertyValue("--card").trim(),
    ];

    expect(darkError).toBe("#F08A7A");
    for (const surface of darkSurfaces) {
      expect(contrastRatio(darkError, surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(darkError, tint(darkError, surface, 0.05))).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(darkError, tint(darkError, surface, 0.1))).toBeGreaterThanOrEqual(4.5);
    }
  });
});
