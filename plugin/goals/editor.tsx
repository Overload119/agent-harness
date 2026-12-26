import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { PORTAL_SCOPE } from '../portal-scope';
import * as Menu from '@radix-ui/react-dropdown-menu';
import type { Goal, GoalList, Pm, Snapshot } from './contract';
import { formatGoals, MAX_GOALS_LENGTH } from './contract';
import { indentLines } from './indentation';
import { readStored, removeStored, writeStored } from '../browser-store';

export interface GoalsApi {
  read(): Promise<Snapshot>;
  save(owner: string | null, text: string, expectedRevision: number): Promise<Snapshot>;
  assign(id: string, owner: string | null): Promise<Snapshot>;
}

/** What the panel shows: every goal, the Unowned list, or one PM's list. */
type View = { kind: 'all' } | { kind: 'owner'; owner: string | null };
const UNOWNED = '__unowned__';
const keyOf = (owner: string | null) => owner ?? UNOWNED;
const STATUS_LABEL: Record<Goal['status'], string> = {
  none: 'No update',
  'on-track': 'On track',
  'at-risk': 'At risk',
  done: 'Done',
};
const PLACEHOLDER = '- One goal per line\n  - Details under it, indented\n\nLower Priority\n- A lower-priority goal';
const report = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const listOf = (snapshot: Snapshot, owner: string | null): GoalList =>
  snapshot.lists.find((list) => list.owner === owner) ?? { owner, revision: 0, updatedAt: null, goals: [] };
