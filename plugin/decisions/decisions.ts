import { cliCommand, PluginCliError, type BbPluginApi, type PluginCliCommand } from '@get-bb/plugin-sdk';
import { formatIdle, isPmTitle } from '../threads-model';
import {
  BRIEF_MAX,
  byUrgency,
  DECISIONS_TAG,
  decisionSchema,
  decisionsContract,
  PROOF_LINKS_MAX,
  PROOF_MAX_AGE_MS,
  PROOF_REPLACEMENTS_MAX,
  PROOF_SCREENSHOT_MAX_BYTES,
  PROOF_SCREENSHOTS_MAX,
  PROOF_VIDEO_MAX_BYTES,
  PROOF_VIDEOS_MAX,
  EARLIER_MAX,
  MOCKS_MAX,
  REVIEW_REASON_MAX,
  REVIEW_REASON_MIN,
  REVIEW_REASONS,
  REVIEW_STEP_MIN,
  REVIEW_STEPS_MAX,
  QUESTION_WORDS_MAX,
  SUMMARY_WORDS_MAX,
  SUMMARY_SENTENCES_MAX,
  LIST_LINES_MAX,
  MERGE_LINE_MAX,
  CHECKS_MAX,
  CHECK_LABEL_MAX,
  ROW_MAX,
  CARD_ORDER,
  cardNotes,
  isCardBlock,
  MERGE_RESULT,
  MERGE_ROUTE,
  mergeClick,
  type MergeOffer,
  type MergePins,
  type Decision,
  type DecisionCheck,
  type CardBlock,
  type ListedDecision,
} from './contract';
import { proofStore } from './proof-store';
import { pageStore } from './page-store';
import { newQuestion } from '../questions';
import { briefPageFiles } from './brief-pages';
import { pageFileError } from '../pages/segments';
import { readStoragePage } from '../pages/storage';
import { effectiveGoal, goalStore, type OwnedGoal } from './goals';
import { localDay, pointsLedger, suggestStoredPoints, suggestPoints, POINTS_MAX } from './points';

const samePins = (a: MergePins, b: MergePins) =>
  a.candidateSha === b.candidateSha &&
  a.targetSha === b.targetSha &&
  a.targetBranch === b.targetBranch &&
  a.attemptId === b.attemptId;

const PREFIX = 'decision:';
/** One item dismissed from its card, kept so Undo can put it back: `decision-held:<decision id>`. */
const HELD_PREFIX = 'decision-held:';
/** How long a dismissed item can be put back. After it, the record, its brief pages, mocks and proof files are deleted. Far longer than the notice with Undo, which stays while the pointer rests on it. */
export const UNDO_MS = 10 * 60_000;
/**
 * BB's limit on one plugin KV value (`KV_VALUE_MAX_BYTES` in the SDK, 256 KiB). A decision is stored as one value, so
 * this is the only limit on the length of an answer, and it is BB's, not this plugin's.
 */
export const DECISION_RECORD_MAX_BYTES = 256 * 1024;
const recordBytes = (decision: Decision) => Buffer.byteLength(JSON.stringify(decision), 'utf8');
/** The start of a long text, for an error message. The stored text is never shortened. */
/** How much of a decided answer `bb decisions list` prints as text. `bb decisions show` and `--json` give the whole answer. */
const LISTED_ANSWER_MAX = 1000;
/** Whether a stored record already carries the points it was given, as records saved after points existed do. */
const hasPoints = (stored: unknown) =>
  typeof stored === 'object' && stored !== null && typeof (stored as { points?: unknown }).points === 'number';
const excerpt = (text: string) =>
  text.length > 200 ? `${text.slice(0, 200)}… (${text.length.toLocaleString('en-US')} characters)` : text;
/** Decided items are a log; only the newest are kept and listed. */
const DECIDED_KEPT = 200;
const DECIDED_LISTED = 50;

/** What the asking thread receives. The first line names the decision so the agent can match it. */
export function answerMessage(
  decision: Pick<Decision, 'id' | 'question' | 'review' | 'mergeApproval'>,
  answer: string,
  decidedBy: 'user' | 'agent',
) {
  if (decision.review && decision.mergeApproval) {
    return (
      `[Product review ${decision.id} answered by the user]\nResult: ${MERGE_RESULT}\n` +
      `Local merge approval: ${JSON.stringify(decision.mergeApproval)}\n` +
      'Check the delivered mergeApproval record and recheck all four pins before one local merge. ' +
      'If stale, stop and request fresh review. No push or deploy.\n' +
      `Reviewed: ${decision.question}\nLink: ${decision.review.url}${answer.slice(MERGE_RESULT.length)}`
    );
  }
  if (decision.review) {
    return (
      `[Product review ${decision.id} ${decidedBy === 'user' ? 'answered by the user' : 'recorded by an agent'}]\n` +
      `Reviewed: ${decision.question}\nLink: ${decision.review.url}\nResult: ${answer}\n\n` +
      'This review is recorded and closed. If changes are needed, make them, check the link again, and record a new product review item when the work is ready to try.'
    );
  }
  return (
    `[Decision ${decision.id} ${decidedBy === 'user' ? 'answered by the user' : 'decided; recorded by an agent'}]\n` +
    `Question: ${decision.question}\nAnswer: ${answer}\n\nThis decision is recorded as decided. Continue the work that waited on it.`
  );
}

