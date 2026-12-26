import { expect, test } from 'bun:test';
import {
  collectThreadMessages,
  currentMessageSeq,
  filterMessages,
  loadThreadMessages,
  messageHref,
  previewText,
  type TimelineReader,
} from './messages';

const user = (seq: number, text: string, initiator = 'user') => ({
  id: `t:user-seed:${seq}`,
  kind: 'conversation',
  role: 'user',
  initiator,
  messageSeq: seq,
  sourceSeqStart: seq,
  text,
  createdAt: seq * 1000,
});
const work = (id: string, seq: number) => ({ id, kind: 'work', sourceSeqStart: seq });

test('keeps only messages the person sent, oldest first', () => {
  const data = collectThreadMessages([
    user(20, 'second'),
    user(5, 'automation', 'system'),
    { id: 'turn', kind: 'turn', sourceSeqStart: 1, children: [user(1, 'first'), work('w1', 2)] },
    user(30, 'from agent', 'agent'),
  ]);
  expect(data.messages.map((m) => [m.seq, m.text])).toEqual([
    [1, 'first'],
    [20, 'second'],
  ]);
  expect(data.rowSeqs.get('w1')).toBe(2);
});

test('pages backward through the timeline and stops at the end', async () => {
  const calls: (string | undefined)[] = [];
  const read: TimelineReader = async (args) => {
    calls.push(args.beforeAnchorSeq);
    expect(args.deferContent).toBe('true');
    return args.beforeAnchorSeq === undefined
      ? { rows: [user(50, 'newest')], timelinePage: { olderCursor: { anchorId: 'a', anchorSeq: 50 } } }
      : { rows: [user(1, 'oldest'), user(50, 'newest')], timelinePage: { olderCursor: null } };
  };
  const data = await loadThreadMessages(read, 't');
  expect(calls).toEqual([undefined, '50']);
  expect(data.messages.map((m) => m.seq)).toEqual([1, 50]);
});

test('stops when a cursor does not move backward', async () => {
  let count = 0;
  const read: TimelineReader = async () => {
    count++;
    return { rows: [], timelinePage: { olderCursor: { anchorId: 'a', anchorSeq: 9 } } };
  };
  await loadThreadMessages(read, 't');
  expect(count).toBe(2);
});

test('current message is the newest one at or above the reading line', () => {
  const data = collectThreadMessages([user(1, 'a'), work('w2', 2), user(10, 'b'), work('w11', 11), work('w12', 12)]);
  const rows = [
    { rowId: 't:user-seed:10', top: 50 },
    { rowId: 'w11', top: 150 },
    { rowId: 'w12', top: 400 },
  ];
  expect(currentMessageSeq(data, rows, 200)).toBe(10);
  // Only work rows from the first turn are rendered: map them back to message 1.
  expect(currentMessageSeq(data, [{ rowId: 'w2', top: -500 }], 200)).toBe(1);
  // Rows from another thread are ignored.
  expect(currentMessageSeq(data, [{ rowId: 'other', top: 0 }], 200)).toBeNull();
});

test("builds BB's message link on the current thread path", () => {
  expect(messageHref('/projects/p1/threads/t', 't', 'p1', 42)).toBe('/projects/p1/threads/t#msg=42');
  expect(messageHref('/threads/t/', 't', null, 3)).toBe('/threads/t#msg=3');
  expect(messageHref('/settings', 't', 'p1', 3)).toBe('/projects/p1/threads/t#msg=3');
});

test('filters on every word and previews compactly', () => {
  const data = collectThreadMessages([user(1, 'Fix the Cmd+R plugin'), user(2, 'deploy the plugin')]);
  expect(filterMessages(data.messages, 'plugin fix').map((m) => m.seq)).toEqual([1]);
  expect(previewText('  a\n\n b ')).toBe('a b');
  expect(previewText(' ')).toBe('(attachment only)');
});
