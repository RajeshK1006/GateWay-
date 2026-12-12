/**
 * Server-side parsing and validation for the `/logs` filter query parameters.
 *
 * This module is intentionally free of React and database imports so the URL
 * rules stay in one place and the page component only deals with UI.
 */

export const LOGS_SEARCH_MAX_LENGTH = 100;

const MAX_MODEL_LENGTH = 100;
const MIN_DATE_YEAR = 1000;
const MAX_DATE_YEAR = 9999;
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export type RequestLogFilters = {
  q: string | null;
  model: string | null;
  status: number | null;
  from: string | null;
  to: string | null;
};

export type ParsedRequestLogFilters = {
  filters: RequestLogFilters;
  fromDate: Date | null;
  toDateExclusive: Date | null;
  invalidDateRange: boolean;
};

function firstValue(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function parseSearchTerm(
  value: string | string[] | undefined,
): string | null {
  const raw = firstValue(value)?.trim();

  if (!raw) {
    return null;
  }

  // Keep URLs and the ILIKE pattern bounded. The UI also sets maxLength.
  return raw.slice(0, LOGS_SEARCH_MAX_LENGTH);
}

function parseModel(value: string | string[] | undefined): string | null {
  const raw = firstValue(value)?.trim();

  if (!raw || raw.length > MAX_MODEL_LENGTH) {
    return null;
  }

  return raw;
}

function parseStatus(value: string | string[] | undefined): number | null {
  const raw = firstValue(value)?.trim();

  if (!raw || !/^\d{3}$/.test(raw)) {
    return null;
  }

  const status = Number(raw);

  // HTTP status codes are three digits between 100 and 599.
  if (status < 100 || status > 599) {
    return null;
  }

  return status;
}

function parseDate(value: string | string[] | undefined): string | null {
  const raw = firstValue(value)?.trim();

  if (!raw) {
    return null;
  }

  const match = ISO_DATE_PATTERN.exec(raw);

  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (
    year < MIN_DATE_YEAR ||
    year > MAX_DATE_YEAR ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }

  // Reject date-shaped strings that are not real calendar dates, such as
  // 2026-02-30 or 2026-13-01.
  const calendarDate = new Date(Date.UTC(year, month - 1, day));

  if (
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() !== month - 1 ||
    calendarDate.getUTCDate() !== day
  ) {
    return null;
  }

  return raw;
}

/**
 * Convert a validated `YYYY-MM-DD` date to the UTC instant of IST midnight.
 * IST is a fixed +05:30 offset and has no daylight-saving transitions.
 */
export function toIstStartOfDay(value: string): Date | null {
  const match = ISO_DATE_PATTERN.exec(value);

  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  return new Date(Date.UTC(year, month - 1, day) - IST_OFFSET_MS);
}

/**
 * Convert a validated end date to the following IST midnight. The SQL
 * condition uses `<` for this value, so the selected end day is inclusive.
 */
export function toIstStartOfNextDay(value: string): Date | null {
  const match = ISO_DATE_PATTERN.exec(value);

  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  return new Date(Date.UTC(year, month - 1, day + 1) - IST_OFFSET_MS);
}

export function parseRequestLogFilters(
  searchParams: Record<string, string | string[] | undefined>,
): ParsedRequestLogFilters {
  const filters: RequestLogFilters = {
    q: parseSearchTerm(searchParams.q),
    model: parseModel(searchParams.model),
    status: parseStatus(searchParams.status),
    from: parseDate(searchParams.from),
    to: parseDate(searchParams.to),
  };

  const fromDate = filters.from ? toIstStartOfDay(filters.from) : null;
  const toDateExclusive = filters.to ? toIstStartOfNextDay(filters.to) : null;

  // ISO date strings sort lexicographically. Do not silently swap the dates:
  // the page shows an explanation and returns no records instead.
  const invalidDateRange = Boolean(
    filters.from && filters.to && filters.from > filters.to,
  );

  return { filters, fromDate, toDateExclusive, invalidDateRange };
}

export function hasActiveFilters(filters: RequestLogFilters): boolean {
  return Boolean(
    filters.q ||
      filters.model ||
      filters.status !== null ||
      filters.from ||
      filters.to,
  );
}

/**
 * Build a `/logs` URL from already-validated filters. URLSearchParams handles
 * encoding, and page 1 is omitted so the canonical unfiltered URL stays
 * `/logs`.
 */
export function buildLogsHref(
  filters: RequestLogFilters,
  page: number = 1,
): string {
  const params = new URLSearchParams();

  if (filters.q) {
    params.set("q", filters.q);
  }

  if (filters.model) {
    params.set("model", filters.model);
  }

  if (filters.status !== null) {
    params.set("status", String(filters.status));
  }

  if (filters.from) {
    params.set("from", filters.from);
  }

  if (filters.to) {
    params.set("to", filters.to);
  }

  if (page > 1) {
    params.set("page", String(page));
  }

  const query = params.toString();
  return query ? `/logs?${query}` : "/logs";
}

const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
});

export function formatIstDate(value: string): string {
  const start = toIstStartOfDay(value);

  if (!start) {
    return value;
  }

  return dateFormatter.format(start);
}
