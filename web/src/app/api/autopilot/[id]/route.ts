import { NextResponse } from "next/server";
import { careerOpsRoot } from "@/lib/career-ops";
import { runSetStatus } from "@/lib/core-cli";
import { loadStudioReference } from "@/lib/cv-studio/server";
import { readJsonObject } from "@/lib/json-body";
import { withAutopilotStore, readAutopilotStore, type AutopilotStage } from "@/lib/autopilot-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_STAGES = new Set<AutopilotStage>([
  "queued",
  "evaluating",
  "below_threshold",
  "preparing_kit",
  "ready_for_review",
  "applied",
  "discarded",
  "error",
]);

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const item = readAutopilotStore(careerOpsRoot()).items.find((entry) => entry.id === id);
  if (!item) {
    return NextResponse.json({ error: "Autopilot item not found." }, { status: 404 });
  }
  if (!item.reportN) {
    return NextResponse.json({ item, jobDescription: null });
  }
  const loaded = await loadStudioReference(String(item.reportN));
  if ("error" in loaded) {
    return NextResponse.json({ item, jobDescription: null });
  }
  const jdText = loaded.jd.kind === "text" ? loaded.jd.text : null;
  return NextResponse.json({
    item,
    jobDescription: jdText,
    reportText: loaded.reportText,
  });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const body = await readJsonObject<{
    action?: string;
    status?: AutopilotStage;
    fitScore?: number | null;
    reportN?: number | null;
    trackerNum?: number | null;
    kitId?: string | null;
    pdfReady?: boolean;
    error?: string;
    overrideLowFit?: boolean;
  }>(req);

  if (!body) {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  try {
    const existing = readAutopilotStore(careerOpsRoot()).items.find((entry) => entry.id === id);
    if (!existing) {
      return NextResponse.json({ error: "Autopilot item not found." }, { status: 404 });
    }

    // Tracker status transitions ALWAYS delegate to canonical set-status.mjs
    if (body.action === "mark_applied" || body.action === "discard") {
      const targetState = body.action === "mark_applied" ? "Applied" : "Discarded";
      const rowArg = existing.trackerNum
        ? ["--row", String(existing.trackerNum)]
        : existing.reportN
          ? ["--report", String(existing.reportN)]
          : null;
      if (rowArg) {
        const res = await runSetStatus([
          ...rowArg,
          targetState,
          "--source",
          "web",
          "--json",
        ]);
        if (res.code !== 0) {
          return NextResponse.json(
            { error: res.stderr || res.stdout || "Status update failed." },
            { status: 500 },
          );
        }
      }
    }

    const updated = await withAutopilotStore((store) => {
      const item = store.items.find((entry) => entry.id === id);
      if (!item) return null;

      if (body.action === "mark_applied") {
        item.status = "applied";
      } else if (body.action === "discard") {
        item.status = "discarded";
      } else if (body.action === "override_low_fit") {
        item.overrideLowFit = true;
        item.status = "queued";
        item.error = undefined;
      }

      if (body.status && ALLOWED_STAGES.has(body.status)) {
        item.status = body.status;
      }
      if (body.fitScore !== undefined) {
        item.fitScore =
          typeof body.fitScore === "number" && Number.isFinite(body.fitScore)
            ? body.fitScore
            : null;
      }
      if (body.reportN !== undefined) item.reportN = body.reportN;
      if (body.trackerNum !== undefined) item.trackerNum = body.trackerNum;
      if (body.kitId !== undefined) item.kitId = body.kitId;
      if (body.pdfReady !== undefined) item.pdfReady = Boolean(body.pdfReady);
      if (body.error !== undefined) item.error = body.error || undefined;
      if (body.overrideLowFit !== undefined) item.overrideLowFit = Boolean(body.overrideLowFit);
      item.updatedAt = new Date().toISOString();
      return item;
    });

    if (!updated) {
      return NextResponse.json({ error: "Autopilot item not found." }, { status: 404 });
    }
    return NextResponse.json({ item: updated });
  } catch (error: any) {
    if (error instanceof Error && /lock timeout/i.test(error.message)) {
      return NextResponse.json({ error: "Autopilot queue is busy; try again." }, { status: 409 });
    }
    return NextResponse.json(
      { error: error?.message || "Failed to update autopilot item." },
      { status: 500 },
    );
  }
}
