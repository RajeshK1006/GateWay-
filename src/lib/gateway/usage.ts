/**
 * Provider usage normalisation for GW-08/GW-09 logging.
 *
 * This is the one place that knows provider-specific usage shapes before they
 * are written to `request_logs` and costed:
 * - Gemini's OpenAI-compatible endpoint reports hidden thinking tokens in
 *   `total_tokens` but not in `completion_tokens`. Gemini bills thinking tokens
 *   as output tokens, so completion tokens are `max(completion_tokens,
 *   total_tokens - prompt_tokens)` for Gemini.
 * - Groq and OpenAI already include reasoning tokens in `completion_tokens`;
 *   their usage is used as-is.
 */

export type TokenUsage = {
  promptTokens: number;
  completionTokens: number;
};

type RawUsage = {
  prompt_tokens?: unknown;
  completion_tokens?: unknown;
  total_tokens?: unknown;
};

export function nonNegativeInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return 0;
  }

  return Math.floor(value);
}

export function normalizeUsage(
  provider: string | null | undefined,
  usage: RawUsage | null | undefined,
): TokenUsage {
  const promptTokens = nonNegativeInteger(usage?.prompt_tokens);
  const completionTokens = nonNegativeInteger(usage?.completion_tokens);

  if (provider === "gemini") {
    const totalTokens = nonNegativeInteger(usage?.total_tokens);
    return {
      promptTokens,
      completionTokens: Math.max(completionTokens, totalTokens - promptTokens),
    };
  }

  return { promptTokens, completionTokens };
}

export function extractTokenUsage(
  provider: string | null | undefined,
  body?: ArrayBuffer,
): TokenUsage {
  if (!body) {
    return { promptTokens: 0, completionTokens: 0 };
  }

  try {
    const parsed = JSON.parse(new TextDecoder().decode(body)) as {
      usage?: RawUsage;
    };

    return normalizeUsage(provider, parsed?.usage);
  } catch {
    // Streaming/SSE or other non-JSON bodies have no usage we can read yet.
    return { promptTokens: 0, completionTokens: 0 };
  }
}
