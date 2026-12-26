import { expect, test } from 'bun:test';
import {
  YOU,
  MAX_BUBBLES,
  MAX_PERIOD_SECONDS,
  OTHER,
  STARTER,
  TRAVEL_SECONDS,
  buildSnapshot,
  countEvents,
  emptyFlowState,
  flowGraph,
  flowSnapshotSchema,
  laneMotion,
  messageSender,
  parseFlowState,
  pruneFlowState,
  type FlowFacts,
  type FlowSnapshot,
} from './message-flow-model';

const HOUR = 3_600_000;
const NOW = 500_000 * HOUR;
const text = (value: string, extra: object = {}) => [{ type: 'text', text: value, mentions: [], ...extra }];
const turn = (data: object) => ({
  direction: 'outbound',
  source: 'tell',
  initiator: 'user',
  senderThreadId: null,
  systemMessageKind: 'unlabeled',
  input: text('please check this'),
  ...data,
});
const facts = (title: string, parent: string | null = null, extra: Partial<FlowFacts> = {}): FlowFacts => ({
  title,
  parent,
  source: null,
  hidden: false,
  archived: false,
  origin: null,
  ...extra,
});

test('only a message that a person or an agent chose to send has a sender', () => {
  const plain = { sourceThreadId: null };
  const sender = (data: object, thread = plain) => messageSender(turn(data), thread);
  // The user typing in a thread, steering a running turn, and attaching an image with no text.
  expect(sender({})).toBe(YOU);
  expect(sender({ target: { kind: 'steer' } })).toBe(YOU);
  expect(sender({ input: [{ type: 'localImage', path: '/tmp/shot.png' }] })).toBe(YOU);
  // A decision answer and a side chat question are sent by a plugin for the user.
  expect(
    sender({
      originPluginId: 'agent-harness',
      input: text('[Decision dec_1a2b3c4d answered by the user]\nAnswer: Ship it'),
    }),
  ).toBe(YOU);
  expect(
    sender({ originPluginId: 'agent-harness', source: 'spawn', input: text('what are the current reviewers?') }),
  ).toBe(YOU);
  // `bb thread tell` from another thread names its sender.
  expect(
    sender({
      initiator: 'agent',
      senderThreadId: 'thr_pm',
      input: text('[bb message from thread:thr_pm]\n\nGood work on the change.'),
    }),
  ).toBe('thr_pm');
  // The prompt that starts a thread: BB does not record who ran `bb thread spawn`, so it is resolved later from the parent.
  expect(sender({ source: 'spawn', input: text('You are a Coder for the Search project.') })).toBe(STARTER);
  // A side chat's first message is recorded as sent by the thread it forks, but the user wrote it.
  expect(
    sender(
      {
        initiator: 'agent',
        source: 'spawn',
        senderThreadId: 'thr_source',
        input: [...text('Replying to this earlier message', { visibility: 'agent-only' }), ...text('why?')],
      },
      { sourceThreadId: 'thr_source' },
    ),
  ).toBe(YOU);

  // Automatic notices: a child finished, threads were reparented.
  expect(
    sender({
      initiator: 'system',
      systemMessageKind: 'child-completed',
      input: text('[bb system]\n\n@thread:thr_x completed'),
    }),
  ).toBeNull();
  expect(
    sender({
      initiator: 'system',
      systemMessageKind: 'ownership-assigned',
      input: text('[bb system]\n\n@thread:thr_x is now a child of this thread.'),
    }),
  ).toBeNull();
  // A script or an automation with no sending thread.
  expect(sender({ initiator: 'agent', senderThreadId: null })).toBeNull();
  // Programs that BB records as the user: an automation, and scripts that start with a marker.
  expect(
    sender({ originPluginId: 'automations', input: text('[bb automation due:auto_nightly01]\n\nNightly check') }),
  ).toBeNull();
  expect(sender({ input: text('[bb automation due:auto_review01]\n\nRun a read-only dry-run review') })).toBeNull();
  expect(sender({ input: text('NIGHTLY_REPORT:b92ddd3d-86eb\nDRY RUN') })).toBeNull();
  expect(sender({ input: text('[deploy watch] the release finished') })).toBeNull();
  // Another plugin that sends for itself is a program.
  expect(sender({ originPluginId: 'some-other-plugin', input: text('Status update') })).toBeNull();
  // The user's own text that only looks similar: a Markdown link, a pasted chat time, an app id, a plain sentence.
  expect(sender({ input: text('[#123](https://example.com/pulls/123) is this ready?') })).toBe(YOU);
  expect(sender({ input: text('[10:42 AM] Dana: can we ship this today?') })).toBe(YOU);
  expect(sender({ input: text('AEQASMMTL what does this one do?') })).toBe(YOU);
  expect(sender({ input: text('Merge conflict: what should we keep?') })).toBe(YOU);
  // A resend of a failed message, an empty "continue", and a damaged event.
  expect(sender({ retryOfRequestId: 'creq_1' })).toBeNull();
  expect(sender({ input: [] })).toBeNull();
  expect(sender({ input: text('   ') })).toBeNull();
  expect(messageSender(null, plain)).toBeNull();
  expect(messageSender('turn', plain)).toBeNull();
});

