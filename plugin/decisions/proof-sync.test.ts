import { expect, test } from 'bun:test';
import { clipLength, stepAtTime, stepCount, stepEnd, stepProgress, stepStart, syncStep } from './proof-sync';

const v1 = { stepAt: [1.58, 7.5, 13.46] },
  v2 = { stepAt: [1.55, 6.89, 12.18] };
const at = (time: number, duration: number | null = 20, ended = false) => ({ time, duration, ended });

test("a step runs to the next step's start, and the last step to the end of the clip", () => {
  expect([
    stepCount([v1, v2]),
    stepStart(v1, 1),
    stepEnd(v1, 1, 20),
    stepEnd(v1, 2, 18.3),
    stepEnd(v1, 2, null),
  ]).toEqual([3, 7.5, 13.46, 18.3, Infinity]);
  expect([
    stepProgress(v1, at(1.58), 0),
    stepProgress(v1, at(4.54), 0),
    stepProgress(v1, at(9), 0),
    stepProgress(v1, at(0), 0),
  ]).toEqual([0, 0.5, 1, 0]);
  expect([0, 1.6, 7.49, 7.5, 19].map((time) => stepAtTime(v1, time))).toEqual([0, 0, 1, 1, 2]);
});

test('the clip that finishes a step first waits for the other, then both start the next step', () => {
  // V2 reaches its step 2 at 6.89 s while V1 is still in step 1: V2 waits.
  expect(syncStep([v1, v2], [at(6.9), at(6.88)], 0)).toEqual({ waiting: [false, true], next: 'play' });
  expect(syncStep([v1, v2], [at(3), at(3)], 0)).toEqual({ waiting: [false, false], next: 'play' });
  // Both are at the end of step 1: nobody waits, and the next step starts.
  expect(syncStep([v1, v2], [at(7.48), at(6.89)], 0)).toEqual({ waiting: [false, false], next: 'step' });
  // The last step ends where each clip ends. The shorter clip waits there for the longer one.
  expect(syncStep([v1, v2], [at(18.3, 18.3, true), at(19, 21)], 2)).toEqual({ waiting: [true, false], next: 'play' });
  expect(syncStep([v1, v2], [at(18.3, 18.3, true), at(21, 21, true)], 2)).toEqual({
    waiting: [false, false],
    next: 'end',
  });
});

test('clips without step times play as one step, each to its own end', () => {
  const plain = [{ stepAt: [] }, { stepAt: [] }];
  expect([stepCount(plain), stepStart(plain[0]!, 0)]).toEqual([1, 0]);
  expect(syncStep(plain, [at(5, 9), at(5, 12)], 0)).toEqual({ waiting: [false, false], next: 'play' });
  expect(syncStep(plain, [at(9, 9, true), at(9, 12)], 0)).toEqual({ waiting: [true, false], next: 'play' });
  expect(syncStep(plain, [at(9, 9, true), at(12, 12, true)], 0).next).toBe('end');
  // Before the browser knows a clip's length, the step has no end yet.
  expect(syncStep(plain, [at(0, null), at(0, null)], 0).next).toBe('play');
  expect(stepProgress(plain[0]!, at(0, null), 0)).toBe(0);
});

test("a clip's length reads as minutes and seconds", () => {
  expect([18.4, 21, 59.6, 125].map(clipLength)).toEqual(['0:18', '0:21', '1:00', '2:05']);
});
