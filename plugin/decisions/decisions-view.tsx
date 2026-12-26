import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  experimental_useAppPanel as useAppPanel,
  experimental_useFixedTabTarget as useFixedTabTarget,
  experimental_useRpcMutation as useRpcMutation,
  experimental_useRpcQuery as useRpcQuery,
  experimental_useSidebarThreads as useSidebarThreads,
  ThreadChat,
  useBbNavigate,
  useComposer,
  useRpc,
} from '@get-bb/plugin-sdk/app';
import { composerThreadId } from '../composer-scope';
import { toast } from 'sonner';
import { formatIdle, isPmTitle, threadFamilies } from '../threads-model';
import { useAutoGrow } from '../auto-grow';
import { useNow } from '../use-now';
import { OrgChart } from '../hierarchy/org-view';
import { orgTree } from '../hierarchy/org-model';
import { pruneDecisionDrafts, UNSAVED_DRAFT, useDecisionDraft } from './draft';
import { clearDecisionsRequest, DECISIONS_OPEN_EVENT, DECISIONS_TAB, pendingDecisionsRequest } from './focus';
import { byUrgency, decisionsContract, recommendedIndex, type ListedDecision } from './contract';
import { DecisionBriefing, hasBriefing } from './card-blocks';
import {
  rememberScope,
  rememberView,
  rememberedScope,
  rememberedView,
  type PanelScope,
  type PanelView,
} from './panel-selection';
import { outsideScope, scopedThreads, showsItem, type ScopeTarget } from './scope';
import { Brief, DecisionMocks } from './brief-view';
import { ReviewCard } from './review-view';
import { DecisionPoints, PointsView } from './points-view';
import { earnedToday, pointsToast } from './points';
import { CopyDecisionId } from './copy';
import { DecisionSignals } from './signals';

/** Every open decision plus the newest decided ones; the server refreshes it after each write, in every window. */
export function useDecisions() {
  return useRpcQuery({ contract: decisionsContract, method: 'decisions', input: { status: 'all' } });
}

/**
 * Opens the Decisions tab when a sidebar click asked for it on this thread.
 * The sidebar cannot reach a thread's side panel after it navigates, so the
 * request waits until a component on that thread's surface picks it up.
 */
export function useDecisionsTabOpener(threadId: string | null) {
  const panel = useAppPanel();
  useEffect(() => {
    const attempt = () => {
      const request = pendingDecisionsRequest(threadId);
      if (request && panel.openTab({ tab: DECISIONS_TAB, target: request })) clearDecisionsRequest();
    };
    attempt();
    window.addEventListener(DECISIONS_OPEN_EVENT, attempt);
    return () => window.removeEventListener(DECISIONS_OPEN_EVENT, attempt);
  }, [threadId, panel]);
}

/** Mounted in each thread's composer only to reach that thread's side panel. Renders nothing. */
export function DecisionsTabOpener() {
  const composer = useComposer();
  useDecisionsTabOpener(composerThreadId(composer.scope));
  return null;
}

const SHOWN = 8;
/** Open and still waiting on the user. An item whose asking thread is archived is archived with it. */
const isOpen = (decision: ListedDecision) => decision.status === 'open' && !decision.threadArchived;

/** The goal a decision serves. A lower-priority goal is drawn quieter; no goal draws nothing. Hovering shows each goal in full. */
export function GoalPill({ goal }: { goal: ListedDecision['goal'] }) {
  if (!goal) return null;
  return (
    <span
      className="decision-goal"
      data-lower={goal.lower ? '' : undefined}
      title={`${goal.detail}\n${goal.source === 'pm' ? "This PM's goals" : 'Set on this decision'}`}
    >
      {goal.label}
    </span>
  );
}
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

