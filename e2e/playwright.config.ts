import { defineConfig, devices } from "@playwright/test";

// E2E wymaga żywego środowiska: docker compose up -d (postgres/redis/minio/
// livekit/coturn) + migracje + serwer i web. Patrz docs/verification.md.
// W CI (.github/workflows/ci.yml) środowisko stawia job `e2e`: services
// Postgres + docker run Redis/Silo, migracje od pustej bazy, build,
// serwer na :3000 i vite preview na :3001.
export default defineConfig({
  testDir: ".",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never" }], ["junit", { outputFile: "test-results/junit.xml" }]]
    : "list",
  use: {
    // Web dev/preview runs on 3001 (apps/web/vite.config.ts).
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3001",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});
