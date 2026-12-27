/**
 * Pure deterministic generator for the SD-01 demo seed.
 *
 * Given the same seed, day count, "now" instant, model pricing, USD_TO_INR
 * rate and team/key ids, this module always produces the same rows and
 * calibrated budgets. It performs no I/O: `scripts/seed-demo.mjs` owns the
 * database writes and `--clean` deletes.
 */

import { calculateCostInr, parseUsdToInr } from "../../src/lib/gateway/cost.ts";

export const DEMO_ORG_NAME = "Acme Corp (demo)";
export const DEMO_SEED = "sd-01-acme-demo-v1";
export const DEFAULT_DAYS = 30;

export const FEATURE_TAG_PREFIX = "seed:";
export const FEATURE_TAG_PATTERN = "seed:%";

export const REVOKED_KEY_NAME = "seed: Old CI key";
export const REVOKED_KEY_TEAM = "Platform";
export const REVOKED_KEY_DAYS_AGO = 10;

export const REQUIRED_MODELS = [
  {
    key: "groq/openai/gpt-oss-20b",
    provider: "groq",
    modelName: "openai/gpt-oss-20b",
  },
  {
    key: "groq/openai/gpt-oss-120b",
    provider: "groq",
    modelName: "openai/gpt-oss-120b",
  },
];

export const DEMO_USER_TAGS = [
  "priya@acme.example",
  "arjun@acme.example",
  "neha@acme.example",
  "rohan@acme.example",
  "kavya@acme.example",
  "vikram@acme.example",
  "ananya@acme.example",
  "siddharth@acme.example",
  "meera@acme.example",
  "aditya@acme.example",
  "sneha@acme.example",
  "karthik@acme.example",
  "divya@acme.example",
  "nikhil@acme.example",
  "isha@acme.example",
];

// Token ranges by feature type. These are 3x the first-pass real-world ranges
// (RAG 6k-14k, code review 3k-9k, summaries 2k-6k, chat 800-2.5k) because the
// first pass landed well below the required INR 1,500-2,500 monthly spend
// target at 10k-14k rows. Model prices were not changed.
export const TOKEN_RANGES = {
  rag: {
    prompt: [18000, 42000],
    completion: [900, 3600],
  },
  codeReview: {
    prompt: [9000, 27000],
    completion: [1200, 4500],
  },
  summary: {
    prompt: [6000, 18000],
    completion: [600, 2400],
  },
  chat: {
    prompt: [2400, 7500],
    completion: [450, 1800],
  },
};

