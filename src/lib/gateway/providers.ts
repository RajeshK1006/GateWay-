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

export const PROVIDERS: Record<string, ProviderConfig> = {
  groq: {
    chatCompletionsUrl: DEFAULT_GROQ_CHAT_COMPLETIONS_URL,
    chatCompletionsUrlEnvVar: "GROQ_CHAT_COMPLETIONS_URL",
    apiKeyEnvVar: "GROQ_API_KEY",
  },
};

export function isConfiguredProvider(provider: string): boolean {
  return Object.hasOwn(PROVIDERS, provider);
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
