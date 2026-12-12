import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Page not found",
  description: "The page you requested does not exist.",
};

export default function NotFound() {
  return (
    <main
      id="main-content"
      aria-labelledby="not-found-title"
      className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-16 sm:px-6 sm:py-24 lg:px-8"
    >
      <div className="max-w-xl">
        <h1 id="not-found-title" className="type-page">
          Page not found
        </h1>
        <p className="type-body mt-3 text-muted-foreground">
          The page you requested does not exist or may have moved.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Button asChild>
            <Link href="/">Back to home</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/logs">View request logs</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
