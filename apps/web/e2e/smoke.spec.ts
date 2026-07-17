import { expect, test } from "@playwright/test";

/** T4 smoke: unauthenticated journeys that need no secrets. Auth-gated flows
 * (signup → upload → task → upgrade) are described in docs/CHAOS_CHECKLIST.md
 * and run in CI when E2E_CLERK_* creds exist. */

test("landing renders hero + pricing CTA", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /actually does/i })).toBeVisible();
  await expect(page.getByRole("link", { name: /start free/i }).first()).toBeVisible();
});

test("protected workspace redirects unauthenticated user to sign-in", async ({ page }) => {
  await page.goto("/workspace");
  await expect(page).toHaveURL(/\/sign-in/, { timeout: 15_000 });
});

test("sign-in page renders the Clerk form (not a blank panel)", async ({ page }) => {
  await page.goto("/sign-in");
  // Clerk mounts an email/identifier input once clerk-js initializes — this is
  // exactly the regression that the CSP frame-src fix addressed.
  await expect(page.locator("input").first()).toBeVisible({ timeout: 20_000 });
});

test("landing → get started lands on sign-up", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /get started/i }).first().click();
  await expect(page).toHaveURL(/\/sign-up/);
});
