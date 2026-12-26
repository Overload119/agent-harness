import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  experimental_Icon as Icon,
  experimental_ThreadStatusGlyph as ThreadStatusGlyph,
  experimental_useSidebarThreads as useSidebarThreads,
  useBbNavigate,
  useRpc,
  useSdk,
  useSettings,
} from '@get-bb/plugin-sdk/app';
import type { rpcContract } from '../../server';
import { requestSideChat } from '../side-chat-focus';
import { byUserMessage } from './activity';
import type { SearchResult } from './contract';
import { ageLabel, MAX_AGE_DAYS, threadRole, type ThreadRole } from './ranking';

export const OPEN_SEARCH_EVENT = 'agent-harness:thread-search-open';
export const requestThreadSearch = () => window.dispatchEvent(new CustomEvent(OPEN_SEARCH_EVENT));

/** One icon per role, from BB's built-in set. The two roles that direct other threads share the theme's primary tint. */
const ROLE_ICONS: Record<ThreadRole, { icon: string; label: string }> = {
  'chief-of-staff': { icon: 'Workflow', label: 'Chief of Staff' },
  pm: { icon: 'ListTodo', label: 'PM' },
  coder: { icon: 'Code', label: 'Coder' },
  analyst: { icon: 'ChartColumn', label: 'Analyst' },
};

const SEARCH_DEBOUNCE_MS = 120;
/** The rerank waits until typing stops, so it does not run once per key. */
const RERANK_DELAY_MS = 300;
const RERANK_COUNT = 10;
const RECENT_COUNT = 30;
const WITH_ARCHIVED = { experimental_lifecycles: ['active', 'archived'] } as const;
const SCOPE_KEY = 'agent-harness:thread-search:include-archived';
const readIncludeArchived = () => {
  try {
    return localStorage.getItem(SCOPE_KEY) === 'true';
  } catch {
    return false;
  }
};

type Phase =
  | { kind: 'idle' }
  | { kind: 'searching' }
  | { kind: 'ranked' }
  | { kind: 'reranking'; model: string }
  | { kind: 'reranked'; model: string; ms: number }
  | { kind: 'unavailable'; reason: string };

/** "840 ms" under a second, "1.2 s" from there. */
export const duration = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

/** The status line under the search box. */
export function statusText(phase: Phase, searching: boolean, includeArchived: boolean, messaged: boolean) {
  const scope = includeArchived ? 'including archived' : 'active threads only';
  if (!searching)
    return `${messaged ? 'Threads you messaged most recently' : 'Most recently active threads'}${includeArchived ? ', including archived' : ''} · type to search`;
  switch (phase.kind) {
    case 'searching':
      return 'Searching…';
    case 'ranked':
      return `BM25 order · titles, first prompts and side chat questions, last ${MAX_AGE_DAYS} days, ${scope}`;
    case 'reranking':
      return `BM25 order · reranking with ${phase.model}…`;
    case 'reranked':
      return `Reranked by ${phase.model} in ${duration(phase.ms)}`;
    case 'unavailable':
      return `BM25 order · rerank unavailable: ${phase.reason}`;
    default:
      return `Titles, first prompts and side chat questions, last ${MAX_AGE_DAYS} days, ${scope}`;
  }
}

function RoleIcon({ title, sideChat }: { title: string; sideChat?: boolean }) {
  if (sideChat)
    return (
      <span className="ah-search-role-icon" data-role="side-chat" title="Side chat">
        <Icon name="SideChat" fallback="MessagesSquare" aria-label="Side chat" style={{ width: 16, height: 16 }} />
      </span>
    );
  const role = threadRole(title);
  if (!role) return null;
  const { icon, label } = ROLE_ICONS[role];
  return (
    <span className="ah-search-role-icon" data-role={role} title={label}>
      <Icon name={icon} aria-label={label} style={{ width: 16, height: 16 }} />
    </span>
  );
}

type MessageTimes = ReadonlyMap<string, number>;

