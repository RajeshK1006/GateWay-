/**
 * Membership roles stored in `memberships.role`.
 *
 * The partial unique index matches `role = 'owner'` exactly, so every write
 * must normalize the value and reject anything other than the two constants.
 * Reads compare `normalizeRole(row.role)` against these constants.
 */
export const ROLES = {
  OWNER: "owner",
  TEAM_LEAD: "team_lead",
} as const;

export type Role = (typeof ROLES)[keyof typeof ROLES];

export function normalizeRole(value: unknown): string {
  return String(value).toLowerCase().trim();
}

export function requireValidRole(value: unknown): Role {
  const normalized = normalizeRole(value);
  if (normalized !== ROLES.OWNER && normalized !== ROLES.TEAM_LEAD) {
    throw new Error("Invalid membership role.");
  }

  return normalized;
}
