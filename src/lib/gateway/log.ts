import { getDb } from "@/lib/db";
import { requestLogs } from "@/lib/db/schema";

export type RequestLogInput = {
  model: string | null;
  provider: string | null;
  status: number;
  latencyMs: number;
  userTag: string | null;
  featureTag: string | null;
  /**
   * Raw upstream response body. Only `usage` is read from it; it is never
   * stored. Passing the buffer lets parsing happen inside `after()`.
   */
  responseBody?: ArrayBuffer;
};

function nonNegativeInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return 0;
  }

  return Math.floor(value);
}

function extractTokenUsage(body?: ArrayBuffer): {
  promptTokens: number;
  completionTokens: number;
} {
  if (!body) {
    return { promptTokens: 0, completionTokens: 0 };
  }

  try {
    const parsed = JSON.parse(new TextDecoder().decode(body)) as {
      usage?: {
        prompt_tokens?: unknown;
        completion_tokens?: unknown;
      };
    };

    return {
      promptTokens: nonNegativeInteger(parsed?.usage?.prompt_tokens),
      completionTokens: nonNegativeInteger(parsed?.usage?.completion_tokens),
    };
  } catch {
    // Streaming/SSE or other non-JSON bodies have no usage we can read yet.
    return { promptTokens: 0, completionTokens: 0 };
  }
}

/**
 * Write one metadata-only `request_logs` row.
 *
 * This function never throws: a missing database, an insert failure, or an
 * unreadable upstream body must not affect the gateway response. It is
 * intended to run inside `after()` from `next/server`.
 */
export async function logRequest(input: RequestLogInput): Promise<void> {
  try {
    const db = getDb();
    if (!db) {
      return;
    }

    const { promptTokens, completionTokens } = extractTokenUsage(
      input.responseBody,
    );

    await db.insert(requestLogs).values({
      model: input.model,
      provider: input.provider,
      promptTokens,
      completionTokens,
      // GW-09 will calculate this from provider prices. Task 5 uses the
      // approved zero default because no models/price table exists yet.
      costInr: "0",
      latencyMs: nonNegativeInteger(input.latencyMs),
      status: nonNegativeInteger(input.status),
      userTag: input.userTag,
      featureTag: input.featureTag,
    });
  } catch {
    // Keep the message generic: no connection string, headers, prompt,
    // response content, or API key may be printed.
    console.error("[request-logging] failed to write request_logs row");
  }
}
