/**
 * S14 (GW-04): team monthly budget guard (real Upstash Redis, stub provider,
 * DEV database).
 *
 * Every Redis key created by this suite lives under a per-run prefix
 * (`gw:test_s14_<runId>:`) and is deleted in cleanup. Every test row is
 * `test_s14_`-prefixed and deleted in FK order. Full API keys stay in memory
 * and are never printed.
 */

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  assertRejectedLog,
  createStubProvider,
  postJson,
  projectRoot,
  runId,
  sleep,
  sql,
  startNextServer,
  waitForLog,
  waitForLogs,
  wrongPasswordDatabaseUrl,
} from "../helpers/test-logs-helpers.mjs";
import {
  createHangingUpstashEndpoint,
  createTestRedisClient,
  deleteKeysByPrefix,
  listKeysByPrefix,
} from "../helpers/redis-test-helper.mjs";

registerHooks({
  resolve(specifier, context, nextResolve) {
    let candidate = null;

    if (specifier.startsWith("@/")) {
      candidate = path.join(projectRoot, "src", specifier.slice(2));
    } else if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentPath = fileURLToPath(context.parentURL);
      if (parentPath.startsWith(path.join(projectRoot, "src"))) {
        candidate = path.resolve(path.dirname(parentPath), specifier);
      }
    }

    if (candidate) {
      const options = [
        candidate,
        `${candidate}.ts`,
        path.join(candidate, "index.ts"),
      ];
      for (const option of options) {
        if (existsSync(option) && !option.endsWith(path.sep)) {
          const resolved = option.endsWith(".ts") ? option : `${option}.ts`;
          if (existsSync(resolved)) {
            return {
              url: pathToFileURL(resolved).href,
              shortCircuit: true,
            };
          }
        }
      }
    }

    return nextResolve(specifier, context);
  },
});

const TEST_PREFIX = "test_s14_";
const REDIS_PREFIX = `gw:test_s14_${runId}:`;
// The test process writes cache fixtures and reads counters, so it must use
// the same per-run Redis prefix as the spawned Next.js servers.
process.env.GATEWAY_REDIS_PREFIX = REDIS_PREFIX;

const { getOrCreateUser } = await import("../../src/lib/db/users.ts");
const { getOrCreateOwnedOrg } = await import("../../src/lib/db/orgs.ts");
const { createTeam } = await import("../../src/lib/db/teams.ts");
const { createApiKey } = await import("../../src/lib/db/api-keys.ts");
const { hashApiKey } = await import("../../src/lib/keys/generate.ts");
const {
  buildBudgetCounterKey,
  buildTeamBudgetCacheKey,
  istMonthKey,
  istMonthStart,
  parseBudgetCounterMicro,
  toMicroInr,
} = await import("../../src/lib/gateway/budget.ts");

const VALID_PAYLOAD = {
  model: "groq/openai/gpt-oss-20b",
  messages: [{ role: "user", content: "hi" }],
};

const BUDGET_EXCEEDED_BODY = {
  error: {
    message: "Monthly budget exceeded for this team.",
    type: "insufficient_quota",
    code: "budget_exceeded",
  },
};

// Owners are keyed by org id so a second team/key in the same org reuses one
// owner row and cleanup deletes each org/user once.
const owners = new Map();
const trackedSecrets = new Set();

function trackSecret(value) {
  if (typeof value === "string" && value.length > 0) {
    trackedSecrets.add(value);
  }
}

function tag(label) {
  return `${TEST_PREFIX}${runId}_${label}`;
}

async function createOwner(label) {
  const clerkUserId = `${TEST_PREFIX}${label}_${runId}`;
  const user = await getOrCreateUser(clerkUserId, async () => ({
    email: `${clerkUserId}@example.test`,
    name: clerkUserId,
  }));
  const owned = await getOrCreateOwnedOrg(user);
  const owner = { userId: user.id, orgId: owned.orgId };
  owners.set(owned.orgId, owner);
  return owner;
}

async function createTeamKey(owner, label, budget, { teamless = false } = {}) {
  const team = await createTeam(owner.orgId, owner.userId, {
    name: `${TEST_PREFIX}${label}_team_${runId}`,
    monthlyBudgetInr: budget,
  });
  const created = await createApiKey(owner.orgId, owner.userId, {
    teamId: team.id,
    name: `${TEST_PREFIX}${label}_key_${runId}`,
  });

  if (teamless) {
    await sql.query("update public.api_keys set team_id = null where id = $1", [
      created.apiKey.id,
    ]);
  }

  trackSecret(created.key);
  return {
    label,
    userId: owner.userId,
    orgId: owner.orgId,
    teamId: team.id,
    keyId: created.apiKey.id,
    key: created.key,
    hash: hashApiKey(created.key),
    teamless,
  };
}

