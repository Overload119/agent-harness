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
];

/** The plugin database with every migration applied. Safe to call from each feature: it returns BB's one handle. */
export function pluginDatabase(bb: BbPluginApi) {
  const db = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS);
  return db;
}
