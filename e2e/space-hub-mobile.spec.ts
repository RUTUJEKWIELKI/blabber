import { expect, test } from "@playwright/test";
import { closeAccounts, newAccount, uniqueText } from "./helpers";

test("Space stewardship: crop a cover, invite a person, accept, pin a notice and leave on a phone", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const recipient = await newAccount(browser, "space-guest");
  const owner = await newAccount(browser, "space-host");
  const guest = recipient.page,
    host = owner.page;
  try {
    await guest.setViewportSize({ width: 320, height: 680 });
    await host.setViewportSize({ width: 390, height: 844 });
    await guest.goto("/settings?section=account");
    const audience = guest.getByRole("group", {
      name: "Who can invite me to groups and channels?",
      exact: true,
    });
    const everyone = audience.getByRole("button", {
      name: "Everyone",
      exact: true,
    });
    await everyone.click();
    await expect(everyone).toHaveAttribute("aria-pressed", "true");

    const title = uniqueText("Field Notes");
    await host.goto("/spaces");
    await host
      .getByRole("button", { name: "Create space", exact: true })
      .click();
    const create = host.locator("form").filter({
      has: host.getByRole("textbox", { name: "Name", exact: true }),
    });
    await create
      .getByRole("textbox", { name: "Name", exact: true })
      .fill(title);
    await create
      .getByRole("button", { name: "Create space", exact: true })
      .click();
    await expect(
      host.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    const url = host.url();
    await host.getByRole("button", { name: "Manage", exact: true }).click();

    // Real browser-generated raster bytes, real crop UI, real API sanitization.
    const picture = await host.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 360;
      canvas.height = 144;
      const paint = canvas.getContext("2d")!;
      paint.fillStyle = "#356450";
      paint.fillRect(0, 0, 360, 144);
      paint.fillStyle = "#d6b77b";
      paint.fillRect(60, 12, 120, 100);
      return canvas.toDataURL("image/png").split(",")[1]!;
    });
    await host.getByLabel("Banner", { exact: true }).setInputFiles({
      name: "field.png",
      mimeType: "image/png",
      buffer: Buffer.from(picture, "base64"),
    });
    const editor = host.getByRole("dialog", {
      name: "Crop image",
      exact: true,
    });
    await expect(editor.locator('[data-cover-preview="phone"]')).toBeVisible();
    await editor
      .getByRole("button", { name: "Apply crop", exact: true })
      .click();
    const banner = host.locator(".space-banner");
    await expect(banner).toBeVisible();
    const ratio = () =>
      banner.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return Math.round((r.width / r.height) * 10) / 10;
      });
    await expect.poll(ratio).toBe(2);
    await test
      .info()
      .attach("Space cover at 390px", {
        body: await host.locator(".space-cover").screenshot(),
        contentType: "image/png",
      });
    await host.setViewportSize({ width: 1440, height: 960 });
    await expect.poll(ratio).toBe(2.5);
    await test
      .info()
      .attach("Space cover at 1440px", {
        body: await host.locator(".space-cover").screenshot(),
        contentType: "image/png",
      });
    await host.setViewportSize({ width: 390, height: 844 });

    await host
      .getByRole("textbox", { name: "Username", exact: true })
      .fill(recipient.user.username);
    await host
      .getByRole("button", { name: "Invite people", exact: true })
      .click();
    await expect(
      host.getByRole("textbox", { name: "Username", exact: true }),
    ).toHaveValue("");
    await guest.goto("/spaces");
    const invites = guest.getByRole("region", {
      name: "Space invitations",
      exact: true,
    });
    await expect(invites).toContainText(title);
    await invites.getByRole("button", { name: "Accept", exact: true }).click();
    await expect(invites).toBeHidden();
    await guest.goto(url);
    await expect(
      guest.getByRole("button", { name: "Leave Space", exact: true }),
    ).toBeVisible();
    await expect(
      guest.getByRole("button", { name: "Manage", exact: true }),
    ).toHaveCount(0);
    await host.reload();
    await host.getByRole("button", { name: "Manage", exact: true }).click();
    const role = host.getByRole("combobox", {
      name: recipient.user.name + " · Members",
    });
    await expect(role).toContainText("Member");
    await role.click();
    await host.getByRole("option", { name: "moderator", exact: true }).click();
    await expect(role).toContainText("moderator");
    await guest.reload();
    await guest.getByRole("button", { name: "Manage", exact: true }).click();
    const editorForm = guest.locator("form").filter({
      has: guest.getByRole("textbox", { name: "Announcement", exact: true }),
    });
    await editorForm.getByRole("textbox").fill("Bring a sketchbook.");
    await editorForm.getByRole("button", { name: "Save", exact: true }).click();
    await expect(guest.locator(".space-notice")).toContainText(
      "Bring a sketchbook.",
    );
    await expect(
      guest.getByRole("button", { name: "Invite people", exact: true }),
    ).toHaveCount(0);
    await expect
      .poll(() => guest.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(320);
    await test
      .info()
      .attach("Moderator view at 320px", {
        body: await guest.screenshot(),
        contentType: "image/png",
      });
    await guest
      .getByRole("button", { name: "Leave Space", exact: true })
      .click();
    await guest.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(
      guest.getByRole("button", { name: "Manage", exact: true }),
    ).toHaveCount(0);
  } finally {
    await closeAccounts(owner, recipient);
  }
});
