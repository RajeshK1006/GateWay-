import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { withDbRetry } from "@/lib/db/errors";
import { apiKeys, teams } from "@/lib/db/schema";
import { deleteCachedApiKeyByHash } from "@/lib/gateway/key-cache";
import { generateApiKey } from "@/lib/keys/generate";
import type { CreateApiKeyInput } from "@/lib/keys/validation";

export const API_KEY_RPM_LIMIT = 60;

export type ApiKeyRecord = {
  id: string;
  name: string | null;
  teamName: string | null;
  prefix: string | null;
  rpmLimit: number | null;
  createdAt: Date | null;
  revokedAt: Date | null;
};

export type CreateApiKeyResult = {
  key: string;
  apiKey: ApiKeyRecord;
};

export type ApiKeyLookupRecord = {
  keyId: string;
  orgId: string | null;
  teamId: string | null;
  rpmLimit: number | null;
  revoked: boolean;
};

export class TeamNotFoundError extends Error {
  constructor() {
    super("Team not found.");
    this.name = "TeamNotFoundError";
  }
}

export class ApiKeyNotFoundError extends Error {
  constructor() {
    super("API key not found.");
    this.name = "ApiKeyNotFoundError";
  }
}

type Database = NonNullable<ReturnType<typeof getDb>>;

// key_hash is intentionally never selected for reads or returned to callers.
const apiKeySelection = {
  id: apiKeys.id,
  name: apiKeys.name,
  prefix: apiKeys.prefix,
  rpmLimit: apiKeys.rpmLimit,
  createdAt: apiKeys.createdAt,
  revokedAt: apiKeys.revokedAt,
};

function requireDb(): Database {
  const db = getDb();
  if (!db) {
    throw new Error("API keys are unavailable.");
  }

  return db;
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;

  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current !== "object" || current === null) {
      return false;
    }

    const record = current as {
      code?: unknown;
      cause?: unknown;
      sourceError?: unknown;
    };
    if (record.code === "23505") {
      return true;
    }

    current = record.cause ?? record.sourceError;
  }

  return false;
}

/**
 * Find an API key (active or revoked) by its sha256 hash.
 *
 * Returns only the non-secret ownership identifiers and revoked state;
 * key_hash is used for the lookup filter and never selected or returned. A
 * missing/unknown key returns null; a revoked key is returned with
 * `revoked: true` so the caller can attribute its log row without accepting
 * requests.
 */
export async function findApiKeyByHash(
  hash: string,
): Promise<ApiKeyLookupRecord | null> {
  const db = requireDb();

  const rows = await withDbRetry(async () =>
    db
      .select({
        id: apiKeys.id,
        orgId: apiKeys.orgId,
        teamId: apiKeys.teamId,
        rpmLimit: apiKeys.rpmLimit,
        revokedAt: apiKeys.revokedAt,
      })
      .from(apiKeys)
      .where(eq(apiKeys.keyHash, hash))
      .limit(1),
  );

  const row = rows[0];
  if (!row) {
    return null;
  }

  return {
    keyId: row.id,
    orgId: row.orgId,
    teamId: row.teamId,
    rpmLimit: row.rpmLimit,
    revoked: row.revokedAt !== null,
  };
}

/**
 * List an organization's API keys, newest first, with the team name.
 * Always filtered by the server session's org id; never returns key_hash.
 */
export async function listApiKeys(orgId: string): Promise<ApiKeyRecord[]> {
  const db = requireDb();

  const rows = await withDbRetry(async () =>
    db
      .select({
        ...apiKeySelection,
        teamName: teams.name,
      })
      .from(apiKeys)
      .leftJoin(teams, eq(apiKeys.teamId, teams.id))
      .where(eq(apiKeys.orgId, orgId))
      .orderBy(desc(apiKeys.createdAt), desc(apiKeys.id)),
  );

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    teamName: row.teamName ?? null,
    prefix: row.prefix,
    rpmLimit: row.rpmLimit,
    createdAt: row.createdAt,
    revokedAt: row.revokedAt,
  }));
}

