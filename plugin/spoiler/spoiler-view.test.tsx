import { afterAll, beforeEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { ExperimentalCodeFenceRendererProps } from '@get-bb/plugin-sdk/app';

// One DOM for the whole file: React keeps the first document it sees.
const window = new Window({ url: 'http://127.0.0.1:38886/' });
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
  MutationObserver: window.MutationObserver,
  CustomEvent: window.CustomEvent,
  Event: window.Event,
  KeyboardEvent: window.KeyboardEvent,
  MouseEvent: window.MouseEvent,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const before = Object.fromEntries(
  Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
);
for (const [key, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const React = await import('react');
const { act } = React;
const previousCleanup = process.env.RTL_SKIP_AUTO_CLEANUP;
process.env.RTL_SKIP_AUTO_CLEANUP = 'true';
const { loadPluginApp, renderSlot } = await import('@get-bb/plugin-sdk/testing/app');
const { within } = await import('@testing-library/react');
if (previousCleanup === undefined) delete process.env.RTL_SKIP_AUTO_CLEANUP;
else process.env.RTL_SKIP_AUTO_CLEANUP = previousCleanup;
const { resetOpenedForTest } = await import('./spoiler');
const { resetPagesForTest } = await import('./spoiler-view');
const { resetRoundsForTest } = await import('./marks');
const app = await loadPluginApp(() => import('../../app'));
const registration = app.codeFenceRenderers[0]!;

const ANSWER = 'The job is dropped after the third attempt.\n\n```ruby\nretry_on Net::ReadTimeout, attempts: 3\n```';
const message = { id: 'msg_1', threadId: 'thr_1', turnId: 'turn_1', projectId: 'proj_1' };
const props = (overrides: Partial<ExperimentalCodeFenceRendererProps> = {}): ExperimentalCodeFenceRendererProps => ({
  code: `${ANSWER}\n`,
  language: 'spoiler',
  status: 'closed',
  index: 0,
  message,
  Original: () => <pre data-testid="original">{ANSWER}</pre>,
  ...overrides,
});
const mounted: Array<{ unmount(): void }> = [];
// Queries are limited to this block's own container: Testing Library's default
// queries search the whole page, which holds every block a test mounted.
type PageCall = { pluginId: string; method: string; input: { threadId: string; file: string } };
type AnyCall = { pluginId: string; method: string; input: never };
// The views call this plugin's own RPC methods. Each handler is routed to one
// function that sees the call the way a cross-plugin call would name it.
const rpcFrom = (callRpc: (call: AnyCall) => Promise<unknown>) =>
  Object.fromEntries(
    ['threadStoragePage', 'threadReplyState', 'sendThreadReply'].map((method) => [
      method,
      (input: never) => callRpc({ pluginId: 'agent-harness', method, input }),
    ]),
  ) as never;
const render = (
  overrides: Partial<ExperimentalCodeFenceRendererProps> = {},
  readPage?: (call: PageCall) => Promise<unknown>,
) => {
  const slot = renderSlot(registration, props(overrides), readPage ? { rpc: rpcFrom(readPage as never) } : undefined);
  mounted.push(slot);
  return Object.assign(within(slot.container), { container: slot.container, unmount: () => slot.unmount() });
};
const click = (element: Element) =>
  act(async () => {
    element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }) as unknown as Event);
  });

beforeEach(() => {
  for (const slot of mounted.splice(0)) slot.unmount();
  resetOpenedForTest();
  resetPagesForTest();
  resetRoundsForTest();
});
afterAll(() => {
  for (const slot of mounted.splice(0)) slot.unmount();
  for (const [key, descriptor] of Object.entries(before)) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
  }
});

test('the plugin claims the spoiler fence language', () => {
  expect(app.codeFenceRenderers.map((entry) => entry.languages)).toEqual([['spoiler']]);
});

test('a closed block puts none of the hidden text in the page', () => {
  const slot = render();
  const button = slot.getByRole('button', { name: 'Show answer' });
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(button.getAttribute('title')).toBeNull();
  const html = slot.container.innerHTML;
  expect(html).not.toContain('third attempt');
  expect(html).not.toContain('retry_on');
  expect(slot.queryByTestId('bb-markdown')).toBeNull();
  // BB's own code block would print the answer; it is never used.
  expect(slot.queryByTestId('original')).toBeNull();
});

