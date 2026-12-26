import { afterEach, expect, setSystemTime, test } from 'bun:test';
import { createFakePluginHost } from '@get-bb/plugin-sdk/testing';
import { POINTS_MAX, type PointsEntry } from './contract';
import {
  addDays,
  clampPoints,
  currentStreak,
  dayOfWeek,
  daysBetween,
  LEDGER_DAYS_KEPT,
  localDay,
  pointsGrid,
  pointsLedger,
  pointsToast,
  POINTS_PREFIX,
  POINTS_WEEKS,
  suggestPoints,
  weekStart,
  type PointsSignals,
} from './points';

afterEach(() => {
  // Back to the real clock for the next test.
  setSystemTime();
});

// -- the suggestion ---------------------------------------------------------------------------------------------

test('a plain decision starts at 50 and each signal adds its own weight, so the same record always gets the same value', () => {
  expect(suggestPoints({})).toBe(50);
  expect(suggestPoints({ brief: '## Analysis\n\nThe suite passed.' })).toBe(100);
  expect(suggestPoints({ brief: '   ' })).toBe(50);
  expect(suggestPoints({ mocks: [{ label: 'Before' }] })).toBe(100);
  expect(suggestPoints({ options: [{}, {}] })).toBe(50);
  expect(suggestPoints({ options: [{}, {}, {}] })).toBe(75);
  expect(suggestPoints({ earlier: ['dec_1a2b3c4d'] })).toBe(75);
  expect(suggestPoints({ blocking: true })).toBe(150);
  // A product review starts at 250 instead of 50 and keeps the brief and mock additions.
  expect(suggestPoints({ review: true })).toBe(250);
  expect(suggestPoints({ review: true, brief: 'x', mocks: [{}] })).toBe(350);
  // Everything at once: 250 + 50 + 50 + 25 + 25 + 100.
  expect(
    suggestPoints({ review: true, brief: 'x', mocks: [{}], options: [{}, {}, {}], earlier: ['a'], blocking: true }),
  ).toBe(500);
  const signals: PointsSignals = { brief: 'x', options: [{}, {}, {}], blocking: true };
  expect(suggestPoints(signals)).toBe(suggestPoints(signals));
});

test('the value stays on the 0-1000 scale the card shows, and a suggestion is never 0', () => {
  expect(clampPoints(-20)).toBe(0);
  expect(clampPoints(5.4)).toBe(5);
  expect(clampPoints(5000)).toBe(POINTS_MAX);
  for (const signals of [{}, { review: true }, { brief: 'x' }, { blocking: true }])
    expect(suggestPoints(signals)).toBeGreaterThanOrEqual(5);
});

// -- local days -------------------------------------------------------------------------------------------------

test('the day is the local calendar date, and the day changes at local midnight', () => {
  expect(localDay(new Date(2026, 11, 25, 0, 0, 1))).toBe('2026-12-25');
  expect(localDay(new Date(2026, 11, 25, 23, 59, 59))).toBe('2026-12-25');
  expect(localDay(new Date(2026, 11, 26, 0, 0, 1))).toBe('2026-12-26');
  // A local date is not a UTC date on a machine that is not at UTC. Where the offset is 0 the two agree by definition.
  const justAfterMidnight = new Date(2026, 11, 25, 0, 5);
  if (justAfterMidnight.getTimezoneOffset() > 0)
    expect(localDay(justAfterMidnight)).not.toBe(justAfterMidnight.toISOString().slice(0, 10));
});

test('a day steps over month ends, year ends and daylight-saving changes without moving', () => {
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  expect(addDays('2026-03-28', 3)).toBe('2026-03-31');
  expect(addDays('2026-10-31', 2)).toBe('2026-11-02');
  expect(daysBetween('2026-12-20', '2026-12-25')).toBe(5);
  expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
  expect(dayOfWeek('2026-12-25')).toBe(5);
  expect(weekStart('2026-12-25')).toBe('2026-12-20');
});

test('the grid is 53 weeks of days, starting on a Sunday and ending with the week that holds today', () => {
  const { from, to } = pointsGrid('2026-12-25');
  expect(dayOfWeek(from)).toBe(0);
  expect([daysBetween(from, to), POINTS_WEEKS * 7 - 1]).toEqual([370, 370]);
  expect(from <= '2026-12-25' && '2026-12-25' <= to).toBe(true);
  expect(to).toBe('2026-12-26');
  // The last column is the week of today, however the year falls.
  expect(pointsGrid('2026-12-27').to).toBe('2027-01-02');
});

test('a streak counts the days up to today, or up to yesterday, and stops at the first day with nothing decided', () => {
  const days = (...values: string[]) => new Set(values);
  expect(currentStreak(days('2026-12-25', '2026-12-24', '2026-12-23'), '2026-12-25')).toBe(3);
  // Nothing decided yet today: yesterday keeps the streak alive.
  expect(currentStreak(days('2026-12-24', '2026-12-23'), '2026-12-25')).toBe(2);
  expect(currentStreak(days('2026-12-24'), '2026-12-25')).toBe(1);
  // A gap stops it, and two quiet days end it.
  expect(currentStreak(days('2026-12-25', '2026-12-23'), '2026-12-25')).toBe(1);
  expect(currentStreak(days('2026-12-23'), '2026-12-25')).toBe(0);
  expect(currentStreak(days(), '2026-12-25')).toBe(0);
});

