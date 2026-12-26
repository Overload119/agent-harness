import { expect, test } from 'bun:test';
import { createFakePluginHost } from '@get-bb/plugin-sdk/testing';
import plugin from '../../server';
import {
  FLOW_SNAPSHOT_KEY,
  FLOW_STATE_KEY,
  MAX_THREADS_PER_RUN,
  syncMessageFlow,
  threadFacts,
  type FlowDeps,
  type ListedThread,
} from './message-flow';
import { YOU, type FlowEvent, type FlowSnapshot } from './message-flow-model';

const HOUR = 3_600_000;
const NOW = 500_000 * HOUR;
const never = new AbortController().signal;
const message = (seq: number, data: object = {}, createdAt = NOW - HOUR): FlowEvent => ({
  seq,
  createdAt,
  data: {
    source: 'tell',
    initiator: 'user',
    senderThreadId: null,
    input: [{ type: 'text', text: 'please check this' }],
    ...data,
  },
});
const from = (threadId: string) => ({ initiator: 'agent', senderThreadId: threadId });
const listed = (
  id: string,
  title: string,
  parentThreadId: string | null = null,
  extra: Partial<ListedThread> = {},
): ListedThread => ({
  id,
  title,
  parentThreadId,
  sourceThreadId: null,
  visibility: 'visible',
  archivedAt: null,
  originPluginId: null,
  updatedAt: NOW - HOUR,
  ...extra,
});

/** BB as the job sees it: threads, their message events, and the plugin's key-value store. */
function world() {
  const threads = new Map<string, ListedThread>([
    ['chief', listed('chief', 'Chief of Staff: Operations')],
    ['pm', listed('pm', 'PM: Search', 'chief')],
    ['coder', listed('coder', 'Coder', 'pm')],
  ]);
  const events = new Map<string, FlowEvent[]>([
    ['chief', [message(1)]],
    ['pm', [message(2, from('chief')), message(1)]],
    ['coder', [message(3, from('pm')), message(1, { source: 'spawn' })]],
  ]);
  const store = new Map<string, unknown>();
  const reads: string[] = [];
  const fail = { list: false, read: new Set<string>(), write: new Set<string>() };
  const deps: FlowDeps = {
    kv: {
      get: async (key) => structuredClone(store.get(key)),
      set: async (key, value) => {
        if (fail.write.has(key)) throw new Error('database is locked');
        store.set(key, structuredClone(value));
      },
    },
    listThreads: async ({ archived, offset, limit }) => {
      if (fail.list) throw new Error('server restarting');
      return [...threads.values()]
        .filter((thread) => (thread.archivedAt !== null) === archived)
        .slice(offset, offset + limit);
    },
    listMessages: async ({ threadId, afterSeq, beforeSeq, limit }) => {
      reads.push(threadId);
      if (fail.read.has(threadId)) throw new Error('thread not found');
      return (events.get(threadId) ?? [])
        .filter((event) => event.seq > afterSeq && (beforeSeq === undefined || event.seq < beforeSeq))
        .slice(0, limit);
    },
    warn: () => {},
  };
  const snapshot = () => store.get(FLOW_SNAPSHOT_KEY) as FlowSnapshot | undefined;
  const links = () =>
    Object.fromEntries((snapshot()?.links ?? []).map((link) => [`${link.from}>${link.to}`, link.count]));
  /** A new message, as BB records it: a higher sequence number and a new `updatedAt` on the thread. */
  const send = (threadId: string, event: FlowEvent, at = event.createdAt) => {
    events.set(threadId, [event, ...(events.get(threadId) ?? [])]);
    threads.get(threadId)!.updatedAt = at;
  };
  return { threads, events, store, reads, fail, deps, snapshot, links, send };
}

test('a run counts new messages, publishes the graph, and reads only threads that changed since the last run', async () => {
  const { deps, reads, links, snapshot, send, store } = world();
  expect(await syncMessageFlow(deps, NOW, never)).toMatchObject({ waiting: 0 });
  // The PM started the Coder (the Coder has a parent), so the Coder's first prompt is the PM's message.
  expect(links()).toEqual({ 'you>chief': 1, 'you>pm': 1, 'chief>pm': 1, 'pm>coder': 2 });
  expect(snapshot()?.asOf).toBe(NOW);
  expect(reads.sort()).toEqual(['chief', 'coder', 'pm']);

  // Nothing changed: the next run reads no thread events at all, and the graph only gets a new time.
  reads.length = 0;
  await syncMessageFlow(deps, NOW + 5 * 60_000, never);
  expect(reads).toEqual([]);
  expect(snapshot()?.asOf).toBe(NOW + 5 * 60_000);

  // One new message: only that thread is read, from its cursor, and the message counts once.
  send('coder', message(9, from('pm'), NOW + 6 * 60_000));
  await syncMessageFlow(deps, NOW + 10 * 60_000, never);
  await syncMessageFlow(deps, NOW + 15 * 60_000, never);
  expect(reads).toEqual(['coder']);
  expect(links()['pm>coder']).toBe(3);
  expect((store.get(FLOW_STATE_KEY) as { threads: Record<string, { seq: number }> }).threads.coder!.seq).toBe(9);
});

