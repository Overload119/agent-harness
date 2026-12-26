import { useEffect, useRef, useState } from 'react';
import { experimental_copyToClipboard as copyToClipboard, experimental_Icon as Icon } from '@get-bb/plugin-sdk/app';
import { toast } from 'sonner';

/**
 * Copies a decision's ID, and nothing else, so the user can name the decision
 * in a prompt in any thread. The "Copied" word is drawn beside the button
 * without taking space, so the card never changes size.
 */
export function CopyDecisionId({
  id,
  inline = false,
}: {
  id: string;
  /** Sits in a row of text instead of the card's top right corner. */ inline?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const copy = async () => {
    const done = await copyToClipboard({ text: id }).catch(() => false);
    if (!done) {
      toast.error(`Could not copy. The decision ID is ${id}.`);
      return;
    }
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };
  return (
    <button
      type="button"
      className="decision-copy"
      data-inline={inline ? '' : undefined}
      data-copied={copied ? '' : undefined}
      title={copied ? `Copied ${id}` : 'Copy decision ID'}
      aria-label={`Copy decision ID ${id}`}
      onClick={() => void copy()}
    >
      <Icon name={copied ? 'Check' : 'Copy'} className="size-3.5" aria-hidden="true" />
      {copied && (
        <span className="decision-copy-state" role="status">
          Copied
        </span>
      )}
    </button>
  );
}
