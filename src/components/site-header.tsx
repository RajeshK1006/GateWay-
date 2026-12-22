import { Show, UserButton } from "@clerk/nextjs";
import Link from "next/link";
import { Suspense } from "react";
import { BrandMark } from "@/components/brand-mark";
import { NavLinks } from "@/components/nav-links";
import { SIGN_IN_PATH } from "@/lib/auth/routes";

function HeaderActionsFallback() {
  return <span aria-hidden="true" className="block h-8 w-24" />;
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="flex items-center gap-2.5 rounded-md focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <BrandMark />
          <span className="type-subheading text-foreground">LLM Gateway</span>
        </Link>
        <div className="flex items-center gap-2">
          <Suspense fallback={<HeaderActionsFallback />}>
            <Show when="signed-in">
              <div className="flex items-center gap-2">
                <NavLinks />
                <UserButton />
              </div>
            </Show>
            <Show when="signed-out">
              <Link
                href={SIGN_IN_PATH}
                className="type-control inline-flex h-8 items-center rounded-md px-2.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                Sign in
              </Link>
            </Show>
          </Suspense>
        </div>
      </div>
    </header>
  );
}
