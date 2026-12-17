import fs from "node:fs";
import path from "node:path";
import { careerOpsRoot } from "@/lib/career-ops";
import { resolveCodeRoot } from "@/lib/core/code-root.mjs";
import { getProfilePath } from "@/lib/core/profile-path.mjs";
import {
  buildOpenAiChatPayload,
  getProviderSpec,
  providerIdFromEngineId,
  resolveEndpointUrl,
  shouldRetryWithoutStreamOptions,
} from "@/lib/ai-providers.mjs";
import { readStoredAiConfig, type StoredAiConfig } from "@/lib/ai-provider-store";

export type CompletionParams = {
  prompt: string;
  systemPrompt?: string;
  engineId?: string;
  configOverride?: Partial<StoredAiConfig>;
  maxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  onTextDelta?: (delta: string) => void;
};

export type CompletionResult = {
  text: string;
  tokens: number;
  provider: string;
  model: string;
};

function redactSecret(text: string, secret: string): string {
  if (!secret || secret.length < 6) return text;
  return text.split(secret).join("[REDACTED]");
}

function mergeConfig(engineId?: string, override?: Partial<StoredAiConfig>): StoredAiConfig {
  const stored = readStoredAiConfig();
  const provider =
    override?.provider && getProviderSpec(override.provider)
      ? override.provider
      : providerIdFromEngineId(engineId, stored.provider);
  const spec = getProviderSpec(provider);
  return {
    mode: "api",
    provider,
    model:
      (typeof override?.model === "string" && override.model.trim()) ||
      (provider === stored.provider ? stored.model : spec?.defaultModel || ""),
    baseUrl:
      (typeof override?.baseUrl === "string" && override.baseUrl.trim()) ||
      (provider === stored.provider ? stored.baseUrl : spec?.defaultBaseUrl || ""),
    apiKey:
      (typeof override?.apiKey === "string" && override.apiKey.trim()) ||
      (provider === stored.provider ? stored.apiKey : ""),
  };
}

async function readSseStream(
  res: Response,
  onEvent: (dataLine: string) => void,
): Promise<void> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, idx).replace(/\r$/, "");
      buf = buf.slice(idx + 1);
      if (line.startsWith("data:")) {
        onEvent(line.slice(5).trim());
      }
    }
  }
  const rest = buf.trim();
  if (rest.startsWith("data:")) onEvent(rest.slice(5).trim());
}

