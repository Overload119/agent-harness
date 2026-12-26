import { expect, test } from 'bun:test';
import { BELOW_OPEN_LIMIT, orgBelow, orgBelowRows, orgRows, orgTree } from './org-model';

const thread = (id: string, displayTitle: string, parentThreadId: string | null = null, extra: object = {}) => ({
  id,
  displayTitle,
  parentThreadId,
  isHidden: false,
  isArchived: false,
  hasPendingInteraction: false,
  queuedWork: 'none' as const,
  isUnread: false,
  status: 'idle' as const,
  runtimeStatus: 'idle' as const,
  latestAttentionAt: 1,
  updatedAt: 1,
  ...extra,
});
const running = { status: 'active' as const, runtimeStatus: 'active' as const };

test('the org tree counts direct reports, everyone below, running threads and open decisions', () => {
  const tree = orgTree(
    [
      thread('chief', 'Chief of Staff: Operations'),
      thread('search', 'PM: Search', 'chief'),
      thread('coder', 'Coder: Search', 'search', running),
      thread('analyst', 'Analyst: Search', 'search'),
      thread('helper', 'Helper', 'coder', { hasPendingInteraction: true }),
      thread('feed', 'PM: Feed', 'chief'),
      thread('aide', 'Researcher', 'chief', running),
      // A side chat and an archived branch are left out; work below an archived thread starts its own tree.
      thread('chat', 'Side chat', 'search', { isHidden: true }),
      thread('old', 'Old', 'search', { isArchived: true }),
      thread('orphan', 'Orphaned parent', 'old'),
      thread('leaf', 'Leaf', 'orphan'),
      thread('adhoc', 'adhoc/some-branch'),
      thread('explain', 'Explain this', 'adhoc'),
      thread('solo', 'A lone thread'),
      thread('emptyPm', 'PM: New'),
    ],
    new Map([
      ['helper', 2],
      ['feed', 1],
      ['solo', 5],
    ]),
  );
  const shape = (node: (typeof tree.roots)[number]): unknown => [
    node.thread.id,
    node.direct,
    node.total,
    node.working,
    node.decisions,
    node.state,
    node.children.map(shape),
  ];
  expect(tree.roots.map(shape)).toEqual([
    [
      'chief',
      3,
      6,
      2,
      3,
      'idle',
      [
        // Managers first, larger team first; then the other reports.
        [
          'search',
          2,
          3,
          1,
          2,
          'idle',
          [
            ['coder', 1, 1, 0, 2, 'working', [['helper', 0, 0, 0, 2, 'needs-you', []]]],
            ['analyst', 0, 0, 0, 0, 'idle', []],
          ],
        ],
        ['feed', 0, 0, 0, 1, 'idle', []],
        ['aide', 0, 0, 0, 0, 'working', []],
      ],
    ],
    // A manager with nobody below it is still part of the hierarchy.
    ['emptyPm', 0, 0, 0, 0, 'idle', []],
    ['adhoc', 1, 1, 0, 0, 'idle', [['explain', 0, 0, 0, 0, 'idle', []]]],
    ['orphan', 1, 1, 0, 0, 'idle', [['leaf', 0, 0, 0, 0, 'idle', []]]],
  ]);
  expect([tree.threads, tree.leads, tree.working, tree.unattached]).toEqual([12, 5, 2, 1]);
  // Cyclic parent links list each thread once and end.
  expect(orgTree([thread('a', 'PM: a', 'b'), thread('b', 'b', 'a')]).threads).toBe(0);
});

test('org rows open only what the caller opens and cap a long team', () => {
  const team = [
    thread('pm', 'PM: Big'),
    ...Array.from({ length: 11 }, (_, index) =>
      thread(`w${String(index).padStart(2, '0')}`, `Worker ${String(index).padStart(2, '0')}`, 'pm'),
    ),
  ];
  const { roots } = orgTree(team);
  const ids = (rows: ReturnType<typeof orgRows<(typeof team)[number]>>) =>
    rows.map((row) => (row.kind === 'node' ? row.node.thread.id : `more:${row.count}`));
  expect(ids(orgRows(roots, () => false, new Set()))).toEqual(['pm']);
  expect(ids(orgRows(roots, () => true, new Set()))).toEqual([
    'pm',
    'w00',
    'w01',
    'w02',
    'w03',
    'w04',
    'w05',
    'w06',
    'w07',
    'more:11',
  ]);
  expect(orgRows(roots, () => true, new Set(['pm']))).toHaveLength(12);
  // Nine reports are all shown: a button would hide only one row.
  expect(orgRows(orgTree(team.slice(0, 10)).roots, () => true, new Set())).toHaveLength(10);
});