// -- the ledger -------------------------------------------------------------------------------------------------

const host = () => createFakePluginHost({ pluginId: 'agent-harness' });
const entry = (overrides: Partial<PointsEntry> = {}): PointsEntry => ({
  decisionId: 'dec_1a2b3c4d',
  day: '2026-12-25',
  projectId: 'project-1',
  points: 120,
  kind: 'decision' as const,
  decidedAt: Date.UTC(2026, 11, 25, 9),
  ...overrides,
});

test('one decision is one entry, whatever happens after it: a second award cannot count twice or change it', async () => {
  const { bb, harness } = host();
  try {
    const ledger = pointsLedger(bb);
    expect(await ledger.award(entry())).toBe(true);
    expect(await ledger.award(entry())).toBe(false);
    expect(await ledger.award(entry({ points: 900, day: '2026-12-24' }))).toBe(false);
    const keys = await bb.storage.kv.list(POINTS_PREFIX);
    expect(keys).toEqual(['decision-points:2026-12-25:dec_1a2b3c4d']);
    expect(await bb.storage.kv.get(keys[0]!)).toEqual(entry());
    // A different decision is its own entry, even on the same day.
    expect(await ledger.award(entry({ decisionId: 'dec_9f9f9f9f' }))).toBe(true);
    expect(await bb.storage.kv.list(POINTS_PREFIX)).toHaveLength(2);
  } finally {
    await harness.lifecycle.dispose();
  }
});

test("the read path groups a range's days with their points and their project, and totals the whole ledger", async () => {
  const { bb, harness } = host();
  try {
    const ledger = pointsLedger(bb);
    await ledger.award(entry({ decisionId: 'dec_00000001', day: '2026-12-24', points: 50 }));
    await ledger.award(entry({ decisionId: 'dec_00000002', day: '2026-12-25', points: 120 }));
    await ledger.award(entry({ decisionId: 'dec_00000003', day: '2026-12-25', points: 250, kind: 'review' }));
    await ledger.award(entry({ decisionId: 'dec_00000004', day: '2026-12-25', points: 30, projectId: 'other' }));
    const all = await ledger.summary({ from: '2026-12-20', to: '2026-12-26' });
    expect(all.days.map((day) => [day.day, day.points, day.decisions.length])).toEqual([
      ['2026-12-24', 50, 1],
      ['2026-12-25', 400, 3],
    ]);
    expect(all.days[1]!.projects).toEqual(['other', 'project-1']);
    expect(all.days[1]!.decisions.map((item) => [item.id, item.points, item.kind])).toEqual([
      ['dec_00000002', 120, 'decision'],
      ['dec_00000003', 250, 'review'],
      ['dec_00000004', 30, 'decision'],
    ]);
    expect(all.totals).toEqual({ points: 450, decisions: 4 });
    expect(all.oldestDay).toBe('2026-12-24');
    // One project keeps its own days and its own total, and a range keeps only the days it names.
    const project = await ledger.summary({ from: '2026-12-20', to: '2026-12-26', projectId: 'project-1' });
    expect([project.days.map((day) => day.points), project.totals]).toEqual([[50, 370], { points: 420, decisions: 3 }]);
    expect((await ledger.summary({ from: '2026-12-25', to: '2026-12-25' })).days).toHaveLength(1);
    expect(await ledger.summary({ from: '2026-11-01', to: '2026-11-30' })).toMatchObject({
      days: [],
      totals: { points: 450, decisions: 4 },
    });
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('a day is the local day of the decision, and a write drops the entries older than the ledger keeps', async () => {
  setSystemTime(new Date(2026, 11, 25, 9, 0));
  const today = localDay(new Date(2026, 11, 25, 9, 0));
  const { bb, harness } = host();
  try {
    const ledger = pointsLedger(bb);
    // An entry written on the last day the ledger keeps stays; the day before it goes.
    const cutoff = addDays(today, -(LEDGER_DAYS_KEPT - 1));
    await bb.storage.kv.set(
      `${POINTS_PREFIX}${cutoff}:dec_0000000a`,
      entry({ decisionId: 'dec_0000000a', day: cutoff }),
    );
    await bb.storage.kv.set(
      `${POINTS_PREFIX}${addDays(cutoff, -1)}:dec_0000000b`,
      entry({ decisionId: 'dec_0000000b', day: addDays(cutoff, -1) }),
    );
    expect(await ledger.award(entry({ decisionId: 'dec_0000000c', day: today }))).toBe(true);
    expect(await bb.storage.kv.list(POINTS_PREFIX)).toEqual([
      `decision-points:${cutoff}:dec_0000000a`,
      `decision-points:${today}:dec_0000000c`,
    ]);
    // Two answers either side of local midnight are two days, even when the clock reads the same near UTC.
    const late = new Date(2026, 11, 25, 23, 59);
    const early = new Date(2026, 11, 26, 0, 1);
    expect([localDay(late), localDay(early)]).toEqual(['2026-12-25', '2026-12-26']);
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('the toast names the points and the day total, and leaves the total out when the ledger cannot be read', () => {
  expect(pointsToast(120, 340)).toBe('+120 points · 340 today');
  expect(pointsToast(120, null)).toBe('+120 points');
  expect(pointsToast(0, 0)).toBe('+0 points · 0 today');
});
