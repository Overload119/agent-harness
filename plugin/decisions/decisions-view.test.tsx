import { expect, setSystemTime, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { PluginSidebarThread } from '@get-bb/plugin-sdk/app';
import { decisionsContract, proofFileUrl, type ListedDecision } from './contract';
import { localDay } from './points';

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
// Chief of Staff → PM: Search → Coder; "loose" has no PM above it.
const threads = [
  fixture('chief', 'Chief of Staff: Operations'),
  fixture('search', 'PM: Search', { parentThreadId: 'chief' }),
  fixture('coder', 'Coder', { parentThreadId: 'search' }),
  fixture('loose', 'Scratch'),
];
// A second project of its own, with one PM family in it, so a scope can be told apart from the PM tree.
const otherProject = [
  fixture('feedpm', 'PM: Feed', { parentThreadId: 'chief', projectId: 'project_feed' }),
  fixture('feedworker', 'Fix feed ranking', { parentThreadId: 'feedpm', projectId: 'project_feed' }),
];
const projects = [
  {
    id: 'project',
    name: 'Agent Harness',
    isPersonal: false,
    href: '/projects/project',
    settingsHref: '/projects/project/settings',
  },
  {
    id: 'project_feed',
    name: 'Feed App',
    isPersonal: false,
    href: '/projects/project_feed',
    settingsHref: '/projects/project_feed/settings',
  },
];
const decision = (
  id: string,
  threadId: string,
  question: string,
  extra: Partial<ListedDecision> = {},
): ListedDecision => ({
  id,
  threadId,
  question,
  context: null,
  options: [],
  recommendation: null,
  blocking: false,
  points: 50,
  status: 'open',
  answer: null,
  decidedBy: null,
  delivered: null,
  createdAt: Date.now() - 3 * 3_600_000,
  decidedAt: null,
  brief: null,
  briefAt: null,
  briefPages: [],
  contextRequestedAt: null,
  discussionThreadId: null,
  review: null,
  goalOverride: null,
  mocks: [],
  earlier: [],
  earlierDecisions: [],
  goal: null,
  hostId: null,
  hostName: null,
  threadArchived: false,
  projectId: threads.find((thread) => thread.id === threadId)?.projectId ?? null,
  threadTitle: threads.find((thread) => thread.id === threadId)?.displayTitle ?? null,
  pmThreadIds: threadId === 'loose' ? [] : ['search', 'chief'],
  pmTitle: threadId === 'loose' ? null : 'PM: Search',
  ...extra,
});
const sample = () => [
  decision('dec_ship', 'coder', 'Ship the new ranking to everyone?', {
    blocking: true,
    context: 'Offline eval is +4%.',
    recommendation: 'A/B test first: one day of data',
    options: [
      { label: 'Ship now', detail: 'Skips the A/B test' },
      { label: 'A/B test first', detail: null },
    ],
  }),
  decision('dec_index', 'search', 'Which index should we keep?', { createdAt: Date.now() - 9 * 3_600_000 }),
  decision('dec_repo', 'loose', 'Rename the repo?'),
  decision('dec_old', 'search', 'Use the old ranker as a fallback?', {
    status: 'decided',
    answer: 'Yes, for one release',
    decidedBy: 'user',
    delivered: true,
    decidedAt: Date.now() - 60_000,
  }),
];

async function withDom(
  run: (tools: {
    window: Window;
    act: typeof import('react').act;
    waitFor: typeof import('@testing-library/react').waitFor;
    fireEvent: typeof import('@testing-library/react').fireEvent;
    renderSlot: typeof import('@get-bb/plugin-sdk/testing/app').renderSlot;
    app: Awaited<ReturnType<typeof import('@get-bb/plugin-sdk/testing/app').loadPluginApp>>;
  }) => Promise<void>,
) {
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
  const { loadPluginApp, renderSlot } = await import('@get-bb/plugin-sdk/testing/app');
  const { waitFor, fireEvent } = await import('@testing-library/react');
  if (previousCleanup === undefined) delete process.env.RTL_SKIP_AUTO_CLEANUP;
  else process.env.RTL_SKIP_AUTO_CLEANUP = previousCleanup;
  try {
    window.document.body.innerHTML = '<div data-sidebar-visibility-group="machine:test"></div>';
    await run({ window, act, waitFor, fireEvent, renderSlot, app: await loadPluginApp(() => import('../../app')) });
  } finally {
    await window.happyDOM.close();
    for (const key of Object.keys(globals)) {
      if (before[key]) Object.defineProperty(globalThis, key, before[key]!);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

test("the Decisions tab shows the PM family's decisions and sends the chosen answer to the asking thread", async () => {
  await withDom(async ({ window, act, waitFor, fireEvent, renderSlot, app }) => {
    let list = sample();
    const writes: unknown[] = [];
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'coder', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc: {
          decisions: () => list,
          decideDecision: (input: { id: string; answer: string }) => {
            writes.push(['decide', input]);
            list = list.map((item) =>
              item.id === input.id
                ? {
                    ...item,
                    status: 'decided' as const,
                    answer: input.answer,
                    decidedBy: 'user' as const,
                    delivered: true,
                    decidedAt: Date.now(),
                  }
                : item,
            );
            return list.find((item) => item.id === input.id)!;
          },
          withdrawDecision: (input: { id: string }) => {
            writes.push(['withdraw', input]);
            list = list.filter((item) => item.id !== input.id);
            return { withdrawn: true };
          },
        },
        sidebarThreads: { status: 'ready', threads },
        experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId: 'dec_ship' } },
      },
    );
    const cards = () =>
      [...window.document.querySelectorAll('.decision-card')].map((card) => card.getAttribute('data-decision-id'));
    const button = (label: string) =>
      [...window.document.querySelectorAll('button')].find(
        (item) => item.textContent === label,
      ) as unknown as HTMLButtonElement;
    try {
      await act(async () => {});
      // Opened on a worker, the tab shows its own project first: every item in it, from every PM family.
      // Each test thread is in one project, and no project list is passed, so the tab has no name to show.
      await waitFor(() => expect(cards()).toEqual(['dec_ship', 'dec_index', 'dec_repo']));
      expect(
        [...window.document.querySelectorAll('[role="tab"]')].map((tab) => [
          tab.textContent,
          tab.getAttribute('aria-selected'),
        ]),
      ).toEqual([
        ['This project 3', 'true'],
        ['PM: Search 2', 'false'],
        ['All 3', 'false'],
      ]);
      // One click puts the PM tree back: the worker's own family, blocking first, and nothing from outside it.
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]!.click());
      await waitFor(() => expect(cards()).toEqual(['dec_ship', 'dec_index']));
      const card = window.document.querySelector('[data-decision-id="dec_ship"]')!;
      expect(card.hasAttribute('data-focused')).toBe(true);
      // Inside its own PM family the PM's name is not repeated on each card.
      expect(card.querySelector('.decision-meta')?.textContent).toBe('BlockingCoder →3h 00m50 pts');
      expect(card.querySelector('.decision-recommendation')?.textContent).toBe(
        'Recommended A/B test first: one day of data',
      );
      const send = card.querySelector<HTMLButtonElement>('.decision-send')!;
      expect(send.disabled).toBe(true);
      const options = [...card.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
      expect(options.map((option) => option.textContent)).toEqual(['Ship nowSkips the A/B test', 'A/B test first']);
      await act(async () => options[1]!.click());
      expect(options[1]!.getAttribute('aria-checked')).toBe('true');
      await act(async () => {
        fireEvent.change(card.querySelector('textarea')!, { target: { value: ' one day only ' } });
      });
      await act(async () => send.click());
      expect(writes).toEqual([
        [
          'decide',
          { id: 'dec_ship', answer: 'A/B test first\n\nComment: one day only', decidedBy: 'user', notify: true },
        ],
      ]);
      await slot.behavior.experimental_invalidateRpc(['decisions']);
      await waitFor(() => expect(cards()).toEqual(['dec_index']));
      // The asker link opens the thread that asked.
      await act(async () =>
        window.document.querySelector<HTMLButtonElement>('[data-decision-id="dec_index"] .decision-asker')!.click(),
      );
      expect(slot.inspection.navigateCalls).toContainEqual({ method: 'toThread', threadId: 'search' });
      // A decision without options takes a typed answer. Dismiss needs a second click and sends nothing.
      await act(async () => button('Dismiss').click());
      expect(writes).toHaveLength(1);
      await act(async () => button('Confirm dismiss').click());
      expect(writes.at(-1)).toEqual(['withdraw', { id: 'dec_index' }]);
      await slot.behavior.experimental_invalidateRpc(['decisions']);
      await waitFor(() =>
        expect(window.document.querySelector('.decisions-empty')?.textContent).toBe(
          'No open decisions here. Show all (1) →',
        ),
      );
      await act(async () => button('Show all (1) →').click());
      expect(cards()).toEqual(['dec_repo']);
      // Decided items stay in a collapsed log.
      const toggle = window.document.querySelector<HTMLButtonElement>('.decisions-decided-toggle')!;
      expect(toggle.textContent).toBe('Decided 2');
      await act(async () => toggle.click());
      expect([...window.document.querySelectorAll('.decision-answer')].map((item) => item.textContent)).toEqual([
        'A/B test first\n\nComment: one day only',
        'Yes, for one release',
      ]);
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test('the Hierarchy view lists who reports to whom, with direct, total and working counts', async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    const running = { status: 'active', runtimeStatus: 'active' } as Partial<PluginSidebarThread>;
    const org = [
      ...threads,
      fixture('analyst', 'Analyst', { parentThreadId: 'search', ...running }),
      fixture('helper', 'Helper', { parentThreadId: 'coder' }),
      fixture('feed', 'PM: Feed', { parentThreadId: 'chief' }),
    ];
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'helper', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc: { decisions: () => sample() },
        sidebarThreads: { status: 'ready', threads: org },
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
      await waitFor(() => expect(window.document.querySelector('.decision-card')).not.toBeNull());
      await act(async () => button('Hierarchy').click());
      expect(window.document.querySelector('.decision-card')).toBeNull();
      expect(window.document.querySelector('.org-summary > span')?.textContent).toBe(
        '6 threads · 3 with reports · 1 working now',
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
      expect(window.document.querySelector('.org-chart .org-note')?.textContent).toBe(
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
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('.decisions-view button')[0]!.click());
      expect(window.document.querySelector('.org-chart')).toBeNull();
      expect(
        [...window.document.querySelectorAll('.decisions-view button')].map((item) => [
          item.textContent,
          item.getAttribute('aria-pressed'),
        ]),
      ).toEqual([
        ['Decisions 3', 'true'],
        ['Product Review 0', 'false'],
        ['Hierarchy', 'false'],
        ['Points', 'false'],
      ]);
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test("the list opens on the open thread's project and names it, and an item from another project opens All", async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    const list = [
      ...sample(),
      decision('dec_feed00', 'feedworker', 'Ship the new feed ranking?', {
        projectId: 'project_feed',
        pmThreadIds: ['feedpm'],
        pmTitle: 'PM: Feed',
      }),
    ];
    const mount = (decisionId?: string) =>
      renderSlot(
        app.tabs.find((tab) => tab.id === 'decisions')!,
        { threadId: 'coder', environment: null },
        {
          experimental_rpcContract: decisionsContract,
          rpc: { decisions: () => list },
          sidebarThreads: { status: 'ready', threads: [...threads, ...otherProject], projects },
          ...(decisionId ? { experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId } } } : {}),
        },
      );
    const cards = () =>
      [...window.document.querySelectorAll('.decision-card')].map((card) => card.getAttribute('data-decision-id'));
    const tabs = () =>
      [...window.document.querySelectorAll('[role="tab"]')].map((tab) => [
        tab.textContent,
        tab.getAttribute('aria-selected'),
        tab.getAttribute('title'),
      ]);
    let slot = mount();
    try {
      await act(async () => {});
      // The project comes first and carries its own name and count; the other project's item is not in it.
      await waitFor(() => expect(cards()).toEqual(['dec_ship', 'dec_index', 'dec_repo']));
      expect(tabs()).toEqual([
        ['Agent Harness 3', 'true', 'Decisions asked by threads in Agent Harness'],
        ['PM: Search 2', 'false', 'Decisions asked by PM: Search and the threads below it'],
        ['All 4', 'false', 'Open decisions from every thread'],
      ]);
      // The PM tree tab is the list it was before the project scope existed.
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]!.click());
      expect(cards()).toEqual(['dec_ship', 'dec_index']);
      // All is every project, which is the only place the other project's item shows.
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[2]!.click());
      expect(cards()).toEqual(['dec_ship', 'dec_index', 'dec_feed00', 'dec_repo']);
    } finally {
      slot.lifecycle.unmount();
    }
    // A focused item from another project opens the scope that shows it, as one from another family does.
    slot = mount('dec_feed00');
    try {
      await act(async () => {});
      await waitFor(() =>
        expect(window.document.querySelector('[data-decision-id="dec_feed00"]')?.hasAttribute('data-focused')).toBe(
          true,
        ),
      );
      expect(tabs()[2]).toEqual(['All 4', 'true', 'Open decisions from every thread']);
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test('the Hierarchy draws the open project alone, every thread in All, and every thread when the reader is not in the scope', async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    const all = [...threads, ...otherProject];
    const mount = (threadId: string) =>
      renderSlot(
        app.tabs.find((tab) => tab.id === 'decisions')!,
        { threadId, environment: null },
        {
          experimental_rpcContract: decisionsContract,
          rpc: { decisions: () => [] },
          sidebarThreads: { status: 'ready', threads: all, projects },
        },
      );
    const rows = () =>
      [...window.document.querySelectorAll('.org-row[data-thread-id]')].map((row) =>
        row.getAttribute('data-thread-id'),
      );
    const button = (label: string) =>
      [...window.document.querySelectorAll('button')].find((item) => item.textContent === label) as unknown as
        HTMLButtonElement | undefined;
    const tabs = () =>
      [...window.document.querySelectorAll('[role="tab"]')].map((tab) => [
        tab.textContent,
        tab.getAttribute('aria-selected'),
        tab.getAttribute('title'),
      ]);
    const hierarchy = async () => {
      await act(async () => {});
      await act(async () => button('Hierarchy')!.click());
    };
    // The open thread's project only: the other project's PM and its worker are not in the chart.
    let slot = mount('coder');
    try {
      await hierarchy();
      await waitFor(() => expect(window.document.querySelector('.org-chart')).not.toBeNull());
      expect(rows()).toEqual(['chief', 'search', 'coder']);
      expect(window.document.querySelector('.org-summary > span')?.textContent).toBe(
        '3 threads · 2 with reports · 0 working now',
      );
      // The hierarchy carries the same three tabs and the same saved choice; each counts the threads it draws.
      expect(tabs()).toEqual([
        ['Agent Harness 3', 'true', 'Threads in Agent Harness'],
        ['PM: Search 2', 'false', 'PM: Search and the threads below it'],
        ['All 5', 'false', 'Every thread, in every project'],
      ]);
      // Changing the scope here changes the chart, so the choice is not one the reader has to go and make elsewhere.
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[2]!.click());
      expect(rows()).toEqual(['chief', 'feedpm', 'search', 'coder']);
      expect(tabs()[2]?.[1]).toBe('true');
    } finally {
      slot.lifecycle.unmount();
    }
    // All draws every project.
    slot = mount('coder');
    try {
      await act(async () => {});
      // The panel remembered the Hierarchy view, so it opens on the list, where the scope is chosen.
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('.decisions-view button')[0]!.click());
      await waitFor(() => expect(window.document.querySelector('[role="tab"]')).not.toBeNull());
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[2]!.click());
      await act(async () => button('Hierarchy')!.click());
      await waitFor(() => expect(window.document.querySelector('.org-chart')).not.toBeNull());
      // Every project: the other project's PM is here, and its worker waits under it like any collapsed team.
      expect(rows()).toEqual(['chief', 'feedpm', 'search', 'coder']);
    } finally {
      slot.lifecycle.unmount();
    }
    // A reader on a thread no list has (an archived one, say) gets the whole chart instead of a chart without them.
    slot = mount('archived-thread');
    try {
      await hierarchy();
      await waitFor(() => expect(window.document.querySelector('.org-chart')).not.toBeNull());
      // Every thread, not the empty set the reader's unknown project would give: the whole tree is drawn.
      expect(rows()).toEqual(['chief', 'feedpm', 'search']);
      expect(window.document.querySelector('.org-summary > span')?.textContent).toBe(
        '5 threads · 3 with reports · 0 working now',
      );
      // And the chart says so in one line, so the fallback does not read as a bug.
      expect(window.document.querySelector('.decisions-scroll > .org-note')?.textContent).toBe(
        'Showing every thread: this thread is outside the filter.',
      );
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test("More context asks the asking thread, the brief opens on the decision's own page, and a side chat opens below it", async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    let list = sample();
    const writes: unknown[] = [];
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'search', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc: {
          decisions: () => list,
          requestDecisionContext: (input: { id: string }) => {
            writes.push(['context', input]);
            list = list.map((item) =>
              item.id === input.id ? { ...item, contextRequestedAt: Date.now() - 2 * 60_000 } : item,
            );
            return list.find((item) => item.id === input.id)!;
          },
          discussDecision: (input: { id: string }) => {
            writes.push(['discuss', input]);
            list = list.map((item) => (item.id === input.id ? { ...item, discussionThreadId: 'chat-1' } : item));
            return { threadId: 'chat-1' };
          },
          decideDecision: (input: { id: string; answer: string }) => {
            writes.push(['decide', input]);
            list = list.map((item) =>
              item.id === input.id
                ? { ...item, status: 'decided' as const, answer: input.answer, decidedAt: Date.now() }
                : item,
            );
            return list.find((item) => item.id === input.id)!;
          },
        },
        sidebarThreads: { status: 'ready', threads },
      },
    );
    const card = (id: string) => window.document.querySelector(`[data-decision-id="${id}"]`)!;
    const refresh = async () => {
      await slot.behavior.experimental_invalidateRpc(['decisions']);
      await act(async () => {});
    };
    try {
      await act(async () => {});
      // This test is about the card's own tools, so it reads one PM family; the scopes have their own test.
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]!.click());
      await waitFor(() => expect(window.document.querySelectorAll('.decision-card')).toHaveLength(2));
      // Without a brief the card offers one click to ask for it, and a side chat.
      expect([...card('dec_index').querySelectorAll('.decision-help > *')].map((item) => item.textContent)).toEqual([
        'More context',
        'Discuss in a side chat →',
      ]);
      await act(async () => card('dec_index').querySelector<HTMLButtonElement>('.decision-more-context')!.click());
      expect(writes).toEqual([['context', { id: 'dec_index' }]]);
      await refresh();
      // The decision stays open and answerable while the agent writes the brief.
      await waitFor(() =>
        expect(card('dec_index').querySelector('.decision-waiting')?.textContent).toBe('Preparing context · 2m'),
      );
      expect(card('dec_index').querySelector('.decision-more-context')).toBeNull();
      expect(card('dec_index').querySelector('.decision-send')).not.toBeNull();
      // The brief arrives: the list links to it, and the decision's own page shows it in full.
      list = list.map((item) =>
        item.id === 'dec_index'
          ? { ...item, contextRequestedAt: null, brief: 'Keep **v2**: it is half the size.', briefAt: Date.now() }
          : item,
      );
      await refresh();
      await waitFor(() =>
        expect(card('dec_index').querySelector('.decision-read-brief')?.textContent).toBe('Read the brief →'),
      );
      expect(card('dec_index').querySelector('.decision-brief')).toBeNull();
      expect(card('dec_index').querySelector('.decision-more-context')?.textContent).toBe('Ask for more');
      await act(async () => card('dec_index').querySelector<HTMLButtonElement>('.decision-read-brief')!.click());
      expect(window.document.querySelector('[data-decision-page]')?.getAttribute('data-decision-page')).toBe(
        'dec_index',
      );
      expect(window.document.querySelectorAll('.decision-card')).toHaveLength(1);
      expect(card('dec_index').querySelector('.decision-brief')?.textContent).toContain('it is half the size.');
      expect(card('dec_index').querySelector('.decision-read-brief')).toBeNull();
      // The side chat opens on the same page, under the decision.
      await act(async () => card('dec_index').querySelector<HTMLButtonElement>('.decision-discuss')!.click());
      expect(writes.at(-1)).toEqual(['discuss', { id: 'dec_index' }]);
      await waitFor(() => expect(window.document.querySelector('.decisions-scroll')).toBeNull());
      expect(card('dec_index').querySelector('.decision-discuss')).toBeNull();
      // Back to the list; the chat is remembered on the decision.
      await act(async () => window.document.querySelector<HTMLButtonElement>('.decisions-back')!.click());
      await refresh();
      expect(window.document.querySelectorAll('.decision-card')).toHaveLength(2);
      await waitFor(() =>
        expect(card('dec_index').querySelector('.decision-discuss')?.textContent).toBe('Open side chat →'),
      );
      // Answering from the decision's page returns to the list.
      await act(async () => card('dec_index').querySelector<HTMLButtonElement>('.decision-read-brief')!.click());
      const { fireEvent } = await import('@testing-library/react');
      await act(async () => {
        fireEvent.change(card('dec_index').querySelector('textarea')!, { target: { value: 'Keep v2' } });
      });
      await act(async () => card('dec_index').querySelector<HTMLButtonElement>('.decision-send')!.click());
      expect(writes.at(-1)).toEqual([
        'decide',
        { id: 'dec_index', answer: 'Keep v2', decidedBy: 'user', notify: true },
      ]);
      await refresh();
      await waitFor(() => expect(window.document.querySelector('[data-decision-page]')).toBeNull());
      expect(
        [...window.document.querySelectorAll('.decision-card')].map((item) => item.getAttribute('data-decision-id')),
      ).toEqual(['dec_ship']);
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test('a brief shows its explain-inline page inside the decision, between the Markdown around it', async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    const brief =
      '**Recommendation: keep v2.**\n\n::inline-vis{source="thread-storage" file="explain-inline/flow.html"}\n\nThe flow has three hops.\n\n```inline-vis\n<div id="mini">before and after</div>\n```\n\n::inline-vis{source="workspace" file="demo.html"}';
    const calls: unknown[] = [];
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'search', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc: {
          decisions: () => [
            decision('dec_index', 'search', 'Which index should we keep?', {
              brief,
              briefAt: Date.now(),
              briefPages: [{ file: 'explain-inline/flow.html', sha256: 'abc' }],
            }),
          ],
          decisionBriefPage: (input: { id: string; file: string }) => {
            calls.push(input);
            return {
              html: '<!doctype html><html><head><title>flow</title></head><body><p>three hops</p></body></html>',
              sha256: 'abc',
            };
          },
        },
        sidebarThreads: { status: 'ready', threads },
      },
    );
    try {
      await act(async () => {});
      await waitFor(() => expect(window.document.querySelector('.decision-read-brief')).not.toBeNull());
      // The list only links to the brief; the page loads on the decision's own page.
      expect(calls).toEqual([]);
      await act(async () => window.document.querySelector<HTMLButtonElement>('.decision-read-brief')!.click());
      await waitFor(() => expect(window.document.querySelectorAll('.decision-brief iframe')).toHaveLength(2));
      expect(calls).toEqual([{ id: 'dec_index', file: 'explain-inline/flow.html' }]);
      const [page, inline] = [...window.document.querySelectorAll<HTMLIFrameElement>('.decision-brief iframe')];
      // The copied page gets BB's theme first in its head, and runs sandboxed.
      const source = page!.getAttribute('srcdoc')!;
      expect(source).toContain('<p>three hops</p>');
      expect(source.indexOf('<style id="bb-theme">')).toBeLessThan(source.indexOf('<title>flow</title>'));
      expect(source).toContain(':root{color-scheme:light;');
      expect(page!.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
      expect(page!.getAttribute('title')).toBe('Brief page: explain-inline/flow.html');
      expect(inline!.getAttribute('srcdoc')).toContain('<div id="mini">before and after</div>');
      // Order follows the brief: text, page, text, block, then the line that cannot be shown.
      const order = [...window.document.querySelector('.decision-brief')!.children].map(
        (child) => child.className || child.tagName.toLowerCase(),
      );
      expect(order.filter((name) => name === 'ah-page-frame')).toHaveLength(2);
      expect(order.indexOf('ah-page-frame')).toBeGreaterThan(0);
      expect(order.at(-1)).toBe('brief-page-status brief-page-error');
      expect(window.document.querySelector('.brief-page-error')?.textContent).toContain(
        '::inline-vis{source="workspace" file="demo.html"}',
      );
      expect(window.document.querySelector('.decision-brief')?.textContent).toContain('The flow has three hops.');
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test('only an opted-in review shows the exact merge scope, and synthetic clicks are inert', async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    const pins = {
      candidateSha: 'a'.repeat(40),
      targetSha: 'b'.repeat(40),
      targetBranch: 'release/main',
      attemptId: 'verify-42',
    };
    const review = {
      url: 'https://example.test/demo',
      where: 'local',
      steps: ['Try it'],
      change: null,
      why: null,
      ask: null,
      proof: {
        checkedAt: Date.now(),
        checkedBy: { threadId: 'coder', title: 'Coder' },
        note: null,
        links: [],
        videos: [],
        screenshots: [{ id: 'shot', name: 'shot.png', mimeType: 'image/png', sizeBytes: 123 }],
      },
    };
    const list = [
      decision('dec_0123abcd', 'coder', 'Opted in', {
        review: { ...review, merge: { pins, revision: crypto.randomUUID() } },
      }),
      decision('dec_1234abcd', 'coder', 'Normal', { review }),
    ];
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'search', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc: { decisions: () => list },
        sidebarThreads: { status: 'ready', threads },
        experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId: list[0]!.id } },
      },
    );
    try {
      await act(async () => {});
      await waitFor(() => expect(window.document.querySelectorAll('.review-good')).toHaveLength(2));
      expect(window.document.querySelectorAll('.review-merge')).toHaveLength(1);
      const card = window.document.querySelector('[data-decision-id="dec_0123abcd"]')!;
      const button = card.querySelector<HTMLButtonElement>('.review-merge')!;
      expect(button.textContent).toBe('Looks good, merge');
      expect(button.disabled).toBe(false);
      for (const value of Object.values(pins)) expect(card.textContent).toContain(value);
      expect(card.textContent).toContain('No push or deploy');
      await act(async () => button.click());
      expect(card.querySelector('[role="alert"]')).toBeNull();
      expect(button.disabled).toBe(false);
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test('Product Review lists finished work with its link, where it lives and its steps, apart from the decisions', async () => {
  await withDom(async ({ window, act, waitFor, fireEvent, renderSlot, app }) => {
    let list = [
      ...sample(),
      decision('dec_related', 'coder', 'Related accounts panel on the customer profile', {
        review: {
          url: 'https://staging.example.com/customers/123',
          where: 'remote-box, signed in as the test admin',
          proof: null,
          steps: [
            'Open a customer profile and click Related accounts; the panel lists three accounts.',
            'Click Hide on the first account; the row disappears.',
          ],
        },
      }),
    ];
    const writes: unknown[] = [];
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'search', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc: {
          decisions: () => list,
          openReviewLink: (input: { id: string }) => {
            writes.push(['open', input]);
            return { action: 'opened' };
          },
          decideDecision: (input: { id: string; answer: string }) => {
            writes.push(['decide', input]);
            list = list.map((item) =>
              item.id === input.id
                ? {
                    ...item,
                    status: 'decided' as const,
                    answer: input.answer,
                    decidedBy: 'user' as const,
                    delivered: true,
                    decidedAt: Date.now(),
                  }
                : item,
            );
            return list.find((item) => item.id === input.id)!;
          },
        },
        sidebarThreads: { status: 'ready', threads },
        experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId: 'dec_related' } },
      },
    );
    const cards = () =>
      [...window.document.querySelectorAll('.decision-card')].map((card) => card.getAttribute('data-decision-id'));
    const views = () =>
      [...window.document.querySelectorAll('.decisions-view button')].map((item) => [
        item.textContent,
        item.getAttribute('aria-pressed'),
      ]);
    try {
      await act(async () => {});
      // A sidebar click on a review lands in Product Review; the review is not among the decisions.
      await waitFor(() => expect(cards()).toEqual(['dec_related']));
      expect(views()).toEqual([
        ['Decisions 3', 'false'],
        ['Product Review 1', 'true'],
        ['Hierarchy', 'false'],
        ['Points', 'false'],
      ]);
      const card = window.document.querySelector('[data-decision-id="dec_related"]')!;
      expect(card.hasAttribute('data-focused')).toBe(true);
      // Reading order: what was built, the link, where it lives, the steps, the thread; then the answers.
      expect([...card.children].map((child) => child.className)).toEqual([
        'decision-copy',
        'decision-question',
        'review-reason',
        'review-link',
        'review-where',
        'review-steps-block',
        'review-proof',
        'decision-meta',
        'review-feedback',
        'decision-actions',
      ]);
      // Recorded before a reason was required: the card says so, and the steps stay open.
      expect(card.querySelector('.review-reason')?.textContent).toBe('No reason given');
      expect(card.querySelector('.review-steps-heading')).not.toBeNull();
      expect(card.querySelector('.decision-question')?.textContent).toBe(
        'Related accounts panel on the customer profile',
      );
      const link = card.querySelector<HTMLAnchorElement>('.review-link')!;
      expect([link.getAttribute('href'), link.getAttribute('target'), link.textContent]).toEqual([
        'https://staging.example.com/customers/123',
        '_blank',
        'Open to try →https://staging.example.com/customers/123',
      ]);
      expect(card.querySelector('.review-where')?.textContent).toBe('Whereremote-box, signed in as the test admin');
      // The steps carry their own numbers, so they show whatever the host does to list styles.
      expect(
        [...card.querySelectorAll('.review-steps > li')].map((step) =>
          [...step.children].map((part) => part.textContent),
        ),
      ).toEqual([
        ['1.', 'Open a customer profile and click Related accounts; the panel lists three accounts.'],
        ['2.', 'Click Hide on the first account; the row disappears.'],
      ]);
      // A review recorded before proof was required says so; it is not hidden.
      expect([
        card.querySelector('.review-proof')?.textContent,
        card.querySelector('.review-proof')?.getAttribute('data-checked'),
      ]).toEqual(['Not checked', 'false']);
      expect(card.querySelector('.decision-asker')?.textContent).toBe('Coder →');
      // Needs changes waits for feedback; Looks good does not.
      const [good, changes] = [
        card.querySelector<HTMLButtonElement>('.review-good')!,
        card.querySelector<HTMLButtonElement>('.review-changes')!,
      ];
      expect([good.textContent, good.disabled, changes.textContent, changes.disabled]).toEqual([
        'Looks good',
        false,
        'Needs changes',
        true,
      ]);
      // There is no ship answer: the only answers are Looks good and Needs changes.
      expect(
        [...card.querySelectorAll('.decision-actions button')]
          .map((button) => button.textContent)
          .filter((label) => /ship/i.test(label ?? '')),
      ).toEqual([]);
      expect(card.querySelector('.review-ship')).toBeNull();
      await act(async () => {
        fireEvent.change(card.querySelector('textarea')!, { target: { value: ' The count does not update. ' } });
      });
      expect(changes.disabled).toBe(false);
      await act(async () => changes.click());
      expect(writes).toEqual([
        [
          'decide',
          {
            id: 'dec_related',
            answer: 'Needs changes\n\nFeedback: The count does not update.',
            decidedBy: 'user',
            notify: true,
          },
        ],
      ]);
      await slot.behavior.experimental_invalidateRpc(['decisions']);
      await waitFor(() =>
        expect(window.document.querySelector('.decisions-empty')?.textContent).toBe('No open reviews.'),
      );
      expect(window.document.querySelector('.decisions-decided-toggle')?.textContent).toBe('Reviewed 1');
      // The decisions list never showed the review.
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('.decisions-view button')[0]!.click());
      // Every open decision of this project, from every PM family in it.
      expect(cards()).toEqual(['dec_ship', 'dec_index', 'dec_repo']);
      expect(window.document.querySelector('.decisions-decided-toggle')?.textContent).toBe('Decided 1');
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test('decisions tied to a goal sort above the rest and show the goal as a pill', async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    const hour = 3_600_000;
    const list = [
      decision('dec_plain', 'search', 'Oldest, no goal', { createdAt: Date.now() - 9 * hour }),
      decision('dec_lower', 'search', 'Lower-priority goal', {
        createdAt: Date.now() - 8 * hour,
        goal: {
          label: 'Guardrails review',
          lower: true,
          source: 'decision',
          detail: 'g5: Guardrails review (lower priority)',
        },
      }),
      decision('dec_goal', 'search', 'Main goal', {
        createdAt: Date.now() - 2 * hour,
        goal: { label: 'Search redesign', lower: false, source: 'pm', detail: 'g2: Search redesign' },
      }),
      decision('dec_block', 'coder', 'Blocking, no goal', { createdAt: Date.now() - hour, blocking: true }),
    ];
    const rpc = { decisions: () => list };
    const panel = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'search', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc,
        sidebarThreads: { status: 'ready', threads },
      },
    );
    try {
      await act(async () => {});
      // Blocking stays first; then the main goal, the lower-priority goal, and no goal by age.
      await waitFor(() =>
        expect(
          [...window.document.querySelectorAll('.decision-card')].map((card) => card.getAttribute('data-decision-id')),
        ).toEqual(['dec_block', 'dec_goal', 'dec_lower', 'dec_plain']),
      );
      const pills = [...window.document.querySelectorAll('.decision-card')].map((card) => {
        const pill = card.querySelector('.decision-goal');
        return pill ? [pill.textContent, pill.hasAttribute('data-lower'), pill.getAttribute('title')] : null;
      });
      expect(pills).toEqual([
        null,
        ['Search redesign', false, "g2: Search redesign\nThis PM's goals"],
        ['Guardrails review', true, 'g5: Guardrails review (lower priority)\nSet on this decision'],
        null,
      ]);
    } finally {
      panel.lifecycle.unmount();
    }
  });
});

