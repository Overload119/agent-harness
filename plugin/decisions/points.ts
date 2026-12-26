import type { BbPluginApi } from '@get-bb/plugin-sdk';
import { POINTS_MAX, pointsEntrySchema, type PointsDay, type PointsEntry } from './contract';

/**
 * Points say how big a call one item is: how much of the user's attention it asks for. The card shows the value
 * before the user spends that attention, and answering the item adds it to the day it was answered, in a ledger
 * of its own. The scale:
 *
 * 5–25 acknowledge · 40–100 normal judgement · 120–250 needs context · 300–600 product call · 700–1000 high stakes
 */
export { POINTS_MAX };
/** The smallest value an item is ever suggested, so no card arrives worth nothing. An explicit `--points 0` is kept. */
export const POINTS_SUGGESTED_MIN = 5;

/** The starting value of a plain decision, of a product review, and what each signal adds to it. */
const POINTS = { decision: 50, review: 250, brief: 50, mocks: 50, options: 25, earlier: 25, blocking: 100 } as const;
/** A card needs this many options before they count as one more thing to weigh. */
const OPTIONS_FOR_POINTS = 3;

/** What the server already stores when a decision is recorded, before it is saved. */
export type PointsSignals = {
  review?: boolean;
  brief?: string | null;
  mocks?: readonly unknown[] | null;
  options?: readonly unknown[] | null;
  earlier?: readonly unknown[] | null;
  blocking?: boolean;
};

/** Keep a value on the scale the card shows: 0–1000. */
export const clampPoints = (points: number): number => Math.max(0, Math.min(POINTS_MAX, Math.round(points)));

/**
 * The value the server gives an item recorded without `--points`. It reads only what the record already carries,
 * so two identical decisions always get the same number: a plain decision starts at 50, a product review at 250.
 * A brief adds 50, mock tabs add 50, three or more options add 25, linked earlier decisions add 25, and blocking
 * adds 100. Never 0: an item always costs the user something.
 */
export function suggestPoints(signals: PointsSignals): number {
  let points: number = signals.review ? POINTS.review : POINTS.decision;
  if (signals.brief?.trim()) points += POINTS.brief;
  if ((signals.mocks?.length ?? 0) > 0) points += POINTS.mocks;
  if ((signals.options?.length ?? 0) >= OPTIONS_FOR_POINTS) points += POINTS.options;
  if ((signals.earlier?.length ?? 0) > 0) points += POINTS.earlier;
  if (signals.blocking) points += POINTS.blocking;
  return Math.max(POINTS_SUGGESTED_MIN, clampPoints(points));
}

/** The same arithmetic, read from a stored record; for an item saved before points existed. */
export const suggestStoredPoints = (decision: {
  review: unknown | null;
  brief: string | null;
  mocks: readonly unknown[];
  options: readonly unknown[];
  earlier: readonly unknown[];
  blocking: boolean;
}): number =>
  suggestPoints({
    review: decision.review != null,
    brief: decision.brief,
    mocks: decision.mocks,
    options: decision.options,
    earlier: decision.earlier,
    blocking: decision.blocking,
  });

/** A local calendar date, `YYYY-MM-DD`. */
const DAY_PARTS = /^(\d{4})-(\d{2})-(\d{2})$/;