const without = <T,>(record: Readonly<Record<string, T>>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
const depthStyle = (depth: number) => ({ '--depth': depth }) as CSSProperties;

type Node = { pm: Pm; depth: number };
/** PM threads in tree order: a PM under its lead, each level by title. */
export function pmTree(pms: readonly Pm[]): Node[] {
  const ids = new Set(pms.map((pm) => pm.id));
  const byTitle = (a: Pm, b: Pm) => a.title.replace(/^\W+/u, '').localeCompare(b.title.replace(/^\W+/u, ''));
  const out: Node[] = [];
  const visit = (pm: Pm, depth: number, seen: Set<string>) => {
    if (seen.has(pm.id)) return;
    seen.add(pm.id);
    out.push({ pm, depth });
    pms
      .filter((child) => child.parentThreadId === pm.id)
      .sort(byTitle)
      .forEach((child) => visit(child, depth + 1, seen));
  };
  const seen = new Set<string>();
  pms
    .filter((pm) => !pm.parentThreadId || !ids.has(pm.parentThreadId))
    .sort(byTitle)
    .forEach((pm) => visit(pm, 0, seen));
  return out;
}
/** The PMs shown by default: those with goals, and the PMs above them so the nesting reads. */
function withGoals(tree: readonly Node[], snapshot: Snapshot) {
  const owns = (id: string) => listOf(snapshot, id).goals.length > 0;
  const shown = new Set<string>();
  for (const { pm } of tree) {
    if (!owns(pm.id)) continue;
    for (
      let id: string | null = pm.id;
      id && !shown.has(id);
      id = tree.find((node) => node.pm.id === id)?.pm.parentThreadId ?? null
    ) {
      if (tree.some((node) => node.pm.id === id)) shown.add(id);
    }
  }
  const hidden = tree.filter((node) => !shown.has(node.pm.id));
  const hiddenIds = new Set(hidden.map((node) => node.pm.id));
  const hiddenAbove = (pm: Pm): number =>
    pm.parentThreadId && hiddenIds.has(pm.parentThreadId)
      ? 1 + hiddenAbove(hidden.find((node) => node.pm.id === pm.parentThreadId)!.pm)
      : 0;
  return {
    shown: tree.filter((node) => shown.has(node.pm.id)),
    hidden: hidden.map(({ pm }) => ({ pm, depth: 1 + hiddenAbove(pm) })),
  };
}

/** Text typed into one owner's editor and not saved. `base` is the list revision the typing started from; a newer saved list makes the save fail instead of overwriting it. */
type Draft = { text: string; base: number };
type Drafts = Readonly<Record<string, Draft>>;
const DRAFTS_KEY = 'agent-harness:goals-drafts';
function storedDrafts(storageKey: string): Drafts {
  const stored = readStored<unknown>('session', storageKey, {});
  if (!stored || typeof stored !== 'object') return {};
  return Object.fromEntries(
    Object.entries(stored).filter(
      (entry): entry is [string, Draft] => typeof entry[1]?.text === 'string' && Number.isInteger(entry[1]?.base),
    ),
  );
}
/** Storage can be unavailable; drafts then live only as long as the panel. */
function storeDrafts(storageKey: string, drafts: Drafts) {
  if (Object.keys(drafts).length) writeStored('session', storageKey, drafts);
  else removeStored('session', storageKey);
}

const GROWS_IN_CSS =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content');

const Chevron = () => (
  <svg className="wg-chevron" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
    <path
      d="M6 3.5 10.5 8 6 12.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
const Check = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
    <path
      d="M3.5 8.5 6.5 11.5 12.5 4.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
const UnsavedDot = () => <span className="wg-dot" role="img" aria-label="unsaved changes" title="Unsaved changes" />;

type ToastState = { message: string; undo?: () => void };
function Toast({ toast }: { toast: ToastState | null }) {
  return (
    <div className="wg-toast" data-show={toast ? '' : undefined} role="status" aria-live="polite">
      {toast && <span>{toast.message}</span>}
      {toast?.undo && (
        <button type="button" className="wg-toast-action" onClick={toast.undo}>
          Undo
        </button>
      )}
    </div>
  );
}

function OwnerMenu({
  goal,
  tree,
  onAssign,
}: {
  goal: Goal;
  tree: readonly Node[];
  onAssign(owner: string | null): void;
}) {
  const verb = goal.owner ? 'Move' : 'Assign';
  const item = (value: string, label: string, depth = 0) => (
    <Menu.RadioItem key={value} className="wg-menu-item" value={value} style={depthStyle(depth)}>
      <span>{label}</span>
      <Menu.ItemIndicator className="wg-menu-check">
        <Check />
      </Menu.ItemIndicator>
    </Menu.RadioItem>
  );
  return (
    <Menu.Root>
      <Menu.Trigger
        className="wg-button wg-move"
        aria-label={`${verb} ${goal.text}`}
        title={`${verb} to ${goal.owner ? 'another owner' : 'an owner'}`}
      >
        {verb}
        <Chevron />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="wg-menu" align="end" sideOffset={4} collisionPadding={8} {...PORTAL_SCOPE}>
          <Menu.Label className="wg-menu-label">{verb} to</Menu.Label>
          <Menu.RadioGroup
            value={keyOf(goal.owner)}
            onValueChange={(value) => {
              if (value !== keyOf(goal.owner)) onAssign(value === UNOWNED ? null : value);
            }}
          >
            {item(UNOWNED, 'Unowned')}
            <Menu.Separator className="wg-menu-separator" />
            {tree.map(({ pm, depth }) => item(pm.id, pm.title, depth))}
          </Menu.RadioGroup>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** One goal with its PM's status and note and the control that moves it. `compact` leaves the details out, for the list under an editor that already shows them. */
function GoalRow({
  goal,
  tree,
  compact,
  onAssign,
}: {
  goal: Goal;
  tree: readonly Node[];
  compact?: boolean;
  onAssign(owner: string | null): void;
}) {
  return (
    <li className="wg-goal">
      <div className="wg-goal-text" data-quiet={goal.lower || goal.status === 'done' ? '' : undefined}>
        {goal.lower && <span className="wg-tag">Lower</span>}
        {goal.text}
        {!compact && goal.details && (
          <div className="wg-details">
            {goal.details.split('\n').map((line, index) => {
              const depth = Math.max(0, Math.floor((line.match(/^ */)![0].length - 2) / 2));
              return (
                <div key={index} style={{ paddingLeft: `${depth * 1.2 + 0.9}em`, textIndent: '-0.9em' }}>
                  {line.trim()}
                </div>
              );
            })}
          </div>
        )}
        {goal.note && goal.owner && <p className="wg-note">{goal.note}</p>}
      </div>
      {goal.owner && (
        <span className="wg-status" data-status={goal.status} title="The owning PM reports this">
          {STATUS_LABEL[goal.status]}
        </span>
      )}
      <OwnerMenu goal={goal} tree={tree} onAssign={onAssign} />
    </li>
  );
}

function OwnerEditor({
  name,
  text,
  savedText,
  dirty,
  stale,
  failure,
  saving,
  focusOnMount,
  onText,
  onSave,
  onDiscard,
  onCompare,
}: {
  name: string;
  text: string;
  savedText: string;
  dirty: boolean;
  /** The saved list changed after this draft started. */
  stale: boolean;
  failure: string | null;
  saving: boolean;
  focusOnMount: boolean;
  onText(text: string): void;
  onSave(): void;
  onDiscard(): void;
  /** The user asked to see the newer saved list; the next save may then replace it. */
  onCompare(): void;
}) {
  const fieldId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const selection = useRef<{ start: number; end: number; direction: 'forward' | 'backward' | 'none' } | null>(null);
  const [compared, setCompared] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [tabLeaves, setTabLeaves] = useState(false);
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    if (!GROWS_IN_CSS) {
      element.style.height = 'auto';
      element.style.height = `${element.scrollHeight}px`;
    }
    if (!selection.current) return;
    const { start, end, direction } = selection.current;
    element.setSelectionRange(start, end, direction);
    selection.current = null;
  }, [text]);
  useEffect(() => {
    const element = field.current;
    if (!focusOnMount || !element) return;
    element.focus({ preventScroll: true });
    element.setSelectionRange(element.value.length, element.value.length);
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
    if (event.key === 'Escape' && plain && !event.shiftKey) {
      setTabLeaves(true);
      return;
    }
    if (event.key === 'Tab' && plain) {
      if (tabLeaves) return;
      event.preventDefault();
      event.stopPropagation();
      const target = event.currentTarget;
      const result = indentLines(text, target.selectionStart, target.selectionEnd, event.shiftKey);
      if (result.text === text || result.text.length > MAX_GOALS_LENGTH) return;
      selection.current = { start: result.start, end: result.end, direction: target.selectionDirection };
      onText(result.text);
      return;
    }
    if (!['Shift', 'Meta', 'Control', 'Alt'].includes(event.key)) setTabLeaves(false);
    if (event.key !== 'Enter' || !event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) onSave();
  }

  return (
    <div className="wg-edit">
      <label className="wg-sr-only" htmlFor={fieldId}>{`Goals of ${name}`}</label>
      <textarea
        ref={field}
        id={fieldId}
        className="wg-editor"
        aria-keyshortcuts="Meta+Enter Tab Shift+Tab Escape"
        value={text}
        maxLength={MAX_GOALS_LENGTH}
        rows={5}
        spellCheck
        placeholder={PLACEHOLDER}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setTabLeaves(false);
        }}
      />
      <div className="wg-bar" data-dirty={dirty ? '' : undefined}>
        {dirty && (
          <>
            <button type="button" className="wg-button wg-primary" disabled={saving} onClick={onSave}>
              {saving && <span className="wg-spinner" aria-hidden="true" />}
              {saving ? 'Saving…' : 'Save'}
              <kbd aria-hidden="true">⌘↵</kbd>
            </button>
            <button type="button" className="wg-button" disabled={saving} onClick={onDiscard}>
              Discard
            </button>
          </>
        )}
        {(dirty || focused) && (
          <span className="wg-hint">
            {tabLeaves ? 'Tab now leaves the editor.' : 'Tab indents. Esc, then Tab, leaves the editor.'}
          </span>
        )}
      </div>
      {(failure || stale) && (
        <div role="alert" className="wg-notice">
          <p>{failure ?? 'These goals changed somewhere else after you started typing. Your draft is kept.'}</p>
          {stale && (
            <button
              type="button"
              className="wg-button"
              onClick={() => {
                setCompared(savedText);
                onCompare();
              }}
            >
              Reload saved goals
            </button>
          )}
        </div>
      )}
      {compared !== null && (
        <section className="wg-compare" aria-label="Saved version">
          <h3>
            Saved version <span>Your draft is above.</span>
          </h3>
          <pre>{compared || 'No goals saved.'}</pre>
          <div className="wg-compare-actions">
            <button
              type="button"
              className="wg-button"
              onClick={() => {
                onText(compared);
                setCompared(null);
              }}
            >
              Use saved version
            </button>
            <button type="button" className="wg-button wg-quiet" onClick={() => setCompared(null)}>
              Keep my draft
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

const VIEW_KEY = 'agent-harness:goals-view';
function storedView(): View {
  const stored = readStored<unknown>('session', VIEW_KEY, 'all');
  return typeof stored !== 'string' || stored === 'all'
    ? { kind: 'all' }
    : { kind: 'owner', owner: stored === UNOWNED ? null : stored };
}
/** A browser that cannot store opens the panel on All goals. */
function storeView(view: View) {
  writeStored('session', VIEW_KEY, view.kind === 'all' ? 'all' : keyOf(view.owner));
}

export function GoalsPanel({
  api,
  subscribe,
  onOpenThread,
  fixedOwner,
}: {
  /** Embedded in Agent settings: no list picker, fallback to All, or writes to the navigation page’s view. */
  fixedOwner?: string;
  api: GoalsApi;
  subscribe?: (refresh: () => void) => () => void;
  /** Opens a PM's thread in BB; `split` asks for it beside the panel. Without it the PM's name is plain text. */
  onOpenThread?: (threadId: string, split: boolean) => void;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setView] = useState<View>(storedView);
  const [focusEditor, setFocusEditor] = useState(false);
  const [showEmpty, setShowEmpty] = useState(false);
  const draftKey = fixedOwner ? `${DRAFTS_KEY}:agent:${fixedOwner}` : DRAFTS_KEY;
  const [drafts, setDrafts] = useState<Drafts>(() => storedDrafts(draftKey));
  const [saving, setSaving] = useState<Readonly<Record<string, true>>>({});
  const [failures, setFailures] = useState<Readonly<Record<string, string>>>({});
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const notify = (message: string, undo?: () => void) => {
    setToast({
      message,
      undo:
        undo &&
        (() => {
          undo();
          setToast(null);
        }),
    });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), undo ? 7000 : 2600);
  };
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  useEffect(() => storeDrafts(draftKey, drafts), [draftKey, drafts]);
  useEffect(() => {
    if (!fixedOwner) storeView(chosen);
  }, [chosen, fixedOwner]);

  /** Numbers each request, so an answer that arrives after a newer one is dropped. */
  const latest = useRef(0);
  const show = (ticket: number, value: Snapshot) => {
    if (ticket === latest.current) {
      setSnapshot(value);
      setError(null);
    }
  };
  const refresh = useCallback(() => {
    const ticket = ++latest.current;
    return api.read().then(
      (value) => {
        if (ticket === latest.current) {
          setSnapshot(value);
          setError(null);
        }
      },
      (cause) => {
        if (ticket === latest.current) setError(report(cause));
      },
    );
  }, [api]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => subscribe?.(() => void refresh()), [subscribe, refresh]);

  /** An owner's draft, when its text differs from the saved list. A draft that equals the saved list counts as no draft. */
  const draftOf = (list: GoalList) => {
    const draft = drafts[keyOf(list.owner)];
    return draft && draft.text !== formatGoals(list.goals) ? draft : undefined;
  };
  const owners = snapshot ? [null, ...snapshot.pms.map((pm) => pm.id)] : [];
  const unsaved = snapshot !== null && owners.some((owner) => draftOf(listOf(snapshot, owner)));
  useEffect(() => {
    if (!unsaved) return;
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [unsaved]);

  const head = (
    <header className="wg-head">
      <h1>Goals</h1>
      <p>Only you change goals. Each PM reports a status on the goals it owns. Ask any thread for a brief.</p>
    </header>
  );
  if (!snapshot)
    return (
      <section className="wg-panel" aria-label="Goals">
        {head}
        <div className="wg-loading">
          {error ? (
            <div role="alert" className="wg-notice">
              <p>{error}</p>
              <button type="button" className="wg-button" onClick={() => void refresh()}>
                Try again
              </button>
            </div>
          ) : (
            <p className="wg-muted">Loading goals…</p>
          )}
        </div>
      </section>
    );

  const tree = pmTree(snapshot.pms);
  // A remembered list whose PM thread is gone falls back to All goals.
  const view: View = fixedOwner
    ? { kind: 'owner', owner: fixedOwner }
    : chosen.kind === 'owner' && chosen.owner !== null && !snapshot.pms.some((pm) => pm.id === chosen.owner)
      ? { kind: 'all' }
      : chosen;
  const { shown, hidden } = withGoals(tree, snapshot);
  const nameOf = (owner: string | null) =>
    owner === null ? 'Unowned' : (snapshot.pms.find((pm) => pm.id === owner)?.title ?? owner);
  const total = snapshot.lists.reduce((sum, list) => sum + list.goals.length, 0);
  const unowned = listOf(snapshot, null).goals.length;
  const owning = tree.filter(({ pm }) => listOf(snapshot, pm.id).goals.length).length;
  const hasDraft = (owner: string | null) => draftOf(listOf(snapshot, owner)) !== undefined;
  const isOpen = (owner: string | null) => view.kind === 'owner' && view.owner === owner;

  const assign = async (goal: Goal, owner: string | null) => {
    const ticket = ++latest.current;
    try {
      show(ticket, await api.assign(goal.id, owner));
      notify(`Moved to ${nameOf(owner)}.`);
    } catch (cause) {
      notify(report(cause));
    }
  };
  const edit = (list: GoalList, text: string) =>
    setDrafts((current) => {
      const key = keyOf(list.owner);
      return text === formatGoals(list.goals)
        ? without(current, key)
        : { ...current, [key]: { text, base: current[key]?.base ?? list.revision } };
    });
  const discard = (list: GoalList) => {
    const key = keyOf(list.owner);
    const draft = draftOf(list);
    if (!draft) return;
    setDrafts((current) => without(current, key));
    setFailures((current) => without(current, key));
    notify(`Discarded your changes to ${nameOf(list.owner)}.`, () =>
      setDrafts((current) => ({ ...current, [key]: draft })),
    );
  };
  const compare = (list: GoalList) => {
    const key = keyOf(list.owner);
    setDrafts((current) => (current[key] ? { ...current, [key]: { ...current[key], base: list.revision } } : current));
    setFailures((current) => without(current, key));
  };
  const save = async (list: GoalList) => {
    const key = keyOf(list.owner);
    const draft = draftOf(list);
    if (!draft || saving[key]) return;
    setSaving((current) => ({ ...current, [key]: true }));
    setFailures((current) => without(current, key));
    const ticket = ++latest.current;
    try {
      const saved = await api.save(list.owner, draft.text, draft.base);
      show(ticket, saved);
      const revision = listOf(saved, list.owner).revision;
      // Text typed while the save ran stays a draft, now based on the list that was just saved.
      setDrafts((current) =>
        !current[key] || current[key].text === draft.text
          ? without(current, key)
          : { ...current, [key]: { ...current[key], base: revision } },
      );
      notify(`Saved ${nameOf(list.owner)}. No other list changed.`);
    } catch (cause) {
      // A rejected save is usually a newer saved list; reading it offers "Reload saved goals".
      setFailures((current) => ({ ...current, [key]: report(cause) }));
      void refresh();
    } finally {
      setSaving((current) => without(current, key));
    }
  };

  const go = (next: View, focus: boolean) => {
    setView(next);
    setFocusEditor(focus);
  };
  const row = (goal: Goal, compact = false) => (
    <GoalRow key={goal.id} goal={goal} tree={tree} compact={compact} onAssign={(owner) => void assign(goal, owner)} />
  );
  const railItem = (label: string, next: View, count: number, depth = 0, warn = false) => {
    const on = next.kind === 'all' ? view.kind === 'all' : isOpen(next.owner);
    return (
      <button
        type="button"
        key={next.kind === 'all' ? 'all' : keyOf(next.owner)}
        className="wg-rail-item"
        data-on={on ? '' : undefined}
        aria-current={on ? 'true' : undefined}
        data-nested={depth ? '' : undefined}
        style={depthStyle(depth)}
        title={label}
        // A pointer click goes on to type; a keyboard press stays in the rail, so the editor's Tab key never traps it.
        onClick={(event) => go(next, event.detail > 0)}
      >
        <span className="wg-rail-name">{label}</span>
        {next.kind === 'owner' && hasDraft(next.owner) && <UnsavedDot />}
        <span className="wg-count" data-warn={warn ? '' : undefined}>
          {count || ''}
        </span>
      </button>
    );
  };

  let pane;
  if (view.kind === 'all') {
    const groups: { owner: string | null; name: string; depth: number }[] = [
      ...(unowned ? [{ owner: null, name: 'Unowned', depth: 0 }] : []),
      ...shown.map(({ pm, depth }) => ({ owner: pm.id, name: pm.title, depth })),
    ];
    pane = (
      <>
        <div className="wg-pane-head">
          <h2>All goals</h2>
          <p className="wg-muted">
            {total} goals · {owning} of {tree.length} PMs have goals · {unowned} unowned
          </p>
        </div>
        {groups.length === 0 && (
          <p className="wg-muted">
            No goals yet.{' '}
            <button type="button" className="wg-link" onClick={() => go({ kind: 'owner', owner: null }, true)}>
              Add some in Unowned
            </button>
            , then pick an owner for each.
          </p>
        )}
        {groups.map((group) => (
          <section key={keyOf(group.owner)} className="wg-group" style={depthStyle(group.depth)}>
            <h3>
              <button
                type="button"
                className="wg-group-link"
                title={`Edit the goals of ${group.name}`}
                onClick={() => go({ kind: 'owner', owner: group.owner }, true)}
              >
                {group.name}
              </button>
              {hasDraft(group.owner) && <UnsavedDot />}
            </h3>
            {listOf(snapshot, group.owner).goals.length ? (
              <ul>{listOf(snapshot, group.owner).goals.map((goal) => row(goal))}</ul>
            ) : (
              <p className="wg-muted wg-none">No goals of its own</p>
            )}
          </section>
        ))}
      </>
    );
  } else {
    const list = listOf(snapshot, view.owner);
    const key = keyOf(view.owner);
    const name = nameOf(view.owner);
    const draft = draftOf(list);
    pane = (
      <>
        <div className="wg-pane-head">
          <h2>
            {view.owner !== null && onOpenThread ? (
              <button
                type="button"
                className="wg-thread-link"
                title={`Open the ${name} thread. ⌘click opens it in a split.`}
                onClick={(event) => onOpenThread(view.owner!, event.metaKey || event.ctrlKey)}
              >
                {name}
                <span aria-hidden="true">→</span>
              </button>
            ) : (
              name
            )}
          </h2>
          {view.owner === null && <p className="wg-muted">Goals here wait for an owner.</p>}
        </div>
        <OwnerEditor
          key={key}
          name={name}
          text={draft?.text ?? formatGoals(list.goals)}
          savedText={formatGoals(list.goals)}
          dirty={draft !== undefined}
          stale={draft !== undefined && draft.base !== list.revision}
          failure={failures[key] ?? null}
          saving={saving[key] ?? false}
          focusOnMount={focusEditor}
          onText={(text) => edit(list, text)}
          onSave={() => void save(list)}
          onDiscard={() => discard(list)}
          onCompare={() => compare(list)}
        />
        {list.goals.length > 0 && (
          <section className="wg-saved">
            <h3>
              {view.owner === null ? 'Assign an owner' : 'Status and owner'}
              {draft && <span> · as last saved</span>}
            </h3>
            <ul>{list.goals.map((goal) => row(goal, true))}</ul>
          </section>
        )}
      </>
    );
  }

  if (fixedOwner)
    return (
      <section className="wg-panel" aria-label="Goals">
        {error && (
          <p role="alert" className="wg-banner">
            {error}
          </p>
        )}
        <div className="wg-pane">{listOf(snapshot, fixedOwner).goals.length || hasDraft(fixedOwner) ? pane : null}</div>
        <Toast toast={toast} />
      </section>
    );

  return (
    <section className="wg-panel" aria-label="Goals">
      {head}
      {error && (
        <p role="alert" className="wg-banner">
          {error}
        </p>
      )}
      <div className="wg-body">
        <nav className="wg-rail" aria-label="Goal lists">
          {railItem('All goals', { kind: 'all' }, total)}
          {railItem('Unowned', { kind: 'owner', owner: null }, unowned, 0, unowned > 0)}
          <div className="wg-gap" />
          {shown.map(({ pm, depth }) =>
            railItem(pm.title, { kind: 'owner', owner: pm.id }, listOf(snapshot, pm.id).goals.length, depth),
          )}
          {hidden.length > 0 && (
            <>
              <div className="wg-gap" />
              <button
                type="button"
                className="wg-rail-item wg-rail-toggle"
                aria-expanded={showEmpty}
                onClick={() => setShowEmpty((open) => !open)}
              >
                <Chevron />
                <span className="wg-rail-name">No goals ({hidden.length})</span>
              </button>
              {/* A closed group still shows the list that is open and any list with unsaved text. */}
              {hidden
                .filter(({ pm }) => showEmpty || isOpen(pm.id) || hasDraft(pm.id))
                .map(({ pm, depth }) => railItem(pm.title, { kind: 'owner', owner: pm.id }, 0, depth))}
            </>
          )}
        </nav>
        <div className="wg-pane">
          <div className="wg-pane-inner">{pane}</div>
        </div>
      </div>
      <Toast toast={toast} />
    </section>
  );
}
