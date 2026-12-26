import { z } from 'zod';
import { goalRank } from './goals';

/** A goal on the Goals page, by its ID. */
const goalId = z
  .string()
  .trim()
  .regex(/^g\d+$/, 'must be a goal ID such as g12 (bb agent-harness goals get)');

export const DECISIONS_TAG = 'decisions';
/** A product review asks for at most this many steps; more belongs in a second item. */
export const REVIEW_STEPS_MAX = 8;
/** Shorter than this, a step is a label such as "Check the page", not something to do. */
export const REVIEW_STEP_MIN = 20;
/**
 * What makes a decision a product review: finished work the user tries in a
 * browser. The link and the steps are required together.
 */
/** At most this many proof screenshots per review, each at most this large. */
export const PROOF_SCREENSHOTS_MAX = 4;
export const PROOF_SCREENSHOT_MAX_BYTES = 4_000_000;
/** A proof screenshot must have been taken this recently, so it shows the check done right before recording. */
export const PROOF_MAX_AGE_MS = 2 * 60 * 60_000;
/** The plugin route that serves a proof file: `GET /api/v1/plugins/agent-harness/http/proof?file=<id>`. */
export const PROOF_ROUTE = '/proof';
export const proofFileUrl = (id: string) =>
  `/api/v1/plugins/agent-harness/http${PROOF_ROUTE}?file=${encodeURIComponent(id)}`;
/** A proof file in the plugin's own database (`proof-store.ts`). `id` is null when the file is not in the store; the card then says it is missing. */
const storedProofSchema = z.object({
  id: z.string().nullable().default(null),
  name: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number(),
});
export type StoredProof = z.infer<typeof storedProofSchema>;
/**
 * A review's screenshots can be replaced in place, so a picture that went stale after a CSS fix does not cost the
 * card its ID and history. Each replacement is recorded on the proof; the newest few are kept.
 */
export const PROOF_REPLACEMENTS_MAX = 5;
/** At most this many proof videos per review: the new behavior, or the old screen beside the new one. */
export const PROOF_VIDEOS_MAX = 2;
export const PROOF_VIDEO_MAX_BYTES = 10_000_000;
export const PROOF_LINKS_MAX = 3;
/**
 * A screen recording of the steps. `stepAt` holds the second at which each review step starts in this clip,
 * one per step; empty when the recorder gave none, and the clip then plays as one piece.
 */
const proofVideoSchema = storedProofSchema.extend({ label: z.string(), stepAt: z.array(z.number()).default([]) });
export type ProofVideo = z.infer<typeof proofVideoSchema>;
/**
 * Proof that the recording agent walked the steps in a real browser before it
 * asked the user to. The files are copied into the plugin's proof store when
 * the review is recorded, so they survive a remote machine that went offline. A review has at
 * least one screenshot or one video.
 */
const proofSchema = z.object({
  /** When the newest proof file was made. */
  checkedAt: z.number(),
  /** The thread that did the check. */
  checkedBy: z.object({ threadId: z.string(), title: z.string().nullable() }),
  note: z.string().nullable(),
  screenshots: z.array(storedProofSchema),
  /**
   * Each time the pictures were replaced on an open review, newest first, with the thread that did it and how
   * many pictures the review then held. The card says the evidence moved; it does not hide that it did.
   */
  replacements: z
    .array(z.object({ at: z.number(), threadId: z.string(), screenshots: z.number().int().min(0) }).strict())
    .max(PROOF_REPLACEMENTS_MAX)
    .default([]),
  videos: z.array(proofVideoSchema).default([]),
  /** Pages that add to the proof, such as a hosted walkthrough. A link never stands in for a screenshot or a video. */
  links: z.array(z.object({ label: z.string(), url: z.string() })).default([]),
});
export type ReviewProof = z.infer<typeof proofSchema>;
/** Each of a review's three reason fields is this long: enough for one or two full sentences, short enough to read on the card. */
export const REVIEW_REASON_MIN = 40;
export const REVIEW_REASON_MAX = 400;
export const MERGE_RESULT = 'Looks good, merge';
export const MERGE_ROUTE = '/review-merge';
const sha = z
  .string()
  .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/, 'expected a full lowercase commit SHA')
  .refine((value) => !/^0+$/.test(value), 'a null SHA is not a commit');
