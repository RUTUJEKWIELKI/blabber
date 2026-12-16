import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n";
import { FeedPreferencePanel } from "./feed-preferences";

const initial = { revision: "none", languages: [], more: [], less: [] };
const success = (data: unknown) => Response.json([{ result: { data } }]);
const read = (preferences: unknown = initial) => success({ preferences, topics: ["coding", "gaming"] });
const button = (name: string) => screen.getByRole("button", { name });

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const panel = (id: string) => (
    <QueryClientProvider client={client}>
      <I18nProvider><FeedPreferencePanel key={id} viewerId={id} /></I18nProvider>
    </QueryClientProvider>
  );
  const view = render(panel("viewer"));
  return { user: userEvent.setup(), switchTo: (id: string) => view.rerender(panel(id)) };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
});

afterEach(() => vi.unstubAllGlobals());

describe("private preview preferences", () => {
  it("keeps reading language independent from UI, reverses a topic and resets only after save", async () => {
    const server = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? success({ ...JSON.parse(String(init.body))[0].preferences, revision: "r1" })
        : read());
    vi.stubGlobal("fetch", server);
    const { user } = setup();
    expect(await screen.findByLabelText("English")).not.toBeChecked();
    await user.click(screen.getByLabelText("Polski"));
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Coding" }));
    await user.click(button("More like this"));
    await user.click(button("Less like this"));
    expect(button("More like this")).toHaveAttribute("aria-pressed", "false");
    await user.click(button("Clear preference for Coding"));
    expect(button("Less like this")).toHaveAttribute("aria-pressed", "false");
    await user.click(button("Less like this"));
    await user.click(button("Save"));
    await screen.findByText("Settings saved.");
    expect(JSON.parse(String(server.mock.calls[1]?.[1]?.body))[0]).toEqual({
      viewerId: "viewer", preferences: { ...initial, languages: ["pl"], less: ["coding"] },
    });
    await user.click(button("Reset preferences"));
    await user.click(button("Cancel"));
    expect(screen.getByLabelText("Polski")).toBeChecked();
    expect(server).toHaveBeenCalledTimes(2);
    await user.click(button("Reset preferences"));
    await user.click(button("Save"));
    await waitFor(() => expect(server).toHaveBeenCalledTimes(3));
    expect(JSON.parse(String(server.mock.calls[2]?.[1]?.body))[0].preferences).toEqual({ ...initial, revision: "r1" });
  });

  it("does not display earlier account preferences or drafts during an account switch", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(read({ ...initial, languages: ["pl"] })).mockResolvedValueOnce(read()));
    const { user, switchTo } = setup();
    expect(await screen.findByLabelText("Polski")).toBeChecked();
    await user.click(screen.getByLabelText("English"));
    switchTo("other");
    expect(screen.queryByLabelText("Polski")).toBeNull();
    expect(await screen.findByLabelText("Polski")).not.toBeChecked();
    expect(screen.getByLabelText("English")).not.toBeChecked();
    expect(button("Save")).toBeDisabled();
  });

  it("stops a stale write and requires explicit reload before replacing saved choices", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(read())
      .mockResolvedValueOnce(Response.json([{ error: { code: -32009, message: "CONFLICT", data: { code: "CONFLICT" } } }]))
      .mockResolvedValueOnce(read({ ...initial, languages: ["de"], revision: "r2" })));
    const { user } = setup();
    await user.click(await screen.findByLabelText("Polski"));
    await user.click(button("Save"));
    expect(await screen.findByRole("alert")).toHaveTextContent("another tab");
    expect(button("Save")).toBeDisabled();
    expect(screen.getByLabelText("Polski")).toBeChecked();
    await user.click(button("Reload saved settings"));
    await waitFor(() => expect(screen.getByLabelText("Deutsch")).toBeChecked());
    expect(screen.getByLabelText("Polski")).not.toBeChecked();
    expect(button("Save")).toBeDisabled();
  });
});