test('events are counted once, per hour, above the cursor and inside the window', () => {
  const state = emptyFlowState();
  const cutoff = NOW - 7 * 24 * HOUR;
  const events = [
    { seq: 9, createdAt: NOW - 2 * HOUR, data: turn({}) },
    { seq: 7, createdAt: NOW - 2 * HOUR - 60_000, data: turn({ initiator: 'agent', senderThreadId: 'pm' }) },
    { seq: 5, createdAt: NOW - 30 * HOUR, data: turn({}) },
    { seq: 3, createdAt: NOW - 30 * HOUR, data: turn({ initiator: 'system' }) },
    // Older than the window: read, not counted.
    { seq: 1, createdAt: cutoff - 1, data: turn({}) },
  ];
  expect(countEvents(state, 'coder', facts('Coder', 'pm'), 10, events, cutoff)).toBe(3);
  expect(state.threads.coder).toMatchObject({ seq: 9, updatedAt: 10, parent: 'pm' });
  expect(state.counts).toEqual({
    'you>coder': { [String(500_000 - 2)]: 1, [String(500_000 - 30)]: 1 },
    'pm>coder': { [String(500_000 - 3)]: 1 },
  });
  // The same events again, plus one new one: only the new one counts.
  expect(
    countEvents(
      state,
      'coder',
      facts('Coder', 'pm'),
      11,
      [{ seq: 12, createdAt: NOW - HOUR, data: turn({}) }, ...events],
      cutoff,
    ),
  ).toBe(1);
  expect(state.threads.coder).toMatchObject({ seq: 12, updatedAt: 11 });
  // A thread does not message itself.
  expect(
    countEvents(
      state,
      'coder',
      facts('Coder', 'pm'),
      12,
      [{ seq: 13, createdAt: NOW, data: turn({ initiator: 'agent', senderThreadId: 'coder' }) }],
      cutoff,
    ),
  ).toBe(0);

  // The window slides: 29 hours later the older message has left it, with no event read.
  const later = NOW + (7 * 24 - 30 + 1) * HOUR;
  pruneFlowState(state, later);
  expect(state.counts['you>coder']).toEqual({ [String(500_000 - 2)]: 1, [String(500_000 - 1)]: 1 });
  // A thread that is no longer read stays while a count still names it, then goes.
  pruneFlowState(state, later + 40 * HOUR);
  expect(state.counts).toEqual({});
  expect(state.threads).toEqual({});
});

test('a damaged or missing cache starts again from nothing', () => {
  expect(parseFlowState(undefined)).toEqual(emptyFlowState());
  expect(parseFlowState('not json')).toEqual(emptyFlowState());
  expect(parseFlowState({ version: 1, threads: { a: { title: 5 } }, counts: {} })).toEqual(emptyFlowState());
  expect(parseFlowState({ version: 2, threads: {}, counts: {} })).toEqual(emptyFlowState());
  const state = emptyFlowState();
  countEvents(state, 'a', facts('A'), 1, [{ seq: 1, createdAt: NOW, data: turn({}) }], 0);
  expect(parseFlowState(JSON.parse(JSON.stringify(state)))).toEqual(state);
});

