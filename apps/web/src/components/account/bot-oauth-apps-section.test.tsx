import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BotOAuthAppsSection } from "./bot-oauth-apps-section";

const app = {
  id: "client-calendar",
  name: "Calendar",
  redirectUri: "https://calendar.example.test/callback",
  createdAt: "2026-01-01T00:00:00.000Z",
};
const api = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const credentials = { credentials: "include", cache: "no-store", redirect: "error" };
const appsUrl = /\/api\/oauth\/apps$/;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  api.mockReset();
  vi.stubGlobal("fetch", api);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("OAuth app management", () => {
  it("keeps the panel hidden when registration is disabled", async () => {
    api.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await act(async () => { render(<BotOAuthAppsSection ownerId="owner" />); });
    expect(api).toHaveBeenCalledWith(expect.stringMatching(appsUrl), expect.objectContaining(credentials));
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("lists registered apps and clears the old owner's data on account switch", async () => {
    api.mockResolvedValueOnce(Response.json({ apps: [app] }))
      .mockResolvedValueOnce(Response.json({ apps: [] }));
    const { rerender } = render(<BotOAuthAppsSection ownerId="owner" />);
    const panel = within(await screen.findByRole("region", { name: "OAuth apps" }));
    expect(panel.getByText(app.id)).toBeInTheDocument();
    expect(panel.getByText(app.name)).toBeInTheDocument();
    expect(panel.getByText("Callback URL: " + app.redirectUri)).toBeInTheDocument();
    rerender(<BotOAuthAppsSection ownerId="other" />);
    expect(screen.queryByText(app.id)).not.toBeInTheDocument();
    await screen.findByRole("button", { name: "Register app" });
    expect(screen.queryByText(app.name)).not.toBeInTheDocument();
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("registers the trimmed name and exact callback, shows the client ID and resets the form", async () => {
    const user = userEvent.setup();
    api.mockResolvedValueOnce(Response.json({ apps: [] }))
      .mockResolvedValueOnce(Response.json({ app }, { status: 201 }));
    render(<BotOAuthAppsSection ownerId="owner" />);
    const name = await screen.findByLabelText("App name");
    const uri = screen.getByLabelText("Callback URL");
    await user.type(name, "  Calendar  ");
    await user.type(uri, app.redirectUri);
    await user.click(screen.getByRole("button", { name: "Register app" }));
    await screen.findByText(app.id);
    expect(api).toHaveBeenNthCalledWith(2, expect.stringMatching(appsUrl), expect.objectContaining({
      ...credentials, method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: app.name, redirectUri: app.redirectUri }),
    }));
    expect(name).toHaveValue("");
    expect(uri).toHaveValue("");
  });

  it("does not delete on cancel, and removes only the confirmed app on success", async () => {
    const user = userEvent.setup();
    api.mockResolvedValueOnce(Response.json({ apps: [app, { ...app, id: "client-two", name: "Second" }] }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    render(<BotOAuthAppsSection ownerId="owner" />);
    const row = within((await screen.findByText(app.id)).closest("li")!);
    const remove = () => row.getByRole("button", { name: "Remove app" });
    await user.click(remove());
    expect(row.getByRole("status")).toHaveTextContent(/revokes its active access tokens/i);
    await user.click(row.getByRole("button", { name: "Cancel" }));
    expect(row.queryByRole("status")).not.toBeInTheDocument();
    expect(api).toHaveBeenCalledTimes(1);
    await user.click(remove());
    await user.click(remove());
    expect(api).toHaveBeenNthCalledWith(2, expect.stringMatching(/\/api\/oauth\/apps\/client-calendar$/),
      expect.objectContaining({ ...credentials, method: "DELETE" }));
    expect(screen.queryByText(app.id)).not.toBeInTheDocument();
    expect(screen.getByText("client-two")).toBeInTheDocument();
  });

  it("reports an uncertain registration result and reloads without repeating the POST", async () => {
    const user = userEvent.setup();
    api.mockResolvedValueOnce(Response.json({ apps: [] }))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json({ apps: [app] }));
    render(<BotOAuthAppsSection ownerId="owner" />);
    await user.type(await screen.findByLabelText("App name"), app.name);
    await user.type(screen.getByLabelText("Callback URL"), app.redirectUri);
    await user.click(screen.getByRole("button", { name: "Register app" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not confirm");
    await user.click(screen.getByRole("button", { name: "Reload apps" }));
    await screen.findByText(app.id);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(api.mock.calls.map(([, options]) => options.method ?? "GET")).toEqual(["GET", "POST", "GET"]);
  });

  it("keeps an app visible when deletion fails", async () => {
    const user = userEvent.setup();
    api.mockResolvedValueOnce(Response.json({ apps: [app] }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    render(<BotOAuthAppsSection ownerId="owner" />);
    await user.click(await screen.findByRole("button", { name: "Remove app" }));
    await user.click(screen.getByRole("button", { name: "Remove app" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not confirm");
    expect(screen.getByText(app.id)).toBeInTheDocument();
  });
});
