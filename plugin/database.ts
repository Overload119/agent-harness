import type { BbPluginApi } from "@get-bb/plugin-sdk";

/**
 * Every table in the plugin's SQLite database, in one list. BB records each statement by its index in this list
 * (`_bb_migrations`) and refuses a changed or reused index, so the whole plugin must migrate from one list.
 * Append only: never reorder or edit a statement that has shipped.
 */
export const MIGRATIONS = [
  // Goals (plugin/goals/service.ts).
  `CREATE TABLE goal_lists (owner TEXT PRIMARY KEY, revision INTEGER NOT NULL, updated_at TEXT)`,
  `CREATE TABLE goal_items (id TEXT PRIMARY KEY, owner TEXT NOT NULL, position INTEGER NOT NULL, text TEXT NOT NULL,
      details TEXT NOT NULL, lower INTEGER NOT NULL, status TEXT NOT NULL, note TEXT, status_at TEXT)`,
  // The last goal number given out, and one-time markers. A deleted goal's ID is never given to a new goal,
  // because decisions name goals by ID.
  `CREATE TABLE goal_meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL)`,
  // Proof files of product reviews (plugin/decisions/proof-store.ts).
  `CREATE TABLE proof_files (id TEXT PRIMARY KEY, decision_id TEXT NOT NULL, name TEXT NOT NULL, mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL, bytes BLOB NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE INDEX proof_files_decision ON proof_files (decision_id)`,
  // Copied brief pages and mock tabs of decisions (plugin/decisions/page-store.ts). An explain-inline page can be
  // larger than one plugin KV value, so pages are rows here, not KV keys.
  `CREATE TABLE decision_pages (decision_id TEXT NOT NULL, kind TEXT NOT NULL, position INTEGER NOT NULL, file TEXT NOT NULL,
      html TEXT NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY (decision_id, kind, position))`,
  // One profile per owning thread. Worktrees are intentionally not part of either key.
  `CREATE TABLE agent_settings (project TEXT NOT NULL, owner TEXT NOT NULL, instructions TEXT NOT NULL,
      revision INTEGER NOT NULL, PRIMARY KEY (project, owner))`,
  `CREATE TABLE agent_notes (revision INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, owner TEXT NOT NULL,
      name TEXT NOT NULL, text TEXT NOT NULL, source TEXT NOT NULL, author TEXT NOT NULL, updated TEXT NOT NULL, current INTEGER NOT NULL)`,
  `CREATE UNIQUE INDEX agent_current_note ON agent_notes(project, owner, name) WHERE current = 1`,
  `CREATE INDEX agent_note_history ON agent_notes(project, owner, revision)`,
];

/** The plugin database with every migration applied. Safe to call from each feature: it returns BB's one handle. */
export function pluginDatabase(bb: BbPluginApi) {
  const db = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS);
  return db;
}
