import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { withDbRetry } from "@/lib/db/errors";
import {
  getDashboardPeriods,
  type DashboardRange,
} from "@/lib/dashboard/range";

export {
  dashboardRangeDays,
  DASHBOARD_RANGES,
  DEFAULT_DASHBOARD_RANGE,
  getDashboardPeriods,
  parseDashboardRange,
} from "@/lib/dashboard/range";
export type { DashboardPeriods, DashboardWindow } from "@/lib/dashboard/range";
export type { DashboardRange };

export type DashboardPeriodKpis = {
  /** SUM(cost_inr) as an exact 6-decimal string. */
  spendInr: string;
  requests: number;
  /** Requests with a 2xx status. */
  successfulRequests: number;
  /** Non-2xx requests / requests, as an exact 6-decimal fraction string. */
  errorRate: string;
  /** Exact 6-decimal string, or null when there are no successful requests. */
  avgCostPerSuccessfulRequestInr: string | null;
};

export type DashboardBudget = {
  /** IST calendar-month-to-date spend as an exact 6-decimal string. */
  monthToDateSpendInr: string;
  /** SUM of non-NULL team monthly budgets, as an exact 2-decimal string. */
  totalBudgetInr: string;
  /** Spend / budget * 100 as an exact 2-decimal percent string. */
  percentUsed: string | null;
};

export type DashboardKpis = {
  range: DashboardRange;
  current: DashboardPeriodKpis;
  previous: DashboardPeriodKpis;
  /** Null when the org has no teams with a non-NULL monthly budget. */
  budget: DashboardBudget | null;
};

export type DashboardDailySpendPoint = {
  /** IST calendar day (`YYYY-MM-DD`). */
  date: string;
  /** Daily SUM(cost_inr) as an exact 6-decimal string. */
  spendInr: string;
  requests: number;
};

type KpiRow = {
  current_spend: string | null;
  current_requests: number | string | null;
  current_success: number | string | null;
  current_error_rate: string | null;
  current_avg_cost: string | null;
  previous_spend: string | null;
  previous_requests: number | string | null;
  previous_success: number | string | null;
  previous_error_rate: string | null;
  previous_avg_cost: string | null;
  month_to_date_spend: string | null;
  total_budget: string | null;
  budget_percent_used: string | null;
};

type DailyRow = {
  date: string;
  spend_inr: string | null;
  requests: number | string | null;
};