/**
 * Create an API key for a team in the supplied organization.
 *
 * The team must belong to the same organization. Only the sha256 hash and
 * display prefix are stored; the full key is returned once to the caller and
 * never logged. On the practically impossible key_hash unique violation, a
 * fresh key is generated and the insert is retried once.
 */
export async function createApiKey(
  orgId: string,
  userId: number,
  input: CreateApiKeyInput,
): Promise<CreateApiKeyResult> {
  const db = requireDb();

  const ownedTeams = await withDbRetry(async () =>
    db
      .select({ id: teams.id, name: teams.name })
      .from(teams)
      .where(and(eq(teams.id, input.teamId), eq(teams.orgId, orgId)))
      .limit(1),
  );

  const team = ownedTeams[0];
  if (!team) {
    throw new TeamNotFoundError();
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const generated = generateApiKey();

    try {
      const inserted = await db
        .insert(apiKeys)
        .values({
          orgId,
          teamId: team.id,
          name: input.name,
          keyHash: generated.hash,
          prefix: generated.prefix,
          rpmLimit: API_KEY_RPM_LIMIT,
          createdBy: userId,
          updatedBy: userId,
        })
        .returning(apiKeySelection);

      const row = inserted[0];
      if (!row) {
        throw new Error("API key creation failed.");
      }

      return {
        key: generated.key,
        apiKey: {
          id: row.id,
          name: row.name,
          teamName: team.name ?? null,
          prefix: row.prefix,
          rpmLimit: row.rpmLimit,
          createdAt: row.createdAt,
          revokedAt: row.revokedAt,
        },
      };
    } catch (error) {
      if (attempt === 0 && isUniqueViolation(error)) {
        continue;
      }

      throw error;
    }
  }

  throw new Error("API key creation failed.");
}

/**
 * Revoke an API key in the supplied organization by setting revoked_at.
 *
 * Only the matching org's active key is updated (never deletes). Revoking an
 * already-revoked key is a no-op; a key from another org or an unknown id
 * throws ApiKeyNotFoundError.
 *
 * Postgres is updated first, then the gateway's 60 s key cache entry for the
 * key's hash is deleted (the hash is read internally and never returned or
 * logged). Cache deletion is best-effort: if Redis is down the revoke still
 * succeeds and the 60 s TTL bounds how long a stale cache entry could live.
 */
export async function revokeApiKey(
  orgId: string,
  userId: number,
  keyId: string,
): Promise<void> {
  const db = requireDb();

  const updated = await db
    .update(apiKeys)
    .set({
      revokedAt: sql`now()`,
      updatedBy: userId,
    })
    .where(
      and(
        eq(apiKeys.id, keyId),
        eq(apiKeys.orgId, orgId),
        isNull(apiKeys.revokedAt),
      ),
    )
    .returning({ id: apiKeys.id, keyHash: apiKeys.keyHash });

  const revokedRow = updated[0];
  if (revokedRow) {
    if (revokedRow.keyHash) {
      await deleteCachedApiKeyByHash(revokedRow.keyHash);
    }
    return;
  }

  const existing = await withDbRetry(async () =>
    db
      .select({ id: apiKeys.id, keyHash: apiKeys.keyHash })
      .from(apiKeys)
      .where(and(eq(apiKeys.id, keyId), eq(apiKeys.orgId, orgId)))
      .limit(1),
  );

  const existingRow = existing[0];
  if (!existingRow) {
    throw new ApiKeyNotFoundError();
  }
  // Already revoked: no-op for Postgres, but still remove any cache entry so
  // a repeat revoke cannot leave a stale cached record behind.
  if (existingRow.keyHash) {
    await deleteCachedApiKeyByHash(existingRow.keyHash);
  }
}
