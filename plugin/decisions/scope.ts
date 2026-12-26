import type { PanelScope } from './panel-selection';

/**
 * What a scope is measured against: the project the open thread belongs to, and the threads of its PM
 * tree. `projectId` is null when the open thread's project cannot be read, and the panel then falls back
 * to the PM tree rather than hiding everything.
 */
export type ScopeTarget = { projectId: string | null; familyIds: ReadonlySet<string> };

/**
 * Whether the current scope shows this thread's item — a decision, a review, or a row of the hierarchy.
 * The same rule for the lists and the chart, so a count on a tab always matches what the panel shows.
 */
export function showsItem(scope: PanelScope, target: ScopeTarget, threadId: string, projectId: string | null) {
  if (scope === 'all') return true;
  if (scope === 'family') return target.familyIds.has(threadId);
  return target.projectId !== null && projectId === target.projectId;
}

/**
 * True when the scope leaves the open thread out, so a chart of it would say nothing about where the
 * reader is. The chart then draws every thread, and says so in one line: a silent fallback reads as a bug.
 */
export function outsideScope(
  scope: PanelScope,
  target: ScopeTarget,
  threads: readonly { id: string; projectId: string }[],
  currentThreadId: string,
) {
  if (scope === 'all') return false;
  const reader = threads.find((thread) => thread.id === currentThreadId);
  return !reader || !showsItem(scope, target, reader.id, reader.projectId);
}

/**
 * The threads the hierarchy draws for this scope: the scope's own threads, or every thread when the
 * reader is outside it (see `outsideScope`).
 */
export function scopedThreads<T extends { id: string; projectId: string }>(
  scope: PanelScope,
  target: ScopeTarget,
  threads: readonly T[],
  currentThreadId: string,
): readonly T[] {
  if (outsideScope(scope, target, threads, currentThreadId)) return threads;
  return threads.filter((thread) => showsItem(scope, target, thread.id, thread.projectId));
}
