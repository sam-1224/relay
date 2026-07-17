import { defineConfig, devices } from "@playwright/test";

/** E2E config (spec §11 T4). Runs against a dev server on :3000.
 * Auth-gated flows (upload → task → upgrade) need a signed-in Clerk session;
 * those run only when E2E_CLERK_* test-user creds are provided in CI, so the
 * default suite stays green locally without secrets. */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "pnpm --filter web dev",
        url: "http://localhost:3000",
        reuseExistingServer: true,
        timeout: 120_000,
      },
});