export async function runApiCompletion({
  prompt,
  systemPrompt,
  engineId,
  configOverride,
  maxTokens = 8192,
  timeoutMs = 240_000,
  signal,
  onTextDelta,
}: CompletionParams): Promise<CompletionResult> {
  const cfg = mergeConfig(engineId, configOverride);
  const spec = getProviderSpec(cfg.provider);
  if (!spec) throw new Error(`Unknown AI provider: ${cfg.provider}`);
  const endpoint = resolveEndpointUrl(cfg.provider, cfg.baseUrl);
  if (!endpoint) throw new Error(`Invalid or missing Base URL for ${spec.label}.`);
  if (!cfg.model) throw new Error(`Choose or enter a model ID for ${spec.label}.`);
  if (spec.requiresKey && !cfg.apiKey) {
    throw new Error(`API key is required for ${spec.label}. Add it in Config.`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("AI API request timed out.")), timeoutMs);
  const onParentAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener("abort", onParentAbort, { once: true });
  }

  const stream = Boolean(onTextDelta);
  try {
    if (spec.protocol === "anthropic") {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "x-api-key": cfg.apiKey,
        "anthropic-version": "2023-06-01",
      };
      const payload: Record<string, unknown> = {
        model: cfg.model,
        max_tokens: maxTokens,
        messages: [{ role: "user", content: prompt }],
        ...(systemPrompt ? { system: systemPrompt } : {}),
        ...(stream ? { stream: true } : {}),
      };
      const res = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok) {
        const errText = redactSecret(await res.text().catch(() => ""), cfg.apiKey);
        throw new Error(`${spec.label} error (${res.status}): ${errText.slice(0, 400)}`);
      }
      if (!stream) {
        const data = await res.json();
        const text = Array.isArray(data?.content)
          ? data.content.filter((b: any) => b?.type === "text").map((b: any) => b.text).join("")
          : "";
        const tokens = (data?.usage?.input_tokens ?? 0) + (data?.usage?.output_tokens ?? 0);
        return { text, tokens, provider: cfg.provider, model: cfg.model };
      }
      let fullText = "";
      let tokens = 0;
      await readSseStream(res, (dataLine) => {
        if (!dataLine || dataLine === "[DONE]") return;
        try {
          const ev = JSON.parse(dataLine);
          if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && typeof ev.delta.text === "string") {
            fullText += ev.delta.text;
            onTextDelta?.(ev.delta.text);
          } else if (ev.type === "message_delta" && ev.usage?.output_tokens) {
            tokens += Number(ev.usage.output_tokens) || 0;
          } else if (ev.type === "message_start" && ev.message?.usage?.input_tokens) {
            tokens += Number(ev.message.usage.input_tokens) || 0;
          }
        } catch {
          /* ignore partial frame */
        }
      });
      return { text: fullText, tokens, provider: cfg.provider, model: cfg.model };
    }

    // OpenAI-compatible protocol (OpenAI, OpenRouter, Gemini OpenAI endpoint, Groq, Ollama, Mistral, DeepSeek, Together, Custom)
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    if (cfg.provider === "openrouter") {
      headers["HTTP-Referer"] = "http://127.0.0.1:3000";
      headers["X-Title"] = "DIVSHI";
    }
    const messages = [
      ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
      { role: "user", content: prompt },
    ];
    let activeStream = Boolean(stream);
    let payload = buildOpenAiChatPayload({
      provider: cfg.provider,
      model: cfg.model,
      messages,
      maxTokens,
      stream: activeStream,
      includeUsage: true,
    });
    let res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok && activeStream) {
      const errText = redactSecret(await res.text().catch(() => ""), cfg.apiKey);
      if (shouldRetryWithoutStreamOptions(res.status, errText)) {
        payload = buildOpenAiChatPayload({
          provider: cfg.provider,
          model: cfg.model,
          messages,
          maxTokens,
          stream: true,
          includeUsage: false,
        });
        res = await fetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } else if (res.status === 400 && /stream/i.test(errText)) {
        activeStream = false;
        payload = buildOpenAiChatPayload({
          provider: cfg.provider,
          model: cfg.model,
          messages,
          maxTokens,
          stream: false,
          includeUsage: false,
        });
        res = await fetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } else {
        throw new Error(`${spec.label} error (${res.status}): ${errText.slice(0, 400)}`);
      }
    }
    if (!res.ok) {
      const errText = redactSecret(await res.text().catch(() => ""), cfg.apiKey);
      throw new Error(`${spec.label} error (${res.status}): ${errText.slice(0, 400)}`);
    }
    if (!activeStream) {
      const data = await res.json();
      const rawContent = data?.choices?.[0]?.message?.content;
      const text = typeof rawContent === "string"
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent.map((p: any) => p?.text ?? "").join("")
          : "";
      const tokens = Number(data?.usage?.total_tokens ?? 0) || 0;
      return { text, tokens, provider: cfg.provider, model: cfg.model };
    }
    let fullText = "";
    let tokens = 0;
    await readSseStream(res, (dataLine) => {
      if (!dataLine || dataLine === "[DONE]") return;
      try {
        const ev = JSON.parse(dataLine);
        const delta = ev?.choices?.[0]?.delta?.content;
        if (typeof delta === "string" && delta.length > 0) {
          fullText += delta;
          onTextDelta?.(delta);
        }
        if (ev?.usage?.total_tokens) {
          tokens = Number(ev.usage.total_tokens) || tokens;
        }
      } catch {
        /* ignore partial frame */
      }
    });
    return { text: fullText, tokens, provider: cfg.provider, model: cfg.model };
  } catch (err: any) {
    const msg = redactSecret(err?.message || String(err), cfg.apiKey);
    throw new Error(msg);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onParentAbort);
  }
}

function safeReadUtf8(filePath: string, maxChars = 45_000): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const content = fs.readFileSync(filePath, "utf8");
    return content.length > maxChars ? content.slice(0, maxChars) : content;
  } catch {
    return null;
  }
}

