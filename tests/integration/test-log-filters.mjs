/**
 * Filter-specific coverage for `/logs`.
 *
 * Two layers:
 *   1. Pure URL/validation rules from `src/lib/logs/filters.ts` (no DB).
 *   2. Read-only integration behavior against the DEV database (DB-03):
 *      exact model/status, inclusive IST dates, search fields, literal
 *      wildcards, AND combination, invalid values and pagination state.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
  buildLogsHref,
  hasActiveFilters,
  LOGS_SEARCH_MAX_LENGTH,
  parseRequestLogFilters,
  toIstStartOfDay,
  toIstStartOfNextDay,
} from "../../src/lib/logs/filters.ts";
import {
  assertNoSecrets,
  fetchLogsPage,
  getE2eOwnerOrg,
  PAGE_SIZE,
  readLogSummary,
  runId,
  sql,
  startNextServer,
} from "../helpers/test-logs-helpers.mjs";
import {
  cleanupRequestLogFixtures,
  seedRequestLogFixtures,
} from "../helpers/request-log-fixtures.mjs";

function formatIstDate(date) {
  // en-CA formats as YYYY-MM-DD, matching the date inputs.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function istStartOfDay(dateString) {
  return new Date(`${dateString}T00:00:00+05:30`);
}

function istStartOfNextDay(dateString) {
  return new Date(istStartOfDay(dateString).getTime() + 24 * 60 * 60 * 1000);
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

/**
 * Independently compute the IDs the page should return for a filter set, using
 * the same IST-inclusive and newest-first rules as the application.
 */
async function expectedLogIds(
  orgId,
  {
    model = null,
    status = null,
    from = null,
    to = null,
    q = null,
    page = 1,
  } = {},
) {
  assert.ok(orgId, "expectedLogIds requires an orgId");
  const params = [orgId];
  const conditions = [`org_id = $${params.length}`];

  if (model !== null) {
    params.push(model);
    conditions.push(`model = $${params.length}`);
  }

  if (status !== null) {
    params.push(status);
    conditions.push(`status = $${params.length}`);
  }

  if (from !== null) {
    params.push(istStartOfDay(from).toISOString());
    conditions.push(`created_at >= $${params.length}::timestamptz`);
  }

  if (to !== null) {
    params.push(istStartOfNextDay(to).toISOString());
    conditions.push(`created_at < $${params.length}::timestamptz`);
  }

  if (q !== null) {
    params.push(`%${escapeLike(q)}%`);
    const index = params.length;
    conditions.push(
      `(model ilike $${index} or user_tag ilike $${index} or feature_tag ilike $${index})`,
    );
  }

  const where = ` where ${conditions.join(" and ")}`;
  params.push(PAGE_SIZE);
  const limitIndex = params.length;
  params.push((page - 1) * PAGE_SIZE);
  const offsetIndex = params.length;

  const rows = await sql.query(
    `select id from public.request_logs${where} order by id desc limit $${limitIndex} offset $${offsetIndex}`,
    params,
  );

  return rows.map((row) => Number(row.id));
}

function filterQuery(values) {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined) {
      params.set(key, String(value));
    }
  }

  const query = params.toString();
  return query ? `?${query}` : "";
}

function parseLogIds(html) {
  return [...html.matchAll(/data-log-id="(\d+)"/g)].map((match) =>
    Number(match[1]),
  );
}

async function fetchFilteredLogs(server, values) {
  const result = await fetchLogsPage(server, filterQuery(values));

  return { ...result, ids: parseLogIds(result.html) };
}

