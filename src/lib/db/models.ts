import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { models } from "@/lib/db/schema";

export type ModelPricingRecord = {
  id: number;
  provider: string | null;
  modelName: string | null;
  inputUsdPerM: string | null;
  outputUsdPerM: string | null;
};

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
