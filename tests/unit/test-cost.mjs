import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  calculateCostInr,
  formatCostInr,
  parseUsdToInr,
} from "../../src/lib/gateway/cost.ts";

const PRICING = {
  inputUsdPerM: "0.075000",
  outputUsdPerM: "0.300000",
};
const RATE = 84;

function expectZero(result, reason) {
  assert.equal(result.costInr, "0.000000");
  assert.equal(result.reason, reason);
}

describe("GW-09 cost calculation", () => {
  it("calculates both input and output token costs with approved pricing", () => {
    const result = calculateCostInr(
      PRICING,
      { promptTokens: 1_000_000, completionTokens: 1_000_000 },
      RATE,
    );
    assert.equal(result.reason, undefined);
    assert.equal(result.costInr, "31.500000");
  });

  it("calculates input-only usage", () => {
    const result = calculateCostInr(
      PRICING,
      { promptTokens: 1_000_000, completionTokens: 0 },
      RATE,
    );
    assert.equal(result.costInr, "6.300000");
  });

  it("calculates output-only usage", () => {
    const result = calculateCostInr(
      PRICING,
      { promptTokens: 0, completionTokens: 1_000_000 },
      RATE,
    );
    assert.equal(result.costInr, "25.200000");
  });

  it("returns zero for zero usage", () => {
    const result = calculateCostInr(
      PRICING,
      { promptTokens: 0, completionTokens: 0 },
      RATE,
    );
    expectZero(result, undefined);
  });

  it("preserves exact decimal precision with a fractional exchange rate", () => {
    const result = calculateCostInr(
      { inputUsdPerM: "0.123456", outputUsdPerM: "0.654321" },
      { promptTokens: 12_345, completionTokens: 6_789 },
      83.75,
    );
    assert.equal(result.reason, undefined);
    assert.equal(result.costInr, "0.499673");
  });

  it("rounds values below the half boundary down to six decimals", () => {
    const result = calculateCostInr(
      { inputUsdPerM: "0", outputUsdPerM: "0.000001" },
      { promptTokens: 0, completionTokens: 1 },
      RATE,
    );
    assert.equal(result.costInr, "0.000000");
  });

  it("rounds the exact six-decimal half boundary up using integer arithmetic", () => {
    // 0.5 USD per million tokens, one token, rate 100 = exactly 0.00005 INR.
    const result = calculateCostInr(
      { inputUsdPerM: "0.5", outputUsdPerM: "0" },
      { promptTokens: 1, completionTokens: 0 },
      100,
    );
    assert.equal(result.costInr, "0.000050");
  });

  it("rounds half-up at the seventh decimal with carry into the whole part", () => {
    // 9.999995 USD per million tokens, one token, rate 100000 = 0.9999995 INR.
    const result = calculateCostInr(
      { inputUsdPerM: "9.999995", outputUsdPerM: "0" },
      { promptTokens: 1, completionTokens: 0 },
      100_000,
    );
    assert.equal(result.reason, undefined);
    assert.equal(result.costInr, "1.000000");
  });

  it("accepts the upper numeric(12,6) boundary of 999999.999999", () => {
    const result = calculateCostInr(
      { inputUsdPerM: "999999.999999", outputUsdPerM: "0" },
      { promptTokens: 1, completionTokens: 0 },
      1_000_000,
    );
    assert.equal(result.reason, undefined);
    assert.equal(result.costInr, "999999.999999");
  });

  it("rejects missing, empty and whitespace-only exchange rates", () => {
    const original = process.env.USD_TO_INR;
    delete process.env.USD_TO_INR;

    try {
      for (const value of [undefined, "", "   "]) {
        const parsed = parseUsdToInr(value);
        assert.equal(parsed, null, `expected ${JSON.stringify(value)} invalid`);
        expectZero(
          calculateCostInr(
            PRICING,
            { promptTokens: 10, completionTokens: 10 },
            parsed,
          ),
          "invalid_usd_to_inr",
        );
      }
    } finally {
      if (original === undefined) {
        delete process.env.USD_TO_INR;
      } else {
        process.env.USD_TO_INR = original;
      }
    }
  });

  it("rejects non-numeric, exponent and infinite exchange rates", () => {
    for (const value of ["abc", "1e2", "+1", "0x10", "Infinity"]) {
      const parsed = parseUsdToInr(value);
      assert.equal(parsed, null, `expected ${JSON.stringify(value)} invalid`);
      expectZero(
        calculateCostInr(
          PRICING,
          { promptTokens: 10, completionTokens: 10 },
          parsed,
        ),
        "invalid_usd_to_inr",
      );
    }
  });

  it("rejects a zero exchange rate", () => {
    assert.equal(parseUsdToInr("0"), null);
    expectZero(
      calculateCostInr(
        PRICING,
        { promptTokens: 10, completionTokens: 10 },
        0,
      ),
      "invalid_usd_to_inr",
    );
  });

  it("rejects a negative exchange rate", () => {
    assert.equal(parseUsdToInr("-1"), null);
    expectZero(
      calculateCostInr(
        PRICING,
        { promptTokens: 10, completionTokens: 10 },
        -1,
      ),
      "invalid_usd_to_inr",
    );
  });

  it("returns zero when pricing is missing", () => {
    expectZero(
      calculateCostInr(null, { promptTokens: 10, completionTokens: 10 }, RATE),
      "missing_pricing",
    );
  });

  it("returns zero for an invalid input price", () => {
    expectZero(
      calculateCostInr(
        { inputUsdPerM: "abc", outputUsdPerM: "0.30" },
        { promptTokens: 10, completionTokens: 10 },
        RATE,
      ),
      "invalid_pricing",
    );
  });

  it("returns zero for a missing or invalid output price", () => {
    for (const outputUsdPerM of [null, undefined, "n/a"]) {
      expectZero(
        calculateCostInr(
          { inputUsdPerM: "0.075", outputUsdPerM },
          { promptTokens: 10, completionTokens: 10 },
          RATE,
        ),
        "invalid_pricing",
      );
    }
  });

  it("returns zero for negative token counts", () => {
    expectZero(
      calculateCostInr(
        PRICING,
        { promptTokens: -1, completionTokens: 10 },
        RATE,
      ),
      "invalid_usage",
    );
  });

  it("returns zero for fractional token counts", () => {
    expectZero(
      calculateCostInr(
        PRICING,
        { promptTokens: 1.5, completionTokens: 10 },
        RATE,
      ),
      "invalid_usage",
    );
  });

  it("returns zero for non-finite or missing usage without throwing", () => {
    for (const usage of [
      { promptTokens: Number.NaN, completionTokens: 10 },
      { promptTokens: Number.POSITIVE_INFINITY, completionTokens: 1 },
      null,
    ]) {
      expectZero(calculateCostInr(PRICING, usage, RATE), "invalid_usage");
    }
  });

  it("returns zero when the result exceeds NUMERIC(12,6)", () => {
    expectZero(
      calculateCostInr(
        { inputUsdPerM: "1", outputUsdPerM: "1" },
        { promptTokens: 20_000_000, completionTokens: 20_000_000 },
        100_000,
      ),
      "out_of_range",
    );
  });

  it("formats stored six-decimal INR values for the logs table", () => {
    assert.equal(formatCostInr("31.500000"), "₹31.50");
    assert.equal(formatCostInr("0.004200"), "₹0.0042");
    assert.equal(formatCostInr("0.000000"), "₹0.00");
    assert.equal(formatCostInr(0), "₹0.00");
    assert.equal(formatCostInr(null), "—");
  });

  it("rounds display values half-up to four decimals", () => {
    assert.equal(formatCostInr("0.001499"), "₹0.0015");
    assert.equal(formatCostInr("0.00144"), "₹0.0014");
    assert.equal(formatCostInr("0.000050"), "₹0.0001");
  });

  it("carries display rounding into the whole rupee", () => {
    assert.equal(formatCostInr("0.999950"), "₹1.00");
    assert.equal(formatCostInr("9.999950"), "₹10.00");
  });

  it("shows a dash for empty and invalid stored values", () => {
    assert.equal(formatCostInr(""), "—");
    assert.equal(formatCostInr("not-a-number"), "—");
  });
});