async function readFilterContext(orgId) {
  assert.ok(orgId, "readFilterContext requires an orgId");
  const [
    newestRows,
    modelRows,
    statusRows,
    latestModel,
    latestUserTag,
    latestFeatureTag,
  ] = await Promise.all([
    sql.query(
      `select id, model, status, user_tag, feature_tag, created_at
         from public.request_logs
        where org_id = $1
        order by id desc
        limit 1`,
      [orgId],
    ),
    sql.query(
      `select distinct model from public.request_logs
        where org_id = $1 and model is not null order by model`,
      [orgId],
    ),
    sql.query(
      `select distinct status from public.request_logs
        where org_id = $1 and status is not null order by status`,
      [orgId],
    ),
    sql.query(
      `select id, model from public.request_logs
        where org_id = $1 and model is not null order by id desc limit 1`,
      [orgId],
    ),
    sql.query(
      `select id, user_tag from public.request_logs
        where org_id = $1 and user_tag is not null order by id desc limit 1`,
      [orgId],
    ),
    sql.query(
      `select id, feature_tag from public.request_logs
        where org_id = $1 and feature_tag is not null order by id desc limit 1`,
      [orgId],
    ),
  ]);

  const newest = newestRows[0];

  return {
    newest: newest
      ? {
          id: Number(newest.id),
          model: newest.model,
          status: newest.status,
          userTag: newest.user_tag,
          featureTag: newest.feature_tag,
          createdAt: new Date(newest.created_at),
        }
      : null,
    models: modelRows.map((row) => row.model),
    statuses: statusRows.map((row) => row.status),
    modelSample: latestModel[0]
      ? { id: Number(latestModel[0].id), value: latestModel[0].model }
      : null,
    userTagSample: latestUserTag[0]
      ? { id: Number(latestUserTag[0].id), value: latestUserTag[0].user_tag }
      : null,
    featureTagSample: latestFeatureTag[0]
      ? {
          id: Number(latestFeatureTag[0].id),
          value: latestFeatureTag[0].feature_tag,
        }
      : null,
    allIds: await expectedLogIds(orgId),
  };
}

