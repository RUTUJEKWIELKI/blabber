import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n";
import { ChatPrivacySettings } from "./chat-settings";

const { loadLegacy } = vi.hoisted(() => ({ loadLegacy: vi.fn() }));
vi.mock("./chat-api", () => ({
  chat: {
    getChatPrivacy: { queryOptions: () => ({ queryKey: ["legacy-privacy"], queryFn: loadLegacy }) },
    updateChatPrivacy: { mutationOptions: (options: object) => ({ ...options, mutationFn: vi.fn() }) },
  },
}));
vi.mock("@/utils/trpc", () => ({
  trpc: {
    account: {
      groupInvitePreference: {
        queryKey: () => ["invite-privacy"],
        queryOptions: () => ({
          queryKey: ["invite-privacy"],
          queryFn: async () => ({ audience: "mutuals" }),
        }),
      },
      setGroupInvitePreference: { mutationOptions: (options: object) => ({ ...options, mutationFn: vi.fn() }) },
    },
  },
}));

it("keeps invitation controls available when independent chat privacy settings fail", async () => {
  localStorage.setItem("incommon:language", "en");
  loadLegacy.mockRejectedValue(new Error("legacy privacy endpoint unavailable"));
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={cache}><I18nProvider><ChatPrivacySettings viewerId="viewer" /></I18nProvider></QueryClientProvider>);
  const group = await screen.findByRole("group", { name: "Who can invite me to groups and channels?" });
  expect(within(group).getByRole("button", { name: "Mutual follows" })).toHaveAttribute("aria-pressed", "true");
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load conversations");
});
