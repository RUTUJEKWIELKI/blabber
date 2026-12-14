import { render } from "@testing-library/react";
import { Alert } from "@blabber/ui/components/alert";
import { Avatar, AvatarFallback } from "@blabber/ui/components/avatar";
import { Badge } from "@blabber/ui/components/badge";
import { buttonVariants, IconButton } from "@blabber/ui/components/button";
import { Checkbox } from "@blabber/ui/components/checkbox";
import { Input } from "@blabber/ui/components/input";
import { RadioGroup, RadioGroupItem } from "@blabber/ui/components/radio-group";
import { Select } from "@blabber/ui/components/select";
import { Switch } from "@blabber/ui/components/switch";
import { Tabs, TabsList, TabsTrigger } from "@blabber/ui/components/tabs";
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

    expect(root.getPropertyValue("--background").trim()).toBe("#F7F8FA");
    expect(root.getPropertyValue("--card").trim()).toBe("#FFFFFF");
    expect(root.getPropertyValue("--sidebar").trim()).toBe("#F2F3F5");
    expect(root.getPropertyValue("--border").trim()).toBe("#E8EAED");
    expect(root.getPropertyValue("--primary").trim()).toBe("#149BF3");
    expect(root.getPropertyValue("--control-border").trim()).toBe("#667085");
    expect(root.getPropertyValue("--font-sans").replace(/\s+/g, " ").trim()).toBe('"Inter Variable", Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif');
    expect(root.getPropertyValue("--spacing").trim()).toBe("0.25rem");
    expect(root.getPropertyValue("--radius-control").trim()).toBe("0.625rem");
    expect(root.getPropertyValue("--radius-panel").trim()).toBe("0.875rem");
    expect(root.getPropertyValue("--radius-avatar").trim()).toBe("50%");

    expect(contrastRatio("#101828", "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    // Secondary/muted text is AA on every light surface, not just white.
    expect(root.getPropertyValue("--text-secondary").trim()).toBe("#5F6B7A");
    expect(root.getPropertyValue("--text-muted").trim()).toBe("#5F6B7A");
    for (const surface of ["#FFFFFF", "#F7F8FA", "#F2F3F5", "#F0F3F7"]) {
      expect(contrastRatio("#5F6B7A", surface)).toBeGreaterThanOrEqual(4.5);
    }
    // White on the reference accent #149BF3 is 3.0:1; primary buttons use bold 15-17px text.
    expect(contrastRatio("#FFFFFF", "#149BF3")).toBeGreaterThanOrEqual(2.99);
    // Primary-hover is used for semibold links/buttons, not small body text.
    expect(contrastRatio("#0788DB", "#FFFFFF")).toBeGreaterThanOrEqual(3.7);
    expect(root.getPropertyValue("--font-display").trim()).toContain("Inter");

    document.documentElement.classList.add("dark");
    const dark = getComputedStyle(document.documentElement);

    expect(contrastRatio("#F2F4F7", "#15181D")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#A6B0BE", "#1D2128")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#FFFFFF", "#149BF3")).toBeGreaterThanOrEqual(2.99);
    expect(dark.getPropertyValue("--background").trim()).toBe("#15181D");
    expect(dark.getPropertyValue("--primary").trim()).toBe("#149BF3");
    // Elevated is one step above card in dark; popover follows it.
    expect(dark.getPropertyValue("--surface-elevated").trim()).toBe("#242A33");
    expect(dark.getPropertyValue("--popover").trim()).toBe("#242A33");
    expect(contrastRatio("#A6B0BE", "#242A33")).toBeGreaterThanOrEqual(4.5);
  });

  it("status tokens are AA text on card, page and their subtle tint in both themes", () => {
    const check = (style: CSSStyleDeclaration, surfaces: string[]) => {
      for (const name of ["success", "warning", "info", "destructive"]) {
        const color = style.getPropertyValue(`--${name}`).trim();
        const subtle = style.getPropertyValue(`--${name}-subtle`).trim();
        const onSolid = style.getPropertyValue(`--${name}-foreground`).trim();
        expect(color).toMatch(/^#[0-9A-F]{6}$/);
        for (const surface of surfaces) {
          expect(contrastRatio(color, surface)).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrastRatio(color, subtle)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(onSolid, color)).toBeGreaterThanOrEqual(4.5);
      }
    };

    const root = getComputedStyle(document.documentElement);
    check(root, ["#FFFFFF", "#F7F8FA"]);
    expect(root.getPropertyValue("--border-strong").trim()).toBe("#D0D5DD");
    expect(root.getPropertyValue("--scrim").trim()).toContain("rgb(16 24 40");

    document.documentElement.classList.add("dark");
    const dark = getComputedStyle(document.documentElement);
    check(dark, ["#1D2128", "#15181D", "#242A33"]);
    expect(dark.getPropertyValue("--border-strong").trim()).toBe("#3A424E");
  });

  it("non-colour scale tokens exist (type, spacing, radius, icon, motion, layers, targets)", () => {
    const root = getComputedStyle(document.documentElement);
    const expected: Record<string, string> = {
      "--text-meta": "0.8125rem",
      "--text-body": "0.9375rem",
      "--text-section": "1.0625rem",
      "--text-title": "1.375rem",
      "--font-weight-heading": "650",
      "--leading-body": "1.45",
      "--space-page": "1rem",
      "--space-section": "1.5rem",
      "--radius-popover": "0.75rem",
      "--radius-dialog": "1rem",
      "--radius-bubble": "1.125rem",
      "--radius-pill": "999px",
      "--icon-md": "1rem",
      "--icon-lg": "1.25rem",
      "--duration-fast": "150ms",
      "--duration-normal": "200ms",
      "--duration-slow": "300ms",
      "--target-min": "2.75rem",
      "--focus-ring-width": "2px",
      "--layer-overlay": "50",
      "--layer-popover": "60",
      "--layer-tooltip": "70",
      "--layer-toast": "90",
      "--breakpoint-md": "48rem",
      "--breakpoint-xl": "80rem",
    };
    for (const [name, value] of Object.entries(expected)) {
      expect(root.getPropertyValue(name).trim(), name).toBe(value);
    }
    expect(root.getPropertyValue("--ease-out").trim()).toContain("cubic-bezier");
    // jsdom resolves env(safe-area-inset-bottom, 0px) to its fallback.
    expect(root.getPropertyValue("--safe-bottom").trim()).toBe("0px");
    expect(root.getPropertyValue("--app-height").trim()).toBe("100dvh");
  });

  it("primitives share tokens, 44px targets and accessible names", () => {
    const { container, getByLabelText, getByRole } = render(
      createElement(
        "div",
        null,
        createElement(IconButton, { label: "Close" }, "x"),
        createElement(Select, { "aria-label": "Sort" }, createElement("option", null, "New")),
        createElement(Switch, { "aria-label": "Notifications" }),
        createElement(Checkbox, { "aria-label": "Agree" }),
        createElement(
          RadioGroup,
          { "aria-label": "Visibility", defaultValue: "public" },
          createElement(RadioGroupItem, { value: "public", "aria-label": "Public" }),
        ),
        createElement(Badge, { variant: "success" }, "Verified"),
        createElement(Alert, { variant: "destructive" }, "Something failed"),
        createElement(Avatar, null, createElement(AvatarFallback, null, "BH")),
        createElement(
          Tabs,
          { defaultValue: "posts" },
          createElement(
            TabsList,
            null,
            createElement(TabsTrigger, { value: "posts" }, "Posts"),
          ),
        ),
      ),
    );

    expect(getByLabelText("Close").className).toContain("size-11");
    const select = getByLabelText("Sort");
    expect(select.className).toContain("min-h-11");
    expect(select.className).toContain("rounded-(--radius-control)");
    expect(select.className).toContain("border-input");
    expect(getByRole("switch").className).toContain("after:-inset-y-2");
    expect(getByRole("checkbox").className).toContain("after:-inset-y-3");
    expect(getByRole("radio").className).toContain("after:-inset-3");
    expect(container.querySelector('[data-slot="badge"]')?.className).toContain(
      "bg-success-subtle",
    );
    expect(getByRole("alert").className).toContain("bg-destructive-subtle");
    expect(container.querySelector('[data-slot="avatar"]')?.className).toContain("size-10");
    expect(getByRole("tab").className).toContain("min-h-11");
    // Primary hover comes from the token, not a black color-mix.
    expect(buttonVariants()).toContain("hover:bg-primary-hover");
    expect(buttonVariants()).not.toContain("color-mix");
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
