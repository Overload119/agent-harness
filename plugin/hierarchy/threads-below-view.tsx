import { useRef, useState } from 'react';
import { experimental_Icon as Icon, useBbNavigate, type PluginSidebarThread } from '@get-bb/plugin-sdk/app';
import * as Tooltip from '@radix-ui/react-tooltip';
import { orgBelow, orgBelowRows } from './org-model';
import { OrgDot } from './org-view';
import { requestNewChildThread } from '../new-child-thread';
import { ThreadDrag } from '../thread-drag';
import { SectionHeading, useSectionOpen } from '../section-heading';

const OPEN_KEY = 'agent-harness:threads-below-open';

/**
 * Opens the New Child Thread dialog (the one ⌘ Shift Enter opens) with `threadId` as the parent.
 * It is styled with the side chat rows' icon button class and inline styles only, so it needs no stylesheet change.
 */
function NewChildButton({
  threadId,
  title,
  shown,
  onRequest,
}: {
  threadId: string;
  title: string;
  shown: boolean;
  onRequest?: () => void;
}) {
  const label = `New child thread of ${title}`;
  // A hidden button keeps its place, so the row does not move when it appears, and stays reachable with Tab.
  return (
    <button
      type="button"
      className="questions-actions"
      data-new-child={threadId}
      aria-label={label}
      title={label}
      style={{ opacity: shown ? 1 : 0 }}
      onClick={() => {
        onRequest?.();
        requestNewChildThread(threadId);
      }}
    >
      <Icon name="Plus" className="size-4" aria-hidden="true" />
    </button>
  );
}

/**
 * The "Child threads" section of the Side chats tab: the threads below one
 * thread (its children, their children, and so on) as an indented list. A row
 * opens its thread. The only thing
 * the section can change is to start a child thread: the + on the heading
 * starts one under the thread the tab belongs to, and the + on a row starts
 * one under that row's thread. The tree, the states and the caps come from
 * `org-model.ts`, so they match the Hierarchy view. Draws nothing when no
 * thread is below.
 */
export function ThreadsBelow({ threads, threadId }: { threads: readonly PluginSidebarThread[]; threadId: string }) {
  const navigate = useBbNavigate();
  const [sectionOpen, toggleSection] = useSectionOpen(OPEN_KEY);
  // The user's own open and close clicks; everything else follows the default in `orgBelowRows`.
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [showAll, setShowAll] = useState<ReadonlySet<string>>(() => new Set());
  // The full title is shown only for a row whose title is cut off, and one at a time.
  const [tip, setTip] = useState<string | null>(null);
  const list = useRef<HTMLElement>(null);
  const isCut = (id: string) => {
    const title = list.current?.querySelector(`[data-thread-id="${id}"] .threads-below-title`);
    return !!title && title.scrollWidth > title.clientWidth;
  };
  // The row under the pointer and the row that holds keyboard focus show their + button.
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const below = orgBelow(threads, threadId);
  if (!below) return null;
  return (
    <section className="threads-below" aria-label="Child threads of this thread">
      <SectionHeading
        title="Child threads"
        count={
          <>
            {below.total}
            {below.working > 0 && ` · ${below.working} working`}
          </>
        }
        open={sectionOpen}
        onToggle={toggleSection}
        action={<NewChildButton threadId={threadId} title={below.thread.displayTitle} shown />}
      />
      {/* The tooltip closes as soon as the pointer leaves its row, so it never holds the pointer over the rows next to it. */}
      {sectionOpen && (
        <Tooltip.Provider delayDuration={300} disableHoverableContent>
          <nav ref={list} className="threads-below-list" aria-label="Child threads of this thread">
            {orgBelowRows(below, toggled, showAll).map((row) => {
              if (row.kind === 'more')
                return (
                  <div
                    key={`more:${row.parentId}`}
                    className="threads-below-row"
                    style={{ paddingLeft: row.depth * 14 + 30 }}
                  >
                    <button
                      type="button"
                      className="threads-below-more"
                      onClick={() => setShowAll((current) => new Set(current).add(row.parentId))}
                    >
                      Show all ({row.count})
                    </button>
                  </div>
                );
              const { node, depth, open } = row;
              const { thread } = node;
              return (
                <div
                  key={thread.id}
                  className="threads-below-row"
                  data-thread-id={thread.id}
                  data-manager={node.manager ? '' : undefined}
                  style={{ paddingLeft: depth * 14 + 8 }}
                  onMouseEnter={() => setHovered(thread.id)}
                  onMouseLeave={() => setHovered((current) => (current === thread.id ? null : current))}
                  onFocus={() => setFocused(thread.id)}
                  onBlur={() => setFocused((current) => (current === thread.id ? null : current))}
                >
                  {node.direct > 0 ? (
                    <button
                      type="button"
                      className="threads-below-toggle"
                      aria-expanded={open}
                      aria-label={`${open ? 'Collapse' : 'Expand'} ${thread.displayTitle}`}
                      onClick={() => setToggled((current) => new Map(current).set(thread.id, !open))}
                    >
                      <Icon name="ChevronRight" className="size-3" aria-hidden="true" />
                    </button>
                  ) : (
                    <span className="threads-below-toggle" aria-hidden="true" />
                  )}
                  <Tooltip.Root
                    open={tip === thread.id}
                    onOpenChange={(open) => setTip(open && isCut(thread.id) ? thread.id : null)}
                  >
                    <ThreadDrag threadId={thread.id}>
                      {(drag) => (
                        <Tooltip.Trigger asChild>
                          <button
                            type="button"
                            className="threads-below-open"
                            {...drag}
                            onClick={() => navigate.toThread(thread.id)}
                          >
                            <OrgDot state={node.state} />
                            <span className="threads-below-title">{thread.displayTitle}</span>
                            {node.total > 0 && (
                              <span className="threads-below-size" aria-label={`${node.total} child threads`}>
                                {node.total}
                              </span>
                            )}
                          </button>
                        </Tooltip.Trigger>
                      )}
                    </ThreadDrag>
                    <Tooltip.Portal>
                      {/* To the left of the whole panel, over the conversation, so it covers neither the rows below nor this row's chevron.
                    The offset is the row's indent (depth * 14 + 8), the chevron (20), the gap (2), and 6 of space. */}
                      <Tooltip.Content
                        className="questions-tooltip"
                        side="left"
                        align="start"
                        sideOffset={depth * 14 + 36}
                        collisionPadding={12}
                      >
                        {thread.displayTitle}
                      </Tooltip.Content>
                    </Tooltip.Portal>
                  </Tooltip.Root>
                  {/* A separate control after the row's own button, so a click on it never opens the row's thread.
                The row is opened too, so the new child is in view when it appears. */}
                  <NewChildButton
                    threadId={thread.id}
                    title={thread.displayTitle}
                    shown={hovered === thread.id || focused === thread.id}
                    onRequest={() => setToggled((current) => new Map(current).set(thread.id, true))}
                  />
                </div>
              );
            })}
          </nav>
        </Tooltip.Provider>
      )}
    </section>
  );
}
