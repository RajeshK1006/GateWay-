import { after } from "next/server";
import type { ApiKeyLookupRecord } from "@/lib/db/api-keys";
import { describeDbError } from "@/lib/db/errors";
import {
  findModel,
  listModelIds,
  type ModelRecord,
} from "@/lib/db/models";
import {
  BUDGET_ERROR_CODE,
  BUDGET_ERROR_MESSAGE,
  BUDGET_ERROR_TYPE,
  BUDGET_UNAVAILABLE_CODE,
  BUDGET_UNAVAILABLE_MESSAGE,
  BUDGET_UNAVAILABLE_TYPE,
} from "@/lib/gateway/budget";
import {
  checkTeamBudget,
  incrementTeamBudgetCounter,
  type BudgetCheckResult,
} from "@/lib/gateway/budget-guard";
import { findGatewayApiKeyByHash } from "@/lib/gateway/key-lookup";
import { logRequest } from "@/lib/gateway/log";
import {
  getProviderConfig,
  isConfiguredProvider,
} from "@/lib/gateway/providers";
import {
  checkRateLimit,
  RATE_LIMIT_ERROR_CODE,
  RATE_LIMIT_ERROR_TYPE,
  retryAfterSeconds,
} from "@/lib/gateway/rate-limit";
import { hashApiKey } from "@/lib/keys/generate";
import { extractApiKey } from "@/lib/keys/parse";

type RequestLogDetails = {
  status: number;
  model?: string | null;
  provider?: string | null;
  responseBody?: ArrayBuffer;
};

