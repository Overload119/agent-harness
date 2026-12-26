import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import {
  experimental_ImageLightbox as ImageLightbox,
  experimental_useRpcMutation as useRpcMutation,
  useRpc,
  useSdk,
} from '@get-bb/plugin-sdk/app';
import { toast } from 'sonner';
import { formatIdle } from '../threads-model';
import { useAutoGrow } from '../auto-grow';
import { dropHandedBackDraft, handBackDraft, UNSAVED_DRAFT, useDecisionDraft } from './draft';
import {
  decisionsContract,
  MERGE_RESULT,
  MERGE_ROUTE,
  proofFileUrl,
  type ListedDecision,
  type ReviewProof,
} from './contract';
import { GoalPill } from './decisions-view';
import { earnedToday, pointsToast } from './points';
import { CopyDecisionId } from './copy';
import { DecisionSignals } from './signals';
import { Brief, DecisionMocks } from './brief-view';
import { ProofPlayer, type ProofClip } from './proof-player';
import { clipLength } from './proof-sync';

type ReviewAction = 'Looks good' | 'Needs changes' | typeof MERGE_RESULT;
async function sendMergeApproval(
  id: string,
  offer: NonNullable<NonNullable<ListedDecision['review']>['merge']>,
  feedback: string,
  images: { path: string; name?: string; sourceProjectId?: string }[],
) {
  const response = await fetch(`/api/v1/plugins/agent-harness/http${MERGE_ROUTE}`, {
    method: 'POST',
    mode: 'same-origin',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, offer, feedback, images }),
  });
  const result = await response.json();
  if (!response.ok || result.delivered !== true)
    throw new Error(result.error ?? 'Check the review record before continuing.');
  return result;
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
/** BB sends at most this many images with one answer. */
const IMAGES_MAX = 8;

/** "12:01 PM" for a check made today, otherwise the date too. */
export function checkedWhen(checkedAt: number, now: number) {
  return new Date(checkedAt).toDateString() === new Date(now).toDateString()
    ? timeFormat.format(checkedAt)
    : dateFormat.format(checkedAt);
}

/** One recording on the card: a still from the clip, its label and its length. A click plays it. */
function ClipThumb({ clip, onPlay }: { clip: ProofClip; onPlay(): void }) {
  const [length, setLength] = useState<number | null>(null);
  return (
    <button type="button" className="review-clip" title={`Play the recording ${clip.label}`} onClick={onPlay}>
      <span className="review-clip-still">
        {/* The still is half a second into the first step, where the screen under review is on the page. */}
        <video
          src={`${clip.url}#t=${(clip.stepAt[0] ?? 0) + 0.5}`}
          preload="metadata"
          muted
          playsInline
          tabIndex={-1}
          aria-hidden="true"
          onLoadedMetadata={(event) => {
            if (Number.isFinite(event.currentTarget.duration)) setLength(event.currentTarget.duration);
          }}
        />
        <span className="review-clip-play" aria-hidden="true">
          ▶
        </span>
      </span>
      <span className="review-clip-caption">
        <b>{clip.label}</b>
        {length !== null && <span>{clipLength(length)}</span>}
      </span>
    </button>
  );
}

/**
 * The quiet line on a review's card: when its proof was checked and by which thread, whether its pictures were
 * replaced in place after the review was recorded, and the ways into the files. It draws no BB component, so
 * `bun run visual:report` shows the same line from this code.
 */
