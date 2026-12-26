// Message flow: a background job that counts the messages people and agents
// send to threads, and the cached graph the Hierarchy view reads. Opening the
// view never reads thread events; it reads the last graph the job published.
import type { BbPluginApi } from '@get-bb/plugin-sdk';
import {
  MESSAGE_FLOW_TAG,
  WINDOW_HOURS,
  buildSnapshot,
  countEvents,
  flowSnapshotSchema,
  parseFlowState,
  pruneFlowState,
  type FlowEvent,
  type FlowFacts,
  type FlowSnapshot,
  type FlowThread,
} from './message-flow-model';

export const FLOW_STATE_KEY = 'message-flow:state';
export const FLOW_SNAPSHOT_KEY = 'message-flow:snapshot';
/** How often the counts are brought up to date. A late graph is fine. */
const INTERVAL_MS = 5 * 60_000;
/** Wait after a run that left threads unread, so a first build finishes in a minute or two. */
const BACKLOG_INTERVAL_MS = 3_000;
/** Threads read in one run. The rest wait for the next run. */
export const MAX_THREADS_PER_RUN = 60;
const READ_CONCURRENCY = 4;
const LIST_PAGE = 200;
/** Message events per page. BB refuses a response over 8 MiB, so a page of very long messages is asked for again at half the size. */
const FIRST_PAGE = 20;
const EVENT_PAGE = 100;
/** Requests and messages per thread per run. Older messages beyond these are left out, which only a thread with thousands of new messages can reach. */
const MAX_REQUESTS = 120;
const MAX_MESSAGES = 4_000;

/** The thread fields the job reads from `threads.list`. */
export interface ListedThread {
  id: string;
  title: string | null;
  titleFallback?: string | null;
  parentThreadId: string | null;
  sourceThreadId?: string | null;
  visibility?: string;
  archivedAt: number | null;
  originPluginId?: string | null;
  updatedAt: number;
}
/** What a run needs from BB, narrow enough to fake in a test. */
export interface FlowDeps {
  kv: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void> };
  listThreads(args: { archived: boolean; offset: number; limit: number; signal: AbortSignal }): Promise<ListedThread[]>;
  /** One thread's message events above `afterSeq` and below `beforeSeq`, newest first. */
  listMessages(args: {
    threadId: string;
    afterSeq: number;
    beforeSeq?: number;
    limit: number;
    signal: AbortSignal;
  }): Promise<FlowEvent[]>;
  warn(message: string): void;
}

/**
 * A thread's facts for the graph. When BB archives a thread it clears the
 * parent of that thread's children, so a thread whose saved parent is gone
 * keeps it: its messages still belong to that parent's PM.
 */
export function threadFacts(
  thread: ListedThread,
  saved: FlowThread | undefined,
  isGone: (threadId: string) => boolean,
): FlowFacts {
  return {
    title: thread.title ?? thread.titleFallback ?? '',
    parent: thread.parentThreadId ?? (saved?.parent && isGone(saved.parent) ? saved.parent : null),
    source: thread.sourceThreadId ?? null,
    hidden: thread.visibility === 'hidden',
    archived: thread.archivedAt !== null,
    origin: thread.originPluginId ?? null,
  };
}

/** Active threads, and the archived ones that could still hold a message in the window. */
async function listThreads(deps: FlowDeps, cutoff: number, signal: AbortSignal) {
  const all: ListedThread[] = [];
  for (const archived of [false, true]) {
    for (let offset = 0; ; offset += LIST_PAGE) {
      const page = await deps.listThreads({ archived, offset, limit: LIST_PAGE, signal });
      all.push(...page);
      // BB lists archived threads newest first. A page with nothing touched in the window ends the read.
      if (page.length < LIST_PAGE || (archived && page.every((thread) => thread.updatedAt < cutoff))) break;
    }
  }
  return all;
}

const isTooLarge = (error: unknown) =>
  (error as { status?: unknown } | null)?.status === 413 || /\b413\b/.test(error instanceof Error ? error.message : '');

/** A thread's message events above its cursor, newest first, down to the first one older than the window. */
async function newMessages(deps: FlowDeps, threadId: string, cursor: number, cutoff: number, signal: AbortSignal) {
  const events: FlowEvent[] = [];
  let beforeSeq: number | undefined;
  // The first page is small: most reads find nothing new, or one message.
  let limit = FIRST_PAGE;
  let shrunk = false;
  for (let request = 0; request < MAX_REQUESTS && events.length < MAX_MESSAGES; request++) {
    let rows: FlowEvent[];
    try {
      rows = await deps.listMessages({ threadId, afterSeq: cursor, beforeSeq, limit, signal });
    } catch (error) {
      if (!isTooLarge(error) || limit === 1) throw error;
      limit = Math.ceil(limit / 2);
      shrunk = true;
      continue;
    }
    for (const row of rows) {
      events.push(row);
      if (row.createdAt < cutoff) return events;
    }
    if (rows.length < limit) return events;
    beforeSeq = rows[rows.length - 1]!.seq;
    // Later pages are full size, unless this thread's messages are too long for that.
    if (!shrunk) limit = EVENT_PAGE;
  }
  deps.warn(`message flow: ${threadId} has more new messages than one run reads; the oldest are left out`);
  return events;
}

