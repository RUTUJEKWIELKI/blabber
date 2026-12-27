import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { CookieNotice, CookiePreferences } from "./cookie-preferences";
import { readPrivacyChoice } from "@/lib/privacy-choice";
import { cookieCopy } from "@/lib/i18n/cookie-copy";
vi.mock("@tanstack/react-router", () => ({ useRouterState: () => window.location.pathname }));
vi.mock("@/lib/i18n", () => ({ useI18n: () => ({ language: "pl", t: (key: string) => key }) }));

const collector = "https://measure.example.test/vitals";
const copy = cookieCopy("pl");
afterEach(() => { cleanup(); localStorage.clear(); window.history.replaceState(null, "", "/"); });
it("does not interrupt users when reporting is unavailable or they are signing in", () => {
  const view = render(<CookieNotice endpoint="" />);
  expect(screen.queryByRole("complementary")).toBeNull();
  window.history.replaceState(null, "", "/identity/consent");
  view.rerender(<CookieNotice endpoint={collector} />);
  expect(screen.queryByRole("button")).toBeNull();
});
it("offers refusal alongside acceptance, with the displayed recipient and a persistent control", () => {
  const view = render(<CookieNotice endpoint={collector} />);
  expect(screen.getByText("https://measure.example.test")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: copy.allow })).toBeVisible();
  expect(screen.getByRole("link", { name: copy.title })).toHaveAttribute("href", "/cookies");
  fireEvent.click(screen.getByRole("button", { name: copy.decline }));
  expect(readPrivacyChoice(collector)?.allowed).toBe(false);
  expect(screen.queryByRole("button")).toBeNull();
  view.rerender(<CookiePreferences endpoint={collector} />);
  fireEvent.click(screen.getByRole("button", { name: copy.allow }));
  expect(screen.getByRole("button", { name: copy.allow })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: copy.decline }));
  expect(readPrivacyChoice(collector)?.allowed).toBe(false);
});
it("shows an accurate off state rather than a placebo control without a collector", () => {
  render(<CookiePreferences endpoint="" />);
  expect(screen.getByText(copy.unconfigured)).toBeInTheDocument();
  expect(screen.getByText(copy.necessary)).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
});

it.each(["/messages", "/messages/private-id", "/secure-messages"])("does not display optional telemetry prompts within %s", path => {
  window.history.replaceState(null, "", path);
  render(<CookieNotice endpoint={collector} />);
  expect(screen.queryByRole("complementary")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});


it("lets readers change the page language without changing the saved reporting choice", async () => {
  const user = userEvent.setup();
  render(<CookiePreferences endpoint={collector} />);
  await user.click(screen.getByRole("button", { name: copy.decline }));
  await user.click(screen.getByRole("combobox"));
  expect(screen.getAllByRole("option")).toHaveLength(26);
  await user.click(screen.getByRole("option", { name: "日本語" }));
  expect(screen.getByRole("heading", { name: cookieCopy("ja").title })).toHaveAttribute("lang", "ja");
  expect(screen.getByRole("button", { name: cookieCopy("ja").decline })).toHaveAttribute("aria-pressed", "true");
  expect(readPrivacyChoice(collector)?.allowed).toBe(false);
  expect(localStorage.getItem("incommon:language")).toBeNull();
});