async function insertSpend({
  orgId,
  teamId = null,
  keyId = null,
  costInr,
  createdAt = new Date(),
  tagLabel,
  status = 200,
}) {
  await sql.query(
    `insert into public.request_logs
       (org_id, team_id, key_id, model, provider, prompt_tokens,
        completion_tokens, cost_inr, latency_ms, status, user_tag,
        feature_tag, created_at)
     values ($1, $2, $3, null, null, 0, 0, $4, 10, $5, $6, $7, $8::timestamptz)`,
    [
      orgId,
      teamId,
      keyId,
      costInr,
      status,
      tag(tagLabel),
      tag(`${tagLabel}_fixture`),
      createdAt.toISOString(),
    ],
  );
}

async function send(baseUrl, apiKey, extraHeaders = {}) {
  return postJson(baseUrl, VALID_PAYLOAD, {
    authorization: `Bearer ${apiKey}`,
    ...extraHeaders,
  });
}

function readCachedValue(raw) {
  return typeof raw === "string" ? JSON.parse(raw) : raw;
}

async function readCounterMicro(redis, key) {
  return parseBudgetCounterMicro(await redis.get(key));
}

async function waitForCounterMicro(redis, key, expected, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;

  while (Date.now() < deadline) {
    last = await readCounterMicro(redis, key);
    if (last === expected) {
      return last;
    }
    await sleep(150);
  }

  return last;
}

function budgetUnavailableLogLines(server) {
  return server
    .getLogs()
    .split(/\r?\n/)
    .filter((line) => line.includes("[gateway] budget counter unavailable ("));
}

async function deleteTeamCacheAndCounter(redis, teamId) {
  await redis.del(
    buildTeamBudgetCacheKey(teamId, REDIS_PREFIX),
    buildBudgetCounterKey(teamId, istMonthKey(new Date()), REDIS_PREFIX),
  );
}

