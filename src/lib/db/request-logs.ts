import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  isNotNull,
  lt,
  or,
  type SQL,
} from "drizzle-orm";
import { getDb } from "@/lib/db";
import { withDbRetry } from "@/lib/db/errors";
import { requestLogs, teams } from "@/lib/db/schema";
import type { RequestLogFilters } from "@/lib/logs/filters";

/**
 * Fixed page size from the product requirements (DB-02). The dashboard must
 * never load the whole request log into memory.
 */
export const REQUEST_LOGS_PAGE_SIZE = 50;

const MAX_PAGE = 1_000_000;

export type RequestLogRow = {
  id: number;
  model: string | null;
  teamName: string | null;
  status: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  costInr: string | null;
  latencyMs: number | null;
  createdAt: Date | null;
};

export type RequestLogsPage = {
  rows: RequestLogRow[];
  page: number;
  hasNextPage: boolean;
};

export type RequestLogsQuery = {
  page: number;
  filters: RequestLogFilters;
  fromDate: Date | null;
  toDateExclusive: Date | null;
};

export type RequestLogsFilterOptions = {
  models: string[];
  statuses: number[];
};

/**
 * Accept only a plain positive integer from the `page` query parameter.
 * Anything else falls back to the first page.
 */
export function parsePageNumber(
  value: string | string[] | undefined,
): number {
  const raw = Array.isArray(value) ? value[0] : value;

  if (!raw || !/^[1-9]\d*$/.test(raw)) {
    return 1;
  }

  const page = Number(raw);

  if (!Number.isSafeInteger(page) || page > MAX_PAGE) {
    return 1;
  }

  return page;
}

/**
 * Escape LIKE/ILIKE metacharacters so a search for `%`, `_` or `\` matches
 * those literal characters instead of acting as a wildcard. PostgreSQL's
 * default LIKE escape character is the backslash.
 */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function buildWhereClause(
  orgId: string,
  query: RequestLogsQuery,
): SQL | undefined {
  const { filters, fromDate, toDateExclusive } = query;
  const conditions: SQL[] = [eq(requestLogs.orgId, orgId)];

  if (filters.model) {
    conditions.push(eq(requestLogs.model, filters.model));
  }

  if (filters.status !== null) {
    conditions.push(eq(requestLogs.status, filters.status));
  }

  if (fromDate) {
    conditions.push(gte(requestLogs.createdAt, fromDate));
  }

  if (toDateExclusive) {
    // Exclusive upper bound: the selected end day is inclusive in IST.
    conditions.push(lt(requestLogs.createdAt, toDateExclusive));
  }

  if (filters.q) {
    const pattern = `%${escapeLikePattern(filters.q)}%`;
    const search = or(
      ilike(requestLogs.model, pattern),
      ilike(requestLogs.userTag, pattern),
      ilike(requestLogs.featureTag, pattern),
    );

    if (search) {
      conditions.push(search);
    }
  }

  return conditions.length > 0 ? and(...conditions) : undefined;
}

/**
 * Read one filtered page of request logs, newest first.
 *
 * Returns `null` when the database is not configured, so the page can show a
 * graceful error state instead of crashing. Query failures are thrown and
 * handled by the caller.
 */
export async function getRequestLogsPage(
  orgId: string,
  query: RequestLogsQuery,
): Promise<RequestLogsPage | null> {
  const db = getDb();

  if (!db) {
    return null;
  }

  const { page } = query;
  const offset = (page - 1) * REQUEST_LOGS_PAGE_SIZE;

  // Fetch one extra row to detect a next page without an expensive COUNT(*).
  const rows = await withDbRetry(async () =>
    db
      .select({
        id: requestLogs.id,
        model: requestLogs.model,
        teamName: teams.name,
        status: requestLogs.status,
        promptTokens: requestLogs.promptTokens,
        completionTokens: requestLogs.completionTokens,
        costInr: requestLogs.costInr,
        latencyMs: requestLogs.latencyMs,
        createdAt: requestLogs.createdAt,
      })
      .from(requestLogs)
      .leftJoin(teams, eq(requestLogs.teamId, teams.id))
      .where(buildWhereClause(orgId, query))
      .orderBy(desc(requestLogs.id))
      .limit(REQUEST_LOGS_PAGE_SIZE + 1)
      .offset(offset),
  );

  const hasNextPage = rows.length > REQUEST_LOGS_PAGE_SIZE;

  return {
    rows: hasNextPage ? rows.slice(0, REQUEST_LOGS_PAGE_SIZE) : rows,
    page,
    hasNextPage,
  };
}

/**
 * Distinct filter options come from the data itself, so the dropdowns only
 * offer values that currently exist. Returns `null` when the database is not
 * configured.
 */
export async function getRequestLogsFilterOptions(
  orgId: string,
): Promise<RequestLogsFilterOptions | null> {
  const db = getDb();

  if (!db) {
    return null;
  }

  const [modelRows, statusRows] = await withDbRetry(async () =>
    Promise.all([
      db
        .selectDistinct({ model: requestLogs.model })
        .from(requestLogs)
        .where(
          and(eq(requestLogs.orgId, orgId), isNotNull(requestLogs.model)),
        )
        .orderBy(asc(requestLogs.model)),
      db
        .selectDistinct({ status: requestLogs.status })
        .from(requestLogs)
        .where(
          and(eq(requestLogs.orgId, orgId), isNotNull(requestLogs.status)),
        )
        .orderBy(asc(requestLogs.status)),
    ]),
  );

  return {
    models: modelRows
      .map((row) => row.model)
      .filter((model): model is string => model !== null),
    statuses: statusRows
      .map((row) => row.status)
      .filter((status): status is number => status !== null),
  };
}
