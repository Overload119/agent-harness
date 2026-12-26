import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { YOU, OTHER, type FlowSnapshot } from './message-flow-model';

const NOW = new Date(2026, 11, 2, 15, 42).getTime();
// The user sends the Chief of Staff 10 messages and PM: Search 5; the PM and its Coder message each other.
const snapshot: FlowSnapshot = {
  version: 1,
  asOf: NOW,
  managers: [
    { id: 'chief', title: 'Chief of Staff: Operations', lead: null },
    { id: 'search', title: 'PM: Search', lead: 'chief' },
  ],
  threads: [
    { id: 'chief', title: 'Chief of Staff: Operations', group: 'chief', archived: false },
    { id: 'search', title: 'PM: Search', group: 'search', archived: false },
    { id: 'coder', title: 'Coder: Search ranking', group: 'search', archived: true },
    { id: 'loose', title: 'Scratch', group: OTHER, archived: false },
  ],
  links: [
    { from: YOU, to: 'chief', count: 10 },
    { from: 'search', to: 'coder', count: 6 },
    { from: YOU, to: 'search', count: 5 },
    { from: 'coder', to: 'search', count: 3 },
    { from: 'chief', to: 'search', count: 2 },
    { from: 'search', to: 'chief', count: 1 },
    { from: YOU, to: 'loose', count: 1 },
  ],
};

