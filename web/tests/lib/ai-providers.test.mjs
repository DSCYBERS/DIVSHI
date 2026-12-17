import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_PROVIDERS,
  apiEngineIdForProvider,
  buildOpenAiChatPayload,
  getProviderSpec,
  isApiEngineId,
  maskApiKey,
  providerIdFromEngineId,
  resolveEndpointUrl,
  shouldRetryWithoutStreamOptions,
} from "../../src/lib/ai-providers.mjs";

test("AI_PROVIDERS includes free, local, and premium providers", () => {
  const ids = new Set(AI_PROVIDERS.map((p) => p.id));
  for (const required of ["openrouter", "google", "groq", "ollama", "custom", "anthropic", "openai", "deepseek", "mistral", "together"]) {
    assert.ok(ids.has(required), `missing provider ${required}`);
  }
});

test("API engine IDs round-trip cleanly", () => {
  assert.equal(isApiEngineId("api"), true);
  assert.equal(isApiEngineId("api:openrouter"), true);
  assert.equal(isApiEngineId("claude"), false);
  assert.equal(apiEngineIdForProvider("anthropic"), "api:anthropic");
  assert.equal(providerIdFromEngineId("api:openai"), "openai");
  assert.equal(providerIdFromEngineId("api:unknown", "openrouter"), "openrouter");
});

test("resolveEndpointUrl builds Anthropic, OpenAI-compatible, and custom URLs safely", () => {
  assert.equal(resolveEndpointUrl("anthropic"), "https://api.anthropic.com/v1/messages");
  assert.equal(resolveEndpointUrl("openai"), "https://api.openai.com/v1/chat/completions");
  assert.equal(resolveEndpointUrl("openrouter"), "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(resolveEndpointUrl("ollama"), "http://127.0.0.1:11434/v1/chat/completions");
  assert.equal(resolveEndpointUrl("custom", "https://freellmapi.example/v1/"), "https://freellmapi.example/v1/chat/completions");
  assert.equal(resolveEndpointUrl("custom", "https://freellmapi.example/v1/chat/completions"), "https://freellmapi.example/v1/chat/completions");
  assert.equal(resolveEndpointUrl("custom", "javascript:alert(1)"), "");
});

test("maskApiKey hides secret body while leaving only prefix/suffix preview", () => {
  assert.equal(maskApiKey(""), "");
  assert.equal(maskApiKey("short"), "••••");
  assert.equal(maskApiKey("sk-or-v1-1234567890abcd"), "sk-or••••abcd");
});

test("getProviderSpec returns null for unknown IDs", () => {
  assert.equal(getProviderSpec("nonexistent"), null);
  assert.equal(getProviderSpec("google")?.protocol, "openai");
});

test("buildOpenAiChatPayload switches to max_completion_tokens for OpenAI reasoning/GPT-5 models", () => {
  const gpt5 = buildOpenAiChatPayload({
    provider: "openai",
    model: "gpt-5",
    messages: [{ role: "user", content: "hi" }],
    maxTokens: 2048,
    stream: true,
    includeUsage: true,
  });
  assert.equal(gpt5.max_completion_tokens, 2048);
  assert.equal(gpt5.max_tokens, undefined);
  assert.deepEqual(gpt5.stream_options, { include_usage: true });

  const o3Mini = buildOpenAiChatPayload({
    provider: "openai",
    model: "o3-mini",
    messages: [{ role: "user", content: "hi" }],
    maxTokens: 1024,
    stream: true,
    includeUsage: false,
  });
  assert.equal(o3Mini.max_completion_tokens, 1024);
  assert.equal(o3Mini.stream, true);
  assert.equal(o3Mini.stream_options, undefined);

  const openrouter = buildOpenAiChatPayload({
    provider: "openrouter",
    model: "openai/o3",
    messages: [{ role: "user", content: "hi" }],
    maxTokens: 1024,
    stream: false,
  });
  assert.equal(openrouter.max_tokens, 1024);
  assert.equal(openrouter.max_completion_tokens, undefined);
});

test("shouldRetryWithoutStreamOptions matches 400 stream_options rejection errors", () => {
  assert.equal(shouldRetryWithoutStreamOptions(400, "Unknown parameter: 'stream_options'"), true);
  assert.equal(shouldRetryWithoutStreamOptions(401, "Unknown parameter: 'stream_options'"), false);
  assert.equal(shouldRetryWithoutStreamOptions(400, "Invalid API key"), false);
});
