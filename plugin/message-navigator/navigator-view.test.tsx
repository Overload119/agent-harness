import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';

const row = (seq: number, text: string, initiator = 'user') => ({
  id: `row-${seq}`,
  kind: 'conversation',
  role: 'user',
  initiator,
  messageSeq: seq,
  sourceSeqStart: seq,
  text,
  createdAt: Date.now() - 120_000,
});

test("Message navigator lists only the user's messages, filters them, and closes on Enter; the jump updates BB's route", async () => {
  const window = new Window({ url: 'https://bb.test/projects/project/threads/main' });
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
    PopStateEvent: window.PopStateEvent,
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
  const { requestMessageNavigator } = await import('./navigator-view');
  const { jumpToMessage } = await import('./transcript-dom');
  try {
    const app = await loadPluginApp(() => import('../../app'));
    const overlay = app.appOverlays.find((registration) => registration.id === 'message-navigator')!;
    expect(overlay).toBeDefined();
    const slot = renderSlot(
      overlay,
      {},
      {
        sdk: {
          threads: {
            timeline: async () => ({
              rows: [
                row(1, 'First question'),
                row(2, 'Scheduled check', 'system'),
                row(3, 'Second   question\nwith detail'),
              ],
              timelinePage: { olderCursor: null },
            }),
          },
        },
      },
    );
    const popstates: string[] = [];
    window.addEventListener('popstate', () => popstates.push(window.location.hash));
    try {
      await act(async () => requestMessageNavigator({ threadId: 'main', projectId: 'project' }));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      const texts = () => [...window.document.querySelectorAll('.ah-message-nav-text')].map((node) => node.textContent);
      expect(texts()).toEqual(['First question', 'Second question with detail']);
      expect(window.document.querySelector('[aria-selected="true"] .ah-message-nav-text')?.textContent).toBe(
        'Second question with detail',
      );

      const input = window.document.querySelector<HTMLInputElement>('.ah-message-nav-filter')!;
      const { fireEvent } = await import('@testing-library/react');
      await act(async () => {
        fireEvent.change(input as unknown as Element, { target: { value: 'first' } });
      });
      expect(texts()).toEqual(['First question']);

      await act(async () => {
        fireEvent.keyDown(input as unknown as Element, { key: 'Enter' });
      });
      await act(async () => {});
      expect(window.document.querySelector('.ah-message-nav-dialog')).toBeNull();

      // Radix runs the jump from its focus-return callback, which happy-dom does not fire.
      jumpToMessage(window as unknown as globalThis.Window, '/projects/project/threads/main#msg=1');
      expect(window.location.pathname).toBe('/projects/project/threads/main');
      expect(popstates).toEqual(['#msg=1']);
    } finally {
      await act(async () => slot.lifecycle.unmount());
    }
  } finally {
    await window.happyDOM.close();
    for (const [key, descriptor] of Object.entries(before)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
