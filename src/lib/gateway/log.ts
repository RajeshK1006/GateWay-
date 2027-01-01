import { getDb } from "@/lib/db";
import { describeDbError, withDbRetry } from "@/lib/db/errors";
import { getModelPricing } from "@/lib/db/models";
import { requestLogs } from "@/lib/db/schema";
import { calculateCostInr, parseUsdToInr } from "@/lib/gateway/cost";
import { extractTokenUsage, nonNegativeInteger } from "@/lib/gateway/usage";

export type RequestLogResult = {
  costInr: string;
};

export type RequestLogInput = {
  model: string | null;
  provider: string | null;
  status: number;
  latencyMs: number;
  userTag: string | null;
  featureTag: string | null;
  orgId?: string | null;
  teamId?: string | null;
  keyId?: string | null;
  /**
   * Raw upstream response body. Only `usage` is read from it; it is never
   * stored. Passing the buffer lets parsing happen inside `after()`.
   */
  responseBody?: ArrayBuffer;
};

async function resolveCostInr(input: {
  provider: string | null;
  model: string | null;
  promptTokens: number;
  completionTokens: number;
}): Promise<string> {
  const usdToInr = parseUsdToInr(process.env.USD_TO_INR);
  if (usdToInr === null) {
    console.warn(
      "[request-logging] USD_TO_INR is missing or invalid; recording cost_inr=0",
    );
    return "0.000000";
  }

  try {
    const pricing = await getModelPricing(input.provider, input.model);
    if (!pricing) {
      console.warn(
        "[request-logging] model pricing not found; recording cost_inr=0",
      );
      return "0.000000";
    }

    const result = calculateCostInr(
      {
        inputUsdPerM: pricing.inputUsdPerM,
        outputUsdPerM: pricing.outputUsdPerM,
      },
      {
        promptTokens: input.promptTokens,
        completionTokens: input.completionTokens,
      },
      usdToInr,
    );

    if (result.reason) {
      console.warn(
        "[request-logging] cost calculation unavailable; recording cost_inr=0",
      );
      return "0.000000";
    }

    return result.costInr;
  } catch (error) {
    console.warn(
      `[request-logging] pricing lookup failed (${describeDbError(error)}); recording cost_inr=0`,
    );
    return "0.000000";
  }
}

/**
 * Write one metadata-only `request_logs` row.
 *
 * This function never throws: a missing database, an insert failure, or an
 * unreadable upstream body must not affect the gateway response. It is
 * intended to run inside `after()` from `next/server`.
 */
export async function logRequest(
  input: RequestLogInput,
): Promise<RequestLogResult | null> {
  try {
    const db = getDb();
    if (!db) {
      return null;
    }

    const { promptTokens, completionTokens } = extractTokenUsage(
      input.provider,
      input.responseBody,
    );
    const costInr = await resolveCostInr({
      provider: input.provider,
      model: input.model,
      promptTokens,
      completionTokens,
    });

    await withDbRetry(async () => {
      await db.insert(requestLogs).values({
        orgId: input.orgId ?? null,
        teamId: input.teamId ?? null,
        keyId: input.keyId ?? null,
        model: input.model,
        provider: input.provider,
        promptTokens,
        completionTokens,
        costInr,
        latencyMs: nonNegativeInteger(input.latencyMs),
        status: nonNegativeInteger(input.status),
        userTag: input.userTag,
        featureTag: input.featureTag,
      });
    });

    // The exact cost string written above is returned so the gateway can
    // increment the team budget counter by the same value.
    return { costInr };
  } catch (error) {
    // Keep the message safe: no connection string, headers, prompt, response
    // content, or API key may be printed.
    console.error(
      `[request-logging] failed to write request_logs row (${describeDbError(error)})`,
    );
    return null;
  }
}