export async function POST(request: Request) {
  const startedAt = Date.now();
  const userTag = normalizeTag(request.headers.get("x-gw-user"));
  const featureTag = normalizeTag(request.headers.get("x-gw-feature"));

  let logScheduled = false;
  let model: string | null = null;
  let provider: string | null = null;
  let ownership: {
    orgId: string | null;
    teamId: string | null;
    keyId: string | null;
  } = {
    orgId: null,
    teamId: null,
    keyId: null,
  };

  const scheduleLog = (details: RequestLogDetails) => {
    if (logScheduled) {
      return;
    }
    logScheduled = true;

    const logInput = {
      status: details.status,
      model: details.model ?? null,
      provider: details.provider ?? null,
      responseBody: details.responseBody,
      latencyMs: Date.now() - startedAt,
      userTag,
      featureTag,
      orgId: ownership.orgId,
      teamId: ownership.teamId,
      keyId: ownership.keyId,
    };

    try {
      after(async () => {
        const logged = await logRequest(logInput);
        if (logged && logInput.teamId) {
          await incrementTeamBudgetCounter({
            teamId: logInput.teamId,
            costInr: logged.costInr,
          });
        }
      });
    } catch {
      // Logging is best-effort and must never affect the gateway response.
    }
  };

  const modelLookupUnavailable = (requestedModel: string): Response => {
    scheduleLog({ status: 503, model: requestedModel, provider: null });
    return errorResponse(
      503,
      "server_error",
      "model_lookup_unavailable",
      "Model lookup is temporarily unavailable.",
    );
  };

  const invalidApiKey = (): Response => {
    scheduleLog({ status: 401, model: null, provider: null });
    return errorResponse(
      401,
      "invalid_request_error",
      "invalid_api_key",
      "Invalid API key provided.",
    );
  };

  const keyLookupUnavailable = (): Response => {
    scheduleLog({ status: 503, model: null, provider: null });
    return errorResponse(
      503,
      "server_error",
      "key_lookup_unavailable",
      "API key lookup is temporarily unavailable.",
    );
  };

  const rateLimitExceeded = (
    limit: number,
    remaining: number,
    reset: number,
  ): Response => {
    const retryAfter = retryAfterSeconds(reset, Date.now());
    scheduleLog({ status: 429, model: null, provider: null });
    return errorResponse(
      429,
      RATE_LIMIT_ERROR_TYPE,
      RATE_LIMIT_ERROR_CODE,
      `Rate limit exceeded for this API key. Retry after ${retryAfter} seconds.`,
      {
        "Retry-After": String(retryAfter),
        "x-ratelimit-limit-requests": String(limit),
        "x-ratelimit-remaining-requests": String(Math.max(0, remaining)),
      },
    );
  };

  const budgetExceeded = (): Response => {
    scheduleLog({ status: 402, model: null, provider: null });
    return errorResponse(
      402,
      BUDGET_ERROR_TYPE,
      BUDGET_ERROR_CODE,
      BUDGET_ERROR_MESSAGE,
    );
  };

  const budgetCheckUnavailable = (): Response => {
    scheduleLog({ status: 503, model: null, provider: null });
    return errorResponse(
      503,
      BUDGET_UNAVAILABLE_TYPE,
      BUDGET_UNAVAILABLE_CODE,
      BUDGET_UNAVAILABLE_MESSAGE,
    );
  };

  const modelNotFound = async (requestedModel: string): Promise<Response> => {
    let validIds: string[];

    try {
      validIds = await listValidModelIds();
    } catch (error) {
      console.error(
        `[gateway] valid model id listing failed (${describeDbError(error)})`,
      );
      return modelLookupUnavailable(requestedModel);
    }

    scheduleLog({ status: 400, model: requestedModel, provider: null });
    return errorResponse(
      400,
      "invalid_request_error",
      "model_not_found",
      modelNotFoundMessage(requestedModel, validIds),
    );
  };

  try {
    const presentedKey = extractApiKey(request);
    if (!presentedKey) {
      return invalidApiKey();
    }

    let keyRecord: ApiKeyLookupRecord | null;
    try {
      keyRecord = await findGatewayApiKeyByHash(hashApiKey(presentedKey));
    } catch (error) {
      console.error(
        `[gateway] key lookup failed (${describeDbError(error)})`,
      );
      return keyLookupUnavailable();
    }

    if (keyRecord) {
      ownership = {
        orgId: keyRecord.orgId,
        teamId: keyRecord.teamId,
        keyId: keyRecord.keyId,
      };
    }

    if (!keyRecord || keyRecord.revoked) {
      return invalidApiKey();
    }

    // Check order: key auth -> rate limit -> budget -> body -> model -> forward.
    // Redis errors/timeouts fail open inside checkRateLimit.
    try {
      const rateLimit = await checkRateLimit({
        keyId: keyRecord.keyId,
        rpmLimit: keyRecord.rpmLimit,
      });
      if (!rateLimit.allowed) {
        return rateLimitExceeded(
          rateLimit.limit,
          rateLimit.remaining,
          rateLimit.reset,
        );
      }
    } catch {
      // Fail open: rate limiting must never take the gateway down.
    }

    // Check order: key auth -> rate limit -> budget -> body -> model -> forward.
    // Skip entirely when the key has no team; a NULL team budget skips the
    // spend read inside checkTeamBudget. Redis outages fall back to Postgres
    // (budgets stay enforced); Postgres failures return 503. The limit is a
    // soft limit: the request that crosses the budget is allowed.
    if (keyRecord.teamId && keyRecord.orgId) {
      let budgetCheck: BudgetCheckResult;
      try {
        budgetCheck = await checkTeamBudget({
          orgId: keyRecord.orgId,
          teamId: keyRecord.teamId,
        });
      } catch (error) {
        console.error(
          `[gateway] budget check failed (${describeDbError(error)})`,
        );
        return budgetCheckUnavailable();
      }

      if (budgetCheck.status === "exceeded") {
        return budgetExceeded();
      }
      if (budgetCheck.status === "unavailable") {
        return budgetCheckUnavailable();
      }
    }

    let body: unknown;

    try {
      body = await request.json();
    } catch {
      scheduleLog({ status: 400 });
      return errorResponse(
        400,
        "invalid_request_error",
        "invalid_request",
        "Request body must be valid JSON.",
      );
    }

    if (!isValidRequestBody(body)) {
      scheduleLog({ status: 400 });
      return errorResponse(
        400,
        "invalid_request_error",
        "invalid_request",
        "Request body must include a non-empty 'model' string and a non-empty 'messages' array.",
      );
    }

    model = body.model;

    const parsedModel = parseModelId(body.model);
    if (!parsedModel || !isConfiguredProvider(parsedModel.provider)) {
      return await modelNotFound(body.model);
    }

    let modelRecord: ModelRecord | null = null;
    try {
      modelRecord = await findModel(
        parsedModel.provider,
        parsedModel.modelName,
      );
    } catch (error) {
      console.error(
        `[gateway] model lookup failed (${describeDbError(error)})`,
      );
      return modelLookupUnavailable(body.model);
    }

    if (!modelRecord) {
      return await modelNotFound(body.model);
    }

    const providerConfig = getProviderConfig(parsedModel.provider);
    if (!providerConfig) {
      return await modelNotFound(body.model);
    }

    const apiKey = process.env[providerConfig.apiKeyEnvVar]?.trim();
    if (!apiKey) {
      return await modelNotFound(body.model);
    }

    provider = parsedModel.provider;

    // Only `model` changes: the provider receives the unprefixed upstream id
    // and every other body field passes through untouched.
    const upstreamPayload = { ...body, model: modelRecord.modelName };

    let upstream: Response;
    try {
      upstream = await fetch(providerConfig.chatCompletionsUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(upstreamPayload),
      });
    } catch {
      scheduleLog({
        status: 502,
        model: modelRecord.modelName,
        provider,
      });
      return errorResponse(
        502,
        "provider_error",
        "provider_unreachable",
        "Failed to connect to the upstream provider.",
      );
    }

    const upstreamBody = await upstream.arrayBuffer();

    scheduleLog({
      status: upstream.status,
      model: modelRecord.modelName,
      provider,
      responseBody: upstreamBody,
    });

    const headers = new Headers();
    const contentType = upstream.headers.get("content-type");
    if (contentType) {
      headers.set("Content-Type", contentType);
    }

    return new Response(upstreamBody, {
      status: upstream.status,
      headers,
    });
  } catch {
    scheduleLog({ status: 500, model, provider });
    return errorResponse(
      500,
      "server_error",
      "internal_error",
      "An unexpected server error occurred.",
    );
  }
}

