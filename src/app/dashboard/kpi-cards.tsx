import type { ReactNode } from "react";
import {
  computeKpiChange,
  formatBudgetPercent,
  formatCount,
  formatErrorRate,
  formatInr2,
  type KpiChange,
} from "@/lib/dashboard/format";
import type { DashboardKpis } from "@/lib/db/dashboard";

function ChangeLine({
  change,
  days,
}: {
  change: KpiChange;
  days: number;
}) {
  if (!change) {
    return (
      <p className="type-meta mt-2 text-muted-foreground">
        <span aria-hidden="true">—</span>
        <span className="sr-only">No change available</span>{" "}
        <span>vs previous {days} days</span>
      </p>
    );
  }

  const arrow =
    change.direction === "up"
      ? "↑"
      : change.direction === "down"
        ? "↓"
        : "→";
  const directionLabel =
    change.direction === "up"
      ? "Up"
      : change.direction === "down"
        ? "Down"
        : "Unchanged";

  return (
    <p className="type-meta mt-2 text-muted-foreground">
      <span aria-hidden="true">{arrow}</span>{" "}
      <span className="tabular-nums">
        {change.percent.toFixed(1)}%
      </span>{" "}
      <span className="sr-only">{directionLabel}</span>
      <span>vs previous {days} days</span>
    </p>
  );
}

function KpiCard({
  id,
  label,
  value,
  footer,
}: {
  id: string;
  label: string;
  value: string;
  footer: ReactNode;
}) {
  return (
    <article
      data-kpi={id}
      className="flex min-w-0 flex-col rounded-lg border border-border bg-card p-4"
    >
      <h2 className="type-label text-muted-foreground">{label}</h2>
      <p
        data-kpi-value={id}
        className="type-section mt-2 truncate font-mono tabular-nums"
      >
        {value}
      </p>
      {footer}
    </article>
  );
}

export function KpiCards({
  kpis,
  days,
}: {
  kpis: DashboardKpis;
  days: number;
}) {
  const { current, previous, budget } = kpis;

  return (
    <section aria-label="Key metrics">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard
          id="spend"
          label="Spend"
          value={formatInr2(current.spendInr)}
          footer={
            <ChangeLine
              change={computeKpiChange(
                current.spendInr,
                previous.spendInr,
              )}
              days={days}
            />
          }
        />
        <KpiCard
          id="requests"
          label="Requests"
          value={formatCount(current.requests)}
          footer={
            <ChangeLine
              change={computeKpiChange(
                current.requests,
                previous.requests,
              )}
              days={days}
            />
          }
        />
        <KpiCard
          id="avg-cost"
          label="Avg cost per successful request"
          value={formatInr2(current.avgCostPerSuccessfulRequestInr)}
          footer={
            <ChangeLine
              change={computeKpiChange(
                current.avgCostPerSuccessfulRequestInr,
                previous.avgCostPerSuccessfulRequestInr,
              )}
              days={days}
            />
          }
        />
        <KpiCard
          id="error-rate"
          label="Error rate"
          value={formatErrorRate(current.errorRate)}
          footer={
            <ChangeLine
              change={computeKpiChange(
                current.errorRate,
                previous.errorRate,
              )}
              days={days}
            />
          }
        />
        <KpiCard
          id="budget"
          label="Budget used this month"
          value={
            budget
              ? formatBudgetPercent(budget.percentUsed)
              : "No budgets set"
          }
          footer={
            budget ? (
              <p className="type-meta mt-2 text-muted-foreground">
                <span className="tabular-nums">
                  {formatInr2(budget.monthToDateSpendInr)}
                </span>{" "}
                of{" "}
                <span className="tabular-nums">
                  {formatInr2(budget.totalBudgetInr)}
                </span>
                <span className="sr-only"> (IST calendar month)</span>
              </p>
            ) : (
              <p className="type-meta mt-2 text-muted-foreground">
                IST calendar month
              </p>
            )
          }
        />
      </div>
    </section>
  );
}
