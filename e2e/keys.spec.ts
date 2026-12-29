import { expect, test } from "@playwright/test";
import { neon } from "@neondatabase/serverless";
import { createMonitor, expectNoPageOverflow } from "./runtime-monitor";

const databaseUrl = process.env.DATABASE_URL?.trim();
const createdKeyNames: string[] = [];
const createdTeamNames: string[] = [];

function uniqueRunId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function cleanupKeys(): Promise<void> {
  const keyNames = createdKeyNames.splice(0);
  const teamNames = createdTeamNames.splice(0);

  if (keyNames.length === 0 && teamNames.length === 0) {
    return;
  }

  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is required to clean up Playwright API keys. Run Playwright with --env-file=.env.local.",
    );
  }

  const sql = neon(databaseUrl);

  // Delete API keys before their teams: api_keys.team_id is ON DELETE NO ACTION.
  for (const name of keyNames) {
    await sql.query("delete from public.api_keys where name = $1", [name]);
  }

  for (const name of teamNames) {
    await sql.query(
      `delete from public.api_keys
        where name like 'E2E Key %'
          and team_id in (select id from public.teams where name = $1)`,
      [name],
    );
    await sql.query("delete from public.teams where name = $1", [name]);
  }
}

test.afterEach(async () => {
  await cleanupKeys();
});

test("API keys nav link opens /keys and generates a show-once key that can be revoked", async ({
  page,
  context,
}) => {
  const monitor = createMonitor(page);
  const runTag = uniqueRunId();
  const teamName = `E2E Team ${runTag}`;
  const keyName = `E2E Key ${runTag}`;
  createdTeamNames.push(teamName);
  createdKeyNames.push(keyName);

  await page.goto("/");

  for (const label of ["Dashboard", "Request logs", "Teams", "API keys"]) {
    const link = page.getByRole("link", { name: label, exact: true });
    await expect(link, `${label} nav link`).toBeVisible();
    await expect(link, `${label} nav link stays on one line`).toHaveCSS(
      "white-space",
      "nowrap",
    );
  }

  // API keys belong to teams, so create a team through the real UI first.
  await page.getByRole("link", { name: "Teams", exact: true }).click();
  await expect(page).toHaveURL(/\/teams$/);
  await expect(
    page.getByRole("status", { name: "Loading teams" }),
  ).toHaveCount(0);

  await page.getByLabel("Team name").fill(teamName);
  await page.getByLabel("Monthly budget (₹)").fill("5000");
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(
    page
      .getByRole("region", { name: "Teams table" })
      .locator("tbody tr", { hasText: teamName }),
  ).toBeVisible();

  const keysNavLink = page.getByRole("link", {
    name: "API keys",
    exact: true,
  });
  await keysNavLink.click();

  await expect(page).toHaveURL(/\/keys$/);
  await expect(page).toHaveTitle("API keys | LLM Gateway");
  await expect(
    page.getByRole("heading", { level: 1, name: "API keys" }),
  ).toBeVisible();
  await expect(keysNavLink).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("status", { name: "Loading API keys" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 2, name: "Create an API key" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "API key list" }),
  ).toBeVisible();

  const teamSelect = page.getByRole("combobox", { name: "Team" });
  await teamSelect.click();
  await page.getByRole("option", { name: teamName, exact: true }).click();
  await page.getByLabel("Name (optional)").fill(keyName);
  await page.getByRole("button", { name: "Create key" }).click();

  const newKeyRegion = page.getByRole("region", { name: "New API key" });
  await expect(newKeyRegion).toBeVisible();
  await expect(
    newKeyRegion.getByText(
      "Copy this key now. You won't be able to see it again.",
    ),
  ).toBeVisible();

  const keyInput = newKeyRegion.getByRole("textbox", { name: "New API key" });
  await expect(keyInput).toHaveValue(/^gw_live_[A-Za-z0-9_-]{43}$/);
  const fullKey = await keyInput.inputValue();
  const prefix = fullKey.slice(0, 12);

  // Copy button uses the real clipboard API (granted for this test origin).
  const origin = new URL(page.url()).origin;
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin,
  });
  await newKeyRegion.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(
    newKeyRegion.getByRole("button", { name: "Copied", exact: true }),
  ).toBeVisible();
  // Read back via the clipboard only to confirm it equals the shown key.
  const clipboardText = await page.evaluate(() =>
    navigator.clipboard.readText(),
  );
  expect(clipboardText).toBe(fullKey);

  await newKeyRegion.getByRole("button", { name: "Done", exact: true }).click();
  await expect(newKeyRegion).toHaveCount(0);
  expect(await page.locator("body").innerText()).not.toContain(fullKey);

  const table = page.getByRole("region", { name: "API keys table" });
  await expect(table).toBeVisible();
  for (const heading of [
    "Name",
    "Team",
    "Key",
    "Rate limit",
    "Created (IST)",
    "Status",
    "Actions",
  ]) {
    await expect(
      table.getByRole("columnheader", { name: heading, exact: true }),
    ).toBeVisible();
  }

  // Revalidate rendered the new row without a manual reload.
  let row = table.locator("tbody tr", { hasText: keyName });
  await expect(row).toBeVisible();
  await expect(row.getByRole("cell")).toHaveCount(7);
  await expect(row.getByRole("cell").nth(0)).toHaveText(keyName);
  await expect(row.getByRole("cell").nth(1)).toHaveText(teamName);
  await expect(row.getByRole("cell").nth(2)).toHaveText(`${prefix}…`);
  await expect(row.getByRole("cell").nth(3)).toHaveText("60/min");
  await expect(row.locator("time")).toHaveAttribute(
    "datetime",
    /^\d{4}-\d{2}-\d{2}T/,
  );
  await expect(row.getByRole("cell").nth(5)).toHaveText("Active");

  // A reload must still show only the prefix, never the full key.
  await page.reload();
  await expect(table).toBeVisible();
  row = table.locator("tbody tr", { hasText: keyName });
  await expect(row).toBeVisible();
  await expect(row.getByRole("cell").nth(0)).toHaveText(keyName);
  await expect(row.getByRole("cell").nth(2)).toHaveText(`${prefix}…`);
  await expect(row.getByRole("cell").nth(5)).toHaveText("Active");

  const reloadedHtml = await page.content();
  expect(reloadedHtml).not.toContain(fullKey);
  expect(reloadedHtml.includes("key_hash")).toBe(false);

  // Two-step revoke can be cancelled, then confirmed.
  await row.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(
    row.getByRole("button", { name: "Confirm revoke", exact: true }),
  ).toBeVisible();
  await expect(
    row.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeVisible();

  await row.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    row.getByRole("button", { name: "Confirm revoke", exact: true }),
  ).toHaveCount(0);
  await expect(row.getByRole("cell").nth(5)).toHaveText("Active");

  await row.getByRole("button", { name: "Revoke", exact: true }).click();
  await row.getByRole("button", { name: "Confirm revoke", exact: true }).click();
  await expect(row.getByRole("cell").nth(5)).toHaveText("Revoked");
  await expect(
    row.getByRole("button", { name: "Revoke", exact: true }),
  ).toHaveCount(0);

  await page.reload();
  await expect(table).toBeVisible();
  row = table.locator("tbody tr", { hasText: keyName });
  await expect(row.getByRole("cell").nth(5)).toHaveText("Revoked");
  expect(await page.locator("body").innerText()).not.toContain(fullKey);

  await expectNoPageOverflow(page);
  monitor.assertClean();
});
