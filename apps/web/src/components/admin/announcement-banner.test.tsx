import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n";
import { AnnouncementBanner } from "./announcement-banner";

const { readActive } = vi.hoisted(() => ({ readActive: vi.fn() }));
vi.mock("@/utils/trpc", () => ({ trpc: { admin: { listActiveAnnouncements: { queryOptions: () => ({
  queryKey: ["announcements"], queryFn: readActive,
}) } } } }));
function mount() {
  localStorage.setItem("incommon:language", "en");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><I18nProvider><AnnouncementBanner /></I18nProvider></QueryClientProvider>);
}
afterEach(() => { localStorage.clear(); vi.clearAllMocks(); });

describe("global announcement banner", () => {
  it("skips malformed entries without losing a valid critical notice or interpreting markup", async () => {
    readActive.mockResolvedValue([null, { id: "malformed", title: "Bad notice", body: { invalid: true }, level: "info" },
      { id: "valid", title: "Maintenance", body: "<strong>Read this</strong>", level: "critical" },
      { id: "info", title: "News", body: "A new feature", level: "info" }]);
    mount();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("<strong>Read this</strong>");
    expect(alert.querySelector("strong")).toBeNull();
    expect(screen.queryByText("Bad notice")).toBeNull();
    await userEvent.setup().click(within(alert).getByRole("button"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("News")).toBeVisible();
  });
});