function toCount(value: number | string | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Dashboard KPI aggregates for an org and range. Every query filters by the
 * required `orgId`; money math stays in SQL `numeric` and is returned as exact
 * decimal strings (never summed as JS floats).
 */
export async function getDashboardKpis(
  orgId: string,
  range: DashboardRange,
  now: Date = new Date(),
): Promise<DashboardKpis | null> {
  const db = getDb();

  if (!db) {
    return null;
  }

  const periods = getDashboardPeriods(range, now);
  // Send ISO strings with explicit timestamptz casts so the Neon HTTP driver
  // never has to serialize a JS Date parameter.
  const currentStart = periods.current.start.toISOString();
  const currentEnd = periods.current.endExclusive.toISOString();
  const previousStart = periods.previous.start.toISOString();
  const previousEnd = periods.previous.endExclusive.toISOString();
  const monthStart = periods.monthToDate.start.toISOString();

  const result = await withDbRetry(async () =>
    db.execute(sql`
      with filtered as (
        select created_at, cost_inr, status
          from public.request_logs
         where org_id = ${orgId}
           and (
             (created_at >= ${currentStart}::timestamptz and created_at < ${currentEnd}::timestamptz)
             or
             (created_at >= ${previousStart}::timestamptz and created_at < ${previousEnd}::timestamptz)
           )
      ),
      agg as (
        select
          coalesce(
            sum(cost_inr) filter (
              where created_at >= ${currentStart}::timestamptz and created_at < ${currentEnd}::timestamptz
            ),
            0
          )::numeric as current_spend,
          count(*) filter (
            where created_at >= ${currentStart}::timestamptz and created_at < ${currentEnd}::timestamptz
          )::int as current_requests,
          count(*) filter (
            where created_at >= ${currentStart}::timestamptz and created_at < ${currentEnd}::timestamptz
              and status >= 200 and status < 300
          )::int as current_success,
          coalesce(
            sum(cost_inr) filter (
              where created_at >= ${currentStart}::timestamptz and created_at < ${currentEnd}::timestamptz
                and status >= 200 and status < 300
            ),
            0
          )::numeric as current_success_spend,
          coalesce(
            sum(cost_inr) filter (
              where created_at >= ${previousStart}::timestamptz and created_at < ${previousEnd}::timestamptz
            ),
            0
          )::numeric as previous_spend,
          count(*) filter (
            where created_at >= ${previousStart}::timestamptz and created_at < ${previousEnd}::timestamptz
          )::int as previous_requests,
          count(*) filter (
            where created_at >= ${previousStart}::timestamptz and created_at < ${previousEnd}::timestamptz
              and status >= 200 and status < 300
          )::int as previous_success,
          coalesce(
            sum(cost_inr) filter (
              where created_at >= ${previousStart}::timestamptz and created_at < ${previousEnd}::timestamptz
                and status >= 200 and status < 300
            ),
            0
          )::numeric as previous_success_spend
        from filtered
      ),
      base as (
        select
          current_spend,
          current_requests,
          current_success,
          current_success_spend,
          previous_spend,
          previous_requests,
          previous_success,
          previous_success_spend,
          (
            select coalesce(sum(cost_inr), 0)::numeric
              from public.request_logs
             where org_id = ${orgId}
               and created_at >= ${monthStart}::timestamptz
               and created_at < ${currentEnd}::timestamptz
          ) as month_to_date_spend,
          (
            select sum(monthly_budget_inr)::numeric
              from public.teams
             where org_id = ${orgId}
               and monthly_budget_inr is not null
          ) as total_budget
        from agg
      )
      select
        round(current_spend, 6)::text as current_spend,
        current_requests,
        current_success,
        case
          when current_requests > 0 then
            round((current_requests - current_success)::numeric / current_requests, 6)::text
          else '0.000000'
        end as current_error_rate,
        case
          when current_success > 0 then
            round(current_success_spend / current_success, 6)::text
          else null
        end as current_avg_cost,
        round(previous_spend, 6)::text as previous_spend,
        previous_requests,
        previous_success,
        case
          when previous_requests > 0 then
            round((previous_requests - previous_success)::numeric / previous_requests, 6)::text
          else '0.000000'
        end as previous_error_rate,
        case
          when previous_success > 0 then
            round(previous_success_spend / previous_success, 6)::text
          else null
        end as previous_avg_cost,
        round(month_to_date_spend, 6)::text as month_to_date_spend,
        round(total_budget, 2)::text as total_budget,
        case
          when total_budget is not null and total_budget > 0 then
            round(month_to_date_spend / total_budget * 100, 2)::text
          else null
        end as budget_percent_used
      from base
    `),
  );

  const row = (result.rows as unknown as KpiRow[])[0];

  if (!row) {
    return null;
  }

  const current: DashboardPeriodKpis = {
    spendInr: String(row.current_spend ?? "0.000000"),
    requests: toCount(row.current_requests),
    successfulRequests: toCount(row.current_success),
    errorRate: String(row.current_error_rate ?? "0.000000"),
    avgCostPerSuccessfulRequestInr:
      row.current_avg_cost === null || row.current_avg_cost === undefined
        ? null
        : String(row.current_avg_cost),
  };

  const previous: DashboardPeriodKpis = {
    spendInr: String(row.previous_spend ?? "0.000000"),
    requests: toCount(row.previous_requests),
    successfulRequests: toCount(row.previous_success),
    errorRate: String(row.previous_error_rate ?? "0.000000"),
    avgCostPerSuccessfulRequestInr:
      row.previous_avg_cost === null || row.previous_avg_cost === undefined
        ? null
        : String(row.previous_avg_cost),
  };

  const budget: DashboardBudget | null =
    row.total_budget === null || row.total_budget === undefined
      ? null
      : {
          monthToDateSpendInr: String(
            row.month_to_date_spend ?? "0.000000",
          ),
          totalBudgetInr: String(row.total_budget),
          percentUsed:
            row.budget_percent_used === null ||
            row.budget_percent_used === undefined
              ? null
              : String(row.budget_percent_used),
        };

  return {
    range: periods.range,
    current,
    previous,
    budget,
  };
}

/**
 * One entry per IST calendar day in the range, zero-filled with
 * `generate_series` so days without traffic show 0 instead of gaps.
 */
export async function getDailySpend(
  orgId: string,
  range: DashboardRange,
  now: Date = new Date(),
): Promise<DashboardDailySpendPoint[] | null> {
  const db = getDb();

  if (!db) {
    return null;
  }

  const periods = getDashboardPeriods(range, now);
  const { fromDate, toDate } = periods.current;
  const start = periods.current.start.toISOString();
  const endExclusive = periods.current.endExclusive.toISOString();

  const result = await withDbRetry(async () =>
    db.execute(sql`
      with days as (
        select generate_series(
          ${fromDate}::date,
          ${toDate}::date,
          interval '1 day'
        )::date as day
      ),
      daily as (
        select
          (created_at at time zone 'Asia/Kolkata')::date as day,
          coalesce(sum(cost_inr), 0)::numeric as spend,
          count(*)::int as requests
        from public.request_logs
        where org_id = ${orgId}
          and created_at >= ${start}::timestamptz
          and created_at < ${endExclusive}::timestamptz
        group by 1
      )
      select
        to_char(days.day, 'YYYY-MM-DD') as date,
        round(coalesce(daily.spend, 0), 6)::text as spend_inr,
        coalesce(daily.requests, 0)::int as requests
      from days
      left join daily on daily.day = days.day
      order by days.day
    `),
  );

  const rows = result.rows as unknown as DailyRow[];

  return rows.map((row) => ({
    date: String(row.date),
    spendInr: String(row.spend_inr ?? "0.000000"),
    requests: toCount(row.requests),
  }));
}

export type TeamBudgetBreakdownRow = {
  /** Null for the "No team" row (request_logs with team_id NULL). */
  teamId: string | null;
  name: string;
  /** IST month-to-date SUM(cost_inr) as an exact 6-decimal string. */
  spendInr: string;
  /** Monthly budget as an exact 2-decimal string, or null when unset. */
  budgetInr: string | null;
  /** Spend / budget * 100 as an exact 2-decimal percent string, or null. */
  percentUsed: string | null;
  /** True only when the team has a budget and spend is strictly above it. */
  overBudget: boolean;
};

export type TopUserRow = {
  /** Null for the merged NULL/blank user_tag group ("(untagged)"). */
  userTag: string | null;
  requests: number;
  /** Range SUM(cost_inr) as an exact 6-decimal string. */
  spendInr: string;
  /** Spend / range total * 100 as an exact 2-decimal string ("0.00" if total 0). */
  sharePercent: string;
};

export type ModelBreakdownRow = {
  provider: string | null;
  model: string;
  requests: number;
  /** Range SUM(cost_inr) as an exact 6-decimal string. */
  spendInr: string;
  /** Spend / range total * 100 as an exact 2-decimal string ("0.00" if total 0). */
  sharePercent: string;
};

type TeamBudgetRowRaw = {
  team_id: string | null;
  name: string | null;
  spend_inr: string | null;
  budget_inr: string | null;
  percent_used: string | null;
  over_budget: boolean | null;
};

type TopUserRowRaw = {
  user_tag: string | null;
  requests: number | string | null;
  spend_inr: string | null;
  share_percent: string | null;
};

type ModelBreakdownRowRaw = {
  provider: string | null;
  model: string | null;
  requests: number | string | null;
  spend_inr: string | null;
  share_percent: string | null;
};

/**
 * Spend by team against budget for the IST calendar month to date, regardless
 * of the selected dashboard range. Always includes every org team (including
 * zero spend), plus one "No team" row when untagged-team spend is above zero.
 * Sorted by spend desc, then name.
 */
export async function getTeamBudgetBreakdown(
  orgId: string,
  now: Date = new Date(),
): Promise<TeamBudgetBreakdownRow[] | null> {
  const db = getDb();

  if (!db) {
    return null;
  }

  const monthStart = getDashboardPeriods(
    "30d",
    now,
  ).monthToDate.start.toISOString();
  const nowIso = now.toISOString();

  const result = await withDbRetry(async () =>
    db.execute(sql`
      with mtd as (
        select
          team_id,
          coalesce(sum(cost_inr), 0)::numeric as spend
        from public.request_logs
        where org_id = ${orgId}
          and created_at >= ${monthStart}::timestamptz
          and created_at < ${nowIso}::timestamptz
        group by team_id
      ),
      teams_agg as (
        select
          t.id::text as team_id,
          t.name as name,
          coalesce(m.spend, 0)::numeric as spend,
          t.monthly_budget_inr as budget
        from public.teams t
        left join mtd m on m.team_id = t.id
        where t.org_id = ${orgId}
      ),
      combined as (
        select team_id, name, spend, budget
        from teams_agg
        union all
        select
          null::text as team_id,
          'No team'::text as name,
          spend,
          null::numeric as budget
        from mtd
        where team_id is null
          and spend > 0
      )
      select
        team_id,
        name,
        round(spend, 6)::text as spend_inr,
        round(budget, 2)::text as budget_inr,
        case
          when budget is not null and budget > 0 then
            round(spend / budget * 100, 2)::text
          else null
        end as percent_used,
        case
          when budget is not null and spend > budget then true
          else false
        end as over_budget
      from combined
      order by spend desc, name asc
    `),
  );

  const rows = result.rows as unknown as TeamBudgetRowRaw[];

  return rows.map((row) => ({
    teamId: row.team_id === null || row.team_id === undefined ? null : String(row.team_id),
    name: String(row.name ?? ""),
    spendInr: String(row.spend_inr ?? "0.000000"),
    budgetInr:
      row.budget_inr === null || row.budget_inr === undefined
        ? null
        : String(row.budget_inr),
    percentUsed:
      row.percent_used === null || row.percent_used === undefined
        ? null
        : String(row.percent_used),
    overBudget: Boolean(row.over_budget),
  }));
}

/**
 * Top 10 user tags by spend for the selected range. NULL and blank user_tag
 * values are grouped together into one `userTag: null` row. Ties sort by
 * requests desc, then user_tag asc (nulls last).
 */
export async function getTopUsers(
  orgId: string,
  range: DashboardRange,
  now: Date = new Date(),
): Promise<TopUserRow[] | null> {
  const db = getDb();

  if (!db) {
    return null;
  }

  const periods = getDashboardPeriods(range, now);
  const start = periods.current.start.toISOString();
  const end = periods.current.endExclusive.toISOString();

  const result = await withDbRetry(async () =>
    db.execute(sql`
      with scoped as (
        select nullif(btrim(user_tag), '') as user_tag, cost_inr
        from public.request_logs
        where org_id = ${orgId}
          and created_at >= ${start}::timestamptz
          and created_at < ${end}::timestamptz
      ),
      total as (
        select coalesce(sum(cost_inr), 0)::numeric as total_spend
        from scoped
      ),
      grouped as (
        select
          user_tag,
          count(*)::int as requests,
          coalesce(sum(cost_inr), 0)::numeric as spend
        from scoped
        group by user_tag
      )
      select
        g.user_tag as user_tag,
        g.requests,
        round(g.spend, 6)::text as spend_inr,
        case
          when t.total_spend > 0 then
            round(g.spend / t.total_spend * 100, 2)::text
          else '0.00'
        end as share_percent
      from grouped g
      cross join total t
      order by g.spend desc, g.requests desc, g.user_tag asc nulls last
      limit 10
    `),
  );

  const rows = result.rows as unknown as TopUserRowRaw[];

  return rows.map((row) => ({
    userTag:
      row.user_tag === null || row.user_tag === undefined
        ? null
        : String(row.user_tag),
    requests: toCount(row.requests),
    spendInr: String(row.spend_inr ?? "0.000000"),
    sharePercent: String(row.share_percent ?? "0.00"),
  }));
}

/**
 * Spend by provider + model for the selected range. Rows with a NULL model are
 * excluded; share percentages use the selected range's total spend across all
 * org rows (including excluded NULL-model rows).
 */
export async function getModelBreakdown(
  orgId: string,
  range: DashboardRange,
  now: Date = new Date(),
): Promise<ModelBreakdownRow[] | null> {
  const db = getDb();

  if (!db) {
    return null;
  }

  const periods = getDashboardPeriods(range, now);
  const start = periods.current.start.toISOString();
  const end = periods.current.endExclusive.toISOString();

  const result = await withDbRetry(async () =>
    db.execute(sql`
      with scoped as (
        select provider, model, cost_inr
        from public.request_logs
        where org_id = ${orgId}
          and created_at >= ${start}::timestamptz
          and created_at < ${end}::timestamptz
      ),
      total as (
        select coalesce(sum(cost_inr), 0)::numeric as total_spend
        from scoped
      ),
      grouped as (
        select
          provider,
          model,
          count(*)::int as requests,
          coalesce(sum(cost_inr), 0)::numeric as spend
        from scoped
        where model is not null
        group by provider, model
      )
      select
        g.provider as provider,
        g.model as model,
        g.requests,
        round(g.spend, 6)::text as spend_inr,
        case
          when t.total_spend > 0 then
            round(g.spend / t.total_spend * 100, 2)::text
          else '0.00'
        end as share_percent
      from grouped g
      cross join total t
      order by g.spend desc, g.provider asc nulls last, g.model asc
    `),
  );

  const rows = result.rows as unknown as ModelBreakdownRowRaw[];

  return rows.map((row) => ({
    provider:
      row.provider === null || row.provider === undefined
        ? null
        : String(row.provider),
    model: String(row.model ?? ""),
    requests: toCount(row.requests),
    spendInr: String(row.spend_inr ?? "0.000000"),
    sharePercent: String(row.share_percent ?? "0.00"),
  }));
}
