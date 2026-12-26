import { afterEach, expect, test } from 'bun:test';
import { createFakePluginHost, makeThreadResponse } from '@get-bb/plugin-sdk/testing';
import plugin from '../../server';
import { PAGE_MAX_BYTES } from '../../plugin/pages/storage';
import { pageFileError, pageSegments } from '../../plugin/pages/segments';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

// A reply: text composed in the window, sent once to the thread that holds the message.
const ROUND = 'thr_round:assistant:kind:assistant|turn:t2|parent:root|item:i64';
const reply = {
  threadId: 'thr_round',
  messageId: ROUND,
  text: 'Round 2 marks: got it 1, 3; missed 2; not marked 4, 5.',
};
const PAGES: Record<string, string> = { '/storage/thr_1/teach/demo/r1-q2.html': '<p>figure</p>' };

async function setup(options: { fail?: boolean; pages?: Record<string, string> } = {}) {
  const sends: unknown[] = [];
  type Row = { id: string; role: 'user' | 'assistant'; initiator: 'user' | 'agent' | 'system' | null };
  let rows: Row[] = [
    { id: 'thr_round:user-seed:1', role: 'user', initiator: 'user' },
    { id: ROUND, role: 'assistant', initiator: null },
  ];
  // Rows per timeline page, newest page first; 0 means one page with every row.
  let pageSize = 0;
  let archived = false;
  const pages = options.pages ?? PAGES;
  const host = createFakePluginHost({
    pluginId: 'agent-harness',
    sdk: {
      threads: {
        get: async ({ threadId }: { threadId: string }) =>
          makeThreadResponse({ id: threadId, archivedAt: archived ? 1 : null }),
        list: async () => [],
        timeline: async ({ beforeAnchorSeq }: { beforeAnchorSeq?: string }) => {
          const all = rows.map((row, index) => ({ ...row, kind: 'conversation', sourceSeqStart: index + 1, text: '' }));
          const end = beforeAnchorSeq === undefined ? all.length : Number(beforeAnchorSeq) - 1;
          const start = pageSize ? Math.max(0, end - pageSize) : 0;
          const older = start > 0 ? { anchorId: all[start]!.id, anchorSeq: start + 1 } : null;
          // A turn's assistant row is nested under a turn row, as BB's timeline nests it.
          const page = all
            .slice(start, end)
            .map((row) => (row.role === 'assistant' ? { id: `turn:${row.id}`, kind: 'turn', childRows: [row] } : row));
          return { rows: page, timelinePage: { olderCursor: older } };
        },
        send: async (args: unknown) => {
          sends.push(args);
          if (options.fail) throw new Error('lost response');
          return { ok: true, delivery: 'sent' };
        },
        storageLocation: async ({ threadId }: { threadId: string }) => ({
          storageRootPath: `/storage/${threadId}/`,
          hostId: 'host_1',
        }),
      },
      files: {
        read: async ({ path }: { path: string }) => {
          if (!(path in pages)) throw new Error('ENOENT');
          return { content: pages[path], contentEncoding: 'utf8' };
        },
      },
    },
  } as never);
  await plugin(host.bb);
  cleanups.push(() => host.harness.lifecycle.dispose());
  const add = (initiator: Row['initiator'], role: Row['role'] = 'user') => {
    rows = [...rows, { id: `thr_round:row:${rows.length + 1}`, role, initiator }];
  };
  return {
    ...host,
    sends,
    typed: () => add('user'),
    report: (initiator: 'agent' | 'system') => add(initiator),
    reply: () => add(null, 'assistant'),
    pages: (size: number) => {
      pageSize = size;
    },
    archive: () => {
      archived = true;
    },
    call: (method: string, input: unknown) => host.harness.behavior.callRpc(method, input),
  };
}

