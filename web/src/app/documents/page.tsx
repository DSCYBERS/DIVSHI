"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ExternalLink, FileText, File, Calendar, Loader2, RefreshCw, Search } from "lucide-react";
import { pageFrameWidthClass } from "@/components/page-frame";
import { documentDisplayTitle } from "@/lib/document-title.mjs";
import { createLatestRequest } from "@/lib/latest-request.mjs";

type DocumentItem = {
  id: string;
  filename: string;
  kind: "cv" | "cover" | "unknown";
  company?: string;
  role?: string;
  date: string | null;
  reportId: string | null;
  format: string | null;
  mtimeMs: number;
};

export default function DocumentsPage() {
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<"all" | "cv" | "cover">("all");
  const [query, setQuery] = useState("");
  // Only the newest request applies its result: a slower, older response that
  // lands after a newer one is ignored instead of putting the older list back.
  const requests = useRef(createLatestRequest());
  const refetch = useCallback(() => {
    const ticket = requests.current.start();
    fetch("/api/documents")
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load documents");
        return res.json();
      })
      .then((data) => {
        if (!requests.current.isLatest(ticket)) return;
        setDocuments(data);
        setError(null);
      })
      .catch((err) => {
        if (!requests.current.isLatest(ticket)) return;
        setError(err.message || "Something went wrong");
      })
      .finally(() => {
        if (!requests.current.isLatest(ticket)) return;
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    const latest = requests.current;
    refetch();

    // co-job-done only reaches the tab that ran the job. Another open tab
    // refetches when it becomes visible again, so it does not keep showing a
    // list from before the job finished.
    const onVisible = () => {
      if (document.visibilityState === "visible") refetch();
    };

    window.addEventListener("co-job-done", refetch);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      window.removeEventListener("co-job-done", refetch);
      document.removeEventListener("visibilitychange", onVisible);
      latest.cancel();
    };
  }, [refetch]);


  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-muted">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center p-8 text-center">
        <div className="mb-4 rounded-full bg-red-500/10 p-3 text-red-500">
          <File className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-medium text-foreground">Failed to load</h2>
        <p className="mt-1 text-sm text-muted">{error}</p>
        <Button
          variant="outline"
          className="mt-4"
          onClick={() => window.location.reload()}
        >
          Try again
        </Button>
      </div>
    );
  }

  if (documents.length === 0) {
    return (
      <div className={`mx-auto space-y-6 px-6 py-8 ${pageFrameWidthClass.wide}`}>
        <div>
          <h1 className="font-display text-2xl tracking-tight text-landing">
            Documents
          </h1>
          <p className="mt-1 text-sm text-muted">
            Browse your generated CVs and cover letters.
          </p>
        </div>
        <div className="flex flex-col items-center justify-center p-8 text-center">
          <div className="mb-4 rounded-full bg-surface-hover p-3 text-muted">
            <FileText className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-medium text-foreground">No documents found</h2>
          <p className="mt-1 max-w-md text-sm text-muted">
            Open a report and choose Generate tailored CV (PDF). The file shows up here.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Link
              href="/autopilot"
              className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-medium text-brand-foreground hover:opacity-90"
            >
              Open Autopilot
            </Link>
            <Link
              href="/workspace"
              className="inline-flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-xs font-medium text-foreground hover:border-brand/40"
            >
              Prepare in Workspace
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const normalizedQuery = query.trim().toLowerCase();
  const filteredDocs = documents.filter((doc) => {
    if (kindFilter !== "all" && doc.kind !== kindFilter) return false;
    if (!normalizedQuery) return true;
    const display = documentDisplayTitle(doc);
    return `${display.title} ${display.filename} ${doc.company ?? ""} ${doc.role ?? ""}`
      .toLowerCase()
      .includes(normalizedQuery);
  });

  return (
    <div className={`mx-auto space-y-6 px-6 py-8 ${pageFrameWidthClass.wide}`}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl tracking-tight text-landing">
            Documents
          </h1>
          <p className="mt-1 text-sm text-muted">
            Browse your generated CVs and cover letters ({documents.length} total).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full border border-border bg-surface/60 p-0.5 text-xs">
            {(
              [
                ["all", "All"],
                ["cv", "CVs"],
                ["cover", "Cover Letters"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setKindFilter(key)}
                className={`rounded-full px-3 py-1 font-medium transition-colors ${
                  kindFilter === key ? "bg-brand-soft text-brand-text" : "text-muted hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search company or filename…"
              aria-label="Search documents"
              className="w-52 rounded-full border border-border bg-surface/60 py-1.5 pl-8 pr-3 text-xs text-foreground placeholder:text-faint focus:border-brand/40 focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={refetch}
            aria-label="Refresh documents"
            title="Refresh documents"
            className="inline-flex size-8 items-center justify-center rounded-full border border-border bg-surface/60 text-muted hover:text-foreground"
          >
            <RefreshCw className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filteredDocs.map((doc) => {
          const display = documentDisplayTitle(doc);
          return (
          <Card key={doc.id} className="flex flex-col justify-between p-4">
            <div>
              <div className="flex items-start justify-between">
                <div className="flex min-w-0 items-center space-x-2">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-brand/10 text-brand-text">
                    {doc.kind === "cv" ? (
                      <FileText className="h-4 w-4" />
                    ) : (
                      <File className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-medium text-foreground line-clamp-2" title={display.title}>
                      {display.title}
                    </h3>
                    <p className="truncate text-xs text-muted" title={display.filename}>{display.filename}</p>
                  </div>
                </div>
              </div>
              
              <div className="mt-4 flex flex-wrap gap-2">
                <Badge tone="info" className="capitalize">
                  {doc.kind === "cv" ? "CV" : doc.kind === "cover" ? "Cover Letter" : "Document"}
                </Badge>
                {doc.date && (
                  <Badge tone="muted" className="flex items-center gap-1 font-normal">
                    <Calendar className="h-3 w-3" />
                    {doc.date}
                  </Badge>
                )}
                {doc.format && (
                  <Badge tone="muted" className="uppercase font-normal">
                    {doc.format}
                  </Badge>
                )}
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-border">
              <Button
                variant="outline"
                className="w-full justify-between"
                onClick={() => window.open(`/api/documents?id=${doc.id}`, "_blank")}
              >
                Open PDF
                <ExternalLink className="h-4 w-4 text-muted" />
              </Button>
            </div>
          </Card>
          );
        })}
      </div>
    </div>
  );
}
