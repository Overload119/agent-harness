/**
 * Decision IDs in chat, made clickable without touching the chat's DOM.
 *
 * An agent writes a bare ID such as dec_9f33ede9 in running text, a table
 * cell, or inline code. BB has no hook for linking text inside a message, and
 * wrapping the text in a new element would break the nodes React owns. So the
 * text is left alone: each ID is marked as a Range, drawn as a link with the
 * CSS Custom Highlight API, and a click is matched to an ID by its position.
 */
export const DECISION_ID = /\bdec_[0-9a-f]{8}\b/g;
/** One rendered chat row. Only these are searched, so the composer and the rest of the app are never matched. */
export const TIMELINE_ROW = '[data-timeline-row-id]';
export const HIGHLIGHT_NAME = 'bb-decision-id';

export type DecisionMatch = { id: string; node: Text; start: number; end: number };

/** Every decision ID in the text of the given chat rows, in document order. Text being edited is skipped. */
export function findDecisionIds(rows: Iterable<Element>): DecisionMatch[] {
  const matches: DecisionMatch[] = [];
  for (const row of rows) {
    // Most rows name no decision; skip them without walking their nodes.
    if (!row.textContent?.includes('dec_')) continue;
    const walker = row.ownerDocument.createTreeWalker(row, 4 /* NodeFilter.SHOW_TEXT */);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const text = node.nodeValue ?? '';
      if (
        !text.includes('dec_') ||
        node.parentElement?.closest('[contenteditable], textarea, input, [data-bb-plugin-root]')
      )
        continue;
      for (const match of text.matchAll(DECISION_ID))
        matches.push({ id: match[0], node, start: match.index, end: match.index + match[0].length });
    }
  }
  return matches;
}

/** The match drawn at a point on screen, or null. `rects` gives where a match is drawn; a wrapped ID has one box per line. */
export function decisionAt<M>(
  matches: readonly M[],
  x: number,
  y: number,
  rects: (match: M) => Iterable<{ left: number; right: number; top: number; bottom: number }>,
): M | null {
  for (const match of matches) {
    for (const rect of rects(match)) {
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return match;
    }
  }
  return null;
}