// Four teams with 3 features each. `targetBudgetRatio` is the desired monthly
// spend / budget ratio used after rows are generated: one team over budget
// (~110%), one near the limit (~85%), two comfortably below (30-60%).
// `gpt-oss-120b` is used for heavier features and carries ~30% of traffic.
export const TEAM_DEFINITIONS = [
  {
    name: "Platform",
    weight: 0.34,
    targetBudgetRatio: 1.1,
    features: [
      {
        name: "code-review",
        weight: 0.45,
        modelKey: "groq/openai/gpt-oss-120b",
        tokenRange: "codeReview",
      },
      {
        name: "deploy-summary",
        weight: 0.3,
        modelKey: "groq/openai/gpt-oss-20b",
        tokenRange: "summary",
      },
      {
        name: "sdk-chat",
        weight: 0.25,
        modelKey: "groq/openai/gpt-oss-20b",
        tokenRange: "chat",
      },
    ],
  },
  {
    name: "Search",
    weight: 0.27,
    targetBudgetRatio: 0.85,
    features: [
      {
        name: "rag-search",
        weight: 0.55,
        modelKey: "groq/openai/gpt-oss-20b",
        tokenRange: "rag",
      },
      {
        name: "query-rewrite",
        weight: 0.2,
        modelKey: "groq/openai/gpt-oss-20b",
        tokenRange: "chat",
      },
      {
        name: "search-ranking",
        weight: 0.25,
        modelKey: "groq/openai/gpt-oss-20b",
        tokenRange: "summary",
      },
    ],
  },
  {
    name: "Support Bot",
    weight: 0.22,
    targetBudgetRatio: 0.55,
    features: [
      {
        name: "ticket-summary",
        weight: 0.37,
        modelKey: "groq/openai/gpt-oss-120b",
        tokenRange: "summary",
      },
      {
        name: "ticket-reply",
        weight: 0.38,
        modelKey: "groq/openai/gpt-oss-20b",
        tokenRange: "chat",
      },
      {
        name: "faq-lookup",
        weight: 0.25,
        modelKey: "groq/openai/gpt-oss-20b",
        tokenRange: "chat",
      },
    ],
  },
  {
    name: "Data Science",
    weight: 0.17,
    targetBudgetRatio: 0.4,
    features: [
      {
        name: "sql-assistant",
        weight: 0.36,
        modelKey: "groq/openai/gpt-oss-20b",
        tokenRange: "summary",
      },
      {
        name: "analytics-insights",
        weight: 0.39,
        modelKey: "groq/openai/gpt-oss-120b",
        tokenRange: "summary",
      },
      {
        name: "notebook-explain",
        weight: 0.25,
        modelKey: "groq/openai/gpt-oss-20b",
        tokenRange: "summary",
      },
    ],
  },
];

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const COST_MICROS_SCALE = 1_000_000n;
const WEEKDAY_BASE_ROWS = 520;
const WEEKEND_BASE_ROWS = 185;
const BUDGET_STEP_INR = 50;
const MIN_BUDGET_INR = 100;

// Teams are busiest during Indian business hours, with a quieter night.
const IST_HOUR_WEIGHTS = [
  1.0, 0.6, 0.4, 0.3, 0.3, 0.4, 0.8, 1.6, 2.6, 5.5, 7.5, 7.2, 5.2, 4.2, 5.8,
  6.5, 5.4, 4.0, 2.8, 2.0, 1.5, 1.2, 0.9, 0.6,
];

const MODEL_LATENCY = {
  "groq/openai/gpt-oss-20b": {
    base: 260,
    jitter: 700,
    perCompletionToken: 1.4,
  },
  "groq/openai/gpt-oss-120b": {
    base: 820,
    jitter: 1800,
    perCompletionToken: 2.2,
  },
};

const ERROR_STATUS_WEIGHTS = [
  [400, 0.35],
  [401, 0.2],
  [502, 0.25],
  [503, 0.2],
];

export function createPrng(seed) {
  let state = 2166136261 >>> 0;
  const text = String(seed);

  for (let index = 0; index < text.length; index += 1) {
    state ^= text.charCodeAt(index);
    state = Math.imul(state, 16777619);
  }

  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pickWeighted(rng, items, getWeight) {
  let total = 0;
  for (const item of items) {
    total += getWeight(item);
  }

  let roll = rng() * total;
  for (const item of items) {
    roll -= getWeight(item);
    if (roll < 0) {
      return item;
    }
  }

  return items[items.length - 1];
}

function randomInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function istDayStartUtc(epochMs) {
  const shifted = new Date(epochMs + IST_OFFSET_MS);
  return (
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate(),
    ) - IST_OFFSET_MS
  );
}

function istMonthStartUtc(epochMs) {
  const shifted = new Date(epochMs + IST_OFFSET_MS);
  return (
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) - IST_OFFSET_MS
  );
}

function isIstWeekend(epochMs) {
  const weekday = new Date(epochMs + IST_OFFSET_MS).getUTCDay();
  return weekday === 0 || weekday === 6;
}

function pickHour(rng) {
  let total = 0;
  for (const weight of IST_HOUR_WEIGHTS) {
    total += weight;
  }

  let roll = rng() * total;
  for (let hour = 0; hour < IST_HOUR_WEIGHTS.length; hour += 1) {
    roll -= IST_HOUR_WEIGHTS[hour];
    if (roll < 0) {
      return hour;
    }
  }

  return IST_HOUR_WEIGHTS.length - 1;
}

