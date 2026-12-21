import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { groupInvitePreferenceLabels } from "@/lib/i18n/group-invite-preference";
import { trpc } from "@/utils/trpc";
import { GroupInvitePreference } from "./group-invite-preference";

afterEach(() => vi.unstubAllGlobals());

it("shows the live choice and changes it only after the account-scoped write is acknowledged", async () => {
  localStorage.setItem("incommon:language", "en");
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const input = { userId: "viewer" };
  cache.setQueryData(trpc.account.groupInvitePreference.queryKey(input), { audience: "mutuals" });
  const gate = Promise.withResolvers<void>();
  const writes: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(new URL(url, location.origin).pathname).toContain("account.setGroupInvitePreference");
    const payload = JSON.parse(String(init.body))[0];
    writes.push(payload);
    await gate.promise;
    return Response.json([{ result: { data: { audience: payload.audience } } }]);
  });
  const user = userEvent.setup();
  render(<QueryClientProvider client={cache}><GroupInvitePreference viewerId="viewer" /></QueryClientProvider>);
  const group = within(screen.getByRole("group", { name: "Who can invite me to groups and channels?" }));
  const mutuals = group.getByRole("button", { name: "Mutual follows" });
  const nobody = group.getByRole("button", { name: "Nobody" });
  expect(mutuals).toHaveAttribute("aria-pressed", "true");
  await user.click(nobody);
  await waitFor(() => expect(writes).toEqual([{ userId: "viewer", audience: "nobody" }]));
  expect(nobody).toBeDisabled();
  expect(nobody).toHaveAttribute("aria-pressed", "false");
  await act(async () => gate.resolve());
  await waitFor(() => expect(nobody).toHaveAttribute("aria-pressed", "true"));
  expect(cache.getQueryData(trpc.account.groupInvitePreference.queryKey({ userId: "other" }))).toBeUndefined();
});

it("provides complete localized controls in every supported language", () => {
  for (const locale of SUPPORTED_LANGUAGES) {
    const labels = groupInvitePreferenceLabels(locale);
    expect(Object.values(labels)).toHaveLength(5);
    expect(Object.values(labels).every(value => value.trim().length > 0)).toBe(true);
    expect(new Set([labels.everyone, labels.mutuals, labels.nobody]).size).toBe(3);
  }
  expect(groupInvitePreferenceLabels("pl").title).toBe("Kto może zapraszać mnie do grup i kanałów?");
});
