import type { Metadata } from "next";
import { redirect, unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { getCurrentMembership } from "@/lib/auth/current-membership";
import { SIGN_IN_PATH } from "@/lib/auth/routes";
import { describeDbError } from "@/lib/db/errors";
import { ErrorState, LogsContent } from "./logs-content";

export const metadata: Metadata = {
  title: "Request logs",
  description:
    "Recent gateway requests, newest first. Metadata only — no prompt or response content.",
};

const skeletonRows = Array.from({ length: 8 }, (_, index) => index);

const filterSkeletonSpans = [
  "xl:col-span-3",
  "xl:col-span-3",
  "xl:col-span-2",
  "xl:col-span-2",
  "xl:col-span-2",
] as const;

function LogsSkeleton() {
  return (
    <div aria-busy="true">
      <span role="status" className="sr-only">
        Loading request logs
      </span>
      <div className="rounded-lg border border-border p-4">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-12">
          {filterSkeletonSpans.map((span, index) => (
            <div key={`${span}-${index}`} className={`space-y-1.5 ${span}`}>
              <Skeleton className="h-3 w-16 animate-none" />
              <Skeleton className="h-8 w-full animate-none" />
            </div>
          ))}
        </div>
        <div className="mt-4 flex gap-2">
          <Skeleton className="h-8 w-24 animate-none" />
        </div>
      </div>
      <div className="mt-4 overflow-hidden rounded-lg border border-border">
        <div className="border-b border-border bg-muted/40 px-4 py-3">
          <Skeleton className="h-3 w-40 animate-none" />
        </div>
        {skeletonRows.map((row) => (
          <div
            key={row}
            className="grid grid-cols-[1.4fr_1fr_0.5fr_0.6fr_0.7fr_0.5fr] items-center gap-4 border-b border-border px-4 py-3 last:border-0"
          >
            <Skeleton className="h-4 w-full animate-none" />
            <Skeleton className="h-4 w-4/5 animate-none" />
            <Skeleton className="h-4 w-10 animate-none" />
            <Skeleton className="ml-auto h-4 w-12 animate-none" />
            <Skeleton className="ml-auto h-4 w-12 animate-none" />
            <Skeleton className="ml-auto h-4 w-14 animate-none" />
          </div>
        ))}
      </div>
    </div>
  );
}

async function AuthenticatedLogsContent({
  searchParams,
}: Pick<PageProps<"/logs">, "searchParams">) {
  // Session data and database rows can only be read for a real request, never
  // during Cache Components static shell prerendering.
  await connection();

  // Defense in depth: proxy.ts already redirects signed-out visitors, but the
  // page must never load or render log data on proxy trust alone. This also
  // creates the user's row and their owned org on first visit.
  let membership;
  try {
    membership = await getCurrentMembership();
  } catch (error) {
    // Let Next.js handle redirects and PPR dynamic-render signals.
    unstable_rethrow(error);
    // Keep the message safe: no connection string, SQL, or credentials.
    console.error(
      `[logs] failed to provision user (${describeDbError(error)})`,
    );
    return <ErrorState />;
  }

  if (!membership) {
    redirect(SIGN_IN_PATH);
  }

  return <LogsContent orgId={membership.orgId} searchParams={searchParams} />;
}

export default function LogsPage({ searchParams }: PageProps<"/logs">) {
  return (
    <main
      id="main-content"
      className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-10 sm:px-6 lg:px-8"
    >
      <header className="mb-8 border-b border-border pb-6">
        <h1 className="type-page">Request logs</h1>
        <p className="type-secondary mt-2 max-w-2xl text-muted-foreground">
          Every gateway request, newest first. Metadata only — no prompt or
          response content.
        </p>
      </header>

      <Suspense fallback={<LogsSkeleton />}>
        <AuthenticatedLogsContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
