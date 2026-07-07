"use client";

import { useAuth } from "@clerk/nextjs";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  listDocuments,
  retryDocument,
  uploadDocument,
  type RelayDocument,
} from "@/lib/agent-api";

function StatusChip({ status }: { status: RelayDocument["status"] }) {
  const styles =
    status === "ready"
      ? "border-success/40 text-success"
      : status === "failed"
        ? "border-danger/40 text-danger"
        : "border-warning/40 text-warning";
  return (
    <span
      className={`rounded-full border px-2 py-0.5 text-[11px] ${styles}`}
      role="status"
    >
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

  return (
    <main className="flex-1 overflow-y-auto p-8">
      <h1 className="mb-6 text-lg font-semibold">Documents</h1>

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
        className={`mb-8 flex cursor-pointer flex-col items-center gap-2 rounded-[10px] border-2 border-dashed p-10 text-center transition-colors ${
          dragging ? "border-accent bg-accent/5" : "border-border hover:border-muted"
        }`}
      >
        <p className="text-sm">
          {uploading ? "Uploading…" : "Drop files here or click to browse"}
        </p>
        <p className="text-xs text-muted">PDF, Markdown, TXT, DOCX — max 10 MB</p>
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
        <div className="mb-4 rounded-[10px] border border-danger/40 bg-danger/10 px-4 py-2 text-sm">
          {error}
        </div>
      ) : null}

      {docs === null ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-12 animate-pulse rounded-[10px] bg-border" />
          ))}
        </div>
      ) : docs.length === 0 ? (
        <p className="text-sm text-muted">
          No documents yet. Upload one and then ask the agent about it.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-[10px] border border-border">
          {docs.map((doc) => (
            <li key={doc.id} className="flex items-center gap-4 px-4 py-3">
              <span className="flex-1 truncate text-sm">{doc.filename}</span>
              <span className="text-xs text-muted">{formatSize(doc.size)}</span>
              <StatusChip status={doc.status} />
              {doc.status === "failed" ? (
                <button
                  type="button"
                  onClick={() => retry(doc.id)}
                  className="rounded-[10px] border border-border px-2 py-1 text-xs transition-colors hover:border-accent hover:text-accent"
                >
                  Retry
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
