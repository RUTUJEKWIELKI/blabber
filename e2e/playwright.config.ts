import { defineConfig, devices } from "@playwright/test";

// E2E requires a running stack: Docker Compose services, migrations,
// the API server and the web app. See docs/rc1-e2e.md for RC1 scenarios
// A–H and the visual audit. In CI, the e2e job starts PostgreSQL, Redis
// and Silo, applies migrations to an empty database, builds both apps,
// then starts the server on :3000 and Vite preview on :3001.
//
// Full local runs retain debug artifacts. Never publish raw trace files,
// videos or session data. The P0 gate only reports its pass/fail results.
const smoke = process.env.P0_RELEASE_SMOKE === "true";
if (smoke) {
  for (const key of ["E2E_BASE_URL", "MAILPIT_URL", "VITE_SERVER_URL", "BETTER_AUTH_URL"] as const) {
    const value = process.env[key];
    if (!value) throw new Error(`P0 requires ${key} on the disposable local stack`);
    const url = new URL(value);
    if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.protocol !== "http:" ||
        url.username || url.password || url.search || url.hash || url.pathname !== "/") {
      throw new Error(`P0 refuses non-local or non-origin ${key}`);
    }
  }
}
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
      // The isolated LiveKit runner intentionally advertises loopback
      // instead of any public media endpoint.
      ...(process.env.E2E_LIVEKIT === "1" ? ["--allow-loopback-in-peer-connection"] : []),
    ],
  },
  permissions: ["camera", "microphone", "notifications"] as const,
};

export default defineConfig({
  testDir: ".",
  // Scenarios drive several accounts end to end; 60 s was too tight.
  ...(smoke ? { grep: /@p0-/, globalTimeout: 300_000 } : {}),
  timeout: smoke ? 90_000 : 180_000,
  expect: { timeout: 15_000 },
  retries: smoke ? 0 : process.env.CI ? 1 : 0,
  workers: smoke ? 1 : process.env.CI ? 2 : undefined,
  outputDir: "test-results",
  reporter: smoke
    ? [["list"], ["./release-reporter.ts"]]
    : process.env.CI
    ? [["list"], ["github"], ["html", { open: "never" }], ["junit", { outputFile: "test-results/junit.xml" }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    // Web dev/preview runs on 3001 (apps/web/vite.config.ts).
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3001",
    locale: "en-US",
    trace: smoke ? "off" : "retain-on-failure",
    screenshot: smoke ? "off" : "only-on-failure",
    video: smoke ? "off" : "retain-on-failure",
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
