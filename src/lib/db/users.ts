import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { withDbRetry } from "@/lib/db/errors";
import { users } from "@/lib/db/schema";

export type UserRecord = {
  id: number;
  clerkUserId: string | null;
  email: string | null;
  name: string | null;
};

export type UserProfile = {
  email: string | null;
  name: string | null;
};

const userSelection = {
  id: users.id,
  clerkUserId: users.clerkUserId,
  email: users.email,
  name: users.name,
};

type Database = NonNullable<ReturnType<typeof getDb>>;

function requireDb(): Database {
  const db = getDb();
  if (!db) {
    throw new Error("User provisioning is unavailable.");
  }

  return db;
}

async function selectUserByClerkId(
  db: Database,
  clerkUserId: string,
): Promise<UserRecord | null> {
  const rows = await withDbRetry(async () =>
    db
      .select(userSelection)
      .from(users)
      .where(eq(users.clerkUserId, clerkUserId))
      .limit(1),
  );

  return rows[0] ?? null;
}

/**
 * Find the user row for a Clerk user id, creating it on first visit.
 *
 * The existing row is selected first and `loadProfile` is only called when no
 * row exists yet, so later visits never need Clerk's server-side user profile.
 * Inserts only: email and name are not synced on later visits. The unique
 * constraint on clerk_user_id makes concurrent first visits safe; if another
 * request wins the insert race, the existing row is selected again.
 * Self-created rows leave created_by and updated_by NULL.
 */
export async function getOrCreateUser(
  clerkUserId: string,
  loadProfile: () => Promise<UserProfile>,
): Promise<UserRecord> {
  const db = requireDb();

  const existing = await selectUserByClerkId(db, clerkUserId);
  if (existing) {
    return existing;
  }

  const profile = await loadProfile();

  const inserted = await withDbRetry(async () =>
    db
      .insert(users)
      .values({
        clerkUserId,
        email: profile.email,
        name: profile.name,
      })
      .onConflictDoNothing({ target: users.clerkUserId })
      .returning(userSelection),
  );

  if (inserted[0]) {
    return inserted[0];
  }

  const raced = await selectUserByClerkId(db, clerkUserId);
  if (!raced) {
    throw new Error("User provisioning failed.");
  }

  return raced;
}
