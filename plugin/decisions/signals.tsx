import { useState } from 'react';
import { experimental_Icon as Icon } from '@get-bb/plugin-sdk/app';
import { formatIdle } from '../threads-model';
import type { ListedDecision } from './contract';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const CHIP_ANSWER_MAX = 36;
const firstLine = (text: string) => {
  const line = text.split('\n')[0]!.trim();
  return line.length > CHIP_ANSWER_MAX ? `${line.slice(0, CHIP_ANSWER_MAX - 1)}…` : line;
};

type Earlier = ListedDecision['earlierDecisions'][number];
const earlierLabel = (earlier: Earlier, now: number) =>
  earlier.answer === null
    ? 'Asked earlier, still open'
    : `${firstLine(earlier.answer)} · ${formatIdle(now - (earlier.decidedAt ?? now))}`;

/**
 * What the user should know before reading the question: an earlier decision in which they already answered part of
 * it. Each is a chip that opens its details in place.
 */
export function DecisionSignals({
  decision,
  now,
  onOpenDecision,
}: {
  decision: Pick<ListedDecision, 'id' | 'earlierDecisions'>;
  now: number;
  /** Show another decision in its list: the Decided log for an answered one. */
  onOpenDecision(id: string): void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const { earlierDecisions } = decision;
  if (!earlierDecisions.length) return null;
  const toggle = (key: string) => setOpen((current) => (current === key ? null : key));
  const detailId = `${decision.id}-signal`;
  const shown = earlierDecisions.find((earlier) => earlier.id === open);
  return (
    <div className="decision-signals">
      <div className="decision-signal-chips">
        {earlierDecisions.map((earlier) => (
          <button
            key={earlier.id}
            type="button"
            className="decision-signal"
            data-kind="earlier"
            aria-expanded={open === earlier.id}
            aria-controls={detailId}
            // The chip says what was answered, in plain words. The earlier decision's own name and ID stay in the tooltip.
            title={`${earlier.id} — ${earlier.question}${earlier.answer === null ? ' (still open)' : ''}`}
            onClick={() => toggle(earlier.id)}
          >
            <Icon name="ArrowTurnBackward" className="size-3.5" aria-hidden="true" />
            <span>{earlierLabel(earlier, now)}</span>
            <Icon name={open === earlier.id ? 'ChevronDown' : 'ChevronRight'} className="size-3" aria-hidden="true" />
          </button>
        ))}
      </div>
      {shown && (
        <div id={detailId} className="decision-signal-detail" data-kind="earlier">
          <p className="decision-signal-question">{shown.question}</p>
          {shown.answer !== null && (
            <p className="decision-signal-answer">
              <Icon name="Check" className="size-3.5" aria-hidden="true" />
              <span>{shown.answer}</span>
            </p>
          )}
          <p className="decision-meta">
            {shown.decidedAt && <span>{dateFormat.format(shown.decidedAt)}</span>}
            <button type="button" className="decisions-link" onClick={() => onOpenDecision(shown.id)}>
              {shown.answer === null ? 'Open it →' : 'Open in Decided →'}
            </button>
          </p>
        </div>
      )}
    </div>
  );
}