/** The image type from the first bytes of a file, or null. The file name is not trusted. */
export function imageType(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  const starts = (...values: number[]) => values.every((value, index) => bytes[index] === value);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (
    starts(0x52, 0x49, 0x46, 0x46) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return 'image/webp';
  return null;
}

/** A screen recording's type, from its first bytes: an MP4 file names its brand in an `ftyp` box, a WebM file starts with the EBML mark. */
export function videoType(bytes: Uint8Array): 'video/mp4' | 'video/webm' | null {
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return 'video/mp4';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
  return null;
}

/** What the asking thread receives when the user wants more before deciding. */
export function contextRequestMessage(decision: Pick<Decision, 'id' | 'question'>) {
  return (
    `[Decision ${decision.id} needs more context]
Question: ${decision.question}

` +
    'The user cannot decide yet and asked for more context. Write a brief in Markdown that lets them decide, then attach it to the decision:\n\n' +
    `  bb agent-harness decisions brief ${decision.id} --markdown "$(cat brief.md)"\n\n` +
    'Cover what each option does, what it costs, the evidence you have (data, code, examples), what is hard to undo, and your recommendation with its reason. ' +
    'Write for a reader who has not seen this thread. Put the recommendation and its main reason first, in Markdown. ' +
    'Then show what a picture explains better than text (a flow across parts, a before and after, a comparison of options) with the explain-inline skill: ' +
    "render the page into this thread's storage, and put its ::inline-vis line on its own line in the brief. " +
    'The page then shows inside the decision. Keep the text readable without the pages, because the brief is also read from the command line. ' +
    'If the choice is about something the user sees on a screen (wording, a layout, a control), also put a mock on the card, one tab per state: ' +
    `bb agent-harness decisions mock ${decision.id} --mock 'Before :: mocks/<name>-before.html' --mock '<option label> :: mocks/<name>-<option>.html'. ` +
    'Follow the decisions skill for the details. ' +
    `The limit is ${BRIEF_MAX} characters. The decision stays open; do not decide it yourself.`
  );
}

/** The first message in a decision's side chat. The fork already has the asking thread's context. */
export function discussionMessage(decision: Pick<Decision, 'id' | 'question' | 'options' | 'recommendation'>) {
  return (
    `I need to decide this and want to talk it through first.\n\nDecision ${decision.id}: ${decision.question}\n` +
    decision.options
      .map((option, index) => `Option ${index + 1}: ${option.label}${option.detail ? ` (${option.detail})` : ''}\n`)
      .join('') +
    (decision.recommendation ? `Your recommendation: ${decision.recommendation}\n` : '') +
    '\nStart with a short summary of what each option leads to and which one you would choose. Then wait for my questions. ' +
    'This side chat is for discussion only: do not change files, and do not record, answer or withdraw the decision.'
  );
}

/** What the sugar flags name, before they become blocks. Each kind has at most one block on a card. */
export type CardParts = {
  summary?: string;
  merges?: string[];
  verified?: boolean;
  checks?: DecisionCheck[];
  where?: string | null;
  ifNothing?: string | null;
};
/**
 * The blocks the flags build, in the card's own order. A kind is present only when a flag named it, so an item keeps
 * whatever it had for the kinds a later command does not mention.
 */
export const cardBlocks = (parts: CardParts): CardBlock[] => [
  ...(parts.summary !== undefined ? [{ kind: 'summary' as const, text: parts.summary.trim() }] : []),
  ...(parts.merges?.length
    ? [{ kind: 'list' as const, items: parts.merges.map((item) => item.trim()).filter(Boolean) }]
    : []),
  ...(parts.verified !== undefined || parts.checks?.length
    ? [
        {
          kind: 'checks' as const,
          verified: parts.verified ?? false,
          items: (parts.checks ?? []).map((check) => ({ label: check.label.trim(), ok: check.ok })),
        },
      ]
    : []),
  ...(parts.where !== undefined || parts.ifNothing !== undefined
    ? [{ kind: 'rows' as const, where: parts.where?.trim() || null, ifNothing: parts.ifNothing?.trim() || null }]
    : []),
];

function createHandlers(bb: BbPluginApi, readGoals: () => readonly OwnedGoal[]) {
  const proofs = proofStore(bb);
  const pages = pageStore(bb);
  const ledger = pointsLedger(bb);
  const key = (id: string) => PREFIX + id;
  const changed = () => bb.rpc.experimental_invalidate([DECISIONS_TAG]);
  const read = async (id: string) => {
    const saved = await bb.storage.kv.get(key(id));
    if (saved === undefined) return null;
    const decision = decisionSchema.parse(saved);
    return hasPoints(saved) ? decision : { ...decision, points: suggestStoredPoints(decision) };
  };
  const required = async (id: string) => {
    const decision = await read(id);
    if (!decision) throw new Error(`Decision ${id} not found.`);
    return decision;
  };
  const all = async () =>
    (
      await Promise.all(
        (await bb.storage.kv.list(PREFIX)).map(async (storedKey) => {
          const saved = await bb.storage.kv.get(storedKey);
          const parsed = decisionSchema.safeParse(saved);
          if (!parsed.success) return [];
          return [hasPoints(saved) ? parsed.data : { ...parsed.data, points: suggestStoredPoints(parsed.data) }];
        }),
      )
    ).flat();
  // One key per decision, so writes to different decisions never overwrite each other.
  const save = async (decision: Decision, creating = false) => {
    if (!creating && decision.status === 'open' && decision.review?.merge) {
      decision.review.merge.revision = crypto.randomUUID();
    }
    await bb.storage.kv.set(key(decision.id), decision);
    return decision;
  };
  // A late brief edit, dismissal or parallel answer must not overwrite a consumed approval.
  const writing = new Set<string>();
  async function exclusive<T>(key: string, run: () => Promise<T>) {
    if (writing.has(key)) throw new Error('This review is already being updated. Refresh the card.');
    writing.add(key);
    try {
      return await run();
    } finally {
      writing.delete(key);
    }
  }
  const goals = goalStore(readGoals);
  /** The goal a decision is tagged with must exist, so a typo cannot hide the PM's goals. */
  async function requireGoal(goalId: string) {
    const all = await goals.goals();
    if (!all)
      throw new Error(
        "The goals cannot be read, so a goal cannot be checked. Leave --goal out; the PM's goals still apply when they can be read again.",
      );
    if (!all.some((goal) => goal.id === goalId))
      throw new Error(`Goal ${goalId} not found. bb agent-harness goals get lists every goal with its ID.`);
    return goalId;
  }
  /** What a card shows of each earlier decision an item links to. A link whose decision is gone is left out. */
  async function earlierDecisions(
    decision: Decision,
    loaded: Map<string, Decision>,
  ): Promise<ListedDecision['earlierDecisions']> {
    const found = await Promise.all(decision.earlier.map(async (id) => loaded.get(id) ?? (await read(id))));
    return found.flatMap((earlier) =>
      earlier
        ? [
            {
              id: earlier.id,
              question: earlier.question,
              status: earlier.status,
              answer: earlier.status === 'decided' ? earlier.answer : null,
              decidedAt: earlier.decidedAt,
            },
          ]
        : [],
    );
  }
  /** The IDs to link, each checked to exist. An item cannot link to itself. */
  async function existingEarlier(ids: string[], ownId: string | null) {
    const unique = [...new Set(ids)];
    if (ownId && unique.includes(ownId)) throw new Error(`${ownId} cannot link to itself as an earlier decision.`);
    await Promise.all(unique.map(required));
    return unique;
  }
  const remove = async (id: string) => {
    await bb.storage.kv.delete(key(id));
    pages.deleteDecision(id);
    proofs.deleteDecision(id);
  };
  /** The asking thread's project when the item was answered, so the calendar can keep one project's days. Never a reason to fail an answer. */
  async function askingProject(threadId: string): Promise<string | null> {
    try {
      const thread = await bb.sdk.threads.get({ threadId });
      return typeof thread.projectId === 'string' && thread.projectId ? thread.projectId : null;
    } catch {
      return null;
    }
  }
  /** Add an answered item's points to the day it was answered. The ledger keeps one entry per decision. */
  async function award(decision: Decision) {
    if (decision.decidedAt === null) return;
    await ledger.award({
      decisionId: decision.id,
      day: localDay(decision.decidedAt),
      projectId: await askingProject(decision.threadId),
      points: decision.points,
      kind: decision.review ? 'review' : 'decision',
      decidedAt: decision.decidedAt,
    });
  }
  /** Delete every held item whose time to undo is over. It runs after that time, before the next item is held, and at start, for an item held when the plugin last stopped. */
  const purgeHeld = async () => {
    for (const storedKey of await bb.storage.kv.list(HELD_PREFIX)) {
      const entry = await bb.storage.kv.get<{ heldAt: number }>(storedKey);
      // No entry: the item was restored after the list was read, so its pages and proof are in use again.
      if (!entry || Date.now() - entry.heldAt < UNDO_MS) continue;
      const id = storedKey.slice(HELD_PREFIX.length);
      await bb.storage.kv.delete(storedKey);
      pages.deleteDecision(id);
      proofs.deleteDecision(id);
    }
  };
  const purgeTimers = new Set<ReturnType<typeof setTimeout>>();
  const purgeHeldLater = () => {
    const timer = setTimeout(() => {
      purgeTimers.delete(timer);
      void purgeHeld().catch(() => {});
    }, UNDO_MS + 1_000);
    timer.unref?.();
    purgeTimers.add(timer);
  };
  bb.onDispose(() => {
    for (const timer of purgeTimers) clearTimeout(timer);
    purgeTimers.clear();
  });
  void purgeHeld().catch(() => {});
  purgeHeldLater();

  /**
   * Read one page from a thread's storage, on whichever machine that thread runs. The path rules, the size limit and
   * the reasons are those of `readStoragePage`; `name` is what the errors call the page.
   */
  async function readPage(threadId: string, file: string, name: string, hint: string) {
    return { file, ...(await readStoragePage(bb.sdk, threadId, file, undefined, { name, hint })) };
  }
  /**
   * Read the pages a brief names from one thread's storage. Nothing is saved
   * here, so a brief with a missing or oversized page is refused before the
   * decision changes.
   */
  async function readBriefPages(brief: string, pagesThreadId: string) {
    const { files, errors } = briefPageFiles(brief);
    if (errors.length) throw new Error(`The brief has a page line that cannot be shown. ${errors.join('; ')}`);
    return Promise.all(
      files.map((file) =>
        readPage(
          pagesThreadId,
          file,
          'brief page',
          'Render the page there first, or name the thread that holds it (--pages-thread).',
        ),
      ),
    );
  }
  type ProofInput = {
    /** Replace the review's screenshots. Omitted, its screenshots stay as they are. */
    screenshots?: string[];
    videos?: { label: string; path: string; stepAt?: number[] }[];
    links?: { label: string; url: string }[];
    note?: string | null;
    threadId?: string | null;
  };
  /**
   * Read a review's proof files. Each path names a file on the machine where
   * `proofThreadId` runs, which is a remote machine for a remote thread. Nothing is
   * stored here, so a bad file is refused before the review exists or changes.
   * A file must be a real image or video, made recently: one from an earlier
   * session does not show that the steps work now.
   */
  async function readProof(proof: ProofInput, askingThreadId: string, stepCount: number) {
    const proofThreadId = proof.threadId ?? askingThreadId;
    const thread = await bb.sdk.threads.get({ threadId: proofThreadId, include: 'environment' });
    const hostId =
      'environment' in thread && typeof thread.environment?.hostId === 'string' ? thread.environment.hostId : undefined;
    const now = Date.now();
    let checkedAt = 0;
    const read = async (path: string, what: 'screenshot' | 'video') => {
      if (!path.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(path))
        throw new Error(`The proof ${what} path must be absolute: ${path}`);
      let file;
      try {
        file = await bb.sdk.files.read({ path, ...(hostId ? { hostId } : {}) });
      } catch (cause) {
        throw new Error(
          `Could not read the proof ${what} ${path} on the machine of thread ${proofThreadId} (${cause instanceof Error ? cause.message : String(cause)}).`,
        );
      }
      if (file.contentEncoding !== 'base64')
        throw new Error(`The proof ${what} ${path} is a text file, not ${what === 'video' ? 'a video' : 'an image'}.`);
      const takenAt = 'modifiedAtMs' in file && typeof file.modifiedAtMs === 'number' ? file.modifiedAtMs : now;
      if (now - takenAt > PROOF_MAX_AGE_MS) {
        throw new Error(
          `The proof ${what} ${path} was made ${formatIdle(now - takenAt)} ago. Walk the steps again now and ${what === 'video' ? 'record them again' : 'take a new screenshot'}: proof must be from the last ${formatIdle(PROOF_MAX_AGE_MS)}.`,
        );
      }
      checkedAt = Math.max(checkedAt, Math.min(takenAt, now));
      return { bytes: Buffer.from(file.content, 'base64'), name: path.split(/[\\/]/).pop() || `proof-${what}` };
    };
    const screenshots: { name: string; mimeType: string; bytes: Uint8Array }[] = [];
    for (const path of proof.screenshots ?? []) {
      const { bytes, name } = await read(path, 'screenshot');
      const mimeType = imageType(bytes);
      if (!mimeType) throw new Error(`The proof screenshot ${path} is not a PNG, JPEG or WebP image.`);
      if (bytes.byteLength > PROOF_SCREENSHOT_MAX_BYTES)
        throw new Error(
          `The proof screenshot ${path} is ${bytes.byteLength} bytes; the limit is ${PROOF_SCREENSHOT_MAX_BYTES}. Capture the visible area, not the full page.`,
        );
      screenshots.push({ name, mimeType, bytes });
    }
    const requested = proof.videos ?? [];
    const labels = requested.map((video) => video.label.toLowerCase());
    if (new Set(labels).size !== labels.length)
      throw new Error(
        "Two proof videos have the same label. Give each clip its own short label, such as 'V1 Today' and 'V2 Today'.",
      );
    if (requested.some((video) => video.stepAt?.length) && requested.some((video) => !video.stepAt?.length)) {
      throw new Error(
        'One proof video has step times and another has none. Give --proof-step-at for every video or for none: the card moves both clips to the same step together.',
      );
    }
    const videos: { label: string; stepAt: number[]; name: string; mimeType: string; bytes: Uint8Array }[] = [];
    for (const { label, path, stepAt = [] } of requested) {
      if (stepAt.length && stepAt.length !== stepCount) {
        throw new Error(
          `The step times for the video ${JSON.stringify(label)} have ${stepAt.length} ${stepAt.length === 1 ? 'number' : 'numbers'}, but the review has ${stepCount} ${stepCount === 1 ? 'step' : 'steps'}. Give the second at which each step starts in that clip, in order, one per step.`,
        );
      }
      if (stepAt.some((at, index) => index > 0 && at <= stepAt[index - 1]!))
        throw new Error(
          `The step times for the video ${JSON.stringify(label)} must rise: each step starts after the one before it (got ${stepAt.join(', ')}).`,
        );
      const { bytes, name } = await read(path, 'video');
      const mimeType = videoType(bytes);
      if (!mimeType)
        throw new Error(
          `The proof video ${path} is not an MP4 or WebM file. Convert it: ffmpeg -i <recording> -c:v libx264 -preset veryfast -crf 28 -pix_fmt yuv420p -movflags +faststart -an proof.mp4`,
        );
      if (bytes.byteLength > PROOF_VIDEO_MAX_BYTES) {
        throw new Error(
          `The proof video ${path} is ${bytes.byteLength} bytes; the limit is ${PROOF_VIDEO_MAX_BYTES}. Record at 1024x640, cut the page load from the start, and encode as H.264 MP4 with -crf 28: a 20-second walk is then about 200 KB.`,
        );
      }
      videos.push({ label, stepAt, name, mimeType, bytes });
    }
    return {
      checkedAt,
      checkedBy: { threadId: proofThreadId, title: thread.title ?? thread.titleFallback ?? null },
      note: proof.note?.trim() || null,
      screenshots,
      videos,
      links: proof.links ?? [],
    };
  }
  type ReadProof = Awaited<ReturnType<typeof readProof>>;
  const storeVideos = (id: string, videos: ReadProof['videos']) =>
    proofs
      .put(id, videos)
      .map((stored, index) => ({ ...stored, label: videos[index]!.label, stepAt: videos[index]!.stepAt }));
  type MockTab = { label: string; file: string };
  /** Read each mock tab's page from one thread's storage. Nothing is saved here, so a missing or refused page fails before the decision changes. */
  async function readMocks(mocks: MockTab[], pagesThreadId: string) {
    return Promise.all(
      mocks.map(async ({ label, file }) => {
        const refused = pageFileError(file);
        if (refused) throw new Error(`The mock ${file} cannot be shown: ${refused}.`);
        return {
          label,
          ...(await readPage(
            pagesThreadId,
            file,
            'mock',
            'Write the page there first, or name the thread that holds it (--pages-thread).',
          )),
        };
      }),
    );
  }
  /** Replace a decision's copied mocks. Returns what the decision records about them. */
  async function saveMocks(id: string, mocks: Awaited<ReturnType<typeof readMocks>>) {
    pages.replace(id, 'mock', mocks);
    return mocks.map(({ label, file, sha256 }) => ({ label, file, sha256 }));
  }
  /** Replace a decision's copied pages. Returns what the decision records about them. */
  async function savePages(id: string, copied: Awaited<ReturnType<typeof readBriefPages>>) {
    pages.replace(id, 'brief', copied);
    return copied.map(({ file, sha256 }) => ({ file, sha256 }));
  }

  // Archiving or restoring a thread changes which decisions count as open, so every open list is read again.
  bb.events.on('thread.archived', () => changed());
  bb.events.on('thread.unarchived', () => changed());
  // A deleted thread's decisions are kept and count as archived with it, the same as an archived thread's: nothing is lost.
  bb.events.on('thread.deleted', () => changed());

  /** The asker's title, project and the PM threads above it, from the live tree. An archived thread ends the walk, as in the roster. */
  async function family(
    threadId: string,
    cache: Map<
      string,
      Promise<{
        title: string;
        projectId: string | null;
        parentThreadId: string | null;
        archived: boolean;
        hidden: boolean;
      } | null>
    >,
  ) {
    const load = (id: string) => {
      if (!cache.has(id))
        cache.set(
          id,
          bb.sdk.threads.get({ threadId: id }).then(
            (thread) => ({
              title: thread.title ?? thread.titleFallback ?? '',
              projectId: thread.projectId ?? null,
              parentThreadId: thread.parentThreadId ?? null,
              archived: thread.archivedAt != null,
              hidden: thread.visibility === 'hidden',
            }),
            () => null,
          ),
        );
      return cache.get(id)!;
    };
    const asker = await load(threadId);
    const pms: { id: string; title: string }[] = [];
    const seen = new Set<string>();
    let id: string | null = threadId;
    while (id && !seen.has(id)) {
      seen.add(id);
      const thread = await load(id);
      if (!thread || thread.archived) break;
      if (isPmTitle(thread.title) && !thread.hidden) pms.push({ id, title: thread.title });
      id = thread.parentThreadId;
    }
    return {
      threadTitle: asker?.title ?? null,
      projectId: asker?.projectId ?? null,
      pmThreadIds: pms.map((pm) => pm.id),
      pmTitle: pms[0]?.title ?? null,
      threadArchived: !asker || asker.archived,
    };
  }
  /** The machine a thread runs on. A lookup that fails gives nulls: the listing must not fail because a machine is gone. */
  async function machine(
    threadId: string,
    cache: Map<string, Promise<{ hostId: string | null; hostName: string | null }>>,
  ) {
    if (!cache.has(threadId))
      cache.set(
        threadId,
        (async () => {
          try {
            const thread = await bb.sdk.threads.get({ threadId, include: 'environment' });
            const hostId =
              'environment' in thread && typeof thread.environment?.hostId === 'string'
                ? thread.environment.hostId
                : null;
            if (!hostId) return { hostId: null, hostName: null };
            const host = await bb.sdk.hosts.get({ hostId }).catch(() => null);
            return { hostId, hostName: host?.name ?? null };
          } catch {
            return { hostId: null, hostName: null };
          }
        })(),
      );
    return cache.get(threadId)!;
  }

  type Answer = {
    id: string;
    answer: string;
    decidedBy?: 'user' | 'agent';
    notify?: boolean;
    images?: { path: string; name?: string; sourceProjectId?: string }[];
  };
  async function recordAnswer(
    { id, answer, decidedBy = 'agent', notify = true, images = [] }: Answer,
    offer?: MergeOffer,
  ) {
    const decision = await required(id);
    answer = answer.trim();
    const current = decision.review?.merge;
    if (offer) {
      if (
        !current ||
        !decision.review?.proof ||
        decision.status !== 'open' ||
        current.revision !== offer.revision ||
        !samePins(current.pins, offer.pins)
      ) {
        throw new Error('This merge review is unavailable or has changed. Reopen the current review.');
      }
    } else if (decision.review && /^Looks good, merge(?:\s|$)/i.test(answer)) {
      throw new Error('Only the merge button on a verified product review can approve a merge.');
    }
    // The images go with the message. The stored answer says how many there were, since the log keeps only text.
    if (images.length) {
      if (!notify) throw new Error('Images can only be sent with the answer; this answer is recorded without sending.');
      answer += `\n\n(${images.length} ${images.length === 1 ? 'image' : 'images'} attached)`;
    }
    if (decision.status === 'decided') {
      // A repeated call with the same answer is a retry; the asker was already told.
      if (decision.answer === answer) return decision;
      throw new Error(`Decision ${id} is already decided: ${excerpt(decision.answer ?? '')}`);
    }
    if (notify) {
      const asker = await bb.sdk.threads.get({ threadId: decision.threadId });
      if (offer && (asker.archivedAt != null || asker.deletedAt != null))
        throw new Error('A closed thread cannot receive merge approval.');
      if (asker.archivedAt != null)
        throw new Error(
          'The asking thread is archived, so the answer cannot be sent. Record it without sending (notify: false, or --no-notify).',
        );
    }
    const record: Decision = {
      ...decision,
      ...(offer ? { mergeApproval: current } : {}),
      status: 'decided',
      answer,
      decidedBy,
      delivered: notify ? false : null,
      decidedAt: Date.now(),
    };
    // Refuse a record BB cannot store before anything is saved or sent, so the answer is never cut and the decision stays open.
    const over = recordBytes(record) - DECISION_RECORD_MAX_BYTES;
    if (over > 0) {
      throw new Error(
        `The answer is too long to store: it is ${answer.length.toLocaleString('en-US')} characters, and BB keeps at most ${DECISION_RECORD_MAX_BYTES.toLocaleString('en-US')} bytes ` +
          `for one decision with its answer. Shorten it by about ${over.toLocaleString('en-US')} bytes, or put the long part in a file and name the file. Nothing was sent.`,
      );
    }
    // Persist before dispatch: a lost response must never send the answer twice.
    const decided = await save(record);
    // The points go into the day's ledger once per decision, whether or not the answer is sent. They are kept apart
    // from the decision because the log keeps only the newest 200 decided items. A ledger that cannot be written
    // never turns a saved answer into a reported failure.
    try {
      await award(record);
    } catch {
      /* the answer is saved and is reported as saved */
    }
    if (!notify) {
      changed();
      return decided;
    }
    try {
      await bb.sdk.threads.send({
        threadId: decision.threadId,
        mode: 'queue-if-active',
        input: [
          { type: 'text', text: answerMessage(record, answer, decidedBy), mentions: [] },
          // The same input part BB sends for an image attached in chat, so the agent can open it on whichever machine it runs.
          ...images.map((image) => ({
            type: 'localImage' as const,
            path: image.path,
            ...(image.sourceProjectId ? { sourceProjectId: image.sourceProjectId } : {}),
          })),
        ],
      });
    } catch (cause) {
      // A merge message may have reached the thread before a transport failure.
      // Keep the consumed approval closed and undelivered. Never send it again.
      if (!offer) await save(decision);
      changed();
      if (offer)
        throw new Error('Merge approval delivery is uncertain. This review is closed. Check the record; do not retry.');
      throw new Error(
        `Could not send the answer to the asking thread: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
    const delivered = await save({ ...decided, delivered: true });
    const stale = (await all())
      .filter((item) => item.status === 'decided')
      .sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0))
      .slice(DECIDED_KEPT);
    await Promise.all(stale.map((item) => remove(item.id)));
    changed();
    return delivered;
  }

  // RPC clients include the agent CLI. Keep approval out of the general RPC and
  // accept only a same-origin browser POST from the review button.
  bb.http.route('POST', MERGE_ROUTE, async (context) => {
    const origin = context.req.header('origin');
    if (context.req.header('sec-fetch-site') !== 'same-origin' || !origin || origin === 'null') {
      return context.json({ error: 'Open this review in BB.' }, 403);
    }
    const click = mergeClick.safeParse(await context.req.json().catch(() => null));
    if (!click.success) return context.json({ error: 'Invalid merge review.' }, 400);
    const { id, offer, feedback, images } = click.data;
    const answer = feedback?.trim() ? `${MERGE_RESULT}\n\nFeedback: ${feedback.trim()}` : MERGE_RESULT;
    try {
      const saved = await exclusive(id, () => recordAnswer({ id, answer, decidedBy: 'user', images }, offer));
      return context.json({ delivered: saved.delivered });
    } catch (cause) {
      return context.json({ error: cause instanceof Error ? cause.message : 'Could not send approval.' }, 409);
    }
  });

  const handlers = {
    /** The Points view's one read. The UI filters by project; no CLI subcommand reads it. */
    points: async ({ from, to, projectId }: { from: string; to: string; projectId?: string | null }) =>
      ledger.summary({ from, to, projectId }),
    decisions: async ({
      status = 'open',
      pmThreadId,
      threadId,
      kind,
      id,
    }: {
      status?: 'open' | 'decided' | 'all';
      pmThreadId?: string;
      threadId?: string;
      kind?: 'decision' | 'review';
      id?: string;
    }) => {
      const machines = new Map<string, Promise<{ hostId: string | null; hostName: string | null }>>();
      const goalContext = await goals.context();
      const cache = new Map<
        string,
        Promise<{
          title: string;
          projectId: string | null;
          parentThreadId: string | null;
          archived: boolean;
          hidden: boolean;
        } | null>
      >();
      const stored = id ? [await read(id)].flatMap((decision) => (decision ? [decision] : [])) : await all();
      const loaded = new Map(stored.map((decision) => [decision.id, decision]));
      const listed: ListedDecision[] = await Promise.all(
        stored
          .filter(
            (decision) =>
              (status === 'all' || decision.status === status) &&
              (!threadId || decision.threadId === threadId) &&
              (!kind || (kind === 'review') === (decision.review !== null)),
          )
          .map(async (decision) => {
            const tree = await family(decision.threadId, cache);
            return {
              ...decision,
              ...tree,
              ...(await machine(decision.threadId, machines)),
              goal: effectiveGoal(goalContext, decision.goalOverride, tree.pmThreadIds),
              earlierDecisions: await earlierDecisions(decision, loaded),
            };
          }),
      );
      const kept = pmThreadId ? listed.filter((decision) => decision.pmThreadIds.includes(pmThreadId)) : listed;
      // One decision by ID is read directly, so an old decided item is found even when it is past the listed 50.
      if (id) return kept;
      // An open item whose asking thread is archived waits on nobody. "open" leaves it out, because scripts read that list
      // as what waits on the user; "all" keeps it, marked, after the items that are really open.
      const archived = kept.filter((decision) => decision.status === 'open' && decision.threadArchived);
      return [
        ...kept.filter((decision) => decision.status === 'open' && !decision.threadArchived).sort(byUrgency),
        ...(status === 'all' ? archived.sort((a, b) => a.createdAt - b.createdAt) : []),
        ...kept
          .filter((decision) => decision.status === 'decided')
          .sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0))
          .slice(0, DECIDED_LISTED),
      ];
    },
    addDecision: async (input: {
      threadId: string;
      question: string;
      context?: string | null;
      options?: { label: string; detail?: string | null }[];
      recommendation?: string | null;
      blocking?: boolean;
      points?: number;
      brief?: string | null;
      pagesThreadId?: string | null;
      mocks?: MockTab[];
      blocks?: CardBlock[];
      review?: {
        url: string;
        where: string;
        steps: string[];
        proof: ProofInput;
        change: string;
        why: string;
        ask: string;
        merge?: MergePins;
      } | null;
      goal?: string | null;
      earlier?: string[];
    }) => {
      // Review actions are built in; callers cannot supply arbitrary options.
      if (input.review && input.options?.length)
        throw new Error('A product review has fixed answers; do not pass options.');
      await bb.sdk.threads.get({ threadId: input.threadId });
      const question = input.question.trim();
      const brief = input.brief?.trim() || null;
      // An agent that retries must not create a second copy of the same open question.
      const existing = (await all()).find(
        (decision) =>
          decision.status === 'open' &&
          decision.threadId === input.threadId &&
          decision.question.toLowerCase() === question.toLowerCase(),
      );
      if (existing) {
        const old = existing.review?.merge?.pins,
          next = input.review?.merge;
        if ((old || next) && (!old || !next || !samePins(old, next))) {
          throw new Error(
            `Review ${existing.id} has different merge terms. Withdraw it before recording a new candidate.`,
          );
        }
        return existing;
      }
      const briefPages = brief ? await readBriefPages(brief, input.pagesThreadId ?? input.threadId) : [];
      const mocks = await readMocks(input.mocks ?? [], input.pagesThreadId ?? input.threadId);
      // A review is recorded only with proof that its steps were walked. A bad screenshot fails here, before anything is saved.
      const proof = input.review
        ? await readProof(input.review.proof, input.threadId, input.review.steps.length)
        : null;
      // An agent may tie this one decision to a goal itself, or say it serves none (null). Omitted, the PM's goals apply.
      const goalOverride =
        input.goal === undefined ? null : { goalId: input.goal === null ? null : await requireGoal(input.goal) };
      const earlier = await existingEarlier(input.earlier ?? [], null);
      // The value the card shows, and what answering it will be worth. An agent that gives none gets the suggestion
      // from this record, so two identical decisions always get the same number.
      const points =
        input.points ??
        suggestPoints({
          review: input.review != null,
          brief,
          mocks,
          options: input.options,
          earlier,
          blocking: input.blocking,
        });
      const id = `dec_${crypto.randomUUID().replaceAll('-', '').slice(0, 8)}`;
      const decision = await save(
        {
          id,
          threadId: input.threadId,
          question,
          context: input.context?.trim() || null,
          options: (input.options ?? []).map((option) => ({
            label: option.label.trim(),
            detail: option.detail?.trim() || null,
          })),
          recommendation: input.recommendation?.trim() || null,
          blocking: input.blocking ?? false,
          points,
          blocks: input.blocks ?? [],
          status: 'open',
          answer: null,
          decidedBy: null,
          delivered: null,
          createdAt: Date.now(),
          decidedAt: null,
          brief,
          briefAt: brief ? Date.now() : null,
          briefPages: await savePages(id, briefPages),
          contextRequestedAt: null,
          discussionThreadId: null,
          review: input.review
            ? {
                url: input.review.url.trim(),
                where: input.review.where.trim(),
                ...(input.review.merge ? { merge: { pins: input.review.merge, revision: crypto.randomUUID() } } : {}),
                // The card numbers the steps, so a number the agent typed is dropped.
                steps: input.review.steps.map((step) => step.trim().replace(/^(?:\d+[.)]|[-*•])\s+/, '')),
                proof: proof && {
                  checkedAt: proof.checkedAt,
                  checkedBy: proof.checkedBy,
                  note: proof.note,
                  screenshots: proofs.put(id, proof.screenshots),
                  replacements: [],
                  videos: storeVideos(id, proof.videos),
                  links: proof.links,
                },
                change: input.review.change.trim(),
                why: input.review.why.trim(),
                ask: input.review.ask.trim(),
              }
            : null,
          goalOverride,
          mocks: await saveMocks(id, mocks),
          earlier,
        },
        true,
      ).catch(async (cause) => {
        await remove(id);
        throw cause;
      });
      changed();
      return decision;
    },
    decideDecision: (input: Answer) => recordAnswer(input),
    setDecisionBrief: async ({
      id,
      brief,
      pagesThreadId,
    }: {
      id: string;
      brief: string;
      pagesThreadId?: string | null;
    }) => {
      const decision = await required(id);
      const copied = await readBriefPages(brief.trim(), pagesThreadId ?? decision.threadId);
      // The brief answers a pending request, so the decision goes back to waiting on the user.
      const updated = await save({
        ...decision,
        brief: brief.trim(),
        briefAt: Date.now(),
        briefPages: await savePages(id, copied),
        contextRequestedAt: null,
      });
      changed();
      return updated;
    },
    setReviewDetails: async ({
      id,
      change,
      why,
      ask,
      screenshots,
      videos,
      links,
      proofThreadId,
    }: {
      id: string;
      change?: string;
      why?: string;
      ask?: string;
      screenshots?: NonNullable<ProofInput['screenshots']>;
      videos?: NonNullable<ProofInput['videos']>;
      links?: NonNullable<ProofInput['links']>;
      proofThreadId?: string | null;
    }) => {
      const decision = await required(id);
      if (!decision.review) throw new Error(`${id} is a decision, not a product review.`);
      if (decision.status !== 'open')
        throw new Error(`Review ${id} is already answered, so nobody would see the change.`);
      const review = decision.review;
      // There is a proof to add to, or one to correct. A review recorded before proof was required has neither.
      if (screenshots && !review.proof)
        throw new Error(
          `Review ${id} has no proof yet, so there is no screenshot to replace. Proof is recorded with the review: withdraw it and record it again with --proof-screenshot.`,
        );
      if (links && !videos && !review.proof)
        throw new Error(
          `Review ${id} has no proof yet. A link adds to a screenshot or a video and never stands in for one: pass a video with it.`,
        );
      // The files are read from the machine of the thread named here, so a stale, wrong or huge one fails before anything is saved.
      const added =
        screenshots || videos || links
          ? await readProof(
              { screenshots, videos, links, threadId: proofThreadId },
              decision.threadId,
              review.steps.length,
            )
          : null;
      const base =
        review.proof ??
        (added && {
          checkedAt: added.checkedAt,
          checkedBy: added.checkedBy,
          note: null,
          screenshots: [],
          replacements: [],
          videos: [],
          links: [],
        });
      const replaced = base
        ? [
            ...(videos ? base.videos.flatMap((video) => (video.id ? [video.id] : [])) : []),
            ...(screenshots ? base.screenshots.flatMap((file) => (file.id ? [file.id] : [])) : []),
          ]
        : [];
      const proof =
        base && added
          ? {
              ...base,
              ...(videos ? { videos: storeVideos(id, added.videos) } : {}),
              ...(screenshots
                ? {
                    screenshots: proofs.put(id, added.screenshots),
                    // The evidence moved after the user may already have looked at it, so the card says so.
                    replacements: [
                      {
                        at: Date.now(),
                        threadId: proofThreadId ?? decision.threadId,
                        screenshots: added.screenshots.length,
                      },
                      ...base.replacements,
                    ].slice(0, PROOF_REPLACEMENTS_MAX),
                  }
                : {}),
              ...(links ? { links: added.links } : {}),
              ...(videos || screenshots ? { checkedAt: Math.max(base.checkedAt, added.checkedAt) } : {}),
            }
          : base;
      // An open review with a merge offer gets a new revision here, so an approval that quoted the old evidence is refused.
      const updated = await save({
        ...decision,
        review: {
          ...review,
          change: change?.trim() ?? review.change,
          why: why?.trim() ?? review.why,
          ask: ask?.trim() ?? review.ask,
          proof,
        },
      });
      // Only after the save: a refused save must leave every file it named still readable.
      proofs.delete(replaced);
      changed();
      return updated;
    },
    setDecisionCard: async ({ id, blocks }: { id: string; blocks: CardBlock[] }) => {
      const decision = await required(id);
      if (decision.status !== 'open')
        throw new Error(`Decision ${id} is already decided. Its card is a log entry and cannot change.`);
      // One block per kind: a block passed here replaces the block of its kind and leaves the others as they were.
      const given = new Set<string>(blocks.map((block) => block.kind));
      const kept = decision.blocks.filter((block) => !given.has(block.kind));
      // The known kinds in the card's order, then any kind this version does not know, kept as it was.
      const next = [
        ...CARD_ORDER.flatMap((kind) => {
          const block = blocks.find((item) => item.kind === kind) ?? kept.find((item) => item.kind === kind);
          return block ? [block] : [];
        }),
        ...kept.filter((block) => !isCardBlock(block)),
      ];
      const refused = cardNotes({ question: decision.question, blocks: next }).filter((note) => note.kind === 'refuse');
      if (refused.length) throw new Error(refused.map((note) => note.message).join('; '));
      const updated = await save({ ...decision, blocks: next });
      changed();
      return updated;
    },
    setDecisionMocks: async ({
      id,
      mocks,
      pagesThreadId,
    }: {
      id: string;
      mocks: MockTab[];
      pagesThreadId?: string | null;
    }) => {
      const decision = await required(id);
      if (decision.status !== 'open')
        throw new Error(`Decision ${id} is already decided, so nobody would see its mock.`);
      const updated = await save({
        ...decision,
        mocks: await saveMocks(id, await readMocks(mocks, pagesThreadId ?? decision.threadId)),
      });
      changed();
      return updated;
    },
    decisionMock: async ({ id, index }: { id: string; index: number }) => {
      const mock = pages.mock(id, index);
      if (!mock) throw new Error(`Decision ${id} has no copied mock ${index + 1}.`);
      return { html: mock.html, sha256: mock.sha256 };
    },
    decisionBriefPage: async ({ id, file }: { id: string; file: string }) => {
      const page = pages.briefPage(id, file);
      if (!page) throw new Error(`Decision ${id} has no copied page ${file}.`);
      return { html: page.html, sha256: page.sha256 };
    },
    requestDecisionContext: async ({ id }: { id: string }) => {
      const decision = await required(id);
      if (decision.status !== 'open') throw new Error(`Decision ${id} is already decided.`);
      const asker = await bb.sdk.threads.get({ threadId: decision.threadId });
      if (asker.archivedAt != null) throw new Error('The asking thread is archived, so it cannot write a brief.');
      try {
        await bb.sdk.threads.send({
          threadId: decision.threadId,
          mode: 'queue-if-active',
          input: [{ type: 'text', text: contextRequestMessage(decision), mentions: [] }],
        });
      } catch (cause) {
        throw new Error(`Could not ask the asking thread: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
      const updated = await save({ ...decision, contextRequestedAt: Date.now() });
      changed();
      return updated;
    },
    discussDecision: async ({ id }: { id: string }) => {
      const decision = await required(id);
      if (decision.discussionThreadId) {
        // Reuse the chat while it still exists; otherwise start a new one.
        const existing = await bb.sdk.threads.get({ threadId: decision.discussionThreadId }).catch(() => null);
        if (existing && existing.archivedAt == null && existing.deletedAt == null) return { threadId: existing.id };
      }
      const chat = await newQuestion(bb.sdk, decision.threadId, discussionMessage(decision));
      await save({ ...decision, discussionThreadId: chat.threadId });
      changed();
      return { threadId: chat.threadId };
    },
    tagDecisionGoal: async ({ id, goal, inherit = false }: { id: string; goal?: string | null; inherit?: boolean }) => {
      const decision = await required(id);
      if (inherit === (goal !== undefined))
        throw new Error("Pass either a goal ID (or null for no goal), or inherit to use the PM's goals again.");
      const updated = await save({
        ...decision,
        goalOverride: inherit ? null : { goalId: goal == null ? null : await requireGoal(goal) },
      });
      changed();
      return updated;
    },
    linkEarlierDecisions: async ({ id, earlier }: { id: string; earlier: string[] }) => {
      const decision = await required(id);
      if (decision.status !== 'open')
        throw new Error(`Decision ${id} is already decided, so nobody would see the link.`);
      const linked = [...new Set([...decision.earlier, ...(await existingEarlier(earlier, id))])];
      if (linked.length > EARLIER_MAX)
        throw new Error(
          `${id} would link to ${linked.length} earlier decisions; a card shows at most ${EARLIER_MAX}. Link only the ones that answered part of this question.`,
        );
      const updated = await save({ ...decision, earlier: linked });
      changed();
      return updated;
    },
    withdrawDecision: async ({ id, undoable = false }: { id: string; undoable?: boolean }) => {
      const decision = await required(id);
      if (decision.status !== 'open')
        throw new Error(`Decision ${id} is already decided; decided items stay in the log.`);
      // A card's Dismiss takes one press, so the item is held for its Undo. Every other caller removes it at once.
      if (undoable) {
        await purgeHeld();
        await bb.storage.kv.set(HELD_PREFIX + id, { decision, heldAt: Date.now() });
        await bb.storage.kv.delete(key(id));
        purgeHeldLater();
      } else await remove(id);
      changed();
      return { withdrawn: true as const };
    },
    restoreDecision: async ({ id }: { id: string }) => {
      const entry = await bb.storage.kv.get<{ decision: unknown; heldAt: number }>(HELD_PREFIX + id);
      if (!entry || Date.now() - entry.heldAt >= UNDO_MS)
        throw new Error(
          `Decision ${id} can no longer be put back. A dismissed item is kept for ${UNDO_MS / 60_000} minutes.`,
        );
      await bb.storage.kv.delete(HELD_PREFIX + id);
      const decision = await save(decisionSchema.parse(entry.decision));
      changed();
      return decision;
    },
  };
  // Check the current record inside the lock. This also covers a click while
  // proof is being copied, and a new revision after Undo.
  function write<T extends { id: string }, R>(action: (input: T) => Promise<R>) {
    return (input: T) =>
      exclusive(input.id, async () => {
        if ((await read(input.id))?.mergeApproval) throw new Error('This merge review is already closed.');
        return action(input);
      });
  }
  return {
    ...handlers,
    addDecision: (input: Parameters<typeof handlers.addDecision>[0]) =>
      exclusive(JSON.stringify([input.threadId, input.question.trim().toLowerCase()]), () =>
        handlers.addDecision(input),
      ),
    decideDecision: write(handlers.decideDecision),
    setDecisionBrief: write(handlers.setDecisionBrief),
    setDecisionMocks: write(handlers.setDecisionMocks),
    setReviewDetails: write(handlers.setReviewDetails),
    requestDecisionContext: write(handlers.requestDecisionContext),
    discussDecision: write(handlers.discussDecision),
    linkEarlierDecisions: write(handlers.linkEarlierDecisions),
    tagDecisionGoal: write(handlers.tagDecisionGoal),
    withdrawDecision: write(handlers.withdrawDecision),
    restoreDecision: write(handlers.restoreDecision),
  };
}
export type DecisionHandlers = ReturnType<typeof createHandlers>;

/**
 * The decision RPC handlers and the `bb agent-harness decisions …` subcommands, which call the same handlers.
 * `readGoals` gives every goal for goal-based priority; it comes from the plugin's own goals store.
 */
export function decisionHandlers(bb: BbPluginApi, readGoals: () => readonly OwnedGoal[]) {
  const handlers = createHandlers(bb, readGoals);
  return { handlers, commands: decisionCommands(handlers) };
}

/** One item as text. `fullAnswer` is for `show`; a list shortens a long answer and says how to read all of it, so one item cannot fill the list. */
function describe(decision: ListedDecision, now: number, fullAnswer = false) {
  const withThread = decision.status === 'open' && decision.threadArchived;
  const lines = [
    `${decision.id}${decision.review ? ' [review]' : ''}${decision.blocking ? ' [blocking]' : ''}${withThread ? ' [archived with its thread]' : ''} ${decision.question}`,
    ...(withThread
      ? [
          '  archived with its thread: the asking thread is archived or deleted, so this no longer waits on the user. Restoring the thread makes it open again.',
        ]
      : []),
    `  asked by ${decision.threadTitle ? JSON.stringify(decision.threadTitle) : 'a deleted thread'} (${decision.threadId}), ${formatIdle(now - decision.createdAt)} ago`,
    `  worth ${decision.points} points; answering it adds them to today's total in the Points view`,
  ];
  if (decision.goal)
    lines.push(
      `  goal: ${decision.goal.detail.split('\n').join('; ')}${decision.goal.source === 'decision' ? ' (set on this decision)' : " (its PM's)"}`,
    );
  if (decision.hostName) lines.push(`  machine: ${decision.hostName}`);
  // The same blocks the card shows, in the same order, so an agent that reads an item knows what the user sees.
  // The blocks the card draws, in the card's order. The counts stay here, off the card.
  for (const block of decision.blocks.filter(isCardBlock)) {
    switch (block.kind) {
      case 'summary':
        lines.push(`  summary: ${block.text}`);
        break;
      case 'list':
        block.items.forEach((item, index) => lines.push(`  change ${index + 1}: ${item}`));
        break;
      case 'checks':
        if (block.verified)
          lines.push(
            '  verification checks passed: as recorded by the asking thread for this exact build, not rechecked by BB',
          );
        if (block.items.length)
          lines.push(
            `  checks beyond that suite (${block.items.filter((check) => check.ok).length} of ${block.items.length} passed): ` +
              block.items.map((check) => `${check.label} ${check.ok ? '✓' : '✗'}`).join(' · '),
          );
        break;
      case 'rows':
        if (block.where) lines.push(`  where: ${block.where}`);
        if (block.ifNothing) lines.push(`  if you wait: ${block.ifNothing}`);
        break;
    }
  }
  if (decision.review) {
    lines.push(`  link: ${decision.review.url}`, `  where: ${decision.review.where}`);
    decision.review.steps.forEach((step, index) => lines.push(`  step ${index + 1}: ${step}`));
    const { proof, change, why, ask, merge } = decision.review;
    if (merge) lines.push(`  local merge candidate: ${JSON.stringify(merge.pins)}`);
    if (decision.mergeApproval)
      lines.push(
        `  local merge approval${decision.delivered ? '' : ' (delivery unconfirmed; do not merge)'}: ${JSON.stringify(decision.mergeApproval)}`,
      );
    if (change) lines.push(`  what changed: ${change}`);
    if (why) lines.push(`  why: ${why}`);
    if (ask) lines.push(`  needed from the user: ${ask}`);
    if (!change && !why && !ask && decision.status === 'open')
      lines.push(
        `  no reason given: add it with ${CLI} review ${decision.id} --review-change … --review-why … --review-ask …`,
      );
    lines.push(
      proof
        ? `  checked: ${formatIdle(now - proof.checkedAt)} ago by ${proof.checkedBy.title ? JSON.stringify(proof.checkedBy.title) : proof.checkedBy.threadId}, ${proofCount(proof)}${proof.note ? ` (${proof.note})` : ''}`
        : '  not checked: recorded without proof',
    );
    for (const link of proof?.links ?? []) lines.push(`  proof link: ${link.label} ${link.url}`);
  }
  for (const earlier of decision.earlierDecisions) {
    lines.push(
      `  answered earlier: ${earlier.id} ${JSON.stringify(excerpt(earlier.question))} → ${earlier.answer === null ? 'still open' : excerpt(earlier.answer)}`,
    );
  }
  if (decision.context) lines.push(`  context: ${decision.context}`);
  decision.options.forEach((option, index) =>
    lines.push(`  option ${index + 1}: ${option.label}${option.detail ? ` — ${option.detail}` : ''}`),
  );
  if (decision.recommendation) lines.push(`  recommended: ${decision.recommendation}`);
  if (decision.brief)
    lines.push(
      `  brief: attached, ${decision.brief.length} characters${decision.briefPages.length ? `, ${decision.briefPages.length} ${decision.briefPages.length === 1 ? 'page' : 'pages'}` : ''}${decision.briefAt ? `, updated ${formatIdle(now - decision.briefAt)} ago` : ''} (${CLI} show ${decision.id})`,
    );
  if (decision.mocks.length)
    lines.push(
      `  mock: ${decision.mocks.length} ${decision.mocks.length === 1 ? 'tab' : 'tabs'} on the card (${decision.mocks.map((mock) => `${JSON.stringify(mock.label)} ${mock.file}`).join(', ')})`,
    );
  if (decision.contextRequestedAt)
    lines.push(
      `  the user asked for more context ${formatIdle(now - decision.contextRequestedAt)} ago: attach a brief with ${CLI} brief ${decision.id} --markdown "$(cat brief.md)"`,
    );
  const answer = decision.answer ?? '';
  const shownAnswer =
    fullAnswer || answer.length <= LISTED_ANSWER_MAX
      ? answer
      : `${answer.slice(0, LISTED_ANSWER_MAX)}… (${answer.length.toLocaleString('en-US')} characters; ${CLI} show ${decision.id} prints the whole answer)`;
  if (decision.status === 'decided')
    lines.push(
      `  decided: ${shownAnswer}${decision.delivered === false ? ' (not delivered)' : decision.delivered === null ? ' (recorded without sending)' : ''}`,
    );
  return lines.join('\n');
}

/** The command every message and hint names. */
const CLI = 'bb agent-harness decisions';
const count = (items: number, one: string) => `${items} ${one}${items === 1 ? '' : 's'}`;
/** "1 screenshot and 2 videos". */
const proofCount = (proof: NonNullable<NonNullable<Decision['review']>['proof']>) =>
  [
    proof.screenshots.length && count(proof.screenshots.length, 'screenshot'),
    proof.videos.length && count(proof.videos.length, 'video'),
  ]
    .filter(Boolean)
    .join(' and ');

/** Where the product review rules are, for a thread whose loaded skill text is older than a rule the command enforces. */
const REVIEW_SKILL =
  'The `decisions` skill, section "Say what changed, why, and what you need", has the rules with a BAD and a GOOD example.';
const REASON_EXAMPLE =
  "Example: --review-change 'The invoice page now shows, under each line item, whether it is paid. Before, it showed only the total.' " +
  "--review-why 'Customers ask support which items are paid; the page now answers that itself. This is the first of two invoice changes.' " +
  "--review-ask 'Judge whether the three states read correctly: paid, pending, refunded. Looks good closes this review; Needs changes sends your feedback to the thread.'";
/** A contract issue as the option that caused it, so the message names what to change in the command. */
const REVIEW_OPTION: Record<string, string> = {
  'review.change': '--review-change',
  'review.why': '--review-why',
  'review.ask': '--review-ask',
  change: '--review-change',
  why: '--review-why',
  ask: '--review-ask',
  'review.url': '--review-url',
  'review.where': '--review-where',
  screenshots: '--proof-screenshot',
  'proof.screenshots': '--proof-screenshot',
  question: '--question',
  summary: '--summary',
  merges: '--merges',
  checks: '--check',
  where: '--affects',
  ifNothing: '--if-nothing',
  context: '--context',
};
const issueText = (issues: { path: PropertyKey[]; message: string }[]) =>
  issues
    .map((issue) => {
      const path = issue.path.join('.');
      return `${REVIEW_OPTION[path] ?? path.replace(/^review\.steps\.(\d+)$/, (_, index) => `--review-step ${Number(index) + 1}`)}: ${issue.message}`;
    })
    .join('; ');
const plainIssues = (issues: { path: PropertyKey[]; message: string }[]) =>
  issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');

/** `'<label> :: <rest>'`, split at the first " :: ". */
function labeled(value: string, option: string, example: string) {
  const at = value.indexOf(' :: ');
  if (at <= 0 || !value.slice(at + 4).trim())
    throw new PluginCliError(`${option} is '<label> :: ${example.split(' :: ')[1]}'; got ${JSON.stringify(value)}`, {
      code: 'invalid_value',
      hint: `Example: ${option} '${example}'`,
    });
  return { label: value.slice(0, at).trim(), rest: value.slice(at + 4).trim() };
}
type ProofOptions = {
  'proof-screenshot': string[];
  'proof-video': string[];
  'proof-step-at': string[];
  'proof-link': string[];
};
/** The proof screenshots, videos and links a command names, with each video's step times attached by its label. */
function proofOptions(options: ProofOptions) {
  const screenshots = options['proof-screenshot'];
  const videos = options['proof-video'].map((value) => labeled(value, '--proof-video', 'After :: /tmp/walk/after.mp4'));
  const stepAt = options['proof-step-at'].map((value) => labeled(value, '--proof-step-at', 'After :: 1.5,6.9,12.2'));
  for (const { label } of stepAt) {
    if (!videos.some((video) => video.label.toLowerCase() === label.toLowerCase())) {
      throw new PluginCliError(
        `--proof-step-at names the video ${JSON.stringify(label)}, but no --proof-video has that label`,
        {
          code: 'invalid_value',
          hint: `The labels given with --proof-video are: ${videos.map((video) => JSON.stringify(video.label)).join(', ') || '(none)'}.`,
        },
      );
    }
  }
  return {
    screenshots,
    videos: videos.map(({ label, rest }) => {
      const times = stepAt
        .find((entry) => entry.label.toLowerCase() === label.toLowerCase())
        ?.rest.split(',')
        .map((part) => Number(part.trim()));
      if (times?.some((at) => !Number.isFinite(at)))
        throw new PluginCliError(
          `--proof-step-at for ${JSON.stringify(label)} must be seconds separated by commas, such as 1.5,6.9,12.2`,
          { code: 'invalid_value' },
        );
      return { label, path: rest, ...(times ? { stepAt: times } : {}) };
    }),
    links: options['proof-link'].map((value) => {
      const { label, rest } = labeled(value, '--proof-link', 'Walkthrough page :: https://example.com/walkthrough');
      return { label, url: rest };
    }),
  };
}
/** `--check 'Ruby 885'` passed; `--check 'Browser 146 :: failed'` did not. Anything but 'passed' or 'failed' after the separator is refused. */
function checkOptions(values: string[]): DecisionCheck[] {
  return values.map((value) => {
    const at = value.indexOf(' :: ');
    const label = (at < 0 ? value : value.slice(0, at)).trim();
    const state =
      at < 0
        ? 'passed'
        : value
            .slice(at + 4)
            .trim()
            .toLowerCase();
    if (!label)
      throw new PluginCliError(`a check needs a label; got ${JSON.stringify(value)}`, {
        code: 'invalid_value',
        hint: "Example: --check 'Ruby 885' --check 'Browser 146 · 25 flows'",
      });
    if (state !== 'passed' && state !== 'failed')
      throw new PluginCliError(
        `the part after ' :: ' in --check names the result: 'passed' or 'failed'; got ${JSON.stringify(state)}`,
        {
          code: 'invalid_value',
          hint: "Example: --check 'Browser 146 :: failed'. Leave the separator out for a check that passed.",
        },
      );
    return { label, ok: state === 'passed' };
  });
}
/**
 * The card block the options name, or undefined when the command passes none of them. A block starts with its line:
 * the card has nowhere to put the rest without one, so the command says which option is missing rather than record
 * a half a card. The refusals and notes of the guard are checked by the contract, which both the command and the RPC
 * pass through, so there is one place to read them.
 */
export function cardParts(options: {
  summary?: string;
  merges: string[];
  verified?: boolean;
  check: string[];
  affects?: string;
  'if-nothing'?: string;
}): CardParts | undefined {
  // A boolean flag reads as false when it is absent, so only a true one counts as passing --verified.
  const verified = options.verified === true;
  const touched =
    options.summary !== undefined ||
    options.merges.length > 0 ||
    verified ||
    options.check.length > 0 ||
    options.affects !== undefined ||
    options['if-nothing'] !== undefined;
  if (!touched) return undefined;
  if (options.summary === undefined)
    throw new PluginCliError('a card needs --summary: one or two sentences that say what the choice does', {
      code: 'missing_required',
      hint: "Example: --summary 'One local merge of the exact build that passed every check.' --merges, --verified, --check, --affects and --if-nothing then fill the other blocks.",
    });
  const checks = checkOptions(options.check);
  return {
    summary: options.summary,
    merges: options.merges,
    ...(verified ? { verified } : {}),
    ...(checks.length ? { checks } : {}),
    ...(options.affects !== undefined ? { where: options.affects } : {}),
    ...(options['if-nothing'] !== undefined ? { ifNothing: options['if-nothing'] } : {}),
  };
}
/** A plan's own numbering in text the user reads. The user has not read the plan, so the number says nothing. */
export const planNumber = (text: string) =>
  /\b(?:gap|item|task|unit|phase|milestone)\s+#?\d+\b|\bstep\s+#?\d+\s+of\s+the\s+plan\b/i.exec(text)?.[0] ?? null;

/** `--mock 'Before :: mocks/card-before.html'` as a tab. The label may itself contain " :: "; the file is what follows the last one. */
function mockTab(value: string) {
  const at = value.lastIndexOf(' :: ');
  if (at < 0)
    throw new PluginCliError(`a mock is '<tab label> :: <thread-storage html file>'; got ${JSON.stringify(value)}`, {
      code: 'invalid_value',
      hint: "Example: --mock 'Before :: mocks/filter-before.html' --mock 'Keep both filters :: mocks/filter-both.html'",
    });
  return { label: value.slice(0, at).trim(), file: value.slice(at + 4).trim() };
}

/**
 * `bb agent-harness decisions add|list|show|brief|mock|review|card|decide|goal|link|withdraw`. BB allows one command per
 * plugin, so these are subcommands of the harness command (registered in `plugin/goals/cli.ts`).
 */
export function decisionCommands(handlers: DecisionHandlers): Record<string, PluginCliCommand> {
  const json = { type: 'boolean', description: 'Return JSON' } as const;
  const MOCK = {
    type: 'string',
    repeatable: true,
    aliases: ['mocks', 'tab'],
    placeholder: 'tab label :: file',
    description: `One mock tab on the card, for a choice about something the user sees: a tab label, ' :: ', and an HTML page in thread storage that draws that state in context. Repeat for each tab, at most ${MOCKS_MAX}; put Before first, then one per option with the option's exact label. The pages are copied now`,
  } as const;
  const PAGES_THREAD = {
    type: 'string',
    aliases: ['pages-thread-id', 'pages-from'],
    placeholder: 'thread id',
    description:
      "Thread whose storage holds the brief's pages and the mocks; defaults to the invoking thread. The pages are copied when they are attached",
  } as const;
  const reasonOption = (key: keyof typeof REVIEW_REASONS, aliases: string[], required: boolean) =>
    ({
      type: 'string',
      aliases,
      placeholder: 'text',
      description: `${required ? 'Required for a product review' : 'Sets'} "${REVIEW_REASONS[key].label}" on the card: ${REVIEW_REASONS[key].says}; ${REVIEW_REASON_MIN} to ${REVIEW_REASON_MAX} characters`,
    }) as const;
  const PROOF_SCREENSHOT = {
    type: 'string',
    repeatable: true,
    aliases: ['proof-screenshots', 'checked-screenshot', 'screenshot'],
    placeholder: 'path',
    description: `A screenshot of the expected result, taken in your own signed-in browser run right after you walked the steps. A product review needs at least one screenshot or one --proof-video. An absolute path on this machine; PNG, JPEG or WebP; taken in the last 2 hours; repeat for up to ${PROOF_SCREENSHOTS_MAX}. It is copied into BB`,
  } as const;
  /** The same files on an open review: passing them replaces the pictures the user may already have looked at. */
  const PROOF_SCREENSHOT_REPLACE = {
    ...PROOF_SCREENSHOT,
    aliases: ['proof-screenshots', 'screenshot'],
    description: `Replaces this review's screenshots: an absolute path on this machine for each picture; PNG, JPEG or WebP; taken in the last 2 hours; at most ${PROOF_SCREENSHOTS_MAX}, each at most ${PROOF_SCREENSHOT_MAX_BYTES / 1_000_000} MB. The old files are deleted after the save, and the card says the pictures were replaced and by which thread. Without it the screenshots stay`,
  } as const;
  const PROOF_VIDEO = {
    type: 'string',
    repeatable: true,
    aliases: ['proof-videos', 'video'],
    placeholder: 'label :: path',
    description: `A screen recording of the steps, from your own browser run, as '<label> :: <absolute path on this machine>'; MP4 (H.264) or WebM, at most ${PROOF_VIDEO_MAX_BYTES / 1_000_000} MB, made in the last 2 hours; repeat for up to ${PROOF_VIDEOS_MAX}. Pass two, the old screen and the new one doing the same task, when the work replaces or copies a screen that still exists. It is copied into BB`,
  } as const;
  const PROOF_STEP_AT = {
    type: 'string',
    repeatable: true,
    aliases: ['proof-steps-at', 'step-at'],
    placeholder: 'label :: seconds',
    description:
      "With --proof-video: the second at which each review step starts in that clip, as '<video label> :: 1.5,6.9,12.2', one number per step, rising. The card then shows each step as a marker that moves the clips. Give it for every video or for none",
  } as const;
  const PROOF_LINK = {
    type: 'string',
    repeatable: true,
    aliases: ['proof-links'],
    placeholder: 'label :: url',
    description: `Optional: a page that adds to the proof, as '<label> :: <http(s) URL>'; at most ${PROOF_LINKS_MAX}. It never replaces a screenshot or a video`,
  } as const;
  const EARLIER = {
    type: 'string',
    repeatable: true,
    aliases: ['answered-earlier', 'related'],
    placeholder: 'decision id',
    description: `An earlier decision in which the user already answered part of this question; repeat for each, at most ${EARLIER_MAX}. The card links to it, so say in the context what is different now`,
  } as const;
  const ID = { name: 'id', description: 'Decision ID, such as dec_1a2b3c4d', required: true } as const;
  // The six options of a card block, shared by `add` and `card`, so an item can be upgraded in place.
  const CARD_OPTIONS = {
    summary: {
      type: 'string',
      aliases: ['line'],
      placeholder: 'one or two sentences',
      description: `The card's summary line, for a reader who has not seen the thread: what this choice does; at most ${SUMMARY_SENTENCES_MAX} sentences and ${SUMMARY_WORDS_MAX} words. No hash, no run ID, no path: those go in --context, which the card does not draw`,
    },
    merges: {
      type: 'string',
      repeatable: true,
      aliases: ['merge'],
      placeholder: 'one line',
      description: `One change that comes in, as the card lists it above the checks: a short line the user can read, from the commit subjects in the range or the ship report; repeat for each, at most ${LIST_LINES_MAX}, at most ${MERGE_LINE_MAX} characters and 12 words each. Never a file count or a SHA`,
    },
    verified: {
      type: 'boolean',
      description:
        "The repository's own verification checks passed on this exact build; the card draws one badge for them, and --check then carries only what that suite does not cover",
    },
    check: {
      type: 'string',
      repeatable: true,
      aliases: ['checks'],
      placeholder: 'label[ :: failed]',
      description: `One check drawn as a chip with ✓; end it with ' :: failed' for a chip with ✗. Repeat for each, at most ${CHECKS_MAX}. A name and a count, such as 'Ruby 885', at most ${CHECK_LABEL_MAX} characters: never a sentence`,
    },
    affects: {
      type: 'string',
      aliases: ['blast-radius'],
      placeholder: 'text',
      description: `The blast radius, under the card's row label "Where": what this changes and where, as in 'This Mac only. No push, no deploy.'; at most ${ROW_MAX} characters`,
    },
    'if-nothing': {
      type: 'string',
      aliases: ['if-wait', 'if-you-wait'],
      placeholder: 'text',
      description: `What stands while the user decides nothing, under the card's row label "If you wait"; at most ${ROW_MAX} characters`,
    },
  } as const;
  return {
    'decisions add': cliCommand({
      summary:
        'Record a decision or product review the user must answer; the asking thread defaults to the current thread',
      description:
        "A decision is one choice only the user can make. A product review is finished UI work the user tries from a link, with steps. Both show in each thread's Decisions tab, where the user answers. The answer is sent to the thread that asked.",
      options: {
        question: {
          type: 'string',
          required: true,
          description: 'The choice, as one question; at most 500 characters',
        },
        option: {
          type: 'string',
          repeatable: true,
          aliases: ['options', 'choice'],
          placeholder: 'label[ :: detail]',
          description:
            "One possible answer; repeat for each, at most 6. Label at most 80 characters, then optional ' :: ' and a detail of at most 300",
        },
        recommend: {
          type: 'string',
          aliases: ['recommendation', 'recommended'],
          description: 'The answer the agent recommends, with the reason; at most 500 characters',
        },
        context: {
          type: 'string',
          description:
            "Background the user needs to decide, printed in full by `decisions show` and by the brief; the card does not draw it. This is where a hash, a run ID or the checkout path goes, so the card's lines stay readable; at most 2000 characters",
        },
        ...CARD_OPTIONS,
        blocking: { type: 'boolean', description: 'Work is stopped until this is decided; listed first' },
        points: {
          type: 'integer',
          min: 0,
          max: POINTS_MAX,
          placeholder: '0-1000',
          description: `How big a call this is, 0 to ${POINTS_MAX}: the more the user has to read before answering, and the more their answer costs them, the higher. The card shows it, and answering adds it to that day in the Points view. Omit it for the server's suggestion from the record: 50 for a plain decision, 250 for a product review, +50 for a brief, +50 for mock tabs, +25 for 3 or more options, +25 for linked earlier decisions, +100 when blocking. Scale: 5-25 acknowledge, 40-100 normal judgement, 120-250 needs context, 300-600 product call, 700-1000 high stakes`,
        },
        brief: {
          type: 'string',
          aliases: ['markdown', 'brief-markdown'],
          placeholder: 'markdown',
          description: `Markdown analysis the user reads before deciding, for a harder decision; pass a file with --brief "$(cat brief.md)"; at most ${BRIEF_MAX} characters. A line ::inline-vis{source="thread-storage" file="…html"} shows that page inside the decision`,
        },
        mock: MOCK,
        'pages-thread': PAGES_THREAD,
        goal: {
          type: 'string',
          placeholder: 'goal id',
          description:
            "The ID of the one goal this decision serves (such as g12, from bb agent-harness goals get), when it is not its PM's goal or its PM has several. Omit it to use the PM's goals",
        },
        'no-goal': {
          type: 'boolean',
          description: "This decision serves none of the user's goals, even if its PM owns some",
        },
        earlier: EARLIER,
        'review-url': {
          type: 'string',
          aliases: ['review-link', 'url'],
          placeholder: 'url',
          description:
            'Makes this a product review: the http(s) page the user opens to try finished UI work. Needs --review-where, at least one --review-step, the three reason options and proof. The question is then the name of what was built',
        },
        'review-where': {
          type: 'string',
          placeholder: 'text',
          description:
            'Where the link lives and what is needed to see the change: a local server, staging, or production behind a named flag, and the account to use; at most 300 characters',
        },
        'review-step': {
          type: 'string',
          repeatable: true,
          aliases: ['review-steps', 'step'],
          placeholder: 'text',
          description: `One thing to try, in order; repeat for each, at most ${REVIEW_STEPS_MAX}. Say where to click or what to type, and what the user should see; ${REVIEW_STEP_MIN} to 400 characters`,
        },
        'review-change': reasonOption('change', ['what-changed', 'change'], true),
        'review-why': reasonOption('why', ['why'], true),
        'review-ask': reasonOption('ask', ['need', 'review-need'], true),
        'merge-candidate': {
          type: 'string',
          description:
            'Opt in to Looks good, merge: full verified local candidate SHA. Supply all four --merge-* fields',
        },
        'merge-target-branch': { type: 'string', description: 'Local target branch name, without refs/heads/' },
        'merge-target-sha': { type: 'string', description: 'Full target SHA used to verify this candidate' },
        'merge-attempt': {
          type: 'string',
          description: 'Unique passing verification attempt ID. Local merge only, never push or deploy',
        },
        'proof-screenshot': PROOF_SCREENSHOT,
        'proof-video': PROOF_VIDEO,
        'proof-step-at': PROOF_STEP_AT,
        'proof-link': PROOF_LINK,
        'proof-note': {
          type: 'string',
          aliases: ['checked-note'],
          placeholder: 'text',
          description: 'Optional: what you checked and as which account, in one line; at most 300 characters',
        },
        thread: {
          type: 'string',
          aliases: ['thread-id'],
          description: 'Thread that asks and receives the answer; defaults to the invoking thread',
        },
        json,
      },
      constraints: [{ kind: 'at-most-one', options: ['goal', 'no-goal'] }],
      async run(input, ctx) {
        const threadId = input.options.thread ?? ctx.threadId;
        if (!threadId)
          throw new PluginCliError('no asking thread', {
            code: 'missing_thread',
            hint: 'Pass --thread <thread id> (for example --thread "$BB_THREAD_ID").',
          });
        const options = input.options.option.map((value) => {
          const [label, ...detail] = value.split(' :: ');
          return { label: label!.trim(), detail: detail.join(' :: ').trim() || null };
        });
        // A product review is a link and the steps to try, together. Half of one is refused before anything is recorded.
        const reviewUrl = input.options['review-url'],
          reviewWhere = input.options['review-where'],
          reviewSteps = input.options['review-step'];
        const proofScreenshots = input.options['proof-screenshot'],
          proofNote = input.options['proof-note'];
        const reasons = {
          change: input.options['review-change'],
          why: input.options['review-why'],
          ask: input.options['review-ask'],
        };
        const proofFiles = proofOptions(input.options);
        const pins = {
          candidateSha: input.options['merge-candidate'],
          targetBranch: input.options['merge-target-branch'],
          targetSha: input.options['merge-target-sha'],
          attemptId: input.options['merge-attempt'],
        };
        const merge = Object.values(pins).some((value) => value !== undefined) ? pins : undefined;
        if (merge && Object.values(merge).some((value) => !value))
          throw new PluginCliError(
            'Use --merge-candidate, --merge-target-branch, --merge-target-sha and --merge-attempt together on a verified product review.',
            { code: 'invalid_value' },
          );
        const isReview =
          !!merge ||
          reviewUrl !== undefined ||
          reviewWhere !== undefined ||
          reviewSteps.length > 0 ||
          proofScreenshots.length > 0 ||
          proofNote !== undefined ||
          Object.values(reasons).some((value) => value !== undefined) ||
          proofFiles.videos.length > 0 ||
          proofFiles.links.length > 0;
        if (isReview) {
          const missing = [
            reviewUrl === undefined && '--review-url: the page to open',
            reviewSteps.length === 0 && '--review-step: one for each thing to try',
            reviewWhere === undefined &&
              '--review-where: where the link lives (a local server, staging, or a production flag) and the account',
            proofScreenshots.length === 0 &&
              proofFiles.videos.length === 0 &&
              '--proof-screenshot or --proof-video: a screenshot or a screen recording of the expected result, from your own browser run of the steps',
            ...(Object.keys(REVIEW_REASONS) as (keyof typeof REVIEW_REASONS)[]).map(
              (key) =>
                reasons[key] === undefined &&
                `${REVIEW_REASONS[key].option}: ${REVIEW_REASONS[key].says} (${REVIEW_REASON_MIN} to ${REVIEW_REASON_MAX} characters)`,
            ),
          ].filter(Boolean);
          const reasonMissing = Object.values(reasons).some((value) => value === undefined);
          if (missing.length)
            throw new PluginCliError(
              `a product review is missing ${count(missing.length, 'required option')}:\n${missing.map((line) => `  ${line}`).join('\n')}`,
              {
                code: 'missing_required',
                hint:
                  (reasonMissing
                    ? `The three texts show at the top of the review card, so the user knows what the review is about and what each answer does before opening the link. ${REASON_EXAMPLE} ${REVIEW_SKILL} `
                    : '') +
                  'For the proof: open the exact URL in a real browser, signed in as the account the item names, walk every step, and screenshot or record the expected result. A step that fails means the work is not finished: record nothing. ' +
                  "Example: --review-url https://… --review-where 'staging, signed in as the test admin account' --review-step 'Open any invoice and look under the first line item; it says Paid in green.' --proof-screenshot /tmp/invoice-paid.png",
              },
            );
          if (options.length)
            throw new PluginCliError('a product review has fixed answers; remove --option', { code: 'invalid_value' });
        }
        const card = cardParts(input.options);
        const parsed = decisionsContract.addDecision.input.safeParse({
          threadId,
          question: input.options.question,
          context: input.options.context,
          ...(card ? { blocks: cardBlocks(card) } : {}),
          options,
          recommendation: input.options.recommend,
          blocking: input.options.blocking,
          points: input.options.points,
          brief: input.options.brief,
          pagesThreadId: input.options['pages-thread'] ?? ctx.threadId,
          mocks: input.options.mock.map(mockTab),
          earlier: input.options.earlier,
          review: isReview
            ? {
                url: reviewUrl,
                where: reviewWhere,
                steps: reviewSteps,
                ...reasons,
                ...(merge ? { merge } : {}),
                // The proof files are on the machine that runs this command, which is the invoking thread's machine.
                proof: { ...proofFiles, note: proofNote, threadId: ctx.threadId },
              }
            : undefined,
          ...(input.options['no-goal']
            ? { goal: null }
            : input.options.goal !== undefined
              ? { goal: input.options.goal }
              : {}),
        });
        if (!parsed.success)
          throw new PluginCliError(issueText(parsed.error.issues), {
            code: 'invalid_value',
            ...(isReview ? { hint: `${REASON_EXAMPLE} ${REVIEW_SKILL}` } : {}),
          });
        const decision = await handlers.addDecision(parsed.data);
        // A warning, not a refusal: "Phase 2" can be a product's own name, and a wrong refusal would stop a correct review.
        const numbered = decision.review && (planNumber(decision.question) ?? planNumber(decision.review.why ?? ''));
        const notes = [
          cardNotes({
            question: decision.question,
            review: decision.review != null,
            blocks: decision.blocks,
            context: decision.context,
          })
            .filter((note) => note.kind === 'warn')
            .map((note) => `Note: ${note.message}.`),
          ...(numbered
            ? [
                `Note: ${JSON.stringify(numbered)} in the title or in --review-why reads like a number from your plan. The user has not read the plan. If it is one, say what the thing is instead: ${CLI} review ${decision.id} --review-why '…'.`,
              ]
            : []),
        ];
        return {
          exitCode: 0,
          stdout: input.options.json
            ? JSON.stringify(decision)
            : decision.review
              ? `Recorded product review ${decision.id} (${decision.points} points) with ${count(decision.review.steps.length, 'step')} and ${decision.review.proof ? proofCount(decision.review.proof) : 'no proof'}. The user tries it from the Product Review view in BB; the result arrives in thread ${decision.threadId} as a message. Keep the link working until then.`
              : `Recorded ${decision.id} (${decision.points} points). The user answers it in BB; the answer arrives in thread ${decision.threadId} as a message.`,
          ...(notes.flat().length ? { stderr: notes.flat().join('\n') } : {}),
        };
      },
    }),
    'decisions list': cliCommand({
      summary: 'List decisions across every PM family: open ones first (blocking, then by goal, then oldest)',
      options: {
        status: {
          type: 'enum',
          values: ['open', 'decided', 'all'],
          default: 'open',
          description: 'Which decisions to list; decided shows the newest 50',
        },
        pm: {
          type: 'string',
          aliases: ['pm-thread'],
          description: "Only this PM thread's subtree, including PMs below it",
        },
        thread: { type: 'string', aliases: ['thread-id'], description: 'Only decisions this thread asked' },
        kind: {
          type: 'enum',
          values: ['all', 'decision', 'review'],
          default: 'all',
          description:
            'Plain decisions, product reviews, or both. With --json a review carries its link, where and steps, and every item its asking thread and machine',
        },
        json,
      },
      async run(input) {
        const decisions = await handlers.decisions({
          status: input.options.status,
          pmThreadId: input.options.pm,
          threadId: input.options.thread,
          kind: input.options.kind === 'all' ? undefined : input.options.kind,
        });
        if (input.options.json) return { exitCode: 0, stdout: JSON.stringify(decisions) };
        if (!decisions.length) return { exitCode: 0, stdout: 'No decisions.' };
        const now = Date.now();
        const groups = new Map<string, ListedDecision[]>();
        for (const decision of decisions) {
          const group = decision.pmThreadIds[0] ? `${decision.pmTitle} (${decision.pmThreadIds[0]})` : 'No PM';
          groups.set(group, [...(groups.get(group) ?? []), decision]);
        }
        return {
          exitCode: 0,
          stdout: [...groups]
            .map(([group, items]) => `${group}\n${items.map((item) => describe(item, now)).join('\n')}`)
            .join('\n\n'),
        };
      },
    }),
    'decisions decide': cliCommand({
      summary: "Mark a decision decided with the user's answer and send that answer to the asking thread",
      positionals: [ID],
      options: {
        answer: {
          type: 'string',
          required: true,
          description:
            "The user's answer, in their words where possible. No length limit, except that the decision with its answer must fit BB's 256 KiB record",
        },
        'no-notify': {
          type: 'boolean',
          aliases: ['no-send'],
          description: 'Record only. Use when the asking thread already has the answer',
        },
        json,
      },
      async run(input) {
        const parsed = decisionsContract.decideDecision.input.safeParse({
          id: input.positionals.id,
          answer: input.options.answer,
          decidedBy: 'agent',
          notify: !input.options['no-notify'],
        });
        if (!parsed.success) throw new PluginCliError(plainIssues(parsed.error.issues), { code: 'invalid_value' });
        const decision = await handlers.decideDecision(parsed.data);
        return {
          exitCode: 0,
          stdout: input.options.json
            ? JSON.stringify(decision)
            : `Decided ${decision.id}.${decision.delivered ? ` Sent the answer to thread ${decision.threadId}.` : ' Recorded without sending.'}`,
        };
      },
    }),
    'decisions brief': cliCommand({
      summary: "Attach or replace a decision's brief: the Markdown analysis the user reads before deciding",
      description:
        'Use it when you record a harder decision, and when a message "[Decision dec_… needs more context]" arrives. Attaching a brief returns the decision to the user.',
      positionals: [ID],
      options: {
        markdown: {
          type: 'string',
          required: true,
          aliases: ['brief', 'text'],
          placeholder: 'markdown',
          description: `The brief; pass a file with --markdown "$(cat brief.md)"; at most ${BRIEF_MAX} characters. Tables, links and Mermaid diagrams render. A line ::inline-vis{source="thread-storage" file="…html"} shows that page inside the decision`,
        },
        'pages-thread': PAGES_THREAD,
        json,
      },
      async run(input, ctx) {
        const parsed = decisionsContract.setDecisionBrief.input.safeParse({
          id: input.positionals.id,
          brief: input.options.markdown,
          pagesThreadId: input.options['pages-thread'] ?? ctx.threadId,
        });
        if (!parsed.success) throw new PluginCliError(plainIssues(parsed.error.issues), { code: 'invalid_value' });
        const decision = await handlers.setDecisionBrief(parsed.data);
        return {
          exitCode: 0,
          stdout: input.options.json
            ? JSON.stringify(decision)
            : `Attached the brief to ${decision.id} (${decision.brief!.length} characters${decision.briefPages.length ? `, ${decision.briefPages.length} ${decision.briefPages.length === 1 ? 'page' : 'pages'} copied` : ''}). The user reads it in the Decisions tab.`,
        };
      },
    }),
    'decisions review': cliCommand({
      summary:
        'Add to an open product review: what changed, why, what you need from the user, or its proof screenshots, videos and links',
      description:
        'Use it for a review that was recorded without its reason, which the card shows as "No reason given", or to add a recording after the fact, or to replace a picture that went stale. Only the options you pass change. Videos replace the review\'s videos, and screenshots replace its screenshots.',
      positionals: [{ ...ID, description: "The review's ID, such as dec_1a2b3c4d" }],
      options: {
        'review-change': reasonOption('change', ['what-changed', 'change'], false),
        'review-why': reasonOption('why', ['why'], false),
        'review-ask': reasonOption('ask', ['need', 'review-need'], false),
        'proof-screenshot': PROOF_SCREENSHOT_REPLACE,
        'proof-video': PROOF_VIDEO,
        'proof-step-at': PROOF_STEP_AT,
        'proof-link': PROOF_LINK,
        json,
      },
      async run(input, ctx) {
        const { screenshots, videos, links } = proofOptions(input.options);
        const change = {
          change: input.options['review-change'],
          why: input.options['review-why'],
          ask: input.options['review-ask'],
          ...(screenshots.length ? { screenshots } : {}),
          ...(videos.length ? { videos } : {}),
          ...(links.length ? { links } : {}),
        };
        if (Object.values(change).every((value) => value === undefined))
          throw new PluginCliError(
            'nothing to change: pass at least one of --review-change, --review-why, --review-ask, --proof-screenshot, --proof-video, --proof-link',
            { code: 'missing_required', hint: `${REASON_EXAMPLE} ${REVIEW_SKILL}` },
          );
        // The videos are on the machine that runs this command, which is the invoking thread's machine.
        const parsed = decisionsContract.setReviewDetails.input.safeParse({
          id: input.positionals.id,
          ...change,
          proofThreadId: ctx.threadId,
        });
        if (!parsed.success)
          throw new PluginCliError(issueText(parsed.error.issues), {
            code: 'invalid_value',
            hint: `${REASON_EXAMPLE} ${REVIEW_SKILL}`,
          });
        const decision = await handlers.setReviewDetails(parsed.data);
        const review = decision.review!;
        const still = (Object.keys(REVIEW_REASONS) as (keyof typeof REVIEW_REASONS)[])
          .filter((key) => !review[key])
          .map((key) => REVIEW_REASONS[key].option);
        const replaced = screenshots.length
          ? `Replaced ${count(screenshots.length, 'picture')}; the card says so, and names the thread that did it.`
          : '';
        const next = [replaced, still.length ? `Still missing: ${still.join(', ')}.` : ''].filter(Boolean).join(' ');
        return {
          exitCode: 0,
          stdout: input.options.json
            ? JSON.stringify(decision)
            : `Updated product review ${decision.id}. ${next || 'The card shows what changed, why, and what you need.'}`,
        };
      },
    }),
    'decisions mock': cliCommand({
      summary: "Attach or replace an open decision's mock tabs: low-fidelity pictures of the choice, shown on its card",
      description:
        'Use it for a choice about something the user sees on a screen, when the decision was recorded without a mock. It replaces every tab the decision had.',
      positionals: [ID],
      options: { mock: { ...MOCK, required: true }, 'pages-thread': PAGES_THREAD, json },
      async run(input, ctx) {
        const parsed = decisionsContract.setDecisionMocks.input.safeParse({
          id: input.positionals.id,
          mocks: input.options.mock.map(mockTab),
          pagesThreadId: input.options['pages-thread'] ?? ctx.threadId,
        });
        if (!parsed.success) throw new PluginCliError(plainIssues(parsed.error.issues), { code: 'invalid_value' });
        const decision = await handlers.setDecisionMocks(parsed.data);
        return {
          exitCode: 0,
          stdout: input.options.json
            ? JSON.stringify(decision)
            : `Attached ${decision.mocks.length} mock ${decision.mocks.length === 1 ? 'tab' : 'tabs'} to ${decision.id}: ${decision.mocks.map((mock) => mock.label).join(', ')}. The user sees them on the decision's card.`,
        };
      },
    }),
    'decisions card': cliCommand({
      summary:
        'Fill in or replace the card blocks of a decision that is already open: its summary line, the changes that come in, its checks and its blast radius',
      description:
        'Use it on an item recorded before the card had blocks, instead of withdrawing it and asking the user again. Only the parts passed change; a block starts with --summary.',
      positionals: [ID],
      options: { ...CARD_OPTIONS, json },
      async run(input) {
        // Each part is optional here: --summary starts a block, and a later call may add only the merges to it.
        const parts: CardParts = {
          ...(input.options.summary !== undefined ? { summary: input.options.summary } : {}),
          ...(input.options.merges.length ? { merges: input.options.merges } : {}),
          ...(input.options.verified ? { verified: true } : {}),
          ...(input.options.check.length ? { checks: checkOptions(input.options.check) } : {}),
          ...(input.options.affects !== undefined ? { where: input.options.affects } : {}),
          ...(input.options['if-nothing'] !== undefined ? { ifNothing: input.options['if-nothing'] } : {}),
        };
        if (!Object.keys(parts).length)
          throw new PluginCliError(
            'nothing to change: pass at least one of --summary, --merges, --verified, --check, --affects, --if-nothing',
            { code: 'missing_required' },
          );
        const parsed = decisionsContract.setDecisionCard.input.safeParse({
          id: input.positionals.id,
          blocks: cardBlocks(parts),
        });
        if (!parsed.success) throw new PluginCliError(issueText(parsed.error.issues), { code: 'invalid_value' });
        const decision = await handlers.setDecisionCard(parsed.data);
        const notes = cardNotes({ question: decision.question, blocks: decision.blocks, context: decision.context })
          .filter((note) => note.kind === 'warn')
          .map((note) => `Note: ${note.message}.`);
        const filled = decision.blocks
          .filter(isCardBlock)
          .map((block) =>
            block.kind === 'summary'
              ? 'summary'
              : block.kind === 'list'
                ? count(block.items.length, 'change')
                : block.kind === 'checks'
                  ? [block.verified ? 'the verification badge' : null, count(block.items.length, 'extra check')]
                      .filter(Boolean)
                      .join(' and ')
                  : [block.where ? 'where' : null, block.ifNothing ? 'if you wait' : null]
                      .filter(Boolean)
                      .join(' and '),
          );
        return {
          exitCode: 0,
          stdout: input.options.json
            ? JSON.stringify(decision)
            : `Filled in ${decision.id}: ${filled.join(', ')}. The user sees it on the card now, and the decision stays open.`,
          ...(notes.length ? { stderr: notes.join('\n') } : {}),
        };
      },
    }),
    'decisions show': cliCommand({
      summary: 'Print one decision or product review in full, open or decided, including its brief',
      positionals: [ID],
      options: { json },
      async run(input) {
        // The ID may come pasted from a prompt, with spaces or punctuation around it.
        const id = /dec_[0-9a-f]{8}/.exec(input.positionals.id)?.[0] ?? input.positionals.id.trim();
        const [decision] = await handlers.decisions({ status: 'all', id });
        if (!decision)
          throw new PluginCliError(`decision ${id} not found`, {
            code: 'not_found',
            hint: `It may have been withdrawn, or dropped from the log: only the newest 200 decided decisions are kept. Run \`${CLI} list --status all\` for current IDs.`,
          });
        return {
          exitCode: 0,
          stdout: input.options.json
            ? JSON.stringify(decision)
            : `${describe(decision, Date.now(), true)}${decision.brief ? `\n\n--- brief ---\n${decision.brief}` : ''}`,
        };
      },
    }),
    'decisions goal': cliCommand({
      summary: "Tie one decision to one goal by ID, in place of its PM's goals",
      description:
        'Goals and their IDs: bb agent-harness goals get. Which PM owns each goal is set on the Goals page, not here.',
      positionals: [ID],
      options: {
        goal: { type: 'string', placeholder: 'goal id', description: 'The goal this decision serves, such as g12' },
        none: { type: 'boolean', aliases: ['no-goal'], description: "This decision serves none of the user's goals" },
        inherit: { type: 'boolean', description: "Use its PM's goals again" },
        json,
      },
      constraints: [{ kind: 'exactly-one', options: ['goal', 'none', 'inherit'] }],
      async run(input) {
        const parsed = decisionsContract.tagDecisionGoal.input.safeParse({
          id: input.positionals.id,
          ...(input.options.inherit ? { inherit: true } : { goal: input.options.none ? null : input.options.goal }),
        });
        if (!parsed.success) throw new PluginCliError(plainIssues(parsed.error.issues), { code: 'invalid_value' });
        const decision = await handlers.tagDecisionGoal(parsed.data).catch((cause: unknown) => {
          throw new PluginCliError(cause instanceof Error ? cause.message : String(cause), { code: 'invalid_value' });
        });
        const tag = decision.goalOverride;
        return {
          exitCode: 0,
          stdout: input.options.json
            ? JSON.stringify(decision)
            : `${decision.id}: ${!tag ? "uses its PM's goals" : tag.goalId === null ? 'serves no goal' : `tied to ${tag.goalId}`}.`,
        };
      },
    }),
    'decisions link': cliCommand({
      summary:
        'Link an open item to an earlier decision in which the user already answered part of it; the card shows that answer',
      positionals: [{ ...ID, description: "The open item's ID, such as dec_1a2b3c4d" }],
      options: { earlier: { ...EARLIER, required: true }, json },
      async run(input) {
        const parsed = decisionsContract.linkEarlierDecisions.input.safeParse({
          id: input.positionals.id,
          earlier: input.options.earlier,
        });
        if (!parsed.success) throw new PluginCliError(plainIssues(parsed.error.issues), { code: 'invalid_value' });
        const decision = await handlers.linkEarlierDecisions(parsed.data);
        return {
          exitCode: 0,
          stdout: input.options.json
            ? JSON.stringify(decision)
            : `${decision.id} now links to ${decision.earlier.join(', ')}.`,
        };
      },
    }),
    'decisions withdraw': cliCommand({
      summary: 'Remove an open decision that no longer needs an answer; nothing is sent',
      positionals: [ID],
      options: { json },
      async run(input) {
        const result = await handlers.withdrawDecision({ id: input.positionals.id });
        return {
          exitCode: 0,
          stdout: input.options.json ? JSON.stringify(result) : `Withdrew ${input.positionals.id}.`,
        };
      },
    }),
  };
}
