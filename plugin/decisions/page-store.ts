import type { BbPluginApi } from '@get-bb/plugin-sdk';
import { pluginDatabase } from '../database';

/** What a decision keeps of one page it shows: a brief page or a mock tab. */
export type CopiedPage = { file: string; html: string; sha256: string };
type Kind = 'brief' | 'mock';

/**
 * The pages a decision shows, copied from thread storage when they are attached, so they still show when the
 * machine that made them is offline or the thread is gone. One row per page in the plugin database: an
 * explain-inline page can be larger than BB's limit on one plugin KV value (256 KiB).
 */
export function pageStore(bb: BbPluginApi) {
  const db = pluginDatabase(bb);
  const removeKind = db.prepare(`DELETE FROM decision_pages WHERE decision_id = ? AND kind = ?`);
  const removeAll = db.prepare(`DELETE FROM decision_pages WHERE decision_id = ?`);
  const insert = db.prepare(
    `INSERT INTO decision_pages (decision_id, kind, position, file, html, sha256) VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const byPosition = db.prepare(
    `SELECT file, html, sha256 FROM decision_pages WHERE decision_id = ? AND kind = ? AND position = ?`,
  );
  const byFile = db.prepare(
    `SELECT file, html, sha256 FROM decision_pages WHERE decision_id = ? AND kind = ? AND file = ? ORDER BY position LIMIT 1`,
  );
  return {
    /** Replace every page of one kind, all together or not at all. */
    replace(decisionId: string, kind: Kind, pages: readonly CopiedPage[]) {
      db.transaction(() => {
        removeKind.run(decisionId, kind);
        pages.forEach((page, position) => insert.run(decisionId, kind, position, page.file, page.html, page.sha256));
      })();
    },
    mock: (decisionId: string, position: number) =>
      byPosition.get(decisionId, 'mock', position) as CopiedPage | undefined,
    briefPage: (decisionId: string, file: string) => byFile.get(decisionId, 'brief', file) as CopiedPage | undefined,
    deleteDecision(decisionId: string) {
      removeAll.run(decisionId);
    },
  };
}