test('a review says what changed, why and what is asked above the link, draws its steps open, and plays its recordings side by side', async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    const steps = [
      'Open Invoices; the first row shows Paid under the total.',
      'Scroll to the third row; it shows Payment pending.',
    ];
    const list = [
      decision('dec_room', 'coder', 'New invoices page: payment status under the total', {
        brief: 'The seven differences, in order.',
        briefAt: Date.now(),
        review: {
          url: 'https://staging.example.com/invoices',
          where: 'staging, signed in as the test admin',
          steps,
          change: 'The new invoices page now shows, under the total, whether the payment arrived.',
          why: 'Users cannot move to the new page until it shows everything the old page shows.',
          ask: 'Judge whether a user reads the three states correctly. Looks good closes the review.',
          proof: {
            checkedAt: Date.now(),
            checkedBy: { threadId: 'coder', title: 'Coder' },
            note: null,
            screenshots: [{ id: 'shot-1', name: 'room.png', mimeType: 'image/png', sizeBytes: 72 }],
            links: [{ label: 'Walkthrough', url: 'https://example.com/walk' }],
            videos: [
              {
                id: 'clip-1',
                name: 'v1.mp4',
                mimeType: 'video/mp4',
                sizeBytes: 900,
                label: 'Old page',
                stepAt: [1.5, 7.5],
              },
              {
                id: 'clip-2',
                name: 'v2.mp4',
                mimeType: 'video/mp4',
                sizeBytes: 900,
                label: 'New page',
                stepAt: [1.5, 6.9],
              },
            ],
          },
        },
      }),
      // One recording, without step times.
      decision('dec_one', 'coder', 'Sources card', {
        review: {
          url: 'https://x.example/related',
          where: 'staging',
          steps: [steps[0]],
          change: null,
          why: null,
          ask: null,
          proof: {
            checkedAt: Date.now(),
            checkedBy: { threadId: 'coder', title: 'Coder' },
            note: null,
            screenshots: [],
            links: [],
            videos: [
              {
                id: 'clip-3',
                name: 'walk.webm',
                mimeType: 'video/webm',
                sizeBytes: 900,
                label: 'Sources card',
                stepAt: [],
              },
            ],
          },
        },
      }),
    ];
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'search', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc: { decisions: () => list },
        openFilePreview: () => true,
        sidebarThreads: { status: 'ready', threads },
        experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId: 'dec_room' } },
      },
    );
    const text = (node: Element | null | undefined) => node?.textContent ?? null;
    try {
      await act(async () => {});
      await waitFor(() =>
        expect(window.document.querySelector('.review-card[data-decision-id="dec_room"]')).not.toBeNull(),
      );
      const card = () => window.document.querySelector('.review-card[data-decision-id="dec_room"]')!;
      // The reason comes first, above the link; the steps are drawn, not hidden behind a click.
      expect([...card().children].map((child) => child.className)).toEqual([
        'decision-copy',
        'decision-question',
        'review-reason',
        'review-link',
        'review-where',
        'review-steps-block',
        'review-proof-block',
        'decision-meta',
        'review-feedback',
        'decision-actions',
      ]);
      expect(
        [...card().querySelectorAll('.review-reason-rows > div')].map((row) => [
          text(row.querySelector('dt')),
          text(row.querySelector('dd')),
        ]),
      ).toEqual([
        ['What changed', 'The new invoices page now shows, under the total, whether the payment arrived.'],
        ['Why', 'Users cannot move to the new page until it shows everything the old page shows.'],
        ['I need from you', 'Judge whether a user reads the three states correctly. Looks good closes the review.'],
      ]);
      const stepsBlock = card().querySelector('.review-steps-block')!;
      expect([
        card().querySelector('details'),
        text(stepsBlock.querySelector('.review-steps-heading')),
        stepsBlock.querySelectorAll('.review-steps > li').length,
      ]).toEqual([null, '2 steps to try', 2]);

      // One thumbnail for each recording, then the line with the player, the screenshots and the proof link.
      expect(
        [...card().querySelectorAll('.review-clip')].map((clip) => [
          text(clip.querySelector('b')),
          clip.querySelector('video')?.getAttribute('src'),
        ]),
      ).toEqual([
        ['Old page', `${proofFileUrl('clip-1')}#t=2`],
        ['New page', `${proofFileUrl('clip-2')}#t=2`],
      ]);
      expect([...card().querySelectorAll('.review-proof > button, .review-proof > a')].map(text)).toEqual([
        'Play side by side',
        'Screenshots (1)',
        'Walkthrough →',
      ]);
      expect(window.document.querySelector('.proof-dialog')).toBeNull();
      await act(async () => card().querySelector<HTMLButtonElement>('.review-proof > button')!.click());
      const dialog = () => window.document.querySelector('.proof-dialog')!;
      expect(text(dialog().querySelector('.proof-dialog-title'))).toBe(
        'Proof: New invoices page: payment status under the total',
      );
      expect([
        dialog().querySelector('.proof-clips')?.getAttribute('data-count'),
        ...[...dialog().querySelectorAll('.proof-clip')].map((clip) => [
          text(clip.querySelector('b')),
          clip.querySelector('video')?.getAttribute('src'),
          clip.querySelector('video')?.hasAttribute('controls'),
        ]),
      ]).toEqual(['2', ['Old page', proofFileUrl('clip-1'), false], ['New page', proofFileUrl('clip-2'), false]]);
      expect(text(dialog().querySelector('.proof-play'))).toBe('Play');
      // Each step is a marker. A click moves both clips to where that step starts in each, and shows the step's text in full.
      expect(
        [...dialog().querySelectorAll('.proof-steps > button')].map((button) => [
          text(button),
          button.getAttribute('aria-current'),
        ]),
      ).toEqual([
        ['Step 1', 'step'],
        ['Step 2', null],
      ]);
      expect(text(dialog().querySelector('.proof-step-text'))).toBe(`Step 1 of 2${steps[0]}`);
      await act(async () => dialog().querySelectorAll<HTMLButtonElement>('.proof-steps > button')[1]!.click());
      expect([...dialog().querySelectorAll<HTMLVideoElement>('video')].map((video) => video.currentTime)).toEqual([
        7.5, 6.9,
      ]);
      expect(text(dialog().querySelector('.proof-step-text'))).toBe(`Step 2 of 2${steps[1]}`);
      await act(async () => dialog().querySelector<HTMLButtonElement>('.proof-dialog-close')!.click());
      expect(window.document.querySelector('.proof-dialog')).toBeNull();

      // The review opens its brief on its own page, as a decision does.
      await act(async () => card().querySelector<HTMLButtonElement>('.decision-read-brief')!.click());
      expect(window.document.querySelector('[data-decision-page]')?.getAttribute('data-decision-page')).toBe(
        'dec_room',
      );
      expect(text(window.document.querySelector('.decisions-back'))).toBe('← All reviews');
      expect(text(card().querySelector('.decision-brief'))).toContain('The seven differences, in order.');
      expect([...card().children].map((child) => child.className).slice(2, 4)).toEqual([
        'review-reason',
        'decision-brief',
      ]);
      expect(card().querySelector('.decision-read-brief')).toBeNull();
      await act(async () => window.document.querySelector<HTMLButtonElement>('.decisions-back')!.click());

      // One recording without step times: its own controls, no step markers, and no reason on this older review.
      const one = window.document.querySelector('.review-card[data-decision-id="dec_one"]')!;
      expect([
        text(one.querySelector('.review-reason')),
        one.querySelector('.review-steps-fold'),
        one.querySelectorAll('.review-clip').length,
      ]).toEqual(['No reason given', null, 1]);
      expect([...one.querySelectorAll('.review-proof > button')].map(text)).toEqual(['Play']);
      await act(async () => one.querySelector<HTMLButtonElement>('.review-clip')!.click());
      expect([
        dialog().querySelector('video')?.hasAttribute('controls'),
        dialog().querySelector('.proof-play'),
        dialog().querySelector('.proof-steps'),
      ]).toEqual([true, null, null]);
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test('a review shows who checked it, keeps the proof behind a click, and sends pasted screenshots with the feedback', async () => {
  await withDom(async ({ window, act, waitFor, fireEvent, renderSlot, app }) => {
    const checkedAt = new Date();
    checkedAt.setHours(12, 1, 0, 0);
    let list = [
      decision('dec_sources', 'coder', 'Sources card on Related accounts', {
        review: {
          url: 'https://x.example/related',
          where: 'staging, signed in as the test admin',
          steps: ['Open Related accounts and click Sources; the card lists Email and Calendar.'],
          proof: {
            checkedAt: checkedAt.getTime(),
            checkedBy: { threadId: 'coder', title: 'Coder: Related accounts (sources card)' },
            note: 'Walked the step as the test admin',
            screenshots: [
              { id: 'file-1', name: 'sources.png', mimeType: 'image/png', sizeBytes: 72 },
              { id: 'file-2', name: 'empty.png', mimeType: 'image/png', sizeBytes: 72 },
            ],
          },
        },
      }),
      // Recorded before the proof store, and its attachment was deleted before it could be moved.
      decision('dec_lost', 'coder', 'Older review', {
        review: {
          url: 'https://x.example/old',
          where: 'staging',
          steps: ['Open the old page and read the heading; it says Old.'],
          proof: {
            checkedAt: checkedAt.getTime(),
            checkedBy: { threadId: 'coder', title: 'Coder' },
            note: null,
            screenshots: [{ id: null, name: 'old.png', mimeType: 'image/png', sizeBytes: 9 }],
          },
        },
      }),
      // Its picture was replaced in place, so the quiet line says that the evidence moved and which thread moved it.
      decision('dec_updated', 'coder', 'Related accounts, picture replaced', {
        review: {
          url: 'https://x.example/fixed',
          where: 'staging, signed in as the test admin',
          steps: ['Open Related accounts; the panel now fits its frame.'],
          proof: {
            checkedAt: checkedAt.getTime(),
            checkedBy: { threadId: 'coder', title: 'Coder: Related accounts' },
            note: null,
            screenshots: [{ id: 'file-3', name: 'fixed.png', mimeType: 'image/png', sizeBytes: 72 }],
            // Four minutes ago by the clock the card reads, so the line does not depend on the time of day the test runs.
            replacements: [{ at: Date.now() - 4 * 60_000, threadId: 'coder', screenshots: 1 }],
          },
        },
      }),
    ];
    const writes: unknown[] = [];
    const uploads: { projectId: string; name: string }[] = [];
    // happy-dom has no object URLs.
    const realCreate = URL.createObjectURL,
      realRevoke = URL.revokeObjectURL;
    let made = 0;
    URL.createObjectURL = () => `blob:test-${++made}`;
    URL.revokeObjectURL = () => {};
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'search', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc: {
          decisions: () => list,
          decideDecision: (input: { id: string; answer: string }) => {
            writes.push(input);
            list = list.map((item) =>
              item.id === input.id
                ? {
                    ...item,
                    status: 'decided' as const,
                    answer: input.answer,
                    decidedBy: 'user' as const,
                    delivered: true,
                    decidedAt: Date.now(),
                  }
                : item,
            );
            return list.find((item) => item.id === input.id)!;
          },
        },
        sdk: {
          projects: {
            attachments: {
              upload: async ({
                projectId,
                clientFile,
                filename,
              }: {
                projectId: string;
                clientFile: File;
                filename: string;
              }) => {
                uploads.push({ projectId, name: filename });
                return {
                  type: 'localImage',
                  path: `attachments/up-${uploads.length}-${filename}`,
                  name: filename,
                  sizeBytes: clientFile.size,
                };
              },
            },
          },
        } as never,
        sidebarThreads: { status: 'ready', threads },
        experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId: 'dec_sources' } },
      },
    );
    try {
      await act(async () => {});
      await waitFor(() => expect(window.document.querySelector('.review-card')).not.toBeNull());
      const card = window.document.querySelector('.review-card[data-decision-id="dec_sources"]')!;
      const lost = window.document.querySelector('.review-card[data-decision-id="dec_lost"] .review-proof')!;
      expect(lost.querySelector('button')).toBeNull();
      expect(lost.textContent).toContain('Proof file missing');
      // One quiet line; the screenshots load from the proof store only when asked for.
      const proof = card.querySelector('.review-proof')!;
      expect(proof.getAttribute('data-checked')).toBe('true');
      expect(proof.querySelector('span')?.textContent).toBe(
        `Checked ${new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(checkedAt)} by Coder: Related accounts (sources card)`,
      );
      expect(proof.querySelector('button')?.textContent).toBe('View proof (2)');
      // A review whose picture was replaced says so in the same line, with the thread that did it in the tooltip.
      const updated = window.document.querySelector('.review-card[data-decision-id="dec_updated"] .review-proof')!;
      const moved = updated.querySelector('.review-proof-updated')!;
      expect(moved.textContent).toBe('Pictures replaced 4m ago');
      expect(moved.getAttribute('title')).toContain('by thread coder');
      expect(card.querySelector('.review-proof-updated')).toBeNull();
      expect(window.document.querySelector(`img[src="${proofFileUrl('file-1')}"]`)).toBeNull();
      await act(async () => proof.querySelector<HTMLButtonElement>('button')!.click());
      await waitFor(() => expect(window.document.querySelector(`img[src="${proofFileUrl('file-1')}"]`)).not.toBeNull());

      // A pasted screenshot becomes a small preview that can be removed before sending. Pasted text is left alone.
      const field = card.querySelector('.review-feedback')!;
      const file = (name: string) => new window.File(['png'], name, { type: 'image/png' }) as unknown as File;
      const pasteFiles = (files: File[]) => fireEvent.paste(field, { clipboardData: { files } });
      await act(async () => {
        pasteFiles([file('first.png'), new window.File(['x'], 'notes.txt', { type: 'text/plain' }) as unknown as File]);
      });
      await act(async () => {
        fireEvent.drop(field, { dataTransfer: { files: [file('second.png')], types: ['Files'] } });
      });
      expect([...card.querySelectorAll('.review-images img')].map((image) => image.getAttribute('alt'))).toEqual([
        'Image 1: first.png',
        'Image 2: second.png',
      ]);
      await act(async () => card.querySelector<HTMLButtonElement>('[aria-label="Remove image 1"]')!.click());
      expect([...card.querySelectorAll('.review-images img')].map((image) => image.getAttribute('alt'))).toEqual([
        'Image 1: second.png',
      ]);
      // A screenshot alone is feedback enough for Needs changes.
      const changes = card.querySelector<HTMLButtonElement>('.review-changes')!;
      expect(changes.disabled).toBe(false);
      await act(async () => changes.click());
      // The image is uploaded to the asking thread's project, as BB does for a chat attachment, and its path goes with the answer.
      await waitFor(() => expect(writes).toHaveLength(1));
      expect(uploads).toEqual([{ projectId: 'project', name: 'second.png' }]);
      expect(writes[0]).toEqual({
        id: 'dec_sources',
        answer: 'Needs changes',
        decidedBy: 'user',
        notify: true,
        images: [{ path: 'attachments/up-1-second.png', name: 'second.png' }],
      });
    } finally {
      slot.lifecycle.unmount();
      URL.createObjectURL = realCreate;
      URL.revokeObjectURL = realRevoke;
    }
  });
});

