import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  cleanupDashboardFixtures,
  seedDashboardFixtures,
  TEST_S11_PREFIX,
} from "../helpers/dashboard-fixtures.mjs";
import {
  assertNoSecrets,
  fetchDashboardPage,
  getE2eOwnerOrg,
  projectRoot,
  realDatabaseUrl,
  runId,
  sql,
  startNextServer,
  wrongPasswordDatabaseUrl,
} from "../helpers/test-logs-helpers.mjs";

registerHooks({
  resolve(specifier, context, nextResolve) {
    let candidate = null;

    if (specifier.startsWith("@/")) {
      candidate = path.join(projectRoot, "src", specifier.slice(2));
    } else if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentPath = fileURLToPath(context.parentURL);
      if (parentPath.startsWith(path.join(projectRoot, "src"))) {
        candidate = path.resolve(path.dirname(parentPath), specifier);
      }
    }

    if (candidate) {
      const options = [
        candidate,
        `${candidate}.ts`,
        path.join(candidate, "index.ts"),
      ];
      for (const option of options) {
        if (existsSync(option) && !option.endsWith(path.sep)) {
          const resolved = option.endsWith(".ts") ? option : `${option}.ts`;
          if (existsSync(resolved)) {
            return {
              url: pathToFileURL(resolved).href,
              shortCircuit: true,
            };
          }
        }
      }
    }

    return nextResolve(specifier, context);
  },
});

const FIXED_NOW = new Date("2026-12-29T12:00:00+05:30");
const FIXTURE_RUN_PREFIX = `${TEST_S11_PREFIX}${runId}_`;

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const countFormatter = new Intl.NumberFormat("en-IN");

function formatInr(value) {
  return inrFormatter.format(Number(value));
}

async function createTestOrg(label) {
  const clerkUserId = `${TEST_S11_PREFIX}${runId}-${label}`;
  const userRows = await sql.query(
    `insert into public.users (clerk_user_id, email, name)
     values ($1, $2, $3)
     returning id`,
    [clerkUserId, `${clerkUserId}@example.test`, `S11 ${label}`],
  );
  const userId = Number(userRows[0].id);
  const orgRows = await sql.query(
    `insert into public.orgs (name, plan, created_by, updated_by)
     values ($1, 'free', $2, $2)
     returning id`,
    [`${TEST_S11_PREFIX}org_${runId}_${label}`, userId],
  );

  return { clerkUserId, userId, orgId: orgRows[0].id };
}

async function insertTeam(orgId, userId, name, budget) {
  const rows = await sql.query(
    `insert into public.teams
       (org_id, name, monthly_budget_inr, created_by, updated_by)
     values ($1, $2, $3, $4, $4)
     returning id`,
    [orgId, name, budget, userId],
  );

  return rows[0].id;
}

async function cleanupTestOrg(org) {
  if (!org) {
    return;
  }

  await sql.query("delete from public.request_logs where org_id = $1", [
    org.orgId,
  ]);
  await sql.query("delete from public.teams where org_id = $1", [org.orgId]);
  await sql.query("delete from public.memberships where org_id = $1", [
    org.orgId,
  ]);
  await sql.query("delete from public.orgs where id = $1", [org.orgId]);
  await sql.query("delete from public.users where id = $1", [org.userId]);
}

async function sqlPeriodKpis(orgId, start, endExclusive) {
  const rows = await sql.query(
    `with agg as (
       select
         coalesce(sum(cost_inr), 0)::numeric as spend,
         count(*)::int as requests,
         count(*) filter (where status >= 200 and status < 300)::int as success,
         coalesce(
           sum(cost_inr) filter (where status >= 200 and status < 300), 0
         )::numeric as success_spend
       from public.request_logs
       where org_id = $1
         and created_at >= $2
         and created_at < $3
     )
     select
       round(spend, 6)::text as spend_inr,
       requests,
       success,
       case
         when requests > 0 then
           round((requests - success)::numeric / requests, 6)::text
         else '0.000000'
       end as error_rate,
       case
         when success > 0 then round(success_spend / success, 6)::text
         else null
       end as avg_cost
     from agg`,
    [orgId, start.toISOString(), endExclusive.toISOString()],
  );

  return rows[0];
}