test('a failed run keeps the last good graph, and the next run catches up', async () => {
  const { deps, fail, links, snapshot, send, store } = world();
  await syncMessageFlow(deps, NOW, never);
  const good = structuredClone(snapshot());
  const savedState = structuredClone(store.get(FLOW_STATE_KEY));
  send('pm', message(7, {}, NOW + 60_000));

  // BB cannot list threads.
  fail.list = true;
  await expect(syncMessageFlow(deps, NOW + 5 * 60_000, never)).rejects.toThrow('server restarting');
  expect(snapshot()).toEqual(good);
  fail.list = false;
  // The counts cannot be saved: nothing is published from counts that were not kept.
  fail.write.add(FLOW_STATE_KEY);
  await expect(syncMessageFlow(deps, NOW + 6 * 60_000, never)).rejects.toThrow('database is locked');
  expect(snapshot()).toEqual(good);
  expect(store.get(FLOW_STATE_KEY)).toEqual(savedState);
  fail.write.clear();
  // The graph cannot be saved: the counts are, and the old graph stays.
  fail.write.add(FLOW_SNAPSHOT_KEY);
  await expect(syncMessageFlow(deps, NOW + 7 * 60_000, never)).rejects.toThrow('database is locked');
  expect(snapshot()).toEqual(good);
  fail.write.clear();
  // The run was interrupted (the plugin reloaded) before it saved anything.
  const stopped = new AbortController();
  stopped.abort();
  await expect(syncMessageFlow(deps, NOW + 8 * 60_000, stopped.signal)).rejects.toThrow();
  expect(snapshot()).toEqual(good);

  // The next good run has the new message exactly once.
  await syncMessageFlow(deps, NOW + 10 * 60_000, never);
  expect(links()['you>pm']).toBe(2);
  expect(snapshot()?.asOf).toBe(NOW + 10 * 60_000);
});

test('one unreadable thread does not stop the others, and is read again later', async () => {
  const { deps, fail, links, reads } = world();
  fail.read.add('pm');
  await syncMessageFlow(deps, NOW, never);
  expect(links()).toEqual({ 'you>chief': 1, 'pm>coder': 2 });
  fail.read.clear();
  reads.length = 0;
  await syncMessageFlow(deps, NOW + 5 * 60_000, never);
  expect(reads).toEqual(['pm']);
  expect(links()).toEqual({ 'you>chief': 1, 'you>pm': 1, 'chief>pm': 1, 'pm>coder': 2 });
});

test('a damaged cache rebuilds itself, and the old graph stays until the rebuild is complete', async () => {
  const { deps, threads, events, store, snapshot, links, reads } = world();
  await syncMessageFlow(deps, NOW, never);
  const good = structuredClone(snapshot());
  // More changed threads than one run reads.
  for (let index = 0; index < MAX_THREADS_PER_RUN + 5; index++) {
    threads.set(`w${index}`, listed(`w${index}`, `Worker ${index}`, 'pm'));
    events.set(`w${index}`, [message(1, from('pm'))]);
  }
  store.set(FLOW_STATE_KEY, '{ not the saved counts');
  reads.length = 0;

  const first = await syncMessageFlow(deps, NOW + 60_000, never);
  expect(first).toMatchObject({ waiting: 8, snapshot: null });
  expect(reads).toHaveLength(MAX_THREADS_PER_RUN);
  // A half-built graph would show fewer messages than there were, so the last full one is still served.
  expect(snapshot()).toEqual(good);

  const second = await syncMessageFlow(deps, NOW + 2 * 60_000, never);
  expect(second.waiting).toBe(0);
  expect(reads).toHaveLength(MAX_THREADS_PER_RUN + 8);
  expect(links()).toMatchObject({
    'you>chief': 1,
    'you>pm': 1,
    'chief>pm': 1,
    'pm>coder': 2,
    'pm>w0': 1,
    [`pm>w${MAX_THREADS_PER_RUN + 4}`]: 1,
  });
});

test('a long thread is read newest first and only as far back as the window', async () => {
  const { deps, events, threads, links } = world();
  // 150 messages in the window, then 400 older ones that must not be read.
  const inWindow = Array.from({ length: 150 }, (_, index) => message(1000 - index, {}, NOW - (index + 1) * 60_000));
  const old = Array.from({ length: 400 }, (_, index) => message(800 - index, {}, NOW - 8 * 24 * HOUR - index));
  events.set('chief', [...inWindow, ...old]);
  threads.get('chief')!.updatedAt = NOW;
  const pages: number[] = [];
  const listMessages = deps.listMessages;
  deps.listMessages = async (args) => {
    const rows = await listMessages(args);
    if (args.threadId === 'chief') pages.push(rows.length);
    return rows;
  };
  await syncMessageFlow(deps, NOW, never);
  expect(links()['you>chief']).toBe(150);
  // 20, 100, then the page that reaches the first message older than the window.
  expect(pages).toEqual([20, 100, 100]);
});

