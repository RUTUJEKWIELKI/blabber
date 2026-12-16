import { defineConfig, devices } from "@playwright/test";

// E2E requires a running stack: Docker Compose services, migrations,
// the API server and the web app. See docs/rc1-e2e.md for RC1 scenarios
// A–H and the visual audit. In CI, the e2e job starts PostgreSQL, Redis
// and Silo, applies migrations to an empty database, builds both apps,
// then starts the server on :3000 and Vite preview on :3001.
//
// Screenshots, traces and videos from failed tests go to test-results/;
// the HTML report goes to playwright-report/.
const fakeMedia = {
  launchOptions: {
    args: [
      // Fake camera/mic so voice messages and 1:1 calls run headless.
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      // Fake screen capture for getDisplayMedia (scenario E).
      "--auto-select-desktop-capture-source=Entire screen",
    ],
  },
  permissions: ["camera", "microphone", "notifications"] as const,
};

export default defineConfig({
  testDir: ".",
  // Scenarios drive several accounts end to end; 60 s was too tight.
  timeout: 180_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  outputDir: "test-results",
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never" }], ["junit", { outputFile: "test-results/junit.xml" }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    // Web dev/preview runs on 3001 (apps/web/vite.config.ts).
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3001",
    locale: "en-US",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], ...fakeMedia, permissions: [...fakeMedia.permissions] },
    },
    // Fake-media flags and camera/mic permissions are Chromium-only;
    // Firefox/WebKit run everything except the media scenarios, which
    // skip themselves with a concrete reason.
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    {
      name: "mobile",
      use: { ...devices["Pixel 7"], ...fakeMedia, permissions: [...fakeMedia.permissions] },
    },
  ],
});
