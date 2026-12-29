/**
 * Pure deterministic generator for the SD-01 demo seed.
 *
 * Given the same seed, org profile, day count, "now" instant, model pricing,
 * USD_TO_INR rate and team/key ids, this module always produces the same rows
 * and calibrated budgets. It performs no I/O: `scripts/seed-demo.mjs` owns the
 * database writes and `--clean` deletes.
 */

import { calculateCostInr, parseUsdToInr } from "../../src/lib/gateway/cost.ts";

export const DEFAULT_DAYS = 30;

export const FEATURE_TAG_PREFIX = "seed:";
export const FEATURE_TAG_PATTERN = "seed:%";

export const REVOKED_KEY_NAME = "seed: Old CI key";
export const REVOKED_KEY_DAYS_AGO = 10;

const G20B = "groq/openai/gpt-oss-20b";
const G120B = "groq/openai/gpt-oss-120b";
const GQWEN = "groq/qwen/qwen3.8-27b";
const GEMINI_3_FLASH = "gemini/gemini-3-flash-preview";
const GEMINI_31_LITE = "gemini/gemini-3.1-flash-lite";
const GEMINI_35_LITE = "gemini/gemini-3.5-flash-lite";
const GEMINI_36_FLASH = "gemini/gemini-3.6-flash";
const GEMINI_HYDROGEN = "gemini/gemini-4-hydrogen";
const GEMINI_HELIUM = "gemini/gemini-helium";

// The full nine-model catalogue currently in public.models. Every model must
// exist in the pricing table and every provider must be configured locally.
export const CATALOGUE_MODELS = [
  { key: G20B, provider: "groq", modelName: "openai/gpt-oss-20b" },
  { key: G120B, provider: "groq", modelName: "openai/gpt-oss-120b" },
  { key: GQWEN, provider: "groq", modelName: "qwen/qwen3.8-27b" },
  { key: GEMINI_3_FLASH, provider: "gemini", modelName: "gemini-3-flash-preview" },
  { key: GEMINI_31_LITE, provider: "gemini", modelName: "gemini-3.1-flash-lite" },
  { key: GEMINI_35_LITE, provider: "gemini", modelName: "gemini-3.5-flash-lite" },
  { key: GEMINI_36_FLASH, provider: "gemini", modelName: "gemini-3.6-flash" },
  { key: GEMINI_HYDROGEN, provider: "gemini", modelName: "gemini-4-hydrogen" },
  { key: GEMINI_HELIUM, provider: "gemini", modelName: "gemini-helium" },
];

// Kept as an alias for older tests/docs that refer to required models.
export const REQUIRED_MODELS = CATALOGUE_MODELS;

