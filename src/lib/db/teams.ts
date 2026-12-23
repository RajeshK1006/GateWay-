import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { withDbRetry } from "@/lib/db/errors";
import { teams } from "@/lib/db/schema";
import type { CreateTeamInput } from "@/lib/teams/validation";

export type TeamRecord = {
  id: string;
  orgId: string | null;
  name: string | null;
  monthlyBudgetInr: string | null;
  createdAt: Date | null;
};

export class DuplicateTeamNameError extends Error {
  constructor() {
    super("A team with this name already exists.");
    this.name = "DuplicateTeamNameError";
  }
}

type Database = NonNullable<ReturnType<typeof getDb>>;

const teamSelection = {
  id: teams.id,
  orgId: teams.orgId,
  name: teams.name,
  monthlyBudgetInr: teams.monthlyBudgetInr,
  createdAt: teams.createdAt,
};

function requireDb(): Database {
  const db = getDb();
  if (!db) {
    throw new Error("Teams are unavailable.");
  }

  return db;
}

/**
 * List an organization's teams, newest first. Every call filters by the
 * organization id supplied from the server session.
 */
export async function listTeams(orgId: string): Promise<TeamRecord[]> {
  const db = requireDb();

  return withDbRetry(async () =>
    db
      .select(teamSelection)
      .from(teams)
      .where(eq(teams.orgId, orgId))
      .orderBy(desc(teams.createdAt), desc(teams.id)),
  );
}

/**
 * Create a team in the supplied organization.
 *
 * Duplicate names are rejected case-insensitively after trimming within the
 * same organization (there is no database unique constraint). The duplicate
 * read uses the retry helper; the insert is never blindly retried. The budget
 * is passed as a decimal string so the numeric(12,2) value is stored exactly
 * without float math.
 */
export async function createTeam(
  orgId: string,
  userId: number,
  input: CreateTeamInput,
): Promise<TeamRecord> {
  const db = requireDb();
  const name = input.name.trim();
  const monthlyBudgetInr = input.monthlyBudgetInr;

  const duplicates = await withDbRetry(async () =>
    db
      .select({ id: teams.id })
      .from(teams)
      .where(
        and(
          eq(teams.orgId, orgId),
          sql`lower(trim(${teams.name})) = lower(trim(${name}))`,
        ),
      )
      .limit(1),
  );

  if (duplicates.length > 0) {
    throw new DuplicateTeamNameError();
  }

  const inserted = await db
    .insert(teams)
    .values({
      orgId,
      name,
      monthlyBudgetInr,
      createdBy: userId,
      updatedBy: userId,
    })
    .returning(teamSelection);

  if (!inserted[0]) {
    throw new Error("Team creation failed.");
  }

  return inserted[0];
}