test('a reply is sent once to the thread that holds the message, and a reload shows what was sent', async () => {
  const h = await setup();
  const selection = { threadId: reply.threadId, messageId: reply.messageId };
  expect(await h.call('threadReplyState', selection)).toEqual({ text: null, delivery: null, answered: false });
  expect(await h.call('sendThreadReply', reply)).toEqual({ text: reply.text, delivery: 'sent', answered: false });
  expect(h.sends).toEqual([
    { threadId: 'thr_round', mode: 'queue-if-active', input: [{ type: 'text', text: reply.text, mentions: [] }] },
  ]);
  // A second click, also with other marks, sends nothing and returns the first text.
  expect(
    await h.call('sendThreadReply', { ...reply, text: 'Round 2 marks: got it 1, 2, 3, 4, 5; missed none.' }),
  ).toEqual({ text: reply.text, delivery: 'sent', answered: false });
  const reloaded = await h.harness.lifecycle.reload(plugin);
  cleanups.push(() => reloaded.harness.lifecycle.dispose());
  // The reply itself is now a user message after the round; the stored text wins over "answered".
  h.typed();
  expect(await reloaded.harness.behavior.callRpc('threadReplyState', selection)).toEqual({
    text: reply.text,
    delivery: 'sent',
    answered: false,
  });
  expect(await reloaded.harness.behavior.callRpc('sendThreadReply', reply)).toEqual({
    text: reply.text,
    delivery: 'sent',
    answered: false,
  });
  expect(h.sends).toHaveLength(1);
});

test('two clicks at once send one reply, and a lost response stays attempted', async () => {
  const h = await setup();
  await Promise.allSettled([h.call('sendThreadReply', reply), h.call('sendThreadReply', reply)]);
  expect(h.sends).toHaveLength(1);
  const lost = await setup({ fail: true });
  await expect(lost.call('sendThreadReply', reply)).rejects.toThrow('lost response');
  expect(await lost.call('threadReplyState', { threadId: reply.threadId, messageId: reply.messageId })).toEqual({
    text: reply.text,
    delivery: 'attempted',
    answered: false,
  });
  expect(await lost.call('sendThreadReply', reply)).toEqual({
    text: reply.text,
    delivery: 'attempted',
    answered: false,
  });
  expect(lost.sends).toHaveLength(1);
});

test('a reply is refused when the user already answered in chat or the thread is archived', async () => {
  const h = await setup();
  const selection = { threadId: reply.threadId, messageId: reply.messageId };
  h.archive();
  await expect(h.call('sendThreadReply', reply)).rejects.toThrow('archived');
  expect(await h.call('threadReplyState', selection)).toEqual({ text: null, delivery: null, answered: false });
  expect(h.sends).toHaveLength(0);
  h.typed();
  expect(await h.call('threadReplyState', selection)).toEqual({ text: null, delivery: null, answered: true });
  await expect(h.call('sendThreadReply', reply)).rejects.toThrow('already has a reply in chat');
  expect(h.sends).toHaveLength(0);
  // A message the outline does not list yet counts as answered only when the newest message is the user's.
  expect(await h.call('threadReplyState', { threadId: reply.threadId, messageId: 'unknown' })).toEqual({
    text: null,
    delivery: null,
    answered: true,
  });
  for (const input of [
    { ...reply, text: ' ' },
    { ...reply, text: 'a'.repeat(4001) },
    { ...reply, threadId: '' },
    { ...reply, extra: 1 },
  ]) {
    await expect(h.call('sendThreadReply', input)).rejects.toThrow();
  }
});

test("only a message the person typed locks the marks; a child's report or an automation prompt does not", async () => {
  const selection = { threadId: reply.threadId, messageId: reply.messageId };
  // A child thread's completion report arrives as a user-role message from an agent.
  const agent = await setup();
  agent.report('agent');
  agent.reply();
  expect(await agent.call('threadReplyState', selection)).toEqual({ text: null, delivery: null, answered: false });
  expect(await agent.call('sendThreadReply', reply)).toEqual({ text: reply.text, delivery: 'sent', answered: false });
  // An automation or BB system prompt is not the person either.
  const system = await setup();
  system.report('system');
  expect(await system.call('threadReplyState', selection)).toEqual({ text: null, delivery: null, answered: false });
  // A message the person typed after the round turns the marks off, also when it is behind a report.
  const human = await setup();
  human.report('system');
  human.typed();
  human.reply();
  expect(await human.call('threadReplyState', selection)).toEqual({ text: null, delivery: null, answered: true });
  await expect(human.call('sendThreadReply', reply)).rejects.toThrow('already has a reply in chat');
  // A message the person typed before the round does not count.
  expect(await system.call('threadReplyState', { ...selection })).toMatchObject({ answered: false });
});

