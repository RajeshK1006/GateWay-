import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sql } from "../helpers/test-logs-helpers.mjs";

const CONSTRAINT_NAME = "models_provider_model_name_unique";
const EXPECTED_CONSTRAINT_DEFINITION =
  "UNIQUE NULLS NOT DISTINCT (provider, model_name)";
const EXPECTED_INDEX_DEFINITION =
  "CREATE UNIQUE INDEX models_provider_model_name_unique ON public.models USING btree (provider, model_name) NULLS NOT DISTINCT";

function normalizedColumns(value) {
  if (Array.isArray(value)) {
    return value;
  }

  return String(value)
    .replace(/^\{|\}$/g, "")
    .split(",");
}

describe(
  "model pricing uniqueness (read-only, DEV database)",
  { concurrency: false },
  () => {
    it("GW-09: models(provider, model_name) has the approved unique constraint", async () => {
      const rows = await sql.query(
        `select c.conname as constraint_name,
                c.contype as constraint_type,
                ix.indexrelid::regclass::text as index_name,
                ix.indisunique as is_unique,
                ix.indnullsnotdistinct as nulls_not_distinct,
                pg_get_constraintdef(c.oid) as constraint_definition,
                pg_get_indexdef(ix.indexrelid) as index_definition,
                (select array_agg(a.attname order by k.ord)
                   from unnest(c.conkey) with ordinality as k(attnum, ord)
                   join pg_attribute a
                     on a.attrelid = c.conrelid and a.attnum = k.attnum) as columns
           from pg_constraint c
           join pg_class t on t.oid = c.conrelid
           join pg_namespace n on n.oid = t.relnamespace
           join pg_index ix on ix.indexrelid = c.conindid
          where n.nspname = 'public'
            and t.relname = 'models'
            and c.conname = $1`,
        [CONSTRAINT_NAME],
      );

      assert.equal(
        rows.length,
        1,
        `expected exactly one constraint named ${CONSTRAINT_NAME} on public.models`,
      );

      const constraint = rows[0];
      assert.equal(constraint.constraint_name, CONSTRAINT_NAME);
      assert.equal(constraint.constraint_type, "u");
      assert.equal(constraint.is_unique, true);
      assert.equal(constraint.nulls_not_distinct, true);
      assert.deepEqual(normalizedColumns(constraint.columns), [
        "provider",
        "model_name",
      ]);
      assert.equal(
        constraint.constraint_definition,
        EXPECTED_CONSTRAINT_DEFINITION,
      );
      assert.equal(constraint.index_definition, EXPECTED_INDEX_DEFINITION);
    });

    it("GW-09: seeded model pricing has no duplicate provider/model groups", async () => {
      const duplicates = await sql.query(
        `select provider, model_name, count(*)::int as row_count
           from public.models
          group by provider, model_name
         having count(*) > 1
          order by provider, model_name`,
      );

      assert.deepEqual(
        duplicates,
        [],
        "public.models must not contain duplicate provider/model rows",
      );
    });
  },
);
