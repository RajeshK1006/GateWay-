import type { Metadata } from "next";
import { redirect, unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { getCurrentMembership } from "@/lib/auth/current-membership";
import { normalizeRole, ROLES } from "@/lib/auth/roles";
import { SIGN_IN_PATH } from "@/lib/auth/routes";
import { listApiKeys } from "@/lib/db/api-keys";
import { describeDbError } from "@/lib/db/errors";
import { listTeams } from "@/lib/db/teams";
import { ErrorState, KeysContent } from "./keys-content";

export const metadata: Metadata = {
  title: "API keys",
  description: "Generate and revoke API keys for your teams.",
};

function KeysSkeleton() {
  return (
    <div aria-busy="true" className="space-y-6">
      <span role="status" className="sr-only">
        Loading API keys
      </span>
      <div className="rounded-lg border border-border p-4">
        <Skeleton className="h-5 w-36 animate-none" />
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
            <Skeleton className="h-4 w-24 animate-none" />
            <Skeleton className="ml-auto h-4 w-24 animate-none" />
          </div>
        ))}
      </div>
    </div>
  );
}

async function AuthenticatedKeysContent() {
  // Session data and database rows can only be read for a real request, never
  // during Cache Components static shell prerendering.
  await connection();

  // Defense in depth: proxy.ts already redirects signed-out visitors, but the
  // page never loads or renders key data on proxy trust alone.
  let membership;
  try {
    membership = await getCurrentMembership();
  } catch (error) {
    // Let Next.js handle redirects and PPR dynamic-render signals.
    unstable_rethrow(error);
    // Keep the message safe: no connection string, SQL, or credentials.
    console.error(
      `[keys] failed to provision user (${describeDbError(error)})`,
    );
    return <ErrorState />;
  }

  if (!membership) {
    redirect(SIGN_IN_PATH);
  }

  let apiKeys;
  let teams;
  try {
    [apiKeys, teams] = await Promise.all([
      listApiKeys(membership.orgId),
      listTeams(membership.orgId),
    ]);
  } catch (error) {
    unstable_rethrow(error);
    console.error(`[keys] failed to load API keys (${describeDbError(error)})`);
    return <ErrorState />;
  }

  return (
    <KeysContent
      apiKeys={apiKeys}
      teams={teams}
      canManage={normalizeRole(membership.role) === ROLES.OWNER}
    />
  );
}

export default function KeysPage() {
  return (
    <main
      id="main-content"
      className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-10 sm:px-6 lg:px-8"
    >
      <header className="mb-8 border-b border-border pb-6">
        <h1 className="type-page">API keys</h1>
        <p className="type-secondary mt-2 max-w-2xl text-muted-foreground">
          Generate API keys for your teams. Keys are shown once and stored only
          as a hash.
        </p>
      </header>

      <Suspense fallback={<KeysSkeleton />}>
        <AuthenticatedKeysContent />
      </Suspense>
    </main>
  );
}