const mergePins = z
  .object({
    candidateSha: sha,
    targetSha: sha,
    targetBranch: z
      .string()
      .max(255)
      .regex(/^[A-Za-z0-9_][A-Za-z0-9._/-]*$/)
      .refine(
        (name) =>
          !name.includes('..') &&
          !name.endsWith('.') &&
          !name.startsWith('refs/') &&
          name.split('/').every((part) => part && !part.startsWith('.') && !part.endsWith('.lock')),
        'expected a short local branch name',
      ),
    attemptId: z
      .string()
      .max(128)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
  })
  .strict()
  .refine(
    (p) => p.candidateSha.length === p.targetSha.length && p.candidateSha !== p.targetSha,
    'expected distinct commits of the same SHA format',
  );
export type MergePins = z.infer<typeof mergePins>;
// The server issues a fresh revision when the displayed evidence changes.
const mergeOffer = z.object({ pins: mergePins, revision: z.string().uuid() }).strict();
export type MergeOffer = z.infer<typeof mergeOffer>;
const answerImages = z
  .array(
    z.object({ path: z.string().min(1), name: z.string().optional(), sourceProjectId: z.string().optional() }).strict(),
  )
  .max(8);
export const mergeClick = z
  .object({
    id: z.string().regex(/^dec_[0-9a-f]{8}$/),
    offer: mergeOffer,
    feedback: z.string().optional(),
    images: answerImages.optional(),
  })
  .strict();

const reviewSchema = z.object({
  merge: mergeOffer.optional(),
  /** The page to open first. HTTP or HTTPS only. */
  url: z.string(),
  /** Where the link lives and what is needed to see the change: a local server, a staging site, or production behind a named flag; the account to use. */
  where: z.string(),
  /** What to do, in order: where to click, what to type, what the user should see. */
  steps: z.array(z.string()).min(1),
  /** Null on a review recorded before proof was required; the card then says "Not checked". */
  proof: proofSchema.nullable().default(null),
  /**
   * What the user reads before trying: what changed, why it was built, and what they are asked to judge.
   * All three are null on a review recorded before they were required; the card then says "No reason given".
   */
  change: z.string().nullable().default(null),
  why: z.string().nullable().default(null),
  ask: z.string().nullable().default(null),
});
export type Review = z.infer<typeof reviewSchema>;
export const REVIEW_ANSWERS = ['Looks good', 'Needs changes'] as const;
/**
 * A plain decision card shows the question and four labelled blocks in a fixed order: what the choice does, what
 * comes in, what passed, and the blast radius. These are the limits of the fields the user reads first. A question
 * longer than this reads as a paragraph, not a line: the card warns, and still records it, because a product's own
 * name can be long and reviews share the field.
 */
export const QUESTION_WORDS_MAX = 14;
/** The summary line is two sentences at most, and 45 words: longer is a paragraph, and the user stops reading. */
export const SUMMARY_WORDS_MAX = 45;
export const SUMMARY_SENTENCES_MAX = 2;
export const SUMMARY_MAX = 400;
/** One line per change that comes in; six is more than a card can list without becoming a log. */
export const LIST_LINES_MAX = 6;
export const MERGE_LINE_MAX = 100;
/** A change the user can picture is a short line. Twelve words is the length of one in the reference card. */
export const LIST_LINE_WORDS_MAX = 12;
/** A card holds at most this many blocks. Four are known today, so the limit leaves room for two more without a migration. */
export const CARD_BLOCKS_MAX = 6;
/**
 * The checks drawn as chips. Eight is the cap the chips shape needs for the reference card's five checks; the
 * badge shape uses at most four of them, for what the repository's own suite does not cover.
 */
export const CHECKS_MAX = 8;
export const CHECK_LABEL_MAX = 40;
/** The two blast-radius rows: one line each. 160 characters is about two lines at the card's width. */
export const ROW_MAX = 160;
/**
 * A token the user cannot act on: a commit hash, the ID of a run, or an absolute path. It is noise in every field
 * the card draws, so the guard refuses it there. `--context` keeps it for the record: `decisions show` prints it in
 * full, and the brief is where a reader who wants it looks. Only a hex run that holds a digit counts, so "defaced"
 * is left alone.
 */
