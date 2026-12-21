import { expect, test } from "@playwright/test";

import { closeAccounts, conversationAction, newAccount, openDm, requireEnv, uniqueText } from "./helpers";

/**
 * E — realtime media between two browser contexts.
 * 1:1 calls are WebRTC with fake camera/mic (Chromium projects only;
 * signaling over the API, media peer-to-peer/TURN). The LiveKit room
 * test additionally needs LIVEKIT_URL/API key/secret on the server —
 * signalled to the test via E2E_LIVEKIT=1.
 */
test("E: 1:1 video call between two contexts, screen share, hang up", async ({
  browser,
}, testInfo) => {
  test.skip(
    !["chromium", "mobile"].includes(testInfo.project.name),
    "fake camera/mic flags (--use-fake-device-for-media-stream) are Chromium-only",
  );
  const caller = await newAccount(browser, "caller");
  const callee = await newAccount(browser, "callee");
  try {
    await openDm(caller.page, callee.user.username);
    // A page load may finish before the authenticated SSE request is ready.
    // Wait for the actual stream to respond instead of racing a one-shot ring.
    const [events] = await Promise.all([
      callee.page.waitForResponse(
        (response) => new URL(response.url()).pathname === "/api/events" && response.ok(),
      ),
      callee.page.goto("/messages"),
    ]);
    expect(events.headers()["access-control-allow-origin"]).toBe(new URL(callee.page.url()).origin);
    expect(events.headers()["content-type"]).toContain("text/event-stream");
    expect(events.headers()["access-control-allow-credentials"]).toBe("true");

    await test.step("caller starts a video call", async () => {
      await conversationAction(caller.page, "Video call");
      await expect(caller.page.getByText(new RegExp(`Calling ${callee.user.name}`))).toBeVisible({
        timeout: 20_000,
      });
    });

    await test.step("callee answers; both sides reach in-progress", async () => {
      const dialog = callee.page.getByRole("dialog", { name: "Incoming call" });
      await expect(dialog).toBeVisible({ timeout: 30_000 });
      await expect(dialog.getByText(`${caller.user.name} is calling you`)).toBeVisible();
      await dialog.getByRole("button", { name: "Answer", exact: true }).click();
      await expect(callee.page.getByText(/Call in progress/)).toBeVisible({ timeout: 30_000 });
      await expect(caller.page.getByText(/Call in progress/)).toBeVisible({ timeout: 30_000 });
      const remote = callee.page.getByRole("dialog", { name: "Video call" }).locator("video").first();
      await expect(remote).toBeVisible();
      await expect.poll(() => remote.evaluate(video => {
        const stream = (video as HTMLVideoElement).srcObject;
        return stream instanceof MediaStream && stream.getVideoTracks().some(track => track.readyState === "live");
      })).toBe(true);
    });

    await test.step("mute and camera toggles flip their labels", async () => {
      await caller.page.getByRole("button", { name: "Mute microphone" }).click();
      await expect(caller.page.getByRole("button", { name: "Unmute microphone" })).toBeVisible();
      await caller.page.getByRole("button", { name: "Turn camera off" }).click();
      await expect(caller.page.getByRole("button", { name: "Turn camera on" })).toBeVisible();
    });

    await test.step("screen share starts and stops (fake capture source)", async () => {
      const share = caller.page.getByRole("button", { name: "Share screen" });
      await share.click();
      // Headless Chromium auto-selects the fake source via
      // --auto-select-desktop-capture-source; if a picker still blocks,
      // this assertion is the failure signal (see docs/rc1-e2e.md).
      await expect(caller.page.getByRole("button", { name: "Stop sharing" })).toBeVisible({
        timeout: 20_000,
      });
      await caller.page.getByRole("button", { name: "Stop sharing" }).click();
      await expect(caller.page.getByRole("button", { name: "Share screen" })).toBeVisible({
        timeout: 15_000,
      });
    });

    await test.step("caller hangs up; callee sees the call end", async () => {
      await caller.page.getByRole("button", { name: "Hang up" }).click();
      await expect(caller.page.getByRole("dialog", { name: "Video call" })).toHaveCount(0, {
        timeout: 15_000,
      });
      await expect(callee.page.getByRole("dialog", { name: "Video call" })).toHaveCount(0, {
        timeout: 20_000,
      });
    });
  } finally {
    await closeAccounts(caller, callee);
  }
});

test("E2: LiveKit live room — host creates, guest joins", async ({ browser }, testInfo) => {
  test.skip(
    !["chromium", "mobile"].includes(testInfo.project.name),
    "fake camera/mic flags (--use-fake-device-for-media-stream) are Chromium-only",
  );
  requireEnv(
    "E2E_LIVEKIT",
    "set E2E_LIVEKIT=1 only when the server has LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET (docker compose livekit service)",
  );
  const host = await newAccount(browser, "host");
  const guest = await newAccount(browser, "viewer");
  const title = uniqueText("E live room");
  try {
    await host.page.goto("/live");
    await expect(host.page.getByText("Live media is not configured")).toHaveCount(0);
    await host.page.getByLabel("Title", { exact: true }).fill(title);
    await host.page.getByRole("button", { name: "Create live room" }).click();
    await expect(host.page.getByText(title).first()).toBeVisible({ timeout: 20_000 });

    await guest.page.goto("/live");
    await expect(guest.page.getByText(title).first()).toBeVisible({ timeout: 20_000 });
    const row = guest.page.getByRole("listitem").filter({
      has: guest.page.getByRole("heading", { name: title, exact: true }),
    });
    const signaling = guest.page.waitForEvent("websocket", {
      predicate: (socket) => /^\/rtc(?:\/|$)/.test(new URL(socket.url()).pathname),
    });
    await row.getByRole("button", { name: /^(Join|Watch)$/ }).first().click();
    const socket = await signaling;
    await expect(guest.page.getByText("Connected", { exact: true })).toBeVisible({ timeout: 30_000 });
    expect(socket.isClosed()).toBe(false);
    await expect(guest.page.getByRole("button", { name: "Leave" }).first()).toBeVisible({
      timeout: 30_000,
    });
    await guest.page.getByRole("button", { name: "Leave" }).first().click();
    await expect.poll(() => socket.isClosed(), { timeout: 15_000 }).toBe(true);

    await host.page.getByRole("button", { name: /End room|Stop broadcast/ }).first().click();
  } finally {
    await closeAccounts(host, guest);
  }
});
