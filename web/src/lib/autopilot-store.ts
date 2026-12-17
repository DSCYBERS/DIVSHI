import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { careerOpsRoot } from "@/lib/career-ops";
import { acquireDirLock } from "@/lib/core/dir-lock.mjs";
import { atomicWriteWithBackup } from "@/lib/core/safe-write";

export type AutopilotStage =
  | "queued"
  | "evaluating"
  | "below_threshold"
  | "preparing_kit"
  | "ready_for_review"
  | "applied"
  | "discarded"
  | "error";

export type AutopilotItem = {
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
  status: AutopilotStage;
  minScore: number;
  overrideLowFit?: boolean;
  reportN?: number | null;
  trackerNum?: number | null;
  kitId?: string | null;
  pdfReady?: boolean;
  error?: string;
  createdAt: string;
  updatedAt: string;
};

export type AutopilotStore = {
  items: AutopilotItem[];
};

const STORE_FILE = "autopilot-runs.json";

export function autopilotStorePath(root = careerOpsRoot()): string {
  return path.join(root, "data", STORE_FILE);
}

export function readAutopilotStore(root = careerOpsRoot()): AutopilotStore {
  const filePath = autopilotStorePath(root);
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const items = Array.isArray(raw?.items) ? raw.items : [];
    return { items };
  } catch (err: any) {
    if (err?.code === "ENOENT") return { items: [] };
    throw new Error(`Invalid autopilot store at ${filePath}: ${err?.message || err}`);
  }
}

export async function withAutopilotStore<T>(
  fn: (store: AutopilotStore) => T | Promise<T>,
  root = careerOpsRoot(),
): Promise<T> {
  const filePath = autopilotStorePath(root);
  const lock = await acquireDirLock(`${filePath}.lock`, {
    timeoutMs: 8_000,
    retryMs: 80,
    staleMs: 30_000,
    createParent: true,
  });
  try {
    const store = readAutopilotStore(root);
    const result = await fn(store);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    atomicWriteWithBackup(filePath, `${JSON.stringify(store, null, 2)}\n`);
    return result;
  } finally {
    lock.release();
  }
}

export function newAutopilotId(): string {
  return randomUUID();
}
