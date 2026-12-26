import { CARD_ORDER, isCardBlock, type CardBlock, type CardKind, type ListedDecision } from './contract';

/** The fields the card draws for an item recorded with blocks. */
export type Briefing = Pick<ListedDecision, 'question' | 'blocks'>;
/** The two shapes the same blocks can draw. */
export type CardShape = 'verified' | 'checks';
/**
 * Which shape a card draws. `verified` is the merge list plus one badge for the repository's own suite; `checks`
 * draws every check as its own chip and makes no claim about the suite. The badge shape is the default.
 */
export const DEFAULT_CARD_SHAPE: CardShape = 'verified';

/**
 * True for an item recorded with blocks. A card without them draws as it did before: the question, then the
 * context as one paragraph, with no labels.
 */
export const hasBriefing = (decision: Briefing) => (decision.blocks ?? []).some(isCardBlock);

/** What the badge says, and what it does not. Every field on a card is what the asking thread recorded. */
const BADGE = 'Verification checks passed';
const BADGE_TITLE = 'As recorded by the asking thread for this exact build; not rechecked by BB.';

function SummaryRow({ block }: { block: Extract<CardBlock, { kind: 'summary' }> }) {
  return (
    <div data-block="summary">
      <dt>Summary</dt>
      <dd>{block.text}</dd>
    </div>
  );
}

function ListRow({ block }: { block: Extract<CardBlock, { kind: 'list' }> }) {
  return (
    <div data-block="list">
      <dt>What changes</dt>
      <dd>
        <ul className="decision-list" aria-label="What changes">
          {block.items.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
      </dd>
    </div>
  );
}

function ChecksRow({ block, shape }: { block: Extract<CardBlock, { kind: 'checks' }>; shape: CardShape }) {
  const passed = block.items.filter((check) => check.ok).length;
  const failed = block.items.length - passed;
  const badge = shape === 'verified' && block.verified;
  const chips = block.items.length > 0 && (
    <ul className="decision-checks">
      {block.items.map((check, index) => (
        <li
          key={index}
          data-failed={check.ok ? undefined : ''}
          aria-label={`${check.label}: ${check.ok ? 'passed' : 'failed'}`}
        >
          <span className="decision-check-mark" aria-hidden="true">
            {check.ok ? '✓' : '✗'}
          </span>
          <span className="decision-check-label">{check.label}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <div data-block="checks">
      {/* "What passed" only when everything did. A ✗ under that label would contradict it. */}
      <dt>
        {failed ? 'What ran' : 'What passed'}
        {!badge && (
          <span className="decision-check-total" title={`${passed} of ${block.items.length} passed`}>
            {passed} ✓{failed ? ` · ${failed} ✗` : ''}
          </span>
        )}
      </dt>
      <dd>
        {badge && (
          <span className="decision-badge" data-ok="" title={BADGE_TITLE}>
            <span aria-hidden="true">✓</span> {BADGE}
          </span>
        )}
        {chips}
      </dd>
    </div>
  );
}

/**
 * One row per fact, each with its own rule. A block with both a scope and a consequence used to draw its pairs
 * inside one bordered row, so they read as one lump until a label wrapped; two facts the user answers
 * separately are two rows, the same way Summary and What changes are.
 */
function RowsRow({ block }: { block: Extract<CardBlock, { kind: 'rows' }> }) {
  return (
    <>
      {block.where && (
        <div data-block="rows">
          <dt>Where</dt>
          <dd>{block.where}</dd>
        </div>
      )}
      {block.ifNothing && (
        <div data-block="rows">
          <dt>If you wait</dt>
          <dd>{block.ifNothing}</dd>
        </div>
      )}
    </>
  );
}

/**
 * One small renderer per block kind. The card draws the kinds in its own fixed order, whatever order the item
 * was recorded in, so a flag added in another order cannot reshuffle the card. A kind this version does not
 * know is skipped, and the rest of the card still draws.
 */
function BlockRow({ block, shape }: { block: CardBlock; shape: CardShape }) {
  switch (block.kind) {
    case 'summary':
      return <SummaryRow block={block} />;
    case 'list':
      return <ListRow block={block} />;
    case 'checks':
      return <ChecksRow block={block} shape={shape} />;
    case 'rows':
      return <RowsRow block={block} />;
  }
}

/**
 * The card's reading order: the question, then the blocks the asking thread recorded. Nothing carries a hash, a
 * run ID or a path: `decisions add` refuses one, and `--context` keeps those for `decisions show` and the brief.
 * The card has no fold: a decision is read, not opened, and anything longer than these blocks belongs in the
 * brief, which a product review draws with the same card.
 */
export function DecisionBriefing({ decision, shape = DEFAULT_CARD_SHAPE }: { decision: Briefing; shape?: CardShape }) {
  const { question } = decision;
  const blocks = (decision.blocks ?? []).filter(isCardBlock);
  if (!blocks.length)
    return (
      <h3 className="decision-question" data-block="question">
        {question}
      </h3>
    );
  const order = (kind: CardKind) => CARD_ORDER.indexOf(kind);
  const drawn = blocks.filter((block) => block.kind !== 'rows').sort((a, b) => order(a.kind) - order(b.kind));
  // Two rows blocks are drawn as one: a card has one scope row and one consequence row, not a Where per block.
  const rows = blocks.flatMap((block) => (block.kind === 'rows' ? [block] : []));
  const merged =
    rows.length > 0
      ? {
          kind: 'rows' as const,
          where:
            rows
              .map((row) => row.where)
              .filter(Boolean)
              .join(' ') || null,
          ifNothing:
            rows
              .map((row) => row.ifNothing)
              .filter(Boolean)
              .join(' ') || null,
        }
      : null;
  return (
    <>
      <h3 className="decision-question" data-block="question">
        {question}
      </h3>
      <dl className="decision-rows">
        {drawn.map((block, index) => (
          <BlockRow key={`${block.kind}-${index}`} block={block} shape={shape} />
        ))}
        {merged && <RowsRow block={merged} />}
      </dl>
    </>
  );
}