describe(
  "GW-04 team monthly budget guard (Upstash Redis, stub provider, DEV database)",
  { concurrency: false },
  () => {
    let stub;
    let server;
    let redis;
    let softKey;
    let softCounterKey;
    let softFirstCostMicro;

    before(async () => {
      redis = createTestRedisClient();
      stub = await createStubProvider();
      server = await startNextServer({
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
        GATEWAY_REDIS_PREFIX: REDIS_PREFIX,
      });
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
    });

    it("GW-04: a ₹0.01 budget allows the crossing request (200), then returns 402 with the exact body, skips the provider, logs an owned cost-0 row and keeps the exact cost in the 600 s counter", async () => {
      softKey = await createTeamKey(
        await createOwner("soft"),
        "soft",
        "0.01",
      );

      stub.reset();
      stub.setUsage({
        prompt_tokens: 1_000_000,
        completion_tokens: 0,
        total_tokens: 1_000_000,
      });

      // Spend is 0 before this request, so the crossing request is allowed
      // (soft limit). Its cost is well above ₹0.01.
      const first = await send(server.baseUrl, softKey.key, {
        "x-gw-user": tag("soft_1"),
      });
      assert.equal(first.status, 200);
      assert.equal(stub.getRequestCount(), 1);

      const firstLog = await waitForLog(tag("soft_1"));
      assert.ok(firstLog, "expected a logged 200 row");
      assert.equal(firstLog.status, 200);
      assert.equal(firstLog.org_id, softKey.orgId);
      assert.equal(firstLog.team_id, softKey.teamId);
      assert.equal(firstLog.key_id, softKey.keyId);

      softFirstCostMicro = toMicroInr(firstLog.cost_inr);
      assert.ok(
        softFirstCostMicro >= toMicroInr("0.01"),
        `expected the crossing request cost ${firstLog.cost_inr} to reach the ₹0.01 budget`,
      );

      // Team budget cache: only `{ budgetInr: "0.01" }`, 60 s TTL.
      const teamCacheKey = buildTeamBudgetCacheKey(
        softKey.teamId,
        REDIS_PREFIX,
      );
      const cachedRaw = await redis.get(teamCacheKey);
      assert.ok(cachedRaw, "expected a cached team budget value");
      const cached = readCachedValue(cachedRaw);
      assert.deepEqual(cached, { budgetInr: "0.01" });
      assert.deepEqual(Object.keys(cached), ["budgetInr"]);
      const cacheTtl = await redis.ttl(teamCacheKey);
      assert.ok(cacheTtl > 0 && cacheTtl <= 60, `expected 60 s TTL, got ${cacheTtl}`);

      // Counter: integer micro-INR equal to the logged cost, 600 s TTL. The
      // increment runs inside after() after the log row is written.
      softCounterKey = buildBudgetCounterKey(
        softKey.teamId,
        istMonthKey(new Date()),
        REDIS_PREFIX,
      );
      assert.equal(
        await waitForCounterMicro(redis, softCounterKey, softFirstCostMicro),
        softFirstCostMicro,
      );
      const counterTtl = await redis.ttl(softCounterKey);
      assert.ok(
        counterTtl > 0 && counterTtl <= 600,
        `expected a 600 s counter TTL, got ${counterTtl}`,
      );

      // Second request: spend >= budget -> 402 before reading the body.
      stub.reset();
      stub.setUsage({
        prompt_tokens: 1_000_000,
        completion_tokens: 0,
        total_tokens: 1_000_000,
      });
      const blocked = await send(server.baseUrl, softKey.key, {
        "x-gw-user": tag("soft_2"),
      });

      assert.equal(blocked.status, 402);
      assert.equal(stub.getRequestCount(), 0);
      assert.deepEqual(blocked.json, BUDGET_EXCEEDED_BODY);
      assert.deepEqual(Object.keys(blocked.json.error).sort(), [
        "code",
        "message",
        "type",
      ]);

      const blockedLog = await waitForLog(tag("soft_2"));
      assertRejectedLog(blockedLog, 402, {
        orgId: softKey.orgId,
        teamId: softKey.teamId,
        keyId: softKey.keyId,
      });
      assert.equal(blockedLog.model, null);
      assert.equal(blockedLog.provider, null);

      // The rejected row has cost 0 and does not change the counter.
      assert.equal(
        await readCounterMicro(redis, softCounterKey),
        softFirstCostMicro,
      );
    });

    it("GW-04: raising the budget in SQL and deleting the gw:team cache makes the next request 200 again (the 60 s cache TTL itself is not waited in tests)", async () => {
      assert.ok(softKey && softCounterKey, "expected the soft-limit test state");

      await sql.query(
        "update public.teams set monthly_budget_inr = $1 where id = $2",
        ["1000.00", softKey.teamId],
      );
      // The 60 s cache TTL is not waited for in tests: deleting the cache
      // models the invalidation a future budget editor must perform.
      await redis.del(buildTeamBudgetCacheKey(softKey.teamId, REDIS_PREFIX));

      stub.reset();
      stub.setUsage({
        prompt_tokens: 11,
        completion_tokens: 5,
        total_tokens: 16,
      });
      const raised = await send(server.baseUrl, softKey.key, {
        "x-gw-user": tag("soft_raised"),
      });

      assert.equal(raised.status, 200);
      assert.equal(stub.getRequestCount(), 1);

      const raisedLog = await waitForLog(tag("soft_raised"));
      assert.equal(raisedLog.status, 200);
      const raisedCostMicro = toMicroInr(raisedLog.cost_inr);
      assert.ok(raisedCostMicro > 0n);

      const expected = softFirstCostMicro + raisedCostMicro;
      assert.equal(
        await waitForCounterMicro(redis, softCounterKey, expected),
        expected,
      );

      const refreshed = readCachedValue(
        await redis.get(buildTeamBudgetCacheKey(softKey.teamId, REDIS_PREFIX)),
      );
      assert.deepEqual(refreshed, { budgetInr: "1000.00" });
    });

    it("GW-04: a NULL team budget and a teamless key are never blocked even when other spend is far above budget", async () => {
      const monthKey = istMonthKey(new Date());

      const nullKey = await createTeamKey(
        await createOwner("null_budget"),
        "null_budget",
        "5000.00",
      );
      await sql.query(
        "update public.teams set monthly_budget_inr = null where id = $1",
        [nullKey.teamId],
      );
      await redis.del(
        buildTeamBudgetCacheKey(nullKey.teamId, REDIS_PREFIX),
        buildBudgetCounterKey(nullKey.teamId, monthKey, REDIS_PREFIX),
      );
      await insertSpend({
        orgId: nullKey.orgId,
        teamId: nullKey.teamId,
        costInr: "999999.999999",
        tagLabel: "null_budget_seed",
      });

      stub.reset();
      stub.setMode("usage");
      const nullResult = await send(server.baseUrl, nullKey.key, {
        "x-gw-user": tag("null_budget_req"),
      });
      assert.equal(nullResult.status, 200);
      assert.equal(stub.getRequestCount(), 1);

      const nullLog = await waitForLog(tag("null_budget_req"));
      assert.equal(nullLog.status, 200);

      const nullCached = readCachedValue(
        await redis.get(buildTeamBudgetCacheKey(nullKey.teamId, REDIS_PREFIX)),
      );
      assert.deepEqual(nullCached, { budgetInr: null });

      // The spend read/counter write is skipped for a NULL budget, and the
      // positive-cost log row must not create a counter either.
      await sleep(300);
      assert.equal(
        await redis.get(
          buildBudgetCounterKey(nullKey.teamId, monthKey, REDIS_PREFIX),
        ),
        null,
      );

      // Teamless key: its team is over budget, but the key itself has no team
      // so the budget check is skipped before any plan.
      const teamlessKey = await createTeamKey(
        await createOwner("teamless"),
        "teamless",
        "0.01",
        { teamless: true },
      );
      await insertSpend({
        orgId: teamlessKey.orgId,
        teamId: teamlessKey.teamId,
        costInr: "50.000000",
        tagLabel: "teamless_seed",
      });
      await deleteTeamCacheAndCounter(redis, teamlessKey.teamId);

      stub.reset();
      stub.setMode("usage");
      const teamlessResult = await send(server.baseUrl, teamlessKey.key, {
        "x-gw-user": tag("teamless_req"),
      });
      assert.equal(teamlessResult.status, 200);
      assert.equal(stub.getRequestCount(), 1);

      const teamlessLog = await waitForLog(tag("teamless_req"));
      assert.equal(teamlessLog.status, 200);
      assert.equal(teamlessLog.org_id, teamlessKey.orgId);
      assert.equal(teamlessLog.team_id, null);
      assert.equal(teamlessLog.key_id, teamlessKey.keyId);
      assert.equal(
        await redis.get(
          buildTeamBudgetCacheKey(teamlessKey.teamId, REDIS_PREFIX),
        ),
        null,
      );
      assert.equal(
        await redis.get(
          buildBudgetCounterKey(teamlessKey.teamId, monthKey, REDIS_PREFIX),
        ),
        null,
      );
    });

    it("GW-04: a missing counter rebuilds to exactly Postgres SUM(cost_inr) × 1,000,000 for that org+team only", async () => {
      const exact = await createTeamKey(
        await createOwner("exact"),
        "exact",
        "5000.00",
      );
      const now = new Date();
      const monthKey = istMonthKey(now);
      const monthStart = istMonthStart(now);

      await insertSpend({
        orgId: exact.orgId,
        teamId: exact.teamId,
        costInr: "0.123456",
        createdAt: new Date(monthStart.getTime() + 60_000),
        tagLabel: "exact_1",
      });
      await insertSpend({
        orgId: exact.orgId,
        teamId: exact.teamId,
        costInr: "1.000001",
        createdAt: new Date(monthStart.getTime() + 120_000),
        tagLabel: "exact_2",
      });
      await insertSpend({
        orgId: exact.orgId,
        teamId: exact.teamId,
        costInr: "0.000001",
        createdAt: new Date(monthStart.getTime() + 180_000),
        tagLabel: "exact_3",
      });

      // Same org, different team: must not be included in this team's counter.
      const otherTeam = await createTeam(exact.orgId, exact.userId, {
        name: `${TEST_PREFIX}exact_other_team_${runId}`,
        monthlyBudgetInr: "5000.00",
      });
      await insertSpend({
        orgId: exact.orgId,
        teamId: otherTeam.id,
        costInr: "77.000000",
        createdAt: new Date(monthStart.getTime() + 240_000),
        tagLabel: "exact_other_team",
      });

      await deleteTeamCacheAndCounter(redis, exact.teamId);

      // No usage -> the request itself logs cost 0, so the counter stays exact.
      stub.reset();
      stub.setMode("plain");
      const result = await send(server.baseUrl, exact.key, {
        "x-gw-user": tag("exact_req"),
      });
      assert.equal(result.status, 200);
      assert.equal(stub.getRequestCount(), 1);

      const log = await waitForLog(tag("exact_req"));
      assert.equal(log.cost_inr, "0.000000");

      const counterKey = buildBudgetCounterKey(
        exact.teamId,
        monthKey,
        REDIS_PREFIX,
      );
      const expected =
        toMicroInr("0.123456") + toMicroInr("1.000001") + toMicroInr("0.000001");
      assert.equal(expected, 1_123_458n);
      assert.equal(await readCounterMicro(redis, counterKey), expected);

      const sqlSum = await sql.query(
        `select coalesce(sum(cost_inr), 0)::numeric(20, 6)::text as spend_inr
           from public.request_logs
          where org_id = $1
            and team_id = $2
            and created_at >= $3::timestamptz`,
        [exact.orgId, exact.teamId, monthStart.toISOString()],
      );
      assert.equal(toMicroInr(sqlSum[0].spend_inr), expected);

      const ttl = await redis.ttl(counterKey);
      assert.ok(ttl > 0 && ttl <= 600, `expected 600 s TTL, got ${ttl}`);
    });

    it("GW-04: IST month boundary excludes rows from the previous IST month and includes a row exactly at 00:00 IST on the 1st", async () => {
      const boundary = await createTeamKey(
        await createOwner("boundary"),
        "boundary",
        "1.00",
      );
      const now = new Date();
      const monthKey = istMonthKey(now);
      const monthStart = istMonthStart(now);

      const oneMsBeforeMonthStart = new Date(monthStart.getTime() - 1);
      assert.notEqual(istMonthKey(oneMsBeforeMonthStart), monthKey);
      assert.equal(istMonthKey(monthStart), monthKey);

      await insertSpend({
        orgId: boundary.orgId,
        teamId: boundary.teamId,
        costInr: "10.000000",
        createdAt: oneMsBeforeMonthStart,
        tagLabel: "boundary_old",
      });
      await insertSpend({
        orgId: boundary.orgId,
        teamId: boundary.teamId,
        costInr: "0.500000",
        createdAt: monthStart,
        tagLabel: "boundary_new",
      });
      await deleteTeamCacheAndCounter(redis, boundary.teamId);

      stub.reset();
      stub.setMode("plain");
      const result = await send(server.baseUrl, boundary.key, {
        "x-gw-user": tag("boundary_req"),
      });

      // If the old ₹10 row were included, spend (₹10.50) would exceed the
      // ₹1 budget and this would be 402.
      assert.equal(result.status, 200);
      assert.equal(stub.getRequestCount(), 1);
      await waitForLog(tag("boundary_req"));

      const counterKey = buildBudgetCounterKey(
        boundary.teamId,
        monthKey,
        REDIS_PREFIX,
      );
      assert.equal(
        await readCounterMicro(redis, counterKey),
        toMicroInr("0.500000"),
      );
    });

    it("GW-04: with the counter missing, the rebuild from Postgres enforces an already-reached budget (402) and stores the rebuilt counter", async () => {
      const rebuild = await createTeamKey(
        await createOwner("rebuild"),
        "rebuild",
        "10.00",
      );
      const now = new Date();
      const monthKey = istMonthKey(now);

      await insertSpend({
        orgId: rebuild.orgId,
        teamId: rebuild.teamId,
        costInr: "10.000000",
        createdAt: new Date(istMonthStart(now).getTime() + 60_000),
        tagLabel: "rebuild_seed",
      });
      const counterKey = buildBudgetCounterKey(
        rebuild.teamId,
        monthKey,
        REDIS_PREFIX,
      );
      await redis.del(
        buildTeamBudgetCacheKey(rebuild.teamId, REDIS_PREFIX),
        counterKey,
      );

      stub.reset();
      stub.setMode("usage");
      const result = await send(server.baseUrl, rebuild.key, {
        "x-gw-user": tag("rebuild_req"),
      });

      assert.equal(result.status, 402);
      assert.equal(stub.getRequestCount(), 0);
      assert.deepEqual(result.json, BUDGET_EXCEEDED_BODY);

      const row = await waitForLog(tag("rebuild_req"));
      assertRejectedLog(row, 402, {
        orgId: rebuild.orgId,
        teamId: rebuild.teamId,
        keyId: rebuild.keyId,
      });
      assert.equal(
        await readCounterMicro(redis, counterKey),
        toMicroInr("10.000000"),
      );
    });

    it("GW-04: budgets and counters are isolated across teams in one org and across orgs", async () => {
      const ownerA = await createOwner("iso_a");
      const aOver = await createTeamKey(ownerA, "iso_a_over", "1.00");
      const aOther = await createTeamKey(ownerA, "iso_a_other", "100.00");
      const ownerB = await createOwner("iso_b");
      const bTeam = await createTeamKey(ownerB, "iso_b_team", "100.00");
      const now = new Date();
      const monthKey = istMonthKey(now);

      await insertSpend({
        orgId: aOver.orgId,
        teamId: aOver.teamId,
        costInr: "5.000000",
        createdAt: new Date(istMonthStart(now).getTime() + 60_000),
        tagLabel: "iso_a_over_seed",
      });
      await insertSpend({
        orgId: aOther.orgId,
        teamId: aOther.teamId,
        costInr: "2.000000",
        createdAt: new Date(istMonthStart(now).getTime() + 60_000),
        tagLabel: "iso_a_other_seed",
      });
      await insertSpend({
        orgId: bTeam.orgId,
        teamId: bTeam.teamId,
        costInr: "5.000000",
        createdAt: new Date(istMonthStart(now).getTime() + 60_000),
        tagLabel: "iso_b_seed",
      });

      for (const record of [aOver, aOther, bTeam]) {
        await deleteTeamCacheAndCounter(redis, record.teamId);
      }

      stub.reset();
      stub.setMode("plain");

      const overResult = await send(server.baseUrl, aOver.key, {
        "x-gw-user": tag("iso_a_over_req"),
      });
      assert.equal(overResult.status, 402);
      assert.equal(stub.getRequestCount(), 0);

      const sameOrgOtherTeam = await send(server.baseUrl, aOther.key, {
        "x-gw-user": tag("iso_a_other_req"),
      });
      assert.equal(sameOrgOtherTeam.status, 200);
      assert.equal(stub.getRequestCount(), 1);

      const otherOrg = await send(server.baseUrl, bTeam.key, {
        "x-gw-user": tag("iso_b_req"),
      });
      assert.equal(otherOrg.status, 200);
      assert.equal(stub.getRequestCount(), 2);

      await waitForLog(tag("iso_a_over_req"));
      await waitForLog(tag("iso_a_other_req"));
      await waitForLog(tag("iso_b_req"));

      assert.equal(
        await readCounterMicro(
          redis,
          buildBudgetCounterKey(aOver.teamId, monthKey, REDIS_PREFIX),
        ),
        toMicroInr("5.000000"),
      );
      assert.equal(
        await readCounterMicro(
          redis,
          buildBudgetCounterKey(aOther.teamId, monthKey, REDIS_PREFIX),
        ),
        toMicroInr("2.000000"),
      );
      assert.equal(
        await readCounterMicro(
          redis,
          buildBudgetCounterKey(bTeam.teamId, monthKey, REDIS_PREFIX),
        ),
        toMicroInr("5.000000"),
      );
    });
  },
);