test('a click shows the Markdown, and a second click hides it again', async () => {
  const slot = render();
  await click(slot.getByRole('button', { name: 'Show answer' }));
  expect(slot.getByTestId('bb-markdown').textContent).toBe(ANSWER);
  const hide = slot.getByRole('button', { name: 'Hide answer' });
  expect(hide.getAttribute('aria-expanded')).toBe('true');
  expect(hide.getAttribute('aria-controls')).toBe(slot.getByTestId('bb-markdown').parentElement!.id);
  await click(hide);
  expect(slot.container.innerHTML).not.toContain('third attempt');
  expect(slot.getByRole('button', { name: 'Show answer' })).toBeTruthy();
});

test('the control is a native button, so Tab reaches it and Enter or Space opens it', () => {
  const slot = render();
  const button = slot.getByRole('button', { name: 'Show answer' });
  expect(button.tagName).toBe('BUTTON');
  expect(button.getAttribute('type')).toBe('button');
  expect(button.hasAttribute('disabled')).toBe(false);
  expect(button.getAttribute('tabindex')).toBeNull();
  expect(button.className).toContain('focus-visible:ring-2');
});

test('opening one block leaves the other blocks of the message closed', async () => {
  const first = render({ index: 0 });
  const second = render({ index: 1, code: 'Second answer.' });
  await click(first.getByRole('button', { name: 'Show answer' }));
  expect(first.queryByTestId('bb-markdown')).not.toBeNull();
  expect(second.queryByTestId('bb-markdown')).toBeNull();
  expect(second.container.innerHTML).not.toContain('Second answer');
});

test('an opened block is still open when BB mounts the message again', async () => {
  const slot = render();
  await click(slot.getByRole('button', { name: 'Show answer' }));
  slot.unmount();
  const again = render();
  expect(again.getByTestId('bb-markdown').textContent).toBe(ANSWER);
  // The same position in another message starts closed.
  const other = render({ message: { ...message, id: 'msg_2' } });
  expect(other.queryByTestId('bb-markdown')).toBeNull();
});

test('a label line names the block and stays out of the hidden content', async () => {
  const slot = render({ code: 'label: Show the hint\nCount the first run.' });
  await click(slot.getByRole('button', { name: 'Show the hint' }));
  expect(slot.getByTestId('bb-markdown').textContent).toBe('Count the first run.');
  expect(slot.getByRole('button', { name: 'Hide the hint' })).toBeTruthy();
});

test('a block that is still being written is closed and shows no partial text', () => {
  const slot = render({ status: 'streaming', code: 'The job is dro' });
  expect(slot.getByRole('button', { name: 'Show answer' })).toBeTruthy();
  expect(slot.container.innerHTML).not.toContain('The job');
});

test('a finished block with nothing inside draws nothing', () => {
  const slot = render({ code: '\n' });
  expect(slot.queryByRole('button')).toBeNull();
});

const PAGE_LINE = '::inline-vis{source="thread-storage" file="teach/demo/r1-q2.html"}';
const WITH_PAGE = `Three attempts, then the job is dropped.\n\n${PAGE_LINE}\n\nThe third failure is the last.`;
const PAGE_HTML = '<!doctype html><html><head><title>figure</title></head><body><p>attempt three</p></body></html>';
const settle = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

test('a closed block with a figure has no frame and reads no file', async () => {
  const calls: PageCall[] = [];
  const slot = render({ code: WITH_PAGE }, async (call) => {
    calls.push(call);
    return { html: PAGE_HTML, sha256: 'abc' };
  });
  await settle();
  expect(slot.container.querySelector('iframe')).toBeNull();
  expect(slot.container.innerHTML).not.toContain('Three attempts');
  expect(slot.container.innerHTML).not.toContain('r1-q2');
  expect(calls).toEqual([]);
});

test("an opened block draws the figure in place, from the storage of the message's thread", async () => {
  const calls: PageCall[] = [];
  const slot = render({ code: WITH_PAGE }, async (call) => {
    calls.push(call);
    return { html: PAGE_HTML, sha256: 'abc' };
  });
  await click(slot.getByRole('button', { name: 'Show answer' }));
  await settle();
  expect(calls.map(({ pluginId, method, input }) => ({ pluginId, method, input }))).toEqual([
    {
      pluginId: 'agent-harness',
      method: 'threadStoragePage',
      input: { threadId: 'thr_1', file: 'teach/demo/r1-q2.html' },
    },
  ]);
  const frame = slot.container.querySelector('iframe')!;
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
  const source = frame.getAttribute('srcdoc')!;
  expect(source).toContain('<p>attempt three</p>');
  // BB's theme goes first in the page's head.
  expect(source.indexOf('<style id="bb-theme">')).toBeLessThan(source.indexOf('<title>figure</title>'));
  // The answer sentence is plain Markdown above the figure, and the text after it follows.
  const region = slot.container.querySelector('[data-spoiler] > div')!;
  const order = [...region.children].map((child) => (child.querySelector('iframe') ? 'frame' : child.textContent));
  expect(order).toEqual(['Three attempts, then the job is dropped.', 'frame', 'The third failure is the last.']);
  // Hiding removes the frame; showing again does not read the file a second time.
  await click(slot.getByRole('button', { name: 'Hide answer' }));
  expect(slot.container.querySelector('iframe')).toBeNull();
  await click(slot.getByRole('button', { name: 'Show answer' }));
  await settle();
  expect(slot.container.querySelector('iframe')).not.toBeNull();
  expect(calls).toHaveLength(1);
});