const ACME_USER_TAGS = [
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

const NIMBUS_USER_TAGS = [
  "aisha@nimbus.example",
  "rahul@nimbus.example",
  "megha@nimbus.example",
  "arjun@nimbus.example",
  "kavya@nimbus.example",
  "sanjay@nimbus.example",
  "neha@nimbus.example",
  "vikram@nimbus.example",
  "pooja@nimbus.example",
  "aditya@nimbus.example",
  "divya@nimbus.example",
  "nikhil@nimbus.example",
];

const KIRANA_USER_TAGS = [
  "ramesh@kirana.example",
  "sunita@kirana.example",
  "arjun@kirana.example",
  "priya@kirana.example",
  "deepak@kirana.example",
  "neha@kirana.example",
  "vikas@kirana.example",
  "anita@kirana.example",
  "suresh@kirana.example",
  "kavita@kirana.example",
];

const ORBIT_USER_TAGS = [
  "aarav@orbit.example",
  "isha@orbit.example",
  "rohan@orbit.example",
  "meera@orbit.example",
  "karthik@orbit.example",
  "sneha@orbit.example",
  "siddharth@orbit.example",
  "divya@orbit.example",
  "nikhil@orbit.example",
  "ananya@orbit.example",
  "arjun@orbit.example",
  "neha@orbit.example",
];

// Token ranges by feature type (3x the first-pass real-world ranges).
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

/**
 * Four demo customer organizations. `targetBudgetRatio` is the desired
 * month-to-date spend / budget ratio used after rows are generated: one team
 * over budget (~110%), one near the limit (~85%), the rest comfortably below
 * (30-60%). Model weights per feature keep cheap models busiest and send
 * premium models to the heavy features.
 */
export const DEMO_ORGS = [
  {
    key: "acme",
    name: "Acme Corp (demo)",
    seed: "sd-01-acme-multi-v1",
    userDomain: "acme.example",
    userTags: ACME_USER_TAGS,
    weekdayBaseRows: 500,
    weekendBaseRows: 178,
    revokedKeyTeam: "Platform",
    teams: [
      {
        name: "Platform",
        weight: 0.34,
        targetBudgetRatio: 1.1,
        features: [
          {
            name: "code-review",
            weight: 0.45,
            tokenRange: "codeReview",
            models: [{ modelKey: G120B, weight: 1 }],
          },
          {
            name: "deploy-summary",
            weight: 0.3,
            tokenRange: "summary",
            models: [{ modelKey: G20B, weight: 1 }],
          },
          {
            name: "sdk-chat",
            weight: 0.25,
            tokenRange: "chat",
            models: [{ modelKey: G20B, weight: 1 }],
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
            tokenRange: "rag",
            models: [
              { modelKey: GEMINI_3_FLASH, weight: 0.7 },
              { modelKey: GEMINI_36_FLASH, weight: 0.3 },
            ],
          },
          {
            name: "query-rewrite",
            weight: 0.2,
            tokenRange: "chat",
            models: [{ modelKey: G20B, weight: 1 }],
          },
          {
            name: "search-ranking",
            weight: 0.25,
            tokenRange: "summary",
            models: [{ modelKey: GEMINI_31_LITE, weight: 1 }],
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
            tokenRange: "summary",
            models: [{ modelKey: G120B, weight: 1 }],
          },
          {
            name: "ticket-reply",
            weight: 0.38,
            tokenRange: "chat",
            models: [{ modelKey: G20B, weight: 1 }],
          },
          {
            name: "faq-lookup",
            weight: 0.25,
            tokenRange: "chat",
            models: [{ modelKey: G20B, weight: 1 }],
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
            tokenRange: "summary",
            models: [{ modelKey: GEMINI_31_LITE, weight: 1 }],
          },
          {
            name: "analytics-insights",
            weight: 0.39,
            tokenRange: "summary",
            models: [{ modelKey: G120B, weight: 1 }],
          },
          {
            name: "notebook-explain",
            weight: 0.25,
            tokenRange: "summary",
            models: [{ modelKey: G20B, weight: 1 }],
          },
        ],
      },
    ],
  },
  {
    key: "nimbus",
    name: "Nimbus Health (demo)",
    seed: "sd-01-nimbus-multi-v1",
    userDomain: "nimbus.example",
    userTags: NIMBUS_USER_TAGS,
    weekdayBaseRows: 248,
    weekendBaseRows: 88,
    revokedKeyTeam: "Clinical Notes",
    teams: [
      {
        name: "Clinical Notes",
        weight: 0.42,
        targetBudgetRatio: 1.1,
        features: [
          {
            name: "long-context-summary",
            weight: 0.5,
            tokenRange: "rag",
            models: [
              { modelKey: GEMINI_36_FLASH, weight: 0.55 },
              { modelKey: GEMINI_3_FLASH, weight: 0.45 },
            ],
          },
          {
            name: "note-formatting",
            weight: 0.3,
            tokenRange: "summary",
            models: [{ modelKey: GEMINI_31_LITE, weight: 1 }],
          },
          {
            name: "discharge-summary",
            weight: 0.2,
            tokenRange: "summary",
            models: [{ modelKey: GEMINI_36_FLASH, weight: 1 }],
          },
        ],
      },
      {
        name: "Patient Chat",
        weight: 0.36,
        targetBudgetRatio: 0.85,
        features: [
          {
            name: "patient-reply",
            weight: 0.5,
            tokenRange: "chat",
            models: [
              { modelKey: GEMINI_31_LITE, weight: 0.6 },
              { modelKey: G20B, weight: 0.4 },
            ],
          },
          {
            name: "symptom-triage",
            weight: 0.3,
            tokenRange: "summary",
            models: [
              { modelKey: GEMINI_3_FLASH, weight: 0.7 },
              { modelKey: G120B, weight: 0.3 },
            ],
          },
          {
            name: "follow-up-summary",
            weight: 0.2,
            tokenRange: "summary",
            models: [{ modelKey: GEMINI_35_LITE, weight: 1 }],
          },
        ],
      },
      {
        name: "Research",
        weight: 0.22,
        targetBudgetRatio: 0.45,
        features: [
          {
            name: "literature-rag",
            weight: 0.5,
            tokenRange: "rag",
            models: [{ modelKey: GEMINI_3_FLASH, weight: 1 }],
          },
          {
            name: "cohort-query",
            weight: 0.3,
            tokenRange: "rag",
            models: [{ modelKey: GEMINI_36_FLASH, weight: 1 }],
          },
          {
            name: "abstract-summary",
            weight: 0.2,
            tokenRange: "summary",
            models: [{ modelKey: GEMINI_35_LITE, weight: 1 }],
          },
        ],
      },
    ],
  },
  {
    key: "kirana",
    name: "Kirana Retail (demo)",
    seed: "sd-01-kirana-multi-v1",
    userDomain: "kirana.example",
    userTags: KIRANA_USER_TAGS,
    weekdayBaseRows: 331,
    weekendBaseRows: 118,
    revokedKeyTeam: "Catalog",
    teams: [
      {
        name: "Catalog",
        weight: 0.38,
        targetBudgetRatio: 1.1,
        features: [
          {
            name: "product-description",
            weight: 0.45,
            tokenRange: "summary",
            models: [
              { modelKey: GEMINI_31_LITE, weight: 0.6 },
              { modelKey: G20B, weight: 0.4 },
            ],
          },
          {
            name: "catalog-enrichment",
            weight: 0.35,
            tokenRange: "summary",
            models: [
              { modelKey: GEMINI_35_LITE, weight: 0.7 },
              { modelKey: GEMINI_3_FLASH, weight: 0.3 },
            ],
          },
          {
            name: "image-alt-text",
            weight: 0.2,
            tokenRange: "chat",
            models: [{ modelKey: G20B, weight: 1 }],
          },
        ],
      },
      {
        name: "Customer Support",
        weight: 0.4,
        targetBudgetRatio: 0.85,
        features: [
          {
            name: "order-reply",
            weight: 0.45,
            tokenRange: "chat",
            models: [
              { modelKey: G20B, weight: 0.6 },
              { modelKey: GEMINI_31_LITE, weight: 0.4 },
            ],
          },
          {
            name: "return-summary",
            weight: 0.3,
            tokenRange: "summary",
            models: [
              { modelKey: GEMINI_35_LITE, weight: 0.7 },
              { modelKey: G120B, weight: 0.3 },
            ],
          },
          {
            name: "faq-answer",
            weight: 0.25,
            tokenRange: "chat",
            models: [{ modelKey: GEMINI_31_LITE, weight: 1 }],
          },
        ],
      },
      {
        name: "Marketing",
        weight: 0.22,
        targetBudgetRatio: 0.45,
        features: [
          {
            name: "campaign-copy",
            weight: 0.45,
            tokenRange: "summary",
            models: [
              { modelKey: G20B, weight: 0.5 },
              { modelKey: GEMINI_3_FLASH, weight: 0.5 },
            ],
          },
          {
            name: "offer-summary",
            weight: 0.35,
            tokenRange: "summary",
            models: [{ modelKey: GEMINI_31_LITE, weight: 1 }],
          },
          {
            name: "trend-analysis",
            weight: 0.2,
            tokenRange: "summary",
            models: [{ modelKey: G120B, weight: 1 }],
          },
        ],
      },
    ],
  },
  {
    key: "orbit",
    name: "Orbit Fintech (demo)",
    seed: "sd-01-orbit-multi-v1",
    userDomain: "orbit.example",
    userTags: ORBIT_USER_TAGS,
    weekdayBaseRows: 207,
    weekendBaseRows: 74,
    revokedKeyTeam: "Risk",
    teams: [
      {
        name: "Risk",
        weight: 0.3,
        targetBudgetRatio: 1.1,
        features: [
          {
            name: "fraud-scoring",
            weight: 0.55,
            tokenRange: "summary",
            models: [
              { modelKey: GEMINI_HYDROGEN, weight: 0.7 },
              { modelKey: GEMINI_HELIUM, weight: 0.3 },
            ],
          },
          {
            name: "risk-summary",
            weight: 0.45,
            tokenRange: "summary",
            models: [{ modelKey: GEMINI_HELIUM, weight: 1 }],
          },
        ],
      },
      {
        name: "Compliance",
        weight: 0.25,
        targetBudgetRatio: 0.85,
        features: [
          {
            name: "aml-review",
            weight: 0.5,
            tokenRange: "summary",
            models: [
              { modelKey: GEMINI_HYDROGEN, weight: 0.6 },
              { modelKey: GEMINI_HELIUM, weight: 0.4 },
            ],
          },
          {
            name: "regulatory-summary",
            weight: 0.3,
            tokenRange: "summary",
            models: [{ modelKey: GEMINI_HELIUM, weight: 1 }],
          },
          {
            name: "kyc-explain",
            weight: 0.2,
            tokenRange: "chat",
            models: [{ modelKey: GEMINI_36_FLASH, weight: 1 }],
          },
        ],
      },
      {
        name: "Engineering",
        weight: 0.27,
        targetBudgetRatio: 0.5,
        features: [
          {
            name: "code-review",
            weight: 0.45,
            tokenRange: "codeReview",
            models: [
              { modelKey: GQWEN, weight: 0.7 },
              { modelKey: G120B, weight: 0.3 },
            ],
          },
          {
            name: "incident-summary",
            weight: 0.3,
            tokenRange: "summary",
            models: [{ modelKey: GQWEN, weight: 1 }],
          },
          {
            name: "deploy-chat",
            weight: 0.25,
            tokenRange: "chat",
            models: [{ modelKey: G20B, weight: 1 }],
          },
        ],
      },
      {
        name: "Support",
        weight: 0.18,
        targetBudgetRatio: 0.35,
        features: [
          {
            name: "ticket-reply",
            weight: 0.45,
            tokenRange: "chat",
            models: [
              { modelKey: G20B, weight: 0.5 },
              { modelKey: GEMINI_31_LITE, weight: 0.5 },
            ],
          },
          {
            name: "ticket-summary",
            weight: 0.3,
            tokenRange: "summary",
            models: [{ modelKey: GEMINI_35_LITE, weight: 1 }],
          },
          {
            name: "faq-lookup",
            weight: 0.25,
            tokenRange: "chat",
            models: [{ modelKey: GEMINI_31_LITE, weight: 1 }],
          },
        ],
      },
    ],
  },
];

// Backward-compatible aliases for the Acme profile.
export const DEMO_ORG_NAME = DEMO_ORGS[0].name;
export const DEMO_SEED = DEMO_ORGS[0].seed;
export const DEMO_USER_TAGS = DEMO_ORGS[0].userTags;
export const TEAM_DEFINITIONS = DEMO_ORGS[0].teams;
export const REVOKED_KEY_TEAM = DEMO_ORGS[0].revokedKeyTeam;

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const COST_MICROS_SCALE = 1_000_000n;
const SMALL_BUDGET_STEP_INR = 50;
const LARGE_BUDGET_STEP_INR = 500;
const LARGE_BUDGET_THRESHOLD_INR = 5000;
const MIN_BUDGET_INR = 100;

// Teams are busiest during Indian business hours, with a quieter night.
const IST_HOUR_WEIGHTS = [
  1.0, 0.6, 0.4, 0.3, 0.3, 0.4, 0.8, 1.6, 2.6, 5.5, 7.5, 7.2, 5.2, 4.2, 5.8,
  6.5, 5.4, 4.0, 2.8, 2.0, 1.5, 1.2, 0.9, 0.6,
];

const MODEL_LATENCY = {
  [G20B]: { base: 240, jitter: 650, perCompletionToken: 1.3 },
  [G120B]: { base: 760, jitter: 1600, perCompletionToken: 2.0 },
  [GQWEN]: { base: 900, jitter: 2000, perCompletionToken: 2.4 },
  [GEMINI_31_LITE]: { base: 320, jitter: 800, perCompletionToken: 1.5 },
  [GEMINI_35_LITE]: { base: 340, jitter: 850, perCompletionToken: 1.55 },
  [GEMINI_3_FLASH]: { base: 620, jitter: 1400, perCompletionToken: 1.9 },
  [GEMINI_36_FLASH]: { base: 700, jitter: 1500, perCompletionToken: 2.0 },
  [GEMINI_HYDROGEN]: { base: 1100, jitter: 2400, perCompletionToken: 2.8 },
  [GEMINI_HELIUM]: { base: 1150, jitter: 2500, perCompletionToken: 2.9 },
};
const DEFAULT_LATENCY = { base: 500, jitter: 1200, perCompletionToken: 1.8 };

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
  const step =
    target < LARGE_BUDGET_THRESHOLD_INR
      ? SMALL_BUDGET_STEP_INR
      : LARGE_BUDGET_STEP_INR;
  const rounded = Math.max(MIN_BUDGET_INR, Math.round(target / step) * step);

  return rounded.toFixed(2);
}

