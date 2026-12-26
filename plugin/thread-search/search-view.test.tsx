import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { PluginSidebarThread } from '@get-bb/plugin-sdk/app';

const NOW = Date.now();
const HOUR = 3_600_000;

const live = (id: string, title: string, latestAttentionAt: number, extra: Partial<PluginSidebarThread> = {}) =>
  ({
    id,
    displayTitle: title,
    projectId: 'project',
    isArchived: false,
    isHidden: false,
    originPluginId: null,
    parentThreadId: null,
    latestAttentionAt,
    indicator: 'none',
    host: { name: 'laptop' },
    ...extra,
  }) as unknown as PluginSidebarThread;

const result = (threadId: string, title: string, extra: Record<string, unknown> = {}) => ({
  threadId,
  title,
  snippet: '',
  projectId: 'project',
  archived: false,
  lastActiveAt: NOW - HOUR,
  sideChat: false,
  parent: null,
  score: 1,
  ...extra,
});

test('Cmd+Shift+K dialog: recent threads before typing, search with a rerank fallback, and side chats open beside their parent', async () => {
  const window = new Window({ url: 'https://bb.test/projects/project/threads/main' });
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    localStorage: window.localStorage,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    NodeFilter: window.NodeFilter,
    EventTarget: window.EventTarget,
    Document: window.Document,
    HTMLInputElement: window.HTMLInputElement,
    ResizeObserver: window.ResizeObserver,
    MutationObserver: window.MutationObserver,
    CustomEvent: window.CustomEvent,
    Event: window.Event,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    },
    cancelAnimationFrame: () => {},
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const before = Object.fromEntries(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const { act } = await import('react');
  const previousCleanup = process.env.RTL_SKIP_AUTO_CLEANUP;
  process.env.RTL_SKIP_AUTO_CLEANUP = 'true';
  const { loadPluginApp, renderSlot } = await import('@get-bb/plugin-sdk/testing/app');
  if (previousCleanup === undefined) delete process.env.RTL_SKIP_AUTO_CLEANUP;
  else process.env.RTL_SKIP_AUTO_CLEANUP = previousCleanup;
  const { fireEvent } = await import('@testing-library/react');
  const { requestThreadSearch, statusText } = await import('./search-view');
  const { pendingSideChatRequest, clearSideChatRequest } = await import('../side-chat-focus');
  const wait = (ms: number) =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
    });
  try {
    // The status line names the order on screen and why a rerank did not happen.
    expect(statusText({ kind: 'idle' }, false, false, true)).toBe(
      'Threads you messaged most recently · type to search',
    );
    expect(statusText({ kind: 'ranked' }, true, false, true)).toBe(
      'BM25 order · titles, first prompts and side chat questions, last 30 days, active threads only',
    );
    expect(statusText({ kind: 'reranked', model: 'd3:4b', ms: 340 }, true, false, true)).toBe(
      'Reranked by d3:4b in 340 ms',
    );
    expect(statusText({ kind: 'unavailable', reason: 'Ollama did not answer within 3 s' }, true, true, true)).toBe(
      'BM25 order · rerank unavailable: Ollama did not answer within 3 s',
    );
    const app = await loadPluginApp(() => import('../../app'));
    const overlay = app.appOverlays.find((item) => item.id === 'thread-search')!;
    const searches: unknown[] = [];
    const slot = renderSlot(
      overlay,
      {},
      {
        sdk: { projects: { list: async () => [{ id: 'project', name: 'web-app' }] } } as never,
        settings: { searchRerank: true, searchRerankModel: 'd3:4b', sideChats: true },
        sidebarThreads: {
          status: 'ready',
          threads: [
            live('never-new', 'Release notes', NOW - HOUR),
            live('messaged-old', 'PM: Search', NOW - 9 * HOUR),
            live('never-old', 'Old idea', NOW - 20 * HOUR),
            live('messaged-new', 'Fix login redirect loop', NOW - 30 * HOUR),
            live('worker', 'Plugin worker', NOW, { isHidden: true }),
            live('scheduled', 'Nightly check', NOW, { originPluginId: 'automations' }),
            live('parent', 'Deploy checklist', NOW - 2 * HOUR),
          ],
        },
        rpc: {
          threadSearchUserMessageTimes: () => ({ 'messaged-old': NOW - 3 * HOUR, 'messaged-new': NOW - 2 * HOUR }),
          threadSearchWarm: () => ({ status: 'unavailable', reason: 'Ollama did not answer within 30 s' }),
          threadSearch: (input: unknown) => {
            searches.push(input);
            return {
              rerank: true,
              indexed: 4,
              ready: true,
              error: null,
              results: [
                result('messaged-new', 'Fix login redirect loop', { snippet: 'Users get stuck after sign in' }),
                result('chat', 'Why does the canary need approval?', {
                  sideChat: true,
                  snippet: '',
                  parent: { threadId: 'parent', title: 'Deploy checklist' },
                }),
              ],
            };
          },
          threadSearchRerank: () => ({
            threadIds: ['messaged-new', 'chat'],
            status: 'unavailable',
            ms: 3000,
            model: 'd3:4b',
            reason: 'Ollama did not answer within 3 s',
          }),
        },
      },
    );
    const titles = () => [...window.document.querySelectorAll('.ah-search-title-text')].map((node) => node.textContent);
    const status = () => window.document.querySelector('.ah-search-status')?.textContent;
    try {
      await act(async () => {
        requestThreadSearch();
      });
      await wait(10);
      // Threads the user messaged, newest message first, then the rest by latest attention. Workers and automation runs are left out.
      expect(titles()).toEqual([
        'Fix login redirect loop',
        'PM: Search',
        'Release notes',
        'Deploy checklist',
        'Old idea',
      ]);
      expect(window.document.querySelector('[data-thread-id="messaged-old"] [data-role="pm"]')).not.toBeNull();
      expect(window.document.querySelector('[data-thread-id="messaged-new"] .ah-search-row-meta')?.textContent).toBe(
        'laptop · web-app · messaged 2h ago',
      );
      expect(status()).toBe('Threads you messaged most recently · type to search');
      expect(slot.inspection.rpcCalls.map((call) => call.method)).toContain('threadSearchWarm');

      const input = window.document.querySelector<HTMLInputElement>('.ah-search-input')!;
      await act(async () => {
        fireEvent.change(input as unknown as Element, { target: { value: 'login redirct' } });
      });
      await wait(200);
      expect(searches).toEqual([{ query: 'login redirct', includeArchived: false }]);
      expect(titles()).toEqual(['Fix login redirect loop', 'Why does the canary need approval?']);
      expect(window.document.querySelector('[data-thread-id="chat"] [data-role="side-chat"]')).not.toBeNull();
      expect(window.document.querySelector('[data-thread-id="chat"] .ah-search-row-parent')?.textContent).toBe(
        '↳ Side chat of Deploy checklist',
      );
      // The rerank runs after typing stops. Ollama did not answer, so the BM25 order stays and the status line says why.
      await wait(400);
      expect(status()).toBe('BM25 order · rerank unavailable: Ollama did not answer within 3 s');
      expect(titles()).toEqual(['Fix login redirect loop', 'Why does the canary need approval?']);

      // ↓ then Enter on a side chat opens its parent with the Side chats tab on that chat.
      await act(async () => {
        fireEvent.keyDown(input as unknown as Element, { key: 'ArrowDown' });
      });
      expect(window.document.querySelector('.ah-search-hint')?.textContent).toContain('Enter open beside its parent');
      await act(async () => {
        fireEvent.keyDown(input as unknown as Element, { key: 'Enter' });
      });
      expect(slot.inspection.navigateCalls.at(-1)).toEqual({
        method: 'toThread',
        threadId: 'parent',
        options: undefined,
      });
      expect(pendingSideChatRequest('parent')).toEqual({ chatId: 'chat' });
      clearSideChatRequest();
      expect(window.document.querySelector('.ah-search-dialog')).toBeNull();

      // Cmd+Enter opens the side chat itself in a split.
      await act(async () => {
        requestThreadSearch();
      });
      const again = window.document.querySelector<HTMLInputElement>('.ah-search-input')!;
      await act(async () => {
        fireEvent.change(again as unknown as Element, { target: { value: 'canary' } });
      });
      await wait(200);
      await act(async () => {
        fireEvent.keyDown(again as unknown as Element, { key: 'ArrowDown' });
      });
      await act(async () => {
        fireEvent.keyDown(again as unknown as Element, { key: 'Enter', metaKey: true });
      });
      expect(slot.inspection.navigateCalls.at(-1)).toEqual({
        method: 'toThread',
        threadId: 'chat',
        options: { split: true },
      });
      expect(pendingSideChatRequest('parent')).toBeNull();

      // Cmd-click on a thread row opens it in a split.
      await act(async () => {
        requestThreadSearch();
      });
      await wait(10);
      await act(async () => {
        fireEvent.click(window.document.querySelector('[data-thread-id="never-new"]') as unknown as Element, {
          metaKey: true,
        });
      });
      expect(slot.inspection.navigateCalls.at(-1)).toEqual({
        method: 'toThread',
        threadId: 'never-new',
        options: { split: true },
      });
    } finally {
      await act(async () => slot.lifecycle.unmount());
    }
    // The test loader does not capture palette commands, so the app's setup runs once more against a recorder.
    const definition = (await import('../../app')).default as unknown as { setup: (app: unknown) => void };
    const commands: { id: string; defaultShortcut?: unknown }[] = [];
    const noop: unknown = new Proxy(() => noop, {
      get: (_, key) => (key === 'register' ? undefined : noop),
      apply: () => noop,
    });
    definition.setup(
      new Proxy(
        {},
        {
          get: (_, key) =>
            key === 'commands' ? { register: (command: { id: string }) => commands.push(command) } : noop,
        },
      ),
    );
    const shortcuts = Object.fromEntries(commands.map((command) => [command.id, command.defaultShortcut]));
    expect(shortcuts['thread-search']).toEqual({ key: 'k', mod: true, shift: true });
    expect(shortcuts['message-navigator']).toEqual({ key: 'u', mod: true, shift: true });
    expect(shortcuts['locate-thread']).toEqual({ key: 'l', mod: true, shift: true });
  } finally {
    await window.happyDOM.close();
    for (const [key, descriptor] of Object.entries(before)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
