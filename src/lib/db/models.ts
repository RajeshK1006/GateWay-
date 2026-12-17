import { and, eq, isNotNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { withDbRetry } from "@/lib/db/errors";
import { models } from "@/lib/db/schema";

export type ModelPricingRecord = {
  id: number;
  provider: string | null;
  modelName: string | null;
  inputUsdPerM: string | null;
  outputUsdPerM: string | null;
};

export type ModelRecord = {
  provider: string;
  modelName: string;
};

function requireDb() {
  const db = getDb();
  if (!db) {
    throw new Error("Model lookup is unavailable.");
  }

  return db;
}

/**
 * Look up one model row by exact `(provider, model_name)`.
 *
 * Unlike logging's pricing lookup, routing is not best-effort: a missing
 * database or a failed query throws so the gateway can return 503 without
 * calling the provider.
 */
export async function findModel(
  provider: string,
  modelName: string,
): Promise<ModelRecord | null> {
  const db = requireDb();

  const rows = await withDbRetry(async () =>
    db
      .select({
        provider: models.provider,
        modelName: models.modelName,
      })
      .from(models)
      .where(
        and(eq(models.provider, provider), eq(models.modelName, modelName)),
      )
      .limit(1),
  );

  const row = rows[0];
  if (!row?.provider || !row.modelName) {
    return null;
  }

  return { provider: row.provider, modelName: row.modelName };
}

/**
 * List the `(provider, model_name)` pairs present in `models`.
 *
 * Callers restrict this to configured providers before building the
 * `<provider>/<model_name>` ids shown in a `model_not_found` error.
 */
export async function listModelIds(): Promise<ModelRecord[]> {
  const db = requireDb();

  const rows = await withDbRetry(async () =>
    db
      .select({
        provider: models.provider,
        modelName: models.modelName,
      })
      .from(models)
      .where(and(isNotNull(models.provider), isNotNull(models.modelName))),
  );

  const records: ModelRecord[] = [];
  for (const row of rows) {
    if (row.provider && row.modelName) {
      records.push({ provider: row.provider, modelName: row.modelName });
    }
  }

  return records;
}

export async function getModelPricing(
  provider: string | null | undefined,
  modelName: string | null | undefined,
): Promise<ModelPricingRecord | null> {
  if (!provider?.trim() || !modelName?.trim()) {
    return null;
  }

  const db = getDb();
  if (!db) {
    return null;
  }

  const rows = await db
    .select({
      id: models.id,
      provider: models.provider,
      modelName: models.modelName,
      inputUsdPerM: models.inputUsdPerM,
      outputUsdPerM: models.outputUsdPerM,
    })
    .from(models)
    .where(and(eq(models.provider, provider), eq(models.modelName, modelName)))
    .limit(2);

  if (rows.length !== 1) {
    return null;
  }

  return rows[0];
}
