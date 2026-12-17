import { spawn } from "node:child_process";
import fs from "node:fs";
import { careerOpsRoot } from "@/lib/career-ops";
import { resolveCodeRoot } from "@/lib/core/code-root.mjs";
import { resolveRenderPageFormat, type PageFormatSetting } from "@/lib/core/page-format.mjs";
import { releaseTrackerWrite } from "@/lib/core/run-registry";
import { createCvEnvelopeFilter } from "@/lib/cv-envelope.mjs";
import { materializeTailoredCv, withSharedPdfPath } from "@/lib/cv-from-json.mjs";
import { type PdfPaths } from "@/lib/pdf-paths.mjs";
import { renderAndMarkPdf, writeCvHtml, pdfRunOutcome } from "@/lib/pdf-render.mjs";
import { saveBuiltCv } from "@/lib/pdf-run-save.mjs";
import { createReportEnvelopeFilter } from "@/lib/report-envelope.mjs";
import { evaluateRunOutcome, evaluationOutcomeEvent, persistEvaluation } from "@/lib/report-persist.mjs";
import { killMsForKind } from "@/lib/run-cli-support.mjs";
import { buildInlineContextForRun, runApiCompletion } from "@/lib/ai-completion";

export function handleApiRun({
  kind,
  input,
  engineId,
  prompt,
  today,
  postedAt,
  lang,
  evaluation,
  pdfPaths,
  coverRequest,
  cvTemplate,
  userTemplatesDir,
  pageFormat,
  ats,
  writeToken,
  prefetchStartedAt,
  codeRoot,
  instructionFileCleanup,
}: {
  kind: string;
  input: string;
  engineId: string;
  prompt: string;
  today: string;
  postedAt?: string;
  lang: { evalModeFile: string; sharedFiles: string[] };
  evaluation?: { ok: boolean; full?: boolean; sections?: string[]; error?: string };
  pdfPaths?: PdfPaths;
  coverRequest?: { ok: boolean; reportFile?: string | null; error?: string };
  cvTemplate?: string | null;
  userTemplatesDir?: string | null;
  pageFormat?: PageFormatSetting;
  ats: boolean;
  writeToken: number | null;
  prefetchStartedAt: number;
  codeRoot: string;
  instructionFileCleanup?: () => void;
}): Response {
  const apiPrompt = `${prompt}${buildInlineContextForRun({
    kind,
    evalModeFile: lang.evalModeFile,
    sharedFiles: lang.sharedFiles,
    reportFile: pdfPaths?.reportFile ?? (coverRequest?.ok ? coverRequest.reportFile : undefined),
  })}`;
  const enc = new TextEncoder();
  const apiAbort = new AbortController();
  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let released = false;
  const releaseOnce = () => {
    if (released) return;
    released = true;
    if (writeToken !== null) releaseTrackerWrite(writeToken);
  };

  const apiStream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (obj: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(JSON.stringify(obj) + "\n"));
        } catch {
          closed = true;
        }
      };
      const close = () => {
        releaseOnce();
        instructionFileCleanup?.();
        if (!closed) {
          closed = true;
          if (heartbeat) clearInterval(heartbeat);
          try {
            controller.close();
          } catch {
            /* */
          }
        }
      };
      const sendWarnings = (warnings?: string[]) => {
        if (!warnings?.length) return;
        for (const w of warnings) send({ type: "status", label: `⚠️ ${w}` });
      };

      send({ type: "status", label: `Running via ${engineId}…` });
      heartbeat = setInterval(() => send({ type: "keepalive" }), 10_000);
      const cvFilter = kind === "pdf" ? createCvEnvelopeFilter() : null;
      const reportFilter = kind === "evaluate" ? createReportEnvelopeFilter() : null;
      let evalText = "";

      try {
        const killMs = Math.max(killMsForKind(kind) - (Date.now() - prefetchStartedAt), 60_000);
        const result = await runApiCompletion({
          prompt: apiPrompt,
          engineId,
          maxTokens: 8192,
          timeoutMs: killMs,
          signal: apiAbort.signal,
          onTextDelta: (delta) => {
            if (kind === "evaluate") evalText += delta;
            if (cvFilter) {
              const visible = cvFilter.push(delta);
              if (visible) send({ type: "text", text: visible });
            } else if (reportFilter) {
              const visible = reportFilter.push(delta);
              if (visible) send({ type: "text", text: visible });
            } else {
              send({ type: "text", text: delta });
            }
          },
        });
        if (closed) return close();

        if (kind === "pdf" && pdfPaths) {
          const tail = cvFilter?.flush();
          if (tail) send({ type: "text", text: tail });
          const envelope = cvFilter?.result();
          const outcome = pdfRunOutcome({
            envelope,
            noOutputMessage: result.text.trim() ? null : "AI provider returned an empty response.",
            sawError: false,
            cleanExit: true,
            hasPaths: true,
          });
          if (!outcome.ok || envelope?.ok !== true) {
            send({
              type: "error",
              msg: outcome.ok ? "No <<cv-html>> envelope produced." : outcome.message,
            });
            return close();
          }
          sendWarnings(envelope.warnings);
          await withSharedPdfPath(pdfPaths.html, async () => {
            let scratchDir = "";
            try {
              const sheet = await resolveRenderPageFormat(codeRoot, {
                setting: pageFormat?.setting ?? null,
                declared: envelope.format,
                country: envelope.country,
                coreUnavailable: pageFormat?.coreUnavailable ?? false,
              });
              sendWarnings(sheet.warnings);
              await saveBuiltCv({
                build: async () => {
                  const built = await materializeTailoredCv({
                    envelope: { ...envelope, format: sheet.format },
                    coreRoot: resolveCodeRoot(process.cwd(), process.env),
                    dataRoot: careerOpsRoot(),
                    cvTemplate: cvTemplate ?? undefined,
                    userTemplatesDir: userTemplatesDir ?? undefined,
                    reportFile: pdfPaths.reportFile,
                    htmlPath: pdfPaths.html,
                    finalPdf: pdfPaths.finalPdf,
                    ats,
                  });
                  if (built.ok && built.scratchDir) scratchDir = built.scratchDir;
                  return built;
                },
                isClosed: () => closed,
                onError: (err) => send({ type: "error", msg: err.slice(0, 200) }),
                onWarnings: sendWarnings,
                save: (built) => {
                  const written = writeCvHtml({ pdfPaths, html: built.html });
                  if (!written.ok) send({ type: "error", msg: written.error.slice(0, 200) });
                  return written.ok;
                },
                render: async (built) => {
                  send({ type: "status", label: "Rendering PDF…" });
                  const rendered = await renderAndMarkPdf({
                    spawnFn: spawn,
                    execPath: process.execPath,
                    coreRoot: resolveCodeRoot(process.cwd(), process.env),
                    dataRoot: careerOpsRoot(),
                    pdfPaths,
                    format: sheet.format,
                    reportNum: pdfPaths.reportNum,
                    ats: built.ats,
                  });
                  if (rendered.kind === "render-failed") {
                    send({ type: "error", msg: rendered.error.slice(0, 1500) });
                    return;
                  }
                  sendWarnings(rendered.warnings);
                  send({ type: "done", tokens: result.tokens, costUsd: null });
                },
              });
            } finally {
              if (scratchDir) {
                try {
                  fs.rmSync(scratchDir, { recursive: true, force: true });
                } catch {
                  /* ignore */
                }
              }
            }
          });
          return close();
        }

        if (kind === "evaluate") {
          const tail = reportFilter?.flush();
          if (tail) send({ type: "text", text: tail });
          const envelope = reportFilter?.result();
          const outcome = evaluateRunOutcome({
            envelope,
            noOutputMessage: result.text.trim() ? null : "AI provider returned an empty response.",
            sawError: false,
            cleanExit: true,
            text: evalText,
          });
          if (!outcome.ok || envelope?.ok !== true) {
            const ev = evaluationOutcomeEvent(outcome, { tokens: result.tokens, costUsd: null });
            if (ev) send(ev);
            else send({ type: "error", msg: "Evaluation did not return a <<report-md>> envelope." });
            return close();
          }
          send({ type: "status", label: "Saving evaluation report & updating tracker…" });
          const persisted = await persistEvaluation({
            spawnFn: spawn,
            execPath: process.execPath,
            root: careerOpsRoot(),
            coreRoot: resolveCodeRoot(process.cwd(), process.env),
            markdown: envelope.markdown,
            url: input,
            today,
            postedAt,
            evaluationSections: evaluation?.ok ? evaluation.sections : undefined,
          });
          if (!persisted.ok) {
            send({ type: "error", msg: persisted.error.slice(0, 1500) });
            return close();
          }
          sendWarnings(persisted.warnings);
          const reportN = Number(persisted.num);
          send({
            type: "done",
            tokens: result.tokens,
            costUsd: null,
            ...(Number.isFinite(reportN) ? { reportN } : {}),
          });
          return close();
        }

        send({ type: "done", tokens: result.tokens, costUsd: null });
        return close();
      } catch (err: any) {
        send({ type: "error", msg: err?.message || "AI API run failed." });
        return close();
      }
    },
    cancel() {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      apiAbort.abort();
      releaseOnce();
      instructionFileCleanup?.();
    },
  });

  return new Response(apiStream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