const HEX_RUN = /\b[0-9a-f]{7,64}\b/gi;
const RUN_ID = /\brun-[A-Za-z0-9][A-Za-z0-9-]*/i;
const ABSOLUTE_PATH = /(?:~\/|\/(?:Users|home|var|tmp|opt|private|Volumes|mnt)\/)[^\s,;:"'`)]*/;
/** The first token of each kind in a text, with what to call it. */
export const technicalToken = (value: string): { token: string; kind: string } | null => {
  const clean = (token: string) => token.replace(/[.,;:?!]+$/, '');
  const run = value.match(RUN_ID);
  if (run) return { token: clean(run[0]), kind: 'a run ID' };
  const hex = (value.match(HEX_RUN) ?? []).find((token) => /\d/.test(token));
  if (hex) return { token: hex, kind: 'a commit hash' };
  const path = value.match(ABSOLUTE_PATH);
  if (path) return { token: clean(path[0]), kind: 'a path on a machine' };
  return null;
};
/** How many sentences a text holds. A number before a full stop, as in 2.5, does not end one. */
export const sentenceCount = (value: string) => (value.match(/[.!?]+(?:\s+(?=[A-Z0-9"“(\[])|$)/g) ?? []).length || 1;
export const wordCount = (value: string): number => value.trim().split(/\s+/).filter(Boolean).length;
/** An open item links to at most this many earlier decisions. */
export const EARLIER_MAX = 4;
const optionSchema = z
  .object({ label: z.string().trim().min(1).max(80), detail: z.string().trim().max(300).nullable().default(null) })
  .strict();
/** One chip on the card: the name of a check, and whether it passed. */
export const decisionCheckSchema = z
  .object({ label: z.string().trim().min(1).max(CHECK_LABEL_MAX), ok: z.boolean().default(true) })
  .strict();
export type DecisionCheck = z.infer<typeof decisionCheckSchema>;
/**
 * The card's blocks, in the order the card draws them. An item stores an ordered list of at most six, one entry per
 * block kind. A block the view does not know is skipped, so a card written by a newer plugin still opens; a kind
 * added later is one union member, one renderer and one rule-table entry.
 */
export const CARD_ORDER = ['summary', 'list', 'checks', 'rows'] as const;
export type CardKind = (typeof CARD_ORDER)[number];
/** What the choice does: one or two sentences. */
const summaryBlockSchema = z
  .object({ kind: z.literal('summary'), text: z.string().trim().min(1).max(SUMMARY_MAX) })
  .strict();
/** What merges, one short line each. */
const listBlockSchema = z
  .object({
    kind: z.literal('list'),
    items: z.array(z.string().trim().min(1).max(MERGE_LINE_MAX)).min(1).max(LIST_LINES_MAX),
  })
  .strict();
/** The repository's own suite as one badge, and a chip for each check beyond it. */
const checksBlockSchema = z
  .object({
    kind: z.literal('checks'),
    verified: z.boolean().default(false),
    items: z.array(decisionCheckSchema).max(CHECKS_MAX).default([]),
  })
  .strict()
  .refine((block) => block.verified || block.items.length > 0, 'needs --verified or at least one --check');
/** The blast radius, and what stands while the user decides nothing. */
const rowsBlockSchema = z
  .object({
    kind: z.literal('rows'),
    where: z.string().trim().min(1).max(ROW_MAX).nullable().default(null),
    ifNothing: z.string().trim().min(1).max(ROW_MAX).nullable().default(null),
  })
  .strict()
  .refine((block) => block.where !== null || block.ifNothing !== null, 'needs --affects or --if-nothing');
export const cardBlockSchema = z.discriminatedUnion('kind', [
  summaryBlockSchema,
  listBlockSchema,
  checksBlockSchema,
  rowsBlockSchema,
]);
export type CardBlock = z.infer<typeof cardBlockSchema>;
/**
 * A stored block. A kind this version does not know still loads, so a card written by a newer plugin opens and the
 * view skips that block instead of dropping the whole decision.
 */
export const storedBlockSchema = z.union([cardBlockSchema, z.object({ kind: z.string() })]);
export type StoredBlock = z.infer<typeof storedBlockSchema>;
export const isCardBlock = (block: StoredBlock): block is CardBlock =>
  (CARD_ORDER as readonly string[]).includes(block.kind);
/**
 * What a caller passes for one block, by the flag that builds it. The sugar flags are the only way in v1: a block is
 * `{ kind, ... }` and the command writes the kind, so an agent cannot invent one the card cannot draw.
 */
export const CARD_OPTION: Record<CardKind, string> = {
  summary: '--summary',
  list: '--merges',
  checks: '--check',
  rows: '--affects',
};
/**
 * The one rule table beside the union: each kind's text fields, their limits, and whether the text must read as plain
 * words. The guard walks it, so a kind added to the union is guarded by construction, and a test fails when a member
 * has no entry. `plain` is for every field the card keeps open: a run ID, an absolute path or a hex run with a digit
 * in one of them is refused, and the message names --context, which the card does not draw.
 */
type BlockRule = { plain: boolean; words?: number; sentences?: number; each?: { words?: number } };
export const BLOCK_RULES: Record<CardKind, BlockRule> = {
  summary: { plain: true, words: SUMMARY_WORDS_MAX, sentences: SUMMARY_SENTENCES_MAX },
  list: { plain: true, each: { words: LIST_LINE_WORDS_MAX } },
  checks: { plain: true },
  rows: { plain: true },
};
/** Every text of a block, with the path a refusal reports it under. Narrowing per kind keeps the union honest. */
export const blockTexts = (block: StoredBlock): string[] => {
  if (!isCardBlock(block)) return [];
  switch (block.kind) {
    case 'summary':
      return [block.text];
    case 'list':
      return block.items;
    case 'checks':
      return block.items.map((check) => check.label);
    case 'rows':
      return [block.where, block.ifNothing].filter((row): row is string => typeof row === 'string' && row.length > 0);
  }
};
export type CardNote = { kind: 'refuse' | 'warn'; field: 'question' | CardKind | 'context'; message: string };
export function cardNotes(input: {
  question: string;
  review?: boolean;
  blocks?: StoredBlock[] | null;
  context?: string | null;
}): CardNote[] {
  const notes: CardNote[] = [];
  // Said exactly: the token keeps a home, and the card draws none of it.
  const into =
    '--context, which the card does not draw: `decisions show` prints it in full, and the brief is where the reader sees it';
  const plain = (field: 'question' | CardKind, value: string | null | undefined) => {
    if (!value) return;
    const found = technicalToken(value);
    if (!found) return;
    const where = field === 'question' ? 'the question' : `every ${CARD_OPTION[field]} line`;
    notes.push({
      kind: 'refuse',
      field,
      message: `${JSON.stringify(found.token)} is ${found.kind}, and ${where} stays open on the card where the user cannot act on it. Put it in ${into}`,
    });
  };
  const blocks = (input.blocks ?? []).filter(isCardBlock);
  if (!input.review) {
    plain('question', input.question);
    if (wordCount(input.question) > QUESTION_WORDS_MAX) {
      notes.push({
        kind: 'warn',
        field: 'question',
        message: `the question is ${wordCount(input.question)} words; ${QUESTION_WORDS_MAX} is one line on the card. Put the rest in --summary, which is the next block, or in the brief`,
      });
    }
  }
  for (const block of blocks) {
    const rule = BLOCK_RULES[block.kind];
    const texts = blockTexts(block);
    // The table says whether this kind's text must read as plain words; a kind added without an entry fails a test.
    if (rule.plain) for (const text of texts) plain(block.kind, text);
    for (const text of texts) {
      const words = rule.each?.words ?? rule.words;
      if (words !== undefined && wordCount(text) > words) {
        notes.push({
          kind: 'refuse',
          field: block.kind,
          message: `${CARD_OPTION[block.kind]} says ${wordCount(text)} words; ${words} is what the card shows${block.kind === 'summary' ? ' in two sentences' : ' on one line'}. Move the rest into the options' details, or into the brief`,
        });
      }
      if (rule.sentences !== undefined && sentenceCount(text) > rule.sentences) {
        notes.push({
          kind: 'refuse',
          field: block.kind,
          message: `${CARD_OPTION[block.kind]} says ${sentenceCount(text)} sentences; ${rule.sentences} is what the card shows in one line. Move the rest into the options' details, or into the brief`,
        });
      }
    }
  }
  // --context is for the record, not for the card, so a sentence there is not a defect: nothing draws it but
  // `decisions show` and the brief.
  if (!input.review && !blocks.some((block) => block.kind === 'summary')) {
    notes.push({
      kind: 'warn',
      field: 'summary',
      message:
        'recorded without --summary, so the card shows the question and the context as one paragraph. `bb agent-harness decisions card <id> --summary …` fills the blocks in on an item that is already open',
    });
  }
  return notes;
}
/**
 * The option a recommendation names, when it opens with that option's label: "Approve this exact local merge.
 * The Editor passed…" names "Approve this exact local merge". The card then marks the option and, on a card
 * that carries a summary, drops the paragraph, because the mark answers "which" and the summary says why.
 */
export function recommendedIndex(options: { label: string }[], recommendation: string | null): number {
  if (!recommendation) return -1;
  const plain = (text: string) =>
    text
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[.!?;:]+$/, '');
  const said = plain(recommendation).replace(/^(?:i (?:would )?recommend|recommend|i would|i'd) /, '');
  return options.findIndex((option) => {
    const label = plain(option.label);
    return !!label && said.startsWith(label);
  });
}
/** The biggest call an item can be worth. */
export const POINTS_MAX = 1000;
/** A local calendar date, `YYYY-MM-DD`, as the Points view and its ledger hold it. */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a local date such as 2026-12-25');
/** One entry of the points ledger, exactly as stored: its own record, not a view of the decisions. */
export const pointsEntrySchema = z
  .object({
    decisionId: z.string(),
    /** The local calendar date of the decision, not the UTC date. */
    day,
    /** The asking thread's project at the moment it was answered; null when it could not be read. */
    projectId: z.string().nullable(),
    points: z.number().int().min(0).max(POINTS_MAX),
    kind: z.enum(['decision', 'review']),
    decidedAt: z.number(),
  })
  .strict();
export type PointsEntry = z.infer<typeof pointsEntrySchema>;
/** One day of the Points view: what was decided that day and what it earned. */
export const pointsDaySchema = z
  .object({
    day,
    points: z.number().int().min(0),
    /** The distinct projects the day's entries came from. */
    projects: z.array(z.string()),
    decisions: z.array(
      z
        .object({
          id: z.string(),
          points: z.number().int().min(0),
          kind: z.enum(['decision', 'review']),
          projectId: z.string().nullable(),
          decidedAt: z.number(),
        })
        .strict(),
    ),
  })
  .strict();
export type PointsDay = z.infer<typeof pointsDaySchema>;
/**
 * One choice that only the user can make. It belongs to the thread that asked
 * (`threadId`); its PM family is read from the live thread tree, never stored,
 * so moving a PM under another PM moves its decisions with it.
 */
export const decisionSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  question: z.string(),
  context: z.string().nullable(),
  options: z.array(optionSchema),
  recommendation: z.string().nullable(),
  /**
   * The card's blocks, in the order they were recorded; the view draws them in its own fixed order. Empty on an item
   * recorded before blocks existed, and the card then draws as it did: the question, then the context as one paragraph.
   */
  blocks: z.array(storedBlockSchema).max(CARD_BLOCKS_MAX).default([]),
  /** Work is stopped until the user decides. Sorted first. */
  blocking: z.boolean(),
  /**
   * How big a call this item is, 0–1000: what the user's attention is worth here. The card shows it, and answering
   * the item adds it to that day in the Points view. A record saved before points existed reads as 50.
   */
  points: z.number().int().min(0).max(POINTS_MAX).default(50).catch(50),
  status: z.enum(['open', 'decided']),
  answer: z.string().nullable(),
  mergeApproval: mergeOffer.optional(),
  decidedBy: z.enum(['user', 'agent']).nullable(),
  /** Whether the answer was sent to the asking thread; null when it was recorded without sending. */
  delivered: z.boolean().nullable(),
  createdAt: z.number(),
  decidedAt: z.number().nullable(),
  /**
   * The analysis the user reads before deciding, as Markdown. An agent attaches
   * it when it records a harder decision, or after the user asks for more context.
   * The fields below default to null so decisions saved before they existed still load.
   */
  brief: z.string().nullable().default(null),
  briefAt: z.number().nullable().default(null),
  /**
   * The thread-storage pages the brief names, in order. The server copies each
   * page when the brief is attached, so it still shows when the thread that
   * made it is on a machine that is offline, or is gone.
   */
  briefPages: z.array(z.object({ file: z.string(), sha256: z.string() })).default([]),
  /** When the user asked the asking thread for more context. Cleared when a brief arrives. While set, the next move is the agent's. */
  contextRequestedAt: z.number().nullable().default(null),
  /** A side chat, forked from the asking thread, where the user talks the decision through. */
  discussionThreadId: z.string().nullable().default(null),
  /** Set when this item is a product review. It then shows in the Product Review view, not among the decisions. */
  review: reviewSchema.nullable().default(null),
  /**
   * A goal an agent set on this one decision by ID, in place of its PM's goals. `goalId: null` means no goal.
   * A tag from before goals had IDs (a label and a week) reads as no tag, so the PM's goals apply.
   */
  goalOverride: z.object({ goalId: z.string().nullable() }).nullable().default(null).catch(null),
  /**
   * Low-fidelity pictures of the choice where it sits on screen, one per tab, in the order given. Each page is copied
   * from thread storage like a brief page. They show on the card itself, above the answers.
   */
  mocks: z.array(z.object({ label: z.string(), file: z.string(), sha256: z.string() })).default([]),
  /** IDs of earlier decisions in which the user already answered part of this question, oldest link first. */
  earlier: z.array(z.string()).default([]),
});
export type Decision = z.infer<typeof decisionSchema>;
const listedSchema = decisionSchema.extend({
  /** Null when the asking thread no longer exists. */
  threadTitle: z.string().nullable(),
  /**
   * The project the asking thread belongs to, read from the thread on every call and never stored, so it
   * follows the thread when it moves. Null only when the thread itself is gone.
   */
  projectId: z.string().nullable(),
  /** PM threads above the asker, nearest first; the asker itself when it is a PM. Empty outside every PM family. */
  pmThreadIds: z.array(z.string()),
  pmTitle: z.string().nullable(),
  /**
   * True when the asking thread is archived or deleted. An open item is then archived with its thread:
   * it waits on nobody and is left out of every open list and count. This is read from the thread on
   * every call and never stored, so restoring the thread brings its decisions back.
   */
  threadArchived: z.boolean(),
  /** The machine the asking thread runs on, so a script can tell which machine still has an open item. Null when it cannot be read. */
  hostId: z.string().nullable(),
  hostName: z.string().nullable(),
  /** The goal this decision serves: its own, or its nearest PM's open goals. Null when there is none. `detail` lists each goal in full. */
  goal: z
    .object({ label: z.string(), lower: z.boolean(), source: z.enum(['pm', 'decision']), detail: z.string() })
    .nullable(),
  /** The decisions named in `earlier` that still exist, with what the card shows of each. */
  earlierDecisions: z.array(
    z.object({
      id: z.string(),
      question: z.string(),
      status: z.enum(['open', 'decided']),
      answer: z.string().nullable(),
      decidedAt: z.number().nullable(),
    }),
  ),
});
export type ListedDecision = z.infer<typeof listedSchema>;

const text = (max: number) => z.string().trim().min(1).max(max);
const reason = (says: string) =>
  z
    .string()
    .trim()
    .min(REVIEW_REASON_MIN, `must say ${says} in one or two full sentences (at least ${REVIEW_REASON_MIN} characters)`)
    .max(REVIEW_REASON_MAX);
/** The three reason fields, by the command option that sets each. The text says what belongs in it. */
export const REVIEW_REASONS = {
  change: {
    option: '--review-change',
    label: 'What changed',
    says: 'what the user will see that is different from before, in words a person who has not read the plan understands',
  },
  why: {
    option: '--review-why',
    label: 'Why',
    says: 'the problem this solves or the goal it serves, and where it sits in the larger work',
  },
  ask: {
    option: '--review-ask',
    label: 'I need from you',
    says: 'what the user should judge, and what each answer does',
  },
} as const;
const reviewReasons = {
  change: reason(REVIEW_REASONS.change.says),
  why: reason(REVIEW_REASONS.why.says),
  ask: reason(REVIEW_REASONS.ask.says),
};
const proofVideos = z
  .array(
    z
      .object({
        label: text(40),
        path: z.string().trim().min(1).max(1000),
        /** The second at which each review step starts in this clip. */
        stepAt: z.array(z.number().min(0)).optional(),
      })
      .strict(),
  )
  .max(PROOF_VIDEOS_MAX);
const proofLinks = z
  .array(
    z
      .object({
        label: text(40),
        url: z
          .string()
          .trim()
          .max(2000)
          .refine((value) => /^https?:\/\/[^\s/]+/i.test(value), 'must be an http:// or https:// URL'),
      })
      .strict(),
  )
  .max(PROOF_LINKS_MAX);
const decisionId = z.string().regex(/^dec_[0-9a-f]{8}$/, 'must be a decision ID such as dec_1a2b3c4d');
const earlierIds = z.array(decisionId).max(EARLIER_MAX);
/** A card shows at most this many mock tabs. */
export const MOCKS_MAX = 6;
/** One mock tab: its label, and its page by a storage-relative path that the server checks with `pageFileError`. A label equal to an answer's label ties the tab to that answer. */
const mockTabs = z.array(z.object({ label: text(80), file: text(300) }).strict()).max(MOCKS_MAX);
export const BRIEF_MAX = 20_000;
// The frontend uses these schemas too. Define the RPC contract in server.ts, not here.
export const decisionsContract = {
  /** Open decisions (blocking first, then oldest), then the newest decided ones. `pmThreadId` keeps one PM's whole subtree. */
  decisions: {
    input: z
      .object({
        status: z.enum(['open', 'decided', 'all']).optional(),
        pmThreadId: z.string().min(1).optional(),
        threadId: z.string().min(1).optional(),
        /** Only plain decisions, or only product reviews. Both when omitted. */
        kind: z.enum(['decision', 'review']).optional(),
        /** Only this decision, read directly: found even when it is an old decided item past the listed 50. */
        id: z.string().min(1).optional(),
      })
      .strict(),
    output: z.array(listedSchema),
    tags: () => [DECISIONS_TAG],
  },
  addDecision: {
    input: z
      .object({
        threadId: z.string().min(1),
        question: text(500),
        context: text(2000).nullish(),
        options: z.array(optionSchema).max(6).optional(),
        recommendation: text(500).nullish(),
        blocking: z.boolean().optional(),
        /** How big a call this is, 0–1000. Omitted, the server suggests one from the record (see `suggestPoints`). */
        points: z.number().int().min(0).max(POINTS_MAX).optional(),
        brief: text(BRIEF_MAX).nullish(),
        /**
         * The card's blocks. Omitted, the card draws the question and the context as it did before. The command writes
         * the kind of each block, so a caller never sends one the card cannot draw.
         */
        blocks: z.array(cardBlockSchema).max(CARD_BLOCKS_MAX).optional(),
        /** The thread whose storage holds the brief's pages; the asking thread when omitted. */
        pagesThreadId: z.string().min(1).nullish(),
        /** Thread-storage HTML pages that mock the choice on screen, one per tab. They are copied now, from the same thread as the brief's pages. */
        mocks: mockTabs.optional(),
        /** Makes the item a product review. The question is then the name of what was built. */
        /** This decision's own goal by ID, in place of its PM's; null for no goal. */
        goal: goalId.nullish(),
        earlier: earlierIds.optional(),
        review: z
          .object({
            merge: mergePins.optional(),
            url: z
              .string()
              .trim()
              .max(2000)
              .refine((value) => /^https?:\/\/[^\s/]+/i.test(value), 'must be an http:// or https:// URL'),
            where: text(300),
            steps: z
              .array(
                z
                  .string()
                  .trim()
                  .min(
                    REVIEW_STEP_MIN,
                    `must say where to click or what to type, and what the user should see (at least ${REVIEW_STEP_MIN} characters)`,
                  )
                  .max(400),
              )
              .min(1, 'needs at least one step')
              .max(REVIEW_STEPS_MAX),
            /**
             * Required: screenshots or videos of the expected end state, made by the agent that walked the steps.
             * Each path is absolute on the machine of `threadId` (the asking thread when omitted).
             */
            proof: z
              .object({
                screenshots: z.array(z.string().trim().min(1).max(1000)).max(PROOF_SCREENSHOTS_MAX).default([]),
                videos: proofVideos.default([]),
                links: proofLinks.default([]),
                note: text(300).nullish(),
                threadId: z.string().min(1).nullish(),
              })
              .strict()
              .refine(
                (proof) => proof.screenshots.length + proof.videos.length > 0,
                'needs at least one screenshot or one video of the expected result',
              ),
            ...reviewReasons,
          })
          .strict()
          .nullish(),
      })
      .strict()
      // The question and the summary are the two lines the card always opens with. A hash or a run ID there is noise
      // the user cannot act on, and the agent always has somewhere else to put it: --context, which the card does not draw.
      .superRefine((input, ctx) => {
        // One guard for every field the card opens: it refuses the refusals and leaves the notes to the CLI.
        for (const note of cardNotes({
          question: input.question,
          review: input.review != null,
          blocks: input.blocks ?? [],
          context: input.context ?? null,
        })) {
          if (note.kind === 'refuse') ctx.addIssue({ code: 'custom', path: [note.field], message: note.message });
        }
      }),
    output: decisionSchema,
  },
  /** Mark decided and, unless `notify` is false, send the answer to the asking thread. */
  decideDecision: {
    // The answer is the user's own text and has no length limit of ours. BB's limit on one stored record is checked when it is saved.
    input: z
      .object({
        id: z.string().min(1),
        answer: z.string().trim().min(1),
        decidedBy: z.enum(['user', 'agent']).optional(),
        notify: z.boolean().optional(),
        /**
         * Images to send with the answer, already uploaded as project attachments of the asking thread's project
         * (`projects.attachments.upload`). They reach the asking thread the way an image attached in chat does.
         */
        images: answerImages.optional(),
      })
      .strict(),
    output: decisionSchema,
  },
  /** Attach or replace the brief. This also ends a pending request for more context. */
  setDecisionBrief: {
    input: z
      .object({ id: z.string().min(1), brief: text(BRIEF_MAX), pagesThreadId: z.string().min(1).nullish() })
      .strict(),
    output: decisionSchema,
  },
  /**
   * Add to an open product review: its reason fields, or proof videos and links. Only the parts
   * passed change. Videos replace the review's videos; they are read on the machine of `proofThreadId`.
   */
  setReviewDetails: {
    input: z
      .object({
        id: z.string().min(1),
        change: reviewReasons.change.optional(),
        why: reviewReasons.why.optional(),
        ask: reviewReasons.ask.optional(),
        /** Replaces the review's screenshots, from the machine of `proofThreadId`; omitted, the screenshots stay. */
        screenshots: z.array(z.string().trim().min(1).max(1000)).min(1).max(PROOF_SCREENSHOTS_MAX).optional(),
        videos: proofVideos.min(1).optional(),
        links: proofLinks.min(1).optional(),
        proofThreadId: z.string().min(1).nullish(),
      })
      .strict(),
    output: decisionSchema,
  },
  /**
   * Fill in or replace the labelled blocks of a decision that is already recorded, so an open card can be upgraded
   * in place instead of withdrawn and asked again. Only the parts passed change; a block is started by its line.
   */
  setDecisionCard: {
    input: z.object({ id: z.string().min(1), blocks: z.array(cardBlockSchema).min(1).max(CARD_BLOCKS_MAX) }).strict(),
    output: decisionSchema,
  },
  /** Attach or replace the mock tabs of an open decision. */
  setDecisionMocks: {
    input: z
      .object({ id: z.string().min(1), mocks: mockTabs.min(1), pagesThreadId: z.string().min(1).nullish() })
      .strict(),
    output: decisionSchema,
  },
  /** One copied mock of a decision, by its tab's position. */
  decisionMock: {
    input: z.object({ id: z.string().min(1), index: z.number().int().min(0) }).strict(),
    output: z.object({ html: z.string(), sha256: z.string() }).strict(),
  },
  /** One copied page of a decision's brief, by the path the brief names. */
  decisionBriefPage: {
    input: z.object({ id: z.string().min(1), file: z.string().min(1) }).strict(),
    output: z.object({ html: z.string(), sha256: z.string() }).strict(),
  },
  /** The user cannot decide yet: ask the asking thread to write a brief. The decision stays open. */
  requestDecisionContext: { input: z.object({ id: z.string().min(1) }).strict(), output: decisionSchema },
  /**
   * The Points view's one read: the days in a range with what each held, and the ledger's whole total. `projectId`
   * keeps one project's entries; omitted or null, every project counts. No CLI subcommand reads it.
   */
  points: {
    input: z
      .object({
        from: day,
        to: day,
        projectId: z.string().min(1).nullish(),
      })
      .strict(),
    output: z
      .object({
        days: z.array(pointsDaySchema),
        totals: z.object({ points: z.number().int().min(0), decisions: z.number().int().min(0) }).strict(),
        /** The oldest day the ledger still keeps, or null when it is empty. */
        oldestDay: z.string().nullable(),
      })
      .strict(),
    tags: () => [DECISIONS_TAG],
  },
  /** Open the decision's side chat, creating it from the asking thread on first use. */
  discussDecision: {
    input: z.object({ id: z.string().min(1) }).strict(),
    output: z.object({ threadId: z.string() }).strict(),
  },
  /** Link an open item to earlier decisions that already answered part of it. Links already present are kept. */
  linkEarlierDecisions: {
    input: z.object({ id: z.string().min(1), earlier: earlierIds.min(1) }).strict(),
    output: decisionSchema,
  },
  /** Remove an open decision that no longer needs an answer. Nothing is sent. With `undoable` it can be put back by `restoreDecision` for a short time. */
  withdrawDecision: {
    input: z.object({ id: z.string().min(1), undoable: z.boolean().optional() }).strict(),
    output: z.object({ withdrawn: z.literal(true) }).strict(),
  },
  /** Put back an item that was withdrawn with `undoable`, as it was: open, with its brief pages, mocks and proof. */
  restoreDecision: { input: z.object({ id: z.string().min(1) }).strict(), output: decisionSchema },
  /** Set a goal on one decision in place of its PM's: `goal` names it by ID, `goal: null` means no goal, `inherit` goes back to the PM's goals. */
  tagDecisionGoal: {
    input: z
      .object({ id: z.string().min(1), goal: goalId.nullable().optional(), inherit: z.boolean().optional() })
      .strict(),
    output: decisionSchema,
  },
};

type Urgency = Pick<Decision, 'blocking' | 'createdAt' | 'id'> & { goal?: { lower: boolean } | null };
/** Blocking first; then tied to a main goal, a lower-priority goal, no goal; then the longest-waiting. */
export const byUrgency = (a: Urgency, b: Urgency) =>
  Number(b.blocking) - Number(a.blocking) ||
  goalRank(a.goal) - goalRank(b.goal) ||
  a.createdAt - b.createdAt ||
  a.id.localeCompare(b.id);
