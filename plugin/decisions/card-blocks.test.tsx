import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { DecisionBriefing, DEFAULT_CARD_SHAPE, hasBriefing, type Briefing } from './card-blocks';
import {
  BLOCK_RULES,
  CARD_OPTION,
  CARD_ORDER,
  cardBlockSchema,
  cardNotes,
  recommendedIndex,
  technicalToken,
} from './contract';

/**
 * One decision as its own blocks draw it: the card's fixed order, the changes that come in, one badge for the suite,
 * one chip for the check beyond it, and the technical facts behind the fold. The context is what `dec_32936c4d`
 * carries, with the migration note it also held, which must stay out of the fold.
 */
const CARD: Briefing = {
  question: 'Merge the finished Editor work into your local RapPad?',
  blocks: [
    { kind: 'summary', text: 'One local merge of the exact build that passed every check.' },
    { kind: 'list', items: ['Editor streams tokens as they arrive', 'Feedback shows on the card'] },
    { kind: 'checks', verified: true, items: [{ label: 'Browser 146 · 25 flows', ok: true }] },
    {
      kind: 'rows',
      where: 'This Mac only. No push, no deploy.',
      ifNothing: 'Nothing moves. The build and its reports stay on the branch.',
    },
  ],
  context:
    'build 2fb6a993 → parent 26cc73be\n' +
    'gate run-20261223-54954-boft6w · ship run-UAmY76Ii\n' +
    '/Users/amirsharif/.worktrees/rappad/modernize-rappad\n' +
    'The migration was renumbered to preserve the already-landed Beat BPM migration.',
};
/** The text a reader sees, without the markup. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const drawn = (html: string) => [...html.matchAll(/data-block="([a-z-]+)"/g)].map((match) => match[1]);

test("the badge shape draws the blocks in the card's own order, with one badge and one extra chip, and no fold", () => {
  const html = renderToStaticMarkup(<DecisionBriefing decision={CARD} />);
  expect(drawn(html)).toEqual(['question', 'summary', 'list', 'checks', 'rows', 'rows']);
  expect(text(html)).toContain('Summary One local merge of the exact build that passed every check.');
  expect(text(html)).toContain('What changes Editor streams tokens as they arrive Feedback shows on the card');
  // One badge for the suite, with the agreed words and a tooltip that says who is making the claim.
  expect(html.match(/class="decision-badge"/g)).toHaveLength(1);
  expect(text(html)).toContain('✓ Verification checks passed');
  expect(html).toContain('As recorded by the asking thread for this exact build; not rechecked by BB.');
  expect(html).not.toContain('Verification checks all passed');
  // One chip for the check beyond the suite, and no count of counts.
  expect([...html.matchAll(/class="decision-check-label">([^<]+)</g)].map((match) => match[1])).toEqual([
    'Browser 146 · 25 flows',
  ]);
  expect(html).not.toContain('decision-check-total');
  expect(text(html)).toContain('Where This Mac only. No push, no deploy.');
  expect(text(html)).toContain('If you wait Nothing moves. The build and its reports stay on the branch.');
  // A card has no expandable section: nothing to open, and no hash, run ID or path anywhere on it.
  expect(html).not.toContain('<details');
  expect(html).not.toContain('Build details');
  expect(technicalToken(text(html))).toBeNull();
  // Two facts, two bordered rows: each pair is its own grid row, so each sits under its own rule.
  expect(html.match(/data-block="rows"/g)).toHaveLength(2);
  expect(text(html)).toContain('Where This Mac only. No push, no deploy. If you wait Nothing moves.');
});

test('the chips shape makes no claim about the suite: every check is its own chip, with the total', () => {
  const html = renderToStaticMarkup(
    <DecisionBriefing
      shape="checks"
      decision={{
        ...CARD,
        blocks: CARD.blocks.map((block) =>
          block.kind !== 'checks'
            ? block
            : {
                kind: 'checks' as const,
                verified: true,
                items: [
                  { label: 'Staged checks', ok: true },
                  { label: 'Ruby 885', ok: true },
                  { label: 'Browser 146 · 25 flows', ok: false },
                ],
              },
        ),
      }}
    />,
  );
  expect(html).not.toContain('decision-badge');
  expect(html).not.toContain('Verification checks passed');
  expect(html.match(/class="decision-check-total"[^>]*>([^<]+)</)![1]).toBe('2 ✓ · 1 ✗');
  expect(html).toContain('<dt>What ran<span');
  expect(html).toContain('aria-label="Browser 146 · 25 flows: failed"');
  // Both shapes read the same blocks, so the rest of the card is the same in each.
  expect(text(html)).toContain('Editor streams tokens as they arrive');
  expect(text(html)).toContain('Where This Mac only. No push, no deploy.');
  expect(DEFAULT_CARD_SHAPE).toBe('verified');
});

test('the card draws its blocks in its own order, whatever order they were recorded in, and skips a kind it does not know', () => {
  const shuffled: Briefing = {
    ...CARD,
    blocks: [
      CARD.blocks[3]!,
      { kind: 'future', note: 'from a newer plugin' } as never,
      CARD.blocks[0]!,
      CARD.blocks[2]!,
      CARD.blocks[1]!,
    ],
  };
  expect(drawn(renderToStaticMarkup(<DecisionBriefing decision={shuffled} />))).toEqual([
    'question',
    'summary',
    'list',
    'checks',
    'rows',
    'rows',
  ]);
  expect(hasBriefing(shuffled)).toBe(true);
});

test('a decision recorded before blocks existed draws its question alone, and each block adds its own rows', () => {
  const old: Briefing = { question: 'Ship now?', blocks: [], context: 'Offline eval is +4%.' };
  expect(hasBriefing(old)).toBe(false);
  expect(renderToStaticMarkup(<DecisionBriefing decision={old} />)).toBe(
    '<h3 class="decision-question" data-block="question">Ship now?</h3>',
  );
  const only = (blocks: Briefing['blocks']) =>
    drawn(renderToStaticMarkup(<DecisionBriefing decision={{ question: 'Which name?', blocks, context: null }} />));
  expect(only([{ kind: 'summary', text: 'One rename, nothing else.' }])).toEqual(['question', 'summary']);
  expect(only([{ kind: 'list', items: ['One change'] }])).toEqual(['question', 'list']);
  expect(only([{ kind: 'checks', verified: false, items: [{ label: 'Ruby 885', ok: true }] }])).toEqual([
    'question',
    'checks',
  ]);
  expect(only([{ kind: 'rows', where: null, ifNothing: 'Nothing moves.' }])).toEqual(['question', 'rows']);
});

test('every block kind has a rule and a flag, and a kind added later fails this test until it gets both', () => {
  // The union is the source of kinds; the rule table and the flag table must cover it exactly.
  const kinds = cardBlockSchema.options.map((option) => option.shape.kind.value);
  expect([...kinds].sort()).toEqual([...CARD_ORDER].sort());
  expect(Object.keys(BLOCK_RULES).sort()).toEqual([...kinds].sort());
  expect(Object.keys(CARD_OPTION).sort()).toEqual([...kinds].sort());
  for (const kind of CARD_ORDER) expect(BLOCK_RULES[kind]?.plain).toBe(true);
});

test('the guard refuses the same tokens in every kind, leaves a near miss alone, and sends every one to --context', () => {
  const notes = (blocks: Briefing['blocks'], context: string | null = null) =>
    cardNotes({ question: 'Merge it?', blocks, context });
  const refusal = (block: Briefing['blocks'][number]) => notes([block]).filter((note) => note.kind === 'refuse')[0];
  expect(refusal({ kind: 'summary', text: 'One merge of 2fb6a993.' })).toMatchObject({ field: 'summary' });
  expect(refusal({ kind: 'list', items: ['Bump the gem to 26cc73be'] })).toMatchObject({ field: 'list' });
  expect(
    refusal({ kind: 'checks', verified: false, items: [{ label: 'Browser run-UAmY76Ii', ok: true }] }),
  ).toMatchObject({ field: 'checks' });
  expect(refusal({ kind: 'rows', where: 'Only /Users/example/checkout, on this Mac.', ifNothing: null })).toMatchObject(
    { field: 'rows' },
  );
  // The message says where the token goes, and that the card shows it only when the fold opens.
  const message = refusal({ kind: 'summary', text: 'One merge of 2fb6a993.' })!.message;
  expect(message).toContain('"2fb6a993" is a commit hash');
  expect(message).toContain('--context, which the card does not draw');
  expect(message).toContain('`decisions show` prints it in full');
  // Near misses: a hex run needs a digit and seven characters, and "Phase 2" is not a token at all.
  expect(notes([{ kind: 'summary', text: 'Defaced copy is fixed, phase 2 rolls out.' }])).toEqual([]);
  expect(technicalToken('Defaced copy is fixed')).toBeNull();
  // The limits of the summary block, and of a line in the list.
  expect(
    refusal({ kind: 'summary', text: 'One merge. Nothing is published. Nothing is deployed.' })!.message,
  ).toContain('3 sentences');
  expect(
    refusal({ kind: 'list', items: ['one two three four five six seven eight nine ten eleven twelve thirteen'] })!
      .message,
  ).toContain('13 words');
  // --context is the record, not the card, so a prose line there is not a defect. Nothing draws it.
  expect(
    notes(
      [{ kind: 'summary', text: 'One local merge.' }],
      'build 2fb6a993 → parent 26cc73be\nThe migration was renumbered to preserve the already-landed Beat BPM migration.',
    ).filter((note) => note.field === 'context'),
  ).toEqual([]);
  // A question over one line is a note, not a refusal; a new decision with no summary at all is noted too.
  expect(
    cardNotes({
      question: 'Do you want the new invoices page to show the payment status, or only the total this month and next',
      blocks: [],
    }),
  ).toContainEqual({ kind: 'warn', field: 'question', message: expect.stringContaining('is one line on the card') });
  expect(cardNotes({ question: 'Ship it?', blocks: [{ kind: 'list', items: ['One change'] }] })).toContainEqual({
    kind: 'warn',
    field: 'summary',
    message: expect.stringContaining('decisions card <id> --summary'),
  });
});

test('the recommendation marks the option it names, and only then leaves the paragraph alone', () => {
  const options = [{ label: 'Merge it locally' }, { label: 'Leave it on the branch' }];
  expect(recommendedIndex(options, 'Merge it locally. Nothing is published.')).toBe(0);
  expect(recommendedIndex(options, '  I recommend leave it on the branch. ')).toBe(1);
  expect(recommendedIndex(options, 'Wait for the pricing numbers first.')).toBe(-1);
  expect(recommendedIndex(options, null)).toBe(-1);
  // A label that is a prefix of another label marks the option the text actually names.
  expect(recommendedIndex([{ label: 'Merge' }, { label: 'Merge later' }], 'Merge later, once the suite is green')).toBe(
    0,
  );
});

test('the skill catalog names every block kind and every flag, so the catalog and the command cannot drift', async () => {
  const skill = await Bun.file(new URL('../../skills/ah-decisions/SKILL.md.liquid', import.meta.url)).text();
  for (const kind of CARD_ORDER) expect(skill).toContain(`\`${kind}\``);
  for (const flag of Object.values(CARD_OPTION)) expect(skill).toContain(flag);
  expect(skill).toContain('`decisions card`');
  expect(skill).toContain('not rechecked by BB');
  // The skill and the CLI say the same thing about where a refused token lives.
  expect(skill).toContain('which the card does not draw');
});

test('the two facts of a rows block are two bordered rows, so neither runs into the other', async () => {
  // The bug this pins: both pairs used to share one bordered row, so with a wrapped label the block read as
  // four loose lines. A user reported exactly that on "Where it lands / If nothing happens".
  const html = renderToStaticMarkup(<DecisionBriefing decision={CARD} />);
  expect(html.match(/data-block="rows"/g)).toHaveLength(2);
  expect([...html.matchAll(/data-block="rows"><dt>([^<]+)<\/dt>/g)].map((match) => match[1])).toEqual([
    'Where',
    'If you wait',
  ]);
  // The rule is on the row, so the stylesheet must keep one full-width row per pair, each with its own rule.
  const css = await Bun.file(new URL('./decisions.css', import.meta.url)).text();
  const rule = css.match(/\.decision-rows > div \{[^}]*\}/)?.[0] ?? '';
  expect(rule).toContain('border-top');
  expect(rule).toContain('grid-template-columns');
  expect(css).toContain('.decision-rows > div + div');
});