export function ProofLine({
  proof,
  now,
  onPlay,
  onOpen,
}: {
  proof: ReviewProof;
  now: number;
  /** Opens the player. Omitted when the line is drawn outside the card, which has nothing to play. */
  onPlay?: () => void;
  /** Opens the lightbox at one screenshot. Omitted when the line is drawn outside the card. */
  onOpen?: (index: number) => void;
}) {
  const by = proof.checkedBy.title ?? 'the recording thread';
  const replaced = proof.replacements?.[0];
  const count = proof.screenshots.filter((file) => file.id).length;
  const clips = proof.videos.filter((file) => file.id).length;
  return (
    <p className="review-proof" data-checked="true">
      <span title={`${dateFormat.format(proof.checkedAt)}${proof.note ? ` · ${proof.note}` : ''}`}>
        Checked {checkedWhen(proof.checkedAt, now)} by {by}
      </span>
      {replaced && (
        <span
          className="review-proof-updated"
          title={`Replaced ${dateFormat.format(replaced.at)} by thread ${replaced.threadId}, which walked the steps again`}
        >
          Pictures replaced {formatIdle(now - replaced.at)} ago
        </span>
      )}
      {clips > 0 && onPlay && (
        <button type="button" className="decisions-link" onClick={onPlay}>
          {clips > 1 ? 'Play side by side' : 'Play'}
        </button>
      )}
      {count > 0 && onOpen && (
        <button type="button" className="decisions-link" onClick={() => onOpen(0)}>
          {clips ? `Screenshots (${count})` : `View proof${count > 1 ? ` (${count})` : ''}`}
        </button>
      )}
      {!count && !clips && (
        <span className="brief-page-error" title="The proof files are not in the proof store.">
          Proof file missing
        </span>
      )}
      {proof.links.map((link) => (
        <a key={link.url} className="decisions-link" href={link.url} target="_blank" rel="noopener noreferrer">
          {link.label} →
        </a>
      ))}
    </p>
  );
}

/**
 * What the recording agent kept from its own walk of the steps: a thumbnail for each recording, then the quiet
 * line that says who checked and when, with the player, the screenshots and any proof link behind a click. The
 * user judges the work by trying it, so the screenshots stay closed until asked for. When the pictures were
 * replaced after the review was recorded, the line says so: the evidence moved, and that is not hidden.
 */
