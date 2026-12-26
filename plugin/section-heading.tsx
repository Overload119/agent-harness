import { useState, type ReactNode } from 'react';
import { experimental_Icon as Icon } from '@get-bb/plugin-sdk/app';
import { readStored, writeStored } from './browser-store';

/**
 * Whether a section of the Side chats tab is open. There is one preference per
 * section for every thread: closing it in one thread closes it in all.
 */
export function useSectionOpen(key: string) {
  const [open, setOpen] = useState(() => readStored<boolean>('local', key, true) !== false);
  const toggle = () => {
    writeStored('local', key, !open);
    setOpen(!open);
  };
  return [open, toggle] as const;
}

/**
 * The heading row of a section in the Side chats tab: a caret that closes and
 * opens the section, its name, an optional count, and one small button at the
 * right.
 */
export function SectionHeading({
  title,
  count,
  open,
  onToggle,
  action,
}: {
  title: string;
  count?: ReactNode;
  open: boolean;
  onToggle: () => void;
  action: ReactNode;
}) {
  return (
    <div className="questions-toolbar">
      <button type="button" className="questions-section-heading" aria-expanded={open} onClick={onToggle}>
        <Icon name="ChevronRight" className="size-3" aria-hidden="true" />
        <span>{title}</span>
        {count && <span className="questions-section-count">{count}</span>}
      </button>
      {action}
    </div>
  );
}
