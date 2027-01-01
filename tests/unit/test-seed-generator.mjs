import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CATALOGUE_MODELS,
  DEFAULT_DAYS,
  DEMO_ORGS,
  FEATURE_TAG_PREFIX,
  REVOKED_KEY_DAYS_AGO,
  REVOKED_KEY_NAME,
  TOKEN_RANGES,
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
    inputUsdPerM: "0.170000",
    outputUsdPerM: "0.360000",
  },
  {
    provider: "groq",
    modelName: "openai/gpt-oss-120b",
    inputUsdPerM: "0.330000",
    outputUsdPerM: "0.710000",
  },
  {
    provider: "groq",
    modelName: "qwen/qwen3.8-27b",
    inputUsdPerM: "0.800000",
    outputUsdPerM: "4.000000",
  },
  {
    provider: "gemini",
    modelName: "gemini-3-flash-preview",
    inputUsdPerM: "0.500000",
    outputUsdPerM: "3.000000",
  },
  {
    provider: "gemini",
    modelName: "gemini-3.1-flash-lite",
    inputUsdPerM: "0.250000",
    outputUsdPerM: "1.500000",
  },
  {
    provider: "gemini",
    modelName: "gemini-3.5-flash-lite",
    inputUsdPerM: "0.300000",
    outputUsdPerM: "2.500000",
  },
  {
    provider: "gemini",
    modelName: "gemini-3.6-flash",
    inputUsdPerM: "1.500000",
    outputUsdPerM: "7.500000",
  },
  {
    provider: "gemini",
    modelName: "gemini-4-hydrogen",
    inputUsdPerM: "1.500000",
    outputUsdPerM: "7.500000",
  },
  {
    provider: "gemini",
    modelName: "gemini-helium",
    inputUsdPerM: "1.500000",
    outputUsdPerM: "7.500000",
  },
];
const MODEL_BY_KEY = new Map(
  MODELS.map((model) => [`${model.provider}/${model.modelName}`, model]),
);
const CATALOGUE_KEYS = new Set(CATALOGUE_MODELS.map((model) => model.key));