test('the copy button on a card copies the decision ID and nothing else', async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    const review = {
      url: 'https://x.example/page',
      where: 'staging',
      steps: ['Open the page and click Save; a toast says Saved.'],
      proof: null,
    };
    const list = [
      decision('dec_7c1e5a92', 'search', 'Which index should we keep?', { brief: 'Keep v2.', briefAt: Date.now() }),
      decision('dec_0a1b2c3d', 'coder', 'New settings page', { review }),
      decision('dec_99999999', 'search', 'Old question', { status: 'decided', answer: 'Yes', decidedAt: Date.now() }),
    ];
    let allow = true;
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'search', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc: { decisions: () => list },
        sidebarThreads: { status: 'ready', threads },
        experimental_copyToClipboard: async () => allow,
      },
    );
    const writes = () => slot.inspection.experimental_clipboardWrites.map((write) => write.text);
    try {
      await act(async () => {});
      await waitFor(() => expect(window.document.querySelector('.decision-card')).not.toBeNull());
      const card = window.document.querySelector('[data-decision-id="dec_7c1e5a92"]')!;
      // The button is the card's first child, drawn in the top right corner, so nothing below it moves.
      const copy = card.querySelector<HTMLButtonElement>('.decision-copy')!;
      expect(card.firstElementChild).toBe(copy);
      expect([copy.getAttribute('title'), copy.getAttribute('aria-label'), copy.textContent]).toEqual([
        'Copy decision ID',
        'Copy decision ID dec_7c1e5a92',
        '',
      ]);
      await act(async () => copy.click());
      expect(writes()).toEqual(['dec_7c1e5a92']);
      // A short "Copied" state, in a status element that takes no space in the card.
      expect([
        copy.hasAttribute('data-copied'),
        copy.getAttribute('title'),
        copy.querySelector('[role="status"]')?.textContent,
      ]).toEqual([true, 'Copied dec_7c1e5a92', 'Copied']);
      // The decision's own page has the same button.
      await act(async () => card.querySelector<HTMLButtonElement>('.decision-read-brief')!.click());
      const page = window.document.querySelector('[data-decision-page] .decision-copy') as unknown as HTMLButtonElement;
      await act(async () => page.click());
      expect(writes()).toEqual(['dec_7c1e5a92', 'dec_7c1e5a92']);
      await act(async () => window.document.querySelector<HTMLButtonElement>('.decisions-back')!.click());
      // A decided item in the log can be copied too.
      await act(async () => window.document.querySelector<HTMLButtonElement>('.decisions-decided-toggle')!.click());
      await act(async () =>
        window.document.querySelector<HTMLButtonElement>('.decisions-decided .decision-copy')!.click(),
      );
      expect(writes().at(-1)).toBe('dec_99999999');
      // A product review card has it as well. A refused copy shows no "Copied" state.
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('.decisions-view button')[1]!.click());
      const reviewCopy = window.document.querySelector<HTMLButtonElement>(
        '[data-decision-id="dec_0a1b2c3d"] .decision-copy',
      )!;
      allow = false;
      await act(async () => reviewCopy.click());
      expect(reviewCopy.hasAttribute('data-copied')).toBe(false);
      allow = true;
      await act(async () => reviewCopy.click());
      expect([writes().at(-1), reviewCopy.hasAttribute('data-copied')]).toEqual(['dec_0a1b2c3d', true]);
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test('Cmd+Enter sends the answer of the decision card that has focus, once, and only when there is an answer', async () => {
  await withDom(async ({ window, act, waitFor, fireEvent, renderSlot, app }) => {
    const review = {
      url: 'https://x.example/page',
      where: 'staging',
      steps: ['Open the page and click Save; a toast says Saved.'],
      proof: null,
    };
    let list = [
      decision('dec_first', 'search', 'First question?', {
        options: [
          { label: 'Yes', detail: null },
          { label: 'No', detail: null },
        ],
      }),
      decision('dec_second', 'search', 'Second question?', { createdAt: Date.now() - 3_600_000 }),
      decision('dec_review', 'coder', 'New settings page', { review }),
    ];
    const writes: unknown[] = [];
    let release: (() => void) | null = null;
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'search', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc: {
          decisions: () => list,
          decideDecision: async (input: { id: string; answer: string }) => {
            writes.push(input);
            // Hold the first send open, as a slow server would, so a second key press arrives while it runs.
            if (writes.length === 1)
              await new Promise<void>((resolve) => {
                release = resolve;
              });
            list = list.map((item) =>
              item.id === input.id
                ? { ...item, status: 'decided' as const, answer: input.answer, decidedAt: Date.now() }
                : item,
            );
            return list.find((item) => item.id === input.id)!;
          },
        },
        sidebarThreads: { status: 'ready', threads },
      },
    );
    const card = (id: string) => window.document.querySelector(`[data-decision-id="${id}"]`)!;
    const press = (target: Element, extra: object = {}) =>
      fireEvent.keyDown(target, { key: 'Enter', metaKey: true, ...extra });
    try {
      await act(async () => {});
      await waitFor(() => expect(window.document.querySelectorAll('.decision-card')).toHaveLength(2));
      // The button names its shortcut with the Command symbol.
      expect(card('dec_first').querySelector('.decision-send')?.textContent).toBe('Send answer (⌘↵)');
      expect(card('dec_first').querySelector('.decision-send')?.getAttribute('aria-keyshortcuts')).toBe('Meta+Enter');
      // No option and no comment: the button is disabled, and the key does nothing.
      await act(async () => {
        press(card('dec_first').querySelector('textarea')!);
      });
      expect(writes).toEqual([]);
      // Typing in the second card and pressing Cmd+Enter there sends the second card only. Plain Enter and a held key send nothing.
      const field = card('dec_second').querySelector('textarea')!;
      await act(async () => {
        fireEvent.change(field, { target: { value: 'Go with B' } });
      });
      await act(async () => {
        fireEvent.keyDown(field, { key: 'Enter' });
      });
      await act(async () => {
        press(field, { repeat: true });
      });
      expect(writes).toEqual([]);
      await act(async () => {
        press(field);
      });
      // A second press while the first is still sending does not send again.
      await act(async () => {
        press(field);
      });
      expect(writes).toEqual([{ id: 'dec_second', answer: 'Go with B', decidedBy: 'user', notify: true }]);
      await act(async () => {
        release!();
      });
      await slot.behavior.experimental_invalidateRpc(['decisions']);
      await waitFor(() => expect(window.document.querySelectorAll('.decision-card')).toHaveLength(1));
      // After picking an option, focus is on that option, and the shortcut sends this card.
      const option = card('dec_first').querySelectorAll<HTMLButtonElement>('[role="radio"]')[1]!;
      await act(async () => option.click());
      await act(async () => {
        press(option);
      });
      expect(writes.at(-1)).toEqual({ id: 'dec_first', answer: 'No', decidedBy: 'user', notify: true });
      expect(writes).toHaveLength(2);
      // A product review has two answers, so it has no shortcut.
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('.decisions-view button')[1]!.click());
      const reviewField = card('dec_review').querySelector('textarea')!;
      await act(async () => {
        fireEvent.change(reviewField, { target: { value: 'Looks fine' } });
      });
      await act(async () => {
        press(reviewField);
      });
      expect(writes).toHaveLength(2);
      expect(card('dec_review').querySelector('.review-good')?.textContent).toBe('Looks good');
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test('a link to a decided item opens the Decided log on it, and one past the loaded list is read by its ID', async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    const ancient = decision('dec_ancient0', 'search', 'A question from long ago?', {
      status: 'decided',
      answer: 'No, wait',
      decidedBy: 'user',
      delivered: true,
      decidedAt: Date.now() - 30 * 86_400_000,
    });
    const lookups: string[] = [];
    const render = (decisionId: string) =>
      renderSlot(
        app.tabs.find((tab) => tab.id === 'decisions')!,
        { threadId: 'loose', environment: null },
        {
          experimental_rpcContract: decisionsContract,
          rpc: {
            decisions: (input: { id?: string }) => {
              if (!input.id) return sample();
              lookups.push(input.id);
              return input.id === 'dec_ancient0' ? [ancient] : [];
            },
          },
          sidebarThreads: { status: 'ready', threads },
          experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId } },
        },
      );
    const focusedRow = () => window.document.querySelector('.decisions-decided li[data-focused]');
    const forgetSelectionLeftByTheLinksAbove = () =>
      window.sessionStorage.removeItem('agent-harness:decisions-selection');
    // A decided item in the list: the log opens on the item's own scope, and the row is marked.
    let slot = render('dec_old');
    try {
      await act(async () => {});
      await waitFor(() => expect(focusedRow()?.getAttribute('data-decided-id')).toBe('dec_old'));
      expect(window.document.querySelector('.decisions-decided-toggle')?.getAttribute('aria-expanded')).toBe('true');
      expect(window.document.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('This project 3');
      expect(focusedRow()?.querySelector('.decision-answer')?.textContent).toBe('Yes, for one release');
      expect(lookups).toEqual([]);
    } finally {
      slot.lifecycle.unmount();
    }
    // A decided item older than the loaded list is read by its ID and shown the same way.
    slot = render('dec_ancient0');
    try {
      await act(async () => {});
      await waitFor(() => expect(focusedRow()?.getAttribute('data-decided-id')).toBe('dec_ancient0'));
      expect(focusedRow()?.querySelector('.decision-question')?.textContent).toBe('A question from long ago?');
      expect(lookups).toEqual(['dec_ancient0']);
    } finally {
      slot.lifecycle.unmount();
    }
    // An ID that no longer exists marks nothing and leaves the list as it is.
    forgetSelectionLeftByTheLinksAbove();
    slot = render('dec_00000000');
    try {
      await act(async () => {});
      // Read in the reader's own PM tree: it holds one open decision and no decided ones.
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]!.click());
      await waitFor(() => expect(lookups.at(-1)).toBe('dec_00000000'));
      expect(focusedRow()).toBeNull();
      expect(
        [...window.document.querySelectorAll('.decision-card')].map((card) => card.getAttribute('data-decision-id')),
      ).toEqual(['dec_repo']);
      expect(window.document.querySelector('.decisions-decided-toggle')).toBeNull();
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test('a decision whose asking thread is archived leaves every list and count, and stays findable in All', async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    const review = {
      url: 'https://x.example/page',
      where: 'staging',
      steps: ['Open the page and click Save; a toast says Saved.'],
      proof: null,
    };
    const list = [
      ...sample(),
      decision('dec_billing0', 'loose', 'Billing: verify now, or wait?', {
        threadArchived: true,
        threadTitle: 'Billing cleanup',
        recommendation: 'Verify now',
      }),
      decision('dec_tests000', 'coder', 'Keep or delete the two flaky tests?', {
        threadArchived: true,
        blocking: true,
      }),
      decision('dec_oldpage0', 'coder', 'Old settings page', { threadArchived: true, review }),
    ];
    const rpc = { decisions: () => list };
    // The tab: counted nowhere, and listed read-only at the bottom of "All".
    const panel = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'search', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc,
        sidebarThreads: { status: 'ready', threads },
        experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId: 'dec_tests000' } },
      },
    );
    const section = () => window.document.querySelector('.decisions-archived');
    try {
      await act(async () => {});
      // A link to an archived item opens "All" with the section expanded and its row marked.
      await waitFor(() =>
        expect(section()?.querySelector('li[data-focused]')?.getAttribute('data-archived-id')).toBe('dec_tests000'),
      );
      expect([...window.document.querySelectorAll('.decisions-view button')].map((item) => item.textContent)).toEqual([
        'Decisions 3',
        'Product Review 0',
        'Hierarchy',
        'Points',
      ]);
      expect(
        [...window.document.querySelectorAll('[role="tab"]')].map((tab) => [
          tab.textContent,
          tab.getAttribute('aria-selected'),
        ]),
      ).toEqual([
        ['This project 3', 'false'],
        ['PM: Search 2', 'false'],
        ['All 3', 'true'],
      ]);
      expect(
        [...window.document.querySelectorAll('.decision-card')].map((card) => card.getAttribute('data-decision-id')),
      ).toEqual(['dec_ship', 'dec_index', 'dec_repo']);
      expect(section()?.querySelector('.decisions-decided-toggle')?.textContent).toBe('Archived with their thread 2');
      // Read-only: the question, where it came from, and the ID to copy. No answer form.
      expect([...section()!.querySelectorAll('li')].map((row) => row.getAttribute('data-archived-id'))).toEqual([
        'dec_billing0',
        'dec_tests000',
      ]);
      const row = section()!.querySelector('[data-archived-id="dec_billing0"]')!;
      expect([
        row.querySelector('.decision-question')?.textContent,
        row.querySelector('.decision-context')?.textContent,
        row.querySelector('.decision-archived-mark')?.textContent,
        row.querySelector('.decision-asker')?.textContent,
      ]).toEqual(['Billing: verify now, or wait?', 'Recommended: Verify now', 'Thread archived', 'Scratch →']);
      expect([row.querySelector('textarea'), row.querySelector('.decision-send')]).toEqual([null, null]);
      expect(row.querySelector('.decision-copy')).not.toBeNull();
      // No scope but All shows the section; an archived review is under Product Review, also uncounted.
      await act(async () => window.document.querySelector<HTMLButtonElement>('[role="tab"]')!.click());
      expect(section()).toBeNull();
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('.decisions-view button')[1]!.click());
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]!.click());
      expect(window.document.querySelector('.decisions-empty')?.textContent).toBe('No open reviews.');
      expect(section()).toBeNull();
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[2]!.click());
      expect(section()?.querySelector('.decisions-decided-toggle')?.textContent).toBe('Archived with their thread 1');
    } finally {
      panel.lifecycle.unmount();
    }
  });
});

