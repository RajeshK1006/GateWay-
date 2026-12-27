import type { Metadata } from "next";
import { redirect, unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { getCurrentMembership } from "@/lib/auth/current-membership";
import { normalizeRole, ROLES } from "@/lib/auth/roles";
import { SIGN_IN_PATH } from "@/lib/auth/routes";
import { describeDbError } from "@/lib/db/errors";
import { listTeams } from "@/lib/db/teams";
import { ErrorState, TeamsContent } from "./teams-content";

export const metadata: Metadata = {
  title: "Teams",
  description: "Manage teams and their monthly INR budgets.",
};

function TeamsSkeleton() {
  return (
    <div aria-busy="true" className="space-y-6">
      <span role="status" className="sr-only">
        Loading teams
      </span>
      <div className="rounded-lg border border-border p-4">
        <Skeleton className="h-5 w-32 animate-none" />
        <Skeleton className="mt-2 h-3 w-72 animate-none" />
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          <Skeleton className="h-8 w-full animate-none" />
          <Skeleton className="h-8 w-full animate-none" />
          <Skeleton className="h-8 w-28 animate-none" />
        </div>
      </div>
      <div className="overflow-hidden rounded-lg border border-border">
        <div className="border-b border-border bg-muted/40 px-4 py-3">
          <Skeleton className="h-3 w-40 animate-none" />
        </div>
        {[0, 1, 2].map((row) => (
          <div
            key={row}
            className="grid grid-cols-[1.4fr_1fr_1fr] items-center gap-4 border-b border-border px-4 py-3 last:border-0"
          >
            <Skeleton className="h-4 w-2/3 animate-none" />
            <Skeleton className="ml-auto h-4 w-24 animate-none" />
            <Skeleton className="h-4 w-24 animate-none" />
          </div>
        ))}
      </div>
    </div>
  );
}

async function AuthenticatedTeamsContent() {
  // Session data and database rows can only be read for a real request, never
  // during Cache Components static shell prerendering.
  await connection();

  // Defense in depth: proxy.ts already redirects signed-out visitors, but the
  // page never loads or renders team data on proxy trust alone.
  let membership;
  try {
    membership = await getCurrentMembership();
  } catch (error) {
    // Let Next.js handle redirects and PPR dynamic-render signals.
    unstable_rethrow(error);
    // Keep the message safe: no connection string, SQL, or credentials.
    console.error(
      `[teams] failed to provision user (${describeDbError(error)})`,
    );
    return <ErrorState />;
  }

  if (!membership) {
    redirect(SIGN_IN_PATH);
  }

  let teams;
  try {
    teams = await listTeams(membership.orgId);
  } catch (error) {
    unstable_rethrow(error);
    console.error(`[teams] failed to load teams (${describeDbError(error)})`);
    return <ErrorState />;
  }

  return (
    <TeamsContent
      teams={teams}
      canCreate={normalizeRole(membership.role) === ROLES.OWNER}
    />
  );
}

export default function TeamsPage() {
  return (
    <main
      id="main-content"
      className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-10 sm:px-6 lg:px-8"
    >
      <header className="mb-8 border-b border-border pb-6">
        <h1 className="type-page">Teams</h1>
        <p className="type-secondary mt-2 max-w-2xl text-muted-foreground">
          Create teams and set a monthly budget in INR. Each team belongs to
          your organization.
        </p>
      </header>

      <Suspense fallback={<TeamsSkeleton />}>
        <AuthenticatedTeamsContent />
      </Suspense>
    </main>
  );
}
