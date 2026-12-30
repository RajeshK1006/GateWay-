import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  getDailySpend,
  getDashboardKpis,
  getModelBreakdown,
  getTeamBudgetBreakdown,
  getTopUsers,
  parseDashboardRange,
  type DashboardKpis,
  type DashboardDailySpendPoint,
  type ModelBreakdownRow,
  type TeamBudgetBreakdownRow,
  type TopUserRow,
} from "@/lib/db/dashboard";
import { describeDbError } from "@/lib/db/errors";
import { DASHBOARD_EMPTY_MESSAGE } from "@/lib/dashboard/format";
import { dashboardRangeDays } from "@/lib/dashboard/range";
import {
  ModelBreakdownSection,
  TeamBudgetSection,
  TopUsersSection,
} from "./breakdowns";
import { KpiCards } from "./kpi-cards";
import { DashboardRangeControl } from "./range-control";
import { SpendChart } from "./spend-chart";

type DashboardContentProps = {
  orgId: string;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function StatePanel({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border px-6 py-12 text-center">
      <h2 className="type-subheading">{title}</h2>
      <p className="type-secondary mx-auto mt-2 max-w-md text-muted-foreground">
        {description}
      </p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function ErrorState() {
  return (
    <StatePanel
      title="Dashboard is temporarily unavailable"
      description="The dashboard could not be loaded. Check the server database configuration and try again."
      action={
        <Button asChild variant="outline" size="sm">
          <Link href="/dashboard">Try again</Link>
        </Button>
      }
    />
  );
}

function EmptyState() {
  return (
    <div className="rounded-lg border border-border px-6 py-12 text-center">
      <p className="type-secondary mx-auto max-w-md text-muted-foreground">
        {DASHBOARD_EMPTY_MESSAGE}
      </p>
      <div className="mt-5">
        <Button asChild variant="outline" size="sm">
          <Link href="/keys">Create an API key</Link>
        </Button>
      </div>
    </div>
  );
}

export async function DashboardContent({
  orgId,
  searchParams,
}: DashboardContentProps) {
  const params = await searchParams;
  const range = parseDashboardRange(params.range);
  const days = dashboardRangeDays(range);

  let kpis: DashboardKpis | null = null;
  let dailySpend: DashboardDailySpendPoint[] | null = null;
  let teamBreakdown: TeamBudgetBreakdownRow[] | null = null;
  let topUsers: TopUserRow[] | null = null;
  let modelBreakdown: ModelBreakdownRow[] | null = null;
  const now = new Date();

  try {
    [kpis, dailySpend, teamBreakdown, topUsers, modelBreakdown] =
      await Promise.all([
        getDashboardKpis(orgId, range, now),
        getDailySpend(orgId, range, now),
        getTeamBudgetBreakdown(orgId, now),
        getTopUsers(orgId, range, now),
        getModelBreakdown(orgId, range, now),
      ]);
  } catch (error) {
    // Let Next.js handle redirects and framework render signals.
    unstable_rethrow(error);
    // Keep the message safe: no connection string, SQL, or credentials.
    console.error(
      `[dashboard] failed to load dashboard (${describeDbError(error)})`,
    );
    return <ErrorState />;
  }

  if (
    !kpis ||
    !dailySpend ||
    !teamBreakdown ||
    !topUsers ||
    !modelBreakdown
  ) {
    return <ErrorState />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="type-secondary text-muted-foreground">
          Last {days} IST days · compared with the previous {days} days
        </p>
        <DashboardRangeControl range={range} />
      </div>

      {kpis.current.requests === 0 ? (
        <EmptyState />
      ) : (
        <>
          <KpiCards kpis={kpis} days={days} />

          <section
            aria-labelledby="spend-chart-heading"
            className="min-w-0 rounded-lg border border-border bg-card p-4"
          >
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="spend-chart-heading" className="type-section">
                Spend over time
              </h2>
              <p className="type-secondary text-muted-foreground">
                Daily spend in INR · IST days
              </p>
            </div>
            <SpendChart points={dailySpend} />
          </section>
        </>
      )}

      <TeamBudgetSection rows={teamBreakdown} />
      <TopUsersSection rows={topUsers} days={days} />
      <ModelBreakdownSection rows={modelBreakdown} days={days} />
    </div>
  );
}
