import { beforeEach, expect, test } from 'bun:test';
import {
  lockRound,
  marksFromReply,
  noteBlock,
  noteOpened,
  openRound,
  replyText,
  resetRoundsForTest,
  roundNumber,
  roundView,
  setMark,
} from './marks';

const M = 'msg_round';
beforeEach(() => {
  resetRoundsForTest();
  for (let index = 0; index < 5; index += 1) noteBlock(M, index);
});

test('an answer can be marked only after it was opened, and only in a message with a marks line', () => {
  noteOpened(M, 0);
  // No marks line has read its state yet: the round is not open.
  expect(setMark(M, 0, 'got')).toBe(false);
  openRound(M);
  expect(setMark(M, 1, 'got')).toBe(false);
  expect(roundView(M).marks.size).toBe(0);
  expect(setMark(M, 0, 'got')).toBe(true);
  noteOpened(M, 1);
  expect(setMark(M, 1, 'missed')).toBe(true);
  // A block the message does not have is refused.
  expect(setMark(M, 7, 'got')).toBe(false);
  expect([...roundView(M).marks]).toEqual([
    [0, 'got'],
    [1, 'missed'],
  ]);
});

test('a mark can change or be cleared until the round is locked', () => {
  openRound(M);
  noteOpened(M, 2);
  expect(setMark(M, 2, 'got')).toBe(true);
  expect(setMark(M, 2, 'missed')).toBe(true);
  expect(roundView(M).marks.get(2)).toBe('missed');
  expect(setMark(M, 2, null)).toBe(true);
  expect(roundView(M).marks.has(2)).toBe(false);
  setMark(M, 2, 'got');
  lockRound(M);
  expect(setMark(M, 2, 'missed')).toBe(false);
  expect(roundView(M).marks.get(2)).toBe('got');
  // A locked round stays locked when the marks line mounts again.
  openRound(M);
  expect(roundView(M).status).toBe('locked');
});

test('the reply names every answer: got it, missed, and not marked', () => {
  const marks = new Map([
    [0, 'got'],
    [2, 'got'],
    [1, 'missed'],
  ] as const);
  expect(replyText('2', 5, marks)).toBe('Round 2 marks: got it 1, 3; missed 2; not marked 4, 5.');
  expect(
    replyText(
      null,
      2,
      new Map([
        [0, 'got'],
        [1, 'got'],
      ] as const),
    ),
  ).toBe('Marks: got it 1, 2; missed none.');
  expect(replyText('1', 3, new Map([[1, 'missed']] as const))).toBe(
    'Round 1 marks: got it none; missed 2; not marked 1, 3.',
  );
  expect([roundNumber('2'), roundNumber(' 12 '), roundNumber('0'), roundNumber('two'), roundNumber(undefined)]).toEqual(
    ['2', '12', null, null, null],
  );
});

test('a sent reply reads back into the same marks', () => {
  const marks = new Map([
    [0, 'got'],
    [2, 'got'],
    [1, 'missed'],
  ] as const);
  expect([...marksFromReply(replyText('2', 5, marks))].sort()).toEqual([
    [0, 'got'],
    [1, 'missed'],
    [2, 'got'],
  ]);
  expect(marksFromReply('Round 3 marks: got it none; missed 1, 2.').get(1)).toBe('missed');
  expect(marksFromReply('Round 3 marks: got it 1, 2; missed none.').size).toBe(2);
  // What was sent replaces what the window held.
  openRound(M);
  noteOpened(M, 0);
  setMark(M, 0, 'got');
  lockRound(M, marksFromReply('Round 1 marks: got it 2; missed 1; not marked 3, 4, 5.'));
  expect([...roundView(M).marks].sort()).toEqual([
    [0, 'missed'],
    [1, 'got'],
  ]);
});
