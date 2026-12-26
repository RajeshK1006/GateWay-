/**
 * Shared `request_logs` fixture helper for S10 (GW-08 / DB-02).
 *
 * Inserts clearly marked `test_s10_`-prefixed rows for a given org/team/key.
 * Callers clean up with `cleanupRequestLogFixtures()` in an `after()` hook or
 * Playwright global teardown. No module-level side effects so the same helper
 * can be used by node:test suites and Playwright setup/teardown.
 */

export const TEST_S10_PREFIX = "test_s10_";

export const DEFAULT_FIXTURE_MODELS = [
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
  "test_s10_fixture_model",
];

export const DEFAULT_FIXTURE_STATUSES = [200, 201, 400, 500];

const INSERT_COLUMNS = [
  "org_id",
  "team_id",
  "key_id",
  "model",
  "provider",
  "prompt_tokens",
  "completion_tokens",
  "cost_inr",
  "latency_ms",
  "status",
  "user_tag",
  "feature_tag",
  "created_at",
];

const INSERT_CHUNK_SIZE = 20;

function fixtureProvider(model) {
  return model === "openai/gpt-oss-20b" || model === "openai/gpt-oss-120b"
    ? "groq"
    : "test";
}

function fixtureCost(index) {
  if (index % 4 === 0) {
    return "0.000000";
  }

  const micros = ((index * 7919) % 1_000_000) + 1;
  return `${Math.floor(micros / 1_000_000)}.${String(micros % 1_000_000).padStart(6, "0")}`;
}

/**
 * Find the E2E Clerk user's `users.id` and owned `org_id` in DEV.
 * Returns null when the user/org have not been provisioned yet.
 */
export async function findOwnerMembershipByClerkUserId(sql, clerkUserId) {
  const rows = await sql.query(
    `select u.id as user_id, m.org_id
       from public.users u
       join public.memberships m on m.user_id = u.id
      where u.clerk_user_id = $1 and m.role = 'owner'
      order by m.id
      limit 1`,
    [clerkUserId],
  );

  if (!rows[0]) {
    return null;
  }

  return { userId: Number(rows[0].user_id), orgId: rows[0].org_id };
}

/**
 * Seed varied metadata-only request_logs rows for an org/team/key.
 *
 * Every row's feature_tag starts with `test_s10_<fixtureRunId>_<label>`
 * (plus `_<marker>` when provided) so cleanup is exact and test data is
 * easy to identify. Rows span multiple models, statuses, dates and tags.
 */
export async function seedRequestLogFixtures(
  sql,
  {
    orgId,
    teamId = null,
    keyId = null,
    fixtureRunId,
    label = "fixtures",
    count = 55,
    models = DEFAULT_FIXTURE_MODELS,
    statuses = DEFAULT_FIXTURE_STATUSES,
    marker = null,
    baseTime = new Date(),
  },
) {
  if (!orgId) {
    throw new Error("seedRequestLogFixtures requires an orgId.");
  }
  if (!fixtureRunId) {
    throw new Error("seedRequestLogFixtures requires a fixtureRunId.");
  }
  if (count < 1) {
    throw new Error("seedRequestLogFixtures requires count >= 1.");
  }

  const prefix = `${TEST_S10_PREFIX}${fixtureRunId}_${label}`;
  const markerSuffix = marker ? `_${marker}` : "";
  const featureTag = `${prefix}${markerSuffix}`;
  const rows = [];

  for (let index = 0; index < count; index += 1) {
    const model = models.length > 0 ? models[index % models.length] : null;
    const status = statuses.length > 0 ? statuses[index % statuses.length] : null;
    const isSuccess = status !== null && status >= 200 && status < 300;
    // Insert oldest rows first so the newest id is also the newest timestamp.
    const ageIndex = count - 1 - index;
    const createdMinutesAgo =
      ageIndex * 18 * 60 + (ageIndex % 3) * 7 + (ageIndex % 5) * 11;
    const createdAt = new Date(
      baseTime.getTime() - createdMinutesAgo * 60 * 1000,
    );
    const userTag = `${TEST_S10_PREFIX}${fixtureRunId}_${label}${markerSuffix}_user_${index % 4}`;

    rows.push([
      orgId,
      teamId,
      keyId,
      model,
      model ? fixtureProvider(model) : null,
      isSuccess ? (index + 1) * 17 : 0,
      isSuccess ? (index % 7) * 5 : 0,
      fixtureCost(index),
      40 + index * 11,
      status,
      userTag,
      featureTag,
      createdAt.toISOString(),
    ]);
  }

  for (let start = 0; start < rows.length; start += INSERT_CHUNK_SIZE) {
    const chunk = rows.slice(start, start + INSERT_CHUNK_SIZE);
    const params = chunk.flat();
    const placeholders = chunk
      .map((_, rowIndex) => {
        const offset = rowIndex * INSERT_COLUMNS.length;
        const values = INSERT_COLUMNS.map((__, columnIndex) => {
          const placeholder = `$${offset + columnIndex + 1}`;
          return columnIndex === INSERT_COLUMNS.length - 1
            ? `${placeholder}::timestamptz`
            : placeholder;
        });
        return `(${values.join(", ")})`;
      })
      .join(", ");

    await sql.query(
      `insert into public.request_logs (${INSERT_COLUMNS.join(", ")})
       values ${placeholders}`,
      params,
    );
  }

  return { prefix, featureTag, count };
}

/**
 * Insert one unowned (org_id NULL) fixture row to prove old/legacy rows are
 * hidden from org-scoped `/logs`.
 */
export async function insertUnownedLogFixture(
  sql,
  {
    fixtureRunId,
    label = "unowned",
    marker = null,
    model = null,
    status = 200,
  },
) {
  if (!fixtureRunId) {
    throw new Error("insertUnownedLogFixture requires a fixtureRunId.");
  }

  const prefix = `${TEST_S10_PREFIX}${fixtureRunId}_${label}`;
  const markerSuffix = marker ? `_${marker}` : "";
  const featureTag = `${prefix}${markerSuffix}`;

  const rows = await sql.query(
    `insert into public.request_logs
       (org_id, team_id, key_id, model, provider, prompt_tokens,
        completion_tokens, cost_inr, latency_ms, status, user_tag,
        feature_tag)
     values
       (null, null, null, $1, $2, 0, 0, '0.000000', 10, $3, $4, $5)
     returning id`,
    [
      model,
      model ? fixtureProvider(model) : null,
      status,
      `${TEST_S10_PREFIX}${fixtureRunId}_${label}${markerSuffix}_user`,
      featureTag,
    ],
  );

  return { id: Number(rows[0].id), prefix, featureTag };
}

/**
 * Delete all fixture rows whose feature_tag starts with the given prefix.
 */
export async function cleanupRequestLogFixtures(sql, prefix) {
  if (!prefix) {
    return 0;
  }

  const rows = await sql.query(
    `delete from public.request_logs
      where feature_tag is not null
        and left(feature_tag, length($1)) = $1
      returning id`,
    [prefix],
  );

  return rows.length;
}
