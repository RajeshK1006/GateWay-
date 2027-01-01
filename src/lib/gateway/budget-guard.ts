import {
  getTeamMonthlyBudgetInr,
  sumTeamMonthToDateSpendInr,
} from "@/lib/db/budgets";
import { describeDbError } from "@/lib/db/errors";
import {
  BUDGET_COUNTER_TTL_SECONDS,
  BUDGET_INCREMENT_LUA,
  BUDGET_TEAM_CACHE_TTL_SECONDS,
  buildBudgetCounterKey,
  buildTeamBudgetCacheKey,
  isOverBudget,
  istMonthKey,
  istMonthStart,
  parseBudgetCounterMicro,
  parseTeamBudgetCacheValue,
  toMicroInr,
  type TeamBudgetCacheValue,
} from "@/lib/gateway/budget";
import {
  callRedis,
  getRedisBreakerOpenUntil,
  type RedisCallResult,
} from "@/lib/redis";

/**
 * Team monthly budget guard (S14, GW-04).
 *
 * - Team budget is cached for 60 s as `{ budgetInr: string | null }` under
 *   `<prefix>team:<teamId>`; misses and Redis failures fall back to Postgres.
 *   A budget change therefore takes effect within 60 s, and a future
 *   budget-edit UI must delete this cache entry.
 * - Month-to-date spend is an integer micro-INR counter under
 *   `<prefix>budget:<teamId>:<YYYY-MM>` with a 10-minute TTL. A missing
 *   counter is rebuilt from Postgres `SUM(cost_inr)` and written with
 *   SET NX EX 600; if NX loses a race the winner's value is re-read.
 * - Redis outages fall back to the same Postgres SUM (decision A: budgets
 *   stay enforced) with one safe `[gateway] budget counter unavailable (...)`
 *   log line per breaker-open period.
 * - A soft limit allows the request that crosses the budget; at most one
 *   in-flight request per concurrent caller can overshoot.
 * - Race note: a Postgres rebuild SUM taken just before another request's
 *   log row is inserted can miss that one increment. The 10-minute TTL
 *   rebuilds from Postgres and self-corrects it.
 */

type RedisUnavailableCategory = Extract<
  RedisCallResult<unknown>,
  { ok: false }
>["category"];

let budgetNotConfiguredLogged = false;
let lastBudgetUnavailableOpenUntil = -1;

function logBudgetUnavailableOnce(
  category: RedisUnavailableCategory,
): void {
  if (category === "not_configured") {
    if (budgetNotConfiguredLogged) {
      return;
    }
    budgetNotConfiguredLogged = true;
    console.warn("[gateway] budget counter unavailable (not_configured)");
    return;
  }

  const openUntil = getRedisBreakerOpenUntil();
  if (lastBudgetUnavailableOpenUntil === openUntil) {
    return;
  }
  lastBudgetUnavailableOpenUntil = openUntil;

  console.warn(`[gateway] budget counter unavailable (${category})`);
}

async function readCachedTeamBudget(
  cacheKey: string,
): Promise<{ hit: true; budgetInr: string | null } | { hit: false }> {
  const result = await callRedis((redis) => redis.get(cacheKey));
  if (!result.ok) {
    return { hit: false };
  }

  const parsed = parseTeamBudgetCacheValue(result.value);
  if (!parsed) {
    return { hit: false };
  }

  return { hit: true, budgetInr: parsed.budgetInr };
}

async function writeCachedTeamBudget(
  cacheKey: string,
  value: TeamBudgetCacheValue,
): Promise<void> {
  await callRedis((redis) =>
    redis.set(cacheKey, value, { ex: BUDGET_TEAM_CACHE_TTL_SECONDS }),
  );
}

async function getTeamBudgetInr(
  orgId: string,
  teamId: string,
): Promise<string | null> {
  const cacheKey = buildTeamBudgetCacheKey(teamId);
  const cached = await readCachedTeamBudget(cacheKey);
  if (cached.hit) {
    return cached.budgetInr;
  }

  const budgetInr = await getTeamMonthlyBudgetInr(orgId, teamId);
  await writeCachedTeamBudget(cacheKey, { budgetInr });
  return budgetInr;
}

