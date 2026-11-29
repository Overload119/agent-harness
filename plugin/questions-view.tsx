import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { experimental_NewThreadComposer as NewThreadComposer, type NewThreadRequest, ThreadChat, useRpc, useSdk,
  experimental_useSidebarThreads as useSidebarThreads, experimental_ThreadStatusGlyph as ThreadStatusGlyph,
  experimental_useTabVisible as useTabVisible, experimental_ThreadActionsMenu as ThreadActionsMenu,
  experimental_Icon as Icon, type PluginSidebarThread, type PluginThreadActionTarget } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import * as Tooltip from "@radix-ui/react-tooltip";
import type { rpcContract } from "../server";
import type { Question, QuestionsPage } from "./questions";

import { prepareQuestionDraft, sendQuestionDraft, type QuestionDraft } from "./question-draft";

const sendingDrafts = new Map<string, Promise<void>>();
const draftChangeEvent = "agent-harness:side-chat-drafts-changed";

function subscribeToDrafts(listener: () => void) {
  window.addEventListener(draftChangeEvent, listener);
  return () => window.removeEventListener(draftChangeEvent, listener);
}

function storedDrafts(storageKey: string): QuestionDraft[] {
  return JSON.parse(window.sessionStorage.getItem(storageKey) ?? "[]") as QuestionDraft[];
}

// bb's thread menu target. Hidden side chats are usually missing from the
// sidebar's live list, so the row's own data supplies it; the live entry only
// adds unread state and the checkout path when bb has it.
const actionTarget = (item: Question, live: PluginSidebarThread | undefined): PluginThreadActionTarget => ({
  id: item.threadId, projectId: item.menu.projectId, parentThreadId: item.menu.parentThreadId,
  parentNotifications: item.menu.parentNotifications as PluginThreadActionTarget["parentNotifications"],
  archivedAt: null, pinnedAt: item.menu.pinnedAt, sectionId: item.menu.sectionId, isUnread: live?.isUnread ?? false,
  status: item.menu.status as PluginThreadActionTarget["status"],
  environment: item.menu.environmentId ? { id: item.menu.environmentId, path: live?.environment?.path ?? null } : null,
});

const errorText = (cause: unknown) => cause instanceof Error ? cause.message : "Could not update side chats.";
const startedFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const fullStartedFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "long" });

// A source switch must discard selection, request generations and loading state.
export function QuestionsPanel({ threadId }: { threadId: string }) {
  return <Questions key={threadId} sourceThreadId={threadId} />;
}