/** Chief of Staff → PM: Search → Coder (with a side chat, and an archived helper below it); PM: Feed; a loose thread. */
function world() {
  const live = new Map<string, FlowFacts>([
    ['chief', facts('Chief of Staff: Operations')],
    ['search', facts('PM: Search', 'chief')],
    ['feed', facts('🛠️ PM: Feed', 'chief')],
    ['coder', facts('Coder: Search', 'search')],
    ['chat', facts('New chat', null, { hidden: true, source: 'coder', origin: 'agent-harness' })],
    ['loose', facts('Scratch')],
    ['child', facts('New child', 'loose', { origin: 'agent-harness' })],
  ]);
  const state = emptyFlowState();
  const add = (sender: string, receiver: string, count: number, hoursAgo = 1) => {
    const hours = (state.counts[`${sender}>${receiver}`] ??= {});
    hours[String(500_000 - hoursAgo)] = (hours[String(500_000 - hoursAgo)] ?? 0) + count;
  };
  return { live, state, add };
}

test('the graph folds side chats into their thread, names who started a thread, and places each thread under its manager', () => {
  const { live, state, add } = world();
  add(YOU, 'chief', 5);
  add('chief', 'search', 10);
  add('search', 'chief', 2);
  add('search', 'coder', 4);
  add('coder', 'search', 3);
  // A side chat of the Coder: the user's question counts as a message to the Coder; the Coder's own fork message does not.
  add(YOU, 'chat', 2);
  add('coder', 'chat', 1);
  // First prompts: the PM started the Coder (it has a parent); the user started the loose thread and, from the plugin, its child.
  add(STARTER, 'coder', 1);
  add(STARTER, 'loose', 1);
  add(STARTER, 'child', 1);
  // A helper that was archived and then deleted: its saved facts still place it under the Coder's PM.
  state.threads.helper = { ...facts('Helper', 'coder', { archived: true }), seq: 4, updatedAt: 1 };
  add('coder', 'helper', 6);
  // Outside the window, and from a thread nobody knows.
  add(YOU, 'feed', 9, 7 * 24 + 1);
  add('ghost', 'feed', 1);

  const snapshot = buildSnapshot(state, live, 500_000 * HOUR);
  expect(snapshot.asOf).toBe(NOW);
  expect(snapshot.managers).toEqual([
    { id: 'chief', title: 'Chief of Staff: Operations', lead: null },
    { id: 'feed', title: '🛠️ PM: Feed', lead: 'chief' },
    { id: 'search', title: 'PM: Search', lead: 'chief' },
  ]);
  expect(Object.fromEntries(snapshot.links.map((link) => [`${link.from}>${link.to}`, link.count]))).toEqual({
    'chief>search': 10,
    'coder>helper': 6,
    'you>chief': 5,
    'search>coder': 5,
    'coder>search': 3,
    'you>coder': 2,
    'search>chief': 2,
    'you>child': 1,
    'you>loose': 1,
    'ghost>feed': 1,
  });
  expect(Object.fromEntries(snapshot.threads.map((thread) => [thread.id, [thread.group, thread.archived]]))).toEqual({
    chief: ['chief', false],
    search: ['search', false],
    feed: ['feed', false],
    coder: ['search', false],
    helper: ['search', true],
    loose: [OTHER, false],
    child: [OTHER, false],
    ghost: [OTHER, true],
  });
  expect(snapshot.threads.find((thread) => thread.id === 'ghost')?.title).toBe('Removed thread');
});