describe(
  "GW-04 fail-safe when Redis hangs: budgets stay enforced from Postgres",
  { concurrency: false },
  () => {
    let stub;
    let server;
    let endpoint;
    let hangingKey;
    let hangingOwner;

    const fakeToken = `fake-s14-token-${runId}`;
    const realUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
    const realToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

    before(async () => {
      endpoint = await createHangingUpstashEndpoint();
      stub = await createStubProvider();
      hangingOwner = await createOwner("hang");
      hangingKey = await createTeamKey(
        hangingOwner,
        "hang",
        "0.01",
      );
      await insertSpend({
        orgId: hangingKey.orgId,
        teamId: hangingKey.teamId,
        costInr: "1.000000",
        createdAt: new Date(istMonthStart(new Date()).getTime() + 60_000),
        tagLabel: "hang_seed",
      });
      trackSecret(fakeToken);

      server = await startNextServer({
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
        GATEWAY_REDIS_PREFIX: REDIS_PREFIX,
        UPSTASH_REDIS_REST_URL: endpoint.url,
        UPSTASH_REDIS_REST_TOKEN: fakeToken,
      });
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
      await endpoint?.close();
    });

    it("GW-04: a hanging Redis endpoint still returns 402 from Postgres spend, logs one safe budget line per breaker-open period, makes no further Redis attempts and leaks no secrets", async () => {
      stub.reset();
      stub.setMode("usage");

      const first = await send(server.baseUrl, hangingKey.key, {
        "x-gw-user": tag("hang_1"),
      });

      assert.equal(first.status, 402);
      assert.deepEqual(first.json, BUDGET_EXCEEDED_BODY);
      assert.equal(stub.getRequestCount(), 0);

      assert.equal(
        await waitForLogs(
          server,
          "[gateway] budget counter unavailable (",
        ),
        true,
      );
      const budgetLines = budgetUnavailableLogLines(server);
      assert.equal(budgetLines.length, 1);
      assert.match(
        budgetLines[0],
        /\[gateway\] budget counter unavailable \((timeout|network|auth|config|unknown|breaker_open|not_configured)\)/,
      );

      // The rate-limit attempt hits the hanging endpoint once and opens the
      // shared breaker; the budget check then skips Redis and reads Postgres.
      assert.equal(endpoint.getHits(), 1);

      const firstLog = await waitForLog(tag("hang_1"));
      assertRejectedLog(firstLog, 402, {
        orgId: hangingKey.orgId,
        teamId: hangingKey.teamId,
        keyId: hangingKey.keyId,
      });

      // A second request while the breaker is open still gets 402 from
      // Postgres, without another Redis attempt or another budget log line.
      stub.reset();
      stub.setMode("usage");
      const second = await send(server.baseUrl, hangingKey.key, {
        "x-gw-user": tag("hang_2"),
      });

      assert.equal(second.status, 402);
      assert.deepEqual(second.json, BUDGET_EXCEEDED_BODY);
      assert.equal(stub.getRequestCount(), 0);
      assert.equal(endpoint.getHits(), 1);
      assert.equal(budgetUnavailableLogLines(server).length, 1);

      const secondLog = await waitForLog(tag("hang_2"));
      assertRejectedLog(secondLog, 402, {
        orgId: hangingKey.orgId,
        teamId: hangingKey.teamId,
        keyId: hangingKey.keyId,
      });

      const logs = server.getLogs();
      assert.equal(logs.includes(fakeToken), false);
      assert.equal(logs.includes(hangingKey.key), false);
      for (const secret of trackedSecrets) {
        assert.equal(
          logs.includes(secret),
          false,
          "server logs must not contain key material",
        );
      }
      if (realUrl) {
        assert.equal(logs.includes(realUrl), false);
      }
      if (realToken) {
        assert.equal(logs.includes(realToken), false);
      }
      assert.equal(first.text.includes(fakeToken), false);
      assert.equal(first.text.includes(hangingKey.key), false);
    });
  },
);