function DecisionCard({
  decision,
  askerTitle,
  pmTitle,
  canSend,
  focused,
  now,
  detail,
  chatOpen,
  onOpenThread,
  onOpenDetail,
  onOpenDecision,
}: {
  decision: ListedDecision;
  askerTitle: string;
  pmTitle: string | null;
  /** False when the asking thread is archived or gone: the answer is then recorded without sending. */
  canSend: boolean;
  focused: boolean;
  now: number;
  /** The decision's own page: the brief is shown in full here. The list shows a link to it. */
  detail: boolean;
  /** The side chat is already showing below this card. */
  chatOpen: boolean;
  onOpenThread(threadId: string): void;
  /** Open this decision's own page; `discuss` also opens its side chat. */
  onOpenDetail(discuss: boolean): void;
  onOpenDecision(id: string): void;
}) {
  const decide = useRpcMutation({ contract: decisionsContract, method: 'decideDecision' });
  const withdraw = useRpcMutation({ contract: decisionsContract, method: 'withdrawDecision' });
  const moreContext = useRpcMutation({ contract: decisionsContract, method: 'requestDecisionContext' });
  const rpc = useRpc<typeof decisionsContract>();
  // The unsent text and picked option are also kept in the browser, so a reload or a switch to another thread or view does not lose them.
  const draft = useDecisionDraft(decision.id);
  const [choice, setChoice] = useState<number | null>(() => {
    const index =
      draft.initial?.option == null ? -1 : decision.options.findIndex((item) => item.label === draft.initial!.option);
    return index < 0 ? null : index;
  });
  const [comment, setComment] = useState(draft.initial?.text ?? '');
  const pickedLabel = choice === null ? null : (decision.options[choice]?.label ?? null);
  useEffect(() => {
    draft.save({ text: comment, option: pickedLabel, images: 0, lostImages: 0 });
  }, [comment, pickedLabel, draft.save]);
  const commentBox = useAutoGrow(comment);
  const [sendError, setSendError] = useState<string | null>(null);
  const [confirmDismiss, setConfirmDismiss] = useState(false);
  const node = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focused) node.current?.scrollIntoView?.({ block: 'nearest' });
  }, [focused]);
  const option = choice === null ? null : decision.options[choice]!;
  const note = comment.trim();
  const answer = option ? (note ? `${option.label}\n\nComment: ${note}` : option.label) : note;
  const busy = decide.isPending || withdraw.isPending;
  // Set the moment a send starts, before React re-renders, so a second click or key press cannot send again.
  const sendingNow = useRef(false);
  const send = async () => {
    if (sendingNow.current) return;
    sendingNow.current = true;
    setSendError(null);
    try {
      const result = await decide.mutate({ id: decision.id, answer, decidedBy: 'user', notify: canSend });
      draft.clear();
      const today = await earnedToday((day) => rpc.call('points', { from: day, to: day }));
      toast.success(pointsToast(result.points, today), {
        description: result.delivered
          ? `Answer sent to ${askerTitle}`
          : 'Answer recorded. The asking thread is closed, so nothing was sent.',
        position: 'bottom-right',
      });
    } catch (cause) {
      // The draft stays in the box. The reason is shown once, in the card under the box: a toast would go away, and it covered Dismiss.
      setSendError(`Could not send the answer. ${errorText(cause)}`);
    } finally {
      sendingNow.current = false;
    }
  };
  // Cmd+Enter sends this card's answer. The listener is on the card, so it only hears keys pressed while focus is
  // inside this card: in its comment field, or on an option just picked. A held key repeats and is ignored.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
    // Nothing to send: leave the key alone, as the disabled button would.
    if (busy || !answer) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) void send();
  };
  const dismiss = async () => {
    try {
      await withdraw.mutate({ id: decision.id });
      draft.clear();
      toast.success('Decision dismissed. Nothing was sent.');
    } catch (cause) {
      toast.error(`Could not dismiss. ${errorText(cause)}`);
    }
  };
  const askForContext = async () => {
    try {
      await moreContext.mutate({ id: decision.id });
      toast.success(`Asked ${askerTitle} for more context. The brief appears here when it is ready.`);
    } catch (cause) {
      toast.error(`Could not ask for more context. ${errorText(cause)}`);
    }
  };
  // The option the recommendation names. It carries the mark instead of a paragraph above the answers, but only on a
  // card that has a summary to say why: an item from before the labelled blocks keeps its paragraph and no mark.
  const recommended = recommendedIndex(decision.options, decision.recommendation);
  const marked = recommended >= 0 && hasBriefing(decision);
  const showRecommendation = Boolean(decision.recommendation) && !marked;
  return (
    <article
      ref={node}
      className="decision-card"
      data-decision-id={decision.id}
      data-focused={focused ? '' : undefined}
      onKeyDown={onKeyDown}
    >
      <CopyDecisionId id={decision.id} />
      <header className="decision-meta">
        {decision.blocking && (
          <span className="decision-blocking" title="Work is stopped until you decide">
            Blocking
          </span>
        )}
        <GoalPill goal={decision.goal} />
        <button
          type="button"
          className="decision-asker"
          onClick={() => onOpenThread(decision.threadId)}
          title={`Open ${askerTitle}`}
        >
          {askerTitle} →
        </button>
        {pmTitle && pmTitle !== askerTitle && <span>{pmTitle}</span>}
        <span title={`Asked ${dateFormat.format(decision.createdAt)}`}>{formatIdle(now - decision.createdAt)}</span>
        <DecisionPoints points={decision.points} />
      </header>
      <DecisionSignals decision={decision} now={now} onOpenDecision={onOpenDecision} />
      <DecisionBriefing decision={decision} />
      {!hasBriefing(decision) && decision.context && <p className="decision-context">{decision.context}</p>}
      {showRecommendation && (
        <p className="decision-recommendation">
          <strong>Recommended</strong> {decision.recommendation}
        </p>
      )}
      <DecisionMocks decision={decision} pickedOption={pickedLabel} />
      {detail && <Brief decision={decision} />}
      {/* Ways to learn more before deciding: the brief, a request for one, and a side chat. */}
      <div className="decision-help">
        {!detail && decision.brief && (
          <button
            type="button"
            className="decisions-link decision-read-brief"
            title={decision.briefAt ? `Updated ${dateFormat.format(decision.briefAt)}` : undefined}
            onClick={() => onOpenDetail(false)}
          >
            Read the brief →
          </button>
        )}
        {decision.contextRequestedAt ? (
          <span
            className="decision-waiting"
            role="status"
            title={`${askerTitle} was asked ${dateFormat.format(decision.contextRequestedAt)}`}
          >
            Preparing context · {formatIdle(now - decision.contextRequestedAt)}
          </span>
        ) : (
          <button
            type="button"
            className="decision-more-context"
            disabled={!canSend || moreContext.isPending}
            title={
              canSend
                ? `Ask ${askerTitle} to write a brief and attach it here. The decision stays open.`
                : 'The asking thread is closed, so it cannot write a brief.'
            }
            onClick={() => void askForContext()}
          >
            {moreContext.isPending ? 'Asking…' : decision.brief ? 'Ask for more' : 'More context'}
          </button>
        )}
        {!chatOpen && (
          <button
            type="button"
            className="decisions-link decision-discuss"
            disabled={!canSend && !decision.discussionThreadId}
            title="Talk this decision through in a side chat that has the asking thread's context"
            onClick={() => onOpenDetail(true)}
          >
            {decision.discussionThreadId ? 'Open side chat →' : 'Discuss in a side chat →'}
          </button>
        )}
      </div>
      {decision.options.length > 0 && (
        <div className="decision-options" role="radiogroup" aria-label="Answers">
          {decision.options.map((item, index) => (
            <button
              key={index}
              type="button"
              role="radio"
              aria-checked={choice === index}
              disabled={busy}
              onClick={() => setChoice((current) => (current === index ? null : index))}
            >
              <span className="decision-option-label">{item.label}</span>
              {marked && index === recommended && (
                <span className="decision-option-recommended" title="The answer the asking agent recommends">
                  Recommended
                </span>
              )}
              {item.detail && <span className="decision-option-detail">{item.detail}</span>}
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={commentBox}
        value={comment}
        rows={2}
        disabled={busy}
        aria-label={decision.options.length ? 'Comment' : 'Your answer'}
        placeholder={decision.options.length ? 'Add a comment (optional)' : 'Type your answer'}
        onChange={(event) => {
          setComment(event.target.value);
          setSendError(null);
        }}
      />
      {sendError && (
        <p className="decision-send-error" role="alert">
          {sendError}
        </p>
      )}
      {!draft.saved && (
        <p className="decision-send-error decision-draft-unsaved" role="status">
          {UNSAVED_DRAFT}
        </p>
      )}
      <footer className="decision-actions">
        <button
          type="button"
          className="decision-send"
          disabled={busy || !answer}
          title="Send this answer. Shortcut: Command+Enter, while typing in this card or after picking an option"
          aria-keyshortcuts="Meta+Enter"
          onClick={() => void send()}
        >
          {decide.isPending ? (
            'Sending…'
          ) : (
            <>
              {canSend ? 'Send answer' : 'Record answer'}{' '}
              <span className="decision-send-shortcut" aria-hidden="true">
                (⌘↵)
              </span>
            </>
          )}
        </button>
        {confirmDismiss ? (
          <>
            <button type="button" className="decision-dismiss" disabled={busy} onClick={() => void dismiss()}>
              {withdraw.isPending ? 'Dismissing…' : 'Confirm dismiss'}
            </button>
            <button type="button" className="decision-dismiss" disabled={busy} onClick={() => setConfirmDismiss(false)}>
              Keep
            </button>
          </>
        ) : (
          <button
            type="button"
            className="decision-dismiss"
            disabled={busy}
            title="Remove this decision without sending anything"
            onClick={() => setConfirmDismiss(true)}
          >
            Dismiss
          </button>
        )}
      </footer>
    </article>
  );
}

export function DecisionsPanel({ threadId }: { threadId: string }) {
  const { threads, projects } = useSidebarThreads();
  const navigate = useBbNavigate();
  const query = useDecisions();
  // The list holds every open item, so a saved draft whose item is not in it belongs to an item that was answered or withdrawn elsewhere.
  useEffect(() => {
    if (query.data)
      pruneDecisionDrafts(new Set(query.data.filter((item) => item.status === 'open').map((item) => item.id)));
  }, [query.data]);
  const target = useFixedTabTarget(DECISIONS_TAB);
  const discuss = useRpcMutation({ contract: decisionsContract, method: 'discussDecision' });
  const [view, showView] = useState(rememberedView);
  const [scope, showScope] = useState(() => rememberedScope(threadId));
  const setView = (next: PanelView) => {
    showView(next);
    rememberView(next);
  };
  const setScope = (next: PanelScope) => {
    showScope(next);
    rememberScope(threadId, next);
  };
  const [focusedId, setFocusedId] = useState<string | null>(null);
  // One decision's own page: its brief in full, the answer form, and its side chat once opened.
  const [detail, setDetail] = useState<{ id: string; chatThreadId: string | null } | null>(null);
  const [showAllOpen, setShowAllOpen] = useState(false);
  const [decidedOpen, setDecidedOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [showAllDecided, setShowAllDecided] = useState(false);
  const [showAllArchived, setShowAllArchived] = useState(false);
  const now = useNow(true);
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  // The family is the nearest PM at or above this thread, with everything below it. Outside a PM family it is this thread's own subtree.
  let rootId = threadId;
  for (
    let id: string | null | undefined = threadId, seen = new Set<string>();
    id && !seen.has(id);
    id = byId.get(id)?.parentThreadId
  ) {
    seen.add(id);
    const thread = byId.get(id);
    if (!thread || thread.isArchived) break;
    if (isPmTitle(thread.displayTitle) && !thread.isHidden) {
      rootId = id;
      break;
    }
  }
  const familyIds = new Set(threadFamilies(threads).familyIds(rootId));
  // A decided item older than the listed 50 is read by its ID when something points at it, such as a link in chat.
  const [fetched, setFetched] = useState<ListedDecision | null>(null);
  const rpc = useRpc<typeof decisionsContract>();
  const decisions =
    fetched && !query.data?.some((decision) => decision.id === fetched.id)
      ? [...(query.data ?? []), fetched]
      : (query.data ?? []);
  const inFamily = (decision: ListedDecision) => familyIds.has(decision.threadId);
  // The open thread's project, from the sidebar's live list; a thread the list leaves out (an archived one,
  // say) still names it on the items it asked, so those are read next.
  const projectId =
    byId.get(threadId)?.projectId ?? decisions.find((decision) => decision.threadId === threadId)?.projectId ?? null;
  const projectName = projects.find((project) => project.id === projectId)?.name ?? 'This project';
  const inProject = (decision: ListedDecision) => projectId !== null && decision.projectId === projectId;
  // With no project to measure against, the project scope means the PM tree: the panel then opens on what it
  // always opened on, instead of on an empty list nobody can explain.
  const effectiveScope: PanelScope = scope === 'project' && projectId === null ? 'family' : scope;
  const scopeTarget: ScopeTarget = { projectId, familyIds };
  const withinScope = (decision: ListedDecision) =>
    showsItem(effectiveScope, scopeTarget, decision.threadId, decision.projectId);
  const focusedDecision = focusedId ? decisions.find((decision) => decision.id === focusedId) : undefined;
  const detailDecision = detail
    ? decisions.find((decision) => decision.id === detail.id && isOpen(decision))
    : undefined;
  useEffect(() => {
    if (!target) return;
    // A sidebar click always lands on a list, not the hierarchy or another decision's page. The item's kind picks the list below.
    setView(target.target.view ?? 'decisions');
    setDetail(null);
    setFocusedId(target.target.decisionId);
    target.clear();
  }, [target?.sequence]);
  // A focused decision the current scope does not show is only visible in "All": one from another project in the
  // project scope, as one from another family is in the PM tree. A focused product review is in its own list.
  // A decided one is in the log, which opens and shows enough rows to reach it.
  useEffect(() => {
    if (!focusedDecision) return;
    if (!showsItem(effectiveScope, scopeTarget, focusedDecision.threadId, focusedDecision.projectId)) setScope('all');
    setView(focusedDecision.review ? 'review' : 'decisions');
    // Only when the focus lands on an item that is already decided. One answered while focused does not open the log.
    if (focusedDecision.status === 'decided') {
      setDecidedOpen(true);
      setShowAllDecided(true);
    }
    // An item archived with its thread is only listed in "All", in its own collapsed section.
    if (focusedDecision.status === 'open' && focusedDecision.threadArchived) {
      setScope('all');
      setArchivedOpen(true);
    }
  }, [focusedDecision?.id]);
  // A focused item that was in the list and then left it was dismissed here or withdrawn elsewhere: there is nothing to look up, and no error to show.
  const focusedSeen = useRef<string | null>(null);
  if (focusedDecision) focusedSeen.current = focusedDecision.id;
  useEffect(() => {
    if (!focusedId || !query.data || focusedDecision || focusedSeen.current === focusedId) return;
    let current = true;
    rpc.call('decisions', { id: focusedId, status: 'all' }).then(
      ([found]) => {
        if (!current) return;
        if (found) setFetched(found);
        else toast.error(`Decision ${focusedId} was not found. It may have been withdrawn.`);
      },
      () => {
        /* the list itself reports a failed load */
      },
    );
    return () => {
      current = false;
    };
  }, [focusedId, !!query.data, !!focusedDecision]);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focusedDecision?.status === 'decided' && decidedOpen)
      panel.current?.querySelector(`[data-decided-id="${focusedDecision.id}"]`)?.scrollIntoView?.({ block: 'nearest' });
    if (focusedDecision?.threadArchived && archivedOpen)
      panel.current
        ?.querySelector(`[data-archived-id="${focusedDecision.id}"]`)
        ?.scrollIntoView?.({ block: 'nearest' });
  }, [focusedDecision?.id, focusedDecision?.status, decidedOpen, archivedOpen, view, scope]);
  // Once the decision is answered or dismissed its page has nothing left to do.
  useEffect(() => {
    if (detail && query.data && !detailDecision) setDetail(null);
  }, [detail?.id, detailDecision?.id, query.data]);
  // Product reviews and decisions are separate lists; the Hierarchy view counts both.
  const reviews = view === 'review';
  const ofKind = decisions.filter((decision) => (decision.review !== null) === reviews);
  const scoped = ofKind.filter(withinScope);
  const open = scoped.filter(isOpen).sort(byUrgency);
  // Open items whose asking thread is archived: kept, findable in "All", and counted nowhere.
  const archived = ofKind
    .filter((decision) => decision.status === 'open' && decision.threadArchived)
    .sort((a, b) => a.createdAt - b.createdAt);
  const decided = scoped.filter((decision) => decision.status === 'decided');
  const allOpenCount = ofKind.filter(isOpen).length;
  // Each tab's own count of open items, so a scope never shows a number its list does not hold.
  const openShown = (show: (decision: ListedDecision) => boolean) =>
    ofKind.filter((decision) => isOpen(decision) && show(decision)).length;
  const familyOpen = openShown(inFamily);
  const projectOpen = openShown(inProject);
  const scopedOpen = effectiveScope === 'all' ? allOpenCount : effectiveScope === 'family' ? familyOpen : projectOpen;
  // What the current scope leaves out, offered as a way to see it.
  const outside = allOpenCount - scopedOpen;
  const openOf = (review: boolean) =>
    decisions.filter((decision) => isOpen(decision) && (decision.review !== null) === review).length;
  const rootTitle = byId.get(rootId)?.displayTitle ?? 'This thread';
  const openCounts = new Map<string, number>();
  for (const decision of decisions)
    if (isOpen(decision)) openCounts.set(decision.threadId, (openCounts.get(decision.threadId) ?? 0) + 1);
  // The chart draws threads, not items, so under it a tab counts the threads its own scope draws: the number its
  // chart summary gives. `chartOutside` means the scope leaves this reader out, and the chart draws every thread.
  const chartThreads = scopedThreads(effectiveScope, scopeTarget, threads, threadId);
  const chartCount = (scope: PanelScope) =>
    orgTree(scopedThreads(scope, scopeTarget, threads, threadId), openCounts).threads;
  const chartOutside = view === 'org' && outsideScope(effectiveScope, scopeTarget, threads, threadId);
  const title = (decision: ListedDecision) =>
    byId.get(decision.threadId)?.displayTitle ?? decision.threadTitle ?? 'Deleted thread';
  const pmTitle = (decision: ListedDecision) => {
    const pmId = decision.pmThreadIds[0];
    return pmId ? (byId.get(pmId)?.displayTitle ?? decision.pmTitle) : null;
  };
  const canSend = (decision: ListedDecision) =>
    decision.threadTitle !== null && !byId.get(decision.threadId)?.isArchived;
  const openDetail = async (decision: ListedDecision, withChat: boolean) => {
    setDetail((current) => ({
      id: decision.id,
      chatThreadId: current?.id === decision.id ? current.chatThreadId : null,
    }));
    if (!withChat) return;
    try {
      const chat = await discuss.mutate({ id: decision.id });
      setDetail((current) => (current?.id === decision.id ? { ...current, chatThreadId: chat.threadId } : current));
    } catch (cause) {
      toast.error(`Could not open the side chat. ${errorText(cause)}`);
    }
  };
  const openDecision = (id: string) => {
    setDetail(null);
    setFocusedId(id);
    setView('decisions');
  };
  const card = (decision: ListedDecision, onPage: boolean) =>
    decision.review ? (
      <ReviewCard
        key={decision.id}
        decision={{ ...decision, review: decision.review }}
        askerTitle={title(decision)}
        projectId={byId.get(decision.threadId)?.projectId ?? null}
        pmTitle={effectiveScope === 'all' || rootId !== decision.pmThreadIds[0] ? pmTitle(decision) : null}
        canSend={canSend(decision)}
        focused={!onPage && decision.id === focusedId}
        now={now}
        detail={onPage}
        onOpenThread={(id) => navigate.toThread(id)}
        onOpenDetail={() => void openDetail(decision, false)}
        onOpenDecision={openDecision}
      />
    ) : (
      <DecisionCard
        key={decision.id}
        decision={decision}
        askerTitle={title(decision)}
        pmTitle={onPage || effectiveScope === 'all' || rootId !== decision.pmThreadIds[0] ? pmTitle(decision) : null}
        canSend={canSend(decision)}
        focused={!onPage && decision.id === focusedId}
        now={now}
        detail={onPage}
        chatOpen={onPage && detail?.chatThreadId != null}
        onOpenThread={(id) => navigate.toThread(id)}
        onOpenDetail={(withChat) => void openDetail(decision, withChat)}
        onOpenDecision={openDecision}
      />
    );
  if (detail && detailDecision)
    return (
      <section className="decisions-panel" aria-label="Decision" data-decision-page={detailDecision.id}>
        <header className="decisions-toolbar">
          <button type="button" className="decisions-link decisions-back" onClick={() => setDetail(null)}>
            {detailDecision.review ? '← All reviews' : '← All decisions'}
          </button>
          {discuss.isPending && (
            <span className="decision-waiting" role="status">
              Opening side chat…
            </span>
          )}
        </header>
        {/* The side chat fills the panel, with the decision above the conversation and scrolling with it. */}
        {detail.chatThreadId ? (
          <ThreadChat
            key={detail.chatThreadId}
            threadId={detail.chatThreadId}
            variant="compact"
            layout="contained"
            className="decision-chat"
            leadingContent={<div className="decision-chat-lead">{card(detailDecision, true)}</div>}
          />
        ) : (
          <div className="decisions-scroll">{card(detailDecision, true)}</div>
        )}
      </section>
    );
  const shownOpen = showAllOpen
    ? open
    : open.slice(0, Math.max(SHOWN, focusedDecision ? open.findIndex((decision) => decision.id === focusedId) + 1 : 0));
  const shownDecided = showAllDecided ? decided : decided.slice(0, SHOWN);
  return (
    <section ref={panel} className="decisions-panel" aria-label="Decisions">
      <header className="decisions-toolbar">
        <div className="decisions-scope decisions-view" aria-label="What this panel shows">
          <button
            type="button"
            aria-pressed={view === 'decisions'}
            title="Choices that wait on you"
            onClick={() => setView('decisions')}
          >
            Decisions <span>{openOf(false)}</span>
          </button>
          <button
            type="button"
            aria-pressed={view === 'review'}
            title="Finished work to try from a link"
            onClick={() => setView('review')}
          >
            Product Review <span>{openOf(true)}</span>
          </button>
          <button
            type="button"
            aria-pressed={view === 'org'}
            title="Who reports to whom, across every thread"
            onClick={() => setView('org')}
          >
            Hierarchy
          </button>
          <button
            type="button"
            aria-pressed={view === 'points'}
            title="What your attention earned each day, and how many items you answered"
            onClick={() => setView('points')}
          >
            Points
          </button>
        </div>
        {/* The three lists and the hierarchy show the same three scopes and the same saved choice: a chart that
            followed a choice made in another view, with no buttons to see or change it, reads as a bug. The chart
            counts its threads. Points is not one of the scopes, so it has no tabs above it. */}
        {view !== 'points' && (
          <div
            className="decisions-scope"
            role="tablist"
            aria-label={
              view === 'org' ? 'Which threads to show' : reviews ? 'Which reviews to show' : 'Which decisions to show'
            }
          >
            {/* The open thread's own project comes first: it is what the reader is working on. No project to
              name means no such tab, and the PM tree is then what the panel shows. */}
            {projectId !== null && (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveScope === 'project'}
                title={
                  view === 'org'
                    ? `Threads in ${projectName}`
                    : `${reviews ? 'Reviews' : 'Decisions'} asked by threads in ${projectName}`
                }
                onClick={() => setScope('project')}
              >
                {projectName} <span>{view === 'org' ? chartCount('project') : projectOpen}</span>
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={effectiveScope === 'family'}
              title={
                view === 'org'
                  ? `${rootTitle} and the threads below it`
                  : `${reviews ? 'Reviews' : 'Decisions'} asked by ${rootTitle} and the threads below it`
              }
              onClick={() => setScope('family')}
            >
              {rootTitle} <span>{view === 'org' ? chartCount('family') : familyOpen}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveScope === 'all'}
              title={
                view === 'org'
                  ? 'Every thread, in every project'
                  : `Open ${reviews ? 'reviews' : 'decisions'} from every thread`
              }
              onClick={() => setScope('all')}
            >
              All <span>{view === 'org' ? chartCount('all') : allOpenCount}</span>
            </button>
          </div>
        )}
      </header>
      <div className="decisions-scroll">
        {query.error && (
          <p className="decisions-error" role="alert">
            Could not load decisions.{' '}
            <button type="button" onClick={() => void query.refetch()}>
              Retry
            </button>
          </p>
        )}
        {view === 'org' ? (
          <>
            {/* Said out loud, because a chart that quietly ignores the chosen scope reads as a bug. */}
            {chartOutside && (
              <p className="org-note" role="status">
                Showing every thread: this thread is outside the filter.
              </p>
            )}
            <OrgChart threads={chartThreads} currentThreadId={threadId} openDecisions={openCounts} />
          </>
        ) : view === 'points' ? (
          <PointsView projectId={byId.get(threadId)?.projectId ?? null} />
        ) : !query.data && !query.error ? (
          <p className="decisions-empty" role="status">
            Loading decisions…
          </p>
        ) : (
          <>
            {open.length === 0 && (
              <p className="decisions-empty">
                {effectiveScope !== 'all' && outside > 0 ? (
                  <>
                    No open {reviews ? 'reviews' : 'decisions'} here.{' '}
                    <button type="button" className="decisions-link" onClick={() => setScope('all')}>
                      Show all ({outside}) →
                    </button>
                  </>
                ) : reviews ? (
                  'No open reviews.'
                ) : (
                  'No open decisions.'
                )}
              </p>
            )}
            {shownOpen.map((decision) => card(decision, false))}
            {open.length > shownOpen.length && (
              <button type="button" className="decisions-more" onClick={() => setShowAllOpen(true)}>
                Show all ({open.length})
              </button>
            )}
            {decided.length > 0 && (
              <div className="decisions-decided">
                <button
                  type="button"
                  className="decisions-decided-toggle"
                  aria-expanded={decidedOpen}
                  onClick={() => setDecidedOpen((value) => !value)}
                >
                  {reviews ? 'Reviewed' : 'Decided'} <span>{decided.length}</span>
                </button>
                {decidedOpen && (
                  <ul>
                    {shownDecided.map((decision) => (
                      <li
                        key={decision.id}
                        data-decided-id={decision.id}
                        data-focused={decision.id === focusedId ? '' : undefined}
                      >
                        <p className="decision-question">{decision.question}</p>
                        <p className="decision-answer">{decision.answer}</p>
                        <p className="decision-meta">
                          <button
                            type="button"
                            className="decision-asker"
                            onClick={() => navigate.toThread(decision.threadId)}
                          >
                            {title(decision)} →
                          </button>
                          <span>{decision.decidedAt ? dateFormat.format(decision.decidedAt) : ''}</span>
                          {decision.delivered === false && <span className="decision-blocking">Not sent</span>}
                          <CopyDecisionId id={decision.id} inline />
                        </p>
                      </li>
                    ))}
                    {decided.length > shownDecided.length && (
                      <li>
                        <button type="button" className="decisions-more" onClick={() => setShowAllDecided(true)}>
                          Show all ({decided.length})
                        </button>
                      </li>
                    )}
                  </ul>
                )}
              </div>
            )}
            {/* Kept so one can still be found; read-only, and in no count. Restoring the thread makes its items open again. */}
            {effectiveScope === 'all' && archived.length > 0 && (
              <div className="decisions-decided decisions-archived">
                <button
                  type="button"
                  className="decisions-decided-toggle"
                  aria-expanded={archivedOpen}
                  title="Open items whose asking thread is archived. They wait on nobody and are not counted."
                  onClick={() => setArchivedOpen((value) => !value)}
                >
                  Archived with their thread <span>{archived.length}</span>
                </button>
                {archivedOpen && (
                  <ul>
                    {(showAllArchived ? archived : archived.slice(0, SHOWN)).map((decision) => (
                      <li
                        key={decision.id}
                        data-archived-id={decision.id}
                        data-focused={decision.id === focusedId ? '' : undefined}
                      >
                        <p className="decision-question">{decision.question}</p>
                        {decision.recommendation && (
                          <p className="decision-context">Recommended: {decision.recommendation}</p>
                        )}
                        <p className="decision-meta">
                          <span className="decision-archived-mark">Thread archived</span>
                          <button
                            type="button"
                            className="decision-asker"
                            title="Open the archived thread"
                            onClick={() => navigate.toThread(decision.threadId)}
                          >
                            {title(decision)} →
                          </button>
                          <span title={`Asked ${dateFormat.format(decision.createdAt)}`}>
                            {formatIdle(now - decision.createdAt)}
                          </span>
                          <CopyDecisionId id={decision.id} inline />
                        </p>
                      </li>
                    ))}
                    {!showAllArchived && archived.length > SHOWN && (
                      <li>
                        <button type="button" className="decisions-more" onClick={() => setShowAllArchived(true)}>
                          Show all ({archived.length})
                        </button>
                      </li>
                    )}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