async function computeSpendMicroFromDb(
  orgId: string,
  teamId: string,
  monthStart: Date,
): Promise<bigint> {
  const spendInr = await sumTeamMonthToDateSpendInr(
    orgId,
    teamId,
    monthStart,
  );
  return toMicroInr(spendInr);
}

async function getTeamSpendMicro(
  orgId: string,
  teamId: string,
  now: Date,
): Promise<bigint> {
  const monthStart = istMonthStart(now);
  const counterKey = buildBudgetCounterKey(teamId, istMonthKey(now));

  const readResult = await callRedis((redis) => redis.get(counterKey));
  if (!readResult.ok) {
    logBudgetUnavailableOnce(readResult.category);
    return computeSpendMicroFromDb(orgId, teamId, monthStart);
  }

  const parsedCounter = parseBudgetCounterMicro(readResult.value);
  if (parsedCounter !== null) {
    return parsedCounter;
  }

  // Counter missing (or malformed): rebuild exact month-to-date spend from
  // Postgres and publish it with SET NX EX 600.
  const rebuilt = await computeSpendMicroFromDb(orgId, teamId, monthStart);
  const setResult = await callRedis((redis) =>
    redis.set(counterKey, rebuilt.toString(), {
      nx: true,
      ex: BUDGET_COUNTER_TTL_SECONDS,
    }),
  );

  if (!setResult.ok) {
    logBudgetUnavailableOnce(setResult.category);
    return rebuilt;
  }

  if (setResult.value === null || setResult.value === undefined) {
    // SET NX lost a rebuild race: re-read the winner's value.
    const reread = await callRedis((redis) => redis.get(counterKey));
    if (!reread.ok) {
      logBudgetUnavailableOnce(reread.category);
      return rebuilt;
    }

    const winner = parseBudgetCounterMicro(reread.value);
    return winner ?? rebuilt;
  }

  return rebuilt;
}

export type BudgetCheckResult =
  | { status: "allowed" }
  | { status: "exceeded"; spendMicro: bigint; budgetMicro: bigint }
  | { status: "unavailable" };

/**
 * Check whether a team has reached its monthly budget for the current IST
 * month. Teams without a budget (NULL) skip the spend read. Postgres failures
 * while reading the budget or computing spend return `unavailable` (503) and
 * log only a safe describeDbError category.
 */
export async function checkTeamBudget(input: {
  orgId: string;
  teamId: string;
  now?: Date;
}): Promise<BudgetCheckResult> {
  const now = input.now ?? new Date();

  try {
    const budgetInr = await getTeamBudgetInr(input.orgId, input.teamId);
    if (budgetInr === null) {
      return { status: "allowed" };
    }

    const budgetMicro = toMicroInr(budgetInr);
    const spendMicro = await getTeamSpendMicro(
      input.orgId,
      input.teamId,
      now,
    );

    if (isOverBudget(spendMicro, budgetMicro)) {
      return { status: "exceeded", spendMicro, budgetMicro };
    }

    return { status: "allowed" };
  } catch (error) {
    console.error(`[gateway] budget check failed (${describeDbError(error)})`);
    return { status: "unavailable" };
  }
}

/**
 * Increment a team's IST-month budget counter by the exact logged cost.
 *
 * Called from `after()` after the `request_logs` row is written, using the
 * same cost string that was stored. The Lua script increments only if the
 * counter exists; if it is absent the next budget check rebuilds it from
 * Postgres (which already includes the logged row). Redis failures are
 * swallowed with the safe once-per-breaker-period log and never affect the
 * response. Non-positive costs are ignored.
 */
export async function incrementTeamBudgetCounter(input: {
  teamId: string;
  costInr: string;
  now?: Date;
}): Promise<void> {
  let microInr: bigint;
  try {
    microInr = toMicroInr(input.costInr);
  } catch {
    return;
  }

  if (microInr <= BigInt(0)) {
    return;
  }

  const monthKey = istMonthKey(input.now ?? new Date());
  const counterKey = buildBudgetCounterKey(input.teamId, monthKey);

  try {
    const result = await callRedis((redis) =>
      redis.eval(BUDGET_INCREMENT_LUA, [counterKey], [microInr.toString()]),
    );
    if (!result.ok) {
      logBudgetUnavailableOnce(result.category);
    }
  } catch {
    // Counter maintenance is best-effort and must never affect the response.
  }
}
