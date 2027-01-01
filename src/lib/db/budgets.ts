import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { withDbRetry } from "@/lib/db/errors";
import { teams } from "@/lib/db/schema";

/**
 * Budget reads for the gateway (S14, GW-04).
 *
 * `teams.monthly_budget_inr` is numeric(12,2) and `SUM(cost_inr)` is numeric;
 * both are returned as exact decimal strings. Failures throw so the gateway
 * can return 503 budget_check_unavailable with a safe describeDbError log.
 */

type Database = NonNullable<ReturnType<typeof getDb>>;

function requireDb(): Database {
  const db = getDb();
  if (!db) {
    throw new Error("Budget storage is unavailable.");
  }

  return db;
}

/**
 * Read a team's monthly budget in INR (exact decimal string) scoped to both
 * the organization and team. Returns null when the team has no budget.
 */
export async function getTeamMonthlyBudgetInr(
  orgId: string,
  teamId: string,
): Promise<string | null> {
  const db = requireDb();

  const rows = await withDbRetry(async () =>
    db
      .select({ monthlyBudgetInr: teams.monthlyBudgetInr })
      .from(teams)
      .where(and(eq(teams.id, teamId), eq(teams.orgId, orgId)))
      .limit(1),
  );

  const row = rows[0];
  if (!row || row.monthlyBudgetInr === null) {
    return null;
  }

  return String(row.monthlyBudgetInr);
}

/**
 * Sum `request_logs.cost_inr` for one organization and team from the supplied
 * IST month start instant (inclusive) as an exact 6-decimal INR string.
 */
export async function sumTeamMonthToDateSpendInr(
  orgId: string,
  teamId: string,
  monthStart: Date,
): Promise<string> {
  const db = requireDb();
  const monthStartIso = monthStart.toISOString();

  const result = await withDbRetry(async () =>
    db.execute(sql`
      select coalesce(sum(cost_inr), 0)::numeric(20, 6)::text as spend_inr
        from public.request_logs
       where org_id = ${orgId}
         and team_id = ${teamId}
         and created_at >= ${monthStartIso}::timestamptz
    `),
  );

  const row = (
    result.rows as unknown as Array<{ spend_inr?: string | null }>
  )[0];

  if (row?.spend_inr === null || row?.spend_inr === undefined) {
    return "0.000000";
  }

  return String(row.spend_inr);
}
