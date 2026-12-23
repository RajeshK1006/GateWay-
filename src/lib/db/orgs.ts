import { eq, sql } from "drizzle-orm";
import { normalizeRole, requireValidRole, ROLES, type Role } from "@/lib/auth/roles";
import { getDb } from "@/lib/db";
import { withDbRetry } from "@/lib/db/errors";
import { memberships } from "@/lib/db/schema";
import type { UserRecord } from "@/lib/db/users";

export type OwnedOrgMembership = {
  orgId: string;
  role: Role;
};

type Database = NonNullable<ReturnType<typeof getDb>>;

type MembershipRow = {
  orgId: string | null;
  role: string | null;
};

function requireDb(): Database {
  const db = getDb();
  if (!db) {
    throw new Error("Org provisioning is unavailable.");
  }

  return db;
}

function buildOrgName(user: Pick<UserRecord, "name" | "email">): string {
  const firstName = user.name?.trim().split(/\s+/)[0];
  if (firstName) {
    return `${firstName}'s org`;
  }

  const emailLocalPart = user.email?.split("@")[0]?.trim();
  if (emailLocalPart) {
    return `${emailLocalPart}'s org`;
  }

  return "My org";
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;

  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current !== "object" || current === null) {
      return false;
    }

    const record = current as { code?: unknown; cause?: unknown };
    if (record.code === "23505") {
      return true;
    }

    current = record.cause;
  }

  return false;
}

function toOwnedMembership(rows: MembershipRow[]): OwnedOrgMembership | null {
  for (const row of rows) {
    if (!row.orgId) {
      continue;
    }

    const role = normalizeRole(row.role);
    if (role === ROLES.OWNER) {
      return { orgId: row.orgId, role: ROLES.OWNER };
    }
  }

  return null;
}

async function selectOwnedMembership(
  db: Database,
  userId: number,
): Promise<OwnedOrgMembership | null> {
  const rows = await withDbRetry(async () =>
    db
      .select({ orgId: memberships.orgId, role: memberships.role })
      .from(memberships)
      .where(eq(memberships.userId, userId))
      .orderBy(memberships.id),
  );

  return toOwnedMembership(rows as MembershipRow[]);
}

/**
 * Return the user's owned org, creating the org and owner membership together
 * on first visit.
 *
 * The create is one atomic SQL statement with a data-modifying CTE: if the
 * membership insert fails (for example, the partial unique index
 * `memberships_one_owned_org_per_user` because another request won the race),
 * the org insert in the same statement is rolled back too. On a unique
 * violation the winner's membership is selected again. The create is not
 * retried blindly after an ambiguous failure.
 */
export async function getOrCreateOwnedOrg(
  user: Pick<UserRecord, "id" | "email" | "name">,
): Promise<OwnedOrgMembership> {
  const db = requireDb();

  const existing = await selectOwnedMembership(db, user.id);
  if (existing) {
    return existing;
  }

  const orgName = buildOrgName(user);
  const plan = "free";
  const ownerRole = requireValidRole(ROLES.OWNER);

  let rows: Array<{ org_id: string | null; role: string | null }>;
  try {
    const result = await db.execute(sql`
      with new_org as (
        insert into public.orgs (name, plan, created_by, updated_by)
        values (${orgName}, ${plan}, ${user.id}, ${user.id})
        returning id
      )
      insert into public.memberships
        (org_id, user_id, role, created_by, updated_by)
      select new_org.id, ${user.id}, ${ownerRole}, ${user.id}, ${user.id}
      from new_org
      returning org_id, role
    `);
    rows = result.rows as Array<{ org_id: string | null; role: string | null }>;
  } catch (error) {
    if (isUniqueViolation(error)) {
      const winner = await selectOwnedMembership(db, user.id);
      if (winner) {
        return winner;
      }
    }

    throw error;
  }

  const created = rows[0];
  if (!created) {
    throw new Error("Org provisioning failed.");
  }

  const role = requireValidRole(created.role);
  if (role !== ROLES.OWNER || !created.org_id) {
    throw new Error("Org provisioning failed.");
  }

  return { orgId: created.org_id, role: ROLES.OWNER };
}
