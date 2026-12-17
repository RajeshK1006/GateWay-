const TOKEN_SCALE = BigInt(1_000_000);
const ZERO = BigInt(0);
const TEN = BigInt(10);
const COST_DECIMALS = BigInt(6);
const COST_SCALE = TEN ** COST_DECIMALS;

export type TokenUsage = {
  promptTokens: number;
  completionTokens: number;
};

export type ModelPricing = {
  inputUsdPerM: number | string | null | undefined;
  outputUsdPerM: number | string | null | undefined;
};

export type CostCalculationResult = {
  costInr: string;
  reason?:
    | "invalid_usd_to_inr"
    | "missing_pricing"
    | "invalid_pricing"
    | "invalid_usage"
    | "non_finite_result"
    | "out_of_range";
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function parseUsdToInr(
  value: string | undefined = process.env.USD_TO_INR,
): number | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }

  // Reject non-plain-numeric strings (e.g. "1e2", "Infinity", "0x10").
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }

  return parsed;
}

/**
 * Parse a plain decimal into an exact scaled integer using `decimals` places.
 * This avoids IEEE-754 math for token/price/rate multiplication.
 */
function parseDecimalScaled(
  value: number | string | null | undefined,
  decimals: bigint,
): bigint | null {
  if (value === null || value === undefined) {
    return null;
  }

  const raw = typeof value === "number" ? value.toFixed(6) : value.trim();
  if (!raw || !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) {
    return null;
  }

  const [wholePart, fractionPart = ""] = raw.split(".");
  const scale = TEN ** decimals;
  const fraction = (fractionPart + "0".repeat(Number(decimals))).slice(
    0,
    Number(decimals),
  );

  return BigInt(wholePart || "0") * scale + BigInt(fraction || "0");
}

function normalizeTokenCount(value: unknown): bigint | null {
  if (!isFiniteNumber(value) || value < 0 || !Number.isInteger(value)) {
    return null;
  }

  return BigInt(value);
}

function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (numerator >= ZERO) {
    return (numerator + denominator / BigInt(2)) / denominator;
  }

  return -((-numerator + denominator / BigInt(2)) / denominator);
}

export function formatCostInr(
  costInr: string | number | null | undefined,
): string {
  if (costInr === null || costInr === undefined || costInr === "") {
    return "—";
  }

  const raw =
    typeof costInr === "number"
      ? costInr.toFixed(6)
      : String(costInr).trim();
  if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) {
    return "—";
  }

  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const [wholePartRaw, fractionPart = ""] = unsigned.split(".");
  const wholePart = wholePartRaw.replace(/^0+(?=\d)/, "") || "0";

  // Round half-up from six stored decimals to four displayed decimals using
  // integer arithmetic only. A rounded fraction of 10000 carries into the
  // whole part (for example 9.99995 becomes 10.00).
  const fraction = (fractionPart + "000000").slice(0, 6);
  const displayScale = BigInt(10_000);
  let roundedWhole = BigInt(wholePart);
  let roundedFraction = (BigInt(fraction) + BigInt(50)) / BigInt(100);
  if (roundedFraction === displayScale) {
    roundedWhole += BigInt(1);
    roundedFraction = ZERO;
  }

  if (roundedWhole === ZERO && roundedFraction === ZERO) {
    return "₹0.00";
  }

  const fraction4 = roundedFraction.toString().padStart(4, "0");
  const trimmedFractionLength = Math.max(
    2,
    fraction4.replace(/0+$/, "").length,
  );
  const displayFraction = fraction4.slice(0, trimmedFractionLength);

  return `${negative ? "-" : ""}₹${roundedWhole.toString()}.${displayFraction}`;
}

/**
 * Calculate request cost in INR using the approved formula:
 *
 * ((prompt_tokens * input_usd_per_m) + (completion_tokens * output_usd_per_m))
 *   / 1,000,000 * USD_TO_INR
 *
 * The result is rounded half-up to exactly 6 decimal places and returned as a
 * fixed decimal string for storage in `numeric(12,6)`.
 */
export function calculateCostInr(
  pricing: ModelPricing | null | undefined,
  usage: TokenUsage | null | undefined,
  usdToInr: number | null | undefined = parseUsdToInr(),
): CostCalculationResult {
  if (!pricing) {
    return { costInr: "0.000000", reason: "missing_pricing" };
  }

  if (!isFiniteNumber(usdToInr) || usdToInr <= 0) {
    return { costInr: "0.000000", reason: "invalid_usd_to_inr" };
  }

  const promptTokens = normalizeTokenCount(usage?.promptTokens);
  const completionTokens = normalizeTokenCount(usage?.completionTokens);
  if (promptTokens === null || completionTokens === null) {
    return { costInr: "0.000000", reason: "invalid_usage" };
  }

  // Prices are numeric(12,6); parse with 6 decimal places to retain precision.
  const priceDecimals = BigInt(6);
  const inputPrice = parseDecimalScaled(pricing.inputUsdPerM, priceDecimals);
  const outputPrice = parseDecimalScaled(pricing.outputUsdPerM, priceDecimals);
  if (inputPrice === null || outputPrice === null) {
    return { costInr: "0.000000", reason: "invalid_pricing" };
  }

  const rate = parseDecimalScaled(usdToInr, priceDecimals);
  if (rate === null) {
    return { costInr: "0.000000", reason: "invalid_usd_to_inr" };
  }

  const usdMicros = promptTokens * inputPrice + completionTokens * outputPrice;
  const numerator = usdMicros * rate * COST_SCALE;
  const denominator = TOKEN_SCALE * TEN ** priceDecimals * TEN ** priceDecimals;
  const rounded = roundHalfUp(numerator, denominator);

  // numeric(12,6) allows up to 999999.999999; store 6dp within that range.
  const maxScaled = BigInt(999999) * COST_SCALE + BigInt(999999);
  if (rounded < ZERO || rounded > maxScaled) {
    return { costInr: "0.000000", reason: "out_of_range" };
  }

  const whole = rounded / COST_SCALE;
  const fraction = rounded % COST_SCALE;
  return {
    costInr: `${whole.toString()}.${fraction.toString().padStart(6, "0")}`,
  };
}
