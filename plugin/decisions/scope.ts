import type { PanelScope } from './panel-selection';

/**
 * What a scope is measured against: the project the open thread belongs to, and the threads of its PM
 * tree. `projectId` is null when the open thread's project cannot be read, and the panel then falls back
 * to the PM tree rather than hiding everything.
 */
export type ScopeTarget = { projectId: string | null; familyIds: ReadonlySet<string> };

/**
 * Whether the current scope shows this thread's item — a decision, a review, or a row of the hierarchy.
 * The same rule for the lists and the chart, so a count on a tab always matches what the panel lists.
 */
export function showsItem(scope: PanelScope, target: ScopeTarget, threadId: string, projectId: string | null) {
  if (scope === 'all') return true;
  if (scope === 'family') return target.familyIds.has(threadId);
  return target.projectId !== null && projectId === target.projectId;
}

/**
 * The threads the hierarchy draws for this scope. A chart that leaves out the open thread says nothing
 * about where the reader is, so it shows every thread instead of a chart without that thread in it.
 */
export function scopedThreads<T extends { id: string; projectId: string }>(
  scope: PanelScope,
  target: ScopeTarget,
  threads: readonly T[],
  currentThreadId: string,
): readonly T[] {
  if (scope === 'all') return threads;
  const chosen = threads.filter((thread) => showsItem(scope, target, thread.id, thread.projectId));
  return chosen.some((thread) => thread.id === currentThreadId) ? chosen : threads;
}
