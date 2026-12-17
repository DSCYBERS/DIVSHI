import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import {
  careerOpsRoot,
  pdfReadyReportNumbers,
  readApplications,
  readInbox,
} from "@/lib/career-ops";
import { detectClis, resolveCliOrFallback } from "@/lib/clis";
import { readRememberedCli } from "@/lib/remembered-cli.mjs";
import { readStoredAiConfig, toPublicAiConfig } from "@/lib/ai-provider-store";
import { loadFitTargets } from "@/lib/inbox-fit-profile.mjs";
import { pendingInbox } from "@/lib/inbox-pending.mjs";
import { readJsonObject } from "@/lib/json-body";
import { reportNumberFromCell } from "@/lib/apply/cv-selection.mjs";
import {
  deriveAutopilotItem,
  normalizeAutopilotUrl,
  normalizeBatchLimit,
  normalizeMinScore,
  rankPendingForAutopilot,
} from "@/lib/autopilot-queue.mjs";
import {
  newAutopilotId,
  readAutopilotStore,
  withAutopilotStore,
  type AutopilotItem,
} from "@/lib/autopilot-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function readApplicationKitsSafe(root: string): any[] {
  const dir = path.join(root, "data", "application-kits");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .map((file) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

async function buildSnapshot() {
  const root = careerOpsRoot();
  const inbox = readInbox();
  const applications = readApplications();
  const kits = readApplicationKitsSafe(root);
  const store = readAutopilotStore(root);

  const reportNums = new Set<number>();
  for (const app of applications) {
    const n = reportNumberFromCell(app.report);
    if (n !== null && n > 0) reportNums.add(n);
  }
  for (const item of store.items) {
    if (item.reportN && item.reportN > 0) reportNums.add(item.reportN);
  }
  const pdfReadyReports = await pdfReadyReportNumbers(reportNums);

  const items = store.items
    .map((storedItem) =>
      deriveAutopilotItem({ storedItem, applications, kits, pdfReadyReports }),
    )
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

  let targets = null;
  try {
    targets = loadFitTargets();
  } catch {
    targets = null;
  }

  const candidates = rankPendingForAutopilot({
    inbox,
    applications,
    existingItems: items,
    targets,
    limit: 10,
  });

  const installedClis = detectClis().filter((c) => c.installed);
  const rememberedCli = readRememberedCli(root);
  const active = resolveCliOrFallback(rememberedCli || installedClis[0]?.id || "claude");
  const aiConfig = toPublicAiConfig(readStoredAiConfig(root));

  const stats = {
    pendingInbox: pendingInbox(inbox).length,
    queued: items.filter((i: AutopilotItem) => i.status === "queued").length,
    evaluating: items.filter((i: AutopilotItem) => i.status === "evaluating").length,
    preparingKit: items.filter((i: AutopilotItem) => i.status === "preparing_kit").length,
    readyForReview: items.filter((i: AutopilotItem) => i.status === "ready_for_review").length,
    belowThreshold: items.filter((i: AutopilotItem) => i.status === "below_threshold").length,
    applied: items.filter((i: AutopilotItem) => i.status === "applied").length,
  };

  return {
    items,
    candidates,
    stats,
    cli: {
      mode: aiConfig.mode,
      activeCliId: aiConfig.mode === "api" ? aiConfig.engineId : active?.spec.id ?? null,
      activeCliName:
        aiConfig.mode === "api"
          ? `${aiConfig.providerLabel} · ${aiConfig.model}`
          : active?.spec.name ?? null,
      apiReady: aiConfig.ready,
      provider: aiConfig.provider,
      model: aiConfig.model,
      rememberedCli: rememberedCli ?? null,
      installedClis: installedClis.map((c) => ({ id: c.id, name: c.name })),
    },
  };
}

export async function GET() {
  try {
    return NextResponse.json(await buildSnapshot(), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Could not load autopilot state." },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  const body = await readJsonObject<{
    limit?: unknown;
    minScore?: unknown;
    urls?: unknown;
  }>(req);
  if (!body) {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const limit = normalizeBatchLimit(body.limit);
  const minScore = normalizeMinScore(body.minScore);
  const explicitUrls = Array.isArray(body.urls)
    ? body.urls.filter((u): u is string => typeof u === "string" && u.trim().length > 0)
    : null;

  try {
    const root = careerOpsRoot();
    const inbox = readInbox();
    const applications = readApplications();
    let targets = null;
    try {
      targets = loadFitTargets();
    } catch {
      targets = null;
    }

    const batchId = newAutopilotId();
    const now = new Date().toISOString();

    const created = await withAutopilotStore((store) => {
      const ranked = rankPendingForAutopilot({
        inbox,
        applications,
        existingItems: store.items,
        targets,
        limit: explicitUrls ? 50 : limit,
      });

      const selected = explicitUrls
        ? explicitUrls
            .slice(0, limit)
            .map((url) => {
              const norm = normalizeAutopilotUrl(url);
              const fromRanked = ranked.find((c) => normalizeAutopilotUrl(c.url) === norm);
              if (fromRanked) return fromRanked;
              const fromInbox = inbox.find((j) => normalizeAutopilotUrl(j.url) === norm);
              return fromInbox
                ? {
                    url: fromInbox.url,
                    company: fromInbox.company || "Unknown",
                    role: fromInbox.role || "Role",
                    location: fromInbox.location || "",
                    postedAt: fromInbox.postedAt || "",
                    rankScore: null,
                    rankReason: null,
                  }
                : null;
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)
        : ranked.slice(0, limit);

      const newItems: AutopilotItem[] = selected.map((candidate) => ({
        id: newAutopilotId(),
        batchId,
        url: candidate.url,
        company: candidate.company,
        role: candidate.role,
        location: candidate.location,
        postedAt: candidate.postedAt,
        fitScore: null,
        rankScore: candidate.rankScore,
        rankReason: candidate.rankReason,
        status: "queued",
        minScore,
        createdAt: now,
        updatedAt: now,
      }));

      store.items.unshift(...newItems);
      return newItems;
    }, root);

    return NextResponse.json(
      { batchId, created, snapshot: await buildSnapshot() },
      { status: 201 },
    );
  } catch (error: any) {
    if (error instanceof Error && /lock timeout/i.test(error.message)) {
      return NextResponse.json(
        { error: "Autopilot queue is busy; try again." },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: error?.message || "Could not queue autopilot batch." },
      { status: 500 },
    );
  }
}
