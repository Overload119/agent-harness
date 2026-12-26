// Pure logic for the message navigator: which timeline rows count as the
// user's own messages, where the reader currently is, and which URL makes BB
// scroll its transcript to a message. No React or DOM globals here, so the
// rules stay testable and portable to another plugin.

/** One message the person typed into the thread. */
export type UserMessage = {
  /** BB's `messageSeq`, the value used by `@thread:<id>#msg=<seq>` links. */
  seq: number;
  /** The transcript row id, also rendered as `data-timeline-row-id`. */
  rowId: string;
  text: string;
  createdAt: number;
};

export type ThreadMessages = {
  messages: UserMessage[];
  /** Every timeline row id with the first event sequence it covers. */
  rowSeqs: Map<string, number>;
};

/** The subset of a timeline row this plugin reads. */
type RowLike = {
  id?: unknown;
  kind?: unknown;
  role?: unknown;
  initiator?: unknown;
  messageSeq?: unknown;
  sourceSeqStart?: unknown;
  text?: unknown;
  createdAt?: unknown;
  children?: unknown;
  childRows?: unknown;
};

function nested(row: RowLike): RowLike[] {
  const list = Array.isArray(row.childRows) ? row.childRows : Array.isArray(row.children) ? row.children : [];
  return list.filter((child): child is RowLike => typeof child === 'object' && child !== null);
}

/**
 * Collect the person's own messages from timeline rows, oldest first.
 * Messages sent by automations (`initiator: "system"`) or other agent
 * threads (`initiator: "agent"`) are left out.
 */
export function collectThreadMessages(rows: readonly unknown[], into?: ThreadMessages): ThreadMessages {
  const result: ThreadMessages = into ?? { messages: [], rowSeqs: new Map() };
  const seen = new Set(result.messages.map((message) => message.seq));
  const visit = (row: RowLike) => {
    if (typeof row.id === 'string' && typeof row.sourceSeqStart === 'number') {
      result.rowSeqs.set(row.id, row.sourceSeqStart);
    }
    if (
      row.kind === 'conversation' &&
      row.role === 'user' &&
      row.initiator === 'user' &&
      typeof row.messageSeq === 'number' &&
      typeof row.id === 'string' &&
      !seen.has(row.messageSeq)
    ) {
      seen.add(row.messageSeq);
      result.messages.push({
        seq: row.messageSeq,
        rowId: row.id,
        text: typeof row.text === 'string' ? row.text : '',
        createdAt: typeof row.createdAt === 'number' ? row.createdAt : 0,
      });
    }
    nested(row).forEach(visit);
  };
  for (const row of rows) if (typeof row === 'object' && row !== null) visit(row as RowLike);
  result.messages.sort((a, b) => a.seq - b.seq);
  return result;
}

/** The SDK call this module needs, kept narrow so tests can fake it. */
export type TimelineReader = (args: {
  threadId: string;
  deferContent: 'true';
  beforeAnchorId?: string;
  beforeAnchorSeq?: string;
  signal?: AbortSignal;
}) => Promise<{
  rows: readonly unknown[];
  timelinePage: { olderCursor: { anchorId: string; anchorSeq: number } | null };
}>;

/** Hard stop so a corrupt cursor cannot loop forever. */
export const MAX_TIMELINE_PAGES = 200;

/**
 * Read the whole thread, newest page first, following `olderCursor`.
 * `deferContent` leaves out tool output, which this list never shows.
 */
export async function loadThreadMessages(
  readTimeline: TimelineReader,
  threadId: string,
  signal?: AbortSignal,
): Promise<ThreadMessages> {
  const result: ThreadMessages = { messages: [], rowSeqs: new Map() };
  let cursor: { anchorId: string; anchorSeq: number } | null = null;
  for (let page = 0; page < MAX_TIMELINE_PAGES; page++) {
    const response = await readTimeline({
      threadId,
      deferContent: 'true',
      signal,
      ...(cursor ? { beforeAnchorId: cursor.anchorId, beforeAnchorSeq: String(cursor.anchorSeq) } : {}),
    });
    collectThreadMessages(response.rows, result);
    const next = response.timelinePage.olderCursor;
    if (!next || (cursor && next.anchorSeq >= cursor.anchorSeq)) return result;
    cursor = next;
  }
  return result;
}

/** A transcript row element's id and its top edge, in document order. */
export type RenderedRow = { rowId: string; top: number };

/**
 * The message the reader is in: the newest user message at or before the
 * transcript row that crosses `readingLine`. Returns null when no rendered
 * row belongs to this thread.
 */
export function currentMessageSeq(
  data: ThreadMessages,
  rendered: readonly RenderedRow[],
  readingLine: number,
): number | null {
  const known = rendered.filter((row) => data.rowSeqs.has(row.rowId));
  if (known.length === 0 || data.messages.length === 0) return null;
  const crossing = known.filter((row) => row.top <= readingLine).at(-1) ?? known[0]!;
  const seq = data.rowSeqs.get(crossing.rowId)!;
  const atOrBefore = data.messages.filter((message) => message.seq <= seq).at(-1);
  return (atOrBefore ?? data.messages[0]!).seq;
}

/** Collapse whitespace so a message reads as a compact preview. */
export function previewText(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  return compact.length > 0 ? compact : '(attachment only)';
}

/** Case-insensitive match on every word of the query. */
export function filterMessages(messages: readonly UserMessage[], query: string): UserMessage[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...messages];
  return messages.filter((message) => {
    const text = message.text.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

const THREAD_PATH = /^\/(?:projects\/[^/]+\/)?threads\/([^/]+)\/?$/;

/**
 * The in-app URL that makes BB scroll its transcript to message `seq`. BB's
 * thread page reads `#msg=<seq>` from its own route, the same target its
 * `@thread:<id>#msg=<seq>` links use. Keeps the current path when it already
 * shows this thread, so the pane and project stay the same.
 */
export function messageHref(pathname: string, threadId: string, projectId: string | null, seq: number): string {
  const match = THREAD_PATH.exec(pathname);
  const path =
    match && decodeURIComponent(match[1]!) === threadId
      ? pathname.replace(/\/$/, '')
      : projectId
        ? `/projects/${encodeURIComponent(projectId)}/threads/${encodeURIComponent(threadId)}`
        : `/threads/${encodeURIComponent(threadId)}`;
  return `${path}#msg=${seq}`;
}

export function relativeTime(createdAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - createdAt) / 1000));
  if (seconds < 60) return 'now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}
