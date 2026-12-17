// Pure Autopilot queue ranking, threshold gating, and status derivation.
// Plain .mjs so `node --test` imports it directly with zero build step.

import { orderInbox, scorePosting } from "./core/inbox-rank.mjs";

export const DEFAULT_BATCH_LIMIT = 5;
export const MAX_BATCH_LIMIT = 10;
export const DEFAULT_MIN_SCORE = 4.0;

const APPLIED_STATUSES = new Set([
  "applied",
  "responded",
  "assessment",
  "interview",
  "offer",
  "hired",
]);

const DISCARDED_STATUSES = new Set(["discarded", "rejected", "skip"]);

/** Normalize a posting URL for deduplication across inbox, tracker, and autopilot runs. */
export function normalizeAutopilotUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  try {
    const parsed = new URL(s);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const pathname = parsed.pathname.replace(/\/+$/, "");
    return `${host}${pathname}${parsed.search}`.toLowerCase();
  } catch {
    return s.toLowerCase().replace(/\/+$/, "");
  }
}

function normText(raw) {
  return String(raw || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function normalizeBatchLimit(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_BATCH_LIMIT;
  return Math.min(MAX_BATCH_LIMIT, Math.max(1, Math.round(n)));
}

export function normalizeMinScore(raw) {
  if (raw === undefined || raw === null || raw === "") return DEFAULT_MIN_SCORE;
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_MIN_SCORE;
  return Math.min(5, Math.max(0, Math.round(n * 10) / 10));
}

/** Parse a 0..5 fit score from streamed worker text or a tracker cell (`4.2/5`). */
export function extractScoreFromText(text) {
  const s = String(text || "");
  const verdict = s.match(/VERDICT:\s*([\d.]+)\s*\/\s*5\b/i);
  if (verdict) {
    const n = Number(verdict[1]);
    if (Number.isFinite(n) && n >= 0 && n <= 5) return Math.round(n * 10) / 10;
  }
  const plain = s.match(/\b([0-5](?:\.\d+)?)\s*\/\s*5\b/);
  if (plain) {
    const n = Number(plain[1]);
    if (Number.isFinite(n) && n >= 0 && n <= 5) return Math.round(n * 10) / 10;
  }
  return null;
}

/** Enforce the >= 4.0/5 quality bar before auto-building tailored CV/cover/outreach kits. */
export function shouldAutoPrepareKit(score, minScore = DEFAULT_MIN_SCORE) {
  return typeof score === "number" && Number.isFinite(score) && score >= normalizeMinScore(minScore);
}

/**
 * Rank pending inbox postings against the candidate profile, skipping duplicates
 * already tracked in applications.md or already queued in active autopilot items.
 *
 * @param {{
 *   inbox?: Array<Record<string, any>>,
 *   applications?: Array<Record<string, any>>,
 *   existingItems?: Array<Record<string, any>>,
 *   targets?: Record<string, any> | null,
 *   limit?: number,
 * }} params
 */
export function rankPendingForAutopilot({
  inbox = [],
  applications = [],
  existingItems = [],
  targets = null,
  limit = DEFAULT_BATCH_LIMIT,
}) {
  const seenUrls = new Set();
  const seenPairs = new Set();

  for (const app of applications) {
    const u = normalizeAutopilotUrl(app?.url || app?.applyLink);
    if (u) seenUrls.add(u);
    const pair = `${normText(app?.company)}::${normText(app?.role)}`;
    if (pair !== "::") seenPairs.add(pair);
  }

  for (const item of existingItems) {
    if (item?.status === "discarded") continue;
    const u = normalizeAutopilotUrl(item?.url);
    if (u) seenUrls.add(u);
  }

  const eligible = [];
  for (const job of inbox) {
    if (!job || job.done === true || (job.status && job.status !== "pending")) continue;
    const u = normalizeAutopilotUrl(job.url);
    if (!u || seenUrls.has(u)) continue;
    const pair = `${normText(job.company)}::${normText(job.role)}`;
    if (pair !== "::" && seenPairs.has(pair)) continue;
    eligible.push(job);
  }

  const scored = eligible.map((job) => ({
    ...job,
    fit: scorePosting(
      {
        title: job.role || job.title || "",
        location: job.location || "",
        pay: job.pay || "",
        rankStamp: job.rankStamp || null,
      },
      targets,
    ),
  }));

  const ordered = orderInbox(scored, "fit");
  return ordered.slice(0, normalizeBatchLimit(limit)).map((entry) => ({
    url: entry.url,
    company: entry.company || "Unknown",
    role: entry.role || "Role",
    location: entry.location || "",
    postedAt: entry.postedAt || "",
    rankScore: entry.fit ? entry.fit.score : null,
    rankReason: entry.fit ? entry.fit.reason : null,
  }));
}

/**
 * Reconcile an autopilot item's live stage from canonical tracker rows,
 * application kits, and generated PDF readiness.
 *
 * @param {{
 *   storedItem: Record<string, any>,
 *   applications?: Array<Record<string, any>>,
 *   kits?: Array<Record<string, any>>,
 *   pdfReadyReports?: Set<number>,
 * }} params
 * @returns {any}
 */
export function deriveAutopilotItem({
  storedItem,
  applications = [],
  kits = [],
  pdfReadyReports = new Set(),
}) {
  const itemUrl = normalizeAutopilotUrl(storedItem.url);
  const itemPair = `${normText(storedItem.company)}::${normText(storedItem.role)}`;

  const matchedApp =
    applications.find((app) => {
      if (storedItem.trackerNum && Number(app.n) === Number(storedItem.trackerNum)) return true;
      const appUrl = normalizeAutopilotUrl(app.url || app.applyLink);
      if (itemUrl && appUrl && appUrl === itemUrl) return true;
      const appPair = `${normText(app.company)}::${normText(app.role)}`;
      return itemPair !== "::" && appPair === itemPair;
    }) || null;

  const trackerStatus = normText(matchedApp?.status);
  const trackerScore = matchedApp ? extractScoreFromText(matchedApp.score) : null;
  const trackerNum = matchedApp ? Number.parseInt(String(matchedApp.n), 10) : storedItem.trackerNum ?? null;
  const reportMatch = String(matchedApp?.report || "").match(/\[(\d+)/);
  const reportN = reportMatch ? Number.parseInt(reportMatch[1], 10) : storedItem.reportN ?? null;

  const matchedKit =
    kits.find((kit) => {
      if (storedItem.kitId && kit.id === storedItem.kitId) return true;
      if (trackerNum && kit.trackerNum && Number(kit.trackerNum) === trackerNum) return true;
      const kitPair = `${normText(kit.company)}::${normText(kit.role)}`;
      return itemPair !== "::" && kitPair === itemPair;
    }) || null;

  const fitScore = storedItem.fitScore ?? trackerScore ?? matchedKit?.matchScore ?? null;
  const minScore = normalizeMinScore(storedItem.minScore);
  const pdfReady = Boolean(
    (reportN && pdfReadyReports.has(reportN)) ||
      (matchedApp?.pdf && String(matchedApp.pdf).includes("✅")) ||
      storedItem.pdfReady,
  );

  let status = storedItem.status || "queued";
  if (APPLIED_STATUSES.has(trackerStatus)) {
    status = "applied";
  } else if (DISCARDED_STATUSES.has(trackerStatus) || storedItem.status === "discarded") {
    status = "discarded";
  } else if (storedItem.status === "error") {
    status = "error";
  } else if (fitScore !== null && !shouldAutoPrepareKit(fitScore, minScore) && !storedItem.overrideLowFit) {
    status = "below_threshold";
  } else if (matchedKit && (pdfReady || Boolean(matchedKit.tailoredCvMarkdown))) {
    status = "ready_for_review";
  } else if (storedItem.status === "evaluating" || storedItem.status === "preparing_kit") {
    status = storedItem.status;
  } else if (reportN && (fitScore === null || shouldAutoPrepareKit(fitScore, minScore) || storedItem.overrideLowFit)) {
    status = storedItem.status === "queued" ? "queued" : "preparing_kit";
  }

  return {
    ...storedItem,
    fitScore,
    trackerNum: Number.isFinite(trackerNum) ? trackerNum : null,
    reportN: Number.isFinite(reportN) ? reportN : null,
    kitId: matchedKit?.id ?? storedItem.kitId ?? null,
    pdfReady,
    status,
    kit: matchedKit
      ? {
          id: matchedKit.id,
          fitSummary: matchedKit.fitSummary || "",
          gaps: Array.isArray(matchedKit.gaps) ? matchedKit.gaps : [],
          coverLetter: matchedKit.coverLetter || "",
          answers: Array.isArray(matchedKit.answers) ? matchedKit.answers : [],
          answersCount: Array.isArray(matchedKit.answers) ? matchedKit.answers.length : 0,
          outreach: matchedKit.outreach || null,
          cvFile: matchedKit.cvFile || "",
        }
      : null,
  };
}

/** Build a safe mailto: draft link for the user to review and send manually. */
export function buildMailtoDraftUrl({ to = "", subject = "", body = "" }) {
  const safeTo = String(to || "").trim();
  const safeSubject = String(subject || "").trim().slice(0, 200);
  const safeBody = String(body || "").trim().slice(0, 1800);
  const params = new URLSearchParams();
  if (safeSubject) params.set("subject", safeSubject);
  if (safeBody) params.set("body", safeBody);
  const qs = params.toString();
  return `mailto:${encodeURIComponent(safeTo)}${qs ? `?${qs}` : ""}`;
}