/**
 * One run: read the threads that changed since the last run, add their new
 * messages to the saved counts, and publish a new graph once every changed
 * thread is read. Saved counts and cursors are written together, so a run that
 * stops halfway loses nothing and counts nothing twice. Returns how many
 * changed threads still wait.
 */
export async function syncMessageFlow(deps: FlowDeps, now: number, signal: AbortSignal) {
  const cutoff = now - WINDOW_HOURS * 3_600_000;
  const state = parseFlowState(await deps.kv.get(FLOW_STATE_KEY).catch(() => undefined));
  const listed = await listThreads(deps, cutoff, signal);
  const listedById = new Map(listed.map((thread) => [thread.id, thread]));
  const isGone = (threadId: string) => {
    const thread = listedById.get(threadId);
    return !thread || thread.archivedAt !== null;
  };
  const live = new Map(listed.map((thread) => [thread.id, threadFacts(thread, state.threads[thread.id], isGone)]));
  // Keep saved facts current, so a thread that is deleted later is still named and placed correctly.
  for (const [id, facts] of live) if (state.threads[id]) Object.assign(state.threads[id], facts);
  const changed = listed.filter(
    (thread) => thread.updatedAt >= cutoff && state.threads[thread.id]?.updatedAt !== thread.updatedAt,
  );
  const batch = changed.slice(0, MAX_THREADS_PER_RUN);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(READ_CONCURRENCY, batch.length) }, async () => {
      while (next < batch.length && !signal.aborted) {
        const thread = batch[next++]!;
        try {
          const events = await newMessages(deps, thread.id, state.threads[thread.id]?.seq ?? 0, cutoff, signal);
          countEvents(state, thread.id, live.get(thread.id)!, thread.updatedAt, events, cutoff);
        } catch (error) {
          // One unreadable thread must not stop the rest. Its cursor is unchanged, so the next run reads it again.
          if (!signal.aborted)
            deps.warn(`message flow: could not read ${thread.id}: ${error instanceof Error ? error.message : error}`);
        }
      }
    }),
  );
  signal.throwIfAborted();
  pruneFlowState(state, now);
  await deps.kv.set(FLOW_STATE_KEY, state);
  const waiting = changed.length - batch.length;
  // A half-built graph would show fewer messages than there were, so the last full one stays until this one is complete.
  if (waiting > 0) return { waiting, snapshot: null };
  const snapshot = buildSnapshot(state, live, now);
  await deps.kv.set(FLOW_SNAPSHOT_KEY, snapshot);
  return { waiting, snapshot };
}

/** Registers the background job and returns the RPC handler that reads its last graph. */
/**
 * The message flow job and the `messageFlow` RPC. The Hierarchy view lives in the Decisions tab, so the job reads no
 * thread events while that tab is turned off: `setEnabled(false)` makes it wait, and `setEnabled(true)` wakes it.
 */
export function messageFlowHandlers(bb: BbPluginApi, enabledAtStart: boolean) {
  let enabled = enabledAtStart;
  let wake: (() => void) | null = null;
  /** The last graph this server process published or read, served if the saved one is damaged. */
  let lastGood: FlowSnapshot | null = null;
  const deps: FlowDeps = {
    kv: { get: (key) => bb.storage.kv.get(key), set: (key, value) => bb.storage.kv.set(key, value) },
    listThreads: ({ archived, offset, limit, signal }) =>
      bb.sdk.threads.list({ archived, includeHidden: true, offset, limit, signal }),
    listMessages: async ({ threadId, afterSeq, beforeSeq, limit, signal }) =>
      (
        await bb.sdk.threads.events.list({
          threadId,
          types: ['client/turn/requested'],
          order: 'desc',
          afterSeq: String(afterSeq),
          limit: String(limit),
          signal,
          ...(beforeSeq === undefined ? {} : { beforeSeq: String(beforeSeq) }),
        })
      ).map((event) => ({
        seq: event.seq,
        createdAt: event.createdAt,
        data: 'data' in event ? event.data : undefined,
      })),
    warn: (message) => bb.log.warn(message),
  };
  const sleep = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
  bb.background.service('message-flow', {
    async start(signal) {
      while (!signal.aborted) {
        if (!enabled) {
          await new Promise<void>((resolve) => {
            wake = resolve;
            signal.addEventListener('abort', () => resolve(), { once: true });
          });
          wake = null;
          continue;
        }
        let waiting = 0;
        try {
          const result = await syncMessageFlow(deps, Date.now(), signal);
          waiting = result.waiting;
          if (result.snapshot) {
            lastGood = result.snapshot;
            bb.rpc.experimental_invalidate([MESSAGE_FLOW_TAG]);
          }
        } catch (error) {
          // The saved graph is untouched, so the view keeps showing the last good one.
          if (!signal.aborted)
            bb.log.warn(
              `message flow: run failed, keeping the last graph: ${error instanceof Error ? error.message : error}`,
            );
        }
        await sleep(waiting > 0 ? BACKLOG_INTERVAL_MS : INTERVAL_MS, signal);
      }
    },
  });
  const handlers = {
    messageFlow: async () => {
      const saved = flowSnapshotSchema.safeParse(await bb.storage.kv.get(FLOW_SNAPSHOT_KEY).catch(() => undefined));
      if (saved.success) lastGood = saved.data;
      return { snapshot: lastGood };
    },
  };
  return {
    handlers,
    setEnabled(next: boolean) {
      enabled = next;
      if (next) wake?.();
    },
  };
}