describe(
  "request log filters (read-only, DEV database)",
  { concurrency: false },
  () => {
    let server;
    let summary;
    let filtersData;
    let orgId;
    let fixturePrefix;

    before(async () => {
      server = await startNextServer();
      const owner = await getE2eOwnerOrg(server);
      orgId = owner.orgId;

      const seeded = await seedRequestLogFixtures(sql, {
        orgId,
        fixtureRunId: runId,
        label: "log_filters",
        count: 55,
      });
      fixturePrefix = seeded.prefix;

      summary = await readLogSummary(orgId);
      filtersData = await readFilterContext(orgId);
    });

    after(async () => {
      await cleanupRequestLogFixtures(sql, fixturePrefix);
      await server?.stop();
    });

    it("DB-03: model filter returns exactly that model", async () => {
      assert.ok(filtersData.models.length > 0);
      const model = filtersData.models[0];
      const expected = await expectedLogIds(orgId, { model });
      const result = await fetchFilteredLogs(server, { model });

      assert.equal(result.status, 200);
      assertNoSecrets(result.html);
      assert.deepEqual(result.ids, expected);
      assert.ok(result.html.includes("Active filters"));
      assert.ok(result.html.includes(`model ${model}`));
    });

    it("DB-03: status filter returns exactly that status", async () => {
      assert.ok(filtersData.statuses.length > 0);
      const status = filtersData.statuses[0];
      const expected = await expectedLogIds(orgId, { status });
      const result = await fetchFilteredLogs(server, { status });

      assert.equal(result.status, 200);
      assertNoSecrets(result.html);
      assert.deepEqual(result.ids, expected);
      assert.ok(result.html.includes(`status ${status}`));
    });

    it("DB-03: from date uses inclusive IST start-of-day", async () => {
      assert.ok(filtersData.newest, "expected at least one seeded log row");

      const from = formatIstDate(filtersData.newest.createdAt);
      const expected = await expectedLogIds(orgId, { from });
      const result = await fetchFilteredLogs(server, { from });

      assert.equal(result.status, 200);
      assert.deepEqual(result.ids, expected);
      assert.ok(expected.includes(filtersData.newest.id));
    });

    it("DB-03: to date includes the whole selected IST day", async () => {
      assert.ok(filtersData.newest, "expected at least one seeded log row");

      const to = formatIstDate(filtersData.newest.createdAt);
      const expected = await expectedLogIds(orgId, { to });
      const result = await fetchFilteredLogs(server, { to });

      assert.equal(result.status, 200);
      assert.deepEqual(result.ids, expected);
      assert.ok(expected.includes(filtersData.newest.id));
    });

    it("DB-03: from and to on the same day are both inclusive", async () => {
      assert.ok(filtersData.newest, "expected at least one seeded log row");

      const date = formatIstDate(filtersData.newest.createdAt);
      const expected = await expectedLogIds(orgId, { from: date, to: date });
      const result = await fetchFilteredLogs(server, { from: date, to: date });

      assert.equal(result.status, 200);
      assert.deepEqual(result.ids, expected);
      assert.ok(result.ids.includes(filtersData.newest.id));
    });

    it("DB-03: search matches model names", async () => {
      const sample = filtersData.modelSample;
      assert.ok(sample, "expected a seeded model sample");

      const expected = await expectedLogIds(orgId, { q: sample.value });
      const result = await fetchFilteredLogs(server, { q: sample.value });

      assert.equal(result.status, 200);
      assert.deepEqual(result.ids, expected);

      if (expected.length < PAGE_SIZE) {
        assert.ok(expected.includes(sample.id));
      }
    });

    it("DB-03: search matches user tags", async () => {
      const sample = filtersData.userTagSample;
      assert.ok(sample, "expected a seeded user tag sample");

      const expected = await expectedLogIds(orgId, { q: sample.value });
      const result = await fetchFilteredLogs(server, { q: sample.value });

      assert.equal(result.status, 200);
      assert.deepEqual(result.ids, expected);

      if (expected.length < PAGE_SIZE) {
        assert.ok(expected.includes(sample.id));
      }
    });

    it("DB-03: search matches feature tags", async () => {
      const sample = filtersData.featureTagSample;
      assert.ok(sample, "expected a seeded feature tag sample");

      const expected = await expectedLogIds(orgId, { q: sample.value });
      const result = await fetchFilteredLogs(server, { q: sample.value });

      assert.equal(result.status, 200);
      assert.deepEqual(result.ids, expected);

      if (expected.length < PAGE_SIZE) {
        assert.ok(expected.includes(sample.id));
      }
    });

    it("DB-03: search treats %, _ and backslash literally", async () => {
      for (const term of ["%", "_", "\\"]) {
        const expected = await expectedLogIds(orgId, { q: term });
        const result = await fetchFilteredLogs(server, { q: term });

        assert.equal(result.status, 200);
        assert.deepEqual(result.ids, expected, `literal search for ${term}`);

        // If a term matches fewer rows than a full page, an unescaped wildcard
        // would incorrectly return the whole table. Seeded fixture tags all
        // contain the `test_s10_` prefix, so a literal `_` legitimately matches
        // every fixture row.
        if (expected.length < summary.count && expected.length < PAGE_SIZE) {
          assert.notDeepEqual(result.ids, filtersData.allIds);
        }
      }
    });

    it("DB-03: combined filters are applied with AND", async () => {
      const row = filtersData.newest;
      assert.ok(
        row && row.model && row.status !== null && row.userTag,
        "expected a seeded row with model, status and user tag",
      );

      const date = formatIstDate(row.createdAt);
      const values = {
        model: row.model,
        status: row.status,
        from: date,
        to: date,
        q: row.userTag,
      };
      const expected = await expectedLogIds(orgId, values);
      const result = await fetchFilteredLogs(server, values);

      assert.equal(result.status, 200);
      assert.deepEqual(result.ids, expected);

      if (expected.length < PAGE_SIZE) {
        assert.ok(expected.includes(row.id));
      }
    });

    it("DB-03: no matches shows a clear empty state with a reset action", async () => {
      const result = await fetchFilteredLogs(server, {
        q: `no-match-${runId}`,
      });

      assert.equal(result.status, 200);
      assert.deepEqual(result.ids, []);
      assert.ok(result.html.includes("No request logs match these filters"));
      assert.ok(result.html.includes("Clear filters"));
      assert.ok(result.html.includes('href="/logs"'));
      assertNoSecrets(result.html);
    });

    it("DB-03: invalid filter values safely fall back to unfiltered results", async () => {
      const queries = [
        { status: "999", from: "2026-02-30", to: "not-a-date", page: "abc" },
        { status: "abc", from: "2026-13-01", page: "0" },
        { model: "x".repeat(101), to: "2026-00-10", page: "-3" },
      ];

      for (const values of queries) {
        const result = await fetchFilteredLogs(server, values);

        assert.equal(result.status, 200);
        assert.deepEqual(result.ids, filtersData.allIds);
        assert.equal(result.html.includes("Invalid date range"), false);
        assertNoSecrets(result.html);
      }
    });

    it("DB-03: from later than to reports an invalid range and returns no rows", async () => {
      assert.ok(filtersData.newest, "expected at least one seeded log row");

      const from = formatIstDate(filtersData.newest.createdAt);
      const earlier = new Date(
        filtersData.newest.createdAt.getTime() - 2 * 24 * 60 * 60 * 1000,
      );
      const to = formatIstDate(earlier);

      const result = await fetchFilteredLogs(server, { from, to });

      assert.equal(result.status, 200);
      assert.deepEqual(result.ids, []);
      assert.ok(result.html.includes("Invalid date range"));
      assert.ok(result.html.includes("Clear dates"));
      assertNoSecrets(result.html);
    });

    it("DB-03: pagination keeps the active filters", async () => {
      assert.ok(filtersData.statuses.length > 0);
      const status = filtersData.statuses[0];
      const expected = await expectedLogIds(orgId, { status, page: 2 });
      const result = await fetchFilteredLogs(server, { status, page: 2 });

      assert.equal(result.status, 200);
      assert.deepEqual(result.ids, expected);

      // Whether page 2 has rows or is empty, its navigation links must keep
      // the status filter and drop the page parameter.
      const firstPageHref = buildLogsHref(
        { q: null, model: null, status, from: null, to: null },
        1,
      );

      assert.ok(result.html.includes(`href="${firstPageHref}"`));
    });

    it("DB-03: unfiltered page has no active filter summary", async () => {
      const result = await fetchFilteredLogs(server, {});

      assert.equal(result.status, 200);
      assert.deepEqual(result.ids, filtersData.allIds);
      assert.equal(result.html.includes("Active filters"), false);
    });
  },
);

