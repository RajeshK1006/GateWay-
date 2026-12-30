/**
 * Shared S11/S12 `request_logs` fixture helper.
 *
 * Inserts clearly marked `test_s11_`- or `test_s12_`-prefixed rows for a
 * given org/team/key. Callers clean up with `cleanupDashboardFixtures()` in an
 * `after()` hook or Playwright global teardown. No module-level side effects
 * so the same helper can be used by node:test suites and Playwright
 * setup/teardown.
 */

export const TEST_S11_PREFIX = "test_s11_";
export const TEST_S12_PREFIX = "test_s12_";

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

/**
 * Seed explicit dashboard fixture rows for an org. Every row's feature_tag
 * starts with `<featureTagPrefix><fixtureRunId>_<label>` so cleanup is exact.
 * Row-level `teamId`, `userTag`, `model` and `provider` override the defaults
 * (including explicit nulls for untagged/null-model fixture cases).
 */
export async function seedDashboardFixtures(
  sql,
  {
    orgId,
    teamId = null,
    keyId = null,
    fixtureRunId,
    label = "fixtures",
    featureTagPrefix = TEST_S11_PREFIX,
    rows,
  },
) {
  if (!orgId) {
    throw new Error("seedDashboardFixtures requires an orgId.");
  }
  if (!fixtureRunId) {
    throw new Error("seedDashboardFixtures requires a fixtureRunId.");
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("seedDashboardFixtures requires at least one row.");
  }

  const prefix = `${featureTagPrefix}${fixtureRunId}_${label}`;
  const params = [];

  for (const row of rows) {
    const createdAt =
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : new Date(row.createdAt).toISOString();
    const status = row.status ?? 200;
    const isSuccess = status >= 200 && status < 300;
    const rowTeamId = row.teamId === undefined ? teamId : row.teamId;
    const rowKeyId = row.keyId === undefined ? keyId : row.keyId;
    const rowModel =
      row.model === undefined ? "openai/gpt-oss-20b" : row.model;
    const rowProvider = row.provider === undefined ? "groq" : row.provider;
    const rowUserTag =
      row.userTag === undefined ? `${prefix}_user` : row.userTag;

    params.push([
      orgId,
      rowTeamId,
      rowKeyId,
      rowModel,
      rowProvider,
      isSuccess ? (row.promptTokens ?? 100) : 0,
      isSuccess ? (row.completionTokens ?? 50) : 0,
      row.costInr,
      100,
      status,
      rowUserTag,
      prefix,
      createdAt,
    ]);
  }

  for (let start = 0; start < params.length; start += INSERT_CHUNK_SIZE) {
    const chunk = params.slice(start, start + INSERT_CHUNK_SIZE);
    const flat = chunk.flat();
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
      flat,
    );
  }

  return { prefix, featureTag: prefix, count: rows.length };
}

/**
 * Delete all dashboard fixture rows whose feature_tag starts with the given
 * prefix (S11 and S12).
 */
export async function cleanupDashboardFixtures(sql, prefix) {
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