async function sqlDailySpend(orgId, fromDate, toDate, start, endExclusive) {
  return sql.query(
    `with days as (
       select generate_series($2::date, $3::date, interval '1 day')::date as day
     ),
     daily as (
       select
         (created_at at time zone 'Asia/Kolkata')::date as day,
         coalesce(sum(cost_inr), 0)::numeric as spend,
         count(*)::int as requests
       from public.request_logs
       where org_id = $1
         and created_at >= $4
         and created_at < $5
       group by 1
     )
     select
       to_char(days.day, 'YYYY-MM-DD') as date,
       round(coalesce(daily.spend, 0), 6)::text as spend_inr,
       coalesce(daily.requests, 0)::int as requests
     from days
     left join daily on daily.day = days.day
     order by days.day`,
    [orgId, fromDate, toDate, start.toISOString(), endExclusive.toISOString()],
  );
}

async function sqlBudget(orgId, start, endExclusive) {
  const rows = await sql.query(
    `with mtd as (
       select coalesce(sum(cost_inr), 0)::numeric as spend
       from public.request_logs
       where org_id = $1
         and created_at >= $2
         and created_at < $3
     ),
     team_budgets as (
       select sum(monthly_budget_inr)::numeric as budget
       from public.teams
       where org_id = $1 and monthly_budget_inr is not null
     )
     select
       round(mtd.spend, 6)::text as month_to_date_spend,
       round(team_budgets.budget, 2)::text as total_budget,
       case
         when team_budgets.budget is not null and team_budgets.budget > 0 then
           round(mtd.spend / team_budgets.budget * 100, 2)::text
         else null
       end as percent_used
     from mtd, team_budgets`,
    [orgId, start.toISOString(), endExclusive.toISOString()],
  );

  return rows[0];
}

