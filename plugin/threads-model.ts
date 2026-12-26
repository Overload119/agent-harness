import type { PluginSidebarThread } from '@get-bb/plugin-sdk/app';

/**
 * Thread facts shared by the Decisions tab, the Hierarchy view and the message flow graph.
 *
 * Title convention: a thread titled `PM: …`, `PM Lead: …` or `Chief of Staff: …` (optionally after an emoji, such as
 * `🛠️ PM: …`) leads the threads below it. Decisions are grouped by the nearest such thread above the asker. Only `PM:`
 * and `PM Lead:` threads own goals; the Chief of Staff owns none, and what no PM owns is Unowned.
 */
export const isPmTitle = (title: string) => /(^|[^\p{L}\p{N}])(PM( Lead)?|Chief of Staff):/u.test(title);
/** A PM or PM Lead thread: one that can own goals. */
export const isGoalOwnerTitle = (title: string) => /(^|[^\p{L}\p{N}])PM( Lead)?:/u.test(title);

type Thread = Pick<
  PluginSidebarThread,
  | 'id'
  | 'parentThreadId'
  | 'isHidden'
  | 'isArchived'
  | 'hasPendingInteraction'
  | 'queuedWork'
  | 'isUnread'
  | 'status'
  | 'runtimeStatus'
  | 'latestAttentionAt'
  | 'updatedAt'
>;
export function attentionReason(thread: Thread): { label: string; priority: number } | null {
  if (thread.isHidden || thread.isArchived) return null;
  if (thread.hasPendingInteraction) return { label: 'Waiting for you', priority: 0 };
  if (thread.queuedWork === 'failed') return { label: 'Message failed', priority: 1 };
  if (!thread.isUnread) return null;
  if (thread.status === 'error') return { label: 'Run failed', priority: 1 };
  if (thread.status === 'idle' && thread.runtimeStatus === 'idle') return { label: 'Unread result', priority: 2 };
  return null;
}

export function isWorking(thread: Thread) {
  return (
    !thread.hasPendingInteraction &&
    thread.runtimeStatus !== 'waiting-for-host' &&
    (['active', 'starting', 'stopping'].includes(thread.status) ||
      ['active', 'starting', 'stopping', 'provisioning'].includes(thread.runtimeStatus))
  );
}

/**
 * A thread together with its delegated work. Archived threads, and everything
 * below them, do not count: an archived branch never holds its parent busy.
 */
export function threadFamilies(threads: readonly Thread[]) {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const children = new Map<string, string[]>();
  const workingBelow = new Map<string, number>();
  for (const thread of threads) {
    if (thread.isArchived || !thread.parentThreadId) continue;
    children.set(thread.parentThreadId, [...(children.get(thread.parentThreadId) ?? []), thread.id]);
  }
  for (const thread of threads) {
    if (thread.isArchived || !isWorking(thread)) continue;
    const visited = new Set([thread.id]);
    let parentId = thread.parentThreadId;
    while (parentId && !visited.has(parentId)) {
      visited.add(parentId);
      const parent = byId.get(parentId);
      if (!parent || parent.isArchived) break;
      workingBelow.set(parentId, (workingBelow.get(parentId) ?? 0) + 1);
      parentId = parent.parentThreadId;
    }
  }
  return {
    /** How many descendants are working right now. */
    workingDescendants: (id: string) => workingBelow.get(id) ?? 0,
    /** The thread and every unarchived descendant; cyclic links stop the walk. */
    familyIds(id: string) {
      const seen = new Set<string>();
      const stack = [id];
      while (stack.length) {
        const next = stack.pop()!;
        if (seen.has(next)) continue;
        seen.add(next);
        stack.push(...(children.get(next) ?? []));
      }
      return [...seen];
    },
  };
}

/** Compact elapsed time: "<1m", "12m", "3h 05m", "2d 4h". */
export function formatIdle(ms: number) {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}
