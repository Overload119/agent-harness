import { useMemo, type PointerEvent, type ReactNode } from 'react';
import { experimental_useSidebarThreadSplit as useSidebarThreadSplit } from '@get-bb/plugin-sdk/app';

export type ThreadDragProps = { onPointerDown?: (event: PointerEvent<HTMLElement>) => void };

// bb's own name for its left sidebar. bb starts a drag from there only once the pointer leaves it.
const BB_SIDEBAR = '[data-sidebar="sidebar"]';
// The element bb mounts a plugin view in. Its parent is the area the view fills: for a tab, the right panel.
const BB_PLUGIN_ROOT = '[data-bb-plugin-root]';

/**
 * Hands a press on a thread row to bb's split drag (`start`, from
 * `experimental_useSidebarThreadSplit`).
 *
 * A row in bb's left sidebar passes the press on as it is. For any other row
 * bb would wait for the pointer to pass the right edge of the row itself, so a
 * row in the right panel, dragged left onto the conversation, would never
 * start. Such a row gets the same rule as the sidebar instead: the drag starts
 * once the pointer leaves the area its view is drawn in. Until then nothing is
 * dragged, so moving inside the panel and letting go there does nothing. bb
 * then gets the press with a `currentTarget` that is not in the page: its
 * right edge is at 0, so bb takes over at once. bb reads only the button, the
 * position and `currentTarget` from the press.
 */
export function startThreadDrag(event: PointerEvent<HTMLElement>, start: (event: PointerEvent<HTMLElement>) => void) {
  const row = event.currentTarget;
  if (event.button !== 0 || row.closest(BB_SIDEBAR)) return start(event);
  const area = row.closest(BB_PLUGIN_ROOT)?.parentElement ?? row;
  const press: PointerEvent<HTMLElement> = Object.create(event, {
    currentTarget: { value: document.createElement('div') },
  });
  const move = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
    const { left, right, top, bottom } = area.getBoundingClientRect();
    if (clientX >= left && clientX <= right && clientY >= top && clientY <= bottom) return;
    stop();
    start(press);
  };
  const stop = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', stop, true);
    window.removeEventListener('pointercancel', stop, true);
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', stop, true);
  window.addEventListener('pointercancel', stop, true);
}

/**
 * Makes a row that stands for a thread draggable onto the main area, like a
 * row of bb's own thread list: a drop on an edge of a pane opens the thread in
 * a new split pane, a drop on the middle replaces that pane, and a drop on a
 * composer mentions the thread. bb owns the drag, the drop marks and every
 * drop rule; this only hands it the press (see `startThreadDrag`). Nothing
 * moves, and a plain click still reaches the row.
 *
 * Spread the result onto the row's own button or link. Call it once per row;
 * `ThreadDrag` does that for a row drawn inside a list's `map`. The result is
 * empty where bb has no split panes (a narrow window, splits turned off, a
 * thread bb does not know), so spreading it is always safe.
 */
export function useThreadDrag(threadId: string): ThreadDragProps {
  const start = useSidebarThreadSplit(threadId).splitProps.onPointerDown;
  return useMemo(() => (start ? { onPointerDown: (event) => startThreadDrag(event, start) } : {}), [start]);
}

/** `useThreadDrag` for one row of a list: `<ThreadDrag threadId={id}>{drag => <button {...drag} />}</ThreadDrag>`. */
export function ThreadDrag({
  threadId,
  children,
}: {
  threadId: string;
  children: (drag: ThreadDragProps) => ReactNode;
}) {
  return children(useThreadDrag(threadId));
}
