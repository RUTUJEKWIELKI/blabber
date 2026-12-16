import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DomainSettings, ProfileDomain } from "./domain-proof";

const host = "studio.test";
function evidence() {
  return {
    domain: host,
    domainVerified: true,
    domainVerifiedAt: new Date(Date.now() - 3_600_000).toISOString(),
    domainExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    pendingDomain: host, domainToken: "fixture",
  };
}

function settings(data = evidence()) {
  const calls: Array<{ name: string; input: unknown }> = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const methods = new URL(url).pathname.replace("/trpc/", "").split(",");
    return Response.json(methods.map((name, i) => {
      calls.push({ name, input: JSON.parse(String(init.body))[i] });
      return { result: { data: { verified: false, domain: host, reason: "unavailable" } } };
    }));
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DomainSettings userId="owner" data={data} />
    </QueryClientProvider>,
  );
  return { calls, user: userEvent.setup() };
}

beforeEach(() => localStorage.setItem("incommon:language", "en"));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.removeItem("incommon:language");
});

describe("domain proof", () => {
  it("explains the scope separately from identity and never renders the owner's token on the profile", async () => {
    const user = userEvent.setup();
    const { container } = render(<ProfileDomain data={evidence()} />);
    const summary = screen.getByText("Verified domain: studio.test");
    await user.click(summary);
    expect(screen.getByText(/This profile demonstrated control/)).toBeVisible();
    expect(screen.getByText(/Valid until:/)).toBeVisible();
    expect(container.innerHTML).not.toContain("fixture");
  });

  it("withdraws a cached label at expiry without polling", () => {
    vi.useFakeTimers();
    const data = evidence();
    render(<ProfileDomain data={data} />);
    expect(screen.getByText(/Verified domain:/)).toBeVisible();
    act(() => vi.advanceTimersByTime(3_600_000));
    expect(screen.queryByText(/Verified domain:/)).toBeNull();
  });

  it("rechecks the exact proof and distinguishes a temporary failure from renewal", async () => {
    const { user, calls } = settings();
    await user.click(screen.getByRole("button", { name: "Check now" }));
    expect(await screen.findByText(/Could not finish the check/)).toBeVisible();
    expect(calls).toEqual([{ name: "social.domainVerify", input: { expectedToken: "fixture" } }]);
    expect(screen.getByText(/Valid until:/)).toBeVisible();
  });

  it("does not recheck the wrong host or replace a claim before confirmation", async () => {
    const { user, calls } = settings();
    const field = screen.getByRole("textbox", { name: "Your domain" });
    await user.clear(field);
    await user.type(field, "different.test");
    expect(screen.getByRole("button", { name: "Check now" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Start verification" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/Replace studio.test with different.test/);
    expect(calls).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(calls).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Start verification" }));
    await user.click(screen.getAllByRole("button", { name: "Start verification" })[1]!);
    await waitFor(() => expect(calls).toEqual([{
      name: "social.domainStart", input: { domain: "different.test", expectedToken: "fixture" },
    }]));
  });

  it("shows expired instructions, copies a public record and confirms unlinking only the selected host", async () => {
    const { user, calls } = settings({ ...evidence(), domainVerified: false });
    expect(screen.getByText(/Verification expired/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Copy: DNS TXT record" }));
    expect(await navigator.clipboard.readText()).toBe("incommon-verify=fixture");
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/Remove studio.test/);
    expect(calls).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls).toEqual([{ name: "social.domainRemove", input: { expectedToken: "fixture" } }]));
  });
});