test('the answer and feedback boxes have no length limit, and a refused send shows why in the card and keeps the draft', async () => {
  await withDom(async ({ window, act, waitFor, fireEvent, renderSlot, app }) => {
    const long = 'word '.repeat(10_000).trim();
    const refusal = 'The answer is too long to store: it is 300,000 characters. Nothing was sent.';
    const list = [
      decision('dec_index', 'search', 'Which index should we keep?'),
      decision('dec_related', 'coder', 'Related accounts panel', {
        review: {
          url: 'https://x.example/related',
          where: 'staging',
          proof: null,
          steps: ['Open Related accounts; the panel lists three accounts.'],
        },
      }),
    ];
    const writes: { id: string; answer: string }[] = [];
    let refuse = true;
    const rpc = {
      decisions: () => list,
      decideDecision: (input: { id: string; answer: string }) => {
        if (refuse) throw new Error(refusal);
        writes.push({ id: input.id, answer: input.answer });
        return {
          ...list.find((item) => item.id === input.id)!,
          status: 'decided' as const,
          answer: input.answer,
          decidedBy: 'user' as const,
          delivered: true,
          decidedAt: Date.now(),
        };
      },
    };
    const open = (decisionId: string) =>
      renderSlot(
        app.tabs.find((tab) => tab.id === 'decisions')!,
        { threadId: 'search', environment: null },
        {
          experimental_rpcContract: decisionsContract,
          rpc,
          sidebarThreads: { status: 'ready', threads },
          experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId } },
        },
      );
    const walk = async (decisionId: string, sendClass: string, sent: string) => {
      const slot = open(decisionId);
      try {
        await act(async () => {});
        await waitFor(() => expect(window.document.querySelector(`[data-decision-id="${decisionId}"]`)).not.toBeNull());
        const card = window.document.querySelector(`[data-decision-id="${decisionId}"]`)!;
        const box = card.querySelector('textarea')! as unknown as HTMLTextAreaElement;
        expect(box.hasAttribute('maxlength')).toBe(false);
        await act(async () => {
          fireEvent.change(box, { target: { value: long } });
        });
        expect(box.value.length).toBe(49_999);
        // The server refuses: the card says why, in the server's words, and the text stays in the box.
        refuse = true;
        await act(async () => card.querySelector<HTMLButtonElement>(sendClass)!.click());
        await waitFor(() => expect(card.querySelector('[role="alert"]')?.textContent).toContain(refusal));
        expect(box.value).toBe(long);
        expect(writes).toEqual([]);
        // Typing clears the message; the next send goes through with the whole text.
        await act(async () => {
          fireEvent.change(box, { target: { value: `${long} more` } });
        });
        expect(card.querySelector('[role="alert"]')).toBeNull();
        refuse = false;
        await act(async () => card.querySelector<HTMLButtonElement>(sendClass)!.click());
        await waitFor(() => expect(writes).toEqual([{ id: decisionId, answer: sent }]));
        writes.length = 0;
      } finally {
        slot.lifecycle.unmount();
      }
    };
    await walk('dec_index', '.decision-send', `${long} more`);
    await walk('dec_related', '.review-changes', `Needs changes\n\nFeedback: ${long} more`);
  });
});

