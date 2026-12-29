/**
 * Exact empty-state copy shown on `/dashboard` when the selected range has no
 * requests. Kept here so the unit suite can assert the copy without JSX.
 */
export const DASHBOARD_EMPTY_MESSAGE =
  "No requests in this period. Create an API key on /keys and send your first request.";

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const integerFormatter = new Intl.NumberFormat("en-IN");

/**
 * Format an exact decimal money string (or plotted number) as `en-IN` INR with
 * two decimals for dashboard cards. `/logs` keeps its own 4-decimal formatter.
 */
export function formatInr2(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") {
    return "—";
  }

  const numeric = typeof value === "number" ? value : Number(value);

  if (!Number.isFinite(numeric)) {
    return "—";
  }

  return inrFormatter.format(numeric);
}

export function formatCount(value: number): string {
  return integerFormatter.format(value);
}

/**
 * Display a 0..1 error-rate fraction as a two-decimal percent string.
 */
export function formatErrorRate(fraction: string | null | undefined): string {
  if (fraction === null || fraction === undefined || fraction === "") {
    return "—";
  }

  const numeric = Number(fraction);

  if (!Number.isFinite(numeric)) {
    return "—";
  }

  return `${(numeric * 100).toFixed(2)}%`;
}

/**
 * Display a budget percent string (already multiplied by 100 in SQL) with up
 * to two decimals, keeping at least one.
 */
export function formatBudgetPercent(percent: string | null): string {
  if (percent === null || percent === "") {
    return "—";
  }

  const numeric = Number(percent);

  if (!Number.isFinite(numeric)) {
    return "—";
  }

  return `${numeric.toFixed(2)}%`;
}

export type KpiChange = {
  direction: "up" | "down" | "flat";
  percent: number;
} | null;

/**
 * Percentage change versus the previous period, or null when the previous
 * value is zero/null or either value is not numeric.
 */
export function computeKpiChange(
  current: string | number | null | undefined,
  previous: string | number | null | undefined,
): KpiChange {
  if (
    current === null ||
    current === undefined ||
    previous === null ||
    previous === undefined
  ) {
    return null;
  }

  const currentNumber = typeof current === "number" ? current : Number(current);
  const previousNumber =
    typeof previous === "number" ? previous : Number(previous);

  if (
    !Number.isFinite(currentNumber) ||
    !Number.isFinite(previousNumber) ||
    previousNumber === 0
  ) {
    return null;
  }

  const percent = ((currentNumber - previousNumber) / previousNumber) * 100;

  return {
    direction: percent > 0 ? "up" : percent < 0 ? "down" : "flat",
    percent: Math.abs(percent),
  };
}