const ACME_EXPECTED_FEATURE_RANGES = new Map([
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

const EXPECTED_VOLUME_BANDS = new Map([
  ["acme", [10000, 14000]],
  ["nimbus", [5200, 6800]],
  ["kirana", [7000, 9000]],
  ["orbit", [4300, 5700]],
]);

function mappingFor(org, orgIndex) {
  const prefix = (orgIndex + 1) * 1000;
  return {
    orgId: `00000000-0000-4000-8000-${String(prefix + 1).padStart(12, "0")}`,
    teams: org.teams.map((team, teamIndex) => ({
      name: team.name,
      id: `00000000-0000-4000-8000-${String(prefix + 100 + teamIndex).padStart(12, "0")}`,
      keyId: `00000000-0000-4000-8000-${String(prefix + 200 + teamIndex).padStart(12, "0")}`,
    })),
    revokedKey: {
      teamName: org.revokedKeyTeam,
      keyId: `00000000-0000-4000-8000-${String(prefix + 250).padStart(12, "0")}`,
    },
  };
}

function generateOrg(orgIndexOrKey, overrides = {}) {
  const orgIndex =
    typeof orgIndexOrKey === "number"
      ? orgIndexOrKey
      : DEMO_ORGS.findIndex((candidate) => candidate.key === orgIndexOrKey);
  const org = DEMO_ORGS[orgIndex];
  assert.ok(org, `unknown org ${orgIndexOrKey}`);
  const mapping = mappingFor(org, orgIndex);
  return {
    org,
    mapping,
    result: generateDemoSeedTraffic({
      org,
      days: DEFAULT_DAYS,
      now: NOW,
      models: MODELS,
      usdToInr: USD_TO_INR,
      orgId: mapping.orgId,
      teams: mapping.teams,
      revokedKey: mapping.revokedKey,
      ...overrides,
    }),
  };
}

const GENERATED = DEMO_ORGS.map((_, index) => generateOrg(index));
const GENERATED_BY_KEY = new Map(
  GENERATED.map((entry) => [entry.org.key, entry]),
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

function featureDefinitions(org) {
  return new Map(
    org.teams.flatMap((team) =>
      team.features.map((feature) => [
        `${FEATURE_TAG_PREFIX}${feature.name}`,
        { teamName: team.name, ...feature },
      ]),
    ),
  );
}

describe("SD-01 multi-org demo seed generator", () => {
  it("defines four demo orgs with exact names, 3-4 teams, 2-3 features each and 8-15 user tags on their own domain", () => {
    assert.deepEqual(
      DEMO_ORGS.map((org) => org.name),
      [
        "Acme Corp (demo)",
        "Nimbus Health (demo)",
        "Kirana Retail (demo)",
        "Orbit Fintech (demo)",
      ],
    );
    assert.deepEqual(
      DEMO_ORGS.map((org) => org.teams.length),
      [4, 3, 3, 4],
    );

    const domains = new Set();
    for (const org of DEMO_ORGS) {
      assert.ok(
        org.userTags.length >= 8 && org.userTags.length <= 15,
        `${org.name} has ${org.userTags.length} user tags`,
      );
      for (const tag of org.userTags) {
        assert.match(tag, new RegExp(`^[a-z]+@${org.userDomain.replace(".", "\\.")}$`));
      }
      domains.add(org.userDomain);
      for (const team of org.teams) {
        assert.ok(
          team.features.length >= 2 && team.features.length <= 3,
          `${org.name}/${team.name} has ${team.features.length} features`,
        );
      }
    }
    assert.equal(domains.size, 4);
  });

  it("is deterministic per org for the same seed, now, models, rate and ids", () => {
    for (let index = 0; index < DEMO_ORGS.length; index += 1) {
      const second = generateOrg(index);
      const first = GENERATED[index];
      assert.deepEqual(second.result.rows, first.result.rows);
      assert.deepEqual(second.result.teams, first.result.teams);
      assert.deepEqual(second.result.revokedKey, first.result.revokedKey);
      assert.equal(
        second.result.totalSpendMonthInr,
        first.result.totalSpendMonthInr,
      );
      assert.equal(second.result.rowCount, first.result.rowCount);
      assert.ok(second.result.rowCount > 0);
    }
  });

  it("produces the target volumes (Acme ~12.5k, Nimbus ~6k, Kirana ~8k, Orbit ~5k) over 30 days ending at now", () => {
    for (const { org, result } of GENERATED) {
      const [min, max] = EXPECTED_VOLUME_BANDS.get(org.key);
      assert.equal(result.orgName, org.name);
      assert.equal(result.days, 30);
      assert.ok(
        result.rowCount >= min && result.rowCount <= max,
        `${org.name} rowCount ${result.rowCount} outside ${min}-${max}`,
      );
      assert.equal(result.rows.length, result.rowCount);

      const earliestAllowed = NOW.getTime() - 30 * DAY_MS;
      for (let index = 0; index < result.rows.length; index += 1) {
        const time = result.rows[index].createdAt.getTime();
        assert.ok(time >= earliestAllowed, "row is older than 30 days");
        assert.ok(time <= NOW.getTime(), "row is after now");
        if (index > 0) {
          assert.ok(time >= result.rows[index - 1].createdAt.getTime());
        }
      }
    }
  });

  it("uses at least 5 models and both providers per org, and all 9 catalogue models across the four orgs", () => {
    const overall = new Map();

    for (const { org, result } of GENERATED) {
      const modelKeys = new Set();
      const providers = new Set();
      for (const row of result.rows) {
        const key = `${row.provider}/${row.model}`;
        assert.ok(CATALOGUE_KEYS.has(key), `unexpected model ${key}`);
        const expectedProvider = key.slice(0, key.indexOf("/"));
        assert.equal(row.provider, expectedProvider);
        assert.equal(
          row.model,
          MODEL_BY_KEY.get(key).modelName,
          "model must be stored as the bare name",
        );
        assert.equal(row.model.startsWith(`${row.provider}/`), false);
        modelKeys.add(key);
        providers.add(row.provider);
        overall.set(key, (overall.get(key) ?? 0) + 1);
      }

      assert.ok(
        modelKeys.size >= 5,
        `${org.name} uses only ${modelKeys.size} models`,
      );
      assert.deepEqual([...providers].sort(), ["gemini", "groq"]);
    }

    assert.equal(overall.size, 9);
    assert.deepEqual(
      [...overall.keys()].sort(),
      [...CATALOGUE_KEYS].sort(),
    );
    for (const count of overall.values()) {
      assert.ok(count > 0);
    }
  });

  it("weights each org profile realistically (Acme mixed, Nimbus Gemini-heavy, Kirana cheapest models, Orbit premium-heavy)", () => {
    const rowsOf = (key) => GENERATED_BY_KEY.get(key).result.rows;
    const countModel = (rows, key) =>
      rows.filter((row) => row.modelKey === key).length;

    // Acme: mixed - Groq for chat + Gemini Flash for RAG/search.
    const acmeRows = rowsOf("acme");
    const acmeGemini = acmeRows.filter((row) => row.provider === "gemini");
    assert.ok(acmeGemini.length > 0);
    for (const row of acmeGemini) {
      assert.ok(
        ["gemini-3-flash-preview", "gemini-3.6-flash", "gemini-3.1-flash-lite"].includes(
          row.model,
        ),
      );
    }
    const acmeRag = acmeRows.filter(
      (row) => row.featureTag === "seed:rag-search",
    );
    assert.ok(
      acmeRag.every((row) =>
        ["gemini-3-flash-preview", "gemini-3.6-flash"].includes(row.model),
      ),
    );
    assert.ok(
      acmeRag.filter((row) => row.model === "gemini-3-flash-preview").length >
        acmeRag.filter((row) => row.model === "gemini-3.6-flash").length,
    );

    // Nimbus: Gemini-heavy, long-context summaries use Gemini Flash models.
    const nimbus = GENERATED_BY_KEY.get("nimbus").result;
    const nimbusGeminiShare =
      nimbus.rows.filter((row) => row.provider === "gemini").length /
      nimbus.rowCount;
    assert.ok(nimbusGeminiShare > 0.8, `Nimbus Gemini share ${nimbusGeminiShare}`);
    for (const modelName of [
      "gemini-3-flash-preview",
      "gemini-3.1-flash-lite",
      "gemini-3.5-flash-lite",
      "gemini-3.6-flash",
    ]) {
      assert.ok(
        countModel(nimbus.rows, `gemini/${modelName}`) > 0,
        `Nimbus missing ${modelName}`,
      );
    }

    // Kirana: high volume on the cheapest models.
    const kirana = GENERATED_BY_KEY.get("kirana").result;
    const cheapestKeys = [
      "groq/openai/gpt-oss-20b",
      "gemini/gemini-3.1-flash-lite",
      "gemini/gemini-3.5-flash-lite",
    ];
    const cheapestShare =
      kirana.rows.filter((row) => cheapestKeys.includes(row.modelKey))
        .length / kirana.rowCount;
    assert.ok(
      cheapestShare > 0.75,
      `Kirana cheapest-model share was ${(cheapestShare * 100).toFixed(2)}%`,
    );
    for (const key of cheapestKeys) {
      assert.ok(countModel(kirana.rows, key) > 0, `Kirana missing ${key}`);
    }

    // Orbit: hydrogen/helium for risk/compliance, qwen for engineering, cheap for support.
    const orbit = GENERATED_BY_KEY.get("orbit").result;
    for (const feature of [
      "seed:fraud-scoring",
      "seed:risk-summary",
      "seed:aml-review",
      "seed:regulatory-summary",
    ]) {
      const featureRows = orbit.rows.filter(
        (row) => row.featureTag === feature,
      );
      assert.ok(featureRows.length > 0);
      for (const row of featureRows) {
        assert.ok(
          ["gemini-4-hydrogen", "gemini-helium"].includes(row.model),
          `${feature} used ${row.model}`,
        );
      }
    }
    for (const feature of ["seed:code-review", "seed:incident-summary"]) {
      const featureRows = orbit.rows.filter(
        (row) => row.featureTag === feature,
      );
      assert.ok(featureRows.length > 0);
      for (const row of featureRows) {
        assert.ok(
          ["qwen/qwen3.8-27b", "openai/gpt-oss-120b"].includes(row.model),
          `${feature} used ${row.model}`,
        );
      }
    }
    const orbitSupportModels = new Set(
      orbit.rows
        .filter((row) => row.teamName === "Support")
        .map((row) => row.modelKey),
    );
    for (const premium of [
      "gemini/gemini-4-hydrogen",
      "gemini/gemini-helium",
      "groq/qwen/qwen3.8-27b",
    ]) {
      assert.equal(orbitSupportModels.has(premium), false);
    }

    // Premium models (hydrogen, helium, qwen) appear only in Orbit.
    for (const { org, result } of GENERATED) {
      if (org.key === "orbit") {
        continue;
      }
      for (const row of result.rows) {
        assert.equal(
          ["gemini-4-hydrogen", "gemini-helium", "qwen/qwen3.8-27b"].includes(
            row.model,
          ),
          false,
          `${org.name} unexpectedly used premium model ${row.model}`,
        );
      }
    }
  });

  it("stores provider and model separately and makes Gemini completion tokens include thinking tokens", () => {
    for (const { org, result } of GENERATED) {
      let geminiRows = 0;
      let groqRows = 0;

      for (const row of result.rows) {
        assert.equal(row.model.startsWith("gemini/"), false);
        assert.equal(row.model.startsWith("groq/"), false);

        if (row.status !== 200) {
          assert.equal(row.visibleCompletionTokens, 0);
          assert.equal(row.thinkingTokens, 0);
          assert.equal(row.completionTokens, 0);
          continue;
        }

        assert.ok(row.visibleCompletionTokens > 0);
        if (row.provider === "gemini") {
          geminiRows += 1;
          assert.ok(
            row.thinkingTokens > 0,
            `${org.name} Gemini row missing thinking tokens`,
          );
          assert.equal(
            row.completionTokens,
            row.visibleCompletionTokens + row.thinkingTokens,
          );
          assert.ok(row.completionTokens > row.visibleCompletionTokens);
        } else {
          groqRows += 1;
          assert.equal(row.provider, "groq");
          assert.equal(row.thinkingTokens, 0);
          assert.equal(row.completionTokens, row.visibleCompletionTokens);
        }
      }

      assert.ok(geminiRows > 0 && groqRows > 0);
    }
  });

  it("marks every row with a seed: feature tag, team ownership, active-key ownership (except 401s) and org user tags", () => {
    for (const { org, result } of GENERATED) {
      const ownerByTeam = new Map(
        result.teams.map((team) => [
          team.name,
          { id: team.id, keyId: team.keyId },
        ]),
      );
      const activeKeyIds = new Set(result.teams.map((team) => team.keyId));
      const declaredFeatures = featureDefinitions(org);
      const seenFeatures = new Set();
      const seenUsers = new Set();

      for (const row of result.rows) {
        assert.equal(row.orgId, result.orgId);
        const owner = ownerByTeam.get(row.teamName);
        assert.ok(owner, `unknown team ${row.teamName}`);
        assert.equal(row.teamId, owner.id);
        if (row.status === 401) {
          assert.equal(row.keyId, result.revokedKey.keyId);
        } else {
          assert.equal(row.keyId, owner.keyId);
          assert.equal(activeKeyIds.has(row.keyId), true);
        }
        assert.ok(row.featureTag.startsWith(FEATURE_TAG_PREFIX));
        assert.ok(
          declaredFeatures.has(row.featureTag),
          `unexpected feature tag ${row.featureTag}`,
        );
        assert.ok(org.userTags.includes(row.userTag));
        assert.ok(row.userTag.endsWith(`@${org.userDomain}`));
        seenFeatures.add(row.featureTag);
        seenUsers.add(row.userTag);
      }

      assert.equal(seenFeatures.size, declaredFeatures.size);
      assert.equal(seenUsers.size, org.userTags.length);
    }
  });

  it("uses the token ranges for every org and successful row, with 0 tokens and 0 cost on non-200s", () => {
    for (const { org, result } of GENERATED) {
      const features = featureDefinitions(org);
      const seenFeatureTags = new Set();

      for (const row of result.rows) {
        if (row.status !== 200) {
          assert.equal(row.promptTokens, 0);
          assert.equal(row.completionTokens, 0);
          assert.equal(row.costInr, "0.000000");
          continue;
        }

        const definition = features.get(row.featureTag);
        assert.ok(definition, `missing feature definition for ${row.featureTag}`);
        const range = TOKEN_RANGES[definition.tokenRange];
        assert.ok(range);
        const [promptMin, promptMax] = range.prompt;
        const [completionMin, completionMax] = range.completion;
        assert.ok(
          row.promptTokens >= promptMin && row.promptTokens <= promptMax,
          `${row.featureTag} prompt ${row.promptTokens} outside ${promptMin}-${promptMax}`,
        );
        assert.ok(
          row.visibleCompletionTokens >= completionMin &&
            row.visibleCompletionTokens <= completionMax,
          `${row.featureTag} visible completion ${row.visibleCompletionTokens} outside ${completionMin}-${completionMax}`,
        );
        assert.notEqual(row.costInr, "0.000000");
        seenFeatureTags.add(row.featureTag);

        if (org.key === "acme") {
          const explicit = ACME_EXPECTED_FEATURE_RANGES.get(row.featureTag);
          assert.ok(explicit, `missing Acme range for ${row.featureTag}`);
        }
      }

      assert.equal(seenFeatureTags.size, features.size);
    }

    // Explicit Acme ranges stay the tuned ones from the single-org seed.
    for (const [tag, [promptMin, promptMax, completionMin, completionMax]] of ACME_EXPECTED_FEATURE_RANGES) {
      const rows = GENERATED_BY_KEY.get("acme").result.rows.filter(
        (row) => row.featureTag === tag && row.status === 200,
      );
      assert.ok(rows.length > 0, `${tag} has no successful rows`);
      for (const row of rows) {
        assert.ok(row.promptTokens >= promptMin && row.promptTokens <= promptMax);
        assert.ok(
          row.visibleCompletionTokens >= completionMin &&
            row.visibleCompletionTokens <= completionMax,
        );
      }
    }
  });

  it("gives non-200 rows 0 tokens and 0 cost, and keeps ownership on every row", () => {
    for (const { result } of GENERATED) {
      let successRows = 0;
      let rejectedRows = 0;

      for (const row of result.rows) {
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
    }
  });

  it("attributes every 401 row per org to that org's revoked Old CI key, dated after revoked_at", () => {
    for (const { org, result, mapping } of GENERATED) {
      const revokedTeam = result.teams.find(
        (team) => team.name === org.revokedKeyTeam,
      );
      assert.ok(revokedTeam, `${org.name} missing revoked team`);
      const activeKeyIds = new Set(result.teams.map((team) => team.keyId));
      const revokedAtMs = NOW.getTime() - REVOKED_KEY_DAYS_AGO * DAY_MS;
      const revokedRows = result.rows.filter((row) => row.status === 401);

      assert.equal(REVOKED_KEY_NAME, "seed: Old CI key");
      assert.equal(result.revokedKey.name, "seed: Old CI key");
      assert.equal(result.revokedKey.teamName, org.revokedKeyTeam);
      assert.equal(result.revokedKey.teamId, revokedTeam.id);
      assert.equal(result.revokedKey.keyId, mapping.revokedKey.keyId);
      assert.equal(result.revokedKey.revokedAt.getTime(), revokedAtMs);
      assert.ok(revokedRows.length > 0, `${org.name} has no 401 rows`);
      assert.equal(result.revokedKey.row401Count, revokedRows.length);
      assert.equal(activeKeyIds.has(result.revokedKey.keyId), false);

      for (const row of revokedRows) {
        assert.equal(row.keyId, result.revokedKey.keyId);
        assert.equal(row.teamId, revokedTeam.id);
        assert.equal(row.teamName, org.revokedKeyTeam);
        assert.ok(
          row.createdAt.getTime() > revokedAtMs,
          `${org.name} 401 row was dated before or at revoked_at`,
        );
      }

      for (const row of result.rows) {
        if (row.status !== 401) {
          assert.notEqual(row.keyId, result.revokedKey.keyId);
          assert.equal(activeKeyIds.has(row.keyId), true);
        }
      }
    }
  });

  it("keeps 401 rows after revoked_at and inside the generated window for short --days runs", () => {
    for (let index = 0; index < DEMO_ORGS.length; index += 1) {
      const { org, result } = generateOrg(index, { days: 2 });
      const revokedAtMs = NOW.getTime() - REVOKED_KEY_DAYS_AGO * DAY_MS;
      const windowStart = NOW.getTime() - 2 * DAY_MS;
      const rows401 = result.rows.filter((row) => row.status === 401);

      assert.ok(rows401.length > 0, `${org.name} has no 401 rows in 2 days`);
      for (const row of rows401) {
        assert.ok(row.createdAt.getTime() > revokedAtMs);
        assert.ok(row.createdAt.getTime() >= windowStart);
        assert.ok(row.createdAt.getTime() <= NOW.getTime());
        assert.equal(row.keyId, result.revokedKey.keyId);
      }
    }
  });

  it("has more weekday rows than weekend rows and IST business-hour peaks for every org", () => {
    for (const { org, result } of GENERATED) {
      const totalsByIstDay = new Map();
      let businessHours = 0;
      let otherHours = 0;

      for (const row of result.rows) {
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

        const hour = shifted.getUTCHours();
        if (hour >= 9 && hour <= 18) {
          businessHours += 1;
        } else {
          otherHours += 1;
        }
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

      assert.ok(
        weekdayDays > 0 && weekendDays > 0,
        `${org.name} missing weekday/weekend days`,
      );
      assert.ok(weekdayRows > weekendRows, `${org.name} weekend too busy`);
      assert.ok(
        weekdayRows / weekdayDays > weekendRows / weekendDays,
        `${org.name} weekday average not above weekend average`,
      );
      assert.ok(
        businessHours > otherHours,
        `${org.name} 9-18 IST rows (${businessHours}) <= other rows (${otherHours})`,
      );
    }
  });

  it("keeps the status mix roughly 95% 200 with a mix of 400/401/502/503 for every org", () => {
    for (const { org, result } of GENERATED) {
      const counts = new Map();
      for (const row of result.rows) {
        counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
      }

      const ratio200 = (counts.get(200) ?? 0) / result.rowCount;
      assert.ok(
        ratio200 > 0.93 && ratio200 < 0.97,
        `${org.name} 200 ratio was ${ratio200}`,
      );
      for (const status of [400, 401, 502, 503]) {
        assert.ok((counts.get(status) ?? 0) > 0, `${org.name} missing status ${status}`);
      }
      const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
      assert.equal(total, result.rowCount);
    }
  });

  it("reuses the existing cost function with current model prices and USD_TO_INR, including Gemini thinking tokens", () => {
    for (const { result } of GENERATED) {
      for (const row of result.rows) {
        if (row.status !== 200) {
          assert.equal(row.costInr, "0.000000");
          continue;
        }

        const model = MODEL_BY_KEY.get(`${row.provider}/${row.model}`);
        assert.ok(model, `missing pricing for ${row.provider}/${row.model}`);
        const resultCost = calculateCostInr(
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

        assert.equal(resultCost.reason, undefined);
        assert.equal(row.costInr, resultCost.costInr);
        assert.match(row.costInr, /^\d+\.\d{6}$/);
      }
    }
  });

  it("uses realistic positive latencies with higher average latency for premium models in Orbit", () => {
    for (const { result } of GENERATED) {
      for (const row of result.rows) {
        assert.ok(Number.isInteger(row.latencyMs) && row.latencyMs > 0);
      }
    }

    const orbit = GENERATED_BY_KEY.get("orbit").result;
    const averageLatency = (predicate) => {
      const values = orbit.rows
        .filter((row) => row.status === 200 && predicate(row))
        .map((row) => row.latencyMs);
      return values.reduce((sum, value) => sum + value, 0) / values.length;
    };
    const premium = averageLatency((row) =>
      ["gemini-4-hydrogen", "gemini-helium"].includes(row.model),
    );
    const cheap = averageLatency(
      (row) =>
        row.model === "openai/gpt-oss-20b" ||
        row.model === "gemini-3.1-flash-lite",
    );
    assert.ok(
      premium > cheap,
      `expected premium latency (${premium}) > cheap (${cheap})`,
    );
  });

  it("calibrates budgets per org from IST month-to-date spend: one ~110%, one ~85%, rest 30-60%, with step rounding", () => {
    const monthStart = Date.UTC(2026, 11, 1) - 330 * 60 * 1000;

    for (const { org, result } of GENERATED) {
      const spendByTeam = new Map(
        result.teams.map((team) => [team.name, 0n]),
      );

      for (const row of result.rows) {
        const time = row.createdAt.getTime();
        if (time < monthStart || time > NOW.getTime()) {
          continue;
        }
        spendByTeam.set(
          row.teamName,
          spendByTeam.get(row.teamName) + costToMicros(row.costInr),
        );
      }

      let totalSpendMicros = 0n;
      for (const team of result.teams) {
        const spendMicros = spendByTeam.get(team.name);
        totalSpendMicros += spendMicros;
        assert.equal(
          team.spendMonthInr,
          microsToDecimal6(spendMicros),
          `${org.name}/${team.name} spend mismatch`,
        );
        assert.match(team.monthlyBudgetInr, /^\d+\.00$/);
        const budget = Number(team.monthlyBudgetInr);
        assert.ok(budget >= 100, `${org.name}/${team.name} budget below minimum`);
        if (budget < 5000) {
          assert.equal(
            budget % 50,
            0,
            `${org.name}/${team.name} under-5000 budget ${budget} not a multiple of 50`,
          );
        } else {
          assert.equal(
            budget % 500,
            0,
            `${org.name}/${team.name} >=5000 budget ${budget} not a multiple of 500`,
          );
        }
        const recomputedRatio = Number(
          (
            (Number(team.spendMonthInr) / budget) *
            100
          ).toFixed(2),
        );
        assert.equal(team.budgetRatioPercent, recomputedRatio);
      }
      assert.equal(
        result.totalSpendMonthInr,
        microsToDecimal6(totalSpendMicros),
      );

      const teamsByTarget = new Map(
        result.teams.map((team) => [team.targetBudgetRatio, team]),
      );
      const over = teamsByTarget.get(1.1);
      const near = teamsByTarget.get(0.85);
      assert.ok(over && near);
      assert.ok(
        over.budgetRatioPercent >= 104 && over.budgetRatioPercent <= 116,
        `${org.name} over team ratio ${over.budgetRatioPercent}`,
      );
      assert.ok(over.budgetRatioPercent > 100);
      assert.ok(
        near.budgetRatioPercent >= 80 && near.budgetRatioPercent <= 90,
        `${org.name} near team ratio ${near.budgetRatioPercent}`,
      );
      for (const team of result.teams) {
        if (team === over || team === near) {
          continue;
        }
        assert.ok(
          team.budgetRatioPercent >= 30 && team.budgetRatioPercent <= 60,
          `${org.name}/${team.name} lower-band ratio ${team.budgetRatioPercent}`,
        );
      }
    }
  });

  it("rejects missing required models, unconfigured org models, invalid USD_TO_INR, missing team mappings and missing revoked key", () => {
    for (const missingModel of [
      "openai/gpt-oss-120b",
      "qwen/qwen3.8-27b",
      "gemini-4-hydrogen",
    ]) {
      assert.throws(
        () =>
          generateOrg(0, {
            models: MODELS.filter(
              (model) => model.modelName !== missingModel,
            ),
          }),
        /Required model pricing row is missing/,
      );
    }
    assert.throws(() => generateOrg(0, { usdToInr: "" }), /USD_TO_INR/);
    assert.throws(() => generateOrg(0, { usdToInr: "abc" }), /USD_TO_INR/);
    assert.throws(
      () =>
        generateOrg(0, {
          teams: mappingFor(DEMO_ORGS[0], 0).teams.slice(0, 3),
        }),
      /requires an id and keyId/,
    );
    assert.throws(
      () => generateOrg(0, { revokedKey: undefined }),
      /revokedKey\.keyId/,
    );
    assert.throws(() => generateOrg(0, { days: 0 }), /positive integer/);
  });
});