function SearchDialog({
  onClose,
  messagedAt,
  onMessagedAt,
}: {
  onClose: () => void;
  /** When the user last sent each thread a message. Null until the server has answered once. */
  messagedAt: MessageTimes | null;
  onMessagedAt: (times: MessageTimes) => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const settings = useSettings().values;
  const [query, setQuery] = useState('');
  const [openedAt] = useState(() => Date.now());
  const [includeArchived, setIncludeArchived] = useState(readIncludeArchived);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [selected, setSelected] = useState(0);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [note, setNote] = useState<string | null>(null);
  const [projects, setProjects] = useState<Map<string, string>>(new Map());
  // Only the newest query may write state; older answers are dropped.
  const generation = useRef(0);
  const list = useRef<HTMLUListElement>(null);
  // BB's live thread list: status glyphs, machine names, and the list shown before typing.
  const { threads: liveThreads, status: liveStatus } = useSidebarThreads(WITH_ARCHIVED);
  const live = useMemo(() => new Map(liveThreads.map((t) => [t.id, t])), [liveThreads]);
  const listable = useMemo(
    () => liveThreads.filter((t) => !t.isHidden && t.originPluginId !== 'automations'),
    [liveThreads],
  );
  const activeCount = liveStatus === 'ready' ? listable.filter((t) => !t.isArchived).length : null;
  const searching = query.trim() !== '';

  useEffect(() => {
    rpc.call('threadSearchUserMessageTimes', null).then(
      (times) => onMessagedAt(new Map(Object.entries(times))),
      () => undefined,
    );
    void Promise.resolve()
      .then(() => sdk.projects.list())
      .then(
        (all) => setProjects(new Map(all.map((p) => [p.id, p.name]))),
        () => undefined,
      );
  }, [rpc, sdk]);
  // Loading the model takes longer than a rerank, so it starts as the dialog opens.
  useEffect(() => {
    if (settings?.searchRerank === true) void rpc.call('threadSearchWarm', null).catch(() => undefined);
  }, [rpc, settings?.searchRerank]);

  const recent = useMemo(
    (): SearchResult[] =>
      listable
        .filter((t) => includeArchived || !t.isArchived)
        .sort(byUserMessage(messagedAt ?? new Map()))
        .slice(0, RECENT_COUNT)
        .map((t) => ({
          threadId: t.id,
          title: t.displayTitle,
          snippet: '',
          projectId: t.projectId,
          archived: t.isArchived,
          lastActiveAt: t.latestAttentionAt,
          sideChat: false,
          score: 0,
          parent: t.parentThreadId
            ? { threadId: t.parentThreadId, title: live.get(t.parentThreadId)?.displayTitle ?? null }
            : null,
        })),
    [listable, live, includeArchived, messagedAt],
  );
  // The live list knows an archive before the next index sync does.
  const rows = useMemo(
    () =>
      (searching ? results : recent)
        .map((r) => ({ ...r, archived: live.get(r.threadId)?.isArchived ?? r.archived }))
        .filter((r) => includeArchived || !r.archived),
    [searching, results, recent, live, includeArchived],
  );

  useEffect(() => {
    if (rows.length > 0 && selected >= rows.length) setSelected(rows.length - 1);
  }, [rows.length, selected]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  useEffect(() => {
    const current = ++generation.current;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setSelected(0);
      setPhase({ kind: 'idle' });
      setNote(null);
      return;
    }
    setPhase({ kind: 'searching' });
    let rerankTimer: ReturnType<typeof setTimeout> | undefined;
    const searchTimer = setTimeout(async () => {
      try {
        const found = await rpc.call('threadSearch', { query: trimmed, includeArchived });
        if (generation.current !== current) return;
        setResults(found.results);
        setSelected(0);
        setNote(
          !found.ready ? 'the index is still being built' : found.error ? `last sync failed: ${found.error}` : null,
        );
        setPhase({ kind: 'ranked' });
        if (!found.rerank || found.results.length < 2) return;
        rerankTimer = setTimeout(async () => {
          if (generation.current !== current) return;
          const top = found.results.slice(0, RERANK_COUNT);
          setPhase({ kind: 'reranking', model: String(settings?.searchRerankModel ?? 'the rerank model') });
          try {
            const ranked = await rpc.call('threadSearchRerank', {
              query: trimmed,
              threadIds: top.map((r) => r.threadId),
            });
            if (generation.current !== current) return;
            if (ranked.status !== 'reranked') {
              setPhase(
                ranked.status === 'off'
                  ? { kind: 'ranked' }
                  : { kind: 'unavailable', reason: ranked.reason ?? 'no answer' },
              );
              return;
            }
            const byId = new Map(top.map((r) => [r.threadId, r]));
            setResults([...ranked.threadIds.flatMap((id) => byId.get(id) ?? []), ...found.results.slice(RERANK_COUNT)]);
            setSelected(0);
            setPhase({ kind: 'reranked', model: ranked.model, ms: ranked.ms });
          } catch (error) {
            if (generation.current === current)
              setPhase({ kind: 'unavailable', reason: error instanceof Error ? error.message : String(error) });
          }
        }, RERANK_DELAY_MS);
      } catch (error) {
        if (generation.current !== current) return;
        setResults([]);
        setPhase({ kind: 'idle' });
        setNote(error instanceof Error ? error.message : String(error));
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(searchTimer);
      clearTimeout(rerankTimer);
    };
  }, [query, includeArchived, rpc]);

  const open = (threadId: string | undefined, split: boolean) => {
    if (!threadId) return;
    onClose();
    navigate.toThread(threadId, split ? { split: true } : undefined);
  };
  // A side chat that is not archived opens in its parent's Side chats tab. An archived one is not listed there,
  // a split has room for one thread, and the tab may be turned off; those open the chat as a thread.
  const opensBesideParent = (result: SearchResult | undefined, split: boolean) =>
    !!result?.sideChat && !!result.parent && !result.archived && !split && settings?.sideChats !== false;
  const openResult = (result: SearchResult | undefined, split: boolean) => {
    if (result && opensBesideParent(result, split)) {
      requestSideChat(result.parent!.threadId, result.threadId);
      open(result.parent!.threadId, false);
    } else open(result?.threadId, split);
  };

  const rowAge = (result: SearchResult) => {
    const messaged = searching ? undefined : messagedAt?.get(result.threadId);
    return messaged === undefined
      ? ageLabel(result.lastActiveAt, openedAt)
      : `messaged ${ageLabel(messaged, openedAt)}`;
  };
  // A side chat is not in the live list; it runs on its parent's machine.
  const machine = (result: SearchResult) =>
    (live.get(result.threadId) ?? (result.parent ? live.get(result.parent.threadId) : undefined))?.host?.name ?? null;
  const current = rows[selected];
  const enterHint = opensBesideParent(current, false) ? 'Enter open beside its parent' : 'Enter open';

  return (
    <Dialog.Root
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="ah-search-backdrop" />
        <Dialog.Content className="ah-search-dialog" aria-describedby={undefined}>
          <Dialog.Title className="ah-search-sr">Search threads</Dialog.Title>
          <div className="ah-search-bar">
            <input
              className="ah-search-input"
              autoFocus
              placeholder="Words from a thread's title, first prompt, or side chat question…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                if (event.key === 'ArrowDown' || (event.ctrlKey && event.key === 'n')) {
                  event.preventDefault();
                  setSelected((i) => Math.min(i + 1, rows.length - 1));
                } else if (event.key === 'ArrowUp' || (event.ctrlKey && event.key === 'p')) {
                  event.preventDefault();
                  setSelected((i) => Math.max(i - 1, 0));
                } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  openResult(rows[selected], event.metaKey || event.ctrlKey);
                }
              }}
            />
            <select
              className="ah-search-scope"
              aria-label="Which threads to search"
              value={includeArchived ? 'all' : 'active'}
              onChange={(event) => {
                const next = event.target.value === 'all';
                setIncludeArchived(next);
                try {
                  localStorage.setItem(SCOPE_KEY, String(next));
                } catch {
                  /* storage unavailable */
                }
              }}
            >
              <option value="active">
                Active threads{activeCount === null ? '' : ` (${activeCount.toLocaleString()})`}
              </option>
              <option value="all">Include archived</option>
            </select>
          </div>
          <div className="ah-search-status" aria-live="polite">
            {statusText(phase, searching, includeArchived, messagedAt !== null)}
            {note ? ` · ${note}` : ''}
          </div>
          <ul className="ah-search-results" ref={list} role="listbox" aria-label="Threads">
            {rows.map((result, index) => (
              <li
                key={result.threadId}
                data-index={index}
                data-thread-id={result.threadId}
                role="option"
                aria-selected={index === selected}
                className="ah-search-row"
                onMouseMove={() => setSelected(index)}
                onClick={(event) => openResult(result, event.metaKey || event.ctrlKey)}
              >
                {/* Every row keeps this column, so titles line up whether or not the thread has a role. */}
                <span className="ah-search-role">
                  <RoleIcon title={result.title} sideChat={result.sideChat} />
                </span>
                <div className="ah-search-row-main">
                  <div className="ah-search-row-title">
                    <span className="ah-search-row-name">
                      <ThreadStatusGlyph size="compact" indicator={live.get(result.threadId)?.indicator ?? 'none'} />
                      <span className="ah-search-title-text">{result.title}</span>
                    </span>
                    <span className="ah-search-row-meta">
                      {[
                        machine(result),
                        projects.get(result.projectId),
                        result.archived ? 'archived' : null,
                        rowAge(result),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                  {result.parent && (
                    <div className="ah-search-row-parent">
                      ↳ {result.sideChat ? 'Side chat of' : 'Child of'}{' '}
                      <ParentLink parent={result.parent} onOpen={open}>
                        {result.parent.title ?? result.parent.threadId}
                      </ParentLink>
                      {rows.some((other) => other.threadId === result.parent!.threadId)
                        ? ' (also in these results)'
                        : ''}
                    </div>
                  )}
                  {result.snippet && <div className="ah-search-row-snippet">{result.snippet}</div>}
                </div>
              </li>
            ))}
            {searching && phase.kind !== 'searching' && rows.length === 0 && (
              <li className="ah-search-empty" role="presentation">
                No thread matches.
                {includeArchived ? '' : ' Archived threads are left out; choose Include archived to search them.'}
              </li>
            )}
          </ul>
          <div className="ah-search-hint">↑↓ select · {enterHint} · ⌘Enter or ⌘-click open in split · Esc close</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The parent named on a "Child of" line opens the parent; ⌘ or Ctrl opens it in a split. The click stops here, so the row does not also open. */
function ParentLink({
  parent,
  onOpen,
  children,
}: {
  parent: NonNullable<SearchResult['parent']>;
  onOpen: (threadId: string, split: boolean) => void;
  children: ReactNode;
}) {
  const activate = (event: MouseEvent | KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onOpen(parent.threadId, event.metaKey || event.ctrlKey);
  };
  return (
    <a
      role="link"
      tabIndex={-1}
      className="ah-search-parent-link"
      aria-label={`Open parent thread: ${parent.title ?? parent.threadId}`}
      onClick={activate}
      onKeyDown={(event) => {
        if (event.key === 'Enter') activate(event);
      }}
    >
      {children}
    </a>
  );
}

/** App overlay: waits for the open request, then shows the dialog. */
export function ThreadSearchOverlay() {
  const [open, setOpen] = useState(false);
  // Kept while the dialog is closed, so the next one opens in the last known order while it asks again.
  const [messagedAt, setMessagedAt] = useState<MessageTimes | null>(null);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_SEARCH_EVENT, show);
    return () => window.removeEventListener(OPEN_SEARCH_EVENT, show);
  }, []);
  return open ? (
    <SearchDialog onClose={() => setOpen(false)} messagedAt={messagedAt} onMessagedAt={setMessagedAt} />
  ) : null;
}
