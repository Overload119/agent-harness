import { expect, test, spyOn } from 'bun:test';
import { Window } from 'happy-dom';
import { makeThreadResponse } from '@get-bb/plugin-sdk/testing';
import type { PluginSidebarThread } from '@get-bb/plugin-sdk/app';
import type { Question } from './questions';
import { NEW_CHILD_THREAD_EVENT } from './new-child-thread';

const question = (threadId: string, text: string, createdAt: number): Question => ({
  threadId,
  question: text,
  createdAt,
  status: 'idle',
  error: null,
  menu: {
    projectId: 'project',
    parentThreadId: null,
    parentNotifications: 'auto',
    pinnedAt: null,
    sectionId: null,
    status: 'active',
    environmentId: 'env',
  },
});

test('Questions keeps native chats separate, guards repeated creation, preserves selection on failed refresh and ignores stale responses', async () => {
  const window = new Window();
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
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
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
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
  try {
    const app = await loadPluginApp(() => import('../app'));
    const registration = app.tabs.find((tab) => tab.id === 'questions')!;
    expect(registration.availability).toBe('fixed');
    expect(registration.title).toBe('Side chats');
    let rows = [question('one', 'Why does this fail?', 1), question('two', 'Can we simplify it?', 2)];
    let failList = false;
    let finishCreate: (() => void) | undefined;
    let sequence = 7;
    const source = makeThreadResponse({ id: 'main', projectId: 'project', providerId: 'codex', environmentId: 'env' });
    const slot = renderSlot(
      registration,
      { threadId: 'main' },
      {
        rpc: {
          questions: () => {
            if (failList) throw new Error('Disconnected');
            return { items: rows, nextOffset: null };
          },
        },
        sdk: {
          threads: {
            get: async () => source,
            defaultExecutionOptions: async () => null,
            events: {
              list: async () => [
                { seq: sequence + 1, type: 'turn/completed', scope: { kind: 'turn', turnId: 'root' } },
                { seq: sequence, type: 'turn/started', data: {}, scope: { kind: 'turn', turnId: 'root' } },
              ],
            },
            spawn: async () => {
              await new Promise<void>((resolve) => {
                finishCreate = resolve;
              });
              return makeThreadResponse({ id: 'three', createdAt: 3 });
            },
            queuedMessages: { create: async () => ({}) },
          },
        },
      },
    );
    const selected = () =>
      window.document.querySelector('[data-testid="bb-thread-chat"]')?.getAttribute('data-thread-id');
    const button = (text: string) =>
      [...window.document.querySelectorAll('button')].find(
        (node) => (node.querySelector('.questions-label')?.textContent ?? node.textContent) === text,
      )!;
    const newChat = () => window.document.querySelector<HTMLButtonElement>('button[aria-label="New chat"]')!;
    // The "Side chats" heading row: the caret button with the name and count, then the small + button.
    const sideChatsHeading = () =>
      window.document.querySelector<HTMLButtonElement>(
        '.questions-panel > .questions-toolbar > .questions-section-heading',
      )!;
    const list = () => window.document.querySelector('nav.questions-list');
    try {
      await act(async () => {});
      expect(selected()).toBe('two');
      // Every chat is loaded, so the heading shows how many there are.
      expect(sideChatsHeading().textContent).toBe('Side chats2');
      expect(newChat().title).toBe('New chat');
      await act(async () => button('Why does this fail?').click());
      expect(selected()).toBe('one');
      const initialRows = rows;
      rows = [rows[1]!];
      await act(async () => window.dispatchEvent(new window.Event('focus')));
      expect(selected()).toBe('one');
      rows = initialRows;
      await act(async () => window.dispatchEvent(new window.Event('focus')));
      await act(async () => button('Send to main thread').click());
      expect(
        slot.inspection.sdkCalls.find((call) => call.method === 'threads.queuedMessages.create')?.args,
      ).toMatchObject([
        {
          threadId: 'main',
          senderThreadId: 'one',
          input: [{ type: 'text', text: 'test message text' }],
        },
      ]);
      failList = true;
      await act(async () => window.dispatchEvent(new window.Event('focus')));
      expect(selected()).toBe('one');
      expect(window.document.querySelector('[role="alert"]')?.textContent).toContain('Disconnected');
      failList = false;
      await act(async () => {
        newChat().click();
        newChat().click();
      });
      expect(
        slot.inspection.sdkCalls.filter((call) => call.method === 'threads.spawn' || call.method === 'threads.fork'),
      ).toHaveLength(0);
      expect(window.document.querySelectorAll('[aria-label="Discard unsent question"]')).toHaveLength(1);
      sequence = 19; // The main thread advances before the first send.
      const editor = window.document.querySelector('textarea')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!.call(
          editor,
          'New question',
        );
        editor.dispatchEvent(new window.Event('input', { bubbles: true }));
      });
      const send = window.document.querySelector<HTMLButtonElement>('[data-testid="bb-new-thread-composer-submit"]')!;
      await act(async () => {
        send.click();
        send.click();
      });
      const attempts = slot.inspection.sdkCalls.filter((call) => call.method === 'threads.spawn');
      expect(attempts).toHaveLength(1);
      expect(attempts[0]!.args).toMatchObject([
        {
          originKind: 'fork',
          sourceThreadId: 'main',
          lifecycleOwnerThreadId: 'main',
          visibility: 'hidden',
          sourceSeqEnd: 7,
          input: [{ type: 'text', text: 'New question' }],
        },
      ]);
      rows = [...rows, question('three', 'New question', 3)];
      await act(async () => finishCreate!());
      expect(selected()).toBe('three');
      await act(async () => button('Why does this fail?').click());
      expect(selected()).toBe('one');
      await act(async () => button('New question').click());
      expect(selected()).toBe('three');
      expect(slot.inspection.navigateCalls).toEqual([]);

      // The caret closes the list only: the open chat stays, and the choice is kept for every thread.
      expect(sideChatsHeading().getAttribute('aria-expanded')).toBe('true');
      expect(sideChatsHeading().textContent).toBe('Side chats3');
      await act(async () => sideChatsHeading().click());
      expect(sideChatsHeading().getAttribute('aria-expanded')).toBe('false');
      expect(list()).toBeNull();
      expect(selected()).toBe('three');
      expect(window.localStorage.getItem('agent-harness:side-chats-open')).toBe('false');
      // + with the list closed still opens the new draft's composer, and the heading says a draft is waiting.
      await act(async () => newChat().click());
      expect(window.document.querySelector('textarea')).not.toBeNull();
      expect(selected()).toBeUndefined();
      expect(sideChatsHeading().textContent).toBe('Side chats3 · 1 unsent');
      expect(list()).toBeNull();
      // Opening the list again shows the draft's row, where it can be discarded.
      await act(async () => sideChatsHeading().click());
      expect(window.localStorage.getItem('agent-harness:side-chats-open')).toBe('true');
      expect(list()).not.toBeNull();
      await act(async () =>
        window.document.querySelector<HTMLButtonElement>('[aria-label="Discard unsent question"]')!.click(),
      );
      expect(sideChatsHeading().textContent).toBe('Side chats3');
    } finally {
      await act(async () => slot.lifecycle.unmount());
      window.localStorage.removeItem('agent-harness:side-chats-open');
    }

    // A list closed in one thread starts closed in another, with its chat showing.
    window.localStorage.setItem('agent-harness:side-chats-open', 'false');
    const closedList = renderSlot(
      registration,
      { threadId: 'other-source' },
      {
        rpc: {
          questions: () => ({ items: [question('kept', 'Still here?', 5)], nextOffset: 30 }),
        },
      },
    );
    try {
      await act(async () => {});
      expect(list()).toBeNull();
      expect(selected()).toBe('kept');
      // More chats follow this page, so the heading shows no count.
      expect(sideChatsHeading().textContent).toBe('Side chats');
    } finally {
      await act(async () => closedList.lifecycle.unmount());
      window.localStorage.removeItem('agent-harness:side-chats-open');
    }

    // Drafts survive a storage that throws: reads fall back to none, and the panel still renders.
    const realStorage = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get: () => {
        throw new Error('storage is off');
      },
    });
    const noStorage = renderSlot(
      registration,
      { threadId: 'no-storage' },
      {
        rpc: {
          questions: () => ({ items: [question('solo', 'Only one?', 1)], nextOffset: null }),
        },
      },
    );
    try {
      await act(async () => {});
      expect(selected()).toBe('solo');
      expect(sideChatsHeading().textContent).toBe('Side chats1');
    } finally {
      await act(async () => noStorage.lifecycle.unmount());
      if (realStorage) Object.defineProperty(window, 'sessionStorage', realStorage);
    }

    let resolveOld: ((result: { items: Question[]; nextOffset: null }) => void) | undefined;
    const old = renderSlot(
      registration,
      { threadId: 'old-source' },
      {
        rpc: {
          questions: () =>
            new Promise((resolve) => {
              resolveOld = resolve;
            }),
        },
      },
    );
    await act(async () => {});
    await act(async () => old.lifecycle.unmount());
    const fresh = renderSlot(
      registration,
      { threadId: 'new-source' },
      {
        rpc: {
          questions: () => ({ items: [question('fresh', 'Fresh question?', 4)], nextOffset: null }),
        },
      },
    );
    try {
      await act(async () => {});
      await act(async () => resolveOld!({ items: [question('stale', 'Wrong question?', 9)], nextOffset: null }));
      expect(selected()).toBe('fresh');
      expect(window.document.body.textContent).not.toContain('Wrong question?');
    } finally {
      await act(async () => fresh.lifecycle.unmount());
    }

    // Rows draw bb's status glyph (spinner while working, dot when unread) instead of status text,
    // and the open chat is marked read so its dot clears.
    const live = (id: string, indicator: PluginSidebarThread['indicator'], isUnread: boolean) =>
      ({ id, isHidden: true, isUnread, indicator }) as PluginSidebarThread;
    const glyphSlot = renderSlot(
      registration,
      { threadId: 'glyph-source' },
      {
        rpc: {
          questions: () => ({
            items: [
              question('working', 'Still going?', 1),
              { ...question('done', 'Finished?', 2), status: 'active' },
              question('fresh', 'Not in live view?', 3),
            ],
            nextOffset: null,
          }),
        },
        sidebarThreads: {
          status: 'ready',
          threads: [live('working', 'runtime', false), live('done', 'unread-success', true)],
        },
        sdk: { threads: { markRead: async () => ({}) } },
      },
    );
    try {
      await act(async () => {});
      const glyph = (text: string) =>
        button(text).querySelector('[data-thread-status-glyph]')?.getAttribute('data-thread-status-glyph');
      expect(glyph('Still going?')).toBe('runtime');
      expect(glyph('Finished?')).toBe('unread-success');
      expect(glyph('Not in live view?')).toBeUndefined();
      expect(window.document.body.textContent).not.toContain('active');
      // Every chat gets bb's thread menu (with Copy link), even one missing from the sidebar's live list.
      const actions = (text: string) => window.document.querySelector(`[aria-label="Actions for chat: ${text}"]`);
      expect(actions('Still going?')).not.toBeNull();
      expect(actions('Not in live view?')).not.toBeNull();
      const markRead = () =>
        glyphSlot.inspection.sdkCalls.filter((call) => call.method === 'threads.markRead').map((call) => call.args[0]);
      expect(markRead()).toEqual([]);
      await act(async () => button('Finished?').click());
      expect(markRead()).toEqual([{ threadId: 'done' }]);
    } finally {
      await act(async () => glyphSlot.lifecycle.unmount());
    }

    // The threads below the current thread are listed above the side chats, read-only, and a row opens its thread.
    const visibleThread = (id: string, displayTitle: string, parentThreadId: string | null, extra: object = {}) =>
      ({
        id,
        displayTitle,
        parentThreadId,
        isHidden: false,
        isArchived: false,
        hasPendingInteraction: false,
        queuedWork: 'none',
        isUnread: false,
        status: 'idle',
        runtimeStatus: 'idle',
        latestAttentionAt: 1,
        updatedAt: 1,
        indicator: 'none',
        ...extra,
      }) as PluginSidebarThread;
    const belowThreads = [
      visibleThread('pm', 'PM: Search', null),
      visibleThread('coder', 'Coder: A long title for the search work', 'pm', {
        status: 'active',
        runtimeStatus: 'active',
      }),
      visibleThread('helper', 'Helper', 'coder', { hasPendingInteraction: true }),
      visibleThread('other', 'Unrelated', null),
      live('chat', 'none', false),
      { ...live('old', 'none', false), isHidden: false, isArchived: true, parentThreadId: 'pm' } as PluginSidebarThread,
    ];
    const belowSlot = renderSlot(
      registration,
      { threadId: 'pm' },
      {
        rpc: { questions: () => ({ items: [question('chat', 'A side chat?', 1)], nextOffset: null }) },
        sidebarThreads: { status: 'ready', threads: belowThreads },
      },
    );
    try {
      await act(async () => {});
      const section = () => window.document.querySelector('.threads-below');
      const rowIds = () =>
        [...window.document.querySelectorAll('.threads-below-row')].map((row) => row.getAttribute('data-thread-id'));
      const state = (id: string) =>
        window.document
          .querySelector(`.threads-below-row[data-thread-id="${id}"] .org-dot`)
          ?.getAttribute('data-state');
      const open = (id: string) =>
        window.document.querySelector<HTMLButtonElement>(
          `.threads-below-row[data-thread-id="${id}"] .threads-below-open`,
        )!;
      // Side chats and archived threads stay out; the state marks are the Hierarchy view's.
      expect(rowIds()).toEqual(['coder', 'helper']);
      expect(section()?.querySelector('.questions-section-heading')?.textContent).toBe('Child threads2 · 1 working');
      // Both heading rows are built the same: the caret button, then one small icon button.
      expect(
        [...window.document.querySelectorAll('.questions-toolbar')].map((row) =>
          [...row.children].map((child) => child.className.trim()),
        ),
      ).toEqual([
        ['questions-section-heading', 'questions-actions'],
        ['questions-section-heading', 'questions-actions'],
      ]);
      expect(section()?.getAttribute('aria-label')).toBe('Child threads of this thread');
      expect([state('coder'), state('helper')]).toEqual(['working', 'needs-you']);
      // No menu and no archive button in the section. Its only action is to start a child thread.
      expect(
        section()?.querySelector(".questions-archive, [aria-label^='Actions'], [aria-label^='Archive']") === null,
      ).toBe(true);
      const requested: unknown[] = [];
      const onRequest = (event: Event) => requested.push((event as CustomEvent).detail);
      window.addEventListener(NEW_CHILD_THREAD_EVENT, onRequest as never);
      const newChild = (id: string) => section()!.querySelector<HTMLButtonElement>(`[data-new-child="${id}"]`)!;
      // The heading's button starts a child of the thread the tab belongs to and is always shown.
      expect([newChild('pm').getAttribute('aria-label'), newChild('pm').title, newChild('pm').style.opacity]).toEqual([
        'New child thread of PM: Search',
        'New child thread of PM: Search',
        '1',
      ]);
      expect(newChild('pm').closest('.questions-section-heading') === null).toBe(true);
      await act(async () => newChild('pm').click());
      // The heading stays open: its button is beside the heading's own button, not inside it.
      expect(rowIds()).toEqual(['coder', 'helper']);
      // A row's button names its parent, is outside the row's own button, and shows on hover and on keyboard focus of the row.
      expect(newChild('helper').getAttribute('aria-label')).toBe('New child thread of Helper');
      expect(newChild('helper').closest('.threads-below-open') === null).toBe(true);
      const row = (id: string) =>
        window.document.querySelector<HTMLElement>(`.threads-below-row[data-thread-id="${id}"]`)!;
      expect(newChild('helper').style.opacity).toBe('0');
      await act(async () => {
        row('helper').dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }) as unknown as Event);
      });
      expect([newChild('helper').style.opacity, newChild('coder').style.opacity]).toEqual(['1', '0']);
      await act(async () => {
        row('helper').dispatchEvent(new window.MouseEvent('mouseout', { bubbles: true }) as unknown as Event);
      });
      expect(newChild('helper').style.opacity).toBe('0');
      await act(async () => open('coder').focus());
      expect(newChild('coder').style.opacity).toBe('1');
      await act(async () => newChild('coder').focus());
      expect(newChild('coder').style.opacity).toBe('1');
      // A click on it asks for the dialog for that row's thread and does not open the thread.
      await act(async () => newChild('coder').click());
      await act(async () => newChild('coder').blur());
      expect(newChild('coder').style.opacity).toBe('0');
      expect(requested).toEqual(['pm', 'coder']);
      expect(belowSlot.inspection.navigateCalls).toEqual([]);
      window.removeEventListener(NEW_CHILD_THREAD_EVENT, onRequest as never);
      // The full title shows on keyboard focus, only for a title that is cut off.
      await act(async () => open('helper').focus());
      expect(window.document.querySelector('[role="tooltip"]')).toBeNull();
      Object.defineProperty(open('coder').querySelector('.threads-below-title')!, 'scrollWidth', {
        configurable: true,
        value: 500,
      });
      await act(async () => open('coder').focus());
      expect(window.document.querySelector('[role="tooltip"]')?.textContent).toBe(
        'Coder: A long title for the search work',
      );
      await act(async () => open('coder').blur());
      expect(window.document.querySelector('[role="tooltip"]')).toBeNull();
      // Pressing a row and moving the pointer out of it hands the press to bb's split drag for that row's thread. It opens nothing by itself.
      // A side chat starts no drag: it is a hidden thread, and bb gives no drag for a thread its own list does not hold.
      const press = (element: Element) =>
        act(async () => {
          element.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, button: 0 }) as unknown as Event);
          window.dispatchEvent(Object.assign(new window.Event('pointermove'), { clientX: 5, clientY: 5 }) as never);
          window.dispatchEvent(new window.Event('pointerup') as never);
        });
      await press(open('helper'));
      await press(window.document.querySelector('.questions-list .questions-open')!);
      // The chevron and the + are outside the row's own button, so they start no drag.
      await press(window.document.querySelector('[aria-label="Collapse Coder: A long title for the search work"]')!);
      await press(newChild('coder'));
      expect(belowSlot.inspection.sidebarActionCalls).toEqual([{ method: 'open', threadId: 'helper' }]);
      expect(belowSlot.inspection.navigateCalls).toEqual([]);
      // A row opens its thread and leaves the selected side chat alone.
      await act(async () => open('helper').click());
      expect(belowSlot.inspection.navigateCalls).toMatchObject([{ method: 'toThread', threadId: 'helper' }]);
      expect(selected()).toBe('chat');
      // A branch closes and opens; the whole section closes, and that choice is remembered.
      await act(async () =>
        window.document
          .querySelector<HTMLButtonElement>('[aria-label="Collapse Coder: A long title for the search work"]')!
          .click(),
      );
      expect(rowIds()).toEqual(['coder']);
      await act(async () => section()!.querySelector<HTMLButtonElement>('.questions-section-heading')!.click());
      expect(rowIds()).toEqual([]);
      expect(window.localStorage.getItem('agent-harness:threads-below-open')).toBe('false');
    } finally {
      await act(async () => belowSlot.lifecycle.unmount());
    }
    const closedSlot = renderSlot(
      registration,
      { threadId: 'pm' },
      {
        rpc: { questions: () => ({ items: [], nextOffset: null }) },
        sidebarThreads: { status: 'ready', threads: belowThreads },
      },
    );
    try {
      await act(async () => {});
      expect(window.document.querySelector('.questions-section-heading')?.getAttribute('aria-expanded')).toBe('false');
      expect(window.document.querySelectorAll('.threads-below-row')).toHaveLength(0);
    } finally {
      await act(async () => closedSlot.lifecycle.unmount());
      window.localStorage.removeItem('agent-harness:threads-below-open');
    }
    // A thread with no thread below it shows the tab as before.
    const leafSlot = renderSlot(
      registration,
      { threadId: 'helper' },
      {
        rpc: { questions: () => ({ items: [], nextOffset: null }) },
        sidebarThreads: { status: 'ready', threads: belowThreads },
      },
    );
    try {
      await act(async () => {});
      expect(window.document.querySelector('.threads-below')).toBeNull();
      expect(window.document.querySelector('.questions-toolbar .questions-section-heading')?.textContent).toBe(
        'Side chats',
      );
    } finally {
      await act(async () => leafSlot.lifecycle.unmount());
    }

    const { toast } = await import('sonner');
    const success = spyOn(toast, 'success').mockReturnValue(1);
    const failure = spyOn(toast, 'error').mockReturnValue(2);
    const first = question('first', 'A long original question with multiple details\nand a second line?', 1);
    const second = question('second', 'Another chat?', 2);
    let archiveRows = [first, second];
    let finishArchive: (() => void) | undefined;
    let finishStale: (() => void) | undefined;
    let deferList = false;
    let failArchive = false;
    let archiveCalls = 0;
    const archiveSlot = renderSlot(
      registration,
      { threadId: 'archive-source' },
      {
        rpc: {
          questions: () => {
            if (deferList) {
              deferList = false;
              const snapshot = [...archiveRows];
              return new Promise((resolve) => {
                finishStale = () => resolve({ items: snapshot, nextOffset: null });
              });
            }
            return { items: archiveRows, nextOffset: null };
          },
          archiveQuestion: ({ sourceThreadId, threadId }: { sourceThreadId: string; threadId: string }) => {
            expect(sourceThreadId).toBe('archive-source');
            archiveCalls++;
            if (failArchive) throw new Error('Could not archive');
            return new Promise((resolve) => {
              finishArchive = () => {
                archiveRows = archiveRows.filter((row) => row.threadId !== threadId);
                resolve({ changed: true });
              };
            });
          },
          restoreQuestion: ({ threadId }: { threadId: string }) => {
            archiveRows = [...archiveRows, threadId === 'first' ? first : second];
            return { changed: true };
          },
        },
      },
    );
    const archiveButton = (text: string) =>
      window.document.querySelector<HTMLButtonElement>(`[aria-label="Archive chat: ${text}"]`)!;
    const undo = () => {
      const action = success.mock.calls.filter((call) => call[0] === 'Side chat archived').at(-1)?.[1]?.action as {
        onClick: () => void;
      };
      expect(action).toBeDefined();
      action.onClick();
    };
    try {
      await act(async () => {});
      expect(selected()).toBe('second');
      expect(window.document.querySelector('[role="tooltip"]')).toBeNull();
      await act(async () => button(first.question!).focus());
      expect(window.document.querySelector('[role="tooltip"]')?.textContent).toBe(first.question);
      await act(async () => button(first.question!).blur());
      // Use the sibling control to ensure an archive click never selects its row.
      const firstArchive = window.document.querySelector<HTMLButtonElement>(
        '.questions-row:last-child .questions-archive',
      )!;
      await act(async () => {
        firstArchive.click();
        firstArchive.click();
      });
      expect(archiveCalls).toBe(1);
      expect(firstArchive.disabled).toBe(true);
      expect(selected()).toBe('second');
      deferList = true;
      await act(async () => window.dispatchEvent(new window.Event('focus')));
      await act(async () => finishArchive!());
      expect(window.document.querySelectorAll('.questions-row')).toHaveLength(1);
      await act(async () => finishStale!());
      expect(window.document.querySelectorAll('.questions-row')).toHaveLength(1);
      expect(selected()).toBe('second');
      await act(async () => undo());
      expect(window.document.querySelectorAll('.questions-row')).toHaveLength(2);
      expect(selected()).toBe('second');
      await act(async () => button(first.question!).click());
      failArchive = true;
      await act(async () =>
        window.document.querySelector<HTMLButtonElement>('.questions-row:last-child .questions-archive')!.click(),
      );
      expect(selected()).toBe('first');
      expect(window.document.querySelectorAll('.questions-row')).toHaveLength(2);
      expect(failure).toHaveBeenCalledWith('Could not archive');
      failArchive = false;
      await act(async () =>
        window.document.querySelector<HTMLButtonElement>('.questions-row:last-child .questions-archive')!.click(),
      );
      await act(async () => finishArchive!());
      expect(selected()).toBe('second');
      await act(async () => archiveButton('Another chat?').click());
      await act(async () => finishArchive!());
      expect(selected()).toBeUndefined();
      expect(window.document.querySelectorAll('.questions-row')).toHaveLength(0);
      await act(async () => undo());
      expect(selected()).toBe('second');
    } finally {
      await act(async () => archiveSlot.lifecycle.unmount());
      success.mockRestore();
      failure.mockRestore();
    }
  } finally {
    await window.happyDOM.close();
    for (const [key, descriptor] of Object.entries(before)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("another view's request opens the Side chats tab of the source thread on the named chat", async () => {
  const window = new Window();
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    NodeFilter: window.NodeFilter,
    HTMLInputElement: window.HTMLInputElement,
    ResizeObserver: window.ResizeObserver,
    MutationObserver: window.MutationObserver,
    CustomEvent: window.CustomEvent,
    Event: window.Event,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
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
  const { OPEN_SIDE_CHAT_EVENT, SIDE_CHAT_REQUEST_EVENT, clearSideChatRequest } = await import('./side-chat-focus');
  // What a caller such as a search view does: a cancelable event on `window`. True when this plugin took it.
  const ask = (detail: unknown) =>
    !window.dispatchEvent(
      new window.CustomEvent(OPEN_SIDE_CHAT_EVENT, { cancelable: true, detail }) as unknown as Event,
    );
  try {
    const app = await loadPluginApp(() => import('../app'));
    clearSideChatRequest();
    // Nothing is mounted yet: nobody takes the event, so the caller opens the chat by itself.
    expect(ask(null)).toBe(false);

    const listener = renderSlot(
      app.appOverlays.find((item) => item.id === 'side-chat-requests')!,
      {},
      {},
    );
    const banner = app.composerCustomizations
      .find((item) => item.id === 'side-chat-opener')!
      .banners!.find((item) => item.id === 'side-chat-opener')!;
    // The surface of another thread does not take the request; the source thread's surface does.
    const other = renderSlot(
      { component: banner.component },
      {},
      { composer: { scope: { kind: 'thread', threadId: 'elsewhere' } }, experimental_panel: { openTab: () => true } },
    );
    const main = renderSlot(
      { component: banner.component },
      {},
      { composer: { scope: { kind: 'thread', threadId: 'main' } }, experimental_panel: { openTab: () => true } },
    );
    try {
      expect(ask(null)).toBe(true);
      expect(main.inspection.experimental_panelCalls).toHaveLength(0);
      let taken = false;
      await act(async () => {
        taken = ask({ sourceThreadId: 'main', threadId: 'one' });
      });
      expect(taken).toBe(true);
      expect(other.inspection.experimental_panelCalls).toHaveLength(0);
      expect(main.inspection.experimental_panelCalls).toEqual([
        expect.objectContaining({
          method: 'openTab',
          options: expect.objectContaining({
            tab: expect.objectContaining({ id: 'questions' }),
            target: { chatId: 'one' },
          }),
        }),
      ]);
      // The request is used once.
      await act(async () => {
        window.dispatchEvent(new window.Event(SIDE_CHAT_REQUEST_EVENT) as unknown as Event);
      });
      expect(main.inspection.experimental_panelCalls).toHaveLength(1);
    } finally {
      await act(async () => {
        main.lifecycle.unmount();
        other.lifecycle.unmount();
        listener.lifecycle.unmount();
      });
    }

    // The tab then shows that chat, not the newest one it would pick by itself.
    const rows = [question('one', 'Why does this fail?', 1), question('two', 'Can we simplify it?', 2)];
    const source = makeThreadResponse({ id: 'main', projectId: 'project', providerId: 'codex', environmentId: 'env' });
    const tab = renderSlot(
      app.tabs.find((item) => item.id === 'questions')!,
      { threadId: 'main' },
      {
        rpc: { questions: () => ({ items: rows, nextOffset: null }) },
        sdk: {
          threads: {
            get: async () => source,
            defaultExecutionOptions: async () => null,
            events: { list: async () => [] },
          },
        },
        experimental_fixedTabTarget: { tabId: 'questions', target: { chatId: 'one' } },
      },
    );
    try {
      await act(async () => {});
      expect(window.document.querySelector('[data-testid="bb-thread-chat"]')?.getAttribute('data-thread-id')).toBe(
        'one',
      );
      expect(window.document.querySelector('.questions-row[data-selected="true"] .questions-label')?.textContent).toBe(
        'Why does this fail?',
      );
    } finally {
      await act(async () => tab.lifecycle.unmount());
    }
  } finally {
    await window.happyDOM.close();
    for (const [key, descriptor] of Object.entries(before)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
