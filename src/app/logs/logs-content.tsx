import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  getRequestLogsPage,
  parsePageNumber,
  REQUEST_LOGS_PAGE_SIZE,
} from "@/lib/db/request-logs";
import { RequestLogsTable } from "./request-logs-table";

type LogsContentProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function pageHref(page: number): string {
  return page <= 1 ? "/logs" : `/logs?page=${page}`;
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

function EmptyState({ page }: { page: number }) {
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
      title="No request logs yet"
      description="Send a request through the gateway and it will appear here."
    />
  );
}

function ErrorState() {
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

function LogsPagination({
  page,
  hasNextPage,
}: {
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
          <Link href={pageHref(page - 1)} rel="prev">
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
          <Link href={pageHref(page + 1)} rel="next">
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

export async function LogsContent({ searchParams }: LogsContentProps) {
  const params = await searchParams;
  const page = parsePageNumber(params.page);

  let result;

  try {
    result = await getRequestLogsPage(page);
  } catch {
    // Keep the message generic: no connection string, SQL, or credentials.
    console.error("[logs] failed to load request logs");
    return <ErrorState />;
  }

  if (!result) {
    return <ErrorState />;
  }

  if (result.rows.length === 0) {
    return <EmptyState page={page} />;
  }

  return (
    <div className="space-y-4">
      <p className="type-secondary text-muted-foreground">
        Newest first · {REQUEST_LOGS_PAGE_SIZE} per page · metadata only
      </p>
      <RequestLogsTable rows={result.rows} />
      <LogsPagination page={page} hasNextPage={result.hasNextPage} />
    </div>
  );
}
