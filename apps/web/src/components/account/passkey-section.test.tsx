import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { SUPPORTED_LANGUAGES } from "@/lib/preferences";
import { securityConfirmation } from "@/lib/i18n/security-confirmation";
import { PasskeySection } from "./passkey-section";

const { list, remove, add } = vi.hoisted(() => ({ list: vi.fn(), remove: vi.fn(), add: vi.fn() }));
vi.mock("@/lib/auth-client", () => ({ authClient: { passkey: {
  listUserPasskeys: list, deletePasskey: remove, addPasskey: add,
} } }));

beforeEach(() => {
  localStorage.setItem("incommon:language", "en");
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("PublicKeyCredential", class {});
  list.mockReset().mockResolvedValue({ data: [{ id: "phone-key", name: "Phone key" }] });
  remove.mockReset().mockResolvedValue({});
  add.mockReset().mockResolvedValue({});
});
afterEach(() => vi.unstubAllGlobals());

it("never deletes a passkey on the first click and lets Escape cancel with focus restored", async () => {
  render(<PasskeySection />);
  const row = within((await screen.findByText("Phone key")).closest("li")!);
  const input = userEvent.setup();
  const label = row.getByRole("button").textContent!;
  await input.click(row.getByRole("button", { name: label }));
  const group = row.getByRole("group", { name: "Remove this passkey?" });
  expect(within(group).getByRole("button", { name: "Cancel" })).toHaveFocus();
  expect(remove).not.toHaveBeenCalled();
  await input.keyboard("{Escape}");
  expect(row.getByRole("button", { name: label })).toHaveFocus();
  await input.click(row.getByRole("button", { name: label }));
  await input.click(within(row.getByRole("group")).getByRole("button", { name: label }));
  expect(remove).toHaveBeenCalledExactlyOnceWith({ id: "phone-key" });
});

it("submits a passkey name with Enter through the existing registration ceremony", async () => {
  render(<PasskeySection />);
  const input = userEvent.setup();
  await input.type(await screen.findByLabelText(/Passkey name/), "  Pocket key  {Enter}");
  expect(add).toHaveBeenCalledExactlyOnceWith({ name: "Pocket key" });
});

it("has a confirmation prompt for all three destructive actions in every supported language", () => {
  for (const language of SUPPORTED_LANGUAGES) for (const action of ["deactivate", "removeKey", "signOut"] as const) {
    expect(securityConfirmation(language, action).length).toBeGreaterThan(0);
    if (language !== "en") expect(securityConfirmation(language, action)).not.toBe(securityConfirmation("en", action));
  }
});
