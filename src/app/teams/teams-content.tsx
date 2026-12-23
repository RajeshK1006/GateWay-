import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { TeamRecord } from "@/lib/db/teams";
import { CreateTeamForm } from "./create-team-form";

const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
});

const istDateFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
});

function formatBudget(value: string | null): string {
  if (value === null) {
    return "—";
  }

  const numeric = Number(value);
  return Number.isFinite(numeric) ? currencyFormatter.format(numeric) : "—";
}

function formatCreatedDate(value: Date | null): string {
  return value ? istDateFormatter.format(value) : "—";
}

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
      title="Teams are temporarily unavailable"
      description="The team list could not be loaded. Check the server database configuration and try again."
      action={
        <Button asChild variant="outline" size="sm">
          <Link href="/teams">Try again</Link>
        </Button>
      }
    />
  );
}

const headCellClass = "h-9 px-3 first:pl-4 last:pr-4";
const bodyCellClass = "p-3 first:pl-4 last:pr-4";

function TeamsTable({ teams }: { teams: TeamRecord[] }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <Table
        className="min-w-[520px]"
        containerProps={{
          role: "region",
          "aria-label": "Teams table",
          tabIndex: 0,
          className:
            "relative w-full overflow-x-auto focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
        }}
      >
        <TableHeader>
          <TableRow className="bg-muted/40 hover:bg-muted/40">
            <TableHead scope="col" className={headCellClass}>
              Name
            </TableHead>
            <TableHead scope="col" className={`${headCellClass} text-right`}>
              Monthly budget
            </TableHead>
            <TableHead scope="col" className={headCellClass}>
              Created
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {teams.map((team) => (
            <TableRow key={team.id} data-team-id={team.id}>
              <TableCell className={`${bodyCellClass} font-medium`}>
                {team.name ?? "—"}
              </TableCell>
              <TableCell
                className={`${bodyCellClass} text-right font-mono tabular-nums`}
              >
                {formatBudget(team.monthlyBudgetInr)}
              </TableCell>
              <TableCell
                className={`${bodyCellClass} type-meta whitespace-nowrap tabular-nums text-muted-foreground`}
              >
                {team.createdAt ? (
                  <time dateTime={team.createdAt.toISOString()}>
                    {formatCreatedDate(team.createdAt)}
                  </time>
                ) : (
                  "—"
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function TeamsContent({
  teams,
  canCreate,
}: {
  teams: TeamRecord[];
  canCreate: boolean;
}) {
  return (
    <div className="space-y-6">
      {canCreate ? (
        <CreateTeamForm />
      ) : (
        <StatePanel
          title="Only organization owners can create teams"
          description="Ask an organization owner to add or update a team."
        />
      )}

      <section aria-labelledby="teams-list-heading" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="teams-list-heading" className="type-section">
            Team list
          </h2>
          {teams.length > 0 ? (
            <p className="type-secondary text-muted-foreground">
              Newest first · monthly budgets in INR
            </p>
          ) : null}
        </div>

        {teams.length === 0 ? (
          <StatePanel
            title="No teams yet"
            description="Create a team with a monthly budget in INR to get started."
          />
        ) : (
          <TeamsTable teams={teams} />
        )}
      </section>
    </div>
  );
}
