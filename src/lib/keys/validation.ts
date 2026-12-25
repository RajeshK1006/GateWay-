import { z } from "zod";

export const API_KEY_NAME_MAX_LENGTH = 60;

export type CreateApiKeyInput = {
  teamId: string;
  name: string | null;
};

export type CreateApiKeyFieldErrors = Partial<
  Record<keyof CreateApiKeyInput, string>
>;

export type CreateApiKeyParseResult =
  | { success: true; data: CreateApiKeyInput }
  | { success: false; fieldErrors: CreateApiKeyFieldErrors };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const teamIdSchema = z
  .string()
  .trim()
  .regex(UUID_PATTERN, "Select a team.");

const nameSchema = z
  .string()
  .trim()
  .max(
    API_KEY_NAME_MAX_LENGTH,
    `Key name must be ${API_KEY_NAME_MAX_LENGTH} characters or fewer.`,
  )
  .transform((value) => (value === "" ? null : value));

export const createApiKeySchema = z.object({
  teamId: teamIdSchema,
  name: nameSchema,
});

export function isValidApiKeyId(value: string): boolean {
  return UUID_PATTERN.test(value.trim());
}

export function parseCreateApiKeyInput(raw: {
  teamId?: unknown;
  name?: unknown;
}): CreateApiKeyParseResult {
  const result = createApiKeySchema.safeParse({
    teamId: typeof raw.teamId === "string" ? raw.teamId : "",
    name: typeof raw.name === "string" ? raw.name : "",
  });

  if (result.success) {
    return { success: true, data: result.data };
  }

  const fieldErrors: CreateApiKeyFieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if ((field === "teamId" || field === "name") && !fieldErrors[field]) {
      fieldErrors[field] = issue.message;
    }
  }

  return { success: false, fieldErrors };
}
