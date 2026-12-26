import { useState } from 'react';
import { experimental_Icon as Icon, useBbNavigate, type PluginSidebarThread } from '@get-bb/plugin-sdk/app';
import { orgRows, orgTree, type OrgNode, type OrgState } from './org-model';
import { MessageFlow } from './message-flow-view';
import { ThreadDrag } from '../thread-drag';

const STATE_LABELS: Record<OrgState, string> = { 'needs-you': 'Needs you', working: 'Working', idle: 'Not working' };
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The state mark of one thread: amber when it needs the user, green while it works, grey otherwise. */
export function OrgDot({ state }: { state: OrgState }) {
  return (
    <span
      className="org-dot"
      data-state={state}
      role="img"
      aria-label={STATE_LABELS[state]}
      title={STATE_LABELS[state]}
    />
  );
}

/**
 * Who reports to whom, across every thread: a thread reports to its parent
 * thread. Each row shows how many threads report to it directly, how many are
 * below it in total, and how many of those run now.
 */
export function OrgChart({
  threads,
  currentThreadId,
  openDecisions,
}: {
  threads: readonly PluginSidebarThread[];
  currentThreadId: string;
  /** Open decisions per asking thread; a row shows the count for itself and everything below. */
  openDecisions: ReadonlyMap<string, number>;
}) {
  const navigate = useBbNavigate();
  // The user's own open and close clicks; everything else follows the default below.
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [showAll, setShowAll] = useState<ReadonlySet<string>>(() => new Set());
  const tree = orgTree(threads, openDecisions);
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  // Open the path down to the thread this panel belongs to, so the user sees where they are.
  const path = new Set<string>();
  for (let id = byId.get(currentThreadId)?.parentThreadId; id && !path.has(id); id = byId.get(id)?.parentThreadId)
    path.add(id);
  // By default the top managers are open: their direct reports and each report's team size are visible at once.
  const isOpen = (node: OrgNode<PluginSidebarThread>, depth: number) =>
    toggled.get(node.thread.id) ?? (path.has(node.thread.id) || (depth === 0 && node.manager));
  const rows = orgRows(tree.roots, isOpen, showAll);
  const leadIds: string[] = [];
  const collect = (node: OrgNode<PluginSidebarThread>) => {
    if (node.direct > 0) leadIds.push(node.thread.id);
    node.children.forEach(collect);
  };
  tree.roots.forEach(collect);
  const allOpen = leadIds.length > 0 && leadIds.every((id) => toggled.get(id) === true);
  if (tree.threads === 0) return <p className="org-note">No thread has a parent or child thread yet.</p>;
  return (
    <div className="org-chart">
      <MessageFlow />
      <div className="org-summary">
        <span>
          {plural(tree.threads, 'thread', 'threads')} · {tree.leads} with reports · {tree.working} working now
        </span>
        <button
          type="button"
          className="org-link"
          onClick={() => setToggled(new Map(leadIds.map((id) => [id, !allOpen])))}
        >
          {allOpen ? 'Collapse all' : 'Expand all'}
        </button>
      </div>
      <div className="org-table" role="table" aria-label="Thread hierarchy">
        <div className="org-row org-head" role="row">
          <span role="columnheader">Thread</span>
          <span role="columnheader" className="org-num" title="Threads that report directly to this thread">
            Direct
          </span>
          <span role="columnheader" className="org-num" title="Every thread below this thread, at any depth">
            All below
          </span>
          <span role="columnheader" className="org-num" title="Threads below this thread that are running now">
            Working
          </span>
        </div>
        {rows.map((row) => {
          if (row.kind === 'more')
            return (
              <div key={`more:${row.parentId}`} className="org-row" role="row">
                <span role="cell" className="org-name" style={{ paddingLeft: row.depth * 16 + 20 }}>
                  <button
                    type="button"
                    className="org-more"
                    onClick={() => setShowAll((current) => new Set(current).add(row.parentId))}
                  >
                    Show all ({row.count})
                  </button>
                </span>
              </div>
            );
          const { node, depth, open } = row;
          const { thread } = node;
          return (
            <div
              key={thread.id}
              className="org-row"
              role="row"
              data-thread-id={thread.id}
              data-manager={node.manager ? '' : undefined}
              aria-current={thread.id === currentThreadId ? 'true' : undefined}
            >
              <span role="cell" className="org-name" style={{ paddingLeft: depth * 16 }}>
                {node.direct > 0 ? (
                  <button
                    type="button"
                    className="org-toggle"
                    aria-expanded={open}
                    aria-label={`${open ? 'Collapse' : 'Expand'} ${thread.displayTitle}`}
                    onClick={() => setToggled((current) => new Map(current).set(thread.id, !open))}
                  >
                    <Icon name="ChevronRight" className="size-3" aria-hidden="true" />
                  </button>
                ) : (
                  <span className="org-toggle" aria-hidden="true" />
                )}
                <OrgDot state={node.state} />
                <ThreadDrag threadId={thread.id}>
                  {(drag) => (
                    <button
                      type="button"
                      className="org-title"
                      title={`Open ${thread.displayTitle}`}
                      {...drag}
                      onClick={() => navigate.toThread(thread.id)}
                    >
                      {thread.displayTitle}
                    </button>
                  )}
                </ThreadDrag>
                {node.decisions > 0 && (
                  <span
                    className="org-decisions"
                    title={`${plural(node.decisions, 'open decision', 'open decisions')} here and below`}
                  >
                    {node.decisions}
                  </span>
                )}
              </span>
              {/* A thread with no reports leaves the counts empty, so the eye lands on the threads that lead others. */}
              <span role="cell" className="org-num">
                {node.direct || ''}
              </span>
              <span role="cell" className="org-num">
                {node.total || ''}
              </span>
              <span role="cell" className="org-num" data-working={node.working ? '' : undefined}>
                {node.direct ? node.working : ''}
              </span>
            </div>
          );
        })}
      </div>
      {tree.unattached > 0 && (
        <p className="org-note">
          {plural(tree.unattached, 'thread has', 'threads have')} no parent and no reports, so{' '}
          {tree.unattached === 1 ? 'it is' : 'they are'} not listed.
        </p>
      )}
    </div>
  );
}