test('one press dismisses a product review, and Undo on the notice puts it back with its feedback and images', async () => {
  await withDom(async ({ window, act, waitFor, fireEvent, renderSlot, app }) => {
    const review = {
      url: 'https://x.example/related',
      where: 'staging',
      proof: null,
      steps: ['Open Related accounts; the panel lists three accounts.'],
    };
    let list = [
      decision('dec_related', 'coder', 'Related accounts panel', { review }),
      decision('dec_rows', 'coder', 'Reasons on search results', { review }),
    ];
    const held = new Map<string, ListedDecision>();
    const writes: unknown[] = [];
    let refuse = false;
    const rpc = {
      decisions: (input?: { id?: string }) => (input?.id ? list.filter((item) => item.id === input.id) : list),
      withdrawDecision: (input: { id: string; undoable?: boolean }) => {
        writes.push(['withdraw', input]);
        held.set(
          input.id,
          list.find((item) => item.id === input.id)!,
        );
        list = list.filter((item) => item.id !== input.id);
        return { withdrawn: true as const };
      },
      restoreDecision: (input: { id: string }) => {
        writes.push(['restore', input]);
        if (refuse)
          throw new Error(`Decision ${input.id} can no longer be put back. A dismissed item is kept for 10 minutes.`);
        list = [held.get(input.id)!, ...list];
        return held.get(input.id)!;
      },
    };
    const realCreate = URL.createObjectURL,
      realRevoke = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => {};
    const { toast } = await import('sonner');
    const realSuccess = toast.success,
      realError = toast.error;
    const notices: { message: unknown; duration?: number; action?: { label: string; onClick(): void } }[] = [];
    const errors: unknown[] = [];
    toast.success = ((message: unknown, options?: object) => {
      notices.push({ message, ...options });
      return '';
    }) as typeof toast.success;
    toast.error = ((message: unknown) => {
      errors.push(message);
      return '';
    }) as typeof toast.error;
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'search', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc,
        sidebarThreads: { status: 'ready', threads },
        experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId: 'dec_related' } },
      },
    );
    const card = (id: string) => window.document.querySelector(`[data-decision-id="${id}"]`);
    const refresh = async () => {
      await slot.behavior.experimental_invalidateRpc(['decisions']);
      await act(async () => {});
    };
    const dismissButtons = (id: string) => [...card(id)!.querySelectorAll<HTMLButtonElement>('.decision-dismiss')];
    try {
      // The card was opened from a sidebar item, so it is the focused one.
      await act(async () => {});
      await waitFor(() => expect(card('dec_related')?.hasAttribute('data-focused')).toBe(true));
      await act(async () => {
        fireEvent.change(card('dec_related')!.querySelector('textarea')!, {
          target: { value: 'the third card is cut off' },
        });
      });
      const file = (name: string) => new window.File(['png'], name, { type: 'image/png' }) as unknown as File;
      await act(async () => {
        fireEvent.paste(card('dec_related')!.querySelector('.review-feedback')!, {
          clipboardData: { files: [file('a.png'), file('b.png')] },
        });
      });
      // One button, and one press: there is no confirm step. The second click of a double click does nothing.
      expect(dismissButtons('dec_related').map((button) => button.textContent)).toEqual(['Dismiss']);
      await act(async () => {
        fireEvent.click(dismissButtons('dec_related')[0]!, { detail: 2 });
      });
      expect(writes).toEqual([]);
      await act(async () => dismissButtons('dec_related')[0]!.click());
      expect(writes).toEqual([['withdraw', { id: 'dec_related', undoable: true }]]);
      expect(notices.at(-1)).toMatchObject({
        message: 'Review dismissed. Nothing was sent.',
        duration: 10_000,
        action: { label: 'Undo' },
      });
      // The card goes at once, before the list has loaded again. A focused item that leaves the list is not reported as not found.
      expect(card('dec_related') === null).toBe(true);
      await refresh();
      await act(async () => {});
      expect([card('dec_related') === null, card('dec_rows') === null, errors]).toEqual([true, false, []]);
      expect(window.localStorage.getItem('agent-harness:decision-draft:dec_related')).toBeNull();
      // Undo puts the review back, with the text and the image files the card held.
      await act(async () => notices.at(-1)!.action!.onClick());
      expect(writes.at(-1)).toEqual(['restore', { id: 'dec_related' }]);
      await refresh();
      await waitFor(() => expect(card('dec_related') === null).toBe(false));
      expect((card('dec_related')!.querySelector('textarea') as unknown as HTMLTextAreaElement).value).toBe(
        'the third card is cut off',
      );
      expect(
        [...card('dec_related')!.querySelectorAll('.review-images img')].map((image) => image.getAttribute('alt')),
      ).toEqual(['Image 1: a.png', 'Image 2: b.png']);
      expect(card('dec_related')!.querySelector('.review-lost-images')).toBeNull();
      expect(notices.at(-1)!.message).toBe('Review put back.');
      // An Undo that comes before the list has loaded again shows the same card again, as it was.
      await act(async () => dismissButtons('dec_related')[0]!.click());
      expect(card('dec_related') === null).toBe(true);
      await act(async () => notices.at(-1)!.action!.onClick());
      expect((card('dec_related')!.querySelector('textarea') as unknown as HTMLTextAreaElement).value).toBe(
        'the third card is cut off',
      );
      expect(card('dec_related')!.querySelectorAll('.review-images img')).toHaveLength(2);
      // Its unsent text is stored again from the next change on.
      await act(async () => {
        fireEvent.change(card('dec_related')!.querySelector('textarea')!, {
          target: { value: 'the third card is cut off on the right' },
        });
      });
      expect(JSON.parse(window.localStorage.getItem('agent-harness:decision-draft:dec_related')!)).toEqual({
        text: 'the third card is cut off on the right',
        option: null,
        images: 2,
        lostImages: 0,
      });
      await refresh();
      // An Undo that comes too late says so, and the review stays dismissed.
      refuse = true;
      await act(async () => dismissButtons('dec_rows')[0]!.click());
      await refresh();
      await waitFor(() => expect(card('dec_rows') === null).toBe(true));
      await act(async () => notices.at(-1)!.action!.onClick());
      expect(errors).toEqual([
        'Could not put the review back. Decision dec_rows can no longer be put back. A dismissed item is kept for 10 minutes.',
      ]);
      await refresh();
      expect(card('dec_rows') === null).toBe(true);
    } finally {
      slot.lifecycle.unmount();
      window.localStorage.clear();
      toast.success = realSuccess;
      toast.error = realError;
      URL.createObjectURL = realCreate;
      URL.revokeObjectURL = realRevoke;
    }
  });
});