describe(
  "dashboard data layer and /dashboard page (DEV database)",
  { concurrency: false },
  () => {
    let server;
    let dashboardModule;
    let orgA;
    let orgB;
    let e2eOwner;
    let pageFixturePrefix;

    before(async () => {
      dashboardModule = await import("../../src/lib/db/dashboard.ts");

      orgA = await createTestOrg("a");
      orgB = await createTestOrg("b");

      await insertTeam(orgA.orgId, orgA.userId, `${TEST_S11_PREFIX}Budget A`, "100.00");
      await insertTeam(orgA.orgId, orgA.userId, `${TEST_S11_PREFIX}No budget`, null);
      await insertTeam(orgA.orgId, orgA.userId, `${TEST_S11_PREFIX}Budget B`, "250.50");

      await seedDashboardFixtures(sql, {
        orgId: orgA.orgId,
        fixtureRunId: runId,
        label: "kpi",
        rows: [
          {
            createdAt: "2026-12-29T10:00:00+05:30",
            costInr: "10.500000",
            status: 200,
          },
          {
            createdAt: "2026-12-28T23:59:00+05:30",
            costInr: "4.250000",
            status: 201,
          },
          {
            createdAt: "2026-12-23T00:01:00+05:30",
            costInr: "0.000000",
            status: 500,
          },
          {
            createdAt: "2026-12-22T23:59:00+05:30",
            costInr: "2.000000",
            status: 200,
          },
          {
            createdAt: "2026-12-16T00:00:00+05:30",
            costInr: "1.000000",
            status: 400,
          },
          {
            createdAt: "2026-12-15T23:59:59+05:30",
            costInr: "99.000000",
            status: 200,
          },
          {
            createdAt: "2026-12-05T12:00:00+05:30",
            costInr: "20.000000",
            status: 200,
          },
          {
            createdAt: "2026-11-30T23:59:00+05:30",
            costInr: "50.000000",
            status: 200,
          },
          {
            createdAt: "2026-12-29T12:30:00+05:30",
            costInr: "7.000000",
            status: 200,
          },
        ],
      });

      await seedDashboardFixtures(sql, {
        orgId: orgB.orgId,
        fixtureRunId: runId,
        label: "kpi_b",
        rows: [
          {
            createdAt: "2026-12-29T09:00:00+05:30",
            costInr: "1000.000000",
            status: 200,
          },
        ],
      });

      server = await startNextServer();
      e2eOwner = await getE2eOwnerOrg(server);

      const realNow = new Date();
      const seeded = await seedDashboardFixtures(sql, {
        orgId: e2eOwner.orgId,
        fixtureRunId: runId,
        label: "page",
        rows: [
          {
            createdAt: new Date(realNow.getTime() - 2 * 60 * 60 * 1000),
            costInr: "12.340000",
            status: 200,
          },
          {
            createdAt: new Date(realNow.getTime() - 3 * 60 * 60 * 1000),
            costInr: "0.000000",
            status: 500,
          },
          {
            createdAt: new Date(realNow.getTime() - 10 * 24 * 60 * 60 * 1000),
            costInr: "100.000000",
            status: 200,
          },
        ],
      });
      pageFixturePrefix = seeded.prefix;
    });

    after(async () => {
      await server?.stop();
      try {
        await cleanupDashboardFixtures(sql, FIXTURE_RUN_PREFIX);
      } finally {
        await cleanupTestOrg(orgA);
        await cleanupTestOrg(orgB);
      }
    });

    it("S11: KPIs equal an independent SQL calculation for current and previous periods", async () => {
      const range = "7d";
      const periods = dashboardModule.getDashboardPeriods(range, FIXED_NOW);
      const kpis = await dashboardModule.getDashboardKpis(
        orgA.orgId,
        range,
        FIXED_NOW,
      );
      assert.ok(kpis);

      const expectedCurrent = await sqlPeriodKpis(
        orgA.orgId,
        periods.current.start,
        periods.current.endExclusive,
      );
      const expectedPrevious = await sqlPeriodKpis(
        orgA.orgId,
        periods.previous.start,
        periods.previous.endExclusive,
      );

      assert.deepEqual(kpis.current, {
        spendInr: expectedCurrent.spend_inr,
        requests: expectedCurrent.requests,
        successfulRequests: expectedCurrent.success,
        errorRate: expectedCurrent.error_rate,
        avgCostPerSuccessfulRequestInr: expectedCurrent.avg_cost,
      });
      assert.deepEqual(kpis.previous, {
        spendInr: expectedPrevious.spend_inr,
        requests: expectedPrevious.requests,
        successfulRequests: expectedPrevious.success,
        errorRate: expectedPrevious.error_rate,
        avgCostPerSuccessfulRequestInr: expectedPrevious.avg_cost,
      });

      // Exact expected values from the seeded fixture rows.
      assert.equal(kpis.current.spendInr, "14.750000");
      assert.equal(kpis.current.requests, 3);
      assert.equal(kpis.current.successfulRequests, 2);
      assert.equal(kpis.current.errorRate, "0.333333");
      assert.equal(kpis.current.avgCostPerSuccessfulRequestInr, "7.375000");

      assert.equal(kpis.previous.spendInr, "3.000000");
      assert.equal(kpis.previous.requests, 2);
      assert.equal(kpis.previous.successfulRequests, 1);
      assert.equal(kpis.previous.errorRate, "0.500000");
      assert.equal(kpis.previous.avgCostPerSuccessfulRequestInr, "2.000000");
    });

    it("S11: daily series is zero-filled, has one entry per IST day and buckets boundaries correctly", async () => {
      const range = "7d";
      const periods = dashboardModule.getDashboardPeriods(range, FIXED_NOW);
      const series = await dashboardModule.getDailySpend(
        orgA.orgId,
        range,
        FIXED_NOW,
      );
      assert.ok(series);

      const expectedSeries = await sqlDailySpend(
        orgA.orgId,
        periods.current.fromDate,
        periods.current.toDate,
        periods.current.start,
        periods.current.endExclusive,
      );

      assert.deepEqual(
        series,
        expectedSeries.map((row) => ({
          date: row.date,
          spendInr: row.spend_inr,
          requests: row.requests,
        })),
      );
      assert.equal(series.length, 7);
      assert.deepEqual(
        series.map((point) => point.date),
        [
          "2026-12-23",
          "2026-12-24",
          "2026-12-25",
          "2026-12-26",
          "2026-12-27",
          "2026-12-28",
          "2026-12-29",
        ],
      );

      assert.deepEqual(series[0], {
        date: "2026-12-23",
        spendInr: "0.000000",
        requests: 1,
      });
      for (const point of series.slice(1, 5)) {
        assert.equal(point.spendInr, "0.000000");
        assert.equal(point.requests, 0);
      }
      assert.deepEqual(series[5], {
        date: "2026-12-28",
        spendInr: "4.250000",
        requests: 1,
      });
      assert.deepEqual(series[6], {
        date: "2026-12-29",
        spendInr: "10.500000",
        requests: 1,
      });

      // The previous period's last IST day (22 Dec 23:59) is excluded, and
      // rows after `now` (29 Dec 12:30) are excluded too.

      for (const [otherRange, expectedLength] of [
        ["30d", 30],
        ["90d", 90],
      ]) {
        const other = await dashboardModule.getDailySpend(
          orgA.orgId,
          otherRange,
          FIXED_NOW,
        );
        assert.ok(other);
        assert.equal(other.length, expectedLength);
      }
    });

    it("S11: month-to-date budget uses IST month spend, ignores NULL budgets and is null when none", async () => {
      const range = "7d";
      const periods = dashboardModule.getDashboardPeriods(range, FIXED_NOW);
      const kpis = await dashboardModule.getDashboardKpis(
        orgA.orgId,
        range,
        FIXED_NOW,
      );
      assert.ok(kpis);
      assert.ok(kpis.budget);

      const expectedBudget = await sqlBudget(
        orgA.orgId,
        periods.monthToDate.start,
        periods.monthToDate.endExclusive,
      );

      assert.equal(kpis.budget.monthToDateSpendInr, "136.750000");
      assert.equal(kpis.budget.totalBudgetInr, "350.50");
      assert.equal(kpis.budget.percentUsed, "39.02");
      assert.equal(
        kpis.budget.monthToDateSpendInr,
        expectedBudget.month_to_date_spend,
      );
      assert.equal(kpis.budget.totalBudgetInr, expectedBudget.total_budget);
      assert.equal(kpis.budget.percentUsed, expectedBudget.percent_used);

      const orgBNoTeams = await dashboardModule.getDashboardKpis(
        orgB.orgId,
        range,
        FIXED_NOW,
      );
      assert.ok(orgBNoTeams);
      assert.equal(orgBNoTeams.budget, null);

      await insertTeam(
        orgB.orgId,
        orgB.userId,
        `${TEST_S11_PREFIX}Null budget only`,
        null,
      );
      const orgBNullBudget = await dashboardModule.getDashboardKpis(
        orgB.orgId,
        range,
        FIXED_NOW,
      );
      assert.ok(orgBNullBudget);
      assert.equal(orgBNullBudget.budget, null);
    });

    it("S11: org isolation keeps other orgs' rows out of KPIs and daily series", async () => {
      const kpisA = await dashboardModule.getDashboardKpis(
        orgA.orgId,
        "7d",
        FIXED_NOW,
      );
      const kpisB = await dashboardModule.getDashboardKpis(
        orgB.orgId,
        "7d",
        FIXED_NOW,
      );
      assert.ok(kpisA);
      assert.ok(kpisB);

      assert.equal(kpisA.current.spendInr, "14.750000");
      assert.equal(kpisA.current.requests, 3);
      assert.equal(kpisB.current.spendInr, "1000.000000");
      assert.equal(kpisB.current.requests, 1);

      const seriesA = await dashboardModule.getDailySpend(
        orgA.orgId,
        "7d",
        FIXED_NOW,
      );
      const seriesB = await dashboardModule.getDailySpend(
        orgB.orgId,
        "7d",
        FIXED_NOW,
      );
      assert.ok(seriesA);
      assert.ok(seriesB);

      assert.equal(
        seriesA.some((point) => point.spendInr === "1000.000000"),
        false,
      );
      assert.deepEqual(seriesA[6], {
        date: "2026-12-29",
        spendInr: "10.500000",
        requests: 1,
      });
      assert.deepEqual(seriesB[6], {
        date: "2026-12-29",
        spendInr: "1000.000000",
        requests: 1,
      });
      assert.equal(
        seriesB.filter((point) => point.requests > 0).length,
        1,
      );
    });

    it("S11: an org with no rows or teams gets zero KPIs, null budget and a zero-filled series", async () => {
      const emptyOrgId = "00000000-0000-4000-8000-000000000000";
      const emptyPeriod = {
        spendInr: "0.000000",
        requests: 0,
        successfulRequests: 0,
        errorRate: "0.000000",
        avgCostPerSuccessfulRequestInr: null,
      };

      const kpis = await dashboardModule.getDashboardKpis(
        emptyOrgId,
        "7d",
        FIXED_NOW,
      );
      assert.deepEqual(kpis, {
        range: "7d",
        current: emptyPeriod,
        previous: emptyPeriod,
        budget: null,
      });

      const series = await dashboardModule.getDailySpend(
        emptyOrgId,
        "7d",
        FIXED_NOW,
      );
      assert.equal(series.length, 7);
      for (const point of series) {
        assert.equal(point.spendInr, "0.000000");
        assert.equal(point.requests, 0);
      }
    });

    it("S11: signed-in GET /dashboard returns 200 with KPI values in the HTML", async () => {
      const pageNow = new Date();
      const periods = dashboardModule.getDashboardPeriods("30d", pageNow);
      const expected = await sqlPeriodKpis(
        e2eOwner.orgId,
        periods.current.start,
        periods.current.endExclusive,
      );

      const result = await fetchDashboardPage(server);
      assert.equal(result.status, 200);
      assert.ok(result.html.includes("<h1"));
      assert.ok(result.html.includes("Dashboard"));
      assert.ok(result.html.includes("Spend"));
      assert.ok(result.html.includes("Requests"));
      assert.ok(result.html.includes("Avg cost per successful request"));
      assert.ok(result.html.includes("Error rate"));
      assert.ok(result.html.includes("Budget used this month"));
      assert.ok(result.html.includes("Spend over time"));
      assert.ok(result.html.includes(formatInr(expected.spend_inr)));
      assert.ok(
        result.html.includes(countFormatter.format(expected.requests)),
      );
      assert.equal(
        result.html.includes("Dashboard is temporarily unavailable"),
        false,
      );
      assertNoSecrets(result.html);

      const range7 = await fetchDashboardPage(server, "?range=7d");
      assert.equal(range7.status, 200);
      const periods7 = dashboardModule.getDashboardPeriods("7d", pageNow);
      const expected7 = await sqlPeriodKpis(
        e2eOwner.orgId,
        periods7.current.start,
        periods7.current.endExclusive,
      );
      assert.ok(range7.html.includes(formatInr(expected7.spend_inr)));
      assertNoSecrets(range7.html);

      assert.ok(pageFixturePrefix, "expected page fixtures to be seeded");
    });

    it("S11: signed-out GET /dashboard redirects to /sign-in", async () => {
      const response = await fetch(`${server.baseUrl}/dashboard`, {
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(30000),
      });

      assert.ok(
        [302, 303, 307, 308].includes(response.status),
        `expected a redirect, got HTTP ${response.status}`,
      );
      const location = response.headers.get("location") ?? "";
      assert.ok(
        location.includes("/sign-in"),
        `expected redirect to /sign-in, got ${location}`,
      );
    });
  },
);

