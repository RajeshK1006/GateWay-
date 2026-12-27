import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { describeDbError } from "@/lib/db/errors";
import {
  getRequestLogsFilterOptions,
  getRequestLogsPage,
  parsePageNumber,
  REQUEST_LOGS_PAGE_SIZE,
  type RequestLogsFilterOptions,
  type RequestLogsPage,
} from "@/lib/db/request-logs";
import {
  buildLogsHref,
  formatIstDate,
  hasActiveFilters,
  parseRequestLogFilters,
  type RequestLogFilters,
} from "@/lib/logs/filters";
import { LogsFilters } from "./logs-filters";
import { RequestLogsTable } from "./request-logs-table";

type LogsContentProps = {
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

function EmptyState({
  filters,
  page,
}: {
  filters: RequestLogFilters;
  page: number;
}) {
  if (hasActiveFilters(filters)) {
    if (page > 1) {
      return (
        <StatePanel
          title="No request logs on this page"
          description="This page is beyond the newest matching requests."
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={buildLogsHref(filters, 1)}>Back to first page</Link>
            </Button>
          }
        />
      );
    }

    return (
      <StatePanel
        title="No request logs match these filters"
        description="Try a different search term or date range, or clear the filters to see every request."
        action={
          <Button asChild variant="outline" size="sm">
            <Link href="/logs">Clear filters</Link>
          </Button>
        }
      />
    );
  }

  if (page > 1) {
    return (
      <StatePanel
        title="No request logs on this page"
        description="This page is beyond the newest recorded requests."
        action={
          <Button asChild variant="outline" size="sm">
            <Link href="/logs">Back to latest</Link>
          </Button>
        }
      />
    );
  }

  return (
    <StatePanel
      title="No requests yet"
      description="Create an API key on /keys and send your first request."
      action={
        <Button asChild variant="outline" size="sm">
          <Link href="/keys">Create an API key</Link>
        </Button>
      }
    />
  );
}

export function ErrorState() {
  return (
    <StatePanel
      title="Request logs are temporarily unavailable"
      description="The request log could not be loaded. Check the server database configuration and try again."
      action={
        <Button asChild variant="outline" size="sm">
          <Link href="/logs">Try again</Link>
        </Button>
      }
    />
  );
}

function ActiveFiltersSummary({ filters }: { filters: RequestLogFilters }) {
  const parts: string[] = [];

  if (filters.q) {
    parts.push(`search "${filters.q}"`);
  }

  if (filters.model) {
    parts.push(`model ${filters.model}`);
  }

  if (filters.status !== null) {
    parts.push(`status ${filters.status}`);
  }

  if (filters.from && filters.to) {
    parts.push(`${formatIstDate(filters.from)} to ${formatIstDate(filters.to)}`);
  } else if (filters.from) {
    parts.push(`from ${formatIstDate(filters.from)}`);
  } else if (filters.to) {
    parts.push(`until ${formatIstDate(filters.to)}`);
  }

  return (
    <p className="type-secondary text-muted-foreground">
      Active filters: {parts.join(" · ")} (IST)
    </p>
  );
}

function LogsPagination({
  filters,
  page,
  hasNextPage,
}: {
  filters: RequestLogFilters;
  page: number;
  hasNextPage: boolean;
}) {
  return (
    <nav
      aria-label="Request log pagination"
      className="flex items-center justify-between gap-3"
    >
      {page > 1 ? (
        <Button asChild variant="outline" size="sm">
          <Link href={buildLogsHref(filters, page - 1)} rel="prev">
            Previous
          </Link>
        </Button>
      ) : (
        <Button variant="outline" size="sm" disabled>
          Previous
        </Button>
      )}

      <p className="type-secondary text-muted-foreground">Page {page}</p>

      {hasNextPage ? (
        <Button asChild variant="outline" size="sm">
          <Link href={buildLogsHref(filters, page + 1)} rel="next">
            Next
          </Link>
        </Button>
      ) : (
        <Button variant="outline" size="sm" disabled>
          Next
        </Button>
      )}
    </nav>
  );
}

export async function LogsContent({ orgId, searchParams }: LogsContentProps) {
  const params = await searchParams;
  const page = parsePageNumber(params.page);
  const { filters, fromDate, toDateExclusive, invalidDateRange } =
    parseRequestLogFilters(params);

  let options: RequestLogsFilterOptions | null = null;
  let result: RequestLogsPage | null = null;

  try {
    if (invalidDateRange) {
      options = await getRequestLogsFilterOptions(orgId);
    } else {
      [options, result] = await Promise.all([
        getRequestLogsFilterOptions(orgId),
        getRequestLogsPage(orgId, {
          page,
          filters,
          fromDate,
          toDateExclusive,
        }),
      ]);
    }
  } catch (error) {
    // Let Next.js handle redirects and framework render signals.
    unstable_rethrow(error);
    // Keep the message safe: no connection string, SQL, or credentials.
    console.error(
      `[logs] failed to load request logs (${describeDbError(error)})`,
    );
    return <ErrorState />;
  }

  if (!options) {
    return <ErrorState />;
  }

  if (invalidDateRange) {
    return (
      <div className="space-y-4">
        <LogsFilters
          key={buildLogsHref(filters)}
          filters={filters}
          options={options}
        />
        <StatePanel
          title="Invalid date range"
          description="The From date is after the To date. Adjust the dates to see request logs."
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={buildLogsHref({ ...filters, from: null, to: null })}>
                Clear dates
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (!result) {
    return <ErrorState />;
  }

  return (
    <div className="space-y-4">
      <LogsFilters
        key={buildLogsHref(filters)}
        filters={filters}
        options={options}
      />

      {hasActiveFilters(filters) ? (
        <ActiveFiltersSummary filters={filters} />
      ) : null}

      {result.rows.length === 0 ? (
        <EmptyState filters={filters} page={page} />
      ) : (
        <>
          <p className="type-secondary text-muted-foreground">
            Newest first · {REQUEST_LOGS_PAGE_SIZE} per page · metadata only
          </p>
          <RequestLogsTable rows={result.rows} />
          <LogsPagination
            filters={filters}
            page={page}
            hasNextPage={result.hasNextPage}
          />
        </>
      )}
    </div>
  );
}
