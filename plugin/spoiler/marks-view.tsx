import { useEffect, useRef, useState } from 'react';
import { useRpc, type PluginMessageDirectiveProps } from '@get-bb/plugin-sdk/app';
import type { rpcContract } from '../../server';
import type { ReplyState } from './reply';
import { lockRound, marksFromReply, openRound, replyText, roundNumber, setMark, useRound, type Mark } from './marks';

const FOCUS_RING =
  'outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';
const CHOICE = 'cursor-pointer rounded-md border px-2 py-0.5 text-xs disabled:cursor-default';

// The server's reply methods send the marks once and keep what was sent, so a
// reload of the window or of the plugin still shows the result and a second
// click sends nothing.
type Load = { status: 'loading' } | { status: 'ready'; reply: ReplyState } | { status: 'unavailable'; message: string };

const failure = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/**
 * "Got it" and "Missed" under one opened answer. It shows only in a message
 * that has a `::spoiler-marks` line, and only after the block was opened.
 */
export function AnswerMark({ messageId, index }: { messageId: string; index: number }) {
  const round = useRound(messageId);
  if (round.status === 'unknown') return null;
  const mark = round.marks.get(index);
  if (round.status === 'locked') {
    return (
      <p className="mt-3 text-xs text-muted-foreground" data-spoiler-mark={mark ?? 'none'}>
        {mark === 'got' ? 'Marked: Got it' : mark === 'missed' ? 'Marked: Missed' : 'Not marked'}
      </p>
    );
  }
  const choice = (value: Mark, label: string) => (
    <button
      type="button"
      aria-pressed={mark === value}
      onClick={() => setMark(messageId, index, mark === value ? null : value)}
      className={`${CHOICE} ${FOCUS_RING} ${
        mark === value
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border bg-secondary text-secondary-foreground hover:bg-accent'
      }`}
    >
      {label}
    </button>
  );
  return (
    <div
      className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
      data-spoiler-mark={mark ?? 'none'}
    >
      <span>Your prediction:</span>
      {choice('got', 'Got it')}
      {choice('missed', 'Missed')}
    </div>
  );
}

/** The mark of a closed block, beside its "Show answer" label. */
export function MarkTag({ messageId, index }: { messageId: string; index: number }) {
  const mark = useRound(messageId).marks.get(index);
  if (!mark) return null;
  return <span className="ml-auto text-xs">{mark === 'got' ? 'Got it' : 'Missed'}</span>;
}

/**
 * `::spoiler-marks{round="2"}`: one line at the end of a message whose
 * spoiler blocks are the answers of a round. It turns on the marks of those
 * blocks and sends them all as one reply in the thread, once.
 */
export function SpoilerMarks({ attributes, message }: PluginMessageDirectiveProps) {
  const rpc = useRpc<typeof rpcContract>();
  const round = useRound(message.id);
  const number = roundNumber(attributes.round);
  const selection = { threadId: message.threadId, messageId: message.id };
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);

  const apply = (reply: ReplyState) => {
    setLoad({ status: 'ready', reply });
    if (reply.text !== null) lockRound(message.id, marksFromReply(reply.text));
    else if (reply.answered) lockRound(message.id);
    else openRound(message.id);
  };
  const read = () => rpc.call('threadReplyState', selection);

  useEffect(() => {
    let current = true;
    setLoad({ status: 'loading' });
    read().then(
      (reply) => {
        if (current) apply(reply);
      },
      (cause: unknown) => {
        if (current) setLoad({ status: 'unavailable', message: failure(cause) });
      },
    );
    return () => {
      current = false;
    };
  }, [message.threadId, message.id]);

  const marked = round.marks.size;
  const text = replyText(number, round.count, round.marks);

  async function send() {
    if (sending.current || marked === 0 || round.status !== 'open') return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      apply(await rpc.call('sendThreadReply', { ...selection, text }));
    } catch (cause) {
      setError(failure(cause));
      // Read what the server holds before any retry: the reply may have
      // gone out, or the user may have answered in chat.
      try {
        apply(await read());
      } catch {
        /* Keep the error; the marks stay as they are. */
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (round.count === 0) return null;
  const box = 'my-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm';
  if (load.status === 'loading') {
    return (
      <p role="status" className={`${box} text-muted-foreground`} data-spoiler-marks="loading">
        Loading the marks…
      </p>
    );
  }
  if (load.status === 'unavailable') {
    return (
      <p role="alert" className={`${box} text-muted-foreground`} data-spoiler-marks="unavailable">
        The marks cannot be sent from here. Reply in chat instead. ({load.message})
      </p>
    );
  }
  const { reply } = load;
  if (reply.text !== null) {
    return (
      <div className={box} data-spoiler-marks="sent">
        <p className="text-muted-foreground">
          {reply.delivery === 'queued'
            ? 'Sent. It waits behind the running turn.'
            : reply.delivery === 'attempted'
              ? 'The send was started, and BB did not confirm it. Check the chat before you reply again.'
              : 'Sent.'}
        </p>
        <p className="mt-1 [overflow-wrap:anywhere]">{reply.text}</p>
      </div>
    );
  }
  if (reply.answered) {
    return (
      <p className={`${box} text-muted-foreground`} data-spoiler-marks="answered">
        This round was answered in chat. The marks are off.
      </p>
    );
  }
  return (
    <div className={box} data-spoiler-marks="open">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-muted-foreground">
          {marked === 0 ? 'Open an answer, then mark it Got it or Missed.' : `${marked} of ${round.count} marked.`}
        </span>
        <button
          type="button"
          disabled={busy || marked === 0}
          onClick={() => void send()}
          className={`ml-auto cursor-pointer rounded-md border border-border bg-primary px-3 py-1 text-primary-foreground disabled:cursor-default disabled:opacity-50 ${FOCUS_RING}`}
        >
          {busy ? 'Sending…' : 'Send'}
        </button>
      </div>
      {marked > 0 ? <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">Sends: {text}</p> : null}
      {error ? (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
