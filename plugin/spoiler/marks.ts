// Marks: after the user opens an answer, they say whether their prediction
// was right ("Got it") or not ("Missed"). One `::spoiler-marks` line in the
// same message sends all marks as one chat reply. This file holds the rules
// and the per-window state; marks-view.tsx and spoiler-view.tsx draw them.
import { useSyncExternalStore } from 'react';

export type Mark = 'got' | 'missed';
/**
 * - `unknown`: the message has no `::spoiler-marks` line, or its state is
 *   not read yet. Blocks show no marks.
 * - `open`: the user can mark the answers they opened.
 * - `locked`: the marks were sent, or the user replied in chat. Nothing can
 *   change.
 */
export type RoundStatus = 'unknown' | 'open' | 'locked';
type Round = {
  /** Number of spoiler blocks in the message; block `index` is question `index + 1`. */
  count: number;
  /** Blocks the user has opened at least once in this window. */
  opened: Set<number>;
  marks: Map<number, Mark>;
  status: RoundStatus;
};
export type RoundView = Readonly<Round>;

const rounds = new Map<string, Round>();
const listeners = new Set<() => void>();
const EMPTY: RoundView = { count: 0, opened: new Set(), marks: new Map(), status: 'unknown' };

function edit(messageId: string, change: (round: Round) => void) {
  const before = rounds.get(messageId) ?? EMPTY;
  // A new object per change, so a subscribed component sees a new snapshot.
  const next: Round = {
    count: before.count,
    opened: new Set(before.opened),
    marks: new Map(before.marks),
    status: before.status,
  };
  change(next);
  rounds.set(messageId, next);
  for (const listener of listeners) listener();
}

/** A spoiler block of the message exists. Blocks are counted once, by position. */
export function noteBlock(messageId: string, index: number): void {
  if ((rounds.get(messageId)?.count ?? 0) > index) return;
  edit(messageId, (round) => {
    round.count = index + 1;
  });
}

/** The user opened the block. Only an opened answer can be marked. */
export function noteOpened(messageId: string, index: number): void {
  if (rounds.get(messageId)?.opened.has(index)) return;
  edit(messageId, (round) => {
    round.opened.add(index);
  });
}

/** The marks line of the message read its state: marks can be set now. */
export function openRound(messageId: string): void {
  if ((rounds.get(messageId)?.status ?? 'unknown') !== 'unknown') return;
  edit(messageId, (round) => {
    round.status = 'open';
  });
}

/**
 * Set, change, or clear (`null`) the mark of one answer. Refused, with
 * `false`, for an answer that was never opened and for a round that is not
 * open: the user must see the answer before they judge their prediction.
 */
export function setMark(messageId: string, index: number, mark: Mark | null): boolean {
  const round = rounds.get(messageId);
  if (!round || round.status !== 'open' || !round.opened.has(index) || index >= round.count) return false;
  edit(messageId, (next) => {
    if (mark === null) next.marks.delete(index);
    else next.marks.set(index, mark);
  });
  return true;
}

/** Nothing can change any more. With `marks`, show those: they are what was sent. */
export function lockRound(messageId: string, marks?: ReadonlyMap<number, Mark>): void {
  edit(messageId, (round) => {
    round.status = 'locked';
    if (marks) round.marks = new Map(marks);
  });
}

export function roundView(messageId: string): RoundView {
  return rounds.get(messageId) ?? EMPTY;
}

export function useRound(messageId: string): RoundView {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => roundView(messageId),
    () => EMPTY,
  );
}

export function resetRoundsForTest(): void {
  rounds.clear();
}

/** The `round` attribute of the marks line: a number from 1 to 99, or nothing. */
export function roundNumber(value: string | undefined): string | null {
  return value !== undefined && /^[1-9]\d?$/.test(value.trim()) ? value.trim() : null;
}

const numbers = (list: number[]) => (list.length === 0 ? 'none' : list.join(', '));

/**
 * The chat reply for a round's marks, for example
 * `Round 2 marks: got it 1, 3; missed 2; not marked 4, 5.`
 * An answer without a mark is named as not marked; it is never counted as
 * right.
 */
export function replyText(round: string | null, count: number, marks: ReadonlyMap<number, Mark>): string {
  const all = Array.from({ length: count }, (_, index) => index);
  const pick = (mark: Mark | undefined) => all.filter((index) => marks.get(index) === mark).map((index) => index + 1);
  const unmarked = pick(undefined);
  const parts = [`got it ${numbers(pick('got'))}`, `missed ${numbers(pick('missed'))}`];
  if (unmarked.length > 0) parts.push(`not marked ${numbers(unmarked)}`);
  return `${round ? `Round ${round} marks` : 'Marks'}: ${parts.join('; ')}.`;
}

/** Read the marks back from a sent reply, to show them after a reload. */
export function marksFromReply(text: string): Map<number, Mark> {
  const marks = new Map<number, Mark>();
  const read = (word: string, mark: Mark) => {
    const match = new RegExp(`${word} ([\\d, ]+)`).exec(text);
    for (const part of match?.[1]?.split(',') ?? []) {
      const number = Number(part.trim());
      if (Number.isInteger(number) && number > 0) marks.set(number - 1, mark);
    }
  };
  read('got it', 'got');
  read('missed', 'missed');
  return marks;
}
