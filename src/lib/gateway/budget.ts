import { getRedisKeyPrefix } from "@/lib/redis";
import { toIstDateString, toIstStartOfDay } from "@/lib/logs/filters";

/**
 * Team monthly budget helpers (S14, GW-04).
 *
 * Money is handled in integer micro-INR (INR x 1,000,000) using BigInt so
 * numeric(12,6) costs and numeric(12,2) budgets never pass through floats.
 * The IST month key uses the shared Asia/Kolkata helpers.
 */

export const MICRO_INR_PER_INR = BigInt(1_000_000);
export const BUDGET_TEAM_CACHE_TTL_SECONDS = 60;
export const BUDGET_COUNTER_TTL_SECONDS = 600;

export const BUDGET_ERROR_TYPE = "insufficient_quota";
export const BUDGET_ERROR_CODE = "budget_exceeded";
export const BUDGET_ERROR_MESSAGE = "Monthly budget exceeded for this team.";

export const BUDGET_UNAVAILABLE_TYPE = "server_error";
export const BUDGET_UNAVAILABLE_CODE = "budget_check_unavailable";
export const BUDGET_UNAVAILABLE_MESSAGE =
  "Budget check is temporarily unavailable.";

/**
 * Increment a counter atomically only when it already exists. A missing
 * counter is left absent: the next budget check rebuilds it from Postgres,
 * which already includes the logged row.
 */
export const BUDGET_INCREMENT_LUA = `if redis.call("EXISTS", KEYS[1]) == 1 then return redis.call("INCRBY", KEYS[1], ARGV[1]) else return 0 end`;

const DECIMAL_PATTERN = /^\d+(?:\.\d{1,6})?$/;
const MICRO_DIGITS = 6;

export type TeamBudgetCacheValue = {
  budgetInr: string | null;
};

/**
 * Parse a plain non-negative decimal INR string into exact micro-INR.
 * Accepts numeric(12,6) cost strings and numeric(12,2) budgets with up to six
 * decimal places. Rejects signs, exponents, whitespace, empty strings and
 * more than six decimals.
 */
export function toMicroInr(decimalString: string): bigint {
  if (typeof decimalString !== "string") {
    throw new Error("Invalid decimal INR amount.");
  }
  if (!DECIMAL_PATTERN.test(decimalString)) {
    throw new Error("Invalid decimal INR amount.");
  }

  const [wholePart, fractionPart = ""] = decimalString.split(".");
  const microFraction = (fractionPart + "0".repeat(MICRO_DIGITS)).slice(
    0,
    MICRO_DIGITS,
  );

  return (
    BigInt(wholePart) * MICRO_INR_PER_INR + BigInt(microFraction || "0")
  );
}

/** Current IST calendar month key, `YYYY-MM`. */
export function istMonthKey(now: Date = new Date()): string {
  return toIstDateString(now).slice(0, 7);
}

/** UTC instant of 00:00 IST on the 1st of the month containing `now`. */
export function istMonthStart(now: Date = new Date()): Date {
  const monthStart = toIstStartOfDay(`${istMonthKey(now)}-01`);
  if (!monthStart) {
    throw new Error("Invalid IST month.");
  }
  return monthStart;
}

/** Soft-limit comparison: spend at or above the budget is over budget. */
export function isOverBudget(spendMicro: bigint, budgetMicro: bigint): boolean {
  return spendMicro >= budgetMicro;
}

/** Cache key for the 60 s team budget lookup: `<prefix>team:<teamId>`. */
export function buildTeamBudgetCacheKey(
  teamId: string,
  prefix: string = getRedisKeyPrefix(),
): string {
  return `${prefix}team:${teamId}`;
}

/** Counter key for one team's IST month: `<prefix>budget:<teamId>:<YYYY-MM>`. */
export function buildBudgetCounterKey(
  teamId: string,
  monthKey: string,
  prefix: string = getRedisKeyPrefix(),
): string {
  return `${prefix}budget:${teamId}:${monthKey}`;
}

/**
 * Parse a cached team budget value. The cache holds only
 * `{ budgetInr: string | null }`; anything else is treated as a cache miss.
 */
export function parseTeamBudgetCacheValue(
  raw: unknown,
): TeamBudgetCacheValue | null {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  if (!Object.hasOwn(record, "budgetInr")) {
    return null;
  }

  const budgetInr = record.budgetInr;
  if (budgetInr === null) {
    return { budgetInr: null };
  }
  if (typeof budgetInr !== "string") {
    return null;
  }

  try {
    toMicroInr(budgetInr);
  } catch {
    return null;
  }

  return { budgetInr };
}

/** Parse a Redis budget counter value (integer micro-INR) safely. */
export function parseBudgetCounterMicro(raw: unknown): bigint | null {
  if (typeof raw === "bigint") {
    return raw >= BigInt(0) ? raw : null;
  }
  if (typeof raw === "number") {
    if (!Number.isSafeInteger(raw) || raw < 0) {
      return null;
    }
    return BigInt(raw);
  }
  if (typeof raw === "string" && /^\d+$/.test(raw)) {
    return BigInt(raw);
  }
  return null;
}