function safeReadSection(
  filePath: string,
  startMarker: string,
  endMarker: string | null,
  maxChars = 25_000
): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const content = fs.readFileSync(filePath, "utf8");
    const startIdx = content.indexOf(startMarker);
    if (startIdx < 0) return null;
    const afterStart = content.slice(startIdx);
    let sliced = afterStart;
    if (endMarker) {
      const endIdx = afterStart.indexOf(endMarker);
      if (endIdx > 0) sliced = afterStart.slice(0, endIdx);
    }
    return sliced.length > maxChars ? sliced.slice(0, maxChars) : sliced;
  } catch {
    return null;
  }
}

/**
 * HTTP LLM APIs have no local Read tool, so /api/run appends the candidate's
 * canonical CV, profile, and referenced system mode files inline.
 */
export function buildInlineContextForRun({
  kind,
  evalModeFile = "modes/oferta.md",
  sharedFiles = ["modes/_shared.md"],
  reportFile,
}: {
  kind: string;
  evalModeFile?: string;
  sharedFiles?: string[];
  reportFile?: string | null;
}): string {
  const root = careerOpsRoot();
  const codeRoot = resolveCodeRoot(process.cwd(), process.env);
  const sections: string[] = [];

  const cv = safeReadUtf8(path.join(root, "cv.md"));
  if (cv) sections.push(`--- FILE: cv.md ---\n${cv}`);

  const profileYml = safeReadUtf8(getProfilePath(root), 20_000);
  if (profileYml) sections.push(`--- FILE: config/profile.yml ---\n${profileYml}`);

  const profileMd = safeReadUtf8(path.join(root, "modes", "_profile.md"), 20_000);
  if (profileMd) sections.push(`--- FILE: modes/_profile.md ---\n${profileMd}`);

  if (kind === "evaluate") {
    const batchPrompt = safeReadUtf8(path.join(codeRoot, "batch/batch-prompt.md"), 25_000);
    if (batchPrompt) sections.push(`--- SYSTEM RULE: batch/batch-prompt.md ---\n${batchPrompt}`);
    for (const rel of sharedFiles) {
      const text = safeReadUtf8(path.join(codeRoot, rel), 25_000);
      if (text) sections.push(`--- SYSTEM RULE: ${rel} ---\n${text}`);
    }
    const evalFullPath = path.join(codeRoot, evalModeFile);
    const evalHead = safeReadUtf8(evalFullPath, 20_000);
    const evalTemplate = safeReadSection(
      evalFullPath,
      "## Post-evaluation",
      "### 1b. Embed ATS keyword coverage",
      18_000
    );
    if (evalHead) sections.push(`--- SYSTEM RULE: ${evalModeFile} (gates & blocks) ---\n${evalHead}`);
    if (evalTemplate) {
      sections.push(`--- SYSTEM RULE: ${evalModeFile} (report format & Machine Summary) ---\n${evalTemplate}`);
    }
  } else if (kind === "pdf") {
    const pdfPath = path.join(codeRoot, "modes/pdf.md");
    const pdfHead = safeReadUtf8(pdfPath, 14_000);
    const pdfSchema = safeReadSection(pdfPath, "### JSON Input Schema", "### Profile photo", 16_000);
    if (pdfHead) sections.push(`--- SYSTEM RULE: modes/pdf.md (overview) ---\n${pdfHead}`);
    if (pdfSchema) sections.push(`--- SYSTEM RULE: modes/pdf.md (JSON schema) ---\n${pdfSchema}`);
    const shared = safeReadUtf8(path.join(codeRoot, "modes/_shared.md"), 20_000);
    if (shared) sections.push(`--- SYSTEM RULE: modes/_shared.md ---\n${shared}`);
    if (reportFile) {
      const reportText = safeReadUtf8(path.join(root, reportFile), 25_000);
      if (reportText) sections.push(`--- TARGET REPORT (${reportFile}) ---\n${reportText}`);
    }
  } else if (kind === "cover") {
    const coverMode = safeReadUtf8(path.join(codeRoot, "modes/cover.md"), 25_000);
    if (coverMode) sections.push(`--- SYSTEM RULE: modes/cover.md ---\n${coverMode}`);
    if (reportFile) {
      const reportText = safeReadUtf8(path.join(root, reportFile), 25_000);
      if (reportText) sections.push(`--- TARGET REPORT (${reportFile}) ---\n${reportText}`);
    }
  }

  return sections.length
    ? `\n\n=== INLINED WORKSPACE CONTEXT (API mode — you have no local Read tool; use ONLY these sources) ===\n${sections.join("\n\n")}`
    : "";
}