const dayParts = (day: string): [number, number, number] => {
  const match = DAY_PARTS.exec(day);
  if (!match) throw new Error(`${JSON.stringify(day)} is not a day such as 2026-12-25.`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};

/**
 * The local calendar date of an instant. A decision answered at 00:10 belongs to that new day, in the user's own
 * time zone, not to the day it is in UTC.
 */
export function localDay(at: number | Date): string {
  const date = at instanceof Date ? at : new Date(at);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** The day `offset` days after `day`, on the local calendar. Noon keeps a daylight-saving change off the date. */
export function addDays(day: string, offset: number): string {
  const [year, month, date] = dayParts(day);
  return localDay(new Date(year, month - 1, date + offset, 12));
}

/** 0 for Sunday to 6 for Saturday, the rows of the grid. */
export function dayOfWeek(day: string): number {
  const [year, month, date] = dayParts(day);
  return new Date(year, month - 1, date, 12).getDay();
}

/** The Sunday that starts the week holding `day`. */
export const weekStart = (day: string): string => addDays(day, -dayOfWeek(day));

/** How many days lie from `from` to `to`. */
export function daysBetween(from: string, to: string): number {
  const [fromYear, fromMonth, fromDate] = dayParts(from);
  const [toYear, toMonth, toDate] = dayParts(to);
  return Math.round((Date.UTC(toYear, toMonth - 1, toDate) - Date.UTC(fromYear, fromMonth - 1, fromDate)) / 86_400_000);
}

/** The grid the Points view draws: 53 weeks of 7 days, ending with the week that holds `today`. */
export const POINTS_WEEKS = 53;
export function pointsGrid(today: string): { from: string; to: string } {
  const from = addDays(weekStart(today), -(POINTS_WEEKS - 1) * 7);
  return { from, to: addDays(from, POINTS_WEEKS * 7 - 1) };
}

/**
 * Consecutive days with at least one decision, ending today or yesterday. A day with nothing decided breaks it,
 * and yesterday keeps it alive until the user answers something today.
 */
export function currentStreak(daysWithDecisions: ReadonlySet<string>, today: string): number {
  let day = daysWithDecisions.has(today) ? today : addDays(today, -1);
  if (!daysWithDecisions.has(day)) return 0;
  let streak = 0;
  while (daysWithDecisions.has(day)) {
    streak += 1;
    day = addDays(day, -1);
  }
  return streak;
}

/**
 * What the toast after a browser answer says: what this item earned, and the day's total across every project.
 * The total is left out when the ledger could not be read, so the answer is never reported as a failure for it.
 */
export const pointsToast = (points: number, today: number | null): string =>
  `+${points} points${today === null ? '' : ` · ${today} today`}`;

/** The day's points, read through the `points` RPC. Null when it cannot be read. */
export async function earnedToday(
  read: (day: string) => Promise<{ totals: { points: number } }>,
  now = Date.now(),
): Promise<number | null> {
  try {
    return (await read(localDay(now))).totals.points;
  } catch {
    return null;
  }
}

/** A ledger entry is kept this many days, so the 53-week grid always has the days it draws. */
export const LEDGER_DAYS_KEPT = 400;
/** One entry per decision, under the plugin's own KV prefix, so the ledger never shares a key with a decision. */
export const POINTS_PREFIX = 'decision-points:';

const entryKey = (entry: PointsEntry) => `${POINTS_PREFIX}${entry.day}:${entry.decisionId}`;
const dayOfKey = (key: string) => key.slice(POINTS_PREFIX.length, POINTS_PREFIX.length + 10);
const decisionOfKey = (key: string) => key.slice(POINTS_PREFIX.length + 11);

/**
 * The days the user earned points. It is a store of its own, not a view of the decisions: BB keeps only the
 * newest 200 decided records and deletes the rest, so a calendar built from them would lose whole months.
 * One entry per decision, written once when the item is answered. Only open items can be withdrawn, so nothing
 * is ever taken back out of the ledger.
 */
export function pointsLedger(bb: BbPluginApi) {
  const kv = bb.storage.kv;
  const read = async (keys: readonly string[]) =>
    (await Promise.all(keys.map((key) => kv.get(key)))).flatMap((value) => {
      const parsed = pointsEntrySchema.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    });
  return {
    /** Add the one entry this decision is worth. A decision already in the ledger is left as it is, so a retry cannot count twice. */
    async award(entry: PointsEntry): Promise<boolean> {
      const keys = await kv.list(POINTS_PREFIX);
      if (keys.some((key) => decisionOfKey(key) === entry.decisionId)) return false;
      await kv.set(entryKey(entry), entry);
      // Keep only the last 400 days, so the store cannot grow without a bound.
      const cutoff = addDays(localDay(Date.now()), -(LEDGER_DAYS_KEPT - 1));
      await Promise.all(keys.filter((key) => dayOfKey(key) < cutoff).map((key) => kv.delete(key)));
      return true;
    },
    /**
     * The days in one range, and the whole ledger's total, for the Points view. `projectId` keeps one project's
     * entries; omitted or null, every project counts.
     */
    async summary({ from, to, projectId }: { from: string; to: string; projectId?: string | null }): Promise<{
      days: PointsDay[];
      totals: { points: number; decisions: number };
      oldestDay: string | null;
    }> {
      const entries = (await read(await kv.list(POINTS_PREFIX))).filter(
        (entry) => !projectId || entry.projectId === projectId,
      );
      const byDay = new Map<string, PointsEntry[]>();
      for (const entry of entries) {
        if (entry.day < from || entry.day > to) continue;
        byDay.set(entry.day, [...(byDay.get(entry.day) ?? []), entry]);
      }
      const days = [...byDay.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([day, held]) => ({
          day,
          points: held.reduce((sum, entry) => sum + entry.points, 0),
          projects: [...new Set(held.flatMap((entry) => (entry.projectId ? [entry.projectId] : [])))].sort(),
          decisions: held
            // Oldest first; two answered in the same millisecond keep a fixed order, so every read agrees.
            .sort((left, right) => left.decidedAt - right.decidedAt || left.decisionId.localeCompare(right.decisionId))
            .map((entry) => ({
              id: entry.decisionId,
              points: entry.points,
              kind: entry.kind,
              projectId: entry.projectId,
              decidedAt: entry.decidedAt,
            })),
        }));
      return {
        days,
        totals: {
          points: entries.reduce((sum, entry) => sum + entry.points, 0),
          decisions: entries.length,
        },
        oldestDay: entries.reduce<string | null>(
          (oldest, entry) => (!oldest || entry.day < oldest ? entry.day : oldest),
          null,
        ),
      };
    },
  };
}