describe(
  "dashboard page failure (bad database credentials)",
  { concurrency: false },
  () => {
    let server;

    before(async () => {
      server = await startNextServer({
        DATABASE_URL: wrongPasswordDatabaseUrl(),
      });
    });

    after(async () => {
      await server?.stop();
    });

    it("S11: shows the generic error state, logs a safe reason and leaks no connection details", async () => {
      const result = await fetchDashboardPage(server);

      assert.equal(result.status, 200);
      assert.ok(result.html.includes("Dashboard is temporarily unavailable"));
      assert.ok(result.html.includes("Try again"));
      assertNoSecrets(result.html);
      assert.equal(result.html.includes("wrong-"), false);

      const logs = server.getLogs();
      const markerLines = logs
        .split(/\r?\n/)
        .filter((line) => line.includes("[dashboard] failed to provision user"));
      assert.ok(
        markerLines.length > 0,
        "expected a dashboard provisioning failure log line",
      );

      const markerLine = markerLines[markerLines.length - 1];
      assert.match(
        markerLine,
        /\[dashboard\] failed to provision user \((timeout|network|auth|query|unknown)(: [0-9A-Z]{5})?\)/,
      );

      const databaseUrl = new URL(realDatabaseUrl);
      assert.equal(markerLine.includes(databaseUrl.host), false);
      assert.equal(markerLine.includes("postgres://"), false);
      assert.equal(markerLine.includes("postgresql://"), false);
      assert.equal(markerLine.includes(runId), false);
      if (databaseUrl.password) {
        assert.equal(
          markerLine.includes(decodeURIComponent(databaseUrl.password)),
          false,
        );
      }
    });
  },
);
