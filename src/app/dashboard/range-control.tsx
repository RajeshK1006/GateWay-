import Link from "next/link";
import { cn } from "cn";
import {
  DASHBOARD_RANGES,
  type DashboardRange,
} from "@/lib/dashboard/range";

const RANGE_LABELS: Record<DashboardRange, string> = {
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
};

export function DashboardRangeControl({
  range,
}: {
  range: DashboardRange;
}) {
  return (
    <nav aria-label="Dashboard date range" className="flex items-center gap-2">
      <span className="type-label text-muted-foreground">Range</span>
      <ul className="flex flex-wrap items-center gap-1">
        {DASHBOARD_RANGES.map((option) => {
          const active = option === range;

          return (
            <li key={option}>
              <Link
                href={`/dashboard?range=${option}`}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "type-control inline-flex h-8 items-center whitespace-nowrap rounded-md px-2.5 transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
                  active
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                {RANGE_LABELS[option]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
