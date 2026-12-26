import type { PluginSidebarThread } from '@get-bb/plugin-sdk/app';
import { attentionReason, isPmTitle, isWorking } from '../threads-model';

type OrgThread = Pick<
  PluginSidebarThread,
  | 'id'
  | 'parentThreadId'
  | 'displayTitle'
  | 'isHidden'
  | 'isArchived'
  | 'hasPendingInteraction'
  | 'queuedWork'
  | 'isUnread'
  | 'status'
  | 'runtimeStatus'
  | 'latestAttentionAt'
  | 'updatedAt'
>;
export type OrgState = 'needs-you' | 'working' | 'idle';

/** One thread in the hierarchy, with counts for the threads that report to it. */
export interface OrgNode<T extends OrgThread> {
  thread: T;
  /** Titled `PM: …`, `PM Lead: …` or `Chief of Staff: …`. */
  manager: boolean;
  state: OrgState;
  children: OrgNode<T>[];
  /** Threads that report directly to this one. */
  direct: number;
  /** Every thread below this one, at any depth. */
  total: number;
  /** Threads below this one that are running now. */
  working: number;
  /** Open decisions asked by this thread or any thread below it. */
  decisions: number;
}

/**
 * The reporting tree across every thread: a thread reports to its parent
 * thread. Hidden threads (side chats) and archived threads are left out, and a
 * thread whose parent is left out starts its own tree. Only trees with a
 * manager at the top or at least one report are returned; a lone thread with
 * no parent and no children is not part of the hierarchy.
 */
export function orgTree<T extends OrgThread>(
  threads: readonly T[],
  openDecisions: ReadonlyMap<string, number> = new Map(),
) {
  const { visible, top } = forest(threads, openDecisions);
  const roots = top.filter((node) => node.manager || node.direct > 0);
  const all: OrgNode<T>[] = [];
  const collect = (node: OrgNode<T>) => {
    all.push(node);
    node.children.forEach(collect);
  };
  roots.forEach(collect);
  return {
    roots,
    /** Every thread in the returned trees. */
    threads: all.length,
    /** Threads that have at least one report. */
    leads: all.filter((node) => node.direct > 0).length,
    working: all.filter((node) => node.state === 'working').length,
    /** Visible threads left out: no parent, no reports, and not a manager. */
    unattached: visible.length - all.length,
  };
}

/**
 * The part of the reporting tree below one thread: its children, their
 * children, and so on, as one node whose own row the caller leaves out. It is
 * cut from the same trees as `orgTree`, so hidden and archived threads are left
 * out and every state and count is the same. Returns null when no thread is
 * below. A thread that is itself hidden or archived is not in any tree; the
 * visible threads it started are the tops of their own trees and are returned
 * as its children.
 */
export function orgBelow<T extends OrgThread>(
  threads: readonly T[],
  threadId: string,
  openDecisions: ReadonlyMap<string, number> = new Map(),
): OrgNode<T> | null {
  const { top } = forest(threads, openDecisions);
  const find = (nodes: readonly OrgNode<T>[]): OrgNode<T> | undefined => {
    for (const node of nodes) {
      const found = node.thread.id === threadId ? node : find(node.children);
      if (found) return found;
    }
  };
  const node = find(top);
  if (node) return node.direct > 0 ? node : null;
  const thread = threads.find((item) => item.id === threadId);
  const children = top.filter((item) => item.thread.parentThreadId === threadId);
  if (!thread || !children.length) return null;
  return {
    thread,
    manager: isPmTitle(thread.displayTitle),
    state: 'idle',
    children,
    direct: children.length,
    total: children.reduce((sum, child) => sum + 1 + child.total, 0),
    working: children.reduce((sum, child) => sum + Number(child.state === 'working') + child.working, 0),
    decisions: children.reduce((sum, child) => sum + child.decisions, 0),
  };
}