export function Questions({ sourceThreadId }: { sourceThreadId: string }) {
  const rpc = useRpc<typeof rpcContract>();
  const sdk = useSdk();
  const [items, setItems] = useState<Question[] | null>(null);
  const storageKey = `agent-harness:side-chat-drafts:${sourceThreadId}`;
  const saved = useSyncExternalStore(subscribeToDrafts, () => window.sessionStorage.getItem(storageKey));
  const drafts: QuestionDraft[] = JSON.parse(saved ?? "[]");
  const [sendError, setSendError] = useState<{ key: string; message: string } | null>(null);
  const [selected, setSelected] = useState<string | null>(() => drafts[0]?.key ?? null);
  const draft = drafts.find(item => item.key === selected);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [pageCount, setPageCount] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [archiving, setArchiving] = useState<string | null>(null);
  const archivePending = useRef(false);
  const restoring = useRef(new Set<string>());
  const currentItems = useRef(items);
  currentItems.current = items;
  const pending = useRef(false);
  const mounted = useRef(false);
  const generation = useRef(0);
  // The sidebar's live view includes hidden side chats, with bb's own spinner/unread indicator.
  const { threads: liveThreads } = useSidebarThreads();
  const live = useMemo(() => new Map(liveThreads.map(thread => [thread.id, thread])), [liveThreads]);
  const visible = useTabVisible();
  const selectedUnread = selected !== null && live.get(selected)?.isUnread === true;

  // An embedded chat does not mark itself read; without this the open chat keeps its unread dot.
  useEffect(() => {
    if (visible && selected && selectedUnread) void sdk.threads.markRead({ threadId: selected }).catch(() => {});
  }, [sdk, visible, selected, selectedUnread]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      if (cancelled || running) return;
      clearTimeout(timer);
      running = true;
      const started = generation.current;
      try {
        const loaded = new Map<string, Question>();
        let offset: number | null = 0;
        for (let page = 0; page < pageCount && offset !== null; page++) {
          const result: QuestionsPage = await rpc.call("questions", { sourceThreadId, offset });
          if (cancelled || started !== generation.current) return;
          for (const item of result.items) loaded.set(item.threadId, item);
          offset = result.nextOffset;
        }
        const next = [...loaded.values()].sort((a, b) => b.createdAt - a.createdAt || a.threadId.localeCompare(b.threadId));
        setItems(next);
        setHasMore(offset !== null);
        // A chat can move beyond the loaded page while other chats are active.
        // Refreshing the list must never switch away from an open draft.
        setSelected(current => current ?? next[0]?.threadId ?? null);
        setError(null);
      } catch (cause) {
        if (!cancelled && started === generation.current) setError(errorText(cause));
      } finally {
        running = false;
        if (!cancelled) {
          setLoading(false);
          timer = setTimeout(() => void refresh(), 5_000);
        }
      }
    }
    setLoading(true);
    void refresh();
    const focus = () => void refresh();
    window.addEventListener("focus", focus);
    return () => { cancelled = true; clearTimeout(timer); window.removeEventListener("focus", focus); };
  }, [rpc, sourceThreadId, pageCount, refreshKey]);

  function saveDrafts(next: QuestionDraft[]) {
    if (next.length) window.sessionStorage.setItem(storageKey, JSON.stringify(next));
    else window.sessionStorage.removeItem(storageKey);
    window.dispatchEvent(new Event(draftChangeEvent));
  }

  async function create() {
    if (pending.current) return;
    pending.current = true;
    setCreating(true);
    setError(null);
    try {
      const next = await prepareQuestionDraft(sdk.threads, sourceThreadId);
      if (!mounted.current) return;
      saveDrafts([next, ...storedDrafts(storageKey)]);
      setSelected(next.key);
    } catch (cause) {
      if (mounted.current) setError(errorText(cause));
    } finally {
      pending.current = false;
      if (mounted.current) setCreating(false);
    }
  }

  async function submit(request: NewThreadRequest) {
    if (!draft) throw new Error("Open a question draft first.");
    const pendingSend = sendingDrafts.get(draft.key);
    if (pendingSend) return pendingSend;
    const operation = send(draft, request);
    sendingDrafts.set(draft.key, operation);
    try { await operation; } finally { sendingDrafts.delete(draft.key); }
  }

  async function send(draft: QuestionDraft, request: NewThreadRequest) {
    setSendError(null);
    try {
      const item = await sendQuestionDraft(sdk.threads, draft, request);
      saveDrafts(storedDrafts(storageKey).filter(other => other.key !== draft.key));
      if (!mounted.current) return;
      generation.current++;
      setItems(current => [item, ...(current ?? []).filter(other => other.threadId !== item.threadId)]);
      setSelected(current => current === draft.key ? item.threadId : current);
      setRefreshKey(key => key + 1);
    } catch (cause) {
      if (mounted.current) setSendError({ key: draft.key, message: errorText(cause) });
      throw cause;
    }
  }

  async function restore(item: Question) {
    if (restoring.current.has(item.threadId)) return;
    restoring.current.add(item.threadId);
    try {
      await rpc.call("restoreQuestion", { sourceThreadId, threadId: item.threadId });
      if (mounted.current) {
        generation.current++;
        setItems(current => [item, ...(current ?? []).filter(other => other.threadId !== item.threadId)]
          .sort((a, b) => b.createdAt - a.createdAt || a.threadId.localeCompare(b.threadId)));
        setSelected(current => current ?? item.threadId);
        setRefreshKey(key => key + 1);
      }
      toast.success("Side chat restored");
    } catch (cause) { toast.error(errorText(cause)); }
    finally { restoring.current.delete(item.threadId); }
  }

  async function archive(item: Question) {
    if (archivePending.current) return;
    archivePending.current = true;
    setArchiving(item.threadId);
    try {
      await rpc.call("archiveQuestion", { sourceThreadId, threadId: item.threadId });
      if (mounted.current) {
        generation.current++;
        setItems(current => (current ?? []).filter(other => other.threadId !== item.threadId));
        setSelected(current => current === item.threadId
          ? currentItems.current?.find(other => other.threadId !== item.threadId)?.threadId ?? null
          : current);
        setRefreshKey(key => key + 1);
      }
      toast.success("Side chat archived", {
        duration: 10_000,
        action: { label: "Undo", onClick: () => void restore(item) },
      });
    } catch (cause) { toast.error(errorText(cause)); }
    finally {
      archivePending.current = false;
      if (mounted.current) setArchiving(null);
    }
  }

  return <div className="questions-panel">
    <div className="questions-toolbar">
      <span className="questions-heading">Side chats</span>
      <button type="button" onClick={() => void create()} disabled={creating}>
        {creating ? "Starting…" : "+ New chat"}
      </button>
    </div>
    {error && <div className="questions-error" role="alert">
      {error} <button type="button" onClick={() => setRefreshKey(key => key + 1)}>Refresh</button>
    </div>}
    {items === null && !error && <p className="questions-empty" role="status">Loading side chats…</p>}
    {items?.length === 0 && !drafts.length && <p className="questions-empty">Start a side chat about this thread.</p>}
    <Tooltip.Provider delayDuration={300}>
      <nav className="questions-list" aria-label="Side chats">
        {drafts.map(item => <div key={item.key} className="questions-row" data-selected={selected === item.key ? "true" : undefined}>
          <button type="button" className="questions-open" aria-current={selected === item.key ? "true" : undefined}
            onClick={() => setSelected(item.key)}>Unsent question</button>
          <button type="button" className="questions-archive" aria-label="Discard unsent question"
            disabled={sendingDrafts.has(item.key)} onClick={() => {
              if (sendingDrafts.has(item.key)) return;
              const next = storedDrafts(storageKey).filter(other => other.key !== item.key);
              saveDrafts(next);
              setSelected(current => current === item.key ? next[0]?.key ?? currentItems.current?.[0]?.threadId ?? null : current);
            }}>×</button>
        </div>)}
        {items?.map(item => <div key={item.threadId} className="questions-row"
          data-selected={selected === item.threadId ? "true" : undefined}>
          <ThreadActionsMenu thread={actionTarget(item, live.get(item.threadId))} align="start"
            trigger={props => <button {...props} type="button" className={`questions-actions ${props.className ?? ""}`} title="More actions"
              aria-label={`Actions for chat: ${item.question ?? "New chat"}`}>
              <Icon name="MoreHorizontal" className="size-4" aria-hidden="true" />
            </button>} />
          <Tooltip.Root>
            <Tooltip.Trigger asChild>
              <button type="button" className="questions-open"
                aria-current={selected === item.threadId ? "true" : undefined}
                onClick={() => setSelected(item.threadId)}>
                <span className="questions-label">{item.question ?? item.error ?? "New chat"}</span>
                <span className="questions-meta">
                  <time dateTime={new Date(item.createdAt).toISOString()}
                    title={`Started ${fullStartedFormat.format(item.createdAt)}`}
                    aria-label={`Started ${fullStartedFormat.format(item.createdAt)}`}>
                    {startedFormat.format(item.createdAt)}
                  </time>
                  <span className="questions-status">
                    <ThreadStatusGlyph size="compact"
                      indicator={live.get(item.threadId)?.indicator ?? (item.status === "active" ? "runtime" : "none")} />
                  </span>
                </span>
              </button>
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content className="questions-tooltip" side="bottom" align="start" sideOffset={6} collisionPadding={12}>
                {item.question ?? item.error ?? "New chat"}
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
          <button type="button" className="questions-archive" title="Archive chat"
            aria-label={`Archive chat: ${item.question ?? "New chat"}`} disabled={archiving !== null}
            onClick={() => void archive(item)}>{archiving === item.threadId ? "…" : "×"}</button>
        </div>)}
        {hasMore && <button type="button" className="questions-more" disabled={loading}
          onClick={() => setPageCount(count => count + 1)}>{loading ? "Loading…" : "Show more"}</button>}
      </nav>
    </Tooltip.Provider>
    {draft && sendError?.key === draft.key && <div role="alert" className="questions-error">{sendError.message}</div>}
    {draft && <NewThreadComposer key={draft.key} defaultProjectId={draft.projectId} defaultProviderId={draft.providerId}
      defaultEnvironment={{ type: "reuse", environmentId: draft.environmentId }}
      defaultModel={draft.defaults?.model} defaultReasoningLevel={draft.defaults?.reasoningLevel}
      defaultServiceTier={draft.defaults?.serviceTier} defaultPermissionMode={draft.defaults?.permissionMode}
      draftKey={`agent-harness:question:${draft.key}`} placeholder="Ask about this thread…" focusRequest={1}
      layout="document" onSubmit={submit} />}
    {selected && !draft && !selected.startsWith("side-draft-") && <ThreadChat key={selected} threadId={selected} variant="compact" layout="contained"
      permissionPolicy="editable" className="questions-chat" focusRequest={1}
      messageActions={[{
        id: "send-to-main", title: "Send to main thread", icon: "ArrowTurnBackward", roles: ["assistant"],
        run: async message => {
          const text = message.text.trim();
          if (!text) return;
          try {
            await sdk.threads.queuedMessages.create({ threadId: sourceThreadId, senderThreadId: selected,
              input: [{ type: "text", text, mentions: [] }] });
            toast.success("Sent to main thread");
          } catch (cause) { toast.error(errorText(cause)); }
        },
      }]} />}
  </div>;
}