async function withDom(
  run: (tools: {
    window: Window;
    act: typeof import('react').act;
    render(node: import('react').ReactNode): void;
    Graph: typeof import('./message-flow-view').MessageFlowGraph;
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
  const { createRoot } = await import('react-dom/client');
  const { MessageFlowGraph } = await import('./message-flow-view');
  const root = createRoot(window.document.body.appendChild(window.document.createElement('div')) as never);
  try {
    await run({ window, act, Graph: MessageFlowGraph, render: (node) => act(() => root.render(node)) as never });
  } finally {
    act(() => root.unmount());
    await window.happyDOM.close();
    for (const key of Object.keys(globals)) {
      if (before[key]) Object.defineProperty(globalThis, key, before[key]!);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

test("the graph draws one lane per direction with its count, folds a PM's threads, and opens them on click", async () => {
  await withDom(async ({ window, act, render, Graph }) => {
    const opened: string[] = [];
    render(<Graph snapshot={snapshot} animate onOpenThread={(id) => opened.push(id)} now={NOW} />);
    const all = <T extends Element>(selector: string) =>
      [...window.document.querySelectorAll(selector)] as unknown as T[];
    const lanes = () =>
      Object.fromEntries(
        all('.flow-lane').map((lane) => [lane.getAttribute('data-lane'), Number(lane.getAttribute('data-count'))]),
      );
    const node = (id: string) => window.document.querySelector(`[data-node="${id}"]`) as unknown as HTMLElement;
    const bubbles = (lane: string) => window.document.querySelectorAll(`[data-lane="${lane}"] .flow-bubble`).length;
    const status = () => window.document.querySelector('.flow-summary [role=status]')?.textContent;
    // An SVG element has no click(), so the test sends the event a real click would.
    const click = (id: string) =>
      act(async () => {
        node(id).dispatchEvent(new window.MouseEvent('click', { bubbles: true }) as never);
      });

    expect(status()).toBe(
      `Last 7 days · 28 messages · as of ${new Date(NOW).toLocaleString(undefined, { hour: 'numeric', minute: '2-digit' })}`,
    );
    // You, the Chief of Staff, the PM (with its Coder folded in) and the threads with no manager.
    expect(
      all('.flow-node').map((item) => [item.getAttribute('data-node'), item.querySelector('.flow-label')?.textContent]),
    ).toEqual([
      [YOU, 'You'],
      ['chief', 'Chief of Staff: Operations'],
      ['search', 'PM: Search +1'],
      [OTHER, 'Other threads +1'],
    ]);
    // The user's node is "You", drawn as its own kind.
    expect([node(YOU).getAttribute('data-kind'), node(YOU).getAttribute('aria-label')]).toEqual(['you', 'You']);
    // The two directions of one link are two lanes. The PM's talk with its own Coder is not drawn while folded.
    expect(lanes()).toEqual({ 'you>chief': 10, 'you>search': 5, 'chief>search': 2, 'search>chief': 1, 'you>other': 1 });
    expect(window.document.querySelector('[data-lane="chief>search"] .flow-line')?.getAttribute('d')).not.toBe(
      window.document.querySelector('[data-lane="search>chief"] .flow-line')?.getAttribute('d'),
    );
    // Twice the messages, twice the bubbles; the plain count sits beside the lane.
    expect([bubbles('you>chief'), bubbles('you>search')]).toEqual([12, 6]);
    expect(window.document.querySelector('.flow-count[data-lane="you>chief"]')?.textContent).toBe('10');
    expect(window.document.querySelector('[data-lane="you>search"] title')?.textContent).toBe(
      'You → PM: Search: 5 messages in the last 7 days',
    );
    expect(node('search').getAttribute('aria-label')).toBe(
      'PM: Search. 2 threads, 9 messages among them. Click to show its threads',
    );

    // Pointing at a node shows what it sent and received, and stops the lanes that do not touch it.
    await act(async () => node('search').dispatchEvent(new window.Event('mouseover', { bubbles: true }) as never));
    expect(status()).toBe('PM: Search: 1 sent, 7 received');
    expect(window.document.querySelector('[data-lane="you>chief"]')?.hasAttribute('data-dim')).toBe(true);
    expect(bubbles('you>chief')).toBe(0);

    // Opening the PM shows its Coder as a node, with a lane each way.
    await click('search');
    expect(node('search').getAttribute('aria-expanded')).toBe('true');
    // Beside its PM the Coder's name drops the project name they share; the full name is in the hint.
    expect(node('coder').querySelector('.flow-label')?.textContent).toBe('Coder: ranking');
    expect(node('coder').getAttribute('aria-label')).toBe('Coder: Search ranking. Click to open the thread');
    expect(lanes()).toMatchObject({ 'search>coder': 6, 'coder>search': 3, 'you>search': 5 });
    // A thread node opens the thread; the PM node folds its threads back in.
    await click('coder');
    expect(opened).toEqual(['coder']);
    await act(async () =>
      node('search').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }) as never),
    );
    expect(node('coder')).toBeNull();
  });
});

test('with motion off nothing moves, and the lanes keep their counts and thickness', async () => {
  await withDom(async ({ window, render, Graph }) => {
    render(<Graph snapshot={snapshot} animate={false} onOpenThread={() => {}} now={NOW} />);
    expect(window.document.querySelectorAll('.flow-bubble, animateMotion, animate')).toHaveLength(0);
    expect(window.document.querySelector('.flow-graph')?.hasAttribute('data-animated')).toBe(false);
    expect([...window.document.querySelectorAll('.flow-count')].map((item) => item.textContent)).toEqual([
      '10',
      '5',
      '2',
      '1',
      '1',
    ]);
    const width = (lane: string) =>
      Number(window.document.querySelector(`[data-lane="${lane}"] .flow-line`)?.getAttribute('stroke-width'));
    expect(width('you>chief')).toBeGreaterThan(width('you>search'));
    expect(width('you>search')).toBeGreaterThan(width('search>chief'));
  });
});

test('an old result says when it is from, and an empty one says so in one line', async () => {
  await withDom(async ({ window, render, Graph }) => {
    const yesterday = NOW - 26 * 3_600_000;
    render(<Graph snapshot={{ ...snapshot, asOf: yesterday }} animate={false} onOpenThread={() => {}} now={NOW} />);
    expect(window.document.querySelector('.flow-summary [role=status]')?.textContent).toBe(
      `Last 7 days · 28 messages · as of ${new Date(yesterday).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`,
    );
    render(<Graph snapshot={{ ...snapshot, links: [], threads: [] }} animate onOpenThread={() => {}} now={NOW} />);
    expect(window.document.querySelector('.flow-graph')).toBeNull();
    expect(window.document.querySelector('.flow-note')?.textContent).toBe('No messages in the last 7 days.');
  });
});
