"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  Mail,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { useJobs } from "@/components/jobs/job-store";
import { ApplyButton } from "@/components/apply-button";
import {
  buildMailtoDraftUrl,
  extractScoreFromText,
  shouldAutoPrepareKit,
} from "@/lib/autopilot-queue.mjs";

type KitOutreach = {
  linkedinRecruiterNote?: string;
  linkedinHiringManagerMessage?: string;
  referralRequestMessage?: string;
  hiringManagerColdEmailSubject?: string;
  hiringManagerColdEmail?: string;
  postApplicationEmailSubject?: string;
  postApplicationEmail?: string;
};

type AutopilotItem = {
  id: string;
  batchId: string;
  url: string;
  company: string;
  role: string;
  location: string;
  postedAt?: string;
  fitScore: number | null;
  rankScore: number | null;
  rankReason: string | null;
  status:
    | "queued"
    | "evaluating"
    | "below_threshold"
    | "preparing_kit"
    | "ready_for_review"
    | "applied"
    | "discarded"
    | "error";
  minScore: number;
  overrideLowFit?: boolean;
  reportN?: number | null;
  trackerNum?: number | null;
  kitId?: string | null;
  pdfReady?: boolean;
  error?: string;
  createdAt: string;
  updatedAt: string;
  kit?: {
    id: string;
    fitSummary: string;
    gaps: string[];
    coverLetter: string;
    answers?: { question: string; answer: string; needsConfirmation?: boolean }[];
    answersCount: number;
    outreach: KitOutreach | null;
    cvFile: string;
  } | null;
};

type Candidate = {
  url: string;
  company: string;
  role: string;
  location: string;
  postedAt: string;
  rankScore: number | null;
  rankReason: string | null;
};

type Snapshot = {
  items: AutopilotItem[];
  candidates: Candidate[];
  stats: {
    pendingInbox: number;
    queued: number;
    evaluating: number;
    preparingKit: number;
    readyForReview: number;
    belowThreshold: number;
    applied: number;
  };
  cli: {
    mode?: "cli" | "api";
    activeCliId: string | null;
    activeCliName: string | null;
    apiReady?: boolean;
    provider?: string;
    model?: string;
    rememberedCli: string | null;
    installedClis: { id: string; name: string }[];
  };
};

type TabKey = "ready" | "active" | "low_fit" | "applied" | "upcoming";

