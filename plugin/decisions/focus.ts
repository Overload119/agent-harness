import type { JsonValue } from '@get-bb/plugin-sdk/app';

/** The lists the Decisions tab can show. A product review is not a decision, so it has its own list. */
export type DecisionsView = 'decisions' | 'review';
/** Which item the Decisions tab should scroll to; null opens the tab without a focus. `view` picks the list when no item is named. */
export type DecisionsTarget = { decisionId: string | null; view?: DecisionsView };

/** The fixed Decisions tab in every thread's right panel. */
export const DECISIONS_TAB = {
  id: 'decisions',
  context: { kind: 'thread' },
  availability: 'fixed',
  experimental_target: {
    validate: (value: JsonValue): value is DecisionsTarget =>
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      (value.decisionId === null || typeof value.decisionId === 'string') &&
      (value.view === undefined || value.view === 'decisions' || value.view === 'review'),
  },
} as const;

export const DECISIONS_OPEN_EVENT = 'agent-harness:open-decisions';
/** A sidebar click may have to change threads first, so the request waits here until that thread's panel accepts it. */
const REQUEST_TTL_MS = 5_000;
let pending: { threadId: string; decisionId: string | null; view?: DecisionsView; expires: number } | null = null;

/** Ask for the Decisions tab of `threadId`. Whichever mounted surface shows that thread opens it. */
export function requestDecisionsTab(
  threadId: string,
  decisionId: string | null,
  view?: DecisionsView,
  now = Date.now(),
) {
  pending = { threadId, decisionId, ...(view ? { view } : {}), expires: now + REQUEST_TTL_MS };
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(DECISIONS_OPEN_EVENT));
}

/** The waiting request for this thread, or null. It stays until `clearDecisionsRequest`, so a declined open can be retried. */
export function pendingDecisionsRequest(threadId: string | null, now = Date.now()): DecisionsTarget | null {
  if (!pending) return null;
  if (now > pending.expires) {
    pending = null;
    return null;
  }
  return pending.threadId === threadId
    ? { decisionId: pending.decisionId, ...(pending.view ? { view: pending.view } : {}) }
    : null;
}

export function clearDecisionsRequest() {
  pending = null;
}
