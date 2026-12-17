// Catalog of supported free, open-weight, local, and premium LLM API providers.
// Plain .mjs so `node --test` imports it directly with zero build step.

export const AI_PROVIDERS = [
  // Free / Open / Local APIs
  {
    id: "openrouter",
    label: "OpenRouter (Free & Premium)",
    tier: "free",
    protocol: "openai",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openrouter/free",
    requiresKey: true,
    envKey: "OPENROUTER_API_KEY",
    docsUrl: "https://openrouter.ai/keys",
    models: [
      { id: "openrouter/free", label: "Auto Free Router (openrouter/free)" },
      { id: "deepseek/deepseek-r1:free", label: "DeepSeek R1 (Free)" },
      { id: "meta-llama/llama-3.3-70b-instruct:free", label: "Llama 3.3 70B Instruct (Free)" },
      { id: "qwen/qwen3-235b-a22b:free", label: "Qwen 3 235B (Free)" },
      { id: "google/gemma-3-27b-it:free", label: "Gemma 3 27B (Free)" },
      { id: "anthropic/claude-sonnet-4-5", label: "Claude Sonnet 4.5 (Paid)" },
      { id: "openai/gpt-4o", label: "GPT-4o (Paid)" },
    ],
  },
  {
    id: "google",
    label: "Google Gemini API (Free Tier & Pro)",
    tier: "free",
    protocol: "openai",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.5-flash",
    requiresKey: true,
    envKey: "GEMINI_API_KEY",
    docsUrl: "https://aistudio.google.com/apikey",
    models: [
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash (Free tier)" },
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
      { id: "gemini-2.0-flash", label: "Gemini 2.0 Flash" },
    ],
  },
  {
    id: "groq",
    label: "Groq (Fast Free Tier)",
    tier: "free",
    protocol: "openai",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    requiresKey: true,
    envKey: "GROQ_API_KEY",
    docsUrl: "https://console.groq.com/keys",
    models: [
      { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B Versatile" },
      { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B Instant" },
      { id: "qwen-qwq-32b", label: "Qwen QwQ 32B" },
    ],
  },
  {
    id: "ollama",
    label: "Ollama (Local 100% Free, No Key)",
    tier: "free",
    protocol: "openai",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    defaultModel: "llama3.2",
    requiresKey: false,
    envKey: "",
    docsUrl: "https://ollama.com",
    models: [
      { id: "llama3.2", label: "Llama 3.2 (Local)" },
      { id: "qwen2.5:14b", label: "Qwen 2.5 14B (Local)" },
      { id: "mistral", label: "Mistral 7B (Local)" },
      { id: "gemma3", label: "Gemma 3 (Local)" },
    ],
  },
  {
    id: "custom",
    label: "Custom / FreeLLMAPI / LM Studio",
    tier: "free",
    protocol: "openai",
    defaultBaseUrl: "",
    defaultModel: "",
    requiresKey: false,
    envKey: "",
    docsUrl: "",
    models: [],
  },
  // Premium APIs
  {
    id: "anthropic",
    label: "Anthropic (Claude API)",
    tier: "premium",
    protocol: "anthropic",
    defaultBaseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-5",
    requiresKey: true,
    envKey: "ANTHROPIC_API_KEY",
    docsUrl: "https://console.anthropic.com/settings/keys",
    models: [
      { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
      { id: "claude-opus-4-1", label: "Claude Opus 4.1" },
      { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
    ],
  },
  {
    id: "openai",
    label: "OpenAI (GPT & o-series)",
    tier: "premium",
    protocol: "openai",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1",
    requiresKey: true,
    envKey: "OPENAI_API_KEY",
    docsUrl: "https://platform.openai.com/api-keys",
    models: [
      { id: "gpt-4.1", label: "GPT-4.1" },
      { id: "gpt-4o", label: "GPT-4o" },
      { id: "gpt-4.1-mini", label: "GPT-4.1 Mini" },
      { id: "o3", label: "o3" },
      { id: "o4-mini", label: "o4-mini" },
    ],
  },
  {
    id: "deepseek",
    label: "DeepSeek API",
    tier: "premium",
    protocol: "openai",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    requiresKey: true,
    envKey: "DEEPSEEK_API_KEY",
    docsUrl: "https://platform.deepseek.com/api_keys",
    models: [
      { id: "deepseek-chat", label: "DeepSeek Chat (V3)" },
      { id: "deepseek-reasoner", label: "DeepSeek Reasoner (R1)" },
    ],
  },
  {
    id: "mistral",
    label: "Mistral AI",
    tier: "premium",
    protocol: "openai",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    defaultModel: "mistral-large-latest",
    requiresKey: true,
    envKey: "MISTRAL_API_KEY",
    docsUrl: "https://console.mistral.ai/api-keys",
    models: [
      { id: "mistral-large-latest", label: "Mistral Large" },
      { id: "mistral-small-latest", label: "Mistral Small" },
      { id: "codestral-latest", label: "Codestral" },
    ],
  },
  {
    id: "together",
    label: "Together AI",
    tier: "premium",
    protocol: "openai",
    defaultBaseUrl: "https://api.together.xyz/v1",
    defaultModel: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    requiresKey: true,
    envKey: "TOGETHER_API_KEY",
    docsUrl: "https://api.together.xyz/settings/api-keys",
    models: [
      { id: "meta-llama/Llama-3.3-70B-Instruct-Turbo", label: "Llama 3.3 70B Turbo" },
      { id: "Qwen/Qwen2.5-72B-Instruct-Turbo", label: "Qwen 2.5 72B Turbo" },
    ],
  },
];

export function getProviderSpec(id) {
  return AI_PROVIDERS.find((p) => p.id === id) || null;
}

export function isApiEngineId(cliId) {
  return typeof cliId === "string" && (cliId === "api" || cliId.startsWith("api:"));
}

export function apiEngineIdForProvider(providerId) {
  return `api:${providerId || "openrouter"}`;
}

export function providerIdFromEngineId(cliId, fallback = "openrouter") {
  if (typeof cliId === "string" && cliId.startsWith("api:")) {
    const sub = cliId.slice(4).trim();
    if (sub && getProviderSpec(sub)) return sub;
  }
  return fallback;
}

export function maskApiKey(key) {
  const s = String(key || "").trim();
  if (!s) return "";
  if (s.length <= 8) return "••••";
  return `${s.slice(0, 5)}••••${s.slice(-4)}`;
}

export function resolveEndpointUrl(providerId, customBaseUrl = "") {
  const spec = getProviderSpec(providerId);
  const raw = String(customBaseUrl || spec?.defaultBaseUrl || "").trim().replace(/\/+$/, "");
  if (!raw) return "";
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return "";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
  if (spec?.protocol === "anthropic") {
    return raw.endsWith("/v1/messages") ? raw : `${raw.replace(/\/v1$/, "")}/v1/messages`;
  }
  if (raw.endsWith("/chat/completions")) return raw;
  return `${raw}/chat/completions`;
}

/**
 * Builds the request body for OpenAI & OpenAI-compatible chat/completions
 * endpoints, handling reasoning/GPT-5 `max_completion_tokens` and optional
 * streaming usage chunks.
 */
export function buildOpenAiChatPayload({
  provider,
  model,
  messages,
  maxTokens = 4096,
  stream = false,
  includeUsage = true,
}) {
  const usesMaxCompletionTokens =
    provider === "openai" && /^(?:o[134](?:\b|-)|gpt-5\b)/i.test(String(model || "").trim());
  return {
    model,
    messages,
    ...(usesMaxCompletionTokens ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
    ...(stream
      ? includeUsage
        ? { stream: true, stream_options: { include_usage: true } }
        : { stream: true }
      : {}),
  };
}

/**
 * Detects whether an HTTP 400 error from an OpenAI-compatible server was caused
 * by unsupported `stream_options` so the caller can retry without it.
 */
export function shouldRetryWithoutStreamOptions(status, errorText) {
  return (
    status === 400 &&
    /stream_options|include_usage|unknown parameter|extra_forbidden|unrecognized request argument/i.test(
      String(errorText || "")
    )
  );
}