function resolveTeamMappings(org, teams) {
  const byName = new Map();

  for (const team of teams ?? []) {
    if (team && typeof team.name === "string") {
      byName.set(team.name, team);
    }
  }

  return org.teams.map((definition) => {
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

function resolveRevokedKey(org, revokedKey) {
  if (!revokedKey || typeof revokedKey.keyId !== "string" || !revokedKey.keyId) {
    throw new Error(
      `Seed generator requires a revokedKey.keyId for "${REVOKED_KEY_NAME}".`,
    );
  }

  return {
    name: REVOKED_KEY_NAME,
    teamName: revokedKey.teamName ?? org.revokedKeyTeam,
    keyId: revokedKey.keyId,
  };
}

function resolveOrg(org) {
  if (!org || !Array.isArray(org.teams)) {
    return DEMO_ORGS[0];
  }

  return org;
}

/**
 * Generate deterministic demo traffic rows and calibrated team budgets for one
 * demo org profile (defaults to Acme when `org` is omitted).
 */
export function generateDemoSeedTraffic({
  org,
  days = DEFAULT_DAYS,
  now = new Date(),
  seed,
  models,
  usdToInr,
  orgId,
  teams,
  revokedKey,
}) {
  const resolvedOrg = resolveOrg(org);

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
  const resolvedTeams = resolveTeamMappings(resolvedOrg, teams);
  const resolvedRevokedKey = resolveRevokedKey(resolvedOrg, revokedKey);
  const revokedTeam = resolvedTeams.find(
    (team) => team.name === resolvedRevokedKey.teamName,
  );
  if (!revokedTeam) {
    throw new Error(
      `Revoked key team "${resolvedRevokedKey.teamName}" is not a seeded team.`,
    );
  }

  const rng = createPrng(seed ?? resolvedOrg.seed);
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
    const base = weekend
      ? resolvedOrg.weekendBaseRows
      : resolvedOrg.weekdayBaseRows;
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
        resolvedOrg.userTags[
          Math.floor(rng() * resolvedOrg.userTags.length)
        ];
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
        // Revoked key 401s: all attributed to the org's revoked "Old CI key"
        // and dated strictly after revoked_at.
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

      const chosenModel = pickWeighted(
        rng,
        feature.models,
        (item) => item.weight,
      );
      const model = modelByKey.get(chosenModel.modelKey);
      const tokenRange = TOKEN_RANGES[feature.tokenRange];
      let promptTokens = 0;
      let visibleCompletionTokens = 0;
      let thinkingTokens = 0;
      let completionTokens = 0;
      let costInr = "0.000000";
      let latencyMs;

      if (status === 200) {
        promptTokens = randomInt(
          rng,
          tokenRange.prompt[0],
          tokenRange.prompt[1],
        );
        visibleCompletionTokens = randomInt(
          rng,
          tokenRange.completion[0],
          tokenRange.completion[1],
        );
        if (model.provider === "gemini") {
          // Gemini's OpenAI-compatible endpoint hides thinking tokens from
          // completion_tokens; the gateway normalisation bills them as output.
          const thinkingFactor = 0.2 + rng() * 0.4;
          thinkingTokens = Math.max(
            1,
            Math.round(visibleCompletionTokens * thinkingFactor),
          );
        }
        completionTokens = visibleCompletionTokens + thinkingTokens;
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

        const latencySpec =
          MODEL_LATENCY[chosenModel.modelKey] ?? DEFAULT_LATENCY;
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
        modelKey: model.key,
        promptTokens,
        visibleCompletionTokens,
        thinkingTokens,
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
        tokenRange: feature.tokenRange,
        models: feature.models.map((item) => ({ ...item })),
      })),
    };
  });

  return {
    orgKey: resolvedOrg.key,
    orgName: resolvedOrg.name,
    userDomain: resolvedOrg.userDomain,
    userTags: resolvedOrg.userTags,
    seed: seed ?? resolvedOrg.seed,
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
