import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { PluginSidebarThread } from '@get-bb/plugin-sdk/app';
import { decisionsContract, type ListedDecision } from './contract';
import { decisionAt, findDecisionIds } from './links';

test('decision IDs are found in chat rows only: running text, a table cell and inline code, not the composer', () => {
  const window = new Window();
  window.document.body.innerHTML = `
    <div data-timeline-row-id="1"><p>See dec_9f33ede9 and <code>dec_0a1b2c3d</code>, then dec_9f33ede9 again.</p>
      <table><tr><td>dec_aaaaaaa1</td></tr></table>
      <p>Not IDs: dec_123, dec_9F33EDE9, xdec_9f33ede9, dec_9f33ede9f.</p>
      <div contenteditable="true">draft with dec_bbbbbbb2</div></div>
    <div data-timeline-row-id="2"><p>No decision here.</p></div>
    <aside><p>Outside the chat: dec_ccccccc3</p></aside>`;
  const matches = findDecisionIds(
    Array.from(window.document.querySelectorAll('[data-timeline-row-id]')) as unknown as Element[],
  );
  expect(
    matches.map((match) => [
      match.id,
      match.node.nodeValue!.slice(match.start, match.end),
      match.node.parentElement!.tagName,
    ]),
  ).toEqual([
    ['dec_9f33ede9', 'dec_9f33ede9', 'P'],
    ['dec_0a1b2c3d', 'dec_0a1b2c3d', 'CODE'],
    ['dec_9f33ede9', 'dec_9f33ede9', 'P'],
    ['dec_aaaaaaa1', 'dec_aaaaaaa1', 'TD'],
  ]);
  // A point is matched to the ID drawn there; a wrapped ID has one box per line.
  const boxes = new Map<object, { left: number; right: number; top: number; bottom: number }[]>([
    [matches[0]!, [{ left: 10, right: 90, top: 0, bottom: 16 }]],
    [
      matches[1]!,
      [
        { left: 180, right: 200, top: 0, bottom: 16 },
        { left: 0, right: 60, top: 16, bottom: 32 },
      ],
    ],
  ]);
  const at = (x: number, y: number) => decisionAt(matches, x, y, (match) => boxes.get(match) ?? [])?.id ?? null;
  expect([at(50, 8), at(190, 8), at(30, 24), at(120, 8), at(50, 40)]).toEqual([
    'dec_9f33ede9',
    'dec_0a1b2c3d',
    'dec_0a1b2c3d',
    null,
    null,
  ]);
});

test('clicking a decision ID in chat opens the Decisions tab on that decision, and an unknown ID opens nothing', async () => {
  const window = new Window();
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    Event: window.Event,
    MouseEvent: window.MouseEvent,
    MutationObserver: window.MutationObserver,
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
  const { waitFor } = await import('@testing-library/react');
  if (previousCleanup === undefined) delete process.env.RTL_SKIP_AUTO_CLEANUP;
  else process.env.RTL_SKIP_AUTO_CLEANUP = previousCleanup;
  // happy-dom lays nothing out, so each ID is given a box by its position in the page: the first at x 0-99, the next at 100-199.
  const realRects = window.Range.prototype.getClientRects;
  const order = ['dec_9f33ede9', 'dec_01d01d00', 'dec_deadbeef'];
  window.Range.prototype.getClientRects = function (this: { toString(): string }) {
    const index = order.indexOf(this.toString());
    return (index < 0 ? [] : [{ left: index * 100, right: index * 100 + 99, top: 0, bottom: 16 }]) as never;
  };
  try {
    window.document.body.innerHTML =
      '<div data-sidebar-visibility-group="machine:test"></div>' +
      '<div data-timeline-row-id="1"><p id="text">Answer dec_9f33ede9 first. The old one was <code>dec_01d01d00</code>; dec_deadbeef is gone.</p></div>';
    const app = await loadPluginApp(() => import('../../app'));
    const item = (id: string, extra: Partial<ListedDecision> = {}): ListedDecision => ({
      id,
      threadId: 'asker',
      question: 'Q?',
      context: null,
      options: [],
      recommendation: null,
      blocking: false,
      status: 'open',
      answer: null,
      decidedBy: null,
      delivered: null,
      createdAt: 1,
      decidedAt: null,
      brief: null,
      briefAt: null,
      briefPages: [],
      contextRequestedAt: null,
      discussionThreadId: null,
      review: null,
      goalOverride: null,
      goal: null,
      mocks: [],
      earlier: [],
      earlierDecisions: [],
      hostId: null,
      hostName: null,
      threadArchived: false,
      threadTitle: 'Asker',
      projectId: 'project',
      pmThreadIds: [],
      pmTitle: null,
      ...extra,
    });
    const lookups: unknown[] = [];
    const slot = renderSlot(
      app.appOverlays.find((overlay) => overlay.id === 'decision-links')!,
      {},
      {
        experimental_rpcContract: decisionsContract,
        rpc: {
          decisions: (input: { id?: string }) => {
            if (!input.id) return [item('dec_9f33ede9')];
            lookups.push(input.id);
            // An old decided item is not in the loaded list, but it is found by its ID. So is any item, when the list has not loaded yet.
            return input.id === 'dec_01d01d00'
              ? [item('dec_01d01d00', { status: 'decided', answer: 'Yes', decidedAt: 2 })]
              : input.id === 'dec_9f33ede9'
                ? [item('dec_9f33ede9')]
                : [];
          },
        },
        sidebarThreads: { status: 'ready', threads: [] as PluginSidebarThread[] },
        context: { threadId: 'reader' },
        experimental_panel: { openTab: () => true },
      },
    );
    const click = (x: number, extra: object = {}) =>
      window.document.getElementById('text')!.dispatchEvent(
        new window.MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: x,
          clientY: 8,
          ...extra,
        }) as never,
      );
    const opened = () =>
      slot.inspection.experimental_panelCalls
        .filter((call) => call.method === 'openTab')
        .map((call) => (call as { options: { target?: unknown } }).options.target);
    try {
      await act(async () => {});
      // A click beside the IDs, and a Cmd+click on one, do nothing.
      await act(async () => {
        click(350);
        click(50, { metaKey: true });
      });
      expect(opened()).toEqual([]);
      // The ID opens the tab in the thread being read, focused on that decision. It does not leave the thread.
      await act(async () => {
        click(50);
      });
      await waitFor(() => expect(opened()).toEqual([{ decisionId: 'dec_9f33ede9' }]));
      expect(slot.inspection.navigateCalls).toEqual([]);
      // An ID in inline code that is not in the loaded list is looked up, found, and opened.
      await act(async () => {
        click(150);
      });
      await waitFor(() => expect(opened()).toEqual([{ decisionId: 'dec_9f33ede9' }, { decisionId: 'dec_01d01d00' }]));
      // An ID that no longer exists is looked up and opens nothing.
      await act(async () => {
        click(250);
      });
      await waitFor(() => expect(lookups.at(-1)).toBe('dec_deadbeef'));
      expect(lookups).toContain('dec_01d01d00');
      expect(opened()).toHaveLength(2);
    } finally {
      slot.lifecycle.unmount();
    }
  } finally {
    window.Range.prototype.getClientRects = realRects;
    await window.happyDOM.close();
    for (const key of Object.keys(globals)) {
      if (before[key]) Object.defineProperty(globalThis, key, before[key]!);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