/** Every reporting tree, before `orgTree` drops the lone threads. The one place that decides who is in a tree, in what order, and in what state. */
function forest<T extends OrgThread>(threads: readonly T[], openDecisions: ReadonlyMap<string, number>) {
  const visible = threads.filter((thread) => !thread.isHidden && !thread.isArchived);
  const byId = new Map(visible.map((thread) => [thread.id, thread]));
  const childrenOf = new Map<string, T[]>();
  for (const thread of visible) {
    if (!thread.parentThreadId || !byId.has(thread.parentThreadId)) continue;
    childrenOf.set(thread.parentThreadId, [...(childrenOf.get(thread.parentThreadId) ?? []), thread]);
  }
  const state = (thread: T): OrgState =>
    (attentionReason(thread)?.priority ?? 9) <= 1 ? 'needs-you' : isWorking(thread) ? 'working' : 'idle';
  const placed = new Set<string>();
  const build = (thread: T): OrgNode<T> => {
    placed.add(thread.id);
    // A thread already placed is a cyclic parent link; it is listed once.
    const children = (childrenOf.get(thread.id) ?? []).filter((child) => !placed.has(child.id)).map(build);
    // Managers first, then the largest teams, so the structure reads top-down.
    children.sort(
      (a, b) =>
        Number(b.manager) - Number(a.manager) ||
        b.total - a.total ||
        a.thread.displayTitle.localeCompare(b.thread.displayTitle) ||
        a.thread.id.localeCompare(b.thread.id),
    );
    return {
      thread,
      manager: isPmTitle(thread.displayTitle),
      state: state(thread),
      children,
      direct: children.length,
      total: children.reduce((sum, child) => sum + 1 + child.total, 0),
      working: children.reduce((sum, child) => sum + Number(child.state === 'working') + child.working, 0),
      decisions: (openDecisions.get(thread.id) ?? 0) + children.reduce((sum, child) => sum + child.decisions, 0),
    };
  };
  const top = visible
    .filter((thread) => !thread.parentThreadId || !byId.has(thread.parentThreadId))
    .map(build)
    .sort(
      (a, b) =>
        Number(b.manager) - Number(a.manager) ||
        b.total - a.total ||
        a.thread.displayTitle.localeCompare(b.thread.displayTitle) ||
        a.thread.id.localeCompare(b.thread.id),
    );
  return { visible, top };
}

/** Rows to draw: each node, then its children when it is open. A long team shows `cap` reports until the user asks for all. */
export function orgRows<T extends OrgThread>(
  roots: readonly OrgNode<T>[],
  isOpen: (node: OrgNode<T>, depth: number) => boolean,
  showAll: ReadonlySet<string>,
  cap = 8,
) {
  const rows: (
    | { kind: 'node'; node: OrgNode<T>; depth: number; open: boolean }
    | { kind: 'more'; parentId: string; depth: number; count: number }
  )[] = [];
  const visit = (node: OrgNode<T>, depth: number) => {
    const open = node.direct > 0 && isOpen(node, depth);
    rows.push({ kind: 'node', node, depth, open });
    if (!open) return;
    // Hiding a single row behind a button saves nothing, so the cap applies only when two or more would be hidden.
    const limit = showAll.has(node.thread.id) || node.children.length <= cap + 1 ? node.children.length : cap;
    node.children.slice(0, limit).forEach((child) => visit(child, depth + 1));
    if (limit < node.children.length)
      rows.push({ kind: 'more', parentId: node.thread.id, depth: depth + 1, count: node.children.length });
  };
  roots.forEach((root) => visit(root, 0));
  return rows;
}

/** Up to this many threads below, the whole tree starts open in the Side chats tab. */
export const BELOW_OPEN_LIMIT = 12;

/**
 * Rows for the threads below one thread: `orgRows` for its node, without the
 * node's own row, so the same cap and "Show all" apply. A small tree starts
 * fully open. A larger one starts with only the direct children, which is what
 * the Hierarchy view shows for an open manager.
 */
export function orgBelowRows<T extends OrgThread>(
  node: OrgNode<T>,
  toggled: ReadonlyMap<string, boolean>,
  showAll: ReadonlySet<string>,
) {
  const small = node.total <= BELOW_OPEN_LIMIT;
  return orgRows([node], (item, depth) => depth === 0 || (toggled.get(item.thread.id) ?? small), showAll)
    .slice(1)
    .map((row) => ({ ...row, depth: row.depth - 1 }));
}
