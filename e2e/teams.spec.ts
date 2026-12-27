import { expect, test } from "@playwright/test";
import { neon } from "@neondatabase/serverless";
import { createMonitor, expectNoPageOverflow } from "./runtime-monitor";

const databaseUrl = process.env.DATABASE_URL?.trim();
const createdTeamNames: string[] = [];

function uniqueTeamName(): string {
  return `E2E Team ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function deleteTeamsByNames(names: string[]): Promise<void> {
  if (names.length === 0) {
    return;
  }

  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is required to clean up Playwright teams. Run Playwright with --env-file=.env.local.",
    );
  }

  const sql = neon(databaseUrl);
  for (const name of names) {
    await sql.query("delete from public.teams where name = $1", [name]);
  }
}

test.afterEach(async () => {
  await deleteTeamsByNames(createdTeamNames.splice(0));
});

test("Teams nav link opens the page and creates a team with an INR budget", async ({
  page,
}) => {
  const monitor = createMonitor(page);
  const teamName = uniqueTeamName();
  createdTeamNames.push(teamName);

  await page.goto("/");

  const navLink = page.getByRole("link", { name: "Teams", exact: true });
  await expect(navLink).toBeVisible();
  await expect(navLink).toHaveCSS("white-space", "nowrap");
  await expect(
    page.getByRole("link", { name: "Request logs", exact: true }),
  ).toHaveCSS("white-space", "nowrap");
  await navLink.click();

  await expect(page).toHaveURL(/\/teams$/);
  await expect(page).toHaveTitle("Teams | LLM Gateway");
  await expect(
    page.getByRole("heading", { level: 1, name: "Teams" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Teams", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("status", { name: "Loading teams" }),
  ).toHaveCount(0);

  await expect(
    page.getByRole("heading", { level: 2, name: "Create a team" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Team list" }),
  ).toBeVisible();

  await page.getByLabel("Team name").fill(teamName);
  await page.getByLabel("Monthly budget (₹)").fill("5000");
  await page.getByRole("button", { name: "Create team" }).click();

  const table = page.getByRole("region", { name: "Teams table" });
  await expect(table).toBeVisible();
  await expect(
    table.getByRole("columnheader", { name: "Name" }),
  ).toBeVisible();
  await expect(
    table.getByRole("columnheader", { name: "Monthly budget" }),
  ).toBeVisible();
  await expect(
    table.getByRole("columnheader", { name: "Created" }),
  ).toBeVisible();

  const row = table.locator("tbody tr", { hasText: teamName });
  await expect(row).toBeVisible();
  await expect(row.getByRole("cell")).toHaveCount(3);
  await expect(row.getByRole("cell").nth(0)).toHaveText(teamName);
  await expect(row.getByRole("cell").nth(1)).toHaveText("₹5,000.00");
  await expect(row.locator("time")).toHaveAttribute(
    "datetime",
    /^\d{4}-\d{2}-\d{2}T/,
  );
  await expect(row.locator("time")).not.toBeEmpty();

  await expect(page.getByText("Team created.")).toBeVisible();
  await expect(page.getByLabel("Team name")).toHaveValue("");
  await expect(page.getByLabel("Monthly budget (₹)")).toHaveValue("");
  await expect(
    page.getByRole("status", { name: "Loading teams" }),
  ).toHaveCount(0);

  await expectNoPageOverflow(page);
  monitor.assertClean();
});

test("invalid team input shows field-level errors", async ({ page }) => {
  const monitor = createMonitor(page);

  await page.goto("/teams");
  await expect(
    page.getByRole("status", { name: "Loading teams" }),
  ).toHaveCount(0);

  await page.getByLabel("Monthly budget (₹)").fill("abc");
  await page.getByRole("button", { name: "Create team" }).click();

  await expect(page.getByText("Enter a team name.")).toBeVisible();
  await expect(
    page.getByText("Enter a valid monthly budget in INR."),
  ).toBeVisible();
  await expect(page.getByLabel("Team name")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(page.getByLabel("Monthly budget (₹)")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(page.getByText("Team created.")).toHaveCount(0);

  await page.getByLabel("Team name").fill(`E2E Team Invalid ${Date.now()}`);
  await page.getByLabel("Monthly budget (₹)").fill("5000.123");
  await page.getByRole("button", { name: "Create team" }).click();

  await expect(
    page.getByText("Monthly budget can have at most 2 decimal places."),
  ).toBeVisible();
  await expect(page.getByText("Enter a team name.")).toHaveCount(0);

  await page.getByLabel("Monthly budget (₹)").fill("0");
  await page.getByRole("button", { name: "Create team" }).click();

  await expect(
    page.getByText("Monthly budget must be at least ₹1."),
  ).toBeVisible();
  await expect(
    page.getByText("Monthly budget can have at most 2 decimal places."),
  ).toHaveCount(0);

  await expectNoPageOverflow(page);
  monitor.assertClean();
});