test('the threads below one thread are cut from the same tree, without hidden or archived threads', () => {
  const threads = [
    thread('chief', 'Chief of Staff: Operations'),
    thread('search', 'PM: Search', 'chief'),
    thread('coder', 'Coder: Search', 'search', running),
    thread('analyst', 'Analyst: Search', 'search'),
    thread('helper', 'Helper', 'coder', { hasPendingInteraction: true }),
    thread('chat', 'Side chat', 'search', { isHidden: true }),
    thread('old', 'Old', 'search', { isArchived: true }),
    thread('orphan', 'Orphaned parent', 'old'),
    thread('solo', 'A lone thread'),
  ];
  const shape = (node: NonNullable<ReturnType<typeof orgBelow<(typeof threads)[number]>>>): unknown => [
    node.thread.id,
    node.state,
    node.total,
    node.children.map(shape),
  ];
  // The same nodes, order, states and counts as the Hierarchy view's tree.
  expect(shape(orgBelow(threads, 'search')!)).toEqual([
    'search',
    'idle',
    3,
    [
      ['coder', 'working', 1, [['helper', 'needs-you', 0, []]]],
      ['analyst', 'idle', 0, []],
    ],
  ]);
  expect(shape(orgBelow(threads, 'search')!)).toEqual(shape(orgTree(threads).roots[0]!.children[0]!));
  expect(orgBelow(threads, 'search')!.working).toBe(1);
  // No thread below: a leaf, a lone thread, a thread with only a side chat, and an unknown ID.
  expect(orgBelow(threads, 'helper')).toBeNull();
  expect(orgBelow(threads, 'solo')).toBeNull();
  expect(
    orgBelow([thread('main', 'Main'), thread('chat', 'Side chat', 'main', { isHidden: true })], 'main'),
  ).toBeNull();
  expect(orgBelow(threads, 'missing')).toBeNull();
  // A hidden or archived thread is in no tree; the visible threads it started are still listed below it.
  expect(shape(orgBelow(threads, 'old')!)).toEqual(['old', 'idle', 1, [['orphan', 'idle', 0, []]]]);
});

test('rows below a thread leave out its own row, open a small tree fully and a large tree one level', () => {
  const small = [
    thread('pm', 'PM: Small'),
    thread('coder', 'Coder', 'pm'),
    thread('helper', 'Helper', 'coder'),
    thread('deep', 'Deep', 'helper'),
  ];
  const rows = (threads: typeof small, toggled = new Map<string, boolean>(), showAll = new Set<string>()) =>
    orgBelowRows(orgBelow(threads, 'pm')!, toggled, showAll).map((row) =>
      row.kind === 'node' ? `${row.depth}:${row.node.thread.id}` : `${row.depth}:more:${row.count}`,
    );
  expect(rows(small)).toEqual(['0:coder', '1:helper', '2:deep']);
  expect(rows(small, new Map([['coder', false]]))).toEqual(['0:coder']);
  // More than BELOW_OPEN_LIMIT threads below: only the direct children, capped like the Hierarchy view.
  const large = [
    thread('pm', 'PM: Large'),
    ...Array.from({ length: 11 }, (_, index) =>
      thread(`w${String(index).padStart(2, '0')}`, `Worker ${String(index).padStart(2, '0')}`, 'pm'),
    ),
    thread('x1', 'Under worker', 'w00'),
    thread('x2', 'Under worker 2', 'w00'),
  ];
  expect(orgBelow(large, 'pm')!.total).toBe(BELOW_OPEN_LIMIT + 1);
  expect(rows(large)).toEqual(['0:w00', '0:w01', '0:w02', '0:w03', '0:w04', '0:w05', '0:w06', '0:w07', '0:more:11']);
  expect(rows(large, new Map([['w00', true]]), new Set(['pm']))).toHaveLength(13);
});