test('a closed manager stands for its threads; an open one shows the busiest and folds the rest', () => {
  const { live, state, add } = world();
  add(YOU, 'chief', 5);
  add('chief', 'search', 10);
  add('search', 'coder', 4);
  add('coder', 'search', 3);
  add(YOU, 'coder', 2);
  add(STARTER, 'loose', 1);
  // Eleven more workers under the PM, busiest first.
  for (let index = 0; index < 11; index++) {
    live.set(`w${index}`, facts(`Worker ${index}`, 'search'));
    add('search', `w${index}`, 20 - index);
  }
  const snapshot = buildSnapshot(state, live, NOW);

  const closed = flowGraph(snapshot, new Set());
  expect(closed.nodes.map((node) => [node.id, node.kind, node.threads, node.inside])).toEqual([
    [YOU, 'you', 0, 0],
    ['chief', 'manager', 1, 0],
    ['feed', 'manager', 1, 0],
    ['search', 'manager', 13, 7 + 165],
    [OTHER, 'other', 1, 0],
  ]);
  expect(closed.lanes).toEqual([
    { from: 'chief', to: 'search', count: 10 },
    { from: YOU, to: 'chief', count: 5 },
    { from: YOU, to: 'search', count: 2 },
    { from: YOU, to: OTHER, count: 1 },
  ]);

  const open = flowGraph(snapshot, new Set(['search']));
  const shown = open.nodes.filter((node) => node.group === 'search');
  // The manager, its eight busiest threads, and one node for the other four.
  expect(shown.map((node) => node.id)).toEqual([
    'search',
    'w0',
    'w1',
    'w2',
    'w3',
    'w4',
    'w5',
    'w6',
    'w7',
    'search:rest',
  ]);
  expect(shown.at(-1)).toMatchObject({ kind: 'rest', label: '4 more threads', threads: 4 });
  expect(shown[1]).toMatchObject({ kind: 'thread', label: 'Worker 0', threadId: 'w0' });
  const lane = (from: string, to: string) => open.lanes.find((item) => item.from === from && item.to === to)?.count;
  expect(lane('search', 'w0')).toBe(20);
  // The Coder is among the folded four: its traffic moves to the "more" node, in both directions.
  expect(lane('search', 'search:rest')).toBe(4 + 12 + 11 + 10);
  expect(lane('search:rest', 'search')).toBe(3);
  expect(lane(YOU, 'search:rest')).toBe(2);
  expect(lane('chief', 'search')).toBe(10);
  // Every message is still in the graph, drawn or folded.
  const total = (graph: ReturnType<typeof flowGraph>) =>
    graph.lanes.reduce((sum, item) => sum + item.count, 0) + graph.nodes.reduce((sum, node) => sum + node.inside, 0);
  expect(total(open)).toBe(snapshot.links.reduce((sum, link) => sum + link.count, 0));
  expect(total(closed)).toBe(total(open));
});

test('bubbles per second are in proportion to messages', () => {
  const rate = (count: number, busiest: number) => {
    const motion = laneMotion(count, busiest);
    return motion.bubbles / motion.period;
  };
  // Ten messages move twice the bubbles of five, at any size.
  expect(rate(10, 80)).toBeCloseTo(2 * rate(5, 80), 10);
  expect(rate(40, 80)).toBeCloseTo(2 * rate(20, 80), 10);
  expect(rate(80, 80)).toBeCloseTo(8 * rate(10, 80), 10);
  // The busiest lane is full: MAX_BUBBLES at once, back to back.
  expect(laneMotion(80, 80)).toEqual({ bubbles: MAX_BUBBLES, period: TRAVEL_SECONDS });
  // A bubble never starts again before it has crossed.
  for (const count of [1, 3, 7, 13, 79]) expect(laneMotion(count, 80).period).toBeGreaterThanOrEqual(TRAVEL_SECONDS);
  // A very quiet lane still moves: one bubble every MAX_PERIOD_SECONDS.
  expect(laneMotion(1, 4000)).toEqual({ bubbles: 1, period: MAX_PERIOD_SECONDS });
  expect(laneMotion(0, 80)).toEqual({ bubbles: 0, period: 0 });
});

test('a saved graph with a missing part is rejected, not drawn', () => {
  expect(flowSnapshotSchema.safeParse({ version: 1, asOf: NOW, links: [] }).success).toBe(false);
  const snapshot: FlowSnapshot = { version: 1, asOf: NOW, managers: [], threads: [], links: [] };
  expect(flowSnapshotSchema.safeParse(snapshot).success).toBe(true);
});

test('the user\'s node is a generic "You", at the top of every graph', () => {
  const empty = flowGraph({ version: 1, asOf: 0, managers: [], threads: [], links: [] }, new Set());
  expect(empty.nodes).toEqual([{ id: YOU, label: 'You', kind: 'you', group: YOU, threads: 0, inside: 0 }]);
  const snapshot = flowSnapshotSchema.parse({
    version: 1,
    asOf: 0,
    managers: [{ id: 'pm', title: 'PM: Search', lead: null }],
    threads: [{ id: 'pm', title: 'PM: Search', group: 'pm', archived: false }],
    links: [{ from: YOU, to: 'pm', count: 2 }],
  });
  const graph = flowGraph(snapshot, new Set());
  expect(graph.nodes[0]).toMatchObject({ id: 'you', label: 'You', kind: 'you' });
  expect(graph.lanes).toEqual([{ from: 'you', to: 'pm', count: 2 }]);
  expect(graph.nodes.filter((node) => node.kind === 'you').map((node) => node.label)).toEqual(['You']);
});
