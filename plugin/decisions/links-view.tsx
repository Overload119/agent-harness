import { useEffect, useRef } from 'react';
import { useBbContext, useBbNavigate, useRpc, useSidebarSplitLayout } from '@get-bb/plugin-sdk/app';
import { toast } from 'sonner';
import { requestDecisionsTab } from './focus';
import { decisionAt, findDecisionIds, HIGHLIGHT_NAME, TIMELINE_ROW, type DecisionMatch } from './links';
import type { decisionsContract } from './contract';
import { useDecisions, useDecisionsTabOpener } from './decisions-view';

const HOVER_ATTRIBUTE = 'data-decision-link-hover';

function rangeOf(match: DecisionMatch) {
  const range = match.node.ownerDocument.createRange();
  range.setStart(match.node, match.start);
  range.setEnd(match.node, match.end);
  return range;
}
/** Where a match is drawn now. A node that left the page, or changed, has no boxes. */
function rectsOf(match: DecisionMatch) {
  if (!match.node.isConnected || (match.node.nodeValue ?? '').slice(match.start, match.end) !== match.id) return [];
  try {
    return Array.from(rangeOf(match).getClientRects());
  } catch {
    return [];
  }
}

/**
 * Makes every decision ID in the chat a link to that decision. Renders
 * nothing. A click opens the Decisions tab of the thread the message is in,
 * focused on the decision; the tab picks the right list (Decisions, Product
 * Review, or the Decided log) and scope by itself.
 */
export function DecisionLinks() {
  const { threadId } = useBbContext();
  const layout = useSidebarSplitLayout();
  const navigate = useBbNavigate();
  const rpc = useRpc<typeof decisionsContract>();
  const decisions = useDecisions();
  // Opens the tab when the thread on screen is the one asked for; another pane's thread opens its own.
  useDecisionsTabOpener(threadId);
  // The listeners are installed once; they read the latest values from here.
  const live = useRef({ threadId, layout, navigate, rpc, known: decisions.data });
  live.current = { threadId, layout, navigate, rpc, known: decisions.data };

  useEffect(() => {
    let matches: DecisionMatch[] = [];
    let scanTimer: ReturnType<typeof setTimeout> | null = null;
    let hoverFrame = 0;
    // The registry is a map from a name to the ranges drawn under it.
    const highlights =
      typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined'
        ? (CSS.highlights as unknown as Map<string, Highlight>)
        : null;
    const scan = () => {
      scanTimer = null;
      matches = findDecisionIds(Array.from(document.querySelectorAll(TIMELINE_ROW)));
      if (!highlights) return;
      if (matches.length) highlights.set(HIGHLIGHT_NAME, new Highlight(...matches.map(rangeOf)));
      else highlights.delete(HIGHLIGHT_NAME);
    };
    // A reply that is still being written changes many times a second; one scan a moment later covers them all.
    const schedule = () => {
      if (scanTimer === null) scanTimer = setTimeout(scan, 200);
    };
    scan();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    const open = async (id: string, from: Element | null) => {
      const { known, rpc: client, layout: split, threadId: current, navigate: go } = live.current;
      let decision = known?.find((item) => item.id === id);
      try {
        // An old decided item is not in the loaded list; read it by its ID before saying it is gone.
        if (!decision) [decision] = await client.call('decisions', { id, status: 'all' });
      } catch (cause) {
        toast.error(`Could not look up ${id}. ${cause instanceof Error ? cause.message : String(cause)}`);
        return;
      }
      if (!decision) {
        toast.error(`Decision ${id} was not found. It may have been withdrawn.`);
        return;
      }
      // Open the tab beside the message that was clicked: its split pane's thread, or the thread on screen.
      const paneId = from?.closest('[data-split-pane-id]')?.getAttribute('data-split-pane-id');
      const here = (paneId ? split?.panes.find((pane) => pane.paneId === paneId)?.threadId : null) ?? current;
      if (!here) go.toThread(decision.threadId);
      requestDecisionsTab(here ?? decision.threadId, id);
    };
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !matches.length)
        return;
      // Dragging across an ID selects text; that is not a click on it.
      if (window.getSelection()?.isCollapsed === false) return;
      const hit = decisionAt(matches, event.clientX, event.clientY, rectsOf);
      if (!hit) return;
      event.preventDefault();
      event.stopPropagation();
      void open(hit.id, event.target instanceof Element ? event.target : null);
    };
    // A highlight cannot carry a cursor, so the pointer is set on the page while it is over an ID.
    const onMove = (event: MouseEvent) => {
      if (hoverFrame) return;
      const { clientX, clientY } = event;
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = 0;
        document.documentElement.toggleAttribute(
          HOVER_ATTRIBUTE,
          matches.length > 0 && decisionAt(matches, clientX, clientY, rectsOf) !== null,
        );
      });
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('mousemove', onMove, { passive: true });
    return () => {
      observer.disconnect();
      if (scanTimer !== null) clearTimeout(scanTimer);
      if (hoverFrame) cancelAnimationFrame(hoverFrame);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('mousemove', onMove);
      document.documentElement.removeAttribute(HOVER_ATTRIBUTE);
      highlights?.delete(HIGHLIGHT_NAME);
    };
  }, []);
  return null;
}