type ChatCompletionRequestBody = {
  model: string;
  messages: unknown[];
  [key: string]: unknown;
};

function isValidRequestBody(body: unknown): body is ChatCompletionRequestBody {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return false;
  }

  const record = body as Record<string, unknown>;
  return (
    typeof record.model === "string" &&
    record.model.trim().length > 0 &&
    Array.isArray(record.messages) &&
    record.messages.length > 0
  );
}

/**
 * Split `<provider>/<model_name>` at the first "/" only.
 *
 * `groq/openai/gpt-oss-20b` becomes provider `groq` and model
 * `openai/gpt-oss-20b`. No slash, an empty provider or an empty model name is
 * invalid. Values are matched exactly; nothing is lowercased or trimmed.
 */
function parseModelId(
  value: string,
): { provider: string; modelName: string } | null {
  const separator = value.indexOf("/");
  if (separator <= 0) {
    return null;
  }

  const provider = value.slice(0, separator);
  const modelName = value.slice(separator + 1);

  if (!provider || !modelName) {
    return null;
  }

  return { provider, modelName };
}

async function listValidModelIds(): Promise<string[]> {
  const records = await listModelIds();

  return records
    .filter((record) => isConfiguredProvider(record.provider))
    .map((record) => `${record.provider}/${record.modelName}`)
    .sort();
}

function modelNotFoundMessage(
  requestedModel: string,
  validIds: string[],
): string {
  const valid = validIds.length > 0 ? validIds.join(", ") : "none";
  return `Model "${requestedModel}" is not available. Valid model ids: ${valid}.`;
}

function normalizeTag(value: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function errorResponse(
  status: number,
  type: string,
  code: string,
  message: string,
  headers?: HeadersInit,
): Response {
  return Response.json(
    {
      error: {
        message,
        type,
        code,
      },
    },
    { status, headers },
  );
}
