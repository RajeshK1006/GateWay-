"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

function getDigest(error: unknown): string | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    typeof (error as { digest?: unknown }).digest === "string"
  ) {
    return (error as { digest: string }).digest;
  }

  return undefined;
}

export default function Error({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const digest = getDigest(error);

  useEffect(() => {
    const currentDigest = getDigest(error);

    // Log only safe diagnostic metadata, never the raw exception or its message.
    console.error(
      currentDigest
        ? `[app] unexpected error (digest ${currentDigest})`
        : "[app] unexpected error",
    );
  }, [error]);

  return (
    <main
      id="main-content"
      aria-labelledby="error-title"
      className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-16 sm:px-6 sm:py-24 lg:px-8"
    >
      <div className="max-w-xl">
        <h1 id="error-title" className="type-page">
          Something went wrong
        </h1>
        <p className="type-body mt-3 text-muted-foreground">
          The page could not be displayed. This is usually temporary — try
          again, or return to the home page.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Button type="button" onClick={() => retry()}>
            Try again
          </Button>
          <Button asChild variant="outline">
            <Link href="/">Back to home</Link>
          </Button>
        </div>
        {digest ? (
          <p className="type-meta mt-8 break-all font-mono text-muted-foreground">
            Reference: {digest}
          </p>
        ) : null}
      </div>
    </main>
  );
}
