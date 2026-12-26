import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { type Settings } from './contract';
import type { AgentThread } from './identity';

test('the menu opens the exact owner, with live Goals only for a PM with goals', async () => {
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
    HTMLTextAreaElement: window.HTMLTextAreaElement,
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
  const previous = process.env.RTL_SKIP_AUTO_CLEANUP;
  process.env.RTL_SKIP_AUTO_CLEANUP = 'true';
  try {
    const { act } = await import('react');
    const { loadPluginApp, renderSlot } = await import('@get-bb/plugin-sdk/testing/app');
    const { AgentOverlay, agentMenuItem } = await import('./view');
    const app = await loadPluginApp(() => import('../../app'));
    expect(app.threadActions.some((a) => a.id === 'agent-settings')).toBe(true);
    const tree = new Map<string, AgentThread>();
    for (const [id, title, parentThreadId] of [
      ['chief', 'Chief of Staff: Co', null],
      ['pm', 'PM: Growth', 'chief'],
      ['coder', 'Coder: Build', 'pm'],
      ['arm', 'Summarize', 'chief'],
      ['analyst', 'Analyst: Learn', 'chief'],
    ] as const) {
      tree.set(id, { id, title, parentThreadId, projectId: 'project' });
    }
    expect(agentMenuItem('coder', tree)).toBeNull();
    expect(agentMenuItem('analyst', tree)).toBeNull();
    const buttons = () => [...window.document.querySelectorAll('button')];
    const click = async (text: string) =>
      act(async () => {
        buttons()
          .find((b) => b.textContent === text)!
          .click();
      });
    const goal = {
      id: 'g1',
      owner: 'pm',
      text: 'Improve retention',
      lower: false,
      details: '',
      note: 'Measuring',
      status: 'on-track',
      statusAt: null,
    };
    for (const [id, count, owner] of [
      ['pm', 1, 'pm'],
      ['pm', 0, 'pm'],
      ['arm', 0, 'chief'],
    ] as const) {
      let saved: Settings | undefined;
      let opened = '';
      let goalCount = count;
      const slot = renderSlot(
        { component: AgentOverlay },
        {},
        {
          rpc: {
            agentRead: ({ threadId }: { threadId: string }) => {
              opened = threadId;
              return {
                title: tree.get(threadId)!.title,
                kind: threadId === 'chief' ? 'chief' : 'pm',
                goalCount,
                memory: { notes: [], history: [] },
                settings: saved ?? { instructions: 'Guide the team', revision: 0 },
              };
            },
            agentSave: ({ settings }: { settings: Settings }) => (saved = { ...settings, revision: 1 }),
            goalsRead: () => ({
              pms: [tree.get('pm')],
              lists: [
                { owner: 'pm', goals: [goal], revision: 2, updatedAt: null },
                { owner: null, goals: [{ ...goal, text: 'Unrelated', owner: null }], revision: 1, updatedAt: null },
              ],
            }),
          },
        },
      );
      try {
        await act(async () => {
          agentMenuItem(id, tree)!.run();
        });
        expect(opened).toBe(owner);
        expect(window.document.querySelector('textarea')!.value).toBe('Guide the team');
        expect([...window.document.querySelectorAll('nav button')].map((b) => b.textContent)).toEqual(
          count ? ['Instructions', 'Memory (0)', 'Goals (1)'] : ['Instructions', 'Memory (0)'],
        );
        if (count) {
          const { fireEvent } = await import('@testing-library/react');
          fireEvent.change(window.document.querySelector('textarea')!, {
            target: { value: 'Review retention weekly.' },
          });
          await click('Save settings');
          expect(saved).toEqual({ instructions: 'Review retention weekly.', revision: 1 });
          await click('Memory (0)');
          expect(window.document.body.textContent).toContain('No memories yet');
          await click('Goals (1)');
          expect(window.document.querySelector('.wg-editor')?.getAttribute('aria-keyshortcuts')).toContain(
            'Meta+Enter',
          );
          expect(window.document.body.textContent).toContain('Improve retention');
          expect(window.document.body.textContent).toContain('On track');
          expect(window.document.body.textContent).not.toContain('Unrelated');
          expect(window.document.querySelector('.wg-rail')).toBeNull();
          goalCount = 0;
          await slot.behavior.emitRealtime('goals-changed', {});
          expect(buttons().some((b) => b.textContent?.startsWith('Goals'))).toBe(false);
          expect(window.document.querySelector('.wg-editor')).toBeNull();
          expect(window.document.querySelector('#ah-agent-instructions')).toBeTruthy();
        }
      } finally {
        slot.unmount();
      }
    }
  } finally {
    if (previous === undefined) delete process.env.RTL_SKIP_AUTO_CLEANUP;
    else process.env.RTL_SKIP_AUTO_CLEANUP = previous;
    for (const [key, descriptor] of Object.entries(before)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
    window.close();
  }
});