test('unsent text and the picked option come back when a card mounts again, and are removed once the item is sent, dismissed, or not open', async () => {
  await withDom(async ({ window, act, waitFor, fireEvent, renderSlot, app }) => {
    const KEY = 'agent-harness:decision-draft:';
    const stored = () =>
      Object.keys(window.localStorage)
        .filter((key) => key.startsWith(KEY))
        .map((key) => key.slice(KEY.length))
        .sort();
    const review = {
      url: 'https://x.example/related',
      where: 'staging',
      proof: null,
      steps: ['Open Related accounts; the panel lists three accounts.'],
    };
    let list = [
      decision('dec_ship', 'coder', 'Ship the new ranking to everyone?', {
        options: [
          { label: 'Ship now', detail: null },
          { label: 'A/B test first', detail: null },
        ],
      }),
      decision('dec_index', 'search', 'Which index should we keep?'),
      decision('dec_related', 'coder', 'Related accounts panel', { review }),
    ];
    const writes: { id: string; answer: string }[] = [];
    const refusal = 'The answer is too long to store. Nothing was sent.';
    let refuse = false;
    const rpc = {
      decisions: () => list,
      decideDecision: (input: { id: string; answer: string }) => {
        if (refuse) throw new Error(refusal);
        writes.push({ id: input.id, answer: input.answer });
        return {
          ...list.find((item) => item.id === input.id)!,
          status: 'decided' as const,
          answer: input.answer,
          decidedBy: 'user' as const,
          delivered: true,
          decidedAt: Date.now(),
        };
      },
      withdrawDecision: (input: { id: string }) => {
        list = list.filter((item) => item.id !== input.id);
        return { withdrawn: true as const };
      },
    };
    const realCreate = URL.createObjectURL,
      realRevoke = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => {};
    const { toast } = await import('sonner');
    const realError = toast.error;
    const errors: unknown[] = [];
    toast.error = ((message: unknown) => {
      errors.push(message);
      return '';
    }) as typeof toast.error;
    const open = (decisionId: string) =>
      renderSlot(
        app.tabs.find((tab) => tab.id === 'decisions')!,
        { threadId: 'search', environment: null },
        {
          experimental_rpcContract: decisionsContract,
          rpc,
          sdk: {
            projects: {
              attachments: {
                upload: async ({ clientFile, filename }: { clientFile: File; filename: string }) => ({
                  type: 'localImage',
                  path: `attachments/${filename}`,
                  name: filename,
                  sizeBytes: clientFile.size,
                }),
              },
            },
          } as never,
          sidebarThreads: { status: 'ready', threads },
          experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId } },
        },
      );
    const cardOf = async (decisionId: string) => {
      await act(async () => {});
      await waitFor(() => expect(window.document.querySelector(`[data-decision-id="${decisionId}"]`)).not.toBeNull());
      return window.document.querySelector(`[data-decision-id="${decisionId}"]`)!;
    };
    const boxOf = (card: Element) => card.querySelector('textarea')! as unknown as HTMLTextAreaElement;
    const type = (card: Element, value: string) =>
      act(async () => {
        fireEvent.change(boxOf(card), { target: { value } });
      });
    try {
      // A draft left by an item that was answered elsewhere is removed when the list loads.
      window.localStorage.setItem(
        `${KEY}dec_gone`,
        JSON.stringify({ text: 'stale', option: null, images: 0, lostImages: 0 }),
      );
      let slot = open('dec_ship');
      let ship = await cardOf('dec_ship');
      expect(stored()).toEqual([]);
      // Pick an option and type in two cards, then unmount, as a reload or a switch to another thread does.
      const option = (card: Element, label: string) =>
        [...card.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((button) =>
          button.textContent?.includes(label),
        )!;
      await act(async () => option(ship, 'A/B test first').click());
      await type(ship, 'one day of data first');
      await type(await cardOf('dec_index'), 'keep the new index\nand drop the old one');
      expect(stored()).toEqual(['dec_index', 'dec_ship']);
      slot.lifecycle.unmount();

      slot = open('dec_ship');
      ship = await cardOf('dec_ship');
      expect(boxOf(ship).value).toBe('one day of data first');
      expect(option(ship, 'A/B test first').getAttribute('aria-checked')).toBe('true');
      expect(option(ship, 'Ship now').getAttribute('aria-checked')).toBe('false');
      const index = await cardOf('dec_index');
      expect(boxOf(index).value).toBe('keep the new index\nand drop the old one');
      expect(index.querySelector<HTMLButtonElement>('.decision-send')!.disabled).toBe(false);

      // A refused send keeps the draft, in the box and in the browser. The reason shows once, in the card, with no toast.
      refuse = true;
      await act(async () => ship.querySelector<HTMLButtonElement>('.decision-send')!.click());
      await waitFor(() =>
        expect(ship.querySelector('[role="alert"]')?.textContent).toBe(`Could not send the answer. ${refusal}`),
      );
      expect(errors).toEqual([]);
      expect(stored()).toEqual(['dec_index', 'dec_ship']);
      // A sent answer removes its draft, and so does a dismissed item.
      refuse = false;
      await act(async () => ship.querySelector<HTMLButtonElement>('.decision-send')!.click());
      await waitFor(() =>
        expect(writes).toEqual([{ id: 'dec_ship', answer: 'A/B test first\n\nComment: one day of data first' }]),
      );
      expect(stored()).toEqual(['dec_index']);
      await act(async () => index.querySelector<HTMLButtonElement>('.decision-dismiss')!.click());
      await act(async () =>
        [...index.querySelectorAll<HTMLButtonElement>('.decision-dismiss')]
          .find((button) => button.textContent === 'Confirm dismiss')!
          .click(),
      );
      await waitFor(() => expect(stored()).toEqual([]));
      slot.lifecycle.unmount();

      // A product review keeps its feedback text. Its images are not kept: the card says how many are gone until one is attached again.
      slot = open('dec_related');
      let relatedCard = await cardOf('dec_related');
      await type(relatedCard, 'the third card is cut off');
      const file = (name: string) => new window.File(['png'], name, { type: 'image/png' }) as unknown as File;
      await act(async () => {
        fireEvent.paste(relatedCard.querySelector('.review-feedback')!, {
          clipboardData: { files: [file('a.png'), file('b.png')] },
        });
      });
      expect(relatedCard.querySelectorAll('.review-images img')).toHaveLength(2);
      expect(relatedCard.querySelector('.review-lost-images')).toBeNull();
      slot.lifecycle.unmount();
      for (let round = 0; round < 2; round += 1) {
        slot = open('dec_related');
        relatedCard = await cardOf('dec_related');
        expect(boxOf(relatedCard).value).toBe('the third card is cut off');
        expect(relatedCard.querySelectorAll('.review-images img')).toHaveLength(0);
        expect(relatedCard.querySelector('.review-lost-images span')?.textContent).toBe(
          '2 attached images were not kept; attach them again.',
        );
        if (round === 0) slot.lifecycle.unmount();
      }
      await act(async () => {
        fireEvent.paste(relatedCard.querySelector('.review-feedback')!, { clipboardData: { files: [file('a.png')] } });
      });
      expect(relatedCard.querySelector('.review-lost-images')).toBeNull();
      // A refused result keeps the feedback and shows no toast; a sent one removes the draft.
      refuse = true;
      await act(async () => relatedCard.querySelector<HTMLButtonElement>('.review-changes')!.click());
      await waitFor(() =>
        expect(relatedCard.querySelector('[role="alert"]')?.textContent).toBe(`Could not send the result. ${refusal}`),
      );
      expect(errors).toEqual([]);
      expect(stored()).toEqual(['dec_related']);
      slot.lifecycle.unmount();
      // One image was attached at that moment, so one is reported lost; the note can also be hidden by hand.
      slot = open('dec_related');
      relatedCard = await cardOf('dec_related');
      expect(relatedCard.querySelector('.review-lost-images span')?.textContent).toBe(
        '1 attached image was not kept; attach it again.',
      );
      await act(async () => relatedCard.querySelector<HTMLButtonElement>('[aria-label="Hide this note"]')!.click());
      expect(relatedCard.querySelector('.review-lost-images')).toBeNull();
      expect(JSON.parse(window.localStorage.getItem(`${KEY}dec_related`)!)).toEqual({
        text: 'the third card is cut off',
        option: null,
        images: 0,
        lostImages: 0,
      });
      refuse = false;
      writes.length = 0;
      await act(async () => relatedCard.querySelector<HTMLButtonElement>('.review-changes')!.click());
      await waitFor(() =>
        expect(writes).toEqual([{ id: 'dec_related', answer: 'Needs changes\n\nFeedback: the third card is cut off' }]),
      );
      expect(stored()).toEqual([]);
      slot.lifecycle.unmount();
    } finally {
      toast.error = realError;
      URL.createObjectURL = realCreate;
      URL.revokeObjectURL = realRevoke;
    }
  });
});

