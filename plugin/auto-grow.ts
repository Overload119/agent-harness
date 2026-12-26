import { useLayoutEffect, useRef } from 'react';

/**
 * Makes a text box as tall as its text. The box starts at its `rows` height
 * and grows with each line; the CSS `max-height` stops the growth, and past
 * it the box scrolls. A box the user resized with its handle keeps that size
 * until it is empty again.
 */
export function useAutoGrow(value: string) {
  const box = useRef<HTMLTextAreaElement>(null);
  // The height and width this hook last left the box with.
  const set = useRef<{ height: number; width: number } | null>(null);
  const byHand = useRef(false);
  const fit = () => {
    const node = box.current;
    if (!node) return;
    if (node.value === '') byHand.current = false;
    // A height this hook did not set means the user dragged the handle.
    else if (set.current && Math.abs(node.offsetHeight - set.current.height) > 1) byHand.current = true;
    if (byHand.current) return;
    node.style.height = 'auto';
    // Zero means the box is not laid out (hidden, or a test DOM): leave its height to CSS.
    if (node.scrollHeight === 0) {
      set.current = null;
      return;
    }
    node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`;
    set.current = { height: node.offsetHeight, width: node.offsetWidth };
  };
  useLayoutEffect(fit, [value]);
  // A narrower or wider panel wraps the text differently, so fit again when the width changes.
  useLayoutEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (set.current && Math.abs(node.offsetWidth - set.current.width) > 1) fit();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return box;
}
