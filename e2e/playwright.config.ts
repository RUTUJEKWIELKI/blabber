import { defineConfig, devices } from "@playwright/test";

// E2E wymaga żywego środowiska: docker compose up -d (postgres/redis/minio/
// livekit/coturn) + migracje + dev serwer i web. Patrz docs/verification.md.
export default defineConfig({
  testDir: ".",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5173",
    trace: "on-first-retry",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "tablet", use: { ...devices["iPad (gen 7)"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});
