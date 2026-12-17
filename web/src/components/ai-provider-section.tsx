"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Check,
  ExternalLink,
  KeyRound,
  Loader2,
  PlugZap,
  Sparkles,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { CONFIG_KEY, writeConfig } from "@/lib/config-events.mjs";
import { apiEngineIdForProvider } from "@/lib/ai-providers.mjs";

type ProviderPreset = {
  id: string;
  label: string;
  tier: "free" | "premium";
  protocol: "openai" | "anthropic";
  defaultBaseUrl: string;
  defaultModel: string;
  requiresKey: boolean;
  envKey: string;
  docsUrl: string;
  models: { id: string; label: string }[];
};

type PublicAiConfig = {
  mode: "cli" | "api";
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

export function AiProviderSection({
  activeMode,
  onActivateApiMode,
  onSwitchToCliMode,
}: {
  activeMode: "cli" | "api";
  onActivateApiMode: (engineId: string, provider: string) => void;
  onSwitchToCliMode: () => void;
}) {
  const [providers, setProviders] = useState<ProviderPreset[]>([]);
  const [savedConfig, setSavedConfig] = useState<PublicAiConfig | null>(null);
  const [provider, setProvider] = useState("openrouter");
  const [model, setModel] = useState("openrouter/free");
  const [baseUrl, setBaseUrl] = useState("https://openrouter.ai/api/v1");
  const [apiKey, setApiKey] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/ai-provider", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.providers)) setProviders(d.providers);
        if (d.config) {
          setSavedConfig(d.config);
          setProvider(d.config.provider || "openrouter");
          setModel(d.config.model || "");
          setBaseUrl(d.config.baseUrl || "");
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const currentSpec = useMemo(
    () => providers.find((p) => p.id === provider) ?? null,
    [providers, provider],
  );

  const selectProvider = (nextId: string) => {
    const spec = providers.find((p) => p.id === nextId);
    setProvider(nextId);
    setApiKey("");
    setStatusMsg(null);
    if (spec) {
      setModel(
        savedConfig?.provider === nextId && savedConfig.model
          ? savedConfig.model
          : spec.defaultModel,
      );
      setBaseUrl(
        savedConfig?.provider === nextId && savedConfig.baseUrl
          ? savedConfig.baseUrl
          : spec.defaultBaseUrl,
      );
    }
  };

  const syncLocalStorageMode = (mode: "cli" | "api", provId: string) => {
    try {
      const raw = localStorage.getItem(CONFIG_KEY);
      const prev = raw ? JSON.parse(raw) : {};
      if (mode === "api") {
        writeConfig(localStorage, window, {
          ...prev,
          mode: "api",
          provider: provId,
          cliId: apiEngineIdForProvider(provId),
        });
      } else {
        writeConfig(localStorage, window, {
          ...prev,
          mode: "cli",
        });
      }
    } catch {
      /* ignore */
    }
  };

  const saveProvider = async (opts?: { clearKey?: boolean; activate?: boolean }) => {
    setSaving(true);
    setStatusMsg(null);
    try {
      const nextMode = opts?.activate === false ? activeMode : "api";
      const res = await fetch("/api/ai-provider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save",
          mode: nextMode,
          provider,
          model: model.trim(),
          baseUrl: baseUrl.trim(),
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          ...(opts?.clearKey ? { clearKey: true } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save provider settings.");
      setSavedConfig(data.config);
      setApiKey("");
      if (nextMode === "api") {
        syncLocalStorageMode("api", provider);
        onActivateApiMode(data.config.engineId, provider);
      }
      setStatusMsg({
        kind: "ok",
        text: opts?.clearKey
          ? "Saved API key cleared."
          : `Active across platform: ${data.config.providerLabel} (${data.config.model || "custom model"})`,
      });
    } catch (err: any) {
      setStatusMsg({ kind: "err", text: err?.message || "Save failed." });
    } finally {
      setSaving(false);
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/ai-provider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test",
          provider,
          model: model.trim(),
          baseUrl: baseUrl.trim(),
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Connection test failed.");
      }
      setStatusMsg({
        kind: "ok",
        text: `Connected (${data.latencyMs}ms) — "${data.reply}"`,
      });
    } catch (err: any) {
      setStatusMsg({ kind: "err", text: err?.message || "Connection test failed." });
    } finally {
      setTesting(false);
    }
  };

  const useCliInstead = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      await fetch("/api/ai-provider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save", mode: "cli" }),
      });
      syncLocalStorageMode("cli", provider);
      onSwitchToCliMode();
      setStatusMsg({ kind: "ok", text: "Switched back to Local AI CLI mode." });
    } catch {
      /* ignore */
    } finally {
      setSaving(false);
    }
  };

  const freeProviders = providers.filter((p) => p.tier === "free");
  const premiumProviders = providers.filter((p) => p.tier === "premium");
  const hasSavedKeyForCurrent =
    savedConfig?.provider === provider && savedConfig.hasApiKey;

  return (
    <section className="mt-8 rounded-2xl border border-border bg-surface/40 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <KeyRound className="size-4 text-brand-text" />
            <h2 className="text-sm font-semibold text-foreground">
              Cloud &amp; Free LLM API Setup (Claude, OpenAI, OpenRouter, Gemini, Groq, Ollama, Custom)
            </h2>
          </div>
          <p className="mt-1 text-xs text-muted">
            Connect any free or premium AI API to run evaluations, CV tailoring, cover letters,
            Autopilot batches, Ask assistant, and Apply prefill across the entire platform.
          </p>
        </div>

        {activeMode === "api" && (
          <button
            type="button"
            disabled={saving}
            onClick={useCliInstead}
            className="rounded-full border border-border px-3 py-1 text-xs text-muted hover:text-foreground"
          >
            Switch to Local CLI
          </button>
        )}
      </div>

      {activeMode === "api" && savedConfig?.ready && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-300">
          <Check className="size-3.5 shrink-0" />
          <span>
            Active API Engine: <strong>{savedConfig.providerLabel}</strong> ·{" "}
            <code>{savedConfig.model}</code>
          </span>
        </div>
      )}

      {loading ? (
        <div className="mt-4 flex items-center gap-2 text-xs text-muted">
          <Loader2 className="size-3.5 animate-spin" /> Loading providers…
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {/* Free & Local */}
          <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
              Free Tier, Open &amp; Local Endpoints
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {freeProviders.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => selectProvider(p.id)}
                  className={cn(
                    "rounded-xl border px-3.5 py-2.5 text-left text-xs transition-colors",
                    provider === p.id
                      ? "border-brand/50 bg-brand-soft text-foreground"
                      : "border-border bg-background/60 text-muted hover:text-foreground",
                  )}
                >
                  <div className="font-medium text-foreground">{p.label}</div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-faint">
                    {p.defaultModel || "Any OpenAI-compatible URL + model"}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Premium */}
          <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
              Premium Models (Direct API)
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {premiumProviders.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => selectProvider(p.id)}
                  className={cn(
                    "rounded-xl border px-3.5 py-2.5 text-left text-xs transition-colors",
                    provider === p.id
                      ? "border-brand/50 bg-brand-soft text-foreground"
                      : "border-border bg-background/60 text-muted hover:text-foreground",
                  )}
                >
                  <div className="font-medium text-foreground">{p.label}</div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-faint">
                    {p.defaultModel}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Model + Base URL + API Key */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">
                Model ID
              </label>
              {currentSpec && currentSpec.models.length > 0 && (
                <select
                  value={
                    currentSpec.models.some((m) => m.id === model) ? model : "__custom__"
                  }
                  onChange={(e) => {
                    if (e.target.value !== "__custom__") setModel(e.target.value);
                  }}
                  className="mb-2 w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
                >
                  {currentSpec.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  <option value="__custom__">Custom model ID…</option>
                </select>
              )}
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="e.g. openrouter/free, gpt-4.1, claude-sonnet-4-5"
                className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-xs text-foreground outline-none focus:border-brand/50"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-muted">
                Base URL
              </label>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
                className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-xs text-foreground outline-none focus:border-brand/50"
              />
              <p className="mt-1 text-[11px] text-faint">
                Works with any OpenAI-compatible API (FreeLLMAPI, LM Studio, vLLM, etc.).
              </p>
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-muted">
                API Key {currentSpec && !currentSpec.requiresKey ? "(optional for local)" : ""}
              </label>
              {currentSpec?.docsUrl && (
                <a
                  href={currentSpec.docsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-brand-text hover:underline"
                >
                  Get key <ExternalLink className="size-3" />
                </a>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={
                  hasSavedKeyForCurrent
                    ? `Saved (${savedConfig?.apiKeyPreview}) — leave blank to keep`
                    : currentSpec?.requiresKey
                      ? "Paste API key (stored locally on your machine only)"
                      : "Optional"
                }
                autoComplete="off"
                className="min-w-[240px] flex-1 rounded-xl border border-border bg-background px-3 py-2 font-mono text-xs text-foreground outline-none focus:border-brand/50"
              />
              {hasSavedKeyForCurrent && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => saveProvider({ clearKey: true, activate: false })}
                  className="inline-flex items-center gap-1 rounded-xl border border-border px-3 py-2 text-xs text-muted hover:text-rose-300"
                >
                  <Trash2 className="size-3.5" /> Clear key
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={saving || testing}
              onClick={() => saveProvider({ activate: true })}
              className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-brand-foreground hover:opacity-90 disabled:opacity-50"
            >
              {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
              Connect &amp; Use Across Platform
            </button>
            <button
              type="button"
              disabled={testing || saving}
              onClick={testConnection}
              className="inline-flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-xs font-medium text-foreground hover:border-foreground/25 disabled:opacity-50"
            >
              {testing ? <Loader2 className="size-3.5 animate-spin" /> : <PlugZap className="size-3.5" />}
              Test Connection
            </button>
          </div>

          {statusMsg && (
            <div
              className={cn(
                "rounded-xl border px-3.5 py-2.5 text-xs",
                statusMsg.kind === "ok"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-300",
              )}
            >
              {statusMsg.text}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
