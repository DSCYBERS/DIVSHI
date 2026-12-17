import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import { AI_PROVIDERS, getProviderSpec } from "@/lib/ai-providers.mjs";
import {
  readStoredAiConfig,
  saveStoredAiConfig,
  toPublicAiConfig,
} from "@/lib/ai-provider-store";
import { runApiCompletion } from "@/lib/ai-completion";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const config = toPublicAiConfig(readStoredAiConfig());
    return NextResponse.json(
      { config, providers: AI_PROVIDERS },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Could not load AI provider settings." },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  const body = await readJsonObject<{
    action?: "save" | "test";
    mode?: "cli" | "api";
    provider?: string;
    model?: string;
    baseUrl?: string;
    apiKey?: string;
    clearKey?: boolean;
  }>(req);

  if (!body) {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (body.provider !== undefined && !getProviderSpec(body.provider)) {
    return NextResponse.json({ error: `Unsupported AI provider: ${body.provider}` }, { status: 400 });
  }

  if (body.action === "test") {
    const startedAt = Date.now();
    try {
      const result = await runApiCompletion({
        prompt: "Reply with exactly: OK",
        configOverride: {
          provider: body.provider,
          model: body.model,
          baseUrl: body.baseUrl,
          apiKey: body.apiKey,
        },
        maxTokens: 32,
        timeoutMs: 25_000,
      });
      return NextResponse.json({
        ok: true,
        latencyMs: Date.now() - startedAt,
        provider: result.provider,
        model: result.model,
        reply: result.text.trim().slice(0, 120),
      });
    } catch (error: any) {
      return NextResponse.json(
        {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: error?.message || "Connection test failed.",
        },
        { status: 400 },
      );
    }
  }

  try {
    const saved = await saveStoredAiConfig({
      mode: body.mode,
      provider: body.provider,
      model: body.model,
      baseUrl: body.baseUrl,
      apiKey: body.apiKey,
      clearKey: body.clearKey,
    });
    return NextResponse.json({
      ok: true,
      config: toPublicAiConfig(saved),
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Could not save AI provider settings." },
      { status: 500 },
    );
  }
}