const STATUS_BADGE: Record<AutopilotItem["status"], { label: string; cls: string }> = {
  queued: { label: "Queued", cls: "border-border bg-surface-raised text-muted" },
  evaluating: { label: "Evaluating", cls: "border-brand/40 bg-brand-soft text-brand-text" },
  preparing_kit: { label: "Building Kit", cls: "border-brand/40 bg-brand-soft text-brand-text" },
  ready_for_review: { label: "Ready to Review", cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300" },
  below_threshold: { label: "Low Fit (< 4.0)", cls: "border-amber-500/40 bg-amber-500/15 text-amber-300" },
  applied: { label: "Applied", cls: "border-sky-500/40 bg-sky-500/15 text-sky-300" },
  discarded: { label: "Discarded", cls: "border-border bg-surface text-muted" },
  error: { label: "Needs Attention", cls: "border-rose-500/40 bg-rose-500/15 text-rose-300" },
};

export function AutopilotCockpit() {
  const { jobs, startJob } = useJobs();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<TabKey>("ready");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [batchLimit, setBatchLimit] = useState(5);
  const [minScore, setMinScore] = useState(4.0);
  const [starting, setStarting] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [queueQuery, setQueueQuery] = useState("");

  // Maps item.id -> active job.id for evaluate & pdf workers
  const evalJobByItem = useRef(new Map<string, string>());
  const pdfJobByItem = useRef(new Map<string, string>());
  const kitRunningItems = useRef(new Set<string>());
  const processingQueue = useRef(false);

  const loadSnapshot = useCallback(async () => {
    try {
      const res = await fetch("/api/autopilot", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load autopilot state.");
      setSnapshot(data);
      setError("");
    } catch (err: any) {
      setError(err?.message || "Could not load autopilot state.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  const patchItem = useCallback(
    async (id: string, payload: Record<string, unknown>) => {
      const res = await fetch(`/api/autopilot/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Update failed.");
      await loadSnapshot();
      return data.item as AutopilotItem;
    },
    [loadSnapshot],
  );

  // Build tailored CV PDF + application kit once an item passes the score threshold
  const runKitPreparation = useCallback(
    async (item: AutopilotItem, reportN: number, cliId: string) => {
      if (kitRunningItems.current.has(item.id)) return;
      kitRunningItems.current.add(item.id);
      try {
        await patchItem(item.id, { status: "preparing_kit", reportN });

        // 1. Trigger tailored CV PDF generation via JobsProvider if not already on disk
        if (!item.pdfReady && !pdfJobByItem.current.has(item.id)) {
          const pdfJobId = startJob({
            title: `Tailored CV — ${item.company}`,
            subtitle: item.role,
            kind: "pdf",
            input: String(reportN),
            page: "/autopilot",
            batchId: item.batchId,
          });
          if (pdfJobId) pdfJobByItem.current.set(item.id, pdfJobId);
        }

        // 2. Skip re-building Application Kit if one is already persisted on retry
        const existingKitId = item.kitId || item.kit?.id || null;
        if (existingKitId) {
          await patchItem(item.id, {
            status: "ready_for_review",
            kitId: existingKitId,
            error: "",
          });
          return;
        }

        // 3. Fetch archived JD text from the evaluation report, then build Application Kit
        const detailRes = await fetch(`/api/autopilot/${encodeURIComponent(item.id)}`, {
          cache: "no-store",
        });
        const detail = await detailRes.json().catch(() => ({}));
        const jdText: string =
          detail?.jobDescription ||
          detail?.reportText ||
          `${item.company} — ${item.role}\nLocation: ${item.location}\nURL: ${item.url}`;

        const kitRes = await fetch("/api/application-kit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jobDescription: jdText,
            formQuestions: "",
            cliId,
          }),
        });
        const kitData = await kitRes.json().catch(() => ({}));
        if (!kitRes.ok || !kitData?.kit?.id) {
          throw new Error(kitData?.error || "Application kit generation failed.");
        }

        await patchItem(item.id, {
          status: "ready_for_review",
          kitId: kitData.kit.id,
          error: "",
        });
      } catch (err: any) {
        await patchItem(item.id, {
          status: "error",
          error: err?.message || "Failed while preparing CV/cover kit.",
        }).catch(() => {});
      } finally {
        kitRunningItems.current.delete(item.id);
      }
    },
    [patchItem, startJob],
  );

  // Watch running evaluate/pdf jobs from JobsProvider and advance the Autopilot state machine
  useEffect(() => {
    if (!snapshot) return;
    const cliId = snapshot.cli.activeCliId || "claude";

    for (const item of snapshot.items) {
      if (item.status === "evaluating") {
        const evalJobId = evalJobByItem.current.get(item.id);
        const job = evalJobId ? jobs.find((j) => j.id === evalJobId) : undefined;
        if (!job || job.status === "running") continue;

        evalJobByItem.current.delete(item.id);
        if (job.status === "error" || job.status === "gated") {
          const msg =
            job.gate?.message ||
            job.text.trim().slice(-240) ||
            "Evaluation could not complete. Check your AI CLI login/quota in Config.";
          patchItem(item.id, { status: "error", error: msg }).catch(() => {});
          continue;
        }

        const score = job.result?.score ?? extractScoreFromText(job.text);
        const reportN = job.reportN ?? item.reportN ?? null;

        if (!reportN) {
          patchItem(item.id, {
            status: "error",
            fitScore: score,
            error: "Evaluation finished without saving a report. Check worker logs.",
          }).catch(() => {});
          continue;
        }

        if (score !== null && !shouldAutoPrepareKit(score, item.minScore) && !item.overrideLowFit) {
          patchItem(item.id, {
            status: "below_threshold",
            fitScore: score,
            reportN,
            error: "",
          }).catch(() => {});
        } else {
          patchItem(item.id, {
            fitScore: score,
            reportN,
            status: "preparing_kit",
          })
            .then((updated) => runKitPreparation(updated, reportN, cliId))
            .catch(() => {});
        }
      }

      if (item.status === "preparing_kit" || item.status === "ready_for_review") {
        const pdfJobId = pdfJobByItem.current.get(item.id);
        const pdfJob = pdfJobId ? jobs.find((j) => j.id === pdfJobId) : undefined;
        if (pdfJob && pdfJob.status === "done") {
          pdfJobByItem.current.delete(item.id);
          if (!item.pdfReady) {
            patchItem(item.id, { pdfReady: true }).catch(() => {});
          }
        } else if (pdfJob && (pdfJob.status === "error" || pdfJob.status === "gated")) {
          pdfJobByItem.current.delete(item.id);
          const pdfErr =
            pdfJob.gate?.message ||
            pdfJob.text.trim().slice(-200) ||
            "Tailored CV PDF build did not finish; retry from CV Studio or Regenerate.";
          if (!item.error) {
            patchItem(item.id, { error: pdfErr }).catch(() => {});
          }
        }
      }
    }
  }, [jobs, snapshot, patchItem, runKitPreparation]);

  // Kick off queued items sequentially via JobsProvider
  useEffect(() => {
    if (!snapshot || processingQueue.current) return;
    const queued = snapshot.items.filter((i) => i.status === "queued");
    if (queued.length === 0) return;

    processingQueue.current = true;
    (async () => {
      try {
        for (const item of queued) {
          if (item.reportN && (item.overrideLowFit || shouldAutoPrepareKit(item.fitScore, item.minScore))) {
            const cliId = snapshot.cli.activeCliId || "claude";
            await runKitPreparation(item, item.reportN, cliId);
            continue;
          }
          const jobId = startJob({
            title: `Evaluate — ${item.company}`,
            subtitle: item.role,
            kind: "evaluate",
            input: item.url,
            page: "/autopilot",
            batchId: item.batchId,
          });
          if (!jobId) {
            await patchItem(item.id, {
              status: "error",
              error: "No installed AI CLI is available. Configure one in Config first.",
            });
            continue;
          }
          evalJobByItem.current.set(item.id, jobId);
          await patchItem(item.id, { status: "evaluating", error: "" });
        }
      } finally {
        processingQueue.current = false;
      }
    })();
  }, [snapshot, startJob, patchItem, runKitPreparation]);

  const startBatch = async (urls?: string[]) => {
    setStarting(true);
    setError("");
    try {
      const res = await fetch("/api/autopilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          limit: urls ? urls.length : batchLimit,
          minScore,
          ...(urls ? { urls } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start Autopilot batch.");
      if (data.snapshot) setSnapshot(data.snapshot);
      else await loadSnapshot();
      setTab("active");
    } catch (err: any) {
      setError(err?.message || "Could not start Autopilot batch.");
    } finally {
      setStarting(false);
    }
  };

  const handleAction = async (
    id: string,
    action: "mark_applied" | "discard" | "override_low_fit",
  ) => {
    setActionBusy(`${id}:${action}`);
    try {
      await patchItem(id, { action });
      if (action === "mark_applied" || action === "discard") {
        setSelectedId((cur) => (cur === id ? null : cur));
      }
    } catch (err: any) {
      setError(err?.message || "Action failed.");
    } finally {
      setActionBusy(null);
    }
  };

  const retryFailedItems = async () => {
    const failed = (snapshot?.items ?? []).filter((i) => i.status === "error");
    if (!failed.length) return;
    setActionBusy("retry-failed");
    setError("");
    try {
      for (const item of failed) {
        await patchItem(item.id, { status: "queued", error: "" });
      }
      setTab("active");
    } catch (err: any) {
      setError(err?.message || "Could not re-queue failed items.");
    } finally {
      setActionBusy(null);
    }
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      /* ignore */
    }
  };

  const filteredItems = useMemo(() => {
    const items = snapshot?.items ?? [];
    const byTab =
      tab === "ready"
        ? items.filter((i) => i.status === "ready_for_review")
        : tab === "active"
          ? items.filter((i) => ["queued", "evaluating", "preparing_kit", "error"].includes(i.status))
          : tab === "low_fit"
            ? items.filter((i) => i.status === "below_threshold")
            : tab === "applied"
              ? items.filter((i) => i.status === "applied")
              : [];
    const q = queueQuery.trim().toLowerCase();
    if (!q) return byTab;
    return byTab.filter((i) =>
      `${i.company} ${i.role} ${i.location}`.toLowerCase().includes(q),
    );
  }, [snapshot, tab, queueQuery]);

  const filteredCandidates = useMemo(() => {
    const list = snapshot?.candidates ?? [];
    const q = queueQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) =>
      `${c.company} ${c.role} ${c.location}`.toLowerCase().includes(q),
    );
  }, [snapshot, queueQuery]);

  const failedCount = useMemo(
    () => (snapshot?.items ?? []).filter((i) => i.status === "error").length,
    [snapshot],
  );

  const selectedItem = useMemo(() => {
    if (!filteredItems.length) return null;
    return filteredItems.find((i) => i.id === selectedId) ?? filteredItems[0];
  }, [filteredItems, selectedId]);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-6 py-10">
        <div className="flex items-center gap-2 text-sm text-muted">
          <Loader2 className="size-4 animate-spin" />
          Loading Autopilot Copilot…
        </div>
      </div>
    );
  }

  const stats = snapshot?.stats ?? {
    pendingInbox: 0,
    queued: 0,
    evaluating: 0,
    preparingKit: 0,
    readyForReview: 0,
    belowThreshold: 0,
    applied: 0,
  };

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <Bot className="size-6 text-brand-text" />
            <h1 className="font-display text-2xl tracking-tight text-landing">
              DIVSHI GenAI Autopilot
            </h1>
            <span className="rounded-full border border-brand/30 bg-brand-soft px-2.5 py-0.5 text-xs font-medium text-brand-text">
              Human-in-the-loop
            </span>
          </div>
          <p className="mt-1.5 max-w-2xl text-sm text-muted">
            Ranks pending jobs against your CV, runs AI evaluation, and automatically generates a
            tailored CV PDF, cover letter, screening answers, and email drafts for strong matches.
            Every application pauses here so you review and click Submit yourself.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/scheduled-scans"
            className="inline-flex items-center gap-1.5 rounded-full border border-border px-3.5 py-1.5 text-xs font-medium text-muted hover:border-foreground/20 hover:text-foreground"
          >
            24/7 Scans
          </Link>
          <button
            type="button"
            onClick={loadSnapshot}
            className="inline-flex items-center gap-1.5 rounded-full border border-border px-3.5 py-1.5 text-xs font-medium text-muted hover:border-foreground/20 hover:text-foreground"
          >
            <RefreshCw className="size-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Guardrail + CLI Readiness */}
      <div className="mt-5 grid gap-3 md:grid-cols-2">
        <div className="flex items-start gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-4 py-3 text-xs text-muted">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-400" />
          <div>
            <span className="font-medium text-foreground">Review-before-Submit enforced:</span>{" "}
            Autopilot never submits forms, sends emails, or clears assessments automatically.
          </div>
        </div>
        <div className="flex items-start justify-between gap-3 rounded-xl border border-border bg-surface/60 px-4 py-3 text-xs text-muted">
          <div>
            <span className="font-medium text-foreground">AI Runner:</span>{" "}
            {snapshot?.cli.activeCliName ? (
              <span>
                {snapshot.cli.activeCliName} (<code>{snapshot.cli.activeCliId}</code>)
              </span>
            ) : (
              <span className="text-rose-400">No installed CLI or API provider configured</span>
            )}
            <div className="mt-0.5 text-[11px] text-muted">
              {snapshot?.cli.mode === "api"
                ? snapshot.cli.apiReady
                  ? "Connected via direct LLM API (Config)."
                  : "API mode selected, but key/model/URL is incomplete — finish setup in Config."
                : "Make sure your chosen CLI is signed in, or connect any Cloud/Free API in Config."}
            </div>
          </div>
          <Link href="/config" className="shrink-0 font-medium text-brand-text hover:underline">
            Config →
          </Link>
        </div>
      </div>

      {/* Controls */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-2 text-muted">
            Batch size
            <select
              value={batchLimit}
              onChange={(e) => setBatchLimit(Number(e.target.value))}
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
            >
              <option value={3}>Top 3 roles</option>
              <option value={5}>Top 5 roles</option>
              <option value={10}>Top 10 roles</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-muted">
            Auto-kit threshold
            <select
              value={minScore}
              onChange={(e) => setMinScore(Number(e.target.value))}
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
            >
              <option value={4.0}>≥ 4.0 / 5 (Recommended)</option>
              <option value={4.5}>≥ 4.5 / 5 (Strict)</option>
              <option value={3.5}>≥ 3.5 / 5 (Broad)</option>
            </select>
          </label>
          <span className="text-muted">
            Pending queue: <strong className="text-foreground">{stats.pendingInbox}</strong> roles
          </span>
        </div>

        <button
          type="button"
          disabled={starting || stats.pendingInbox === 0}
          onClick={() => startBatch()}
          className={cn(
            "inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold transition-colors",
            starting || stats.pendingInbox === 0
              ? "cursor-not-allowed bg-surface-raised text-muted"
              : "bg-brand text-brand-foreground hover:opacity-90",
          )}
        >
          {starting ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
          Run Autopilot Batch
        </button>
      </div>

      {error && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          <AlertTriangle className="size-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Stage Tabs + Filter */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["ready", `Ready to Review (${stats.readyForReview})`],
              ["active", `Running / Attention (${stats.queued + stats.evaluating + stats.preparingKit + failedCount})`],
              ["low_fit", `Low Fit (${stats.belowThreshold})`],
              ["applied", `Applied (${stats.applied})`],
              ["upcoming", `Up Next (${snapshot?.candidates.length ?? 0})`],
            ] as [TabKey, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
                tab === key
                  ? "bg-brand-soft text-brand-text"
                  : "text-muted hover:bg-surface-hover hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {failedCount > 0 && (
            <button
              type="button"
              disabled={actionBusy !== null}
              onClick={retryFailedItems}
              className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
            >
              <RefreshCw className="size-3" />
              Retry Failed ({failedCount})
            </button>
          )}
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
            <input
              type="search"
              value={queueQuery}
              onChange={(e) => setQueueQuery(e.target.value)}
              placeholder="Filter role or company…"
              aria-label="Filter Autopilot roles"
              className="w-48 rounded-full border border-border bg-background py-1.5 pl-8 pr-3 text-xs text-foreground placeholder:text-faint focus:border-brand/40 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Upcoming ranked candidates */}
      {tab === "upcoming" ? (
        <div className="mt-4 space-y-2.5">
          {filteredCandidates.length ? (
            filteredCandidates.map((c) => (
              <div
                key={c.url}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">{c.company}</span>
                    <span className="text-sm text-muted">— {c.role}</span>
                    {c.rankScore !== null && (
                      <span className="rounded-full border border-brand/30 bg-brand-soft px-2 py-0.5 text-[11px] text-brand-text">
                        Rank {c.rankScore}/5
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-muted">
                    {c.location || "Location unspecified"}
                    {c.rankReason ? ` · ${c.rankReason}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={starting}
                  onClick={() => startBatch([c.url])}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:border-brand/40 hover:bg-brand-soft"
                >
                  <Sparkles className="size-3.5" />
                  Prepare This Role
                </button>
              </div>
            ))
          ) : (
            <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted">
              No pending candidates left in <code>data/pipeline.md</code>. Run a scan in{" "}
              <Link href="/explore" className="text-brand-text hover:underline">
                Explore
              </Link>
              .
            </p>
          )}
        </div>
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-12">
          {/* Left list */}
          <div className="space-y-2.5 lg:col-span-5">
            {filteredItems.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted">
                Nothing in this stage yet. Click <strong>Run Autopilot Batch</strong> above to
                evaluate and build kits for your top matches.
              </div>
            ) : (
              filteredItems.map((item) => {
                const badge = STATUS_BADGE[item.status];
                const isSelected = selectedItem?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={cn(
                      "w-full rounded-xl border p-3.5 text-left transition-colors",
                      isSelected
                        ? "border-brand/50 bg-brand-soft/40"
                        : "border-border bg-surface hover:border-foreground/20",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-foreground">
                          {item.company}
                        </div>
                        <div className="truncate text-xs text-muted">{item.role}</div>
                      </div>
                      <span
                        className={cn(
                          "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                          badge.cls,
                        )}
                      >
                        {item.fitScore !== null ? `${item.fitScore}/5 · ` : ""}
                        {badge.label}
                      </span>
                    </div>
                    {item.error && (
                      <p className="mt-2 line-clamp-2 text-[11px] text-rose-300">{item.error}</p>
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Right review & launch drawer */}
          <div className="lg:col-span-7">
            {selectedItem ? (
              <div className="rounded-2xl border border-border bg-surface p-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
                  <div>
                    <h2 className="text-lg font-semibold text-foreground">
                      {selectedItem.company} — {selectedItem.role}
                    </h2>
                    <p className="mt-0.5 text-xs text-muted">
                      {selectedItem.location || "Location unspecified"}
                      {selectedItem.fitScore !== null ? ` · Fit ${selectedItem.fitScore}/5` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedItem.kit && (
                      <button
                        type="button"
                        onClick={() => {
                          const k = selectedItem.kit!;
                          const sections = [
                            `# ${selectedItem.company} — ${selectedItem.role}`,
                            `Score: ${selectedItem.fitScore ?? "—"}/5`,
                            k.fitSummary ? `\n## Fit Summary\n${k.fitSummary}` : "",
                            k.gaps.length ? `\n## Gaps\n- ${k.gaps.join("\n- ")}` : "",
                            k.coverLetter ? `\n## Cover Letter\n${k.coverLetter}` : "",
                            k.answers?.length
                              ? `\n## Form Answers\n${k.answers.map((a) => `### ${a.question}\n${a.answer}`).join("\n\n")}`
                              : "",
                            k.outreach?.hiringManagerColdEmail
                              ? `\n## Hiring Manager Email\nSubject: ${k.outreach.hiringManagerColdEmailSubject || ""}\n\n${k.outreach.hiringManagerColdEmail}`
                              : "",
                          ]
                            .filter(Boolean)
                            .join("\n");
                          void copyText("full-kit", sections);
                        }}
                        className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1 text-xs text-muted hover:text-foreground"
                      >
                        {copiedKey === "full-kit" ? <Check className="size-3 text-emerald-400" /> : <Copy className="size-3" />}
                        {copiedKey === "full-kit" ? "Copied Kit" : "Copy Full Kit"}
                      </button>
                    )}
                    <a
                      href={selectedItem.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1 text-xs text-muted hover:text-foreground"
                    >
                      Posting <ExternalLink className="size-3" />
                    </a>
                    {selectedItem.trackerNum && (
                      <Link
                        href={`/pipeline/${selectedItem.trackerNum}`}
                        className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1 text-xs text-muted hover:text-foreground"
                      >
                        Report #{selectedItem.trackerNum}
                      </Link>
                    )}
                  </div>
                </div>

                {/* Launch actions */}
                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  {selectedItem.trackerNum && (
                    <ApplyButton
                      n={String(selectedItem.trackerNum)}
                      url={selectedItem.url}
                      company={selectedItem.company}
                      pdfReady={Boolean(selectedItem.pdfReady)}
                    />
                  )}
                  {selectedItem.status === "below_threshold" && (
                    <button
                      type="button"
                      disabled={actionBusy !== null}
                      onClick={() => handleAction(selectedItem.id, "override_low_fit")}
                      className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-3.5 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
                    >
                      Override & Build Kit Anyway
                    </button>
                  )}
                  {selectedItem.status !== "applied" && selectedItem.status !== "discarded" && (
                    <>
                      <button
                        type="button"
                        disabled={actionBusy !== null}
                        onClick={() => handleAction(selectedItem.id, "mark_applied")}
                        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                      >
                        <CheckCircle2 className="size-3.5" />
                        Mark Applied
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy !== null}
                        onClick={() => handleAction(selectedItem.id, "discard")}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs text-muted hover:text-rose-300"
                      >
                        <Trash2 className="size-3.5" />
                        Discard
                      </button>
                    </>
                  )}
                </div>

                {/* Tailored CV & Kit Details */}
                {selectedItem.trackerNum && (
                  <div className="mt-4 flex flex-wrap gap-2 text-xs">
                    {selectedItem.pdfReady && (
                      <a
                        href={`/api/cv-pdf?application=${selectedItem.trackerNum}`}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 font-medium text-foreground hover:border-brand/40"
                      >
                        <FileText className="size-3.5 text-brand-text" />
                        View Tailored CV PDF
                      </a>
                    )}
                    <Link
                      href={`/pipeline/${selectedItem.trackerNum}/cv-studio`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-muted hover:text-foreground"
                    >
                      Edit in CV Studio
                    </Link>
                  </div>
                )}

                {selectedItem.kit ? (
                  <div className="mt-5 space-y-4 text-xs">
                    {selectedItem.kit.fitSummary && (
                      <div className="rounded-xl border border-border bg-background/60 p-3.5">
                        <div className="font-semibold text-foreground">Fit Summary</div>
                        <p className="mt-1 leading-relaxed text-muted">
                          {selectedItem.kit.fitSummary}
                        </p>
                      </div>
                    )}

                    {selectedItem.kit.gaps.length > 0 && (
                      <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3.5">
                        <div className="font-semibold text-amber-300">Gaps & Risk Watchouts</div>
                        <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted">
                          {selectedItem.kit.gaps.map((gap, idx) => (
                            <li key={idx}>{gap}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {selectedItem.kit.coverLetter && (
                      <div className="rounded-xl border border-border bg-background/60 p-3.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-foreground">
                            Tailored Cover Letter
                          </span>
                          <button
                            type="button"
                            onClick={() => copyText("cover", selectedItem.kit!.coverLetter)}
                            className="inline-flex items-center gap-1 text-brand-text hover:underline"
                          >
                            {copiedKey === "cover" ? (
                              <Check className="size-3" />
                            ) : (
                              <Copy className="size-3" />
                            )}
                            {copiedKey === "cover" ? "Copied" : "Copy"}
                          </button>
                        </div>
                        <pre className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap font-sans leading-relaxed text-muted">
                          {selectedItem.kit.coverLetter}
                        </pre>
                      </div>
                    )}

                    {selectedItem.kit.outreach?.hiringManagerColdEmail && (
                      <div className="rounded-xl border border-border bg-background/60 p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            Direct Application / Hiring Manager Email Draft
                          </span>
                          <div className="flex items-center gap-3">
                            <a
                              href={buildMailtoDraftUrl({
                                subject:
                                  selectedItem.kit.outreach.hiringManagerColdEmailSubject ||
                                  `Application: ${selectedItem.role}`,
                                body: selectedItem.kit.outreach.hiringManagerColdEmail,
                              })}
                              className="inline-flex items-center gap-1 text-emerald-300 hover:underline"
                            >
                              <Mail className="size-3" />
                              Open Email Draft
                            </a>
                            <button
                              type="button"
                              onClick={() =>
                                copyText(
                                  "email",
                                  `Subject: ${selectedItem.kit!.outreach?.hiringManagerColdEmailSubject || ""}\n\n${selectedItem.kit!.outreach?.hiringManagerColdEmail || ""}`,
                                )
                              }
                              className="inline-flex items-center gap-1 text-brand-text hover:underline"
                            >
                              {copiedKey === "email" ? (
                                <Check className="size-3" />
                              ) : (
                                <Copy className="size-3" />
                              )}
                              {copiedKey === "email" ? "Copied" : "Copy"}
                            </button>
                          </div>
                        </div>
                        {selectedItem.kit.outreach.hiringManagerColdEmailSubject && (
                          <div className="mt-1.5 text-foreground">
                            <strong>Subject:</strong>{" "}
                            {selectedItem.kit.outreach.hiringManagerColdEmailSubject}
                          </div>
                        )}
                        <pre className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap font-sans leading-relaxed text-muted">
                          {selectedItem.kit.outreach.hiringManagerColdEmail}
                        </pre>
                      </div>
                    )}

                    {selectedItem.kit.answers && selectedItem.kit.answers.length > 0 && (
                      <div className="rounded-xl border border-border bg-background/60 p-3.5 space-y-2.5">
                        <div className="font-semibold text-foreground">
                          Screening & Application Form Answers ({selectedItem.kit.answers.length})
                        </div>
                        {selectedItem.kit.answers.map((qa, idx) => (
                          <div key={idx} className="rounded-lg border border-border/70 bg-surface/60 p-2.5">
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-medium text-foreground">{qa.question}</span>
                              <button
                                type="button"
                                onClick={() => copyText(`qa-${idx}`, qa.answer)}
                                className="inline-flex shrink-0 items-center gap-1 text-brand-text hover:underline"
                              >
                                {copiedKey === `qa-${idx}` ? (
                                  <Check className="size-3" />
                                ) : (
                                  <Copy className="size-3" />
                                )}
                                {copiedKey === `qa-${idx}` ? "Copied" : "Copy"}
                              </button>
                            </div>
                            <p className="mt-1 whitespace-pre-wrap leading-relaxed text-muted">
                              {qa.answer}
                            </p>
                            {qa.needsConfirmation && (
                              <div className="mt-1 text-[11px] text-amber-300">
                                Verify this detail before pasting into the form.
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {(selectedItem.kit.outreach?.linkedinRecruiterNote ||
                      selectedItem.kit.outreach?.linkedinHiringManagerMessage ||
                      selectedItem.kit.outreach?.postApplicationEmail) && (
                      <div className="rounded-xl border border-border bg-background/60 p-3.5 space-y-2.5">
                        <div className="font-semibold text-foreground">
                          LinkedIn & Post-Application Outreach Drafts
                        </div>
                        {selectedItem.kit.outreach.linkedinRecruiterNote && (
                          <div className="rounded-lg border border-border/70 bg-surface/60 p-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-foreground">LinkedIn Recruiter Note</span>
                              <button
                                type="button"
                                onClick={() =>
                                  copyText("li-recruiter", selectedItem.kit!.outreach!.linkedinRecruiterNote!)
                                }
                                className="inline-flex items-center gap-1 text-brand-text hover:underline"
                              >
                                {copiedKey === "li-recruiter" ? <Check className="size-3" /> : <Copy className="size-3" />}
                                {copiedKey === "li-recruiter" ? "Copied" : "Copy"}
                              </button>
                            </div>
                            <p className="mt-1 whitespace-pre-wrap leading-relaxed text-muted">
                              {selectedItem.kit.outreach.linkedinRecruiterNote}
                            </p>
                          </div>
                        )}
                        {selectedItem.kit.outreach.linkedinHiringManagerMessage && (
                          <div className="rounded-lg border border-border/70 bg-surface/60 p-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-foreground">LinkedIn Hiring Manager Message</span>
                              <button
                                type="button"
                                onClick={() =>
                                  copyText(
                                    "li-hm",
                                    selectedItem.kit!.outreach!.linkedinHiringManagerMessage!,
                                  )
                                }
                                className="inline-flex items-center gap-1 text-brand-text hover:underline"
                              >
                                {copiedKey === "li-hm" ? <Check className="size-3" /> : <Copy className="size-3" />}
                                {copiedKey === "li-hm" ? "Copied" : "Copy"}
                              </button>
                            </div>
                            <p className="mt-1 whitespace-pre-wrap leading-relaxed text-muted">
                              {selectedItem.kit.outreach.linkedinHiringManagerMessage}
                            </p>
                          </div>
                        )}
                        {selectedItem.kit.outreach.postApplicationEmail && (
                          <div className="rounded-lg border border-border/70 bg-surface/60 p-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium text-foreground">Post-Application Follow-Up Email</span>
                              <div className="flex items-center gap-3">
                                <a
                                  href={buildMailtoDraftUrl({
                                    subject:
                                      selectedItem.kit.outreach.postApplicationEmailSubject ||
                                      `Follow-up: ${selectedItem.role}`,
                                    body: selectedItem.kit.outreach.postApplicationEmail,
                                  })}
                                  className="inline-flex items-center gap-1 text-emerald-300 hover:underline"
                                >
                                  <Mail className="size-3" />
                                  Open Email Draft
                                </a>
                                <button
                                  type="button"
                                  onClick={() =>
                                    copyText(
                                      "followup-email",
                                      `Subject: ${selectedItem.kit!.outreach?.postApplicationEmailSubject || ""}\n\n${selectedItem.kit!.outreach?.postApplicationEmail || ""}`,
                                    )
                                  }
                                  className="inline-flex items-center gap-1 text-brand-text hover:underline"
                                >
                                  {copiedKey === "followup-email" ? <Check className="size-3" /> : <Copy className="size-3" />}
                                  {copiedKey === "followup-email" ? "Copied" : "Copy"}
                                </button>
                              </div>
                            </div>
                            <p className="mt-1 whitespace-pre-wrap leading-relaxed text-muted">
                              {selectedItem.kit.outreach.postApplicationEmail}
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-5 rounded-xl border border-dashed border-border p-4 text-xs text-muted">
                    {selectedItem.status === "evaluating" || selectedItem.status === "preparing_kit"
                      ? "AI worker is running… watch progress in the sidebar pill."
                      : selectedItem.status === "below_threshold"
                        ? `Scored ${selectedItem.fitScore}/5 (below ${selectedItem.minScore}/5). Click "Override & Build Kit Anyway" if you still want to prepare materials.`
                        : "Application kit will appear here once generated."}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-border p-10 text-center text-xs text-muted">
                Select an application on the left to review its tailored CV, cover letter, email
                draft, and launch Playwright prefill.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
