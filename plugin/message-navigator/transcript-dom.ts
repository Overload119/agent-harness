// The two places this plugin touches BB's page outside the SDK. Both are
// small and isolated here so they are easy to replace once BB exposes a
// public "scroll to message" or "visible message" API.
import type { RenderedRow } from './messages';

/**
 * Point BB's router at `href` (a thread URL ending in `#msg=<seq>`). BB's
 * thread page then scrolls to that message, loading older history if needed.
 * `replaceState` keeps Back/Forward history unchanged; a fresh `key` makes
 * BB treat a repeat jump to the same message as a new target.
 */
export function jumpToMessage(win: Window, href: string): void {
  const state: unknown = win.history.state;
  const next =
    state && typeof state === 'object'
      ? { ...(state as Record<string, unknown>), key: Math.random().toString(36).slice(2, 10) }
      : state;
  win.history.replaceState(next, '', href);
  win.dispatchEvent(new PopStateEvent('popstate', { state: next }));
}

function scrollParent(element: HTMLElement): HTMLElement | null {
  const view = element.ownerDocument.defaultView;
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflow = view?.getComputedStyle(node).overflowY ?? '';
    if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

/**
 * The transcript rows of one thread that BB currently renders, with their
 * top edge, plus the line (30% down the transcript viewport) that marks what
 * the person is reading. BB renders rows as `[data-timeline-row-id]`.
 */
export function readRenderedRows(
  doc: Document,
  belongsToThread: (rowId: string) => boolean,
): { rows: RenderedRow[]; readingLine: number } {
  const elements = Array.from(doc.querySelectorAll<HTMLElement>('[data-timeline-row-id]')).filter((element) =>
    belongsToThread(element.dataset.timelineRowId ?? ''),
  );
  const first = elements[0];
  if (!first) return { rows: [], readingLine: 0 };
  const scroller = scrollParent(first);
  const box = scroller?.getBoundingClientRect() ?? { top: 0, height: doc.defaultView?.innerHeight ?? 0 };
  return {
    rows: elements.map((element) => ({
      rowId: element.dataset.timelineRowId!,
      top: element.getBoundingClientRect().top,
    })),
    readingLine: box.top + box.height * 0.3,
  };
}