test('the round is found on an older timeline page, and an unknown message follows the newest typed message', async () => {
  const h = await setup();
  for (let index = 0; index < 5; index++) {
    h.report('agent');
    h.reply();
  }
  h.pages(3);
  const selection = { threadId: reply.threadId, messageId: reply.messageId };
  expect(await h.call('threadReplyState', selection)).toEqual({ text: null, delivery: null, answered: false });
  expect(h.harness.inspection.sdk.callsTo('threads.timeline').length).toBeGreaterThan(1);
  h.typed();
  for (let index = 0; index < 4; index++) h.reply();
  expect(await h.call('threadReplyState', selection)).toMatchObject({ answered: true });
  // Not in the timeline: answered only when the newest message is one the person typed.
  const unknown = { threadId: reply.threadId, messageId: 'unknown' };
  expect(await h.call('threadReplyState', unknown)).toMatchObject({ answered: false });
  h.report('system');
  expect(await h.call('threadReplyState', unknown)).toMatchObject({ answered: false });
  h.typed();
  expect(await h.call('threadReplyState', unknown)).toMatchObject({ answered: true });
});

test("a page is read from the thread's storage on that thread's machine, within the path rules and size limit", async () => {
  const big = 'x'.repeat(PAGE_MAX_BYTES + 1);
  const h = await setup({
    pages: { ...PAGES, '/storage/thr_1/big.html': big, '/storage/thr_1/explain.html': 'y'.repeat(420_000) },
  });
  expect(await h.call('threadStoragePage', { threadId: 'thr_1', file: 'teach/demo/r1-q2.html' })).toEqual({
    html: '<p>figure</p>',
    sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(h.harness.inspection.sdk.callsTo('files.read')[0]).toEqual([
    { path: '/storage/thr_1/teach/demo/r1-q2.html', rootPath: '/storage/thr_1/', hostId: 'host_1', signal: undefined },
  ]);
  // An explain-inline page with its embedded renderer fits.
  expect(
    ((await h.call('threadStoragePage', { threadId: 'thr_1', file: 'explain.html' })) as { html: string }).html,
  ).toHaveLength(420_000);
  await expect(h.call('threadStoragePage', { threadId: 'thr_1', file: 'big.html' })).rejects.toThrow(
    `the limit is ${PAGE_MAX_BYTES}`,
  );
  await expect(h.call('threadStoragePage', { threadId: 'thr_1', file: 'missing.html' })).rejects.toThrow(
    'Could not read the page missing.html',
  );
  const reads = h.harness.inspection.sdk.callsTo('files.read').length;
  await expect(h.call('threadStoragePage', { threadId: 'thr_1', file: '../secret.html' })).rejects.toThrow(
    'cannot be shown',
  );
  expect(h.harness.inspection.sdk.callsTo('files.read')).toHaveLength(reads);
});

test('`bb agent-harness spoiler check` succeeds while the plugin is loaded, and says whether pages and marks work', async () => {
  const h = await setup();
  const outside = await h.harness.behavior.runCli(['spoiler', 'check']);
  expect(outside.exitCode).toBe(0);
  expect(outside.stdout.split('\n').slice(0, 2)).toEqual(['spoiler: running', 'pages: yes']);
  expect(outside.stdout.split('\n')[2]).toStartWith('marks: no (no thread is known');
  expect(await h.harness.behavior.runCli(['spoiler', 'check'], { threadId: 'thr_round' })).toMatchObject({
    exitCode: 0,
    stdout: 'spoiler: running\npages: yes\nmarks: yes',
  });
  expect((await h.harness.behavior.runCli(['spoiler', 'check', '--nope'])).exitCode).not.toBe(0);
});

test('`bb agent-harness spoiler check <file>` reads each page the way an opened block does', async () => {
  const h = await setup();
  const good = await h.harness.behavior.runCli(['spoiler', 'check', 'teach/demo/r1-q2.html'], { threadId: 'thr_1' });
  expect(good).toMatchObject({
    exitCode: 0,
    stdout: 'spoiler: running\npages: yes\nmarks: yes\npage ok: teach/demo/r1-q2.html (13 bytes)',
  });
  // One missing page fails the command, and each file gets its own line. --thread reads another thread's storage.
  const mixed = await h.harness.behavior.runCli(
    ['spoiler', 'check', '--thread', 'thr_1', 'teach/demo/r1-q2.html', 'teach/demo/missing.html'],
    { threadId: 'thr_2' },
  );
  expect(mixed.exitCode).toBe(1);
  expect(mixed.stdout).toContain('page ok: teach/demo/r1-q2.html');
  expect(mixed.stdout).toContain('page failed: teach/demo/missing.html: Could not read the page');
  // Outside a thread there is no storage to read.
  const outside = await h.harness.behavior.runCli(['spoiler', 'check', 'teach/demo/r1-q2.html']);
  expect(outside.exitCode).toBe(1);
  expect(outside.stdout).toContain('no thread is known');
});

test('Markdown splits into text and pages, in reading order', () => {
  const markdown = [
    '**Answer.** It is half the size.',
    '',
    '::inline-vis{source="thread-storage" file="explain-inline/flow.html"}',
    '',
    '```sh',
    '::inline-vis{source="thread-storage" file="explain-inline/quoted.html"}',
    '```',
    '',
    '```inline-vis',
    '<div>before and after</div>',
    '```',
    '  ::inline-vis{file="x.html"}',
    '::inline-vis{source="workspace" file="demo.html"}',
    '::inline-vis{source="thread-storage" file="../secret.html"}',
    '::inline-vis{ file = "explain-inline/again.html"  source="thread-storage" height="300"}',
    'Closing line.',
  ].join('\n');
  expect(pageSegments(markdown)).toEqual([
    { kind: 'markdown', text: '**Answer.** It is half the size.' },
    { kind: 'page', file: 'explain-inline/flow.html' },
    // A page line inside a code fence is an example, not a page. An indented line is text too.
    { kind: 'markdown', text: '```sh\n::inline-vis{source="thread-storage" file="explain-inline/quoted.html"}\n```' },
    { kind: 'html', html: '<div>before and after</div>' },
    { kind: 'markdown', text: '::inline-vis{file="x.html"}' },
    {
      kind: 'invalid',
      source: '::inline-vis{source="workspace" file="demo.html"}',
      reason: expect.stringContaining('source="thread-storage"'),
    },
    {
      kind: 'invalid',
      source: '::inline-vis{source="thread-storage" file="../secret.html"}',
      reason: expect.stringContaining('..'),
    },
    { kind: 'page', file: 'explain-inline/again.html' },
    { kind: 'markdown', text: 'Closing line.' },
  ]);
  expect(pageSegments('Just text.')).toEqual([{ kind: 'markdown', text: 'Just text.' }]);
  // An unclosed inline-vis fence stays a code block.
  expect(pageSegments('```inline-vis\n<p>cut off')).toEqual([{ kind: 'markdown', text: '```inline-vis\n<p>cut off' }]);
});

test('page paths must stay inside thread storage and be HTML', () => {
  expect(pageFileError('explain-inline/flow.html')).toBeNull();
  expect(pageFileError('a.htm')).toBeNull();
  for (const bad of [
    '',
    '/abs/a.html',
    'C:\\a.html',
    'a/../b.html',
    './a.html',
    'a//b.html',
    'notes.md',
    'a b.html',
    'a\\b.html',
  ])
    expect(pageFileError(bad)).not.toBeNull();
});

test("a framed page gets BB's theme ahead of its own styles, whatever its markup", async () => {
  const { framedHtml, themeCss } = await import('../../plugin/pages/page-frame');
  const css = themeCss(
    'dark',
    (name) =>
      ({ '--foreground': ' #eee ', '--card': '#111;}</style><script>', '--timeline-accent': 'orange' })[name] ?? '',
  );
  // Only set values are passed, a value cannot close the rule, and --brand comes from BB's accent.
  expect(
    css.startsWith(
      ':root{color-scheme:dark;--foreground:#eee;--card:#111/stylescript;--card-foreground:#eee;--brand:orange;--chart-1:orange;--chart-2:#2dd4bf;',
    ),
  ).toBe(true);
  const full = framedHtml(
    '<!doctype html><html><head><style>p{color:red}</style></head><body><p>x</p></body></html>',
    css,
  );
  expect(full.indexOf('<style id="bb-theme">')).toBeLessThan(full.indexOf('p{color:red}'));
  expect(full.indexOf('<style id="bb-theme">')).toBeGreaterThan(full.indexOf('<head>'));
  expect(framedHtml('<p>fragment</p>', css)).toMatch(
    /^<!doctype html><head><meta charset="utf-8"><meta name="viewport"[^>]*><style id="bb-theme">.*<\/script><\/head><p>fragment<\/p>$/s,
  );
});
