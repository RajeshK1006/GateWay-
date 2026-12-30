import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatBudgetPercent,
  formatCount,
  formatInr2,
} from "@/lib/dashboard/format";
import type {
  ModelBreakdownRow,
  TeamBudgetBreakdownRow,
  TopUserRow,
} from "@/lib/db/dashboard";

function SectionHeader({
  id,
  title,
  caption,
}: {
  id: string;
  title: string;
  caption: string;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
      <h2 id={id} className="type-section">
        {title}
      </h2>
      <p className="type-secondary text-muted-foreground">{caption}</p>
    </div>
  );
}

function EmptySectionCopy({ children }: { children: string }) {
  return (
    <p className="type-secondary text-muted-foreground">{children}</p>
  );
}

export function TeamBudgetSection({
  rows,
}: {
  rows: TeamBudgetBreakdownRow[];
}) {
  return (
    <section
      aria-labelledby="team-budgets-heading"
      className="min-w-0 rounded-lg border border-border bg-card p-4"
    >
      <SectionHeader
        id="team-budgets-heading"
        title="Team budgets — this month (IST)"
        caption="IST calendar month to date"
      />

      {rows.length === 0 ? (
        <EmptySectionCopy>No teams yet.</EmptySectionCopy>
      ) : (
        <ul className="space-y-4">
          {rows.map((row) => {
            const key = row.teamId ?? "no-team";
            const hasBudget =
              row.budgetInr !== null && row.percentUsed !== null;
            const percentNumber = hasBudget ? Number(row.percentUsed) : 0;
            const barWidth = hasBudget
              ? Math.min(100, Math.max(0, percentNumber))
              : 0;
            const overflowInr =
              hasBudget && row.overBudget
                ? Number(row.spendInr) - Number(row.budgetInr)
                : 0;

            return (
              <li
                key={key}
                data-team-budget={row.name}
                data-over-budget={row.overBudget ? "true" : "false"}
                className="min-w-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="type-subheading min-w-0 break-words">
                    {row.name}
                  </p>
                  {row.overBudget ? (
                    <Badge variant="destructive">Over budget</Badge>
                  ) : row.budgetInr === null ? (
                    <Badge variant="outline">No budget</Badge>
                  ) : null}
                </div>

                {hasBudget ? (
                  <>
                    <div
                      className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted"
                      aria-hidden="true"
                    >
                      <div
                        className={cn(
                          "h-full rounded-full",
                          row.overBudget ? "bg-danger" : "bg-primary",
                        )}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                    <p className="type-secondary mt-2 text-muted-foreground">
                      <span className="tabular-nums">
                        {formatInr2(row.spendInr)}
                      </span>{" "}
                      of{" "}
                      <span className="tabular-nums">
                        {formatInr2(row.budgetInr)}
                      </span>{" "}
                      ·{" "}
                      <span className="tabular-nums">
                        {formatBudgetPercent(row.percentUsed)}
                      </span>
                      {row.overBudget ? (
                        <>
                          {" "}
                          ·{" "}
                          <span className="font-medium text-danger">
                            Over budget by{" "}
                            <span className="tabular-nums">
                              {formatInr2(overflowInr)}
                            </span>
                          </span>
                        </>
                      ) : null}
                    </p>
                  </>
                ) : (
                  <p className="type-secondary mt-2 text-muted-foreground">
                    Spend:{" "}
                    <span className="tabular-nums">
                      {formatInr2(row.spendInr)}
                    </span>
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function TopUsersSection({
  rows,
  days,
}: {
  rows: TopUserRow[];
  days: number;
}) {
  return (
    <section
      aria-labelledby="top-users-heading"
      className="min-w-0 rounded-lg border border-border bg-card p-4"
    >
      <SectionHeader
        id="top-users-heading"
        title="Top users"
        caption={`Top 10 by spend · last ${days} IST days`}
      />

      {rows.length === 0 ? (
        <EmptySectionCopy>No user spend in this period.</EmptySectionCopy>
      ) : (
        <Table containerProps={{ "aria-label": "Top users" }}>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead className="text-right">Requests</TableHead>
              <TableHead className="text-right">Spend</TableHead>
              <TableHead className="text-right">Share</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.userTag ?? "(untagged)"}>
                <TableCell className="max-w-64 truncate">
                  {row.userTag ?? "(untagged)"}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatCount(row.requests)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatInr2(row.spendInr)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatBudgetPercent(row.sharePercent)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

export function ModelBreakdownSection({
  rows,
  days,
}: {
  rows: ModelBreakdownRow[];
  days: number;
}) {
  return (
    <section
      aria-labelledby="model-breakdown-heading"
      className="min-w-0 rounded-lg border border-border bg-card p-4"
    >
      <SectionHeader
        id="model-breakdown-heading"
        title="Cost by model"
        caption={`Provider/model · last ${days} IST days`}
      />

      {rows.length === 0 ? (
        <EmptySectionCopy>No model spend in this period.</EmptySectionCopy>
      ) : (
        <Table containerProps={{ "aria-label": "Cost by model" }}>
          <TableHeader>
            <TableRow>
              <TableHead>Provider/model</TableHead>
              <TableHead className="text-right">Requests</TableHead>
              <TableHead className="text-right">Spend</TableHead>
              <TableHead className="text-right">Share</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const label = row.provider
                ? `${row.provider}/${row.model}`
                : row.model;

              return (
                <TableRow key={`${row.provider ?? ""}/${row.model}`}>
                  <TableCell className="max-w-72 truncate font-mono">
                    {label}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(row.requests)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatInr2(row.spendInr)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatBudgetPercent(row.sharePercent)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