function Proof({
  proof,
  title,
  steps,
  now,
}: {
  proof: ReviewProof | null;
  title: string;
  steps: string[];
  now: number;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  if (!proof)
    return (
      <p
        className="review-proof"
        data-checked="false"
        title="This review was recorded before a check was required. Nobody confirmed that the steps work."
      >
        Not checked
      </p>
    );
  const files = proof.screenshots.flatMap((file) => (file.id ? [{ name: file.name, url: proofFileUrl(file.id) }] : []));
  const clips = proof.videos.flatMap((file) =>
    file.id ? [{ label: file.label, url: proofFileUrl(file.id), stepAt: file.stepAt }] : [],
  );
  const count = files.length;
  const by = proof.checkedBy.title ?? 'the recording thread';
  return (
    <div className="review-proof-block">
      {clips.length > 0 && (
        <div className="review-clips">
          {clips.map((clip) => (
            <ClipThumb key={clip.url} clip={clip} onPlay={() => setPlaying(true)} />
          ))}
        </div>
      )}
      <ProofLine
        proof={proof}
        now={now}
        {...(clips.length ? { onPlay: () => setPlaying(true) } : {})}
        {...(count ? { onOpen: (index: number) => setOpen(index) } : {})}
      />
      <ImageLightbox
        isOpen={open !== null}
        imageSrc={open === null ? null : files[open]!.url}
        imageAlt={open === null ? '' : `Proof screenshot ${open + 1}: ${files[open]!.name}`}
        title={`Checked ${checkedWhen(proof.checkedAt, now)} by ${by}${proof.note ? ` · ${proof.note}` : ''}`}
        hasMultipleImages={count > 1}
        navigationStatus={open === null ? undefined : `${open + 1} of ${count}`}
        previousDisabled={open === 0}
        nextDisabled={open === count - 1}
        onPrevious={() => setOpen((current) => (current !== null && current > 0 ? current - 1 : current))}
        onNext={() => setOpen((current) => (current !== null && current < count - 1 ? current + 1 : current))}
        onClose={() => setOpen(null)}
      />
      {playing && <ProofPlayer title={title} clips={clips} steps={steps} onClose={() => setPlaying(false)} />}
    </div>
  );
}

/**
 * Why the review exists, above the link: what changed, why, and what the user is asked to judge. A review
 * recorded before these were required says so in one line, so the gap is visible and not a silent blank.
 */
function ReviewReason({
  decision,
  detail,
  onOpenDetail,
}: {
  decision: ListedDecision & { review: NonNullable<ListedDecision['review']> };
  detail: boolean;
  onOpenDetail(): void;
}) {
  const { change, why, ask } = decision.review;
  const rows = [
    ['What changed', change],
    ['Why', why],
    ['I need from you', ask],
  ] as const;
  const given = rows.some(([, text]) => text);
  return (
    <div className="review-reason">
      {given ? (
        <dl className="review-reason-rows">
          {rows.map(
            ([label, text]) =>
              text && (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{text}</dd>
                </div>
              ),
          )}
        </dl>
      ) : (
        <p
          className="review-no-reason"
          title="This review was recorded before a reason was required. The asking thread can add one with bb agent-harness decisions review."
        >
          No reason given
        </p>
      )}
      {!detail && decision.brief && (
        <button
          type="button"
          className="decisions-link decision-read-brief"
          title={decision.briefAt ? `Updated ${dateFormat.format(decision.briefAt)}` : undefined}
          onClick={onOpenDetail}
        >
          Read the brief →
        </button>
      )}
    </div>
  );
}

type Attached = { id: string; file: File; url: string };
/** How long the notice with Undo stays after a dismissal. The server holds the item far longer (`UNDO_MS` in decisions.ts), because the notice stays while the pointer rests on it. */
const UNDO_TOAST_MS = 10_000;
/** The notice of the last dismissal. The next dismissal replaces it, so the notices do not pile up over the cards below. */
let dismissNotice: string | number | undefined;

/**
 * One product review: finished work the user tries from a link. Reading order
 * is what was built and why, the link, where the link lives, the steps, the
 * proof, and the thread to jump into; then the answers and a feedback field
 * that takes images. With `detail` the card is alone on its page and shows its brief.
 */
export function ReviewCard({
  decision,
  askerTitle,
  pmTitle,
  projectId,
  canSend,
  focused,
  now,
  detail,
  onOpenThread,
  onOpenDetail,
  onOpenDecision,
}: {
  decision: ListedDecision & { review: NonNullable<ListedDecision['review']> };
  askerTitle: string;
  pmTitle: string | null;
  /** The asking thread's project, where feedback images are uploaded. Null when the thread is not in the sidebar; it is then looked up. */
  projectId: string | null;
  /** False when the asking thread is archived or gone: the result is then recorded without sending. */
  canSend: boolean;
  focused: boolean;
  now: number;
  detail: boolean;
  onOpenThread(threadId: string): void;
  onOpenDetail(): void;
  onOpenDecision(id: string): void;
}) {
  const rpc = useRpc<typeof decisionsContract>();
  const sdk = useSdk();
  const decide = useRpcMutation({ contract: decisionsContract, method: 'decideDecision' });
  const withdraw = useRpcMutation({ contract: decisionsContract, method: 'withdrawDecision' });
  // The unsent feedback is also kept in the browser, so a reload or a switch to another thread or view does not lose it.
  // Image files are not kept: only how many there were, so the card can say that they are gone.
  const draft = useDecisionDraft(decision.id);
  const [feedback, setFeedback] = useState(draft.initial?.text ?? '');
  const feedbackBox = useAutoGrow(feedback);
  const [sendError, setSendError] = useState<string | null>(null);
  // Empty, except right after Undo of a dismissal: the image files the card held then come back with it.
  const [images, setImages] = useState<Attached[]>(() =>
    draft.files.map((file) => ({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file) })),
  );
  const [lostImages, setLostImages] = useState(() => (draft.initial?.images ?? 0) + (draft.initial?.lostImages ?? 0));
  useEffect(() => {
    draft.save({ text: feedback, option: null, images: images.length, lostImages });
  }, [feedback, images.length, lostImages, draft.save]);
  const [dragging, setDragging] = useState(false);
  const [sending, setSending] = useState<ReviewAction | null>(null);
  // True from a successful Dismiss until the list loads again without this item. The card hides itself for that moment.
  const [dismissed, setDismissed] = useState(false);
  const node = useRef<HTMLElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const attached = useRef<Attached[]>([]);
  attached.current = images;
  useEffect(() => {
    if (focused) node.current?.scrollIntoView?.({ block: 'nearest' });
  }, [focused]);
  // Previews are object URLs; release them when the card goes away.
  useEffect(
    () => () => {
      for (const image of attached.current) URL.revokeObjectURL(image.url);
    },
    [],
  );
  const { url, where, steps, proof, change, why, ask, merge } = decision.review;
  const stepList = (
    <ol className="review-steps" aria-label="Steps to try">
      {/* The number is drawn as text, so the host's list reset cannot hide it. */}
      {steps.map((step, index) => (
        <li key={index}>
          <span className="review-step-number" aria-hidden="true">
            {index + 1}.
          </span>
          <span>{step}</span>
        </li>
      ))}
    </ol>
  );
  const note = feedback.trim();
  const busy = decide.isPending || withdraw.isPending || sending !== null;
  const addImages = (files: ArrayLike<File>) => {
    const picked = Array.from(files).filter((file) => file.type.startsWith('image/'));
    if (!picked.length) return;
    if (!canSend) {
      toast.error('The asking thread is closed, so images cannot be sent.');
      return;
    }
    setLostImages(0);
    setImages((current) => {
      const room = IMAGES_MAX - current.length;
      if (picked.length > room) toast.error(`An answer takes at most ${IMAGES_MAX} images.`);
      return [
        ...current,
        ...picked
          .slice(0, Math.max(0, room))
          .map((file) => ({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file) })),
      ];
    });
  };
  const removeImage = (id: string) =>
    setImages((current) =>
      current.filter((image) => {
        if (image.id === id) URL.revokeObjectURL(image.url);
        return image.id !== id;
      }),
    );
  // A pasted screenshot arrives as a file on the clipboard. Pasted text is left to the field.
  const paste = (event: ClipboardEvent) => {
    const files = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith('image/'));
    if (!files.length) return;
    event.preventDefault();
    addImages(files);
  };
  const drop = (event: DragEvent) => {
    setDragging(false);
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    addImages(event.dataTransfer.files);
  };
  const answer = async (result: ReviewAction) => {
    if (busy) return;
    setSending(result);
    setSendError(null);
    try {
      // Upload each image the way BB does for an image attached in chat, then send the answer with them.
      let uploaded: { path: string; name?: string; sourceProjectId?: string }[] = [];
      if (images.length) {
        const project = projectId ?? (await sdk.threads.get({ threadId: decision.threadId })).projectId;
        uploaded = await Promise.all(
          images.map(async (image, index) => {
            const stored = await sdk.projects.attachments.upload({
              projectId: project,
              clientFile: image.file,
              filename: image.file.name || `feedback-${index + 1}.png`,
            });
            return {
              path: stored.path,
              name: stored.name,
              ...(stored.sourceProjectId ? { sourceProjectId: stored.sourceProjectId } : {}),
            };
          }),
        );
      }
      const saved =
        result === MERGE_RESULT
          ? await sendMergeApproval(decision.id, merge!, note, uploaded)
          : await decide.mutate({
              id: decision.id,
              answer: note ? `${result}\n\nFeedback: ${note}` : result,
              decidedBy: 'user',
              notify: canSend,
              ...(uploaded.length ? { images: uploaded } : {}),
            });
      draft.clear();
      const withImages = uploaded.length
        ? ` with ${uploaded.length} ${uploaded.length === 1 ? 'image' : 'images'}`
        : '';
      const today = await earnedToday((day) => rpc.call('points', { from: day, to: day }));
      // The points the record carries are the points the server awarded, on both the merge route and the RPC.
      toast.success(pointsToast(decision.points, today), {
        description: saved.delivered
          ? `Sent "${result}"${withImages} to ${askerTitle}`
          : `Recorded "${result}". The asking thread is closed, so nothing was sent.`,
        position: 'bottom-right',
      });
    } catch (cause) {
      // The draft and the images stay in the card. The reason is shown once, in the card under the box: a toast would go away, and it covered Dismiss.
      setSendError(`Could not send the result. ${errorText(cause)}`);
    } finally {
      setSending(null);
    }
  };
  // One press dismisses. The server holds the item for a short time, and Undo on the toast puts it back with what this card held.
  const dismiss = async () => {
    const held = { text: feedback, files: images.map((image) => image.file), lostImages };
    try {
      await withdraw.mutate({ id: decision.id, undoable: true });
    } catch (cause) {
      toast.error(`Could not dismiss. ${errorText(cause)}`);
      return;
    }
    draft.clear();
    setDismissed(true);
    const undo = () => {
      // A card that mounts for the restored item takes what is handed back. This card, if the list never dropped it, shows again as it was.
      handBackDraft(decision.id, held);
      rpc.call('restoreDecision', { id: decision.id }).then(
        () => {
          draft.reopen();
          setDismissed(false);
          toast.success('Review put back.');
        },
        (cause) => {
          dropHandedBackDraft(decision.id);
          toast.error(`Could not put the review back. ${errorText(cause)}`);
        },
      );
    };
    if (dismissNotice !== undefined) toast.dismiss(dismissNotice);
    dismissNotice = toast.success('Review dismissed. Nothing was sent.', {
      duration: UNDO_TOAST_MS,
      action: { label: 'Undo', onClick: undo },
    });
  };
  if (dismissed) return null;
  return (
    <article
      ref={node}
      className="decision-card review-card"
      data-decision-id={decision.id}
      data-focused={focused ? '' : undefined}
    >
      <CopyDecisionId id={decision.id} />
      <DecisionSignals decision={decision} now={now} onOpenDecision={onOpenDecision} />
      <h3 className="decision-question">{decision.question}</h3>
      <ReviewReason decision={decision} detail={detail} onOpenDetail={onOpenDetail} />
      {detail && <Brief decision={decision} />}
      <a className="review-link" href={url} target="_blank" rel="noopener noreferrer">
        <span className="review-link-label">Open to try →</span>
        <span className="review-link-url">{url}</span>
      </a>
      <p className="review-where">
        <span>Where</span>
        <span>{where}</span>
      </p>
      {/* The steps are the review. A card has no fold: a user who has to open something has been asked to work twice. */}
      <div className="review-steps-block">
        <p className="review-steps-heading">{steps.length === 1 ? '1 step to try' : `${steps.length} steps to try`}</p>
        {stepList}
      </div>
      <DecisionMocks decision={decision} />
      <Proof proof={proof} title={decision.question} steps={steps} now={now} />
      <p className="decision-meta">
        {decision.blocking && (
          <span className="decision-blocking" title="Work is stopped until you review">
            Blocking
          </span>
        )}
        <GoalPill goal={decision.goal} />
        <button
          type="button"
          className="decision-asker"
          onClick={() => onOpenThread(decision.threadId)}
          title={`Open the thread ${askerTitle}`}
        >
          {askerTitle} →
        </button>
        {pmTitle && pmTitle !== askerTitle && <span>{pmTitle}</span>}
        <span title={`Ready since ${dateFormat.format(decision.createdAt)}`}>
          {formatIdle(now - decision.createdAt)}
        </span>
      </p>
      <div
        className="review-feedback"
        data-dragging={dragging ? '' : undefined}
        onPaste={paste}
        onDrop={drop}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) {
            event.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={() => setDragging(false)}
      >
        <textarea
          ref={feedbackBox}
          value={feedback}
          rows={2}
          disabled={busy}
          aria-label="Feedback"
          placeholder="Feedback. Paste or drop a screenshot here."
          onChange={(event) => {
            setFeedback(event.target.value);
            setSendError(null);
          }}
        />
        {sendError && (
          <p className="decision-send-error" role="alert">
            {sendError}
          </p>
        )}
        {/* Both notes use the look of the send error: a build without a plugin reload serves the new script with the old stylesheet. */}
        {!draft.saved && (
          <p className="decision-send-error decision-draft-unsaved" role="status">
            {UNSAVED_DRAFT}
          </p>
        )}
        {lostImages > 0 && (
          <p className="decision-send-error review-lost-images" role="status">
            <span>
              {lostImages === 1
                ? '1 attached image was not kept; attach it again.'
                : `${lostImages} attached images were not kept; attach them again.`}
            </span>{' '}
            <button
              type="button"
              className="decisions-link"
              aria-label="Hide this note"
              onClick={() => setLostImages(0)}
            >
              Hide
            </button>
          </p>
        )}
        {images.length > 0 && (
          <ul className="review-images" aria-label="Images to send">
            {images.map((image, index) => (
              <li key={image.id}>
                <img src={image.url} alt={`Image ${index + 1}: ${image.file.name || 'pasted screenshot'}`} />
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Remove image ${index + 1}`}
                  title="Remove this image"
                  onClick={() => removeImage(image.id)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <input
          ref={picker}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            addImages(event.target.files ?? []);
            event.target.value = '';
          }}
        />
        <button
          type="button"
          className="decisions-link review-add-image"
          disabled={busy || !canSend || images.length >= IMAGES_MAX}
          title={
            canSend
              ? 'Choose an image file. You can also paste or drop one on the field.'
              : 'The asking thread is closed, so images cannot be sent.'
          }
          onClick={() => picker.current?.click()}
        >
          Add image
        </button>
      </div>
      {merge && (
        <div className="review-merge-info">
          <strong>
            Local merge into <code>{merge.pins.targetBranch}</code> only
          </strong>
          <div>
            Candidate <code>{merge.pins.candidateSha}</code>
          </div>
          <div>
            Target <code>{merge.pins.targetSha}</code>
          </div>
          <div>
            Passing attempt <code>{merge.pins.attemptId}</code>
          </div>
          Only “Looks good, merge” approves this exact local merge. No push or deploy.
        </div>
      )}
      <footer className="decision-actions">
        <button
          type="button"
          className="decision-send review-good"
          disabled={busy}
          onClick={() => void answer('Looks good')}
        >
          {sending === 'Looks good' ? 'Sending…' : 'Looks good'}
        </button>
        <button
          type="button"
          className="review-changes"
          disabled={busy || (!note && !images.length)}
          title={note || images.length ? undefined : 'Say what to change, or add a screenshot, first'}
          onClick={() => void answer('Needs changes')}
        >
          {sending === 'Needs changes' ? 'Sending…' : 'Needs changes'}
        </button>
        {merge && (
          <button
            type="button"
            className="review-changes review-merge"
            disabled={busy || !canSend || decision.threadArchived || !proof}
            onClick={(event) => {
              if (event.isTrusted && event.detail < 2) void answer(MERGE_RESULT);
            }}
          >
            {sending === MERGE_RESULT ? 'Sending…' : MERGE_RESULT}
          </button>
        )}
        {/* The second click of a double click is ignored: after the first one the next card can move under the pointer. */}
        <button
          type="button"
          className="decision-dismiss"
          disabled={busy}
          title="Remove this review without sending anything. The notice that follows has Undo."
          onClick={(event) => {
            if (event.detail < 2) void dismiss();
          }}
        >
          {withdraw.isPending ? 'Dismissing…' : 'Dismiss'}
        </button>
      </footer>
    </article>
  );
}
