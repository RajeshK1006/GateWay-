import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

/**
 * Lazily create the Drizzle client.
 *
 * Logging is best-effort. If DATABASE_URL is missing or blank, callers get
 * `null` and should skip database work instead of failing the request.
 */
function createDb() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    return null;
  }

  return drizzle({ client: neon(url), schema });
}

let db: ReturnType<typeof createDb> | null = null;

export function getDb() {
  if (db) {
    return db;
  }

  db = createDb();
  return db;
}
