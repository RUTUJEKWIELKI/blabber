import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { legalUiCopy } from "@/lib/i18n/legal-ui";
import { legalHead, safeLegalHref, type LegalDocument } from "@/lib/legal-policy";
import { SUPPORTED_LANGUAGES } from "@/lib/preferences";
import { PolicyReader } from "./policy-document";

vi.mock("@/components/beta7/public-shell", () => ({ PublicShell: () => null }));

const document: LegalDocument = {
  reviewedOn: "2026-12-23", effectiveOn: null,
  en: { title: "Test policy", lead: "A draft.", sections: [{ id: "accounts", title: "Accounts", paragraphs: ["Test text."], links: [{ label: "Help", href: "/help" }] }] },
  pl: { title: "Przykładowy dokument", lead: "Projekt.", sections: [{ id: "accounts", title: "Konta", paragraphs: ["Opis."] }] },
};

describe("policy reader", () => {
  it("distinguishes a draft review date from an effective date and identifies the current page", () => {
    const { container } = render(<PolicyReader document={document} language="en" kind="terms" />);
    const navigation = screen.getByRole("navigation", { name: "Policies" });
    expect(within(navigation).getByRole("link", { name: "Terms of use" })).toHaveAttribute("aria-current", "page");
    expect(within(navigation).getByRole("link", { name: "Cookies" })).toHaveAttribute("href", "/cookies");
    expect(screen.getByText(legalUiCopy("en").draftNotice)).toBeVisible();
    expect(container.querySelector("time")).toHaveAttribute("datetime", "2026-12-23");
    expect(screen.queryByText(/effective from/i)).toBeNull();
    expect(legalHead("privacy").meta).toContainEqual({ name: "robots", content: "noindex,follow" });
  });

  it("exposes a matching stable target for every linked heading", async () => {
    const user = userEvent.setup();
    render(<PolicyReader document={document} language="en" kind="terms" />);
    await user.click(screen.getByText("On this page"));
    const link = screen.getByRole("link", { name: "Accounts" });
    expect(link.getAttribute("href")).toBe("#" + screen.getByRole("heading", { name: "Accounts" }).id);
    expect(screen.getByRole("link", { name: "Help" })).toHaveAttribute("href", "/help");
  });

  it("marks the actual content language on fallback and permits switching without overwriting site language", async () => {
    const user = userEvent.setup();
    localStorage.setItem("incommon:language", "ja");
    render(<PolicyReader document={document} language="ja" kind="terms" />);
    expect(screen.getByText(legalUiCopy("ja").fallback)).toBeVisible();
    expect(screen.getByRole("heading", { level: 1 })).toHaveAttribute("lang", "en");
    await user.click(screen.getByRole("combobox", { name: legalUiCopy("ja").documentLanguage }));
    await user.click(screen.getByRole("option", { name: "Polski" }));
    expect(screen.getByRole("heading", { level: 1, name: document.pl.title })).toHaveAttribute("lang", "pl");
    expect(localStorage.getItem("incommon:language")).toBe("ja");
    localStorage.removeItem("incommon:language");
  });

  it("honours Polish by default but a date alone does not publish an effective policy", () => {
    const { container } = render(<PolicyReader document={{ ...document, effectiveOn: "2027-01-01" }} language="pl" kind="privacy" />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveAttribute("lang", "pl");
    expect(container.querySelector('time[datetime="2027-01-01"]')).toBeNull();
    expect(screen.getByText(legalUiCopy("pl").draftNotice)).toBeVisible();
  });

  it("has explicit, nonempty interface labels in every supported language", () => {
    for (const language of SUPPORTED_LANGUAGES) {
      expect(Object.values(legalUiCopy(language)).every((label) => label.trim().length > 0)).toBe(true);
    }
  });

  it("only renders first-party paths or explicit HTTPS destinations without credentials", () => {
    expect(safeLegalHref("/settings?section=privacy")).toBe("/settings?section=privacy");
    expect(safeLegalHref("https://example.org/help")).toBe("https://example.org/help");
    for (const rejected of ["", "//example.org", "/\\bad", "mailto:staff@example.org", "https://x:y@example.org", "javascript:void(0)", "http://example.org", "https:site.invalid", "https://", " /help"]) {
      expect(safeLegalHref(rejected)).toBeUndefined();
    }
  });
});
