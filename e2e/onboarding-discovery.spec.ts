import { expect, test, type Page } from "@playwright/test";
import { newContext, register, uniqueText, uniqueUser } from "./helpers";

test("a new reader discovers a real public Space and starts with a post from a person they chose", async ({ browser, baseURL }, testInfo) => {
  // Seed disposable records only; never point this scenario at a public deployment.
  const api = new URL(process.env.VITE_SERVER_URL || "http://localhost:3000");
  test.skip(![baseURL, api.href].every(url => url && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)), "Local test services only");
  const owner = await newContext(browser, { baseURL });
  const reader = await newContext(browser, { baseURL, viewport: { width: 390, height: 844 } });
  try {
    const host = await owner.newPage();
    const capture = process.env.E2E_CAPTURE_ONBOARDING === "true";
    const hostFixture = uniqueUser("spacehost");
    if (capture) Object.assign(hostFixture, { name: "Mira Cole", username: "mira_club_host" });
    const hostUser = await register(host, hostFixture);
    async function seed(page: Page, method: string, data: Record<string, unknown>) {
      const result = await page.context().request.post(new URL("/trpc/" + method, api).href, { data, headers: { Origin: new URL(baseURL!).origin } });
      expect(result.ok(), method).toBe(true);
      return (await result.json()).result.data;
    }
    const topic = ({ mobile: "chess", chromium: "science", firefox: "gaming", webkit: "music" } as Record<string, string>)[testInfo.project.name] ?? "chess";
    const name = capture && topic === "chess" ? "Chess after work" : uniqueText(topic + " meetups");
    await seed(host, "unique.setMyInterests2", { slugs: [topic] });
    await seed(host, "unique.setPrefs", { hideFromMatches: false, interestsVisibility: "everyone" });
    const space = await seed(host, "extras.createSpace", { name });
    await seed(host, "chat.createChannel", { name: "Public notices", spaceId: space.id, isPublic: true });
    const privateSpace = await seed(host, "extras.createSpace", { name: name + " private" });
    await seed(host, "chat.createChannel", { name: "Private notices", spaceId: privateSpace.id, isPublic: false });
    const post = uniqueText("First feed from my chosen host");
    await seed(host, "post.create", { content: post, meta: { visibility: "public" } });

    const page = await reader.newPage();
    await register(page, uniqueUser("newreader"), { keepOnboarding: true });
    const label = topic[0]!.toUpperCase() + topic.slice(1);
    await page.getByRole("button", { name: label, exact: true }).click();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("heading", { name: "Your profile" }).waitFor();
    await page.getByRole("button", { name: "Skip this step" }).click();
    const picks = page.getByRole("region", { name: "Spaces to visit" });
    await expect(picks.getByRole("link", { name, exact: true })).toBeVisible();
    await expect(picks.getByText(name + " private", { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (capture) {
      await expect(page.getByText("Account created successfully", { exact: true })).not.toBeVisible({ timeout: 12_000 });
      const path = testInfo.outputPath("onboarding-discovery-mobile.png");
      await page.screenshot({ path, animations: "disabled" });
      await testInfo.attach("onboarding-discovery-mobile", { path, contentType: "image/png" });
    }
    const follow = page.getByRole("button", { name: "Follow " + hostUser.name, exact: true });
    await follow.click();
    await expect(follow).toHaveCount(0);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("radio", { name: "Following", exact: true }).check();
    await page.getByRole("button", { name: "Start reading" }).click();
    await expect(page.getByRole("tab", { name: "Following", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText(post, { exact: true })).toBeVisible();
  } finally {
    await Promise.all([owner.close(), reader.close()]);
  }
});