test('a page that cannot be read shows an error line, and Retry reads it again', async () => {
  let attempts = 0;
  const slot = render({ code: WITH_PAGE }, async () => {
    attempts += 1;
    if (attempts === 1)
      throw new Error('Could not read the page teach/demo/r1-q2.html from the thread storage of thr_1 (ENOENT).');
    return { html: PAGE_HTML, sha256: 'abc' };
  });
  await click(slot.getByRole('button', { name: 'Show answer' }));
  await settle();
  const alert = slot.getByRole('alert');
  expect(alert.textContent).toContain('Could not load the figure teach/demo/r1-q2.html.');
  expect(alert.textContent).toContain('ENOENT');
  expect(slot.container.querySelector('iframe')).toBeNull();
  // The answer sentence is still readable.
  expect(slot.container.textContent).toContain('Three attempts, then the job is dropped.');
  await click(slot.getByRole('button', { name: 'Retry' }));
  await settle();
  expect(slot.container.querySelector('iframe')).not.toBeNull();
  expect(attempts).toBe(2);
});

test('a page line with a refused path is named, and nothing is read', async () => {
  const calls: PageCall[] = [];
  const slot = render(
    { code: 'Answer.\n\n::inline-vis{source="thread-storage" file="../secret.html"}' },
    async (call) => {
      calls.push(call);
      return { html: PAGE_HTML, sha256: 'abc' };
    },
  );
  await click(slot.getByRole('button', { name: 'Show answer' }));
  await settle();
  expect(slot.getByRole('alert').textContent).toContain('This page line cannot be shown');
  expect(slot.container.querySelector('iframe')).toBeNull();
  expect(calls).toEqual([]);
});

test('an inline-vis block inside an opened block is drawn in a frame, with no file read', async () => {
  const calls: PageCall[] = [];
  const slot = render(
    { code: 'Before and after.\n\n```inline-vis\n<div id="mini">two states</div>\n```' },
    async (call) => {
      calls.push(call);
      return { html: '', sha256: '' };
    },
  );
  expect(slot.container.innerHTML).not.toContain('two states');
  await click(slot.getByRole('button', { name: 'Show answer' }));
  await settle();
  expect(slot.container.querySelector('iframe')!.getAttribute('srcdoc')).toContain('<div id="mini">two states</div>');
  expect(calls).toEqual([]);
});

test('a block opened while it is still being written draws no figure yet', async () => {
  const calls: PageCall[] = [];
  const slot = render({ status: 'streaming', code: WITH_PAGE }, async (call) => {
    calls.push(call);
    return { html: PAGE_HTML, sha256: 'abc' };
  });
  await click(slot.getByRole('button', { name: 'Show answer' }));
  await settle();
  expect(slot.container.querySelector('iframe')).toBeNull();
  expect(calls).toEqual([]);
});

// A round: the spoiler blocks of one message, and one `::spoiler-marks` line.
type ReplyCall = { pluginId: string; method: string; input: { threadId: string; messageId: string; text?: string } };
function roundServer(
  start: { text: string | null; delivery: string | null; answered: boolean } = {
    text: null,
    delivery: null,
    answered: false,
  },
) {
  const server = {
    state: start,
    calls: [] as ReplyCall[],
    fail: null as string | null,
    callRpc: async (call: ReplyCall) => {
      server.calls.push(call);
      if (call.method === 'sendThreadReply') {
        if (server.fail) throw new Error(server.fail);
        if (server.state.text === null) server.state = { text: call.input.text!, delivery: 'sent', answered: false };
      }
      return server.state;
    },
  };
  return server;
}
const renderRound = (server: ReturnType<typeof roundServer>, questions = 3, round: string | null = '2') => {
  const blocks = Array.from({ length: questions }, (_, index) =>
    render({ index, code: `Answer ${index + 1}.` }, server.callRpc as never),
  );
  const slot = renderSlot(
    app.messageDirectives[0]!,
    { attributes: round ? { round } : {}, source: '::spoiler-marks{}', message, openWorkspaceFile: null },
    { rpc: rpcFrom(server.callRpc as never) },
  );
  mounted.push(slot);
  return { blocks, marks: Object.assign(within(slot.container), { container: slot.container }) };
};
const pressed = (slot: ReturnType<typeof render>) =>
  [...slot.container.querySelectorAll('[data-spoiler-mark] button')].map((button) => [
    button.textContent,
    button.getAttribute('aria-pressed'),
  ]);

