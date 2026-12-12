import { desc } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { requestLogs } from "@/lib/db/schema";

/**
 * Fixed page size from the product requirements (DB-02). The dashboard must
 * never load the whole request log into memory.
 */
export const REQUEST_LOGS_PAGE_SIZE = 50;

const MAX_PAGE = 1_000_000;

export type RequestLogRow = {
  id: number;
  model: string | null;
  status: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  latencyMs: number | null;
  createdAt: Date | null;
};

export type RequestLogsPage = {
  rows: RequestLogRow[];
  page: number;
  hasNextPage: boolean;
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
 * Read one page of request logs, newest first.
 *
 * Returns `null` when the database is not configured, so the page can show a
 * graceful error state instead of crashing. Query failures are thrown and
 * handled by the caller.
 */
export async function getRequestLogsPage(
  page: number,
): Promise<RequestLogsPage | null> {
  const db = getDb();

  if (!db) {
    return null;
  }

  const offset = (page - 1) * REQUEST_LOGS_PAGE_SIZE;

  // Fetch one extra row to detect a next page without an expensive COUNT(*).
  const rows = await db
    .select({
      id: requestLogs.id,
      model: requestLogs.model,
      status: requestLogs.status,
      promptTokens: requestLogs.promptTokens,
      completionTokens: requestLogs.completionTokens,
      latencyMs: requestLogs.latencyMs,
      createdAt: requestLogs.createdAt,
    })
    .from(requestLogs)
    .orderBy(desc(requestLogs.id))
    .limit(REQUEST_LOGS_PAGE_SIZE + 1)
    .offset(offset);

  const hasNextPage = rows.length > REQUEST_LOGS_PAGE_SIZE;

  return {
    rows: hasNextPage ? rows.slice(0, REQUEST_LOGS_PAGE_SIZE) : rows,
    page,
    hasNextPage,
  };
}
