const highlightId = 'agent-harness-locate-thread';

// BB's thread shortcut contract identifies mounted rows, even when a provider
// windows the list. Never click the row or scroll the document to find it.
export function locateThread(doc: Document, threadId: string) {
  const view = doc.defaultView;
  if (!view) return;
  const selector = `[data-sidebar-thread-shortcut-target][data-sidebar-thread-id="${view.CSS.escape(threadId)}"]`;
  const row = doc.querySelector<HTMLElement>(`[data-sidebar="sidebar"] [data-sidebar="content"] ${selector}`);
  const scroller = row?.closest<HTMLElement>('[data-sidebar="content"]');
  if (!row || !scroller || scroller.closest('[inert], [data-side="left"][data-state="collapsed"]')) return;

  const box = row.getBoundingClientRect();
  const viewport = scroller.getBoundingClientRect();
  if (!box.height || !box.width || !scroller.clientHeight || viewport.right <= 0) return;
  const top = viewport.top + scroller.clientTop;
  const bottom = top + scroller.clientHeight;
  // A sticky project or worktree header can cover a row inside the scroll box.
  const header = doc.elementFromPoint(box.left + box.width / 2, box.top + 1)?.closest('[data-sidebar-sticky-tier]');
  if (box.top < top || box.bottom > bottom || (header && !header.contains(row))) {
    scroller.scrollBy({ top: (box.top + box.bottom - top - bottom) / 2, behavior: 'instant' });
  }

  // No persistent styles or timers. A repeat restarts just our highlight.
  for (const animation of row.getAnimations()) {
    if (animation.id === highlightId) animation.cancel();
  }
  const reduced = view.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const highlight = {
    backgroundColor: 'color-mix(in srgb, currentColor 18%, transparent)',
    boxShadow: 'inset 0 0 0 2px currentColor',
  };
  row.animate(reduced ? [highlight, highlight] : [highlight, { ...highlight, offset: 0.45 }, {}], {
    id: highlightId,
    duration: 1100,
  });
}
