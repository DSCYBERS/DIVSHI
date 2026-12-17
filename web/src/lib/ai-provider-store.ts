import fs from "node:fs";
import path from "node:path";
import { careerOpsRoot } from "@/lib/career-ops";
import { acquireDirLock } from "@/lib/core/dir-lock.mjs";
import { atomicWriteWithBackup } from "@/lib/core/safe-write";
import {
  AI_PROVIDERS,
  apiEngineIdForProvider,
  getProviderSpec,
  maskApiKey,
} from "@/lib/ai-providers.mjs";

export type EngineMode = "cli" | "api";

export type StoredAiConfig = {
  mode: EngineMode;
  provider: string;
  model: string;
  baseUrl: string;
  apiKey: string;
  updatedAt?: string;
};

export type PublicAiConfig = {
  mode: EngineMode;
  provider: string;
  providerLabel: string;
  model: string;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyPreview: string;
  requiresKey: boolean;
  ready: boolean;
  engineId: string;
};

const STORE_REL = path.join(".career-ops-web", "ai-provider.json");

export function aiProviderStorePath(root = careerOpsRoot()): string {
  return path.join(root, STORE_REL);
}

function readDotEnvKey(root: string, envKey: string): string {
  if (!envKey) return "";
  if (process.env[envKey]) return String(process.env[envKey]).trim();
  const envPath = path.join(root, ".env");
  try {
    if (!fs.existsSync(envPath)) return "";
    for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const m = line.trim().match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
      if (m && m[1] === envKey) {
        return m[2].trim().replace(/^(['"])(.*?)\1$/, "$2");
      }
    }
  } catch {
    /* ignore */
  }
  return "";
}

export function readStoredAiConfig(root = careerOpsRoot()): StoredAiConfig {
  const filePath = aiProviderStorePath(root);
  let parsed: any = null;
  try {
    if (fs.existsSync(filePath)) {
      parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    }
  } catch {
    parsed = null;
  }

  const provider =
    typeof parsed?.provider === "string" && getProviderSpec(parsed.provider)
      ? parsed.provider
      : "openrouter";
  const spec = getProviderSpec(provider)!;
  const mode: EngineMode = parsed?.mode === "api" ? "api" : "cli";
  const model =
    typeof parsed?.model === "string" && parsed.model.trim()
      ? parsed.model.trim()
      : spec.defaultModel;
  const baseUrl =
    typeof parsed?.baseUrl === "string" && parsed.baseUrl.trim()
      ? parsed.baseUrl.trim()
      : spec.defaultBaseUrl;
  const fileKey = typeof parsed?.apiKey === "string" ? parsed.apiKey.trim() : "";
  const apiKey = fileKey || readDotEnvKey(root, spec.envKey);

  return {
    mode,
    provider,
    model,
    baseUrl,
    apiKey,
    updatedAt: typeof parsed?.updatedAt === "string" ? parsed.updatedAt : undefined,
  };
}

export function toPublicAiConfig(cfg: StoredAiConfig): PublicAiConfig {
  const spec = getProviderSpec(cfg.provider) || AI_PROVIDERS[0];
  const hasApiKey = Boolean(cfg.apiKey.trim());
  const hasBase = Boolean(cfg.baseUrl.trim());
  const hasModel = Boolean(cfg.model.trim());
  const ready = hasBase && hasModel && (!spec.requiresKey || hasApiKey);
  return {
    mode: cfg.mode,
    provider: spec.id,
    providerLabel: spec.label,
    model: cfg.model,
    baseUrl: cfg.baseUrl,
    hasApiKey,
    apiKeyPreview: maskApiKey(cfg.apiKey),
    requiresKey: Boolean(spec.requiresKey),
    ready,
    engineId: apiEngineIdForProvider(spec.id),
  };
}

export async function saveStoredAiConfig(
  patch: {
    mode?: EngineMode;
    provider?: string;
    model?: string;
    baseUrl?: string;
    apiKey?: string;
    clearKey?: boolean;
  },
  root = careerOpsRoot(),
): Promise<StoredAiConfig> {
  const filePath = aiProviderStorePath(root);
  const lock = await acquireDirLock(`${filePath}.lock`, {
    timeoutMs: 8_000,
    retryMs: 80,
    staleMs: 30_000,
    createParent: true,
  });
  try {
    const prev = readStoredAiConfig(root);
    const provider =
      patch.provider && getProviderSpec(patch.provider) ? patch.provider : prev.provider;
    const spec = getProviderSpec(provider)!;
    const switchedProvider = provider !== prev.provider;

    const nextMode: EngineMode = patch.mode === "api" || patch.mode === "cli" ? patch.mode : prev.mode;
    const nextModel =
      typeof patch.model === "string" && patch.model.trim()
        ? patch.model.trim()
        : switchedProvider
          ? spec.defaultModel
          : prev.model || spec.defaultModel;
    const nextBaseUrl =
      typeof patch.baseUrl === "string" && patch.baseUrl.trim()
        ? patch.baseUrl.trim()
        : switchedProvider
          ? spec.defaultBaseUrl
          : prev.baseUrl || spec.defaultBaseUrl;

    let nextApiKey = prev.apiKey;
    if (patch.clearKey) {
      nextApiKey = "";
    } else if (typeof patch.apiKey === "string" && patch.apiKey.trim()) {
      nextApiKey = patch.apiKey.trim();
    } else if (switchedProvider) {
      // Do not carry one provider's secret into another provider; allow .env fallback for the new provider.
      nextApiKey = readDotEnvKey(root, spec.envKey);
    }

    const next: StoredAiConfig = {
      mode: nextMode,
      provider,
      model: nextModel,
      baseUrl: nextBaseUrl,
      apiKey: nextApiKey,
      updatedAt: new Date().toISOString(),
    };

    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    atomicWriteWithBackup(filePath, `${JSON.stringify(next, null, 2)}\n`);
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      /* chmod best-effort on Windows */
    }
    return next;
  } finally {
    lock.release();
  }
}
