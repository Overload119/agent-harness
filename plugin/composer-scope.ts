import type { PluginComposerScope } from '@get-bb/plugin-sdk/app';

/**
 * The thread a composer works for, or null when it works for none.
 *
 * A follow-up composer can send one message to several threads at once, and the
 * root compose screen has no thread at all; neither can open a child thread or
 * a thread's side panel, so the callers that do that pass this on as "no thread".
 */
export function composerThreadId(scope: PluginComposerScope): string | null {
  return scope.kind === 'thread' || scope.kind === 'queued-message' ? scope.threadId : null;
}
