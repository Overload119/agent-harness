import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { PluginSidebarThread } from '@get-bb/plugin-sdk/app';
import { messageFlowContract } from './message-flow-model';

const fixture = (id: string, title: string, extra: Partial<PluginSidebarThread> = {}) =>
  ({
    id,
    projectId: 'project',
    displayTitle: title,
    title,
    titleFallback: title,
    status: 'idle',
    runtimeStatus: 'idle',
    isUnread: false,
    isHidden: false,
    isArchived: false,
    hasPendingInteraction: false,
    queuedWork: 'none',
    latestAttentionAt: 1,
    updatedAt: 1,
    host: { name: 'Test machine' },
    environment: null,
    archivedAt: null,
    pinnedAt: null,
    sectionId: null,
    parentThreadId: null,
    providerId: 'codex',
    href: `/threads/${id}`,
    indicator: 'none',
    activity: { workflows: 0, backgroundAgents: 0, backgroundCommands: 0, planMode: 0, goals: 0 },
    ...extra,
  }) as PluginSidebarThread;

test('the Hierarchy view lists who reports to whom, with direct, total and working counts and open decisions', async () => {
  const window = new Window();
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    Event: window.Event,
    MutationObserver: window.MutationObserver,
    getComputedStyle: window.getComputedStyle.bind(window),
    CustomEvent: window.CustomEvent,
    NodeFilter: window.NodeFilter,
    EventTarget: window.EventTarget,
    Document: window.Document,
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
  const { renderSlot } = await import('@get-bb/plugin-sdk/testing/app');
  const { waitFor } = await import('@testing-library/react');
  if (previousCleanup === undefined) delete process.env.RTL_SKIP_AUTO_CLEANUP;
  else process.env.RTL_SKIP_AUTO_CLEANUP = previousCleanup;
  const { OrgChart } = await import('./org-view');
  const running = { status: 'active', runtimeStatus: 'active' } as Partial<PluginSidebarThread>;
  // Chief of Staff → PM: Search → Coder → Helper, and an Analyst that runs; PM: Feed; a loose thread with nothing below it.
  const threads = [
    fixture('chief', 'Chief of Staff: Operations'),
    fixture('search', 'PM: Search', { parentThreadId: 'chief' }),
    fixture('coder', 'Coder', { parentThreadId: 'search' }),
    fixture('loose', 'Scratch'),
    fixture('analyst', 'Analyst', { parentThreadId: 'search', ...running }),
    fixture('helper', 'Helper', { parentThreadId: 'coder' }),
    fixture('feed', 'PM: Feed', { parentThreadId: 'chief' }),
  ];
  const openDecisions = new Map([
    ['coder', 1],
    ['search', 1],
  ]);
  const slot = renderSlot(
    { component: () => <OrgChart threads={threads} currentThreadId="helper" openDecisions={openDecisions} /> },
    {},
    {
      experimental_rpcContract: messageFlowContract,
      rpc: { messageFlow: () => ({ snapshot: null }) },
      sidebarThreads: { status: 'ready', threads },
    },
  );
  const button = (label: string) =>
    [...window.document.querySelectorAll('button')].find(
      (item) => item.textContent === label,
    ) as unknown as HTMLButtonElement;
  const rows = () =>
    [...window.document.querySelectorAll('.org-row[data-thread-id]')].map((row) => [
      row.getAttribute('data-thread-id'),
      ...[...row.querySelectorAll('.org-num')].map((cell) => cell.textContent),
      row.querySelector('.org-decisions')?.textContent ?? '',
    ]);
  try {
    await act(async () => {});
    expect(window.document.querySelector('.org-summary > span')?.textContent).toBe(
      '6 threads · 3 with reports · 1 working now',
    );
    // The message flow is still being counted: one muted line above the table.
    await waitFor(() =>
      expect(window.document.querySelector('.flow-note')?.textContent).toBe(
        'Message flow is still being counted. It appears here in a few minutes.',
      ),
    );
    // The top manager and the path down to this thread are open. Counts: direct, all below, working; then open decisions here and below.
    expect(rows()).toEqual([
      ['chief', '2', '5', '1', '2'],
      ['search', '2', '3', '1', '2'],
      ['coder', '1', '1', '0', '1'],
      ['helper', '', '', '', ''],
      ['analyst', '', '', '', ''],
      ['feed', '', '', '', ''],
    ]);
    expect(window.document.querySelector('.org-row[aria-current="true"]')?.getAttribute('data-thread-id')).toBe(
      'helper',
    );
    expect(window.document.querySelector('[data-thread-id="analyst"] .org-dot')?.getAttribute('aria-label')).toBe(
      'Working',
    );
    expect(window.document.querySelector('.org-chart > .org-note')?.textContent).toBe(
      '1 thread has no parent and no reports, so it is not listed.',
    );
    // Collapsing a manager hides its team but keeps its counts.
    await act(async () =>
      window.document.querySelector<HTMLButtonElement>('[aria-label="Collapse PM: Search"]')!.click(),
    );
    expect(rows().map((row) => row[0])).toEqual(['chief', 'search', 'feed']);
    await act(async () => button('Expand all').click());
    expect(rows()).toHaveLength(6);
    // Pressing a title and moving the pointer out of it hands the press to bb's split drag for that thread; a click still opens it.
    await act(async () => {
      window.document
        .querySelector('[data-thread-id="feed"] .org-title')!
        .dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, button: 0 }) as unknown as Event);
      window.dispatchEvent(Object.assign(new window.Event('pointermove'), { clientX: 5, clientY: 5 }) as never);
      window.dispatchEvent(new window.Event('pointerup') as never);
    });
    expect(slot.inspection.sidebarActionCalls).toEqual([{ method: 'open', threadId: 'feed' }]);
    expect(slot.inspection.navigateCalls).toEqual([]);
    await act(async () =>
      window.document.querySelector<HTMLButtonElement>('[data-thread-id="feed"] .org-title')!.click(),
    );
    expect(slot.inspection.navigateCalls).toContainEqual({ method: 'toThread', threadId: 'feed' });
  } finally {
    await act(async () => slot.lifecycle.unmount());
    await window.happyDOM.close();
    for (const key of Object.keys(globals)) {
      if (before[key]) Object.defineProperty(globalThis, key, before[key]!);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
