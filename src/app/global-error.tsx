"use client";

/*
 * The root boundary must recover when the root layout or app router is
 * unavailable, so its home links deliberately use full-document navigation
 * instead of client-side routing.
 */
/* eslint-disable @next/next/no-html-link-for-pages */

import { useEffect } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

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

export default function GlobalError({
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
        ? `[app] global error (digest ${currentDigest})`
        : "[app] global error",
    );
  }, [error]);

  return (
    <html
      lang="en"
      className={`dark ${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <title>Something went wrong | LLM Gateway</title>
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <header className="border-b border-border">
          <div className="mx-auto flex w-full max-w-6xl items-center px-4 py-3 sm:px-6 lg:px-8">
            <a
              href="/"
              className="flex items-center gap-2.5 rounded-md focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <BrandMark />
              <span className="type-subheading text-foreground">
                LLM Gateway
              </span>
            </a>
          </div>
        </header>
        <main
          id="main-content"
          aria-labelledby="global-error-title"
          className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-16 sm:px-6 sm:py-24 lg:px-8"
        >
          <div className="max-w-xl">
            <h1 id="global-error-title" className="type-page">
              Something went wrong
            </h1>
            <p className="type-body mt-3 text-muted-foreground">
              The application could not be displayed. You can try again, or
              return to the home page.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Button type="button" onClick={() => retry()}>
                Try again
              </Button>
              <Button asChild variant="outline">
                <a href="/">Back to home</a>
              </Button>
            </div>
            {digest ? (
              <p className="type-meta mt-8 break-all font-mono text-muted-foreground">
                Reference: {digest}
              </p>
            ) : null}
          </div>
        </main>
      </body>
    </html>
  );
}