test('a page of very long messages that BB refuses is read again in smaller pages', async () => {
  const { deps, events, threads, links } = world();
  events.set(
    'chief',
    Array.from({ length: 30 }, (_, index) => message(100 - index, {}, NOW - (index + 1) * 60_000)),
  );
  threads.get('chief')!.updatedAt = NOW;
  const asked: number[] = [];
  const listMessages = deps.listMessages;
  // BB answers at most six of these messages at once.
  deps.listMessages = async (args) => {
    if (args.threadId !== 'chief') return listMessages(args);
    asked.push(args.limit);
    if (args.limit > 6)
      throw Object.assign(new Error('HTTP 413: Event response exceeds the 8 MiB limit'), { status: 413 });
    return listMessages(args);
  };
  await syncMessageFlow(deps, NOW, never);
  expect(links()['you>chief']).toBe(30);
  expect(asked).toEqual([20, 10, 5, 5, 5, 5, 5, 5, 5]);
  // Any other failure is not retried at a smaller size.
  deps.listMessages = async () => {
    throw new Error('HTTP 500');
  };
  threads.get('chief')!.updatedAt = NOW + 1;
  await syncMessageFlow(deps, NOW + 60_000, never);
  expect(links()['you>chief']).toBe(30);
});

test('a thread whose parent was archived keeps that parent; one that was moved out does not', () => {
  const saved = {
    title: 'Helper',
    parent: 'coder',
    source: null,
    hidden: false,
    archived: false,
    origin: null,
    seq: 1,
    updatedAt: 1,
  };
  expect(threadFacts(listed('helper', 'Helper'), saved, () => true).parent).toBe('coder');
  expect(threadFacts(listed('helper', 'Helper'), saved, () => false).parent).toBeNull();
  expect(threadFacts(listed('helper', 'Helper', 'pm'), saved, () => true).parent).toBe('pm');
  expect(
    threadFacts(
      listed('chat', null as never, null, {
        titleFallback: 'why?',
        visibility: 'hidden',
        sourceThreadId: 'coder',
        originPluginId: 'agent-harness',
        archivedAt: 5,
      }),
      undefined,
      () => true,
    ),
  ).toEqual({ title: 'why?', parent: null, source: 'coder', hidden: true, archived: true, origin: 'agent-harness' });
});

test("the view's read returns the cached graph, and no graph at all never fails it", async () => {
  const { bb, harness } = createFakePluginHost({ pluginId: 'agent-harness' });
  try {
    await plugin(bb);
    const call = harness.behavior.callRpc as (
      method: string,
      input: unknown,
    ) => Promise<{ snapshot: FlowSnapshot | null }>;
    // Before the first run, and with a damaged saved graph.
    expect(await call('messageFlow', {})).toEqual({ snapshot: null });
    await bb.storage.kv.set(FLOW_SNAPSHOT_KEY, { version: 1, links: 'damaged' });
    expect(await call('messageFlow', {})).toEqual({ snapshot: null });
    const snapshot: FlowSnapshot = {
      version: 1,
      asOf: NOW,
      managers: [],
      threads: [{ id: 'a', title: 'A', group: 'other', archived: false }],
      links: [{ from: YOU, to: 'a', count: 3 }],
    };
    await bb.storage.kv.set(FLOW_SNAPSHOT_KEY, snapshot);
    expect(await call('messageFlow', {})).toEqual({ snapshot });
    // The saved graph is damaged later: the last one this server read is still served.
    await bb.storage.kv.set(FLOW_SNAPSHOT_KEY, 'damaged');
    expect(await call('messageFlow', {})).toEqual({ snapshot });
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('the message flow job reads no thread events while the Decisions tab is turned off, and starts when it is turned on', async () => {
  const { bb, harness } = createFakePluginHost({
    pluginId: 'agent-harness',
    sdk: {
      threads: { list: (async () => []) as never },
    } as never,
  });
  await plugin(bb);
  await harness.behavior.setSettings({ decisions: false });
  // Off at start: a restart with the setting off waits before its first run, so it saves no progress.
  const restarted = await harness.lifecycle.reload(plugin);
  const run = restarted.harness.behavior.runService('message-flow');
  const ran = async () => (await restarted.bb.storage.kv.get(FLOW_STATE_KEY)) !== undefined;
  try {
    await Bun.sleep(50);
    expect(await ran()).toBe(false);
    await restarted.harness.behavior.setSettings({ decisions: true });
    for (let tries = 0; tries < 100 && !(await ran()); tries++) await Bun.sleep(10);
    expect(await ran()).toBe(true);
  } finally {
    run.controller.abort();
    await run.done;
    await restarted.harness.lifecycle.dispose();
  }
});
