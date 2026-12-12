import { after } from "next/server";
import { logRequest } from "@/lib/gateway/log";

const DEFAULT_GROQ_CHAT_COMPLETIONS_URL =
  "https://api.groq.com/openai/v1/chat/completions";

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
    };

    try {
      after(async () => {
        await logRequest(logInput);
      });
    } catch {
      // Logging is best-effort and must never affect the gateway response.
    }
  };

  try {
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

    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      scheduleLog({ status: 500, model });
      return errorResponse(
        500,
        "server_error",
        "missing_api_key",
        "GROQ_API_KEY is not configured on the server.",
      );
    }

    // Optional override used by the repeatable logging test to point the
    // gateway at a local stub or an unreachable address. Defaults unchanged.
    const providerUrl =
      process.env.GROQ_CHAT_COMPLETIONS_URL ??
      DEFAULT_GROQ_CHAT_COMPLETIONS_URL;

    provider = "groq";

    let upstream: Response;
    try {
      upstream = await fetch(providerUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
      });
    } catch {
      scheduleLog({ status: 502, model, provider });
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
      model,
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

function normalizeTag(value: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function errorResponse(
  status: number,
  type: string,
  code: string,
  message: string,
): Response {
  return Response.json(
    {
      error: {
        message,
        type,
        code,
      },
    },
    { status },
  );
}