describe("request log filter URL rules", { concurrency: false }, () => {
  it("builds canonical URLs, preserves filters on page 2 and resets to page 1", () => {
    const filters = {
      q: "gpt oss",
      model: "stub-model",
      status: 200,
      from: "2026-12-01",
      to: "2026-12-12",
    };

    assert.equal(
      buildLogsHref(filters),
      "/logs?q=gpt+oss&model=stub-model&status=200&from=2026-12-01&to=2026-12-12",
    );
    assert.equal(
      buildLogsHref(filters, 2),
      "/logs?q=gpt+oss&model=stub-model&status=200&from=2026-12-01&to=2026-12-12&page=2",
    );
    assert.equal(
      buildLogsHref({
        q: null,
        model: null,
        status: null,
        from: null,
        to: null,
      }),
      "/logs",
    );
  });

  it("validates and trims the supported filter parameters", () => {
    const parsed = parseRequestLogFilters({
      q: `  ${"a".repeat(LOGS_SEARCH_MAX_LENGTH + 20)}  `,
      model: "  stub-model  ",
      status: "200",
      from: "2026-12-12",
      to: "2026-12-13",
    });

    assert.equal(parsed.filters.q.length, LOGS_SEARCH_MAX_LENGTH);
    assert.equal(parsed.filters.model, "stub-model");
    assert.equal(parsed.filters.status, 200);
    assert.equal(parsed.fromDate.toISOString(), "2026-12-11T18:30:00.000Z");
    assert.equal(
      parsed.toDateExclusive.toISOString(),
      "2026-12-13T18:30:00.000Z",
    );
    assert.equal(parsed.invalidDateRange, false);
    assert.equal(hasActiveFilters(parsed.filters), true);
  });

  it("ignores malformed values and flags a reversed date range", () => {
    const parsed = parseRequestLogFilters({
      q: "   ",
      model: "x".repeat(101),
      status: "99",
      from: "2026-02-30",
      to: "2026-12-12",
    });

    assert.deepEqual(parsed.filters, {
      q: null,
      model: null,
      status: null,
      from: null,
      to: "2026-12-12",
    });

    const outOfRange = parseRequestLogFilters({ status: "600" });
    assert.equal(outOfRange.filters.status, null);

    const reversed = parseRequestLogFilters({
      from: "2026-12-12",
      to: "2026-12-01",
    });

    assert.equal(reversed.invalidDateRange, true);
    // Dates are reported as given, never silently swapped.
    assert.equal(reversed.filters.from, "2026-12-12");
    assert.equal(reversed.filters.to, "2026-12-01");
  });

  it("uses the first value when a parameter is repeated", () => {
    const parsed = parseRequestLogFilters({
      status: ["200", "400"],
      model: ["first-model", "second-model"],
    });

    assert.equal(parsed.filters.status, 200);
    assert.equal(parsed.filters.model, "first-model");
  });

  it("converts inclusive IST dates to UTC boundaries", () => {
    assert.equal(
      toIstStartOfDay("2026-12-12").toISOString(),
      "2026-12-11T18:30:00.000Z",
    );
    assert.equal(
      toIstStartOfNextDay("2026-12-12").toISOString(),
      "2026-12-12T18:30:00.000Z",
    );
  });
});
