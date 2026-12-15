import { defineConfig, devices } from "@playwright/test";

/**
 * Editor smoke test. Uses an installed browser when PW_CHANNEL is set
 * (e.g. PW_CHANNEL=msedge or chrome); otherwise Playwright's Chromium
 * (`pnpm exec playwright install chromium` once).
 */
const channel = process.env.PW_CHANNEL;
/** Override when port 3000 is taken, e.g. PW_BASE_URL=http://localhost:3100 (start `next dev -p 3100` yourself). */
const baseURL = process.env.PW_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL,
    acceptDownloads: true,
    ...(channel ? { channel } : {}),
  },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"], ...(channel ? { channel } : {}) } }],
  webServer: {
    command: "pnpm dev",
    url: baseURL,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
