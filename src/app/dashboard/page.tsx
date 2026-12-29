import type { Metadata } from "next";
import { redirect, unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { getCurrentMembership } from "@/lib/auth/current-membership";
import { SIGN_IN_PATH } from "@/lib/auth/routes";
import { describeDbError } from "@/lib/db/errors";
import { DashboardContent, ErrorState } from "./dashboard-content";

export const metadata: Metadata = {
  title: "Dashboard",
  description:
    "Spend, request volume, error rate and budget usage for your organization.",
};

function DashboardSkeleton() {
  return (
    <div aria-busy="true" className="space-y-6">
      <span role="status" className="sr-only">
        Loading dashboard
      </span>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="h-4 w-64 animate-none" />
        <Skeleton className="h-8 w-52 animate-none" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {[0, 1, 2, 3, 4].map((card) => (
          <div
            key={card}
            className="rounded-lg border border-border bg-card p-4"
          >
            <Skeleton className="h-3 w-20 animate-none" />
            <Skeleton className="mt-3 h-7 w-28 animate-none" />
            <Skeleton className="mt-3 h-3 w-32 animate-none" />
          </div>
        ))}
      </div>
      <div className="rounded-lg border border-border bg-card p-4">
        <Skeleton className="h-5 w-36 animate-none" />
        <Skeleton className="mt-4 h-64 w-full animate-none" />
      </div>
    </div>
  );
}

async function AuthenticatedDashboardContent({
  searchParams,
}: Pick<PageProps<"/dashboard">, "searchParams">) {
  // Session data and database rows can only be read for a real request, never
  // during Cache Components static shell prerendering.
  await connection();

  // Defense in depth: proxy.ts already redirects signed-out visitors, but the
  // page never loads or renders dashboard data on proxy trust alone.
  let membership;
  try {
    membership = await getCurrentMembership();
  } catch (error) {
    // Let Next.js handle redirects and PPR dynamic-render signals.
    unstable_rethrow(error);
    // Keep the message safe: no connection string, SQL, or credentials.
    console.error(
      `[dashboard] failed to provision user (${describeDbError(error)})`,
    );
    return <ErrorState />;
  }

  if (!membership) {
    redirect(SIGN_IN_PATH);
  }

  return (
    <DashboardContent
      orgId={membership.orgId}
      searchParams={searchParams}
    />
  );
}

export default function DashboardPage({
  searchParams,
}: PageProps<"/dashboard">) {
  return (
    <main
      id="main-content"
      className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-10 sm:px-6 lg:px-8"
    >
      <header className="mb-8 border-b border-border pb-6">
        <h1 className="type-page">Dashboard</h1>
        <p className="type-secondary mt-2 max-w-2xl text-muted-foreground">
          Spend, request volume, error rate and budget usage for your
          organization.
        </p>
      </header>

      <Suspense fallback={<DashboardSkeleton />}>
        <AuthenticatedDashboardContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
