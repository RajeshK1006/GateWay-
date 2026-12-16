/**
 * Repeatable seed for GW-09 model pricing records.
 *
 * Run with: node --env-file=.env.local scripts/seed-models.mjs
 * (Requires explicit approval before running against any database.)
 *
 * The approved unique constraint prevents duplicate (provider, model_name)
 * rows, so this script finds rows by (provider, model_name). It updates exactly
 * one matching row, inserts when no row exists and keeps a defensive duplicate
 * abort. It does not protect against concurrent executions.
 */
import { neon } from "@neondatabase/serverless";

const databaseUrl = process.env.DATABASE_URL?.trim();

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required to seed model pricing.");
}

const sql = neon(databaseUrl);

const seedRows = [
  {
    provider: "groq",
    modelName: "openai/gpt-oss-20b",
    inputUsdPerM: "0.075000",
    outputUsdPerM: "0.300000",
  },
  {
    provider: "groq",
    modelName: "openai/gpt-oss-120b",
    inputUsdPerM: "0.150000",
    outputUsdPerM: "0.600000",
  },
];

async function seedRow(row) {
  const existing = await sql.query(
    `select id::text as id
       from public.models
      where provider = $1 and model_name = $2`,
    [row.provider, row.modelName],
  );

  if (existing.length > 1) {
    throw new Error(
      `Duplicate pricing rows found for ${row.provider}/${row.modelName}; aborting.`,
    );
  }

  if (existing.length === 1) {
    await sql.query(
      `update public.models
          set input_usd_per_m = $2,
              output_usd_per_m = $3
        where id = $1::bigint`,
      [existing[0].id, row.inputUsdPerM, row.outputUsdPerM],
    );
    console.log(`Updated pricing for ${row.provider}/${row.modelName}`);
    return;
  }

  await sql.query(
    `insert into public.models
       (provider, model_name, input_usd_per_m, output_usd_per_m)
     values ($1, $2, $3, $4)`,
    [row.provider, row.modelName, row.inputUsdPerM, row.outputUsdPerM],
  );
  console.log(`Inserted pricing for ${row.provider}/${row.modelName}`);
}

for (const row of seedRows) {
  await seedRow(row);
}

console.log("Model pricing seed complete.");
