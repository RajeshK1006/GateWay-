/**
 * S14 (GW-04): pure unit tests for the budget money maths (exact micro-INR
 * parsing, IST month key, soft-limit comparison) and cache/counter helpers.
 * No network, database or Upstash connection.
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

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

const {
  BUDGET_COUNTER_TTL_SECONDS,
  BUDGET_TEAM_CACHE_TTL_SECONDS,
  buildBudgetCounterKey,
  buildTeamBudgetCacheKey,
  isOverBudget,
  istMonthKey,
  istMonthStart,
  parseBudgetCounterMicro,
  parseTeamBudgetCacheValue,
  toMicroInr,
} = await import("../../src/lib/gateway/budget.ts");

describe("S14 budget money maths (pure unit)", () => {
  it("parses decimal INR strings into exact integer micro-INR", () => {
    assert.equal(toMicroInr("0.000001"), 1n);
    assert.equal(toMicroInr("1.00"), 1_000_000n);
    assert.equal(toMicroInr("12345678.123456"), 12_345_678_123_456n);
    assert.equal(toMicroInr("0.000000"), 0n);
    assert.equal(toMicroInr("0"), 0n);
    assert.equal(toMicroInr("999999.999999"), 999_999_999_999n);
    assert.equal(toMicroInr("5000.00"), 5_000_000_000n);
  });

  it("rejects malformed decimal input", () => {
    const malformed = [
      "",
      " ",
      "1.0000001",
      "-1.00",
      "+1.00",
      "1e3",
      "1,00",
      ".5",
      "1.",
      "abc",
      "Infinity",
      "NaN",
      "0x10",
      "1 000",
      " 1.00",
      "1.00 ",
      null,
      undefined,
      1,
      1.5,
    ];

    for (const value of malformed) {
      assert.throws(
        () => toMicroInr(value),
        /Invalid decimal INR amount/,
        `expected ${JSON.stringify(value)} to be rejected`,
      );
    }
  });

  it("computes the IST month key across the IST month boundary", () => {
    // 31 Dec 2026 23:59 IST = 31 Dec 2026 18:29 UTC.
    assert.equal(istMonthKey(new Date("2026-12-31T18:29:00.000Z")), "2026-12");
    // 1 Jan 2027 00:00 IST = 31 Dec 2026 18:30 UTC.
    assert.equal(istMonthKey(new Date("2026-12-31T18:30:00.000Z")), "2027-01");
    // 30 Nov 2026 23:59:59 IST = 30 Nov 2026 18:29:59 UTC.
    assert.equal(
      istMonthKey(new Date("2026-11-30T18:29:59.000Z")),
      "2026-11",
    );
    // 1 Dec 2026 00:00 IST = 30 Nov 2026 18:30 UTC.
    assert.equal(istMonthKey(new Date("2026-11-30T18:30:00.000Z")), "2026-12");
  });

  it("computes the IST month start instant at 00:00 IST on the 1st", () => {
    const start = istMonthStart(new Date("2027-01-01T16:13:51.651Z"));
    assert.equal(start.toISOString(), "2026-12-31T18:30:00.000Z");
  });

  it("treats spend equal to, above and below the budget correctly", () => {
    assert.equal(isOverBudget(1_000n, 1_000n), true);
    assert.equal(isOverBudget(1_001n, 1_000n), true);
    assert.equal(isOverBudget(999n, 1_000n), false);
    assert.equal(isOverBudget(0n, 1n), false);
    assert.equal(isOverBudget(0n, 0n), true);
  });

  it("builds the documented TTL, key names, cache value and counter parsing", () => {
    assert.equal(BUDGET_TEAM_CACHE_TTL_SECONDS, 60);
    assert.equal(BUDGET_COUNTER_TTL_SECONDS, 600);
    assert.equal(buildTeamBudgetCacheKey("team-1", "gw:"), "gw:team:team-1");
    assert.equal(
      buildBudgetCounterKey("team-1", "2027-01", "gw:"),
      "gw:budget:team-1:2027-01",
    );

    assert.deepEqual(parseTeamBudgetCacheValue({ budgetInr: "5000.00" }), {
      budgetInr: "5000.00",
    });
    assert.deepEqual(parseTeamBudgetCacheValue({ budgetInr: null }), {
      budgetInr: null,
    });
    assert.deepEqual(
      parseTeamBudgetCacheValue(JSON.stringify({ budgetInr: "0.01" })),
      { budgetInr: "0.01" },
    );
    assert.equal(parseTeamBudgetCacheValue({ budgetInr: "bad" }), null);
    assert.equal(parseTeamBudgetCacheValue({ budgetInr: 5 }), null);
    assert.equal(parseTeamBudgetCacheValue({}), null);
    assert.equal(parseTeamBudgetCacheValue("not json"), null);

    assert.equal(parseBudgetCounterMicro("123456"), 123_456n);
    assert.equal(parseBudgetCounterMicro(123_456), 123_456n);
    assert.equal(parseBudgetCounterMicro(123_456n), 123_456n);
    assert.equal(parseBudgetCounterMicro(null), null);
    assert.equal(parseBudgetCounterMicro("12.5"), null);
    assert.equal(parseBudgetCounterMicro("-1"), null);
    assert.equal(parseBudgetCounterMicro(Number.MAX_SAFE_INTEGER + 1), null);
  });
});