function pickStatus(rng) {
  const roll = rng();
  if (roll < 0.95) {
    return 200;
  }

  const normalized = (roll - 0.95) / 0.05;
  let cumulative = 0;
  for (const [status, weight] of ERROR_STATUS_WEIGHTS) {
    cumulative += weight;
    if (normalized < cumulative) {
      return status;
    }
  }

  return 503;
}

function costToMicros(costInr) {
  const [wholePart, fractionPart = ""] = String(costInr).split(".");
  const fraction = (fractionPart + "000000").slice(0, 6);
  return BigInt(wholePart) * COST_MICROS_SCALE + BigInt(fraction);
}

export function microsToDecimal6(micros) {
  const whole = micros / COST_MICROS_SCALE;
  const fraction = micros % COST_MICROS_SCALE;
  return `${whole.toString()}.${fraction.toString().padStart(6, "0")}`;
}

function calibrateBudget(spendMicros, targetRatio) {
  const spendInr = Number(spendMicros) / 1_000_000;
  if (!Number.isFinite(spendInr) || spendInr <= 0) {
    return MIN_BUDGET_INR.toFixed(2);
  }

  const target = spendInr / targetRatio;
  const rounded = Math.max(
    MIN_BUDGET_INR,
    Math.round(target / BUDGET_STEP_INR) * BUDGET_STEP_INR,
  );

  return rounded.toFixed(2);
}

function resolveTeamMappings(teams) {
  const byName = new Map();

  for (const team of teams ?? []) {
    if (team && typeof team.name === "string") {
      byName.set(team.name, team);
    }
  }

  return TEAM_DEFINITIONS.map((definition) => {
    const mapping = byName.get(definition.name);
    if (!mapping || !mapping.id || !mapping.keyId) {
      throw new Error(
        `Seed generator requires an id and keyId for team "${definition.name}".`,
      );
    }

    return { ...definition, id: mapping.id, keyId: mapping.keyId };
  });
}

function resolveModels(models) {
  const byKey = new Map();

  for (const model of models ?? []) {
    if (!model || !model.provider || !model.modelName) {
      continue;
    }

    byKey.set(`${model.provider}/${model.modelName}`, {
      key: `${model.provider}/${model.modelName}`,
      provider: model.provider,
      modelName: model.modelName,
      inputUsdPerM: model.inputUsdPerM,
      outputUsdPerM: model.outputUsdPerM,
    });
  }

  for (const required of REQUIRED_MODELS) {
    if (!byKey.has(required.key)) {
      throw new Error(
        `Required model pricing row is missing from public.models: ${required.key}.`,
      );
    }
  }

  return byKey;
}

function resolveRevokedKey(revokedKey) {
  if (!revokedKey || typeof revokedKey.keyId !== "string" || !revokedKey.keyId) {
    throw new Error(
      `Seed generator requires a revokedKey.keyId for "${REVOKED_KEY_NAME}".`,
    );
  }

  return {
    name: REVOKED_KEY_NAME,
    teamName: revokedKey.teamName ?? REVOKED_KEY_TEAM,
    keyId: revokedKey.keyId,
  };
}

/**
 * Generate deterministic demo traffic rows and calibrated team budgets.
 */