test('a browser that cannot store a draft does not disturb typing or sending, and the card says the text is not saved', async () => {
  await withDom(async ({ window, act, waitFor, fireEvent, renderSlot, app }) => {
    const list = [decision('dec_index', 'search', 'Which index should we keep?')];
    const writes: string[] = [];
    // Full or switched-off storage: every write throws.
    const realSet = window.Storage.prototype.setItem;
    window.Storage.prototype.setItem = () => {
      throw new window.DOMException('The quota has been exceeded.', 'QuotaExceededError');
    };
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'search', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc: {
          decisions: () => list,
          decideDecision: (input: { id: string; answer: string }) => {
            writes.push(input.answer);
            return {
              ...list[0]!,
              status: 'decided' as const,
              answer: input.answer,
              decidedBy: 'user' as const,
              delivered: true,
              decidedAt: Date.now(),
            };
          },
        },
        sidebarThreads: { status: 'ready', threads },
        experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId: 'dec_index' } },
      },
    );
    try {
      await act(async () => {});
      await waitFor(() => expect(window.document.querySelector('[data-decision-id="dec_index"]')).not.toBeNull());
      const card = window.document.querySelector('[data-decision-id="dec_index"]')!;
      const box = card.querySelector('textarea')! as unknown as HTMLTextAreaElement;
      // An empty box has nothing to lose, so it says nothing.
      expect(card.querySelector('.decision-draft-unsaved')).toBeNull();
      const long = 'x'.repeat(262_000);
      await act(async () => {
        fireEvent.change(box, { target: { value: long } });
      });
      expect(box.value).toBe(long);
      expect(card.querySelector('.decision-draft-unsaved')?.textContent).toBe(
        'This browser could not save your unsent text, so a reload would lose it. Sending still works.',
      );
      await act(async () => card.querySelector<HTMLButtonElement>('.decision-send')!.click());
      await waitFor(() => expect(writes).toEqual([long]));
    } finally {
      slot.lifecycle.unmount();
      window.Storage.prototype.setItem = realSet;
    }
  });
});

test("a decision's mocks show on its card as tabs, one mock at a time; a tab never picks an answer, and picking an answer opens its tab", async () => {
  await withDom(async ({ window, act, waitFor, fireEvent, renderSlot, app }) => {
    const mock = (label: string, file: string) => ({ label, file: `mocks/${file}.html`, sha256: `sha-${file}` });
    const calls: unknown[] = [];
    const writes: unknown[] = [];
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'search', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc: {
          decisions: () => [
            decision('dec_prefilter', 'search', 'Should the finished Pre-filter card say "30 kept"?', {
              options: [
                { label: 'Yes, "kept" on both', detail: null },
                { label: 'Keep "screened"', detail: 'No change.' },
              ],
              mocks: [
                mock('Before', 'before'),
                mock('Yes, "kept" on both', 'kept'),
                mock('keep "screened" ', 'screened'),
                mock('Both, narrow panel', 'narrow'),
              ],
            }),
            decision('dec_plain', 'search', 'Which index should we keep?'),
            decision('dec_review', 'coder', 'New empty state on the directory', {
              mocks: [mock('Before', 'empty-before'), mock('After', 'empty-after')],
              review: {
                url: 'https://x.example/directory',
                where: 'staging',
                proof: null,
                steps: ['Search for a word with no results; the empty state shows a tip.'],
              },
            }),
          ],
          decisionMock: (input: { id: string; index: number }) => {
            calls.push(input);
            return { html: `<p>mock ${input.id} ${input.index}</p>`, sha256: `sha-${input.index}` };
          },
          decideDecision: (input: unknown) => {
            writes.push(input);
            throw new Error('nothing may be sent in this test');
          },
        },
        sidebarThreads: { status: 'ready', threads },
      },
    );
    const card = () => window.document.querySelector('[data-decision-id="dec_prefilter"]')!;
    const tabs = () => [...card().querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const state = () =>
      tabs().map((tab) => [
        tab.textContent,
        tab.getAttribute('aria-selected'),
        tab.getAttribute('data-answer'),
        tab.tabIndex,
      ]);
    const shown = () =>
      [...card().querySelectorAll<HTMLElement>('[role="tabpanel"]')].map((panel) => panel.style.visibility);
    const picked = () =>
      [...card().querySelectorAll('[role="radio"]')].map((option) => option.getAttribute('aria-checked'));
    try {
      await act(async () => {});
      // The mocks load on the list card itself, with no click, between the question and the answers.
      await waitFor(() => expect(card().querySelectorAll('.decision-mocks iframe')).toHaveLength(4));
      expect(calls).toEqual([0, 1, 2, 3].map((index) => ({ id: 'dec_prefilter', index })));
      expect([...card().children].map((child) => child.className)).toEqual([
        'decision-copy',
        'decision-meta',
        'decision-question',
        'decision-mocks',
        'decision-help',
        'decision-options',
        '',
        'decision-actions',
      ]);
      expect(window.document.querySelector('[data-decision-id="dec_plain"] .decision-mocks')).toBeNull();
      // The first tab is open. A tab whose label is an answer's label (case and outer spaces aside) carries the answer's mark.
      expect(state()).toEqual([
        ['Before', 'true', null, 0],
        ['Yes, "kept" on both', 'false', 'open', -1],
        ['keep "screened" ', 'false', 'open', -1],
        ['Both, narrow panel', 'false', null, -1],
      ]);
      expect(shown()).toEqual(['visible', 'hidden', 'hidden', 'hidden']);
      // Every mock keeps its place in one grid cell, so the area is as tall as the tallest and does not jump between tabs.
      expect(
        [...card().querySelectorAll<HTMLElement>('[role="tabpanel"]')].map((panel) => panel.style.gridArea),
      ).toEqual(Array(4).fill('1 / 1'));
      const frame = card().querySelectorAll<HTMLIFrameElement>('.decision-mocks iframe')[1]!;
      expect([
        frame.getAttribute('title'),
        frame.getAttribute('sandbox'),
        frame.getAttribute('srcdoc')?.includes('<p>mock dec_prefilter 1</p>'),
      ]).toEqual(['Mock: Yes, "kept" on both', 'allow-scripts allow-forms', true]);

      // Opening a tab shows that mock and picks nothing.
      await act(async () => tabs()[3]!.click());
      expect([shown(), picked()]).toEqual([
        ['hidden', 'hidden', 'hidden', 'visible'],
        ['false', 'false'],
      ]);
      // The arrow keys, Home and End move between tabs, around the ends.
      await act(async () => {
        fireEvent.keyDown(tabs()[3]!, { key: 'ArrowRight' });
      });
      expect(shown()).toEqual(['visible', 'hidden', 'hidden', 'hidden']);
      await act(async () => {
        fireEvent.keyDown(tabs()[0]!, { key: 'End' });
      });
      await act(async () => {
        fireEvent.keyDown(tabs()[3]!, { key: 'ArrowLeft' });
      });
      expect(state().map((tab) => tab[1])).toEqual(['false', 'false', 'true', 'false']);
      expect(tabs()[2]!.tabIndex).toBe(0);
      // Picking an answer opens its mock and fills the mark on its tab. Still nothing is sent.
      await act(async () => card().querySelectorAll<HTMLButtonElement>('[role="radio"]')[0]!.click());
      expect(state()).toEqual([
        ['Before', 'false', null, -1],
        ['Yes, "kept" on both', 'true', 'picked', 0],
        ['keep "screened" ', 'false', 'open', -1],
        ['Both, narrow panel', 'false', null, -1],
      ]);
      expect(tabs()[1]!.title).toBe(
        'What the answer "Yes, "kept" on both" looks like. Opening this tab does not pick the answer.',
      );
      expect(writes).toEqual([]);

      // A product review shows its mocks the same way, above the proof line.
      await act(async () => window.document.querySelectorAll<HTMLButtonElement>('.decisions-view button')[1]!.click());
      await waitFor(() =>
        expect(window.document.querySelectorAll('[data-decision-id="dec_review"] .decision-mocks iframe')).toHaveLength(
          2,
        ),
      );
      const review = window.document.querySelector('[data-decision-id="dec_review"]')!;
      expect([...review.children].map((child) => child.className).slice(5, 8)).toEqual([
        'review-steps-block',
        'decision-mocks',
        'review-proof',
      ]);
      expect(
        [...review.querySelectorAll('[role="tab"]')].map((tab) => [tab.textContent, tab.getAttribute('data-answer')]),
      ).toEqual([
        ['Before', null],
        ['After', null],
      ]);
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test('a card shows an earlier answer as a chip, and opens the earlier decision in the Decided log', async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    const list = sample().map((item) =>
      item.id !== 'dec_ship'
        ? item
        : {
            ...item,
            earlier: ['dec_old'],
            earlierDecisions: [
              {
                id: 'dec_old',
                question: 'Use the old ranker as a fallback?',
                status: 'decided' as const,
                answer: 'Yes, for one release',
                decidedAt: Date.now() - 2 * 86_400_000,
              },
            ],
          },
    );
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'coder', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc: { decisions: () => list },
        sidebarThreads: { status: 'ready', threads },
      },
    );
    const chips = (id: string) =>
      [...window.document.querySelectorAll(`[data-decision-id="${id}"] .decision-signal`)].map((chip) => [
        chip.getAttribute('data-kind'),
        chip.textContent,
      ]);
    try {
      await act(async () => {});
      await waitFor(() => expect(chips('dec_ship')).toEqual([['earlier', 'Yes, for one release · 2d 0h']]));
      // A card without one has no chip row at all.
      expect(window.document.querySelector('[data-decision-id="dec_index"] .decision-signals')).toBeNull();
      const card = window.document.querySelector('[data-decision-id="dec_ship"]')!;
      const [earlier] = [...card.querySelectorAll<HTMLButtonElement>('.decision-signal')];
      // The chip says the plain answer and its age; the earlier decision's own name and ID stay in the tooltip.
      expect(earlier!.title).toBe('dec_old — Use the old ranker as a fallback?');
      // One click shows the earlier question and answer in place; the same click again hides them.
      await act(async () => earlier!.click());
      expect(card.querySelector('.decision-signal-detail')?.textContent).toContain('Use the old ranker as a fallback?');
      expect(card.querySelector('.decision-signal-answer')?.textContent).toBe('Yes, for one release');
      await act(async () => earlier!.click());
      expect(card.querySelector('.decision-signal-detail')).toBeNull();
      await act(async () => earlier!.click());
      // The link in the details opens the Decided log on the earlier decision.
      await act(async () =>
        [...card.querySelectorAll<HTMLButtonElement>('.decision-signal-detail button')]
          .find((item) => item.textContent === 'Open in Decided →')!
          .click(),
      );
      await waitFor(() =>
        expect(window.document.querySelector('[data-decided-id="dec_old"]')?.hasAttribute('data-focused')).toBe(true),
      );
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test('the selected view comes back for every thread and the PM or All choice for its own thread when the tab mounts again; a sidebar click and an unknown stored view replace it', async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    const mount = (threadId: string, decisionId?: string) =>
      renderSlot(
        app.tabs.find((tab) => tab.id === 'decisions')!,
        { threadId, environment: null },
        {
          experimental_rpcContract: decisionsContract,
          rpc: { decisions: () => sample() },
          sidebarThreads: { status: 'ready', threads },
          ...(decisionId ? { experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId } } } : {}),
        },
      );
    const view = () =>
      window.document.querySelector('.decisions-view [aria-pressed="true"]')?.firstChild?.textContent?.trim();
    const scope = () =>
      window.document.querySelector('[role="tab"][aria-selected="true"]')?.firstChild?.textContent?.trim();
    const click = (selector: string, label: string) =>
      act(async () =>
        (
          [...window.document.querySelectorAll(selector)].find((item) =>
            item.textContent?.startsWith(label),
          ) as unknown as HTMLButtonElement
        ).click(),
      );
    const shown = async (expected: [string | undefined, string | undefined]) => {
      await act(async () => {});
      await waitFor(() => expect([view(), scope()]).toEqual(expected));
    };

    let slot = mount('coder');
    // No stored choice yet, and no project list in this test, so the project tab has no name to show.
    await shown(['Decisions', 'This project']);
    await click('.decisions-view button', 'Product Review');
    await click('[role="tab"]', 'All');
    // BB unmounts the tab when another panel tab, another thread, or another page is opened, and on a reload.
    slot.lifecycle.unmount();
    slot = mount('coder');
    await shown(['Product Review', 'All']);
    slot.lifecycle.unmount();

    slot = mount('loose');
    await shown(['Product Review', 'This project']);
    await click('.decisions-view button', 'Hierarchy');
    slot.lifecycle.unmount();
    slot = mount('loose');
    // The hierarchy carries the same tabs and the same choice, so the scope is still named here.
    await shown(['Hierarchy', 'This project']);
    slot.lifecycle.unmount();

    slot = mount('coder', 'dec_ship');
    await shown(['Decisions', 'All']);
    await click('[role="tab"]', 'PM: Search');
    slot.lifecycle.unmount();
    slot = mount('coder');
    await shown(['Decisions', 'PM: Search']);
    slot.lifecycle.unmount();

    window.sessionStorage.setItem(
      'agent-harness:decisions-selection',
      JSON.stringify({ view: 'removed-view', threadsShowingAll: 'coder' }),
    );
    slot = mount('coder');
    await shown(['Decisions', 'This project']);
    slot.lifecycle.unmount();
  });
});

