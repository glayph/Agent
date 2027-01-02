import * as fs from "fs";
import * as path from "path";
import type { MemoryPaths } from "./types.js";
import { isMemoryFile, relFromRoot, resolveMemoryFile } from "./paths.js";
import type { MemoryFileStore } from "./store.js";
import { featureDoc, rankFeatures, words, type FeatureDoc } from "./ngram-bm25.js";

interface Chunk {
  rel: string;
  startLine: number;
  endLine: number;
  text: string;
  doc: FeatureDoc;
  boost: number;
}

interface FileEntry {
  mtimeMs: number;
  size: number;
  chunks: Chunk[];
}

export interface SearchHit {
  path: string;
  startLine: number;
  endLine: number;
  score: number;
  snippet: string;
  provenance?: string;
  sourceReference?: string;
  timestamp?: string;
}

const CHUNK_TARGET = 700;

export function tokenize(text: string): string[] {
  return words(text);
}

/** Split markdown into ~paragraph chunks that remember their line range. */
function chunkFile(rel: string, content: string, boost: number): Chunk[] {
  const lines = content.split(/\r?\n/);
  const chunks: Chunk[] = [];
  let buf: string[] = [];
  let start = 1;
  let size = 0;
  const flush = (endLine: number) => {
    const text = buf.join("\n").trim();
    if (text) {
      const doc = featureDoc(text);
      if (doc.length) chunks.push({ rel, startLine: start, endLine, text, doc, boost });
    }
    buf = [];
    size = 0;
  };
  lines.forEach((line, i) => {
    // Review/superseded USER.md entries remain on disk for audit but are never searchable as active memory.
    if (/status:\s*(?:superseded|review)\b/i.test(line) || /^\s*[-*]\s*(?:\[[^\]]+\]\s*)?Preference:\s*/i.test(line)) {
      if (buf.length > 0) flush(i)
      start = i + 1
      return
    }
    if (buf.length === 0) start = i + 1;
    const startsBlock = /^#{1,6}\s/.test(line);
    if (startsBlock && buf.length > 0) {
      flush(i);
      start = i + 1;
    }
    buf.push(line);
    size += line.length + 1;
    if (size >= CHUNK_TARGET && line.trim() === "") flush(i + 1);
  });
  flush(lines.length);
  return chunks;
}

/**
 * Offline lexical search (BM25) over MEMORY.md and memory/**.md — the same
 * role as OpenClaw's memory_search, without needing an embedding provider
 * or network. Unicode tokenisation, so Bengali notes are searchable.
 * The index is rebuilt per file only when its mtime/size changes.
 */
export class MemorySearchIndex {
  private files = new Map<string, FileEntry>();

  constructor(private readonly store: MemoryFileStore) {}

  private async refresh(): Promise<Chunk[]> {
    const infos = await this.store.listFiles();
    const seen = new Set<string>();
    for (const info of infos) {
      seen.add(info.abs);
      const cached = this.files.get(info.abs);
      if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) continue;
      try {
        const content = await fs.promises.readFile(info.abs, "utf-8");
        const boost = info.rel === "MEMORY.md" || info.rel === "USER.md" ? 1.25 : 1;
        this.files.set(info.abs, {
          mtimeMs: info.mtimeMs,
          size: info.size,
          chunks: chunkFile(info.rel, content, boost),
        });
      } catch {
        this.files.delete(info.abs);
      }
    }
    for (const key of [...this.files.keys()]) if (!seen.has(key)) this.files.delete(key);
    return [...this.files.values()].flatMap((f) => f.chunks);
  }

  async search(query: string, limit = 5): Promise<SearchHit[]> {
    if (words(query).length === 0) return [];
    const chunks = await this.refresh();
    const scores = rankFeatures(query, chunks.map((c) => c.doc));
    const hits: SearchHit[] = [];
    chunks.forEach((c, i) => {
      const score = scores[i]!;
      if (score > 0) {
        // mild recency preference for dated files (newer name sorts later)
        hits.push({
          path: c.rel,
          startLine: c.startLine,
          endLine: c.endLine,
          score: Number((score * c.boost).toFixed(4)),
          snippet: c.text.length > 400 ? `${c.text.slice(0, 399)}…` : c.text,
        });
      }
    });
    hits.sort((a, b2) => b2.score - a.score || (a.path < b2.path ? 1 : -1));
    return hits.slice(0, Math.max(1, Math.min(20, limit)));
  }
}

export interface GetResult {
  path: string;
  text: string;
  startLine?: number;
  endLine?: number;
  error?: string;
}

/**
 * Targeted read of one memory file (OpenClaw's memory_get). A missing file
 * returns empty text instead of an error ("nothing recorded yet"), and
 * anything outside MEMORY.md / memory/**.md is refused.
 */
export async function readMemoryRange(
  paths: MemoryPaths,
  requested: string,
  from?: number,
  lines?: number,
  maxChars = 20_000,
): Promise<GetResult> {
  const raw = (requested || "").trim().replace(/\\/g, "/");
  const abs = path.isAbsolute(raw)
    ? path.resolve(raw)
    : path.resolve(paths.root, raw);
  if (!isMemoryFile(paths, abs))
    return {
      path: raw,
      text: "",
      error: "memory_get only reads MEMORY.md and files under memory/ (*.md).",
    };
  const safeAbs = await resolveMemoryFile(paths, abs);
  if (!safeAbs)
    return {
      path: raw,
      text: "",
      error: "memory_get only reads MEMORY.md and files under memory/ (*.md).",
    };
  const rel = relFromRoot(paths, abs);
  let content: string;
  try {
    content = await fs.promises.readFile(safeAbs, "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { path: rel, text: "" };
    return { path: rel, text: "", error: (err as Error).message };
  }
  if (from === undefined && lines === undefined) {
    return content.length > maxChars
      ? { path: rel, text: `${content.slice(0, maxChars)}\n…[truncated; pass from/lines for the rest]` }
      : { path: rel, text: content };
  }
  const all = content.split(/\r?\n/);
  const start = Math.max(1, Math.floor(from ?? 1));
  const count = Math.max(1, Math.min(400, Math.floor(lines ?? 80)));
  const slice = all.slice(start - 1, start - 1 + count);
  return { path: rel, text: slice.join("\n"), startLine: start, endLine: start + slice.length - 1 };
}
