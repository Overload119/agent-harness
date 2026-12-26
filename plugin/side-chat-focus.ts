import type { JsonValue } from '@get-bb/plugin-sdk/app';

/** The side chat the Side chats tab should show. */
export type SideChatTarget = { chatId: string };

/** The fixed Side chats tab in every thread's right panel. */
export const SIDE_CHATS_TAB = {
  id: 'questions',
  context: { kind: 'thread' },
  availability: 'fixed',
  experimental_target: {
    validate: (value: JsonValue): value is SideChatTarget =>
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      typeof value.chatId === 'string' &&
      value.chatId !== '',
  },
} as const;

/**
 * Another view or plugin dispatches this on `window`, cancelable, with
 * `{ sourceThreadId, threadId }`, and then navigates to the source thread, for
 * example a search result that is a side chat. This plugin cancels the event
 * to say it took the request; it also cancels an event with no detail, which
 * asks only whether this plugin is listening.
 */
export const OPEN_SIDE_CHAT_EVENT = 'agent-harness:open-side-chat';
/** Tells mounted thread surfaces that a request is waiting. */
export const SIDE_CHAT_REQUEST_EVENT = 'agent-harness:side-chat-requested';
/** The caller may have to change threads first, so the request waits here until that thread's panel accepts it. */
const REQUEST_TTL_MS = 5_000;
let pending: { sourceThreadId: string; chatId: string; expires: number } | null = null;

/** Ask for the Side chats tab of `sourceThreadId`, on `chatId`. Whichever mounted surface shows that thread opens it. */
export function requestSideChat(sourceThreadId: string, chatId: string, now = Date.now()) {
  pending = { sourceThreadId, chatId, expires: now + REQUEST_TTL_MS };
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SIDE_CHAT_REQUEST_EVENT));
}

/** The waiting request for this thread, or null. It stays until `clearSideChatRequest`, so a declined open can be retried. */
export function pendingSideChatRequest(threadId: string | null, now = Date.now()): SideChatTarget | null {
  if (!pending) return null;
  if (now > pending.expires) {
    pending = null;
    return null;
  }
  return pending.sourceThreadId === threadId ? { chatId: pending.chatId } : null;
}

export function clearSideChatRequest() {
  pending = null;
}

/** Handles one `OPEN_SIDE_CHAT_EVENT`. A request that names no thread or chat is only the "are you listening" question. */
export function takeOpenSideChatEvent(event: Event, now = Date.now()) {
  event.preventDefault();
  const detail = (event as CustomEvent<{ sourceThreadId?: unknown; threadId?: unknown } | null>).detail;
  if (
    typeof detail?.sourceThreadId === 'string' &&
    detail.sourceThreadId &&
    typeof detail.threadId === 'string' &&
    detail.threadId
  ) {
    requestSideChat(detail.sourceThreadId, detail.threadId, now);
  }
}