describe(
  "GW-04 bad DATABASE_URL with Redis disabled fails at key lookup first",
  { concurrency: false },
  () => {
    let stub;
    let server;
    const bogusKey = `gw_live_${randomBytes(32).toString("base64url")}`;

    before(async () => {
      trackSecret(bogusKey);
      stub = await createStubProvider();
      server = await startNextServer({
        DATABASE_URL: wrongPasswordDatabaseUrl(),
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
        UPSTASH_REDIS_REST_URL: "",
        UPSTASH_REDIS_REST_TOKEN: "",
      });
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
    });

    it("GW-04: with a bad DATABASE_URL and Redis disabled, a well-formed key returns 503 key_lookup_unavailable because key lookup runs before the budget check", async () => {
      stub.reset();
      stub.setMode("usage");

      const result = await send(server.baseUrl, bogusKey, {
        "x-gw-user": tag("bad_db_disabled"),
      });

      assert.equal(result.status, 503);
      // Key lookup precedes budget check in the gateway order, so with no
      // Redis key cache the request stops here, before budget_check_unavailable
      // could be reached.
      assert.deepEqual(result.json, {
        error: {
          message: "API key lookup is temporarily unavailable.",
          type: "server_error",
          code: "key_lookup_unavailable",
        },
      });
      assert.equal(stub.getRequestCount(), 0);

      assert.equal(
        await waitForLogs(server, "[gateway] key lookup failed ("),
        true,
      );
      const lines = server
        .getLogs()
        .split(/\r?\n/)
        .filter((line) => line.includes("[gateway] key lookup failed"));
      assert.ok(lines.length > 0);
      assert.match(
        lines[lines.length - 1],
        /\[gateway\] key lookup failed \((timeout|network|auth|query|unknown)(: [0-9A-Z]{5})?\)/,
      );

      const logs = server.getLogs();
      assert.equal(logs.includes("[gateway] budget check failed"), false);
      assert.equal(logs.includes(bogusKey), false);
      assert.equal(logs.includes("wrong-"), false);
      assert.equal(result.text.includes("DATABASE_URL"), false);
      assert.equal(result.text.includes("postgres"), false);
      assert.equal(result.text.includes("neon"), false);
      assert.equal(result.text.includes("wrong-"), false);
    });
  },
);