export function generateDemoSeedTraffic({
  days = DEFAULT_DAYS,
  now = new Date(),
  seed = DEMO_SEED,
  models,
  usdToInr,
  orgId,
  teams,
  revokedKey,
}) {
  if (!Number.isInteger(days) || days < 1) {
    throw new Error("--days must be a positive integer.");
  }

  const nowDate = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(nowDate.getTime())) {
    throw new Error("now must be a valid Date.");
  }

  if (!orgId || typeof orgId !== "string") {
    throw new Error("Seed generator requires an orgId.");
  }

  const rate = parseUsdToInr(
    typeof usdToInr === "string" ? usdToInr : String(usdToInr ?? ""),
  );
  if (rate === null) {
    throw new Error(
      "USD_TO_INR is missing or invalid; refusing to calculate zero costs.",
    );
  }

  const modelByKey = resolveModels(models);
  const resolvedTeams = resolveTeamMappings(teams);
  const resolvedRevokedKey = resolveRevokedKey(revokedKey);
  const revokedTeam = resolvedTeams.find(
    (team) => team.name === resolvedRevokedKey.teamName,
  );
  if (!revokedTeam) {
    throw new Error(
      `Revoked key team "${resolvedRevokedKey.teamName}" is not a seeded team.`,
    );
  }

  const rng = createPrng(seed);
  const rows = [];
  const nowMs = nowDate.getTime();
  const todayStart = istDayStartUtc(nowMs);
  const revokedAtMs = nowMs - REVOKED_KEY_DAYS_AGO * DAY_MS;
  const revokedAt = new Date(revokedAtMs);
  const windowStartMs = todayStart - (days - 1) * DAY_MS;
  const earliest401Ms = Math.max(revokedAtMs + 1, windowStartMs);

  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const dayStart = todayStart - offset * DAY_MS;
    const dayEndExclusive = dayStart + DAY_MS;
    const isToday = offset === 0;
    const maxMs = isToday ? nowMs : dayEndExclusive - 1;
    const elapsedFraction = isToday
      ? Math.min(1, Math.max(0.02, (maxMs - dayStart) / DAY_MS))
      : 1;
    const weekend = isIstWeekend(dayStart);
    const progress = days === 1 ? 1 : (days - 1 - offset) / (days - 1);
    const growth = 0.86 + 0.28 * progress;
    const noise = 0.92 + rng() * 0.16;
    const base = weekend ? WEEKEND_BASE_ROWS : WEEKDAY_BASE_ROWS;
    const count = Math.max(
      1,
      Math.round(base * growth * noise * elapsedFraction),
    );

    for (let index = 0; index < count; index += 1) {
      let team = pickWeighted(rng, resolvedTeams, (item) => item.weight);
      let feature = pickWeighted(
        rng,
        team.features,
        (item) => item.weight,
      );
      const userTag =
        DEMO_USER_TAGS[Math.floor(rng() * DEMO_USER_TAGS.length)];
      const status = pickStatus(rng);
      const hour = pickHour(rng);
      const minute = randomInt(rng, 0, 59);
      const second = randomInt(rng, 0, 59);
      const millisecond = randomInt(rng, 0, 999);

      let timestampMs =
        dayStart +
        ((hour * 3600 + minute * 60 + second) * 1000 + millisecond);
      if (timestampMs > maxMs) {
        const span = Math.max(1, maxMs - dayStart + 1);
        timestampMs = maxMs - Math.floor(rng() * span);
        if (timestampMs < dayStart) {
          timestampMs = dayStart;
        }
      }

      if (status === 401) {
        // Revoked key 401s: all attributed to the revoked "Old CI key" on
        // Platform and dated strictly after revoked_at.
        team = revokedTeam;
        feature = pickWeighted(
          rng,
          revokedTeam.features,
          (item) => item.weight,
        );
        if (timestampMs <= revokedAtMs || timestampMs < earliest401Ms) {
          const span = Math.max(1, nowMs - earliest401Ms);
          timestampMs = earliest401Ms + Math.floor(rng() * span);
          if (timestampMs > nowMs) {
            timestampMs = nowMs;
          }
        }
      }

      const model = modelByKey.get(feature.modelKey);
      const tokenRange = TOKEN_RANGES[feature.tokenRange];
      let promptTokens = 0;
      let completionTokens = 0;
      let costInr = "0.000000";
      let latencyMs;

      if (status === 200) {
        promptTokens = randomInt(
          rng,
          tokenRange.prompt[0],
          tokenRange.prompt[1],
        );
        completionTokens = randomInt(
          rng,
          tokenRange.completion[0],
          tokenRange.completion[1],
        );
        const cost = calculateCostInr(
          {
            inputUsdPerM: model.inputUsdPerM,
            outputUsdPerM: model.outputUsdPerM,
          },
          { promptTokens, completionTokens },
          rate,
        );
        if (cost.reason) {
          throw new Error(
            `Cost calculation failed for ${model.modelName}: ${cost.reason}.`,
          );
        }
        costInr = cost.costInr;

        const latencySpec = MODEL_LATENCY[feature.modelKey];
        latencyMs = Math.max(
          20,
          Math.round(
            latencySpec.base +
              rng() * latencySpec.jitter +
              completionTokens * latencySpec.perCompletionToken,
          ),
        );
      } else if (status === 400 || status === 401) {
        latencyMs = 15 + Math.floor(rng() * 165);
      } else {
        latencyMs = 850 + Math.floor(rng() * 3600);
      }

      rows.push({
        orgId,
        teamId: team.id,
        keyId: status === 401 ? resolvedRevokedKey.keyId : team.keyId,
        teamName: team.name,
        model: model.modelName,
        provider: model.provider,
        promptTokens,
        completionTokens,
        costInr,
        latencyMs,
        status,
        userTag,
        featureTag: `${FEATURE_TAG_PREFIX}${feature.name}`,
        createdAt: new Date(timestampMs),
      });
    }
  }

  rows.sort((left, right) => left.createdAt - right.createdAt);

  const monthStart = istMonthStartUtc(nowMs);
  const spendByTeam = new Map(resolvedTeams.map((team) => [team.name, 0n]));
  let totalSpendMicros = 0n;
  let revoked401Count = 0;

  for (const row of rows) {
    if (row.status === 401 && row.keyId === resolvedRevokedKey.keyId) {
      revoked401Count += 1;
    }

    const time = row.createdAt.getTime();
    if (time < monthStart || time > nowMs) {
      continue;
    }

    const micros = costToMicros(row.costInr);
    spendByTeam.set(
      row.teamName,
      (spendByTeam.get(row.teamName) ?? 0n) + micros,
    );
    totalSpendMicros += micros;
  }

  const teamSummaries = resolvedTeams.map((team) => {
    const spendMicros = spendByTeam.get(team.name) ?? 0n;
    const monthlyBudgetInr = calibrateBudget(
      spendMicros,
      team.targetBudgetRatio,
    );
    const spendInrNumber = Number(spendMicros) / 1_000_000;
    const budgetInrNumber = Number(monthlyBudgetInr);
    const budgetRatioPercent =
      budgetInrNumber > 0
        ? Number(((spendInrNumber / budgetInrNumber) * 100).toFixed(2))
        : 0;

    return {
      name: team.name,
      id: team.id,
      keyId: team.keyId,
      targetBudgetRatio: team.targetBudgetRatio,
      targetRatioPercent: Math.round(team.targetBudgetRatio * 100),
      spendMonthInr: microsToDecimal6(spendMicros),
      monthlyBudgetInr,
      budgetRatioPercent,
      features: team.features.map((feature) => ({
        name: feature.name,
        featureTag: `${FEATURE_TAG_PREFIX}${feature.name}`,
        modelKey: feature.modelKey,
        tokenRange: feature.tokenRange,
      })),
    };
  });

  return {
    seed,
    days,
    orgId,
    now: nowDate,
    rowCount: rows.length,
    rows,
    teams: teamSummaries,
    revokedKey: {
      name: resolvedRevokedKey.name,
      teamName: resolvedRevokedKey.teamName,
      teamId: revokedTeam.id,
      keyId: resolvedRevokedKey.keyId,
      revokedAt,
      row401Count: revoked401Count,
    },
    totalSpendMonthInr: microsToDecimal6(totalSpendMicros),
    dateRange: {
      start: rows[0]?.createdAt ?? null,
      end: rows[rows.length - 1]?.createdAt ?? null,
    },
  };
}
