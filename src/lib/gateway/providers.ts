/**
 * Server-side provider configuration for GW-05 model routing.
 *
 * This is intentionally a plain map: one entry per provider the gateway can
 * call. A request model id is `<provider>/<model_name>`, and the provider part
 * must match a key in this map as well as `models.provider` in the database.
 *
 * Provider keys are read from the environment on the server only. Never log or
 * return them.
 */

export type ProviderConfig = {
  /** Default upstream OpenAI-compatible chat-completions URL. */
  chatCompletionsUrl: string;
  /** Optional env var that overrides the URL; used only by the tests. */
  chatCompletionsUrlEnvVar?: string;
  /** Env var holding the provider key. */
  apiKeyEnvVar: string;
};

const DEFAULT_GROQ_CHAT_COMPLETIONS_URL =
  "https://api.groq.com/openai/v1/chat/completions";
const DEFAULT_GEMINI_CHAT_COMPLETIONS_URL =
  "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const DEFAULT_OPENAI_CHAT_COMPLETIONS_URL =
  "https://api.openai.com/v1/chat/completions";

export const PROVIDERS: Record<string, ProviderConfig> = {
  groq: {
    chatCompletionsUrl: DEFAULT_GROQ_CHAT_COMPLETIONS_URL,
    chatCompletionsUrlEnvVar: "GROQ_CHAT_COMPLETIONS_URL",
    apiKeyEnvVar: "GROQ_API_KEY",
  },
  gemini: {
    chatCompletionsUrl: DEFAULT_GEMINI_CHAT_COMPLETIONS_URL,
    chatCompletionsUrlEnvVar: "GEMINI_CHAT_COMPLETIONS_URL",
    apiKeyEnvVar: "GEMINI_API_KEY",
  },
  openai: {
    chatCompletionsUrl: DEFAULT_OPENAI_CHAT_COMPLETIONS_URL,
    chatCompletionsUrlEnvVar: "OPENAI_CHAT_COMPLETIONS_URL",
    apiKeyEnvVar: "OPENAI_API_KEY",
  },
};

/**
 * A provider is configured only when it has a server-side entry and its API
 * key env var is set to a non-empty value. Unset-key providers behave as if
 * they were not configured: their models are omitted from valid-id lists and
 * requests for them return 400 model_not_found.
 */
export function isConfiguredProvider(provider: string): boolean {
  if (!Object.hasOwn(PROVIDERS, provider)) {
    return false;
  }

  const apiKey = process.env[PROVIDERS[provider].apiKeyEnvVar]?.trim();
  return Boolean(apiKey);
}

/**
 * Resolve the provider configuration, including the server-side URL override.
 * Returns null when the provider has no server-side configuration.
 */
export function getProviderConfig(provider: string): ProviderConfig | null {
  if (!isConfiguredProvider(provider)) {
    return null;
  }

  const config = PROVIDERS[provider];
  const override = config.chatCompletionsUrlEnvVar
    ? process.env[config.chatCompletionsUrlEnvVar]?.trim()
    : undefined;

  return {
    ...config,
    chatCompletionsUrl: override || config.chatCompletionsUrl,
  };
}
