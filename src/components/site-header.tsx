import Link from "next/link";
import { BrandMark } from "@/components/brand-mark";
import { NavLinks } from "@/components/nav-links";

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
        <NavLinks />
      </div>
    </header>
  );
}
