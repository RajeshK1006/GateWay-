import {
  addIstDays,
  toIstDateString,
  toIstStartOfDay,
} from "@/lib/logs/filters";

export const DASHBOARD_RANGES = ["7d", "30d", "90d"] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];

export const DEFAULT_DASHBOARD_RANGE: DashboardRange = "30d";

/**
 * Accept only the three supported dashboard range values. Anything else
 * (including missing, blank or repeated params) falls back to 30 days.
 */
export function parseDashboardRange(
  param: string | string[] | undefined,
): DashboardRange {
  const raw = Array.isArray(param) ? param[0] : param;
  const trimmed = raw?.trim();

  if (
    trimmed &&
    (DASHBOARD_RANGES as readonly string[]).includes(trimmed)
  ) {
    return trimmed as DashboardRange;
  }

  return DEFAULT_DASHBOARD_RANGE;
}

export function dashboardRangeDays(range: DashboardRange): number {
  switch (range) {
    case "7d":
      return 7;
    case "90d":
      return 90;
    case "30d":
    default:
      return 30;
  }
}

export type DashboardWindow = {
  /** First IST calendar day in the window, inclusive (`YYYY-MM-DD`). */
  fromDate: string;
  /** Last IST calendar day in the window, inclusive (`YYYY-MM-DD`). */
  toDate: string;
  /** Inclusive UTC instant of `fromDate` 00:00 IST. */
  start: Date;
  /** Exclusive UTC instant upper bound. */
  endExclusive: Date;
};

export type DashboardPeriods = {
  range: DashboardRange;
  days: number;
  /** Current IST calendar day (`YYYY-MM-DD`). */
  today: string;
  current: DashboardWindow;
  previous: DashboardWindow;
  monthToDate: DashboardWindow;
};

function istStart(day: string): Date {
  const start = toIstStartOfDay(day);

  if (!start) {
    throw new Error(`Invalid IST date: ${day}`);
  }

  return start;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Compute the selected range and the previous period using IST calendar days.
 *
 * - Current: the last N IST calendar days including today, from 00:00 IST
 *   N-1 days ago up to `now`.
 * - Previous: the like-for-like N-day window ending N days before `now`
 *   (`current.start - N days` to `now - N days`), so a partial current day is
 *   compared with the same partial day N days earlier.
 * - Month to date: from 00:00 IST on the 1st of the current IST month to `now`.
 */
export function getDashboardPeriods(
  range: DashboardRange,
  now: Date = new Date(),
): DashboardPeriods {
  const days = dashboardRangeDays(range);
  const today = toIstDateString(now);
  const currentFromDate = addIstDays(today, -(days - 1));
  const currentStart = istStart(currentFromDate);

  const previousStart = new Date(currentStart.getTime() - days * DAY_MS);
  const previousEndExclusive = new Date(now.getTime() - days * DAY_MS);
  const previousFromDate = addIstDays(currentFromDate, -days);
  const previousToDate = toIstDateString(
    new Date(previousEndExclusive.getTime() - 1),
  );

  const monthStartDate = `${today.slice(0, 7)}-01`;
  const monthStart = istStart(monthStartDate);

  return {
    range,
    days,
    today,
    current: {
      fromDate: currentFromDate,
      toDate: today,
      start: currentStart,
      endExclusive: now,
    },
    previous: {
      fromDate: previousFromDate,
      toDate: previousToDate,
      start: previousStart,
      endExclusive: previousEndExclusive,
    },
    monthToDate: {
      fromDate: monthStartDate,
      toDate: today,
      start: monthStart,
      endExclusive: now,
    },
  };
}
