"use client";

import { useAuth } from "@clerk/nextjs";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteDocument,
  listDocuments,
  retryDocument,
  uploadDocument,
  type RelayDocument,
} from "@/lib/agent-api";

function StatusChip({ status }: { status: RelayDocument["status"] }) {
  const styles =
    status === "ready"
      ? "border-success/30 bg-success/[0.08] text-success"
      : status === "failed"
        ? "border-danger/30 bg-danger/[0.08] text-danger"
        : "border-warning/30 bg-warning/[0.08] text-warning";
  return (
    <span
      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase tracking-wide ${styles}`}
      role="status"
    >
      {status === "processing" ? (
        <span className="pulse-dot h-1 w-1 rounded-full bg-current" aria-hidden />
      ) : null}
      {status}
    </span>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function DocumentsClient() {
  const { getToken } = useAuth();
  const [docs, setDocs] = useState<RelayDocument[] | null>(null);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(async () => {
    try {
      const token = await getToken();
      if (!token) return;
      setDocs(await listDocuments(token));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load documents");
    }
  }, [getToken]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Poll while anything is processing.
  useEffect(() => {
    if (!docs?.some((d) => d.status === "processing")) return;
    const id = setInterval(refresh, 3000);
    return () => clearInterval(id);
  }, [docs, refresh]);

  const upload = useCallback(
    async (files: FileList | File[]) => {
      setUploading(true);
      setError("");
      try {
        const token = await getToken();
        if (!token) throw new Error("Not signed in");
        for (const file of Array.from(files)) {
          await uploadDocument(token, file);
        }
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed");
      } finally {
        setUploading(false);
      }
    },
    [getToken, refresh],
  );

  const retry = useCallback(
    async (docId: string) => {
      try {
        const token = await getToken();
        if (!token) return;
        await retryDocument(token, docId);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Retry failed");
      }
    },
    [getToken, refresh],
  );

  const remove = useCallback(
    async (docId: string) => {
      try {
        const token = await getToken();
        if (!token) return;
        setDocs((prev) => prev?.filter((d) => d.id !== docId) ?? null);
        await deleteDocument(token, docId);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Delete failed");
        await refresh();
      }
    },
    [getToken, refresh],
  );

  return (
    <main className="flex-1 overflow-y-auto px-8 py-10">
      <div className="mx-auto max-w-3xl">
        <h1 className="font-display text-2xl font-semibold tracking-tight">Documents</h1>
        <p className="mt-1.5 mb-8 text-sm text-muted">
          Everything here becomes searchable by the agent — answers cite the
          exact chunk.
        </p>

        <div
          role="button"
          tabIndex={0}
          aria-label="Upload documents"
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => e.key === "Enter" && fileInputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (e.dataTransfer.files.length) upload(e.dataTransfer.files);
          }}
          className={`mb-8 flex cursor-pointer flex-col items-center gap-3 rounded-[20px] border border-dashed p-12 text-center transition-all ${
            dragging
              ? "border-accent bg-accent-soft"
              : "border-border-strong bg-surface hover:border-accent/50"
          }`}
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-surface-2 text-accent-hover">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-5 w-5">
              <path d="M12 16V4m0 0L7 9m5-5l5 5M4 20h16" />
            </svg>
          </span>
          <p className="text-sm font-medium">
            {uploading ? "Uploading…" : "Drop files here or click to browse"}
          </p>
          <p className="font-mono text-[11px] text-faint">
            PDF · MD · TXT · DOCX — max 10 MB
          </p>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.md,.txt,.docx"
            className="hidden"
            onChange={(e) => e.target.files?.length && upload(e.target.files)}
          />
        </div>

        {error ? (
          <div className="mb-4 rounded-xl border border-danger/30 bg-danger/[0.07] px-4 py-2.5 text-sm">
            {error}
          </div>
        ) : null}

        {docs === null ? (
          <div className="space-y-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="skeleton h-14 rounded-xl" />
            ))}
          </div>
        ) : docs.length === 0 ? (
          <p className="text-center text-sm text-muted">
            No documents yet. Upload one, then ask the agent about it.
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-[20px] border border-border bg-surface">
            {docs.map((doc) => (
              <li
                key={doc.id}
                className="flex items-center gap-4 px-5 py-4 transition-colors hover:bg-surface-2"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-2 font-mono text-[10px] uppercase text-faint">
                  {doc.filename.split(".").pop()?.slice(0, 4)}
                </span>
                <span className="flex-1 truncate text-sm">{doc.filename}</span>
                <span className="font-mono text-[11px] text-faint">
                  {formatSize(doc.size)}
                </span>
                <StatusChip status={doc.status} />
                {doc.status === "failed" ? (
                  <button
                    type="button"
                    onClick={() => retry(doc.id)}
                    className="rounded-lg border border-border px-2.5 py-1 text-xs transition-colors hover:border-accent hover:text-accent-hover"
                  >
                    Retry
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label={`Delete ${doc.filename}`}
                  onClick={() => remove(doc.id)}
                  className="rounded-lg p-1.5 text-faint transition-colors hover:bg-danger/10 hover:text-danger"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-4 w-4">
                    <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