test('a decision draws its labelled blocks with no fold, and marks the option it recommends', async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    const list = sample().map((item) =>
      item.id === 'dec_index'
        ? { ...item, context: 'Offline eval is +4%.' }
        : item.id !== 'dec_ship'
          ? item
          : {
              ...item,
              question: 'Merge the finished Editor work into your local RapPad?',
              blocks: [
                { kind: 'summary' as const, text: 'One local merge of the exact build that passed every check.' },
                {
                  kind: 'list' as const,
                  items: ['Editor streams tokens as they arrive', 'Feedback shows on the card'],
                },
                { kind: 'checks' as const, verified: true, items: [{ label: 'Browser 146 · 25 flows', ok: true }] },
                {
                  kind: 'rows' as const,
                  where: 'This Mac only. No push, no deploy.',
                  ifNothing: 'Nothing moves. The build and its reports stay on the branch.',
                },
              ],
              context:
                'build 2fb6a993 → parent 26cc73be\ngate run-20261223-54954-boft6w · ship run-UAmY76Ii\n/Users/amirsharif/.worktrees/rappad/modernize-rappad\nThe migration was renumbered to preserve the already-landed Beat BPM migration.',
              options: [
                { label: 'Merge it locally', detail: 'Moves only your RapPad folder. Nothing published.' },
                { label: 'Leave it on the branch', detail: 'Nothing moves. Build and reports stay.' },
              ],
              recommendation: 'Merge it locally. Every check passed on this exact build.',
            },
    );
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'coder', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc: { decisions: () => list },
        sidebarThreads: { status: 'ready', threads },
      },
    );
    const card = (id: string) => window.document.querySelector(`[data-decision-id="${id}"]`)!;
    try {
      await act(async () => {});
      await waitFor(() => expect(card('dec_ship')).not.toBeNull());
      // The blocks are in the fixed reading order, and the question is the first of them.
      expect(
        [...card('dec_ship').querySelectorAll('[data-block]')].map((node) => node.getAttribute('data-block')),
      ).toEqual(['question', 'summary', 'list', 'checks', 'rows', 'rows']);
      expect(card('dec_ship').querySelector('.decision-question')?.textContent).toBe(
        'Merge the finished Editor work into your local RapPad?',
      );
      expect(
        [...card('dec_ship').querySelectorAll('.decision-rows dt')].map((label) => label.firstChild?.textContent),
      ).toEqual(['Summary', 'What changes', 'What passed', 'Where', 'If you wait']);
      // One badge for the suite, and one chip for the check beyond it.
      expect(card('dec_ship').querySelectorAll('.decision-badge')).toHaveLength(1);
      expect(card('dec_ship').querySelector('.decision-badge')?.getAttribute('title')).toContain('not rechecked by BB');
      expect([...card('dec_ship').querySelectorAll('.decision-list li')].map((item) => item.textContent)).toEqual([
        'Editor streams tokens as they arrive',
        'Feedback shows on the card',
      ]);
      expect([...card('dec_ship').querySelectorAll('.decision-check-label')].map((chip) => chip.textContent)).toEqual([
        'Browser 146 · 25 flows',
      ]);
      // A card has no expandable section at all: no hash, no run ID and no path is drawn, and nothing waits behind a click.
      expect(card('dec_ship').querySelector('details')).toBeNull();
      expect(card('dec_ship').textContent).not.toContain('2fb6a993');
      expect(card('dec_ship').textContent).not.toContain('run-UAmY76Ii');
      expect(card('dec_ship').textContent).not.toContain('/Users/amirsharif');
      expect(card('dec_ship').querySelector('p.decision-context')).toBeNull();
      // The recommendation marks the option it names; the paragraph above the answers is gone.
      expect(card('dec_ship').querySelector('.decision-recommendation')).toBeNull();
      expect(
        [...card('dec_ship').querySelectorAll('[role="radio"]')].map(
          (button) => button.querySelector('.decision-option-recommended')?.textContent ?? null,
        ),
      ).toEqual(['Recommended', null]);
      // An item from before the blocks keeps exactly what it had: the question, then the context as one paragraph.
      expect(
        [...card('dec_index').querySelectorAll('[data-block]')].map((node) => node.getAttribute('data-block')),
      ).toEqual(['question']);
      expect(card('dec_index').querySelector('p.decision-context')?.textContent).toBe('Offline eval is +4%.');
      expect(card('dec_index').querySelector('.decision-rows')).toBeNull();
      expect(card('dec_index').querySelector('.decision-build')).toBeNull();
    } finally {
      slot.lifecycle.unmount();
    }
  });
});

test('answering a card shows the points it earned and the day total, at the bottom right', async () => {
  await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
    const today = localDay(Date.now());
    let list = [
      decision('dec_today', 'coder', 'Ship it?', {
        points: 120,
        options: [{ label: 'Ship', detail: null }],
      }),
    ];
    const rpc = {
      decisions: () => list,
      points: () => ({
        days: [
          {
            day: today,
            points: 340,
            projects: ['project'],
            decisions: [
              { id: 'dec_today', points: 120, kind: 'decision', projectId: 'project', decidedAt: Date.now() },
            ],
          },
        ],
        totals: { points: 340, decisions: 2 },
        oldestDay: today,
      }),
      decideDecision: (input: { id: string; answer: string }) => {
        list = list.map((item) =>
          item.id === input.id
            ? { ...item, status: 'decided' as const, answer: input.answer, decidedBy: 'user' as const, delivered: true }
            : item,
        );
        return list.find((item) => item.id === input.id)!;
      },
    };
    const { toast } = await import('sonner');
    const realSuccess = toast.success;
    const notices: { message: unknown; description?: string; position?: string }[] = [];
    toast.success = ((message: unknown, options?: object) => {
      notices.push({ message, ...options });
      return '';
    }) as typeof toast.success;
    const slot = renderSlot(
      app.tabs.find((tab) => tab.id === 'decisions')!,
      { threadId: 'coder', environment: null },
      {
        experimental_rpcContract: decisionsContract,
        rpc,
        sidebarThreads: { status: 'ready', threads },
        experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId: 'dec_today' } },
      },
    );
    const card = () => window.document.querySelector('[data-decision-id="dec_today"]');
    try {
      await act(async () => {});
      await waitFor(() => expect(card() === null).toBe(false));
      // Before any answer, the card says what the user's attention buys.
      expect(card()!.querySelector('.decision-points')?.textContent).toBe('120 pts');
      await act(async () => card()!.querySelector<HTMLButtonElement>('[role="radio"]')!.click());
      await act(async () => card()!.querySelector<HTMLButtonElement>('.decision-send')!.click());
      await waitFor(() => expect(notices).toHaveLength(1));
      expect(notices[0]).toEqual({
        message: '+120 points · 340 today',
        description: 'Answer sent to Coder',
        position: 'bottom-right',
      });
    } finally {
      slot.lifecycle.unmount();
      toast.success = realSuccess;
    }
  });
});

test('the Points view draws a GitHub-style year, its figures, and one project by default', async () => {
  setSystemTime(new Date(2026, 11, 25, 10, 0));
  try {
    await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
      const today = '2026-12-25';
      const inputs: unknown[] = [];
      // The same date format the grid prints in its tooltips.
      const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
      const dayLabel = (day: string) =>
        longDate.format(new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), 12));
      const held = (day: string, points: number) => ({
        day,
        points,
        projects: ['project'],
        decisions: [
          { id: `dec_${day.replaceAll('-', '')}`, points, kind: 'decision', projectId: 'project', decidedAt: 1 },
        ],
      });
      const rpc = {
        decisions: () => [],
        points: (input: { from: string; to: string; projectId?: string }) => {
          inputs.push(input);
          return {
            days: [held('2026-12-23', 50), held('2026-12-24', 100), held(today, 250)],
            totals: { points: 400, decisions: 3 },
            oldestDay: '2026-12-23',
          };
        },
      };
      const slot = renderSlot(
        app.tabs.find((tab) => tab.id === 'decisions')!,
        { threadId: 'coder', environment: null },
        {
          experimental_rpcContract: decisionsContract,
          rpc,
          sidebarThreads: { status: 'ready', threads },
        },
      );
      try {
        await act(async () => {});
        // The fourth view sits after Hierarchy, and opening it reads the open thread's project.
        const views = () =>
          [...window.document.querySelectorAll('.decisions-view button')].map((item) => item.textContent);
        expect(views()).toEqual(['Decisions 0', 'Product Review 0', 'Hierarchy', 'Points']);
        await act(async () => {
          [...window.document.querySelectorAll<HTMLButtonElement>('.decisions-view button')]
            .find((item) => item.textContent === 'Points')!
            .click();
        });
        await waitFor(() => expect(window.document.querySelector('.points-view')).not.toBeNull());
        expect(inputs.at(-1)).toEqual({ from: '2025-12-21', to: '2026-12-26', projectId: 'project' });
        expect(
          [...window.document.querySelectorAll('.points-figures figure')].map((figure) => figure.textContent),
        ).toEqual(['250Today', '400This week', '3Day streak', '400All time']);
        // One cell per day of the year, at the intensity of that day against the busiest day drawn.
        const cells = [...window.document.querySelectorAll<HTMLElement>('.points-week .points-cell')];
        expect(cells).toHaveLength(53 * 7);
        const title = (day: string) => cells.find((item) => item.getAttribute('title')?.startsWith(dayLabel(day)));
        expect(title('2026-12-25')?.getAttribute('title')?.endsWith('1 decision, 250 points')).toBe(true);
        expect(title('2026-12-25')?.getAttribute('data-today')).toBe('');
        expect(title('2026-12-25')?.getAttribute('data-level')).toBe('4');
        expect(title('2026-12-24')?.getAttribute('data-level')).toBe('2');
        expect(title('2026-12-23')?.getAttribute('data-level')).toBe('1');
        expect(title('2026-12-22')?.getAttribute('data-level')).toBe('0');
        expect(title('2026-12-22')?.getAttribute('title')?.endsWith('nothing decided')).toBe(true);
        expect(window.document.querySelector('.points-head')?.textContent).toBe('This project3 answers');
        // The grid runs from the Sunday 52 weeks back to the Saturday of this week.
        expect(cells[0]!.getAttribute('title')?.startsWith(dayLabel('2025-12-21'))).toBe(true);
      } finally {
        slot.lifecycle.unmount();
      }
    });
  } finally {
    setSystemTime();
  }
});

test('with no project the Points view counts every project, and says so when nothing is recorded', async () => {
  setSystemTime(new Date(2026, 11, 25, 10, 0));
  try {
    await withDom(async ({ window, act, waitFor, renderSlot, app }) => {
      const inputs: { projectId?: string }[] = [];
      const slot = renderSlot(
        app.tabs.find((tab) => tab.id === 'decisions')!,
        // A thread that is not in the sidebar has no project to filter by.
        { threadId: 'gone', environment: null },
        {
          experimental_rpcContract: decisionsContract,
          rpc: {
            decisions: () => [],
            points: (input: { projectId?: string }) => {
              inputs.push(input);
              return { days: [], totals: { points: 0, decisions: 0 }, oldestDay: null };
            },
          },
          sidebarThreads: { status: 'ready', threads },
        },
      );
      try {
        await act(async () => {});
        await act(async () => {
          [...window.document.querySelectorAll<HTMLButtonElement>('.decisions-view button')]
            .find((item) => item.textContent === 'Points')!
            .click();
        });
        await waitFor(() => expect(window.document.querySelector('.points-empty')).not.toBeNull());
        expect(inputs.at(-1)).toEqual({ from: '2025-12-21', to: '2026-12-26' });
        expect(window.document.querySelector('.points-empty')?.textContent).toBe(
          'No points yet. When you answer a decision or a review, the day you answered it fills in here.',
        );
        expect(window.document.querySelector('.points-grid, .points-calendar')).toBeNull();
      } finally {
        slot.lifecycle.unmount();
      }
    });
  } finally {
    setSystemTime();
  }
});
