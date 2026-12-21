import { z } from "zod";
import { goalRank } from "./goals";

/** A goal on the Goals page, by its ID. */
const goalId = z.string().trim().regex(/^g\d+$/, "must be a goal ID such as g12 (bb agent-harness goals get)");

export const DECISIONS_TAG = "decisions";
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
export const PROOF_ROUTE = "/proof";
export const proofFileUrl = (id: string) => `/api/v1/plugins/agent-harness/http${PROOF_ROUTE}?file=${encodeURIComponent(id)}`;
/** A proof file in the plugin's own database (`proof-store.ts`). `id` is null when the file is not in the store; the card then says it is missing. */
const storedProofSchema = z.object({ id: z.string().nullable().default(null), name: z.string(), mimeType: z.string(), sizeBytes: z.number() });
export type StoredProof = z.infer<typeof storedProofSchema>;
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
  videos: z.array(proofVideoSchema).default([]),
  /** Pages that add to the proof, such as a hosted walkthrough. A link never stands in for a screenshot or a video. */
  links: z.array(z.object({ label: z.string(), url: z.string() })).default([]),
});
export type ReviewProof = z.infer<typeof proofSchema>;
/** Each of a review's three reason fields is this long: enough for one or two full sentences, short enough to read on the card. */
export const REVIEW_REASON_MIN = 40;
export const REVIEW_REASON_MAX = 400;
export const MERGE_RESULT = "Looks good, merge";
export const MERGE_ROUTE = "/review-merge";
const sha = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/, "expected a full lowercase commit SHA")
  .refine(value => !/^0+$/.test(value), "a null SHA is not a commit");
const mergePins = z.object({
  candidateSha: sha, targetSha: sha,
  targetBranch: z.string().max(255).regex(/^[A-Za-z0-9_][A-Za-z0-9._/-]*$/)
    .refine(name => !name.includes("..") && !name.endsWith(".") && !name.startsWith("refs/") &&
      name.split("/").every(part => part && !part.startsWith(".") && !part.endsWith(".lock")), "expected a short local branch name"),
  attemptId: z.string().max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
}).strict().refine(p => p.candidateSha.length === p.targetSha.length && p.candidateSha !== p.targetSha,
  "expected distinct commits of the same SHA format");
export type MergePins = z.infer<typeof mergePins>;
// The server issues a fresh revision when the displayed evidence changes.
const mergeOffer = z.object({ pins: mergePins, revision: z.string().uuid() }).strict();
export type MergeOffer = z.infer<typeof mergeOffer>;
const answerImages = z.array(z.object({ path: z.string().min(1), name: z.string().optional(), sourceProjectId: z.string().optional() }).strict()).max(8);
export const mergeClick = z.object({
  id: z.string().regex(/^dec_[0-9a-f]{8}$/), offer: mergeOffer, feedback: z.string().optional(), images: answerImages.optional(),
}).strict();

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
export const REVIEW_ANSWERS = ["Looks good", "Needs changes"] as const;
/** An open item links to at most this many earlier decisions. */
export const EARLIER_MAX = 4;
const optionSchema = z.object({ label: z.string().trim().min(1).max(80), detail: z.string().trim().max(300).nullable().default(null) }).strict();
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
  /** Work is stopped until the user decides. Sorted first. */
  blocking: z.boolean(),
  status: z.enum(["open", "decided"]),
  answer: z.string().nullable(),
  mergeApproval: mergeOffer.optional(),
  decidedBy: z.enum(["user", "agent"]).nullable(),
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
  goal: z.object({ label: z.string(), lower: z.boolean(), source: z.enum(["pm", "decision"]), detail: z.string() }).nullable(),
  /** The decisions named in `earlier` that still exist, with what the card shows of each. */
  earlierDecisions: z.array(z.object({ id: z.string(), question: z.string(), status: z.enum(["open", "decided"]), answer: z.string().nullable(), decidedAt: z.number().nullable() })),
});
export type ListedDecision = z.infer<typeof listedSchema>;

