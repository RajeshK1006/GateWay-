import { expect, test } from "@playwright/test";
import { createMonitor, expectNoPageOverflow } from "./runtime-monitor";

test("Dashboard shows five KPI cards, the daily spend chart and switches ranges", async ({
  page,
}) => {
  const monitor = createMonitor(page);

  await page.goto("/dashboard");

  await expect(page).toHaveTitle("Dashboard | LLM Gateway");
  await expect(
    page.getByRole("heading", { level: 1, name: "Dashboard" }),
  ).toBeVisible();
  await expect(
    page.getByRole("status", { name: "Loading dashboard" }),
  ).toHaveCount(0);

  const rangeNav = page.getByRole("navigation", {
    name: "Dashboard date range",
  });
  await expect(rangeNav).toBeVisible();
  await expect(
    rangeNav.getByRole("link", { name: "30 days", exact: true }),
  ).toHaveAttribute("aria-current", "page");

  const spendCard = page.locator('[data-kpi="spend"]');
  const requestsCard = page.locator('[data-kpi="requests"]');
  const avgCostCard = page.locator('[data-kpi="avg-cost"]');
  const errorRateCard = page.locator('[data-kpi="error-rate"]');
  const budgetCard = page.locator('[data-kpi="budget"]');

  for (const card of [
    spendCard,
    requestsCard,
    avgCostCard,
    errorRateCard,
    budgetCard,
  ]) {
    await expect(card).toBeVisible();
  }

  await expect(spendCard.locator("[data-kpi-value]")).toHaveText(
    /^₹[\d,]+\.\d{2}$/,
  );
  await expect(requestsCard.locator("[data-kpi-value]")).toHaveText(
    /^[\d,]+$/,
  );
  await expect(avgCostCard.locator("[data-kpi-value]")).toHaveText(
    /^₹[\d,]+\.\d{2}$/,
  );
  await expect(errorRateCard.locator("[data-kpi-value]")).toHaveText(
    /^\d+\.\d{2}%$/,
  );
  const budgetValue = budgetCard.locator("[data-kpi-value]");
  const budgetText = (await budgetValue.textContent())?.trim() ?? "";
  expect(budgetText).toMatch(/^(No budgets set|\d+\.\d{2}%|—)$/);
  if (budgetText !== "No budgets set") {
    await expect(budgetCard).toContainText(/of ₹[\d,]+\.\d{2}/);
  }

  // Spend and requests should reflect the seeded E2E dashboard fixtures.
  await expect(spendCard.locator("[data-kpi-value]")).not.toHaveText("₹0.00");
  await expect(requestsCard.locator("[data-kpi-value]")).not.toHaveText("0");

  const chartSection = page.getByRole("region", {
    name: "Spend over time",
  });
  await expect(chartSection).toBeVisible();
  const chartSvg = chartSection.locator("svg").first();
  await expect(chartSvg).toBeVisible();
  await expect
    .poll(
      async () =>
        chartSection
          .locator("svg path")
          .evaluateAll((paths) =>
            paths.filter((element) => (element.getAttribute("d") ?? "").length > 0)
              .length,
          ),
      { message: "expected the spend chart to render SVG paths" },
    )
    .toBeGreaterThan(0);

  const spend30 = (
    await spendCard.locator("[data-kpi-value]").textContent()
  )?.trim();
  const requests30 = (
    await requestsCard.locator("[data-kpi-value]").textContent()
  )?.trim();

  await rangeNav
    .getByRole("link", { name: "7 days", exact: true })
    .click();
  await expect(page).toHaveURL(/\/dashboard\?range=7d$/);
  await expect(
    page.getByRole("status", { name: "Loading dashboard" }),
  ).toHaveCount(0);
  await expect(
    rangeNav.getByRole("link", { name: "7 days", exact: true }),
  ).toHaveAttribute("aria-current", "page");

  const spend7 = (
    await spendCard.locator("[data-kpi-value]").textContent()
  )?.trim();
  const requests7 = (
    await requestsCard.locator("[data-kpi-value]").textContent()
  )?.trim();
  expect(spend7).not.toBe(spend30);
  expect(requests7).not.toBe(requests30);

  await expectNoPageOverflow(page);
  monitor.assertClean();
});

test("Dashboard shows team budgets, top users and cost by model breakdowns", async ({
  page,
}) => {
  const monitor = createMonitor(page);

  await page.goto("/dashboard");

  const teamSection = page.getByRole("region", {
    name: "Team budgets — this month (IST)",
  });
  await expect(teamSection).toBeVisible();

  const overBudgetRow = teamSection.locator(
    '[data-team-budget="test_s12_e2e_team"]',
  );
  await expect(overBudgetRow).toBeVisible();
  await expect(overBudgetRow).toHaveAttribute("data-over-budget", "true");
  await expect(overBudgetRow).toContainText("test_s12_e2e_team");
  await expect(overBudgetRow).toContainText("₹150.00 of ₹100.00 · 150.00%");
  await expect(overBudgetRow).toContainText("Over budget");
  await expect(
    overBudgetRow.getByText("Over budget", { exact: true }),
  ).toBeVisible();

  const noTeamRow = teamSection.locator('[data-team-budget="No team"]');
  await expect(noTeamRow).toBeVisible();
  await expect(noTeamRow).toContainText("No budget");

  const topUsersSection = page.getByRole("region", { name: "Top users" });
  await expect(topUsersSection).toBeVisible();
  await expect(topUsersSection).toContainText("test_s12_e2e_user");
  await expect(topUsersSection).toContainText("₹150.00");

  const modelSection = page.getByRole("region", { name: "Cost by model" });
  await expect(modelSection).toBeVisible();
  await expect(modelSection).toContainText("groq/e2e-model");
  await expect(modelSection).toContainText("₹150.00");

  await expectNoPageOverflow(page);
  monitor.assertClean();
});

test("Dashboard nav link opens /dashboard and keeps navigation state", async ({
  page,
}) => {
  const monitor = createMonitor(page);

  await page.goto("/");
  await page.getByRole("link", { name: "Dashboard", exact: true }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Dashboard" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Dashboard", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("status", { name: "Loading dashboard" }),
  ).toHaveCount(0);
  await expect(page.locator('[data-kpi="spend"]')).toBeVisible();
  await expectNoPageOverflow(page);
  monitor.assertClean();
});
