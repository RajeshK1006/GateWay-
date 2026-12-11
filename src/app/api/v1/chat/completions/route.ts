export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "invalid_request_error", "invalid_request", "Request body must be valid JSON.");
  }

  if (!isValidRequestBody(body)) {
    return errorResponse(
      400,
      "invalid_request_error",
      "invalid_request",
      "Request body must include a non-empty 'model' string and a non-empty 'messages' array.",
    );
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return errorResponse(
      500,
      "server_error",
      "missing_api_key",
      "GROQ_API_KEY is not configured on the server.",
    );
  }

  let upstream: Response;
  try {
    upstream = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });
  } catch {
    return errorResponse(
      502,
      "provider_error",
      "provider_unreachable",
      "Failed to connect to the upstream provider.",
    );
  }

  const upstreamBody = await upstream.arrayBuffer();
  const headers = new Headers();
  const contentType = upstream.headers.get("content-type");
  if (contentType) {
    headers.set("Content-Type", contentType);
  }

  return new Response(upstreamBody, {
    status: upstream.status,
    headers,
  });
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