const text = (max: number) => z.string().trim().min(1).max(max);
const reason = (says: string) => z.string().trim().min(REVIEW_REASON_MIN, `must say ${says} in one or two full sentences (at least ${REVIEW_REASON_MIN} characters)`).max(REVIEW_REASON_MAX);
/** The three reason fields, by the command option that sets each. The text says what belongs in it. */
export const REVIEW_REASONS = {
  change: { option: "--review-change", label: "What changed", says: "what the user will see that is different from before, in words a person who has not read the plan understands" },
  why: { option: "--review-why", label: "Why", says: "the problem this solves or the goal it serves, and where it sits in the larger work" },
  ask: { option: "--review-ask", label: "I need from you", says: "what the user should judge, and what each answer does" },
} as const;
const reviewReasons = { change: reason(REVIEW_REASONS.change.says), why: reason(REVIEW_REASONS.why.says), ask: reason(REVIEW_REASONS.ask.says) };
const proofVideos = z.array(z.object({ label: text(40), path: z.string().trim().min(1).max(1000),
  /** The second at which each review step starts in this clip. */
  stepAt: z.array(z.number().min(0)).optional() }).strict()).max(PROOF_VIDEOS_MAX);
const proofLinks = z.array(z.object({ label: text(40), url: z.string().trim().max(2000).refine(value => /^https?:\/\/[^\s/]+/i.test(value), "must be an http:// or https:// URL") }).strict()).max(PROOF_LINKS_MAX);
const decisionId = z.string().regex(/^dec_[0-9a-f]{8}$/, "must be a decision ID such as dec_1a2b3c4d");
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
    input: z.object({ status: z.enum(["open", "decided", "all"]).optional(), pmThreadId: z.string().min(1).optional(), threadId: z.string().min(1).optional(),
      /** Only plain decisions, or only product reviews. Both when omitted. */
      kind: z.enum(["decision", "review"]).optional(),
      /** Only this decision, read directly: found even when it is an old decided item past the listed 50. */
      id: z.string().min(1).optional() }).strict(),
    output: z.array(listedSchema),
    tags: () => [DECISIONS_TAG],
  },
  addDecision: {
    input: z.object({ threadId: z.string().min(1), question: text(500), context: text(2000).nullish(), options: z.array(optionSchema).max(6).optional(),
      recommendation: text(500).nullish(), blocking: z.boolean().optional(), brief: text(BRIEF_MAX).nullish(),
      /** The thread whose storage holds the brief's pages; the asking thread when omitted. */
      pagesThreadId: z.string().min(1).nullish(),
      /** Thread-storage HTML pages that mock the choice on screen, one per tab. They are copied now, from the same thread as the brief's pages. */
      mocks: mockTabs.optional(),
      /** Makes the item a product review. The question is then the name of what was built. */
      /** This decision's own goal by ID, in place of its PM's; null for no goal. */
      goal: goalId.nullish(),
      earlier: earlierIds.optional(),
      review: z.object({
        merge: mergePins.optional(),
        url: z.string().trim().max(2000).refine(value => /^https?:\/\/[^\s/]+/i.test(value), "must be an http:// or https:// URL"),
        where: text(300),
        steps: z.array(z.string().trim().min(REVIEW_STEP_MIN, `must say where to click or what to type, and what the user should see (at least ${REVIEW_STEP_MIN} characters)`).max(400))
          .min(1, "needs at least one step").max(REVIEW_STEPS_MAX),
        /**
         * Required: screenshots or videos of the expected end state, made by the agent that walked the steps.
         * Each path is absolute on the machine of `threadId` (the asking thread when omitted).
         */
        proof: z.object({
          screenshots: z.array(z.string().trim().min(1).max(1000)).max(PROOF_SCREENSHOTS_MAX).default([]),
          videos: proofVideos.default([]),
          links: proofLinks.default([]),
          note: text(300).nullish(),
          threadId: z.string().min(1).nullish(),
        }).strict().refine(proof => proof.screenshots.length + proof.videos.length > 0, "needs at least one screenshot or one video of the expected result"),
        ...reviewReasons,
      }).strict().nullish() }).strict(),
    output: decisionSchema,
  },
  /** Mark decided and, unless `notify` is false, send the answer to the asking thread. */
  decideDecision: {
    // The answer is the user's own text and has no length limit of ours. BB's limit on one stored record is checked when it is saved.
    input: z.object({ id: z.string().min(1), answer: z.string().trim().min(1), decidedBy: z.enum(["user", "agent"]).optional(), notify: z.boolean().optional(),
      /**
       * Images to send with the answer, already uploaded as project attachments of the asking thread's project
       * (`projects.attachments.upload`). They reach the asking thread the way an image attached in chat does.
       */
      images: answerImages.optional() }).strict(),
    output: decisionSchema,
  },
  /** Attach or replace the brief. This also ends a pending request for more context. */
  setDecisionBrief: { input: z.object({ id: z.string().min(1), brief: text(BRIEF_MAX), pagesThreadId: z.string().min(1).nullish() }).strict(), output: decisionSchema },
  /**
   * Add to an open product review: its reason fields, or proof videos and links. Only the parts
   * passed change. Videos replace the review's videos; they are read on the machine of `proofThreadId`.
   */
  setReviewDetails: {
    input: z.object({ id: z.string().min(1), change: reviewReasons.change.optional(), why: reviewReasons.why.optional(), ask: reviewReasons.ask.optional(),
      videos: proofVideos.min(1).optional(), links: proofLinks.min(1).optional(), proofThreadId: z.string().min(1).nullish() }).strict(),
    output: decisionSchema,
  },
  /** Attach or replace the mock tabs of an open decision. */
  setDecisionMocks: { input: z.object({ id: z.string().min(1), mocks: mockTabs.min(1), pagesThreadId: z.string().min(1).nullish() }).strict(), output: decisionSchema },
  /** One copied mock of a decision, by its tab's position. */
  decisionMock: { input: z.object({ id: z.string().min(1), index: z.number().int().min(0) }).strict(), output: z.object({ html: z.string(), sha256: z.string() }).strict() },
  /** One copied page of a decision's brief, by the path the brief names. */
  decisionBriefPage: { input: z.object({ id: z.string().min(1), file: z.string().min(1) }).strict(), output: z.object({ html: z.string(), sha256: z.string() }).strict() },
  /** The user cannot decide yet: ask the asking thread to write a brief. The decision stays open. */
  requestDecisionContext: { input: z.object({ id: z.string().min(1) }).strict(), output: decisionSchema },
  /** Open the decision's side chat, creating it from the asking thread on first use. */
  discussDecision: { input: z.object({ id: z.string().min(1) }).strict(), output: z.object({ threadId: z.string() }).strict() },
  /** Link an open item to earlier decisions that already answered part of it. Links already present are kept. */
  linkEarlierDecisions: { input: z.object({ id: z.string().min(1), earlier: earlierIds.min(1) }).strict(), output: decisionSchema },
  /** Remove an open decision that no longer needs an answer. Nothing is sent. With `undoable` it can be put back by `restoreDecision` for a short time. */
  withdrawDecision: { input: z.object({ id: z.string().min(1), undoable: z.boolean().optional() }).strict(), output: z.object({ withdrawn: z.literal(true) }).strict() },
  /** Put back an item that was withdrawn with `undoable`, as it was: open, with its brief pages, mocks and proof. */
  restoreDecision: { input: z.object({ id: z.string().min(1) }).strict(), output: decisionSchema },
  /** Set a goal on one decision in place of its PM's: `goal` names it by ID, `goal: null` means no goal, `inherit` goes back to the PM's goals. */
  tagDecisionGoal: { input: z.object({ id: z.string().min(1), goal: goalId.nullable().optional(), inherit: z.boolean().optional() }).strict(), output: decisionSchema },
};

type Urgency = Pick<Decision, "blocking" | "createdAt" | "id"> & { goal?: { lower: boolean } | null };
/** Blocking first; then tied to a main goal, a lower-priority goal, no goal; then the longest-waiting. */
export const byUrgency = (a: Urgency, b: Urgency) =>
  Number(b.blocking) - Number(a.blocking) || goalRank(a.goal) - goalRank(b.goal) || a.createdAt - b.createdAt || a.id.localeCompare(b.id);

