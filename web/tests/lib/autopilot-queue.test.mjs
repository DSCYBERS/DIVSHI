import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMailtoDraftUrl,
  DEFAULT_BATCH_LIMIT,
  DEFAULT_MIN_SCORE,
  deriveAutopilotItem,
  extractScoreFromText,
  normalizeBatchLimit,
  normalizeMinScore,
  rankPendingForAutopilot,
  shouldAutoPrepareKit,
} from "../../src/lib/autopilot-queue.mjs";

test("batch limits and score thresholds clamp cleanly", () => {
  assert.equal(normalizeBatchLimit(undefined), DEFAULT_BATCH_LIMIT);
  assert.equal(normalizeBatchLimit(0), 1);
  assert.equal(normalizeBatchLimit(99), 10);
  assert.equal(normalizeMinScore(undefined), DEFAULT_MIN_SCORE);
  assert.equal(normalizeMinScore(7), 5);
  assert.equal(normalizeMinScore(-1), 0);
});

test("shouldAutoPrepareKit enforces >= 4.0/5 by default", () => {
  assert.equal(shouldAutoPrepareKit(4.0), true);
  assert.equal(shouldAutoPrepareKit(4.3), true);
  assert.equal(shouldAutoPrepareKit(3.9), false);
  assert.equal(shouldAutoPrepareKit(null), false);
});

test("extractScoreFromText parses verdict and tracker scores", () => {
  assert.equal(extractScoreFromText("VERDICT: 4.3/5 — Strong match"), 4.3);
  assert.equal(extractScoreFromText("4.1/5"), 4.1);
  assert.equal(extractScoreFromText("No score yet"), null);
});

test("rankPendingForAutopilot skips tracked/active duplicates and ranks profile matches", () => {
  const inbox = [
    { done: false, url: "https://jobs.example.com/1", company: "Acme", role: "Staff C++ Engineer", location: "US" },
    { done: false, url: "https://jobs.example.com/2/", company: "Beta", role: "Full Stack Developer", location: "India" },
    { done: false, url: "https://jobs.example.com/3", company: "Gamma", role: "React Developer", location: "Bengaluru, India" },
    { done: true, url: "https://jobs.example.com/4", company: "Delta", role: "Full Stack Developer", location: "India" },
  ];
  const applications = [
    { n: "1", company: "Beta", role: "Full Stack Developer", url: "https://jobs.example.com/2", status: "Evaluated" },
  ];
  const ranked = rankPendingForAutopilot({
    inbox,
    applications,
    targets: { roles: ["Full Stack Developer", "React"], places: ["India", "Bengaluru"], wantsRemote: true },
    limit: 5,
  });

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].company, "Gamma");
  assert.equal(ranked[1].company, "Acme");
});

test("deriveAutopilotItem enforces below_threshold, ready_for_review, and applied from canonical state", () => {
  const lowFit = deriveAutopilotItem({
    storedItem: { id: "a", url: "https://x.com/1", company: "X", role: "Dev", status: "queued", minScore: 4.0 },
    applications: [{ n: "1", company: "X", role: "Dev", url: "https://x.com/1", score: "3.4/5", status: "Evaluated", report: "[1](reports/1-x.md)" }],
    kits: [],
    pdfReadyReports: new Set(),
  });
  assert.equal(lowFit.status, "below_threshold");
  assert.equal(lowFit.fitScore, 3.4);

  const ready = deriveAutopilotItem({
    storedItem: { id: "b", url: "https://x.com/2", company: "Y", role: "Full Stack", status: "preparing_kit", minScore: 4.0 },
    applications: [{ n: "2", company: "Y", role: "Full Stack", url: "https://x.com/2", score: "4.4/5", status: "Evaluated", pdf: "✅", report: "[2](reports/2-y.md)" }],
    kits: [{ id: "kit-2", company: "Y", role: "Full Stack", trackerNum: 2, matchScore: 4.4, tailoredCvMarkdown: "# CV", coverLetter: "Dear Team", outreach: { hiringManagerColdEmail: "Hi" }, answers: [{ question: "Why us?", answer: "Built React apps." }] }],
    pdfReadyReports: new Set([2]),
  });
  assert.equal(ready.status, "ready_for_review");
  assert.equal(ready.kit?.id, "kit-2");
  assert.equal(ready.kit?.answersCount, 1);
  assert.equal(ready.kit?.answers?.[0]?.question, "Why us?");

  const applied = deriveAutopilotItem({
    storedItem: { id: "b", url: "https://x.com/2", company: "Y", role: "Full Stack", status: "ready_for_review", minScore: 4.0 },
    applications: [{ n: "2", company: "Y", role: "Full Stack", url: "https://x.com/2", score: "4.4/5", status: "Applied", pdf: "✅", report: "[2](reports/2-y.md)" }],
    kits: [],
    pdfReadyReports: new Set([2]),
  });
  assert.equal(applied.status, "applied");
});

test("buildMailtoDraftUrl formats bounded draft URLs for human review", () => {
  const url = buildMailtoDraftUrl({
    to: "hr@example.com",
    subject: "Application: Full Stack Developer",
    body: "Hello team",
  });
  assert.ok(url.startsWith("mailto:hr%40example.com?"));
  assert.ok(url.includes("subject=Application"));
  assert.ok(url.includes("body=Hello"));
});
