/**
 * Safe database error descriptions and one transient retry.
 *
 * Neon's HTTP driver can fail before a Postgres error exists: the Node fetch
 * error is wrapped in a NeonDbError whose `sourceError` / `cause` chain holds
 * the useful transport code (for example UND_ERR_CONNECT_TIMEOUT). Postgres
 * errors instead carry a five-character SQLSTATE in `code`, and the Neon proxy
 * can return a password-auth error with an empty code.
 *
 * `describeDbError` only ever returns one of a fixed set of categories and a
 * safely validated code. It never returns messages, stacks, connection
 * strings, hosts, users, passwords, SQL text or query parameters.
 */

export type DbErrorCategory =
  | "timeout"
  | "network"
  | "auth"
  | "query"
  | "unknown";

type ErrorRecord = Record<string, unknown>;

/** Delay before the single retry of a transient database failure. */
export const DB_RETRY_DELAY_MS = 500;

const MAX_ERROR_CHAIN_LENGTH = 8;
const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;

// Node / undici transport codes. Kept as an allowlist so no unknown code can
// accidentally carry arbitrary text from an error object into a log line.
const TIMEOUT_ERROR_CODES = new Set([
  "ETIMEDOUT",
  "ESOCKETTIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);

const NETWORK_ERROR_CODES = new Set([
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
  "EAI_AGAIN",
  "UND_ERR_CLOSED",
  "UND_ERR_DESTROYED",
  "UND_ERR_SOCKET",
]);

const TIMEOUT_ERROR_NAMES = new Set([
  "TimeoutError",
  "ConnectTimeoutError",
  "HeadersTimeoutError",
  "BodyTimeoutError",
]);

const AUTH_MESSAGE_PATTERNS = [
  /password authentication failed/i,
  /authentication failed/i,
  /invalid authorization/i,
  /no pg_hba\.conf entry/i,
  /\bunauthorized\b/i,
  /\brole\b[^\n]*\bdoes not exist\b/i,
];

const NETWORK_MESSAGE_PATTERNS = [
  /fetch failed/i,
  /\bnetwork\b/i,
  /socket hang up/i,
  /dns lookup/i,
  /getaddrinfo/i,
  /connection (?:reset|refused|terminated|closed)/i,
];

function asRecord(value: unknown): ErrorRecord | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }

  return value as ErrorRecord;
}

function getString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function collectErrorChain(error: unknown): ErrorRecord[] {
  const chain: ErrorRecord[] = [];
  const seen = new Set<object>();
  const queue: unknown[] = [error];

  while (queue.length > 0 && chain.length < MAX_ERROR_CHAIN_LENGTH) {
    const record = asRecord(queue.shift());
    if (!record || seen.has(record)) {
      continue;
    }

    seen.add(record);
    chain.push(record);

    if (record.cause !== undefined) {
      queue.push(record.cause);
    }
    if (record.sourceError !== undefined) {
      queue.push(record.sourceError);
    }
  }

  return chain;
}

function safeSqlState(node: ErrorRecord): string | null {
  const code = getString(node.code).trim().toUpperCase();
  return SQLSTATE_PATTERN.test(code) ? code : null;
}

function sqlStateCategory(code: string): DbErrorCategory {
  if (code.startsWith("28") || code === "42501") {
    return "auth";
  }
  if (
    code.startsWith("08") ||
    code === "57P01" ||
    code === "57P02" ||
    code === "57P03" ||
    code === "53300" ||
    code === "53400"
  ) {
    return "network";
  }
  if (code === "57014" || code === "55P03") {
    return "timeout";
  }
  return "query";
}

function neonHttpStatus(message: string): number | null {
  // Exact prefix produced by @neondatabase/serverless for non-400 HTTP errors.
  const match = /^Server error \(HTTP status (\d{3})\)/.exec(message);
  return match ? Number(match[1]) : null;
}

function classifyDbError(error: unknown): {
  category: DbErrorCategory;
  code: string | null;
} {
  const chain = collectErrorChain(error);

  for (const node of chain) {
    const sqlState = safeSqlState(node);
    if (sqlState) {
      return { category: sqlStateCategory(sqlState), code: sqlState };
    }
  }

  for (const node of chain) {
    const code = getString(node.code).trim().toUpperCase();
    if (TIMEOUT_ERROR_CODES.has(code)) {
      return { category: "timeout", code };
    }
  }

  for (const node of chain) {
    const code = getString(node.code).trim().toUpperCase();
    if (NETWORK_ERROR_CODES.has(code)) {
      return { category: "network", code };
    }
  }

  for (const node of chain) {
    if (TIMEOUT_ERROR_NAMES.has(getString(node.name))) {
      return { category: "timeout", code: null };
    }
  }

  for (const node of chain) {
    const status = neonHttpStatus(getString(node.message));
    if (status === 408 || status === 504) {
      return { category: "timeout", code: null };
    }
    if (status === 502 || status === 503) {
      return { category: "network", code: null };
    }
  }

  for (const node of chain) {
    const message = getString(node.message);
    if (AUTH_MESSAGE_PATTERNS.some((pattern) => pattern.test(message))) {
      return { category: "auth", code: null };
    }
  }

  for (const node of chain) {
    const message = getString(node.message);
    const lower = message.toLowerCase();
    if (
      lower.includes("timeout") ||
      lower.includes("timed out") ||
      lower.includes("time out")
    ) {
      return { category: "timeout", code: null };
    }
    if (NETWORK_MESSAGE_PATTERNS.some((pattern) => pattern.test(message))) {
      return { category: "network", code: null };
    }
  }

  return { category: "unknown", code: null };
}

/**
 * Return a short safe description such as `timeout`,
 * `timeout: UND_ERR_CONNECT_TIMEOUT`, `auth`, or `query: 42P01`.
 */
export function describeDbError(error: unknown): string {
  const { category, code } = classifyDbError(error);
  return code ? `${category}: ${code}` : category;
}

function isTransientDbError(error: unknown): boolean {
  const { category } = classifyDbError(error);
  return category === "timeout" || category === "network";
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Run one database operation, retrying it once after a short delay only when
 * the failure is a timeout or network error. Auth, query and constraint errors
 * are thrown immediately, and a second failure is always rethrown.
 */
export async function withDbRetry<T>(
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!isTransientDbError(error)) {
      throw error;
    }

    await wait(DB_RETRY_DELAY_MS);
    return await operation();
  }
}
