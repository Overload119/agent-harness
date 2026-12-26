import { readStored, writeStored } from '../browser-store';

export type PanelView = 'decisions' | 'review' | 'org' | 'points';
export type PanelScope = 'family' | 'all';

const KEY = 'agent-harness:decisions-selection';
const VIEWS: readonly PanelView[] = ['decisions', 'review', 'org', 'points'];
const THREADS_KEPT = 100;

type Selection = { view: PanelView; threadsShowingAll: string[] };

function selection(): Selection {
  const stored = readStored<{ view?: unknown; threadsShowingAll?: unknown } | null>('session', KEY, null);
  return {
    view: VIEWS.find((view) => view === stored?.view) ?? 'decisions',
    threadsShowingAll: Array.isArray(stored?.threadsShowingAll)
      ? stored.threadsShowingAll.filter((id) => typeof id === 'string')
      : [],
  };
}

export const rememberedView = (): PanelView => selection().view;

export const rememberedScope = (threadId: string): PanelScope =>
  selection().threadsShowingAll.includes(threadId) ? 'all' : 'family';

export function rememberView(view: PanelView) {
  writeStored('session', KEY, { ...selection(), view });
}

export function rememberScope(threadId: string, scope: PanelScope) {
  const current = selection();
  const others = current.threadsShowingAll.filter((id) => id !== threadId);
  writeStored('session', KEY, {
    ...current,
    threadsShowingAll: (scope === 'all' ? [...others, threadId] : others).slice(-THREADS_KEPT),
  });
}