describe(
  "GW-04 bad DATABASE_URL with cached key and team budget fails the budget check",
  { concurrency: false },
  () => {
    let stub;
    let server;
    const keyId = randomUUID();
    const orgId = randomUUID();
    const teamId = randomUUID();
    const cachedKey = `gw_live_${randomBytes(32).toString("base64url")}`;
    const cachedKeyHash = hashApiKey(cachedKey);

    before(async () => {
      trackSecret(cachedKey);
      stub = await createStubProvider();
      server = await startNextServer({
        DATABASE_URL: wrongPasswordDatabaseUrl(),
        GROQ_CHAT_COMPLETIONS_URL: stub.url,
        GATEWAY_REDIS_PREFIX: REDIS_PREFIX,
      });

      // Seed only the Redis key cache and team-budget cache so the request
      // passes auth/rate-limit/budget lookup and reaches the Postgres spend SUM.
      const redis = createTestRedisClient();
      await redis.set(
        `${REDIS_PREFIX}key:${cachedKeyHash}`,
        { keyId, orgId, teamId, rpmLimit: 60, revoked: false },
        { ex: 60 },
      );
      await redis.set(
        buildTeamBudgetCacheKey(teamId, REDIS_PREFIX),
        { budgetInr: "100.00" },
        { ex: 60 },
      );
    });

    after(async () => {
      await server?.stop();
      await stub?.close();
    });

    it("GW-04: a Postgres failure while computing team spend returns 503 budget_check_unavailable, skips the provider, creates no counter and logs only a safe DB category", async () => {
      stub.reset();
      stub.setMode("usage");

      const result = await send(server.baseUrl, cachedKey, {
        "x-gw-user": tag("bad_db_budget"),
      });

      assert.equal(result.status, 503);
      assert.deepEqual(result.json, {
        error: {
          message: "Budget check is temporarily unavailable.",
          type: "server_error",
          code: "budget_check_unavailable",
        },
      });
      assert.equal(stub.getRequestCount(), 0);

      assert.equal(
        await waitForLogs(server, "[gateway] budget check failed ("),
        true,
      );
      const lines = server
        .getLogs()
        .split(/\r?\n/)
        .filter((line) => line.includes("[gateway] budget check failed"));
      assert.ok(lines.length > 0);
      assert.match(
        lines[lines.length - 1],
        /\[gateway\] budget check failed \((timeout|network|auth|query|unknown)(: [0-9A-Z]{5})?\)/,
      );

      const logs = server.getLogs();
      for (const secret of trackedSecrets) {
        assert.equal(
          logs.includes(secret),
          false,
          "server logs must not contain key material",
        );
      }
      assert.equal(logs.includes("wrong-"), false);
      assert.equal(result.text.includes("DATABASE_URL"), false);
      assert.equal(result.text.includes("postgres"), false);
      assert.equal(result.text.includes("neon"), false);
      assert.equal(result.text.includes("wrong-"), false);

      // The failed Postgres SUM must not leave a rebuilt counter behind.
      const redis = createTestRedisClient();
      assert.equal(
        await redis.get(
          buildBudgetCounterKey(teamId, istMonthKey(new Date()), REDIS_PREFIX),
        ),
        null,
      );
    });
  },
);

after(async () => {
  await sql.query("delete from public.request_logs where user_tag like $1", [
    `${TEST_PREFIX}${runId}%`,
  ]);

  for (const owner of owners.values()) {
    await sql.query("delete from public.api_keys where org_id = $1", [
      owner.orgId,
    ]);
    await sql.query(
      "delete from public.memberships where org_id = $1 or user_id = $2",
      [owner.orgId, owner.userId],
    );
    await sql.query("delete from public.teams where org_id = $1", [
      owner.orgId,
    ]);
    await sql.query("delete from public.orgs where id = $1", [owner.orgId]);
    await sql.query("delete from public.users where id = $1", [owner.userId]);
  }

  const redis = createTestRedisClient();
  await deleteKeysByPrefix(redis, REDIS_PREFIX);
  const remaining = await listKeysByPrefix(redis, REDIS_PREFIX);
  assert.deepEqual(
    remaining,
    [],
    "expected all per-run Redis keys to be deleted",
  );
});
