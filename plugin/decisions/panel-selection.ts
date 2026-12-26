import { readStored, writeStored } from '../browser-store';

export type PanelView = 'decisions' | 'review' | 'org' | 'points';
/**
 * What the lists and the hierarchy show: the project of the open thread, its PM tree, or every thread.
 * The project comes first because it is what a reader on this thread is working on; the PM tree is the
 * wider set the panel used to open on, and All is everything on this machine.
 */
export type PanelScope = 'project' | 'family' | 'all';

const KEY = 'agent-harness:decisions-selection';
const VIEWS: readonly PanelView[] = ['decisions', 'review', 'org', 'points'];
const SCOPES: readonly PanelScope[] = ['project', 'family', 'all'];
const THREADS_KEPT = 100;

type Selection = {
  view: PanelView;
  /** The scope each thread last chose. A thread that chose nothing is not in it. */
  threadScopes: Record<string, PanelScope>;
  /**
   * True while this window's stored selection came from a build whose only choices were the PM tree and All.
   * Such a build wrote only the threads that chose All (`threadsShowingAll`), so every other thread was on
   * the PM tree; those threads keep it instead of moving to the new default when they are next opened.
   */
  legacyFamilies: boolean;
};

const stored = () =>
  readStored<{ view?: unknown; threadsShowingAll?: unknown; threadScopes?: unknown; legacyFamilies?: unknown } | null>(
    'session',
    KEY,
    null,
  );

function selection(): Selection {
  const saved = stored();
  const object = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : null;
  const threadScopes: Record<string, PanelScope> = {};
  const scopes = object?.threadScopes;
  if (scopes && typeof scopes === 'object' && !Array.isArray(scopes))
    for (const [id, value] of Object.entries(scopes)) {
      const scope = SCOPES.find((scope) => scope === value);
      if (scope) threadScopes[id] = scope;
    }
  // A scope file written by the older build kept only the threads that chose All; the rest were on the PM tree.
  const showingAll = Array.isArray(object?.threadsShowingAll)
    ? object.threadsShowingAll.filter((id): id is string => typeof id === 'string')
    : null;
  for (const id of showingAll ?? []) threadScopes[id] ??= 'all';
  return {
    view: VIEWS.find((view) => view === object?.view) ?? 'decisions',
    threadScopes,
    legacyFamilies: object?.legacyFamilies === true || (showingAll !== null && scopes === undefined),
  };
}

export const rememberedView = (): PanelView => selection().view;

export const rememberedScope = (threadId: string): PanelScope => {
  const current = selection();
  return current.threadScopes[threadId] ?? (current.legacyFamilies ? 'family' : 'project');
};

export function rememberView(view: PanelView) {
  writeStored('session', KEY, { ...selection(), view });
}

export function rememberScope(threadId: string, scope: PanelScope) {
  const current = selection();
  // The thread just chosen goes last, so the cap drops the thread that chose least recently.
  const entries = Object.entries(current.threadScopes).filter(([id]) => id !== threadId);
  entries.push([threadId, scope]);
  writeStored('session', KEY, {
    ...current,
    threadScopes: Object.fromEntries(entries.slice(-THREADS_KEPT)),
  });
}
