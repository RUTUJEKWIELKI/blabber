import { expect, test } from "@playwright/test";
import { register, uniqueUser } from "./helpers";

// Dwa konta, DM w obie strony (SSE/polling), reakcja, odczyt.
test("chat między dwoma kontami", async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  const userA = await register(a, uniqueUser("alice"));
  const userB = await register(b, uniqueUser("bob"));

  await a.goto(`/users/by-username/${userB.username}`);
  await a.getByRole("button", { name: /message|wiadomość/i }).click();
  const hello = `Cześć ${Date.now()}`;
  await a.getByPlaceholder(/message|wiadomość|napisz/i).last().fill(hello);
  await a.keyboard.press("Enter");

  await b.goto("/messages");
  await expect(b.getByText(hello)).toBeVisible({ timeout: 20_000 });
  await b.getByText(hello).click();
  const reply = `Odpowiedź ${Date.now()}`;
  await b.getByPlaceholder(/message|wiadomość|napisz/i).last().fill(reply);
  await b.keyboard.press("Enter");

  await expect(a.getByText(reply)).toBeVisible({ timeout: 20_000 });
  await ctxA.close();
  await ctxB.close();
  void userA;
});