test('the plugin registers the marks line', () => {
  expect(app.messageDirectives.map((entry) => entry.id)).toEqual(['spoiler-marks']);
});

test('a block alone has no marks, and a round offers them only under an opened answer', async () => {
  const alone = render();
  await click(alone.getByRole('button', { name: 'Show answer' }));
  expect(alone.container.querySelector('[data-spoiler-mark]')).toBeNull();
  alone.unmount();
  resetOpenedForTest();
  resetRoundsForTest();

  const server = roundServer();
  const { blocks, marks } = renderRound(server);
  await settle();
  // Closed: no mark buttons exist, so nothing can be marked before the answer is seen.
  for (const block of blocks) expect(block.container.querySelector('[data-spoiler-mark]')).toBeNull();
  expect(marks.container.textContent).toContain('Open an answer, then mark it Got it or Missed.');
  expect((marks.getByRole('button', { name: 'Send' }) as unknown as HTMLButtonElement).disabled).toBe(true);
  await click(blocks[0]!.getByRole('button', { name: 'Show answer' }));
  expect(pressed(blocks[0]!)).toEqual([
    ['Got it', 'false'],
    ['Missed', 'false'],
  ]);
  expect(blocks[1]!.container.querySelector('[data-spoiler-mark]')).toBeNull();
});

// Regression, 2026-12-19: a two-question round sent "Round 1 marks: got it 2; missed none; not marked 1."
// That names two answers, Q2 got it and Q1 not marked; "missed none" is an empty list. The count is the
// blocks of the message, also after a plugin reload drops the window state and the blocks mount again.
test('a two-block round counts two answers, with Q1 opened and left unmarked, also after a reload', async () => {
  const server = roundServer();
  const { blocks, marks } = renderRound(server, 2, '1');
  await settle();
  await click(blocks[0]!.getByRole('button', { name: 'Show answer' }));
  await click(blocks[1]!.getByRole('button', { name: 'Show answer' }));
  await click(blocks[1]!.getByRole('button', { name: 'Got it' }));
  expect(marks.container.textContent).toContain('1 of 2 marked.');
  expect(marks.container.textContent).toContain('Sends: Round 1 marks: got it 2; missed none; not marked 1.');
  // A plugin reload clears every round in the window; the mounted blocks report again and the count stays 2.
  for (const slot of mounted.splice(0)) slot.unmount();
  resetOpenedForTest();
  resetRoundsForTest();
  const again = renderRound(server, 2, '1');
  await settle();
  await click(again.blocks[1]!.getByRole('button', { name: 'Show answer' }));
  await click(again.blocks[1]!.getByRole('button', { name: 'Got it' }));
  expect(again.marks.container.textContent).toContain('1 of 2 marked.');
  // Marks of another message in the same window do not change this round.
  render({ index: 4, message: { ...message, id: 'msg_other' } });
  await click(again.marks.getByRole('button', { name: 'Send' }));
  await settle();
  expect(server.calls.filter((call) => call.method === 'sendThreadReply').map((call) => call.input.text)).toEqual([
    'Round 1 marks: got it 2; missed none; not marked 1.',
  ]);
});

