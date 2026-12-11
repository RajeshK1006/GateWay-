import { neon } from "@neondatabase/serverless";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.error(
    "DATABASE_URL is not configured. Set it in .env.local (local only) before running this check.",
  );
  process.exit(1);
}

async function main() {
  try {
    const sql = neon(databaseUrl);
    const rows = await sql`SELECT 1 AS ok`;

    const okValue = rows?.[0]?.ok;
    if (okValue !== 1) {
      console.error("Database connectivity check failed: unexpected query result.");
      process.exit(1);
    }

    console.log("Database connectivity check passed (SELECT 1).");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    // Print only a safe error message; never print DATABASE_URL or credentials.
    console.error(`Database connectivity check failed: ${message}`);
    process.exit(1);
  }
}

await main();
