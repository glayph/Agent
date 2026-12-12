"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const Database = require("@miki/sqlite");
const { createEmbeddingProvider, cosineSimilarity } = require("./embedding-provider");

const VALID_KINDS = new Set(["preference", "fact", "episode", "procedure", "working"]);
const VALID_PROVENANCE = new Set(["owner", "agent", "untrusted"]);
const DEFAULT_HALF_LIFE_DAYS = 30;

function redactSecrets(text) {
  return String(text || "")
    .replace(/\b(gh[pousr]_[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{20,}|AQ\.[A-Za-z0-9_-]{20,})\b/g, "[REDACTED_TOKEN]")
    .replace(/(["']?(?:api[-_]?key|access[-_]?token|refresh[-_]?token|token|secret|password|credential|authorization|cookie)["']?\s*:\s*["']?)([^"'\\\s,;}{]{6,})(["']?)/gi, "$1[REDACTED]$3")
    .replace(/\b((?:api[-_]?key|access[-_]?token|refresh[-_]?token|token|secret|password|credential|authorization|cookie)\s*[=:]\s*)[^\s,;]{6,}/gi, "$1[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{16,}/gi, "Bearer [REDACTED]")
    .trim();
}

function tokenize(text) {
  return String(text || "")
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^a-z0-9\u0980-\u09ff_]+/i)
    .filter((t) => t.length >= 2);
}

function lexicalOverlapScore(queryTokens, docText) {
  if (!queryTokens.length) return 0;
  const docSet = new Set(tokenize(docText));
  if (!docSet.size) return 0;
  let hits = 0;
  for (const token of queryTokens) {
    if (docSet.has(token)) hits += 1;
  }
  return hits / queryTokens.length;
}

function recencyDecay(isoTimestamp, halfLifeDays = DEFAULT_HALF_LIFE_DAYS) {
  const ts = Date.parse(isoTimestamp);
  if (!Number.isFinite(ts)) return 0.5;
  const ageDays = Math.max(0, (Date.now() - ts) / 86_400_000);
  return Math.pow(0.5, ageDays / halfLifeDays);
}

/**
 * Unified 3-Layer Cognitive Memory Engine:
 *   1. Working Memory (hot session/task anchor with TTL expiry)
 *   2. Canonical Episodic & Semantic Store (SQLite + FTS5 + optional vector embeddings,
 *      provenance trust gating, secret redaction, and conflict-key supersession)
 *   3. Consolidation & Decay (promotes high-signal episodes, prunes expired working items)
 */
class UnifiedMemoryEngine {
  constructor(dbPathOrDb, options = {}) {
    this.ownsDb = typeof dbPathOrDb === "string";
    if (this.ownsDb) {
      fs.mkdirSync(path.dirname(dbPathOrDb), { recursive: true });
      this.db = new Database(dbPathOrDb);
    } else {
      this.db = dbPathOrDb;
    }
    this.scope = {
      agentId: String(options.scope?.agentId || "miki"),
      ownerId: String(options.scope?.ownerId || "default-owner"),
      workspaceId: String(options.scope?.workspaceId || "default-workspace"),
    };
    this.embeddings = options.embeddings || createEmbeddingProvider();
    this.ftsReady = false;
    this._initialize();
  }

  _initialize() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS unified_memories (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        session_id TEXT,
        kind TEXT NOT NULL,
        content TEXT NOT NULL,
        provenance TEXT NOT NULL DEFAULT 'owner',
        importance REAL NOT NULL DEFAULT 0.5,
        confidence REAL NOT NULL DEFAULT 0.9,
        conflict_key TEXT,
        supersedes_id TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        access_count INTEGER NOT NULL DEFAULT 0,
        embedding_json TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        expires_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_unified_mem_scope_status
        ON unified_memories(agent_id, owner_id, workspace_id, status, kind);
      CREATE INDEX IF NOT EXISTS idx_unified_mem_conflict
        ON unified_memories(agent_id, owner_id, workspace_id, conflict_key, status);

      CREATE TABLE IF NOT EXISTS unified_working_anchors (
        session_id TEXT PRIMARY KEY,
        situation TEXT NOT NULL DEFAULT '',
        entities_json TEXT NOT NULL DEFAULT '[]',
        context TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        expires_at TEXT
      );
    `);

    try {
      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS unified_memories_fts USING fts5(
          memory_id UNINDEXED,
          content,
          tokenize='unicode61 remove_diacritics 2'
        );
      `);
      this.ftsReady = true;
    } catch {
      this.ftsReady = false;
    }
  }

  // ---- Layer 1: Working Memory (Hot Session Anchor) ----

  setWorkingAnchor(sessionId, input = {}) {
    const sid = String(sessionId || "default").trim() || "default";
    const now = new Date().toISOString();
    const ttlMs = Number.isFinite(input.ttlMs) ? Math.max(60_000, input.ttlMs) : 24 * 60 * 60_000;
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    const entities = Array.isArray(input.entities)
      ? input.entities.map((e) => redactSecrets(String(e)).slice(0, 120)).filter(Boolean).slice(0, 30)
      : [];
    const situation = redactSecrets(String(input.situation || "")).slice(0, 500);
    const context = redactSecrets(String(input.context || "")).slice(0, 1200);

    this.db.prepare(`
      INSERT INTO unified_working_anchors(session_id, situation, entities_json, context, updated_at, expires_at)
      VALUES(?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        situation=excluded.situation,
        entities_json=excluded.entities_json,
        context=excluded.context,
        updated_at=excluded.updated_at,
        expires_at=excluded.expires_at
    `).run(sid, situation, JSON.stringify(entities), context, now, expiresAt);

    return this.getWorkingAnchor(sid);
  }

  getWorkingAnchor(sessionId) {
    const sid = String(sessionId || "default").trim() || "default";
    const row = this.db.prepare("SELECT * FROM unified_working_anchors WHERE session_id=?").get(sid);
    if (!row) return null;
    if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) {
      this.db.prepare("DELETE FROM unified_working_anchors WHERE session_id=?").run(sid);
      return null;
    }
    let entities = [];
    try { entities = JSON.parse(row.entities_json || "[]"); } catch { entities = []; }
    return {
      sessionId: row.session_id,
      situation: row.situation,
      entities: Array.isArray(entities) ? entities : [],
      context: row.context,
      updatedAt: row.updated_at,
      expiresAt: row.expires_at,
    };
  }

  // ---- Layer 2: Canonical Episodic & Semantic Store ----

  rememberSync(input = {}, embeddingJson = null) {
    const content = redactSecrets(String(input.content || "")).slice(0, 4000);
    if (!content) return null;

    const kind = VALID_KINDS.has(input.kind) ? input.kind : "fact";
    const provenance = VALID_PROVENANCE.has(input.provenance) ? input.provenance : "owner";
    const importance = Number.isFinite(input.importance) ? Math.max(0, Math.min(1, input.importance)) : 0.6;
    const confidence = Number.isFinite(input.confidence) ? Math.max(0, Math.min(1, input.confidence)) : 0.9;
    const conflictKey = input.conflictKey ? String(input.conflictKey).trim().slice(0, 120) : null;
    const sessionId = input.sessionId ? String(input.sessionId).trim().slice(0, 120) : null;
    const expiresAt = input.expiresAt || (kind === "working" ? new Date(Date.now() + 24 * 60 * 60_000).toISOString() : null);
    const now = new Date().toISOString();
    const id = `mem_${crypto.randomUUID()}`;

    const tx = this.db.transaction(() => {
      let supersedesId = null;
      if (conflictKey && provenance === "owner") {
        const prior = this.db.prepare(`
          SELECT id FROM unified_memories
          WHERE agent_id=? AND owner_id=? AND workspace_id=? AND conflict_key=? AND status='active'
          ORDER BY updated_at DESC LIMIT 1
        `).get(this.scope.agentId, this.scope.ownerId, this.scope.workspaceId, conflictKey);
        if (prior?.id) {
          supersedesId = prior.id;
          this.db.prepare("UPDATE unified_memories SET status='superseded', updated_at=? WHERE id=?").run(now, prior.id);
        }
      }

      this.db.prepare(`
        INSERT INTO unified_memories(
          id, agent_id, owner_id, workspace_id, session_id, kind, content,
          provenance, importance, confidence, conflict_key, supersedes_id,
          status, access_count, embedding_json, metadata_json, created_at, updated_at, expires_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, ?, ?, ?, ?, ?)
      `).run(
        id,
        this.scope.agentId,
        this.scope.ownerId,
        this.scope.workspaceId,
        sessionId,
        kind,
        content,
        provenance,
        importance,
        confidence,
        conflictKey,
        supersedesId,
        embeddingJson,
        JSON.stringify(input.metadata || {}),
        now,
        now,
        expiresAt,
      );

      if (this.ftsReady) {
        this.db.prepare("INSERT INTO unified_memories_fts(memory_id, content) VALUES(?, ?)").run(id, content);
      }
    });
    tx();

    return { id, kind, content, provenance, importance, confidence, conflictKey, createdAt: now };
  }

  async remember(input = {}) {
    const content = redactSecrets(String(input.content || "")).slice(0, 4000);
    if (!content) return null;

    const kind = VALID_KINDS.has(input.kind) ? input.kind : "fact";
    const provenance = VALID_PROVENANCE.has(input.provenance) ? input.provenance : "owner";
    const importance = Number.isFinite(input.importance) ? Math.max(0, Math.min(1, input.importance)) : 0.6;
    const confidence = Number.isFinite(input.confidence) ? Math.max(0, Math.min(1, input.confidence)) : 0.9;
    const conflictKey = input.conflictKey ? String(input.conflictKey).trim().slice(0, 120) : null;
    const sessionId = input.sessionId ? String(input.sessionId).trim().slice(0, 120) : null;
    const expiresAt = input.expiresAt || (kind === "working" ? new Date(Date.now() + 24 * 60 * 60_000).toISOString() : null);
    const now = new Date().toISOString();
    const id = `mem_${crypto.randomUUID()}`;

    let embeddingJson = null;
    if (this.embeddings && this.embeddings.name !== "hash-offline" && this.embeddings.name !== "noop") {
      try {
        const vec = await this.embeddings.embed(content);
        embeddingJson = JSON.stringify(Array.from(vec));
      } catch {
        embeddingJson = null;
      }
    }

    const tx = this.db.transaction(() => {
      let supersedesId = null;
      if (conflictKey && provenance === "owner") {
        const prior = this.db.prepare(`
          SELECT id FROM unified_memories
          WHERE agent_id=? AND owner_id=? AND workspace_id=? AND conflict_key=? AND status='active'
          ORDER BY updated_at DESC LIMIT 1
        `).get(this.scope.agentId, this.scope.ownerId, this.scope.workspaceId, conflictKey);
        if (prior?.id) {
          supersedesId = prior.id;
          this.db.prepare("UPDATE unified_memories SET status='superseded', updated_at=? WHERE id=?").run(now, prior.id);
        }
      }

      this.db.prepare(`
        INSERT INTO unified_memories(
          id, agent_id, owner_id, workspace_id, session_id, kind, content,
          provenance, importance, confidence, conflict_key, supersedes_id,
          status, access_count, embedding_json, metadata_json, created_at, updated_at, expires_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, ?, ?, ?, ?, ?)
      `).run(
        id,
        this.scope.agentId,
        this.scope.ownerId,
        this.scope.workspaceId,
        sessionId,
        kind,
        content,
        provenance,
        importance,
        confidence,
        conflictKey,
        supersedesId,
        embeddingJson,
        JSON.stringify(input.metadata || {}),
        now,
        now,
        expiresAt,
      );

      if (this.ftsReady) {
        this.db.prepare("INSERT INTO unified_memories_fts(memory_id, content) VALUES(?, ?)").run(id, content);
      }
    });
    tx();

    return { id, kind, content, provenance, importance, confidence, conflictKey, createdAt: now };
  }

  recallSync(query, options = {}, queryVec = null) {
    const q = String(query || "").trim();
    const limit = Number.isFinite(options.limit) ? Math.max(1, Math.min(30, Math.floor(options.limit))) : 8;
    const allowUntrusted = options.allowUntrusted === true;
    const nowIso = new Date().toISOString();

    const rows = this.db.prepare(`
      SELECT * FROM unified_memories
      WHERE agent_id=? AND owner_id=? AND workspace_id=? AND status='active'
        AND (expires_at IS NULL OR expires_at > ?)
        ${allowUntrusted ? "" : "AND provenance IN ('owner', 'agent')"}
      ORDER BY updated_at DESC
      LIMIT 250
    `).all(this.scope.agentId, this.scope.ownerId, this.scope.workspaceId, nowIso);

    if (!rows.length) return [];

    const qTokens = tokenize(q);
    const ftsScores = new Map();
    if (this.ftsReady && qTokens.length) {
      try {
        const ftsQuery = qTokens.slice(0, 8).map((t) => `"${t.replace(/"/g, "")}"`).join(" OR ");
        const ftsRows = this.db.prepare(`
          SELECT memory_id, bm25(unified_memories_fts) AS rank
          FROM unified_memories_fts
          WHERE unified_memories_fts MATCH ?
          LIMIT 50
        `).all(ftsQuery);
        for (const r of ftsRows) {
          ftsScores.set(r.memory_id, 1 / (1 + Math.max(0, -Number(r.rank || 0))));
        }
      } catch {
        // Fallback to lexical overlap
      }
    }

    const scored = rows.map((row) => {
      const lexical = Math.max(lexicalOverlapScore(qTokens, row.content), ftsScores.get(row.id) || 0);
      let semantic = 0;
      if (queryVec && row.embedding_json) {
        try {
          const vec = JSON.parse(row.embedding_json);
          semantic = Math.max(0, cosineSimilarity(queryVec, vec));
        } catch {
          semantic = 0;
        }
      }
      const recency = recencyDecay(row.updated_at);
      const trustBoost = row.provenance === "owner" ? 0.12 : row.provenance === "agent" ? 0.05 : 0;
      const score = (0.45 * lexical) + (0.30 * semantic) + (0.15 * Number(row.importance || 0.5)) + (0.10 * recency) + trustBoost;
      return {
        id: row.id,
        kind: row.kind,
        content: row.content,
        provenance: row.provenance,
        importance: row.importance,
        confidence: row.confidence,
        conflictKey: row.conflict_key,
        updatedAt: row.updated_at,
        score,
      };
    });

    const seen = new Set();
    const top = [];
    for (const item of scored.sort((a, b) => b.score - a.score)) {
      const key = item.content.toLowerCase().replace(/\s+/g, " ").trim();
      if (seen.has(key)) continue;
      seen.add(key);
      top.push(item);
      if (top.length >= limit) break;
    }

    if (top.length) {
      const inc = this.db.prepare("UPDATE unified_memories SET access_count = access_count + 1 WHERE id=?");
      const bump = this.db.transaction((items) => {
        for (const item of items) inc.run(item.id);
      });
      bump(top);
    }

    return top;
  }

  async recall(query, options = {}) {
    const q = String(query || "").trim();
    const limit = Number.isFinite(options.limit) ? Math.max(1, Math.min(30, Math.floor(options.limit))) : 8;
    const allowUntrusted = options.allowUntrusted === true;
    const nowIso = new Date().toISOString();

    const rows = this.db.prepare(`
      SELECT * FROM unified_memories
      WHERE agent_id=? AND owner_id=? AND workspace_id=? AND status='active'
        AND (expires_at IS NULL OR expires_at > ?)
        ${allowUntrusted ? "" : "AND provenance IN ('owner', 'agent')"}
      ORDER BY updated_at DESC
      LIMIT 250
    `).all(this.scope.agentId, this.scope.ownerId, this.scope.workspaceId, nowIso);

    if (!rows.length) return [];

    let queryVec = null;
    if (q && this.embeddings && this.embeddings.name !== "hash-offline" && this.embeddings.name !== "noop") {
      try {
        queryVec = await this.embeddings.embed(q);
      } catch {
        queryVec = null;
      }
    }

    const qTokens = tokenize(q);
    const ftsScores = new Map();
    if (this.ftsReady && qTokens.length) {
      try {
        const ftsQuery = qTokens.slice(0, 8).map((t) => `"${t.replace(/"/g, "")}"`).join(" OR ");
        const ftsRows = this.db.prepare(`
          SELECT memory_id, bm25(unified_memories_fts) AS rank
          FROM unified_memories_fts
          WHERE unified_memories_fts MATCH ?
          LIMIT 50
        `).all(ftsQuery);
        for (const r of ftsRows) {
          ftsScores.set(r.memory_id, 1 / (1 + Math.max(0, -Number(r.rank || 0))));
        }
      } catch {
        // Fallback to lexical overlap
      }
    }

    const scored = rows.map((row) => {
      const lexical = Math.max(lexicalOverlapScore(qTokens, row.content), ftsScores.get(row.id) || 0);
      let semantic = 0;
      if (queryVec && row.embedding_json) {
        try {
          const vec = JSON.parse(row.embedding_json);
          semantic = Math.max(0, cosineSimilarity(queryVec, vec));
        } catch {
          semantic = 0;
        }
      }
      const recency = recencyDecay(row.updated_at);
      const trustBoost = row.provenance === "owner" ? 0.12 : row.provenance === "agent" ? 0.05 : 0;
      const score = (0.45 * lexical) + (0.30 * semantic) + (0.15 * Number(row.importance || 0.5)) + (0.10 * recency) + trustBoost;
      return {
        id: row.id,
        kind: row.kind,
        content: row.content,
        provenance: row.provenance,
        importance: row.importance,
        confidence: row.confidence,
        conflictKey: row.conflict_key,
        updatedAt: row.updated_at,
        score,
      };
    });

    // Deduplicate near-identical content and pick top-K
    const seen = new Set();
    const top = [];
    for (const item of scored.sort((a, b) => b.score - a.score)) {
      const key = item.content.toLowerCase().replace(/\s+/g, " ").trim();
      if (seen.has(key)) continue;
      seen.add(key);
      top.push(item);
      if (top.length >= limit) break;
    }

    if (top.length) {
      const inc = this.db.prepare("UPDATE unified_memories SET access_count = access_count + 1 WHERE id=?");
      const bump = this.db.transaction((items) => {
        for (const item of items) inc.run(item.id);
      });
      bump(top);
    }

    return top;
  }

  forget(id) {
    const now = new Date().toISOString();
    const res = this.db.prepare("UPDATE unified_memories SET status='forgotten', updated_at=? WHERE id=?").run(now, id);
    if (this.ftsReady) {
      this.db.prepare("DELETE FROM unified_memories_fts WHERE memory_id=?").run(id);
    }
    return { forgotten: res.changes > 0, id };
  }

  // ---- Layer 3: Consolidation & Decay ----

  consolidate() {
    const now = new Date().toISOString();
    const expiredMem = this.db.prepare(`
      UPDATE unified_memories SET status='expired', updated_at=?
      WHERE status='active' AND expires_at IS NOT NULL AND expires_at <= ?
    `).run(now, now).changes;

    const expiredAnchors = this.db.prepare(`
      DELETE FROM unified_working_anchors WHERE expires_at IS NOT NULL AND expires_at <= ?
    `).run(now).changes;

    // Promote frequently accessed episodes into durable facts
    const promoted = this.db.prepare(`
      UPDATE unified_memories SET kind='fact', importance=MIN(1.0, importance + 0.15), updated_at=?
      WHERE status='active' AND kind='episode' AND access_count >= 3 AND provenance IN ('owner', 'agent')
    `).run(now).changes;

    return { expiredMemories: expiredMem, expiredAnchors, promotedFacts: promoted };
  }

  stats() {
    const active = this.db.prepare(`
      SELECT kind, COUNT(*) AS count FROM unified_memories
      WHERE agent_id=? AND owner_id=? AND workspace_id=? AND status='active'
      GROUP BY kind
    `).all(this.scope.agentId, this.scope.ownerId, this.scope.workspaceId);
    const anchors = this.db.prepare("SELECT COUNT(*) AS count FROM unified_working_anchors").get();
    return {
      scope: this.scope,
      ftsReady: this.ftsReady,
      embeddingProvider: this.embeddings?.name || "none",
      activeByKind: active,
      workingAnchors: Number(anchors?.count || 0),
    };
  }

  close() {
    if (this.ownsDb && this.db) {
      try { this.db.close(); } catch { /* best-effort */ }
    }
  }
}

function createUnifiedMemory(dbPathOrDb, options = {}) {
  return new UnifiedMemoryEngine(dbPathOrDb, options);
}

module.exports = {
  UnifiedMemoryEngine,
  createUnifiedMemory,
  redactSecrets,
};
