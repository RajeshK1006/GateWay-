import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_DAYS,
  DEMO_ORG_NAME,
  DEMO_SEED,
  DEMO_USER_TAGS,
  FEATURE_TAG_PREFIX,
  REVOKED_KEY_DAYS_AGO,
  REVOKED_KEY_NAME,
  TEAM_DEFINITIONS,
  generateDemoSeedTraffic,
  microsToDecimal6,
} from "../../scripts/lib/seed-demo-generator.mjs";
import { calculateCostInr } from "../../src/lib/gateway/cost.ts";

const NOW = new Date("2026-12-26T10:30:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const USD_TO_INR = 84;
const MODELS = [
  {
    provider: "groq",
    modelName: "openai/gpt-oss-20b",
    inputUsdPerM: "0.075000",
    outputUsdPerM: "0.300000",
  },
  {
    provider: "groq",
    modelName: "openai/gpt-oss-120b",
    inputUsdPerM: "0.150000",
    outputUsdPerM: "0.600000",
  },
];
const MODEL_NAMES = MODELS.map((model) => model.modelName);
const TEAM_MAPPINGS = TEAM_DEFINITIONS.map((team, index) => ({
  name: team.name,
  id: `00000000-0000-4000-8000-00000000010${index}`,
  keyId: `00000000-0000-4000-8000-00000000020${index}`,
}));
const REVOKED_KEY = {
  teamName: "Platform",
  keyId: "00000000-0000-4000-8000-000000000250",
};
const ORG_ID = "00000000-0000-4000-8000-000000000001";

// Expected tuned ranges: [promptMin, promptMax, completionMin, completionMax].
const EXPECTED_TOKEN_RANGES = new Map([
  ["seed:rag-search", [18000, 42000, 900, 3600]],
  ["seed:code-review", [9000, 27000, 1200, 4500]],
  ["seed:deploy-summary", [6000, 18000, 600, 2400]],
  ["seed:search-ranking", [6000, 18000, 600, 2400]],
  ["seed:ticket-summary", [6000, 18000, 600, 2400]],
  ["seed:sql-assistant", [6000, 18000, 600, 2400]],
  ["seed:analytics-insights", [6000, 18000, 600, 2400]],
  ["seed:notebook-explain", [6000, 18000, 600, 2400]],
  ["seed:query-rewrite", [2400, 7500, 450, 1800]],
  ["seed:sdk-chat", [2400, 7500, 450, 1800]],
  ["seed:ticket-reply", [2400, 7500, 450, 1800]],
  ["seed:faq-lookup", [2400, 7500, 450, 1800]],
]);

function generate(overrides = {}) {
  return generateDemoSeedTraffic({
    days: DEFAULT_DAYS,
    now: NOW,
    seed: DEMO_SEED,
    models: MODELS,
    usdToInr: USD_TO_INR,
    orgId: ORG_ID,
    teams: TEAM_MAPPINGS,
    revokedKey: REVOKED_KEY,
    ...overrides,
  });
}

const generated = generate();
const pricingByModel = new Map(
  MODELS.map((model) => [model.modelName, model]),
);

function istShift(date) {
  return new Date(date.getTime() + 330 * 60 * 1000);
}

function costToMicros(costInr) {
  const [whole, fraction = ""] = String(costInr).split(".");
  return (
    BigInt(whole) * 1_000_000n +
    BigInt((fraction + "000000").slice(0, 6))
  );
}

describe("SD-01 demo seed generator", () => {
  it("is deterministic for the same seed, now, models, rate and team ids", () => {
    const second = generate();

    assert.deepEqual(second.rows, generated.rows);
    assert.deepEqual(second.teams, generated.teams);
    assert.deepEqual(second.revokedKey, generated.revokedKey);
    assert.equal(second.totalSpendMonthInr, generated.totalSpendMonthInr);
    assert.equal(second.rowCount, generated.rowCount);
    assert.ok(second.rowCount > 0);
  });

  it("produces roughly 30 days of rows (10,000-14,000) ending at now, sorted oldest first", () => {
    assert.equal(DEMO_ORG_NAME, "Acme Corp (demo)");
    assert.equal(generated.days, 30);
    assert.ok(
      generated.rowCount >= 10000 && generated.rowCount <= 14000,
      `rowCount was ${generated.rowCount}`,
    );
    assert.equal(generated.rows.length, generated.rowCount);

    const earliestAllowed = NOW.getTime() - 30 * DAY_MS;
    for (let index = 0; index < generated.rows.length; index += 1) {
      const time = generated.rows[index].createdAt.getTime();
      assert.ok(time >= earliestAllowed, "row is older than 30 days");
      assert.ok(time <= NOW.getTime(), "row is after now");
      if (index > 0) {
        assert.ok(time >= generated.rows[index - 1].createdAt.getTime());
      }
    }
  });

  it("stores model names exactly without a provider prefix and provider=groq separately", () => {
    let model120b = 0;

    for (const row of generated.rows) {
      assert.ok(
        MODEL_NAMES.includes(row.model),
        `unexpected model value "${row.model}"`,
      );
      assert.equal(row.model.startsWith("groq/"), false);
      assert.equal(row.model, row.model.replace(/^groq\//, ""));
      assert.equal(row.provider, "groq");
      if (row.model === "openai/gpt-oss-120b") {
        model120b += 1;
      }
    }

    const share120b = model120b / generated.rowCount;
    assert.ok(
      share120b >= 0.27 && share120b <= 0.33,
      `120b share was ${(share120b * 100).toFixed(2)}%`,
    );
  });

  it("marks every row with a seed: feature tag, active-key ownership (except 401s), user tag and a model", () => {
    const ownerByTeam = new Map(
      generated.teams.map((team) => [
        team.name,
        { id: team.id, keyId: team.keyId },
      ]),
    );
    const activeKeyIds = new Set(
      generated.teams.map((team) => team.keyId),
    );
    const declaredFeatures = new Set(
      TEAM_DEFINITIONS.flatMap((team) =>
        team.features.map((feature) => `${FEATURE_TAG_PREFIX}${feature.name}`),
      ),
    );
    const seenFeatures = new Set();
    const seenUsers = new Set();

    assert.ok(DEMO_USER_TAGS.length >= 12 && DEMO_USER_TAGS.length <= 20);
    assert.ok(
      DEMO_USER_TAGS.every((tag) => /^[a-z]+@acme\.example$/.test(tag)),
    );
    for (const team of TEAM_DEFINITIONS) {
      assert.ok(
        team.features.length >= 2 && team.features.length <= 3,
        `${team.name} must have 2-3 features`,
      );
    }

    for (const row of generated.rows) {
      assert.equal(row.orgId, ORG_ID);
      const owner = ownerByTeam.get(row.teamName);
      assert.ok(owner, `unknown team ${row.teamName}`);
      assert.equal(row.teamId, owner.id);
      if (row.status === 401) {
        assert.equal(row.keyId, REVOKED_KEY.keyId);
      } else {
        assert.equal(row.keyId, owner.keyId);
        assert.equal(activeKeyIds.has(row.keyId), true);
      }
      assert.ok(row.featureTag.startsWith(FEATURE_TAG_PREFIX));
      assert.ok(
        declaredFeatures.has(row.featureTag),
        `unexpected feature tag ${row.featureTag}`,
      );
      assert.ok(DEMO_USER_TAGS.includes(row.userTag));
      assert.ok(MODEL_NAMES.includes(row.model));
      assert.equal(row.provider, "groq");
      seenFeatures.add(row.featureTag);
      seenUsers.add(row.userTag);
    }

    assert.equal(seenFeatures.size, declaredFeatures.size);
    assert.ok(seenUsers.size >= 12 && seenUsers.size <= 20);
  });

  it("uses the tuned token ranges for every successful row", () => {
    const seenFeatureTags = new Set();

    for (const row of generated.rows) {
      if (row.status !== 200) {
        assert.equal(row.promptTokens, 0);
        assert.equal(row.completionTokens, 0);
        assert.equal(row.costInr, "0.000000");
        continue;
      }

      const range = EXPECTED_TOKEN_RANGES.get(row.featureTag);
      assert.ok(range, `missing expected range for ${row.featureTag}`);
      const [promptMin, promptMax, completionMin, completionMax] = range;
      assert.ok(
        row.promptTokens >= promptMin && row.promptTokens <= promptMax,
        `${row.featureTag} prompt ${row.promptTokens} outside ${promptMin}-${promptMax}`,
      );
      assert.ok(
        row.completionTokens >= completionMin &&
          row.completionTokens <= completionMax,
        `${row.featureTag} completion ${row.completionTokens} outside ${completionMin}-${completionMax}`,
      );
      assert.notEqual(row.costInr, "0.000000");
      seenFeatureTags.add(row.featureTag);
    }

    assert.equal(seenFeatureTags.size, EXPECTED_TOKEN_RANGES.size);
  });

  it("gives non-200 rows 0 tokens and 0 cost, and keeps ownership on every row", () => {
    let successRows = 0;
    let rejectedRows = 0;

    for (const row of generated.rows) {
      assert.ok(row.orgId && row.teamId && row.keyId);

      if (row.status === 200) {
        successRows += 1;
        assert.ok(row.promptTokens > 0);
        assert.ok(row.completionTokens > 0);
        assert.notEqual(row.costInr, "0.000000");
      } else {
        rejectedRows += 1;
        assert.ok([400, 401, 502, 503].includes(row.status));
        assert.equal(row.promptTokens, 0);
        assert.equal(row.completionTokens, 0);
        assert.equal(row.costInr, "0.000000");
      }
    }

    assert.ok(successRows > 0);
    assert.ok(rejectedRows > 0);
  });

  it("attributes every 401 row to the revoked Old CI key on Platform, dated after revoked_at", () => {
    const platform = generated.teams.find((team) => team.name === "Platform");
    const activeKeyIds = new Set(
      generated.teams.map((team) => team.keyId),
    );
    const revokedAtMs = NOW.getTime() - REVOKED_KEY_DAYS_AGO * DAY_MS;
    const revokedRows = generated.rows.filter((row) => row.status === 401);

    assert.equal(REVOKED_KEY_NAME, "seed: Old CI key");
    assert.equal(generated.revokedKey.name, "seed: Old CI key");
    assert.equal(generated.revokedKey.teamName, "Platform");
    assert.equal(generated.revokedKey.teamId, platform.id);
    assert.equal(generated.revokedKey.keyId, REVOKED_KEY.keyId);
    assert.equal(generated.revokedKey.revokedAt.getTime(), revokedAtMs);
    assert.ok(revokedRows.length > 0);
    assert.equal(generated.revokedKey.row401Count, revokedRows.length);

    for (const row of revokedRows) {
      assert.equal(row.keyId, REVOKED_KEY.keyId);
      assert.equal(row.teamId, platform.id);
      assert.equal(row.teamName, "Platform");
      assert.ok(
        row.createdAt.getTime() > revokedAtMs,
        "401 row was dated before or at revoked_at",
      );
      assert.equal(activeKeyIds.has(row.keyId), false);
    }

    for (const row of generated.rows) {
      if (row.status !== 401) {
        assert.notEqual(row.keyId, REVOKED_KEY.keyId);
        assert.equal(activeKeyIds.has(row.keyId), true);
      }
    }
  });

  it("keeps 401 rows after revoked_at and inside the generated window for short --days runs", () => {
    const short = generate({ days: 2 });
    const revokedAtMs = NOW.getTime() - REVOKED_KEY_DAYS_AGO * DAY_MS;
    const windowStart = NOW.getTime() - 2 * DAY_MS;
    const rows401 = short.rows.filter((row) => row.status === 401);

    assert.ok(rows401.length > 0);
    for (const row of rows401) {
      assert.ok(row.createdAt.getTime() > revokedAtMs);
      assert.ok(row.createdAt.getTime() >= windowStart);
      assert.ok(row.createdAt.getTime() <= NOW.getTime());
      assert.equal(row.keyId, REVOKED_KEY.keyId);
    }
  });

  it("has more weekday rows than weekend rows in IST", () => {
    const totalsByIstDay = new Map();

    for (const row of generated.rows) {
      const shifted = istShift(row.createdAt);
      const dayKey = shifted.toISOString().slice(0, 10);
      const entry = totalsByIstDay.get(dayKey) ?? {
        count: 0,
        weekend: false,
      };
      const weekday = shifted.getUTCDay();
      entry.count += 1;
      entry.weekend = weekday === 0 || weekday === 6;
      totalsByIstDay.set(dayKey, entry);
    }

    let weekdayRows = 0;
    let weekendRows = 0;
    let weekdayDays = 0;
    let weekendDays = 0;

    for (const entry of totalsByIstDay.values()) {
      if (entry.weekend) {
        weekendRows += entry.count;
        weekendDays += 1;
      } else {
        weekdayRows += entry.count;
        weekdayDays += 1;
      }
    }

    assert.ok(weekdayDays > 0 && weekendDays > 0);
    assert.ok(weekdayRows > weekendRows);
    assert.ok(weekdayRows / weekdayDays > weekendRows / weekendDays);
  });

  it("keeps the status mix roughly 95% 200 with a mix of 400/401/502/503", () => {
    const counts = new Map();
    for (const row of generated.rows) {
      counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
    }

    const ratio200 = (counts.get(200) ?? 0) / generated.rowCount;
    assert.ok(ratio200 > 0.93 && ratio200 < 0.97, `200 ratio was ${ratio200}`);
    for (const status of [400, 401, 502, 503]) {
      assert.ok((counts.get(status) ?? 0) > 0, `missing status ${status}`);
    }
    const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
    assert.equal(total, generated.rowCount);
  });

  it("reuses the existing cost function with real model prices and USD_TO_INR", () => {
    for (const row of generated.rows) {
      if (row.status !== 200) {
        assert.equal(row.costInr, "0.000000");
        continue;
      }

      const model = pricingByModel.get(row.model);
      assert.ok(model, `missing pricing for ${row.model}`);
      const result = calculateCostInr(
        {
          inputUsdPerM: model.inputUsdPerM,
          outputUsdPerM: model.outputUsdPerM,
        },
        {
          promptTokens: row.promptTokens,
          completionTokens: row.completionTokens,
        },
        USD_TO_INR,
      );

      assert.equal(result.reason, undefined);
      assert.equal(row.costInr, result.costInr);
      assert.match(row.costInr, /^\d+\.\d{6}$/);
    }
  });

  it("uses realistic positive latencies with higher latency for the 120b model", () => {
    const latenciesByModel = new Map();

    for (const row of generated.rows) {
      assert.ok(Number.isInteger(row.latencyMs) && row.latencyMs > 0);
      if (row.status !== 200) {
        continue;
      }
      const list = latenciesByModel.get(row.model) ?? [];
      list.push(row.latencyMs);
      latenciesByModel.set(row.model, list);
    }

    const average = (values) =>
      values.reduce((sum, value) => sum + value, 0) / values.length;
    const average20b = average(latenciesByModel.get("openai/gpt-oss-20b"));
    const average120b = average(
      latenciesByModel.get("openai/gpt-oss-120b"),
    );

    assert.ok(
      average120b > average20b,
      `expected 120b latency (${average120b}) > 20b (${average20b})`,
    );
  });

  it("clusters traffic in IST business hours", () => {
    let businessHours = 0;
    let otherHours = 0;

    for (const row of generated.rows) {
      const hour = istShift(row.createdAt).getUTCHours();
      if (hour >= 9 && hour <= 18) {
        businessHours += 1;
      } else {
        otherHours += 1;
      }
    }

    assert.ok(
      businessHours > otherHours,
      `expected 9-18 IST rows (${businessHours}) > other rows (${otherHours})`,
    );
  });

  it("lands month-to-date spend in INR 1,500-2,500 and calibrates budgets to nearest 50", () => {
    const monthStart = Date.UTC(2026, 11, 1) - 330 * 60 * 1000;
    const spendByTeam = new Map(
      generated.teams.map((team) => [team.name, 0n]),
    );

    for (const row of generated.rows) {
      const time = row.createdAt.getTime();
      if (time < monthStart || time > NOW.getTime()) {
        continue;
      }
      spendByTeam.set(
        row.teamName,
        spendByTeam.get(row.teamName) + costToMicros(row.costInr),
      );
    }

    const byName = new Map(
      generated.teams.map((team) => [team.name, team]),
    );

    for (const team of generated.teams) {
      assert.equal(
        team.spendMonthInr,
        microsToDecimal6(spendByTeam.get(team.name)),
      );
      assert.match(team.monthlyBudgetInr, /^\d+\.00$/);
      const budget = Number(team.monthlyBudgetInr);
      assert.ok(budget >= 100, `${team.name} budget below minimum`);
      assert.equal(budget % 50, 0, `${team.name} budget not a multiple of 50`);
      const recomputedRatio = Number(
        (
          (Number(team.spendMonthInr) / Number(team.monthlyBudgetInr)) *
          100
        ).toFixed(2),
      );
      assert.equal(team.budgetRatioPercent, recomputedRatio);
    }

    const totalSpend = Number(generated.totalSpendMonthInr);
    assert.ok(
      totalSpend >= 1500 && totalSpend <= 2500,
      `month-to-date spend was INR ${totalSpend}`,
    );

    const platform = byName.get("Platform");
    const search = byName.get("Search");
    const support = byName.get("Support Bot");
    const dataScience = byName.get("Data Science");

    assert.ok(
      platform.budgetRatioPercent >= 105 &&
        platform.budgetRatioPercent <= 115,
      `Platform ratio ${platform.budgetRatioPercent}`,
    );
    assert.ok(
      search.budgetRatioPercent >= 80 && search.budgetRatioPercent <= 90,
      `Search ratio ${search.budgetRatioPercent}`,
    );
    assert.ok(
      support.budgetRatioPercent >= 30 && support.budgetRatioPercent <= 60,
      `Support Bot ratio ${support.budgetRatioPercent}`,
    );
    assert.ok(
      dataScience.budgetRatioPercent >= 30 &&
        dataScience.budgetRatioPercent <= 60,
      `Data Science ratio ${dataScience.budgetRatioPercent}`,
    );
  });

  it("rejects missing required models, invalid USD_TO_INR, missing team mappings and missing revoked key", () => {
    assert.throws(
      () =>
        generate({
          models: MODELS.filter(
            (model) => model.modelName !== "openai/gpt-oss-120b",
          ),
        }),
      /Required model pricing row is missing/,
    );
    assert.throws(() => generate({ usdToInr: "" }), /USD_TO_INR/);
    assert.throws(() => generate({ usdToInr: "abc" }), /USD_TO_INR/);
    assert.throws(
      () => generate({ teams: TEAM_MAPPINGS.slice(0, 3) }),
      /requires an id and keyId/,
    );
    assert.throws(
      () => generate({ revokedKey: undefined }),
      /revokedKey\.keyId/,
    );
    assert.throws(() => generate({ days: 0 }), /positive integer/);
  });
});
