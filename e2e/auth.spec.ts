import { expect, test } from "@playwright/test";
import { createMonitor, expectNoPageOverflow } from "./runtime-monitor";

test.describe("signed-out auth journeys", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("signed-out /logs redirects to /sign-in", async ({ page }) => {
    const monitor = createMonitor(page);

    await page.goto("/logs");

    await expect(page).toHaveURL(/\/sign-in\?redirect_url=/);
    await expect(page).toHaveTitle("Sign in | LLM Gateway");
    await expect(
      page.getByRole("heading", { name: /sign in/i }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Sign in", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Request logs", exact: true }),
    ).toHaveCount(0);
    await expectNoPageOverflow(page);
    monitor.assertClean();
  });

  test("sign-in page renders cleanly", async ({ page }) => {
    const monitor = createMonitor(page);

    const response = await page.goto("/sign-in");

    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle("Sign in | LLM Gateway");
    await expect(
      page.getByRole("heading", { name: /sign in/i }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Sign in", exact: true }),
    ).toBeVisible();
    await expectNoPageOverflow(page);
    monitor.assertClean();
  });
});

test.describe("signed-in header", () => {
  test("shows the request logs link and Clerk user menu", async ({ page }) => {
    const monitor = createMonitor(page);

    await page.goto("/");

    await expect(
      page.getByRole("link", { name: "Request logs", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Sign in", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /open user menu/i }),
    ).toBeVisible();
    await expectNoPageOverflow(page);
    monitor.assertClean();
  });
});
