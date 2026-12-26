import { experimental_useRpcQuery as useRpcQuery } from '@get-bb/plugin-sdk/app';
import { decisionsContract, type PointsDay } from './contract';
import { useNow } from '../use-now';
import {
  addDays,
  currentStreak,
  dayOfWeek,
  LEDGER_DAYS_KEPT,
  localDay,
  pointsGrid,
  POINTS_WEEKS,
  weekStart,
} from './points';

const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
const monthName = new Intl.DateTimeFormat(undefined, { month: 'short' });

/** The local noon of a day, so a daylight-saving change cannot move its date. */
export function dayDate(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year!, month! - 1, date!, 12);
}

/** 0 for a day with nothing decided; 1 to 4 for the day's points against the busiest day in the grid. */
export const pointsLevel = (points: number, busiest: number): number =>
  points <= 0 || busiest <= 0 ? 0 : Math.max(1, Math.ceil((points / busiest) * 4));

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * The GitHub-style grid: one column per week, one cell per day, shaded by what the day earned against the busiest
 * day drawn. Pure, so the visual report can render it from generated days.
 */
export function PointsGrid({ days, today }: { days: readonly PointsDay[]; today: string }) {
  const { from, to } = pointsGrid(today);
  const byDay = new Map(days.map((day) => [day.day, day]));
  const busiest = days.reduce((most, day) => Math.max(most, day.points), 0);
  const weeks: string[][] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    if (dayOfWeek(day) === 0) weeks.push([]);
    weeks[weeks.length - 1]!.push(day);
  }
  return (
    <div className="points-calendar">
      <div className="points-months" aria-hidden="true">
        {weeks.map((week) => {
          const first = week[0]!;
          // The month is named once, over the column of the week that holds its first day.
          return <span key={first}>{dayDate(first).getDate() <= 7 ? monthName.format(dayDate(first)) : ''}</span>;
        })}
      </div>
      <div className="points-weeks" role="grid" aria-label={`Points earned each day, the last ${POINTS_WEEKS} weeks`}>
        {weeks.map((week) => (
          <div className="points-week" role="row" key={week[0]}>
            {week.map((day) => {
              const held = byDay.get(day);
              const count = held?.decisions.length ?? 0;
              const points = held?.points ?? 0;
              const label = `${longDate.format(dayDate(day))}: ${
                count === 0
                  ? 'nothing decided'
                  : `${plural(count, 'decision', 'decisions')}, ${plural(points, 'point', 'points')}`
              }`;
              return (
                <span
                  key={day}
                  role="gridcell"
                  className="points-cell"
                  data-level={pointsLevel(points, busiest)}
                  data-today={day === today ? '' : undefined}
                  aria-label={label}
                  title={label}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="points-legend" aria-hidden="true">
        <span>Less</span>
        {[0, 1, 2, 3, 4].map((level) => (
          <span key={level} className="points-cell" data-level={level} />
        ))}
        <span>More</span>
      </div>
    </div>
  );
}

/** The points an item is worth, in the card's meta row: one short fact, so the user sees what their attention buys. */
export function DecisionPoints({ points }: { points: number }) {
  return (
    <span
      className="decision-points"
      title="How big a call this is. Answering it adds these points to today in the Points view"
    >
      {points} pts
    </span>
  );
}

/** What one read of the ledger returns: the range's days and the whole ledger's total. */
export type PointsData = {
  days: PointsDay[];
  totals: { points: number; decisions: number };
  oldestDay: string | null;
};

/**
 * The Points view's picture: the four figures, then the year. `projectId` names what the days are filtered to; null
 * means every project. Pure, so the visual report draws it from generated days.
 */
export function PointsBoard({ projectId, today, data }: { projectId: string | null; today: string; data: PointsData }) {
  const byDay = new Map(data.days.map((day) => [day.day, day]));
  const start = weekStart(today);
  const week = data.days.filter((day) => day.day >= start && day.day <= addDays(start, 6));
  const streak = currentStreak(
    new Set(data.days.filter((day) => day.decisions.length > 0).map((day) => day.day)),
    today,
  );
  return (
    <section className="points-view" aria-label="Points">
      <div className="points-figures">
        <figure>
          <strong>{byDay.get(today)?.points ?? 0}</strong>
          <span>Today</span>
        </figure>
        <figure>
          <strong>{week.reduce((sum, day) => sum + day.points, 0)}</strong>
          <span>This week</span>
        </figure>
        <figure>
          <strong>{streak}</strong>
          <span>Day streak</span>
        </figure>
        <figure title={`The ledger keeps the last ${LEDGER_DAYS_KEPT} days`}>
          <strong>{data.totals.points}</strong>
          <span>All time</span>
        </figure>
      </div>
      <div className="points-card">
        <div className="points-head">
          <span>{projectId ? 'This project' : 'All projects'}</span>
          <span>{plural(data.totals.decisions, 'answer', 'answers')}</span>
        </div>
        <PointsGrid days={data.days} today={today} />
      </div>
    </section>
  );
}

/**
 * The Points view: what the user's attention earned each day, and how many items they answered. It reads the
 * ledger, not the decisions, so months of days survive the decision log's own prune. `projectId` keeps the open
 * thread's project; null shows every project.
 */
export function PointsView({ projectId }: { projectId: string | null }) {
  const now = useNow(true);
  const today = localDay(now);
  const { from, to } = pointsGrid(today);
  const query = useRpcQuery({
    contract: decisionsContract,
    method: 'points',
    input: { from, to, ...(projectId ? { projectId } : {}) },
  });
  if (query.error)
    return (
      <p className="decisions-error" role="alert">
        Could not load points.{' '}
        <button type="button" onClick={() => void query.refetch()}>
          Retry
        </button>
      </p>
    );
  if (!query.data)
    return (
      <p className="decisions-empty" role="status">
        Loading points…
      </p>
    );
  if (query.data.totals.decisions === 0)
    return (
      <p className="points-empty">
        No points yet. When you answer a decision or a review, the day you answered it fills in here.
      </p>
    );
  return <PointsBoard projectId={projectId} today={today} data={query.data} />;
}
