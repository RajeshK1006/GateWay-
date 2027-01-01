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

// Prices checked 2026-12-28 from official provider pages (gemini-3.6-flash re-checked 2027-01-01):
// - Groq: https://console.groq.com/docs/models and per-model pages
// - Gemini: https://ai.google.dev/gemini-api/docs/pricing
// See docs/database.md for per-row source URLs and dates.
const seedRows = [
  {
    provider: "groq",
    modelName: "openai/gpt-oss-20b",
    inputUsdPerM: "0.170000",
    outputUsdPerM: "0.360000",
  },
  {
    provider: "groq",
    modelName: "openai/gpt-oss-120b",
    inputUsdPerM: "0.330000",
    outputUsdPerM: "0.710000",
  },
  {
    provider: "groq",
    modelName: "qwen/qwen3.8-27b",
    inputUsdPerM: "0.800000",
    outputUsdPerM: "4.000000",
  },
  {
    provider: "gemini",
    modelName: "gemini-3-flash-preview",
    inputUsdPerM: "0.500000",
    outputUsdPerM: "3.000000",
  },
  {
    provider: "gemini",
    modelName: "gemini-3.1-flash-lite",
    inputUsdPerM: "0.250000",
    outputUsdPerM: "1.500000",
  },
  {
    provider: "gemini",
    modelName: "gemini-3.5-flash-lite",
    inputUsdPerM: "0.300000",
    outputUsdPerM: "2.500000",
  },
  {
    provider: "gemini",
    modelName: "gemini-3.6-flash",
    inputUsdPerM: "1.500000",
    outputUsdPerM: "7.500000",
  },
  {
    provider: "gemini",
    modelName: "gemini-4-hydrogen",
    inputUsdPerM: "1.500000",
    outputUsdPerM: "7.500000",
  },
  {
    provider: "gemini",
    modelName: "gemini-helium",
    inputUsdPerM: "1.500000",
    outputUsdPerM: "7.500000",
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