test('marks change until Send, Send posts one reply with every answer named, and then nothing can change', async () => {
  const server = roundServer();
  const { blocks, marks } = renderRound(server);
  await settle();
  await click(blocks[0]!.getByRole('button', { name: 'Show answer' }));
  await click(blocks[0]!.getByRole('button', { name: 'Missed' }));
  await click(blocks[0]!.getByRole('button', { name: 'Got it' }));
  expect(pressed(blocks[0]!)).toEqual([
    ['Got it', 'true'],
    ['Missed', 'false'],
  ]);
  await click(blocks[1]!.getByRole('button', { name: 'Show answer' }));
  await click(blocks[1]!.getByRole('button', { name: 'Missed' }));
  // A hidden block keeps its mark and shows it beside the label.
  await click(blocks[1]!.getByRole('button', { name: 'Hide answer' }));
  expect(blocks[1]!.getByRole('button', { name: /Show answer/ }).textContent).toBe('Show answerMissed');
  expect(marks.container.textContent).toContain('2 of 3 marked.');
  expect(marks.container.textContent).toContain('Sends: Round 2 marks: got it 1; missed 2; not marked 3.');
  await click(marks.getByRole('button', { name: 'Send' }));
  await settle();
  const sends = server.calls.filter((call) => call.method === 'sendThreadReply');
  expect(sends).toEqual([
    {
      pluginId: 'agent-harness',
      method: 'sendThreadReply',
      input: { threadId: 'thr_1', messageId: 'msg_1', text: 'Round 2 marks: got it 1; missed 2; not marked 3.' },
    },
  ] as never);
  expect(marks.container.querySelector('[data-spoiler-marks="sent"]')!.textContent).toBe(
    'Sent.Round 2 marks: got it 1; missed 2; not marked 3.',
  );
  expect(marks.queryByRole('button', { name: 'Send' })).toBeNull();
  // The marks are locked: no buttons, only what was sent.
  expect(blocks[0]!.container.querySelector('[data-spoiler-mark]')!.textContent).toBe('Marked: Got it');
  expect(blocks[0]!.container.querySelectorAll('[data-spoiler-mark] button')).toHaveLength(0);
  await click(blocks[2]!.getByRole('button', { name: 'Show answer' }));
  expect(blocks[2]!.container.querySelector('[data-spoiler-mark]')!.textContent).toBe('Not marked');
});

test('after a reload a sent round shows what was sent and cannot send again', async () => {
  const server = roundServer({
    text: 'Round 2 marks: got it 1; missed 2; not marked 3.',
    delivery: 'queued',
    answered: false,
  });
  const { blocks, marks } = renderRound(server);
  await settle();
  expect(marks.container.querySelector('[data-spoiler-marks="sent"]')!.textContent).toBe(
    'Sent. It waits behind the running turn.Round 2 marks: got it 1; missed 2; not marked 3.',
  );
  expect(marks.queryByRole('button', { name: 'Send' })).toBeNull();
  // The closed block already shows the mark that was sent.
  await click(blocks[1]!.getByRole('button', { name: /Show answer/ }));
  expect(blocks[1]!.container.querySelector('[data-spoiler-mark]')!.textContent).toBe('Marked: Missed');
  expect(server.calls.map((call) => call.method)).toEqual(['threadReplyState']);
});

test('a round the user answered in chat has no marks and no Send', async () => {
  const server = roundServer({ text: null, delivery: null, answered: true });
  const { blocks, marks } = renderRound(server);
  await settle();
  expect(marks.container.textContent).toBe('This round was answered in chat. The marks are off.');
  await click(blocks[0]!.getByRole('button', { name: 'Show answer' }));
  expect(blocks[0]!.container.querySelector('[data-spoiler-mark]')!.textContent).toBe('Not marked');
  expect(server.calls.every((call) => call.method === 'threadReplyState')).toBe(true);
});

test('a refused Send shows the reason and reads the state again; a typed reply in between turns the marks off', async () => {
  const server = roundServer();
  const { blocks, marks } = renderRound(server, 2, null);
  await settle();
  await click(blocks[0]!.getByRole('button', { name: 'Show answer' }));
  await click(blocks[0]!.getByRole('button', { name: 'Got it' }));
  expect(marks.container.textContent).toContain('Sends: Marks: got it 1; missed none; not marked 2.');
  server.fail = 'This message already has a reply in chat. Nothing was sent.';
  server.state = { text: null, delivery: null, answered: true };
  await click(marks.getByRole('button', { name: 'Send' }));
  await settle();
  expect(marks.container.textContent).toBe('This round was answered in chat. The marks are off.');
  expect(blocks[0]!.container.querySelectorAll('[data-spoiler-mark] button')).toHaveLength(0);
});

test('without the reply methods the marks line says so and the blocks stay plain', async () => {
  const blocks = [render({ index: 0, code: 'Answer 1.' })];
  const slot = renderSlot(
    app.messageDirectives[0]!,
    { attributes: {}, source: '::spoiler-marks{}', message, openWorkspaceFile: null },
    {
      rpc: rpcFrom(async () => {
        throw new Error('no such method');
      }),
    },
  );
  mounted.push(slot);
  await settle();
  expect(slot.container.textContent).toBe(
    'The marks cannot be sent from here. Reply in chat instead. (no such method)',
  );
  await click(blocks[0]!.getByRole('button', { name: 'Show answer' }));
  expect(blocks[0]!.container.querySelector('[data-spoiler-mark]')).toBeNull();
});
