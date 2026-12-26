// When a thread was last active and when the user last sent it a message. BB
// keeps neither time, so both are read from the thread's turn requests.

export type TurnRequest = { seq: number; createdAt: number; data: unknown };

export type Activity = {
  /** The thread's `updatedAt` at this read; an unchanged value means no new turn request. */
  updatedAt: number;
  /** The newest turn request read. The next read starts above it. */
  seq: number;
  /** Time of the latest turn request from anyone. Archiving moves `updatedAt` but not this. */
  lastActiveAt: number;
  /** When the user last sent a message; null when the user never did. */
  userAt: number | null;
};

export type ListTurnRequests = (page: {
  afterSeq: number;
  beforeSeq?: number;
  limit: number;
}) => Promise<TurnRequest[]>;

const PAGE = 100;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Whether the user typed this turn request: the message navigator's rule,
 * `initiator: "user"`. Messages from automations (`system`) and from other
 * agent threads (`agent`) are not the user's. A retry repeats an earlier
 * message, and a request with no content says nothing new.
 */
export function sentByUser(data: unknown) {
  if (!isRecord(data) || data.initiator !== 'user' || typeof data.retryOfRequestId === 'string') return false;
  return (
    Array.isArray(data.input) &&
    data.input.some(
      (part) => isRecord(part) && (part.type !== 'text' || (typeof part.text === 'string' && part.text.trim() !== '')),
    )
  );
}

const isTooLarge = (error: unknown) =>
  (error as { status?: unknown } | null)?.status === 413 || /\b413\b/.test(error instanceof Error ? error.message : '');

/**
 * Reads the turn requests above `known.seq`, newest first, until one the user
 * sent. The newest one gives the last-active time. Without a new user message,
 * the user time from `known` stays. BB refuses a response over 8 MiB, so a page
 * of very long messages is asked for again at half the size.
 */
export async function readActivity(
  list: ListTurnRequests,
  known: Activity | undefined,
  updatedAt: number,
  createdAt: number,
): Promise<Activity> {
  const afterSeq = known?.seq ?? 0;
  let seq = afterSeq;
  let lastActiveAt = known?.lastActiveAt ?? createdAt;
  let beforeSeq: number | undefined;
  let limit = PAGE;
  for (;;) {
    let page: TurnRequest[];
    try {
      page = await list({ afterSeq, beforeSeq, limit });
    } catch (error) {
      if (!isTooLarge(error) || limit === 1) throw error;
      limit = Math.ceil(limit / 2);
      continue;
    }
    for (const request of page) {
      if (request.seq > seq) {
        seq = request.seq;
        lastActiveAt = Math.max(lastActiveAt, request.createdAt);
      }
      if (sentByUser(request.data)) return { updatedAt, seq, lastActiveAt, userAt: request.createdAt };
    }
    if (page.length < limit) return { updatedAt, seq, lastActiveAt, userAt: known?.userAt ?? null };
    beforeSeq = page[page.length - 1]!.seq;
  }
}

type Recent = { id: string; latestAttentionAt: number };
/** The list before typing: threads the user messaged, newest message first, then the rest by BB's latest-attention time. */
export const byUserMessage = (messagedAt: ReadonlyMap<string, number>) => (a: Recent, b: Recent) =>
  (messagedAt.get(b.id) ?? 0) - (messagedAt.get(a.id) ?? 0) || b.latestAttentionAt - a.latestAttentionAt;
