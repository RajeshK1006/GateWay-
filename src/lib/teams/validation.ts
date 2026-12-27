import { z } from "zod";

export const TEAM_NAME_MAX_LENGTH = 60;
export const TEAM_BUDGET_MIN_INR = "1";
export const TEAM_BUDGET_MAX_INR = "10000000";

export type CreateTeamInput = {
  name: string;
  monthlyBudgetInr: string;
};

export type CreateTeamFieldErrors = Partial<
  Record<keyof CreateTeamInput, string>
>;

export type CreateTeamParseResult =
  | { success: true; data: CreateTeamInput }
  | { success: false; fieldErrors: CreateTeamFieldErrors };

const MIN_BUDGET_PAISE = BigInt(100);
const MAX_BUDGET_PAISE = BigInt(1_000_000_000);
const BUDGET_PATTERN = /^(\d+)(?:\.(\d+))?$/;

type BudgetValidation =
  | { ok: true; value: string }
  | { ok: false; message: string };

/**
 * Validate an INR budget as a decimal string and return the canonical
 * two-decimal form. Uses BigInt paise so no float rounding can change a value.
 */
function validateBudget(raw: string): BudgetValidation {
  if (!raw) {
    return { ok: false, message: "Enter a monthly budget." };
  }

  const match = BUDGET_PATTERN.exec(raw);
  if (!match) {
    return {
      ok: false,
      message: "Enter a valid monthly budget in INR.",
    };
  }

  const wholePart = match[1];
  const decimalPart = match[2] ?? "";

  if (decimalPart.length > 2) {
    return {
      ok: false,
      message: "Monthly budget can have at most 2 decimal places.",
    };
  }

  const paise =
    BigInt(wholePart) * BigInt(100) +
    BigInt(decimalPart.padEnd(2, "0") || "0");

  if (paise < MIN_BUDGET_PAISE) {
    return {
      ok: false,
      message: "Monthly budget must be at least ₹1.",
    };
  }

  if (paise > MAX_BUDGET_PAISE) {
    return {
      ok: false,
      message: "Monthly budget must be at most ₹1,00,00,000.",
    };
  }

  const whole = paise / BigInt(100);
  const fraction = (paise % BigInt(100)).toString().padStart(2, "0");

  return { ok: true, value: `${whole}.${fraction}` };
}

const nameSchema = z
  .string()
  .trim()
  .min(1, "Enter a team name.")
  .max(
    TEAM_NAME_MAX_LENGTH,
    `Team name must be ${TEAM_NAME_MAX_LENGTH} characters or fewer.`,
  );

const budgetSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    const result = validateBudget(value);
    if (!result.ok) {
      ctx.addIssue({ code: "custom", message: result.message });
    }
  })
  .transform((value) => {
    const result = validateBudget(value);
    return result.ok ? result.value : value;
  });

export const createTeamSchema = z.object({
  name: nameSchema,
  monthlyBudgetInr: budgetSchema,
});

export function parseCreateTeamInput(raw: {
  name?: unknown;
  monthlyBudgetInr?: unknown;
}): CreateTeamParseResult {
  const result = createTeamSchema.safeParse({
    name: typeof raw.name === "string" ? raw.name : "",
    monthlyBudgetInr:
      typeof raw.monthlyBudgetInr === "string" ? raw.monthlyBudgetInr : "",
  });

  if (result.success) {
    return { success: true, data: result.data };
  }

  const fieldErrors: CreateTeamFieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (
      (field === "name" || field === "monthlyBudgetInr") &&
      !fieldErrors[field]
    ) {
      fieldErrors[field] = issue.message;
    }
  }

  return { success: false, fieldErrors };
}
