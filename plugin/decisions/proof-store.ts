import { randomUUID } from 'node:crypto';
import type { BbPluginApi } from '@get-bb/plugin-sdk';
import { pluginDatabase } from '../database';
import { PROOF_ROUTE, type StoredProof } from './contract';

type Row = { name: string; mimeType: string; sizeBytes: number };

/** The byte range a `Range` header asks for, or null when it names none this store can serve. */
export function byteRange(header: string | undefined, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!match || (!match[1] && !match[2])) return null;
  // "bytes=-500" is the last 500 bytes.
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : null;
}

/**
 * Proof files (screenshots and videos) in the plugin's own database, served
 * by `GET <PROOF_ROUTE>?file=<id>`. A range request reads only the bytes it
 * asks for, which is what lets a video seek.
 */
export function proofStore(bb: BbPluginApi) {
  const db = pluginDatabase(bb);
  const insert = db.prepare(
    `INSERT INTO proof_files (id, decision_id, name, mime_type, size_bytes, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const describe = db.prepare(
    `SELECT name, mime_type AS mimeType, size_bytes AS sizeBytes FROM proof_files WHERE id = ?`,
  );
  // SQLite counts a blob's bytes from 1.
  const slice = db.prepare(`SELECT substr(bytes, ?, ?) AS bytes FROM proof_files WHERE id = ?`);
  const deleteDecision = db.prepare(`DELETE FROM proof_files WHERE decision_id = ?`);
  const deleteFile = db.prepare(`DELETE FROM proof_files WHERE id = ?`);

  bb.http.route('GET', PROOF_ROUTE, (context) => {
    const id = context.req.query('file') ?? '';
    const row = describe.get(id) as Row | undefined;
    if (!row) return context.json({ ok: false, error: `No proof file ${JSON.stringify(id)}.` }, 404);
    const requested = context.req.header('range');
    const range = byteRange(requested, row.sizeBytes);
    if (requested && !range)
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${row.sizeBytes}` } });
    const { start, end } = range ?? { start: 0, end: row.sizeBytes - 1 };
    const { bytes } = slice.get(start + 1, end - start + 1, id) as { bytes: Uint8Array };
    return new Response(bytes as BodyInit, {
      status: range ? 206 : 200,
      headers: {
        'content-type': row.mimeType,
        'content-length': String(bytes.byteLength),
        'accept-ranges': 'bytes',
        // A file never changes under its id.
        'cache-control': 'private, immutable, max-age=31536000',
        'x-content-type-options': 'nosniff',
        ...(range ? { 'content-range': `bytes ${start}-${end}/${row.sizeBytes}` } : {}),
      },
    });
  });

  return {
    /** Store one decision's proof files together: all of them, or none. */
    put(decisionId: string, files: { name: string; mimeType: string; bytes: Uint8Array }[]): StoredProof[] {
      const createdAt = Date.now();
      return db.transaction(() =>
        files.map(({ name, mimeType, bytes }) => {
          const id = randomUUID();
          insert.run(id, decisionId, name, mimeType, bytes.byteLength, Buffer.from(bytes), createdAt);
          return { id, name, mimeType, sizeBytes: bytes.byteLength };
        }),
      )();
    },
    deleteDecision(decisionId: string) {
      deleteDecision.run(decisionId);
    },
    delete(ids: string[]) {
      for (const id of ids) deleteFile.run(id);
    },
  };
}
