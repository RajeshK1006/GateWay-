import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseCreateTeamInput,
  TEAM_NAME_MAX_LENGTH,
} from "../../src/lib/teams/validation.ts";

describe("team creation validation (pure)", () => {
  it("accepts a trimmed name and whole-rupee budget, normalizing to two decimals", () => {
    const result = parseCreateTeamInput({
      name: "  Platform  ",
      monthlyBudgetInr: "5000",
    });

    assert.equal(result.success, true);
    assert.deepEqual(result.data, {
      name: "Platform",
      monthlyBudgetInr: "5000.00",
    });
  });

  it("accepts decimal budgets, whitespace and the boundary values", () => {
    for (const [rawBudget, expected] of [
      ["5000.50", "5000.50"],
      [" 5000 ", "5000.00"],
      ["1", "1.00"],
      ["1.00", "1.00"],
      ["9999999.99", "9999999.99"],
      ["10000000", "10000000.00"],
      ["10000000.00", "10000000.00"],
    ]) {
      const result = parseCreateTeamInput({
        name: "Platform",
        monthlyBudgetInr: rawBudget,
      });
      assert.equal(result.success, true, `expected ${rawBudget} to be valid`);
      assert.equal(result.data.monthlyBudgetInr, expected);
    }
  });

  it("accepts a name exactly at the maximum length", () => {
    const name = "a".repeat(TEAM_NAME_MAX_LENGTH);
    const result = parseCreateTeamInput({
      name,
      monthlyBudgetInr: "5000",
    });

    assert.equal(result.success, true);
    assert.equal(result.data.name, name);
  });

  it("rejects missing or blank team names", () => {
    for (const name of ["", "   ", "\t\n"]) {
      const result = parseCreateTeamInput({
        name,
        monthlyBudgetInr: "5000",
      });
      assert.equal(result.success, false);
      assert.equal(result.fieldErrors.name, "Enter a team name.");
      assert.equal(result.fieldErrors.monthlyBudgetInr, undefined);
    }
  });

  it("rejects team names longer than 60 characters", () => {
    const result = parseCreateTeamInput({
      name: "a".repeat(TEAM_NAME_MAX_LENGTH + 1),
      monthlyBudgetInr: "5000",
    });

    assert.equal(result.success, false);
    assert.equal(
      result.fieldErrors.name,
      `Team name must be ${TEAM_NAME_MAX_LENGTH} characters or fewer.`,
    );
  });

  it("rejects missing or blank budgets", () => {
    for (const monthlyBudgetInr of ["", "   "]) {
      const result = parseCreateTeamInput({
        name: "Platform",
        monthlyBudgetInr,
      });
      assert.equal(result.success, false);
      assert.equal(result.fieldErrors.monthlyBudgetInr, "Enter a monthly budget.");
    }
  });

  it("rejects negative, non-numeric and malformed budgets", () => {
    for (const monthlyBudgetInr of [
      "-5000",
      "-0.01",
      "abc",
      "12abc",
      "1e3",
      "1,000",
      "5000.5.5",
      "+5000",
      "5000.",
      ".50",
      "₹5000",
    ]) {
      const result = parseCreateTeamInput({
        name: "Platform",
        monthlyBudgetInr,
      });
      assert.equal(
        result.success,
        false,
        `expected ${monthlyBudgetInr} to be rejected`,
      );
      assert.equal(
        result.fieldErrors.monthlyBudgetInr,
        "Enter a valid monthly budget in INR.",
        `unexpected message for ${monthlyBudgetInr}`,
      );
    }
  });

  it("rejects budgets below ₹1 including zero", () => {
    for (const monthlyBudgetInr of ["0", "0.00", "0.99"]) {
      const result = parseCreateTeamInput({
        name: "Platform",
        monthlyBudgetInr,
      });
      assert.equal(result.success, false);
      assert.equal(
        result.fieldErrors.monthlyBudgetInr,
        "Monthly budget must be at least ₹1.",
        `unexpected message for ${monthlyBudgetInr}`,
      );
    }
  });

  it("rejects budgets above ₹1,00,00,000", () => {
    for (const monthlyBudgetInr of [
      "10000000.01",
      "10000001",
      "100000000000000000000",
    ]) {
      const result = parseCreateTeamInput({
        name: "Platform",
        monthlyBudgetInr,
      });
      assert.equal(result.success, false);
      assert.equal(
        result.fieldErrors.monthlyBudgetInr,
        "Monthly budget must be at most ₹1,00,00,000.",
        `unexpected message for ${monthlyBudgetInr}`,
      );
    }
  });

  it("rejects budgets with more than two decimal places", () => {
    for (const monthlyBudgetInr of ["5000.123", "1.000", "0.001"]) {
      const result = parseCreateTeamInput({
        name: "Platform",
        monthlyBudgetInr,
      });
      assert.equal(result.success, false);
      assert.equal(
        result.fieldErrors.monthlyBudgetInr,
        "Monthly budget can have at most 2 decimal places.",
        `unexpected message for ${monthlyBudgetInr}`,
      );
    }
  });

  it("reports both field errors together", () => {
    const result = parseCreateTeamInput({
      name: "  ",
      monthlyBudgetInr: "abc",
    });

    assert.equal(result.success, false);
    assert.deepEqual(result.fieldErrors, {
      name: "Enter a team name.",
      monthlyBudgetInr: "Enter a valid monthly budget in INR.",
    });
  });

  it("treats missing or non-string form values as empty fields", () => {
    for (const raw of [
      {},
      { name: 5000, monthlyBudgetInr: 5000 },
      { name: null, monthlyBudgetInr: undefined },
    ]) {
      const result = parseCreateTeamInput(raw);
      assert.equal(result.success, false);
      assert.deepEqual(result.fieldErrors, {
        name: "Enter a team name.",
        monthlyBudgetInr: "Enter a monthly budget.",
      });
    }
  });
});
