import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useSdk } from '@get-bb/plugin-sdk/app';
import {
  currentMessageSeq,
  filterMessages,
  loadThreadMessages,
  messageHref,
  previewText,
  relativeTime,
  type ThreadMessages,
  type TimelineReader,
} from './messages';
import { jumpToMessage, readRenderedRows } from './transcript-dom';

export const OPEN_NAVIGATOR_EVENT = 'agent-harness:message-navigator-open';
type Target = { threadId: string; projectId: string | null };

export function requestMessageNavigator(target: Target) {
  window.dispatchEvent(new CustomEvent<Target>(OPEN_NAVIGATOR_EVENT, { detail: target }));
}

type Loaded =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: ThreadMessages; current: number | null };

/** App overlay: waits for the open request, then shows the message list. */
export function MessageNavigator() {
  const sdk = useSdk();
  const [target, setTarget] = useState<Target | null>(null);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });
  const [query, setQuery] = useState('');
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const pendingJump = useRef<string | null>(null);

  useEffect(() => {
    let active: AbortController | undefined;
    const onOpen = (event: Event) => {
      const detail: unknown = (event as CustomEvent).detail;
      if (!detail || typeof detail !== 'object' || typeof (detail as Target).threadId !== 'string') return;
      const next = detail as Target;
      active?.abort();
      const controller = new AbortController();
      active = controller;
      setTarget(next);
      setQuery('');
      setSelectedSeq(null);
      setLoaded({ status: 'loading' });
      setOpen(true);
      const readTimeline = ((args: Parameters<TimelineReader>[0]) =>
        sdk.threads.timeline(args)) as unknown as TimelineReader;
      loadThreadMessages(readTimeline, next.threadId, controller.signal).then(
        (data) => {
          if (controller.signal.aborted) return;
          const { rows, readingLine } = readRenderedRows(document, (rowId) => data.rowSeqs.has(rowId));
          const current = currentMessageSeq(data, rows, readingLine);
          setLoaded({ status: 'ready', data, current });
          setSelectedSeq(current ?? data.messages.at(-1)?.seq ?? null);
        },
        (cause: unknown) => {
          if (controller.signal.aborted) return;
          setLoaded({
            status: 'error',
            message: cause instanceof Error ? cause.message : "Could not load this thread's messages.",
          });
        },
      );
    };
    window.addEventListener(OPEN_NAVIGATOR_EVENT, onOpen);
    return () => {
      window.removeEventListener(OPEN_NAVIGATOR_EVENT, onOpen);
      active?.abort();
    };
  }, [sdk]);

  const messages = loaded.status === 'ready' ? loaded.data.messages : [];
  const positions = useMemo(() => new Map(messages.map((message, index) => [message.seq, index + 1])), [messages]);
  const visible = useMemo(() => filterMessages(messages, query), [messages, query]);
  const selectedIndex = Math.max(
    0,
    visible.findIndex((message) => message.seq === selectedSeq),
  );
  const selected = visible[selectedIndex];

  useEffect(() => {
    if (!open || !selected) return;
    listRef.current?.querySelector<HTMLElement>(`[data-seq="${selected.seq}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, selected]);

  const jump = useCallback(
    (seq: number) => {
      if (!target) return;
      pendingJump.current = messageHref(window.location.pathname, target.threadId, target.projectId, seq);
      setOpen(false);
    },
    [target],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const move = (delta: number) => {
      event.preventDefault();
      const next = visible[Math.min(visible.length - 1, Math.max(0, selectedIndex + delta))];
      if (next) setSelectedSeq(next.seq);
    };
    if (event.key === 'ArrowDown' || (event.ctrlKey && event.key === 'n')) move(1);
    else if (event.key === 'ArrowUp' || (event.ctrlKey && event.key === 'p')) move(-1);
    else if (event.key === 'PageDown') move(8);
    else if (event.key === 'PageUp') move(-8);
    else if (event.key === 'Enter' && !event.nativeEvent.isComposing && selected) {
      event.preventDefault();
      jump(selected.seq);
    }
  };

  const current = loaded.status === 'ready' ? loaded.current : null;
  const now = Date.now();
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="ah-message-nav-backdrop" />
        <Dialog.Content
          className="ah-message-nav-dialog"
          onCloseAutoFocus={() => {
            const href = pendingJump.current;
            pendingJump.current = null;
            // Jump after the dialog has returned focus, so the transcript keeps it.
            if (href) requestAnimationFrame(() => jumpToMessage(window, href));
          }}
        >
          <div className="ah-message-nav-header">
            <Dialog.Title className="ah-message-nav-title">Your messages</Dialog.Title>
            <Dialog.Description className="ah-message-nav-muted">
              {loaded.status === 'ready'
                ? current !== null
                  ? `You're at message ${positions.get(current)} of ${messages.length}`
                  : `${messages.length} sent`
                : loaded.status === 'loading'
                  ? 'Loading…'
                  : ''}
            </Dialog.Description>
          </div>
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Filter your messages…"
            aria-label="Filter your messages"
            aria-controls="ah-message-nav-list"
            aria-activedescendant={selected ? `ah-message-nav-${selected.seq}` : undefined}
            className="ah-message-nav-filter"
          />
          <div
            ref={listRef}
            id="ah-message-nav-list"
            role="listbox"
            aria-label="Your messages"
            className="ah-message-nav-list"
          >
            {loaded.status === 'error' && (
              <p role="alert" className="ah-message-nav-empty ah-message-nav-error">
                {loaded.message}
              </p>
            )}
            {loaded.status === 'ready' && visible.length === 0 && (
              <p className="ah-message-nav-empty ah-message-nav-muted">
                {messages.length === 0
                  ? 'You have not sent a message in this thread.'
                  : 'No message matches this filter.'}
              </p>
            )}
            {visible.map((message) => {
              const isSelected = message.seq === selected?.seq;
              return (
                <div
                  key={message.seq}
                  id={`ah-message-nav-${message.seq}`}
                  data-seq={message.seq}
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => jump(message.seq)}
                  className="ah-message-nav-row"
                >
                  <span className="ah-message-nav-index">{positions.get(message.seq)}</span>
                  <span className="ah-message-nav-text">{previewText(message.text)}</span>
                  <span className="ah-message-nav-meta">
                    {message.seq === current && <span className="ah-message-nav-here">You're here</span>}
                    {message.createdAt > 0 && <span>{relativeTime(message.createdAt, now)}</span>}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="ah-message-nav-footer ah-message-nav-muted">
            ↑↓ select · Enter jump to message · Esc close
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
