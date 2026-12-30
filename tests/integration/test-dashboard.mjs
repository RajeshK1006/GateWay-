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
  TEST_S12_PREFIX,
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
const S12_FIXTURE_RUN_PREFIX = `${TEST_S12_PREFIX}${runId}_`;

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

async function createTestOrg(label, prefix = TEST_S11_PREFIX) {
  const clerkUserId = `${prefix}${runId}-${label}`;
  const userRows = await sql.query(
    `insert into public.users (clerk_user_id, email, name)
     values ($1, $2, $3)
     returning id`,
    [clerkUserId, `${clerkUserId}@example.test`, `S12 ${label}`],
  );
  const userId = Number(userRows[0].id);
  const orgRows = await sql.query(
    `insert into public.orgs (name, plan, created_by, updated_by)
     values ($1, 'free', $2, $2)
     returning id`,
    [`${prefix}org_${runId}_${label}`, userId],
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

async function sqlTeamBreakdown(orgId, start, endExclusive) {
  const rows = await sql.query(
    `with team_rows as (
       select t.id::text as team_id, t.name,
              t.monthly_budget_inr as budget,
              coalesce((
                select sum(r.cost_inr)
                  from public.request_logs r
                 where r.org_id = $1
                   and r.team_id = t.id
                   and r.created_at >= $2
                   and r.created_at < $3
              ), 0)::numeric as spend
         from public.teams t
        where t.org_id = $1
     ),
     null_team as (
       select coalesce(sum(r.cost_inr), 0)::numeric as spend
         from public.request_logs r
        where r.org_id = $1
          and r.team_id is null
          and r.created_at >= $2
          and r.created_at < $3
     ),
     combined as (
       select team_id, name, spend, budget from team_rows
       union all
       select null::text as team_id, 'No team'::text as name, spend,
              null::numeric as budget
         from null_team
        where spend > 0
     )
     select team_id, name,
            round(spend, 6)::text as spend_inr,
            round(budget, 2)::text as budget_inr,
            case
              when budget is not null and budget > 0
              then round(spend / budget * 100, 2)::text
              else null
            end as percent_used,
            (budget is not null and spend > budget) as over_budget
       from combined
      order by spend desc, name asc`,
    [orgId, start.toISOString(), endExclusive.toISOString()],
  );

  return rows.map((row) => ({
    teamId: row.team_id,
    name: row.name,
    spendInr: row.spend_inr,
    budgetInr: row.budget_inr,
    percentUsed: row.percent_used,
    overBudget: row.over_budget,
  }));
}

async function sqlTopUsers(orgId, start, endExclusive) {
  const rows = await sql.query(
    `with scoped as (
       select nullif(btrim(user_tag), '') as user_tag, cost_inr
         from public.request_logs
        where org_id = $1
          and created_at >= $2
          and created_at < $3
     )
     select user_tag,
            count(*)::int as requests,
            round(sum(cost_inr), 6)::text as spend_inr,
            case
              when sum(sum(cost_inr)) over () > 0 then
                round(
                  sum(cost_inr) / sum(sum(cost_inr)) over () * 100,
                  2
                )::text
              else '0.00'
            end as share_percent
       from scoped
      group by user_tag
      order by sum(cost_inr) desc, count(*) desc, user_tag asc nulls last
      limit 10`,
    [orgId, start.toISOString(), endExclusive.toISOString()],
  );

  return rows.map((row) => ({
    userTag: row.user_tag,
    requests: row.requests,
    spendInr: row.spend_inr,
    sharePercent: row.share_percent,
  }));
}

async function sqlModelBreakdown(orgId, start, endExclusive) {
  const rows = await sql.query(
    `with scoped as (
       select provider, model, cost_inr
         from public.request_logs
        where org_id = $1
          and created_at >= $2
          and created_at < $3
     ),
     total as (
       select coalesce(sum(cost_inr), 0)::numeric as total_spend
         from scoped
     ),
     grouped as (
       select provider, model, count(*)::int as requests,
              coalesce(sum(cost_inr), 0)::numeric as spend
         from scoped
        where model is not null
        group by provider, model
     )
     select g.provider,
            g.model,
            g.requests,
            round(g.spend, 6)::text as spend_inr,
            case
              when t.total_spend > 0 then
                round(g.spend / t.total_spend * 100, 2)::text
              else '0.00'
            end as share_percent
       from grouped g
       cross join total t
      order by g.spend desc, g.provider asc nulls last, g.model asc`,
    [orgId, start.toISOString(), endExclusive.toISOString()],
  );

  return rows.map((row) => ({
    provider: row.provider,
    model: row.model,
    requests: row.requests,
    spendInr: row.spend_inr,
    sharePercent: row.share_percent,
  }));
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
    let s12OrgA;
    let s12OrgB;
    let s12PageTeamId;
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

      // S12 fixture orgs: team budgets, top users and model breakdowns.
      s12OrgA = await createTestOrg("s12_a", TEST_S12_PREFIX);
      s12OrgB = await createTestOrg("s12_b", TEST_S12_PREFIX);

      const s12OverTeam = await insertTeam(
        s12OrgA.orgId,
        s12OrgA.userId,
        `${TEST_S12_PREFIX}over`,
        "50.00",
      );
      const s12UnderTeam = await insertTeam(
        s12OrgA.orgId,
        s12OrgA.userId,
        `${TEST_S12_PREFIX}under`,
        "1000.00",
      );
      const s12NoBudgetTeam = await insertTeam(
        s12OrgA.orgId,
        s12OrgA.userId,
        `${TEST_S12_PREFIX}nobudget`,
        null,
      );
      await insertTeam(
        s12OrgA.orgId,
        s12OrgA.userId,
        `${TEST_S12_PREFIX}zero_a`,
        "80.00",
      );
      await insertTeam(
        s12OrgA.orgId,
        s12OrgA.userId,
        `${TEST_S12_PREFIX}zero_b`,
        null,
      );

      await seedDashboardFixtures(sql, {
        orgId: s12OrgA.orgId,
        fixtureRunId: runId,
        label: "s12_a",
        featureTagPrefix: TEST_S12_PREFIX,
        rows: [
          {
            teamId: s12OverTeam,
            createdAt: "2026-12-29T10:00:00+05:30",
            costInr: "60.000000",
            status: 200,
            userTag: "s12_alice",
            model: "gpt-oss-20b",
            provider: "groq",
          },
          {
            teamId: s12OverTeam,
            createdAt: "2026-12-28T10:00:00+05:30",
            costInr: "15.000000",
            status: 200,
            userTag: "s12_alice",
            model: "gpt-4o",
            provider: "openai",
          },
          {
            teamId: s12UnderTeam,
            createdAt: "2026-12-27T10:00:00+05:30",
            costInr: "100.000000",
            status: 200,
            userTag: "s12_bob",
            model: "gpt-oss-20b",
            provider: "groq",
          },
          {
            teamId: s12NoBudgetTeam,
            createdAt: "2026-12-26T10:00:00+05:30",
            costInr: "10.000000",
            status: 200,
            userTag: "s12_carol",
            model: "gpt-oss-20b",
            provider: "groq",
          },
          {
            createdAt: "2026-12-29T11:00:00+05:30",
            costInr: "8.000000",
            status: 401,
            userTag: null,
            model: null,
            provider: null,
            teamId: null,
          },
          {
            createdAt: "2026-12-29T11:30:00+05:30",
            costInr: "12.000000",
            status: 200,
            userTag: "   ",
            model: "gemini-3-flash-preview",
            provider: "gemini",
            teamId: null,
          },
          {
            teamId: s12UnderTeam,
            createdAt: "2026-12-24T10:00:00+05:30",
            costInr: "15.000000",
            status: 200,
            userTag: "s12_tie_multi",
            model: "gpt-oss-20b",
            provider: "groq",
          },
          {
            teamId: s12UnderTeam,
            createdAt: "2026-12-24T11:00:00+05:30",
            costInr: "15.000000",
            status: 200,
            userTag: "s12_tie_multi",
            model: "gpt-oss-20b",
            provider: "groq",
          },
          {
            teamId: s12UnderTeam,
            createdAt: "2026-12-25T10:00:00+05:30",
            costInr: "30.000000",
            status: 200,
            userTag: "s12_tie_a",
            model: "gpt-4o",
            provider: "openai",
          },
          {
            teamId: s12UnderTeam,
            createdAt: "2026-12-25T11:00:00+05:30",
            costInr: "30.000000",
            status: 200,
            userTag: "s12_tie_b",
            model: "gpt-4o",
            provider: "openai",
          },
          {
            teamId: s12UnderTeam,
            createdAt: "2026-12-25T12:00:00+05:30",
            costInr: "5.000000",
            status: 200,
            userTag: "s12_d",
            model: "gemini-3-flash-preview",
            provider: "gemini",
          },
          {
            teamId: s12UnderTeam,
            createdAt: "2026-12-24T12:00:00+05:30",
            costInr: "4.000000",
            status: 200,
            userTag: "s12_e",
            model: "gpt-oss-120b",
            provider: "groq",
          },
          {
            teamId: s12UnderTeam,
            createdAt: "2026-12-24T13:00:00+05:30",
            costInr: "3.000000",
            status: 200,
            userTag: "s12_f",
            model: "gpt-oss-120b",
            provider: "groq",
          },
          {
            teamId: s12UnderTeam,
            createdAt: "2026-12-24T14:00:00+05:30",
            costInr: "2.000000",
            status: 200,
            userTag: "s12_g",
            model: "gpt-oss-120b",
            provider: "groq",
          },
          {
            teamId: s12UnderTeam,
            createdAt: "2026-12-24T15:00:00+05:30",
            costInr: "1.000000",
            status: 200,
            userTag: "s12_h",
            model: "gpt-oss-120b",
            provider: "groq",
          },
          {
            teamId: s12UnderTeam,
            createdAt: "2026-12-24T16:00:00+05:30",
            costInr: "0.500000",
            status: 200,
            userTag: "s12_i",
            model: "gpt-oss-120b",
            provider: "groq",
          },
          {
            teamId: s12NoBudgetTeam,
            createdAt: "2026-12-01T00:00:00+05:30",
            costInr: "1.000000",
            status: 200,
            userTag: "s12_month_start",
            model: "gpt-oss-20b",
            provider: "groq",
          },
          {
            teamId: s12OverTeam,
            createdAt: "2026-11-30T23:59:00+05:30",
            costInr: "999.000000",
            status: 200,
            userTag: "s12_boundary",
            model: "gpt-oss-20b",
            provider: "groq",
          },
        ],
      });

      const s12OrgBTeam = await insertTeam(
        s12OrgB.orgId,
        s12OrgB.userId,
        `${TEST_S12_PREFIX}org_b_team`,
        "2000.00",
      );

      await seedDashboardFixtures(sql, {
        orgId: s12OrgB.orgId,
        fixtureRunId: runId,
        label: "s12_b",
        featureTagPrefix: TEST_S12_PREFIX,
        rows: [
          {
            teamId: s12OrgBTeam,
            createdAt: "2026-12-29T10:00:00+05:30",
            costInr: "1000.000000",
            status: 200,
            userTag: "s12_org_b_user",
            model: "org_b_model",
            provider: "orgb",
          },
          {
            teamId: null,
            createdAt: "2026-12-29T10:30:00+05:30",
            costInr: "0.000000",
            status: 401,
            userTag: null,
            model: null,
            provider: null,
          },
          {
            teamId: null,
            createdAt: "2026-12-23T12:00:00+05:30",
            costInr: "0.000000",
            status: 200,
            userTag: "s12_zero_only_user",
            model: "orgb_zero_model",
            provider: "orgb",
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

      s12PageTeamId = await insertTeam(
        e2eOwner.orgId,
        e2eOwner.userId,
        `${TEST_S12_PREFIX}page_${runId}`,
        "100000.00",
      );
      await seedDashboardFixtures(sql, {
        orgId: e2eOwner.orgId,
        fixtureRunId: runId,
        label: "page",
        featureTagPrefix: TEST_S12_PREFIX,
        rows: [
          {
            teamId: s12PageTeamId,
            createdAt: new Date(realNow.getTime() - 60 * 1000),
            costInr: "50000.000000",
            status: 200,
            userTag: `${TEST_S12_PREFIX}${runId}_page_user`,
            model: "s12_page_model",
            provider: "test_s12",
          },
        ],
      });
    });

    after(async () => {
      await server?.stop();
      try {
        try {
          await cleanupDashboardFixtures(sql, FIXTURE_RUN_PREFIX);
        } finally {
          await cleanupDashboardFixtures(sql, S12_FIXTURE_RUN_PREFIX);
        }
      } finally {
        if (s12PageTeamId) {
          await sql.query("delete from public.teams where id = $1", [
            s12PageTeamId,
          ]);
        }
        await cleanupTestOrg(orgA);
        await cleanupTestOrg(orgB);
        await cleanupTestOrg(s12OrgA);
        await cleanupTestOrg(s12OrgB);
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

      assert.equal(kpis.previous.spendInr, "1.000000");
      assert.equal(kpis.previous.requests, 1);
      assert.equal(kpis.previous.successfulRequests, 0);
      assert.equal(kpis.previous.errorRate, "1.000000");
      assert.equal(kpis.previous.avgCostPerSuccessfulRequestInr, null);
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

    it("S12: team budgets equal SQL, include ₹0 teams and null budgets, add No team only with spend and keep to the IST month", async () => {
      const periods = dashboardModule.getDashboardPeriods("7d", FIXED_NOW);
      const teams = await dashboardModule.getTeamBudgetBreakdown(
        s12OrgA.orgId,
        FIXED_NOW,
      );
      assert.ok(teams);

      const expected = await sqlTeamBreakdown(
        s12OrgA.orgId,
        periods.monthToDate.start,
        FIXED_NOW,
      );
      assert.deepEqual(teams, expected);

      assert.deepEqual(
        teams.map((row) => row.name),
        [
          `${TEST_S12_PREFIX}under`,
          `${TEST_S12_PREFIX}over`,
          "No team",
          `${TEST_S12_PREFIX}nobudget`,
          `${TEST_S12_PREFIX}zero_a`,
          `${TEST_S12_PREFIX}zero_b`,
        ],
      );

      const byName = new Map(teams.map((row) => [row.name, row]));

      const over = byName.get(`${TEST_S12_PREFIX}over`);
      assert.ok(over);
      assert.ok(over.teamId);
      assert.equal(over.spendInr, "75.000000");
      assert.equal(over.budgetInr, "50.00");
      assert.equal(over.percentUsed, "150.00");
      assert.equal(over.overBudget, true);

      const under = byName.get(`${TEST_S12_PREFIX}under`);
      assert.ok(under);
      assert.equal(under.spendInr, "205.500000");
      assert.equal(under.budgetInr, "1000.00");
      assert.equal(under.percentUsed, "20.55");
      assert.equal(under.overBudget, false);

      const noTeam = byName.get("No team");
      assert.ok(noTeam);
      assert.equal(noTeam.teamId, null);
      assert.equal(noTeam.spendInr, "20.000000");
      assert.equal(noTeam.budgetInr, null);
      assert.equal(noTeam.percentUsed, null);
      assert.equal(noTeam.overBudget, false);

      const noBudget = byName.get(`${TEST_S12_PREFIX}nobudget`);
      assert.ok(noBudget);
      assert.equal(noBudget.spendInr, "11.000000");
      assert.equal(noBudget.budgetInr, null);
      assert.equal(noBudget.percentUsed, null);
      assert.equal(noBudget.overBudget, false);

      const zeroA = byName.get(`${TEST_S12_PREFIX}zero_a`);
      assert.ok(zeroA);
      assert.equal(zeroA.spendInr, "0.000000");
      assert.equal(zeroA.budgetInr, "80.00");
      assert.equal(zeroA.percentUsed, "0.00");
      assert.equal(zeroA.overBudget, false);

      const zeroB = byName.get(`${TEST_S12_PREFIX}zero_b`);
      assert.ok(zeroB);
      assert.equal(zeroB.spendInr, "0.000000");
      assert.equal(zeroB.budgetInr, null);
      assert.equal(zeroB.percentUsed, null);
      assert.equal(zeroB.overBudget, false);

      const teamsB = await dashboardModule.getTeamBudgetBreakdown(
        s12OrgB.orgId,
        FIXED_NOW,
      );
      assert.ok(teamsB);
      assert.deepEqual(
        teamsB.map((row) => row.name),
        [`${TEST_S12_PREFIX}org_b_team`],
      );
      assert.equal(teamsB[0].spendInr, "1000.000000");
      assert.equal(teamsB[0].budgetInr, "2000.00");
      assert.equal(teamsB[0].percentUsed, "50.00");
      assert.equal(teamsB[0].overBudget, false);
      assert.equal(
        teamsB.some((row) => row.name === "No team"),
        false,
      );
    });

    it("S12: top users keep the top 10, group untagged rows, rank ties and use range spend shares", async () => {
      const periods = dashboardModule.getDashboardPeriods("7d", FIXED_NOW);
      const users = await dashboardModule.getTopUsers(
        s12OrgA.orgId,
        "7d",
        FIXED_NOW,
      );
      assert.ok(users);

      const expected = await sqlTopUsers(
        s12OrgA.orgId,
        periods.current.start,
        periods.current.endExclusive,
      );
      assert.deepEqual(users, expected);

      assert.deepEqual(
        users.map((row) => row.userTag),
        [
          "s12_bob",
          "s12_alice",
          "s12_tie_multi",
          "s12_tie_a",
          "s12_tie_b",
          null,
          "s12_carol",
          "s12_d",
          "s12_e",
          "s12_f",
        ],
      );
      assert.deepEqual(
        users.map((row) => row.requests),
        [1, 2, 2, 1, 1, 2, 1, 1, 1, 1],
      );
      assert.deepEqual(
        users.map((row) => row.spendInr),
        [
          "100.000000",
          "75.000000",
          "30.000000",
          "30.000000",
          "30.000000",
          "20.000000",
          "10.000000",
          "5.000000",
          "4.000000",
          "3.000000",
        ],
      );
      assert.deepEqual(
        users.map((row) => row.sharePercent),
        [
          "32.21",
          "24.15",
          "9.66",
          "9.66",
          "9.66",
          "6.44",
          "3.22",
          "1.61",
          "1.29",
          "0.97",
        ],
      );

      for (const excluded of ["s12_g", "s12_h", "s12_i"]) {
        assert.equal(
          users.some((row) => row.userTag === excluded),
          false,
          `${excluded} should be outside the top 10`,
        );
      }

      const untagged = users.find((row) => row.userTag === null);
      assert.ok(untagged);
      assert.equal(untagged.requests, 2);
      assert.equal(untagged.spendInr, "20.000000");

      const zeroNow = new Date("2026-12-29T00:00:00+05:30");
      const zeroUsers = await dashboardModule.getTopUsers(
        s12OrgB.orgId,
        "7d",
        zeroNow,
      );
      assert.ok(zeroUsers);
      assert.deepEqual(zeroUsers, [
        {
          userTag: "s12_zero_only_user",
          requests: 1,
          spendInr: "0.000000",
          sharePercent: "0.00",
        },
      ]);
    });

    it("S12: model breakdown groups provider and model, excludes NULL models and uses range spend shares", async () => {
      const periods = dashboardModule.getDashboardPeriods("7d", FIXED_NOW);
      const models = await dashboardModule.getModelBreakdown(
        s12OrgA.orgId,
        "7d",
        FIXED_NOW,
      );
      assert.ok(models);

      const expected = await sqlModelBreakdown(
        s12OrgA.orgId,
        periods.current.start,
        periods.current.endExclusive,
      );
      assert.deepEqual(models, expected);

      assert.deepEqual(
        models.map((row) => `${row.provider}/${row.model}`),
        [
          "groq/gpt-oss-20b",
          "openai/gpt-4o",
          "gemini/gemini-3-flash-preview",
          "groq/gpt-oss-120b",
        ],
      );
      assert.deepEqual(
        models.map((row) => row.requests),
        [5, 3, 2, 5],
      );
      assert.deepEqual(
        models.map((row) => row.spendInr),
        ["200.000000", "75.000000", "17.000000", "10.500000"],
      );
      assert.deepEqual(
        models.map((row) => row.sharePercent),
        ["64.41", "24.15", "5.48", "3.38"],
      );
      // The NULL-model row (₹8) is excluded from the groups but still part of
      // the selected range's total spend denominator (₹310.50).
      assert.equal(
        models.reduce((sum, row) => sum + Number(row.spendInr), 0),
        302.5,
      );
      assert.equal(
        models.some((row) => row.model === null || row.model === ""),
        false,
      );

      const zeroNow = new Date("2026-12-29T00:00:00+05:30");
      const zeroModels = await dashboardModule.getModelBreakdown(
        s12OrgB.orgId,
        "7d",
        zeroNow,
      );
      assert.ok(zeroModels);
      assert.deepEqual(zeroModels, [
        {
          provider: "orgb",
          model: "orgb_zero_model",
          requests: 1,
          spendInr: "0.000000",
          sharePercent: "0.00",
        },
      ]);
    });

    it("S12: org isolation keeps other orgs' rows out of all three breakdowns", async () => {
      const [teamsA, usersA, modelsA, teamsB, usersB, modelsB] =
        await Promise.all([
          dashboardModule.getTeamBudgetBreakdown(s12OrgA.orgId, FIXED_NOW),
          dashboardModule.getTopUsers(s12OrgA.orgId, "7d", FIXED_NOW),
          dashboardModule.getModelBreakdown(s12OrgA.orgId, "7d", FIXED_NOW),
          dashboardModule.getTeamBudgetBreakdown(s12OrgB.orgId, FIXED_NOW),
          dashboardModule.getTopUsers(s12OrgB.orgId, "7d", FIXED_NOW),
          dashboardModule.getModelBreakdown(s12OrgB.orgId, "7d", FIXED_NOW),
        ]);
      assert.ok(teamsA && usersA && modelsA && teamsB && usersB && modelsB);

      assert.equal(
        teamsA.some((row) => row.name === `${TEST_S12_PREFIX}org_b_team`),
        false,
      );
      assert.equal(
        teamsB.some((row) => row.name === `${TEST_S12_PREFIX}over`),
        false,
      );

      assert.equal(
        usersA.some(
          (row) =>
            row.userTag === "s12_org_b_user" ||
            row.userTag === "s12_zero_only_user",
        ),
        false,
      );
      assert.equal(
        usersB.some(
          (row) => row.userTag === "s12_alice" || row.userTag === "s12_bob",
        ),
        false,
      );
      assert.equal(
        usersB.some((row) => row.userTag === "s12_org_b_user"),
        true,
      );

      assert.equal(
        modelsA.some((row) => row.provider === "orgb"),
        false,
      );
      assert.equal(
        modelsB.some((row) => row.provider !== "orgb"),
        false,
      );
    });

    it("S12: signed-in GET /dashboard shows the three breakdown headings and fixture values in HTML", async () => {
      const result = await fetchDashboardPage(server);
      assert.equal(result.status, 200);

      assert.ok(result.html.includes("Team budgets — this month (IST)"));
      assert.ok(result.html.includes("Top users"));
      assert.ok(result.html.includes("Cost by model"));

      const teamName = `${TEST_S12_PREFIX}page_${runId}`;
      const pageUserTag = `${TEST_S12_PREFIX}${runId}_page_user`;
      for (const value of [
        teamName,
        formatInr("50000.000000"),
        formatInr("100000.00"),
        "50.00%",
        pageUserTag,
        "test_s12/s12_page_model",
        "Provider/model",
      ]) {
        assert.ok(
          result.html.includes(value),
          `expected dashboard HTML to include ${value}`,
        );
      }
      assert.equal(
        result.html.includes("Dashboard is temporarily unavailable"),
        false,
      );
      assertNoSecrets(result.html);

      const range7 = await fetchDashboardPage(server, "?range=7d");
      assert.equal(range7.status, 200);
      for (const value of [teamName, pageUserTag, "test_s12/s12_page_model"]) {
        assert.ok(
          range7.html.includes(value),
          `expected ?range=7d HTML to include ${value}`,
        );
      }
      assertNoSecrets(range7.html);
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
