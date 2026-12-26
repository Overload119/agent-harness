import { createHash } from 'node:crypto';
import type { BbPluginApi } from '@get-bb/plugin-sdk';
import { z } from 'zod';

// A reply is text that the user sends back to the thread that holds one
// assistant message, composed in the window at send time (the marks of a
// round of questions). It is sent at most once per message.
const delivery = z.enum(['sent', 'queued', 'attempted']);
export const replySelection = z.object({ threadId: z.string().min(1), messageId: z.string().min(1).max(300) }).strict();
export const replyInput = replySelection
  .extend({
    text: z
      .string()
      .max(4000)
      .refine((text) => text.trim().length > 0, 'Reply is empty'),
  })
  .strict();
export const replyState = z
  .object({
    /** The text that was sent, or null when nothing was sent from this message. */
    text: z.string().nullable(),
    delivery: delivery.nullable(),
    /** True when a user message already follows the message in chat, so a reply from it would be a second one. */
    answered: z.boolean(),
  })
  .strict();
export const pageInput = z.object({ threadId: z.string().min(1), file: z.string().min(1).max(500) }).strict();
export const pageOutput = z.object({ html: z.string(), sha256: z.string() }).strict();

export const spoilerMethods = {
  threadStoragePage: {
    experimental_description:
      "Read one HTML page from a thread's storage for an opened spoiler block. The path is relative to thread storage and must end in .html.",
    input: pageInput,
    output: pageOutput,
  },
  threadReplyState: {
    experimental_description:
      'Read whether the marks of one assistant message were sent, or the user already replied in chat.',
    input: replySelection,
    output: replyState,
  },
  sendThreadReply: {
    experimental_description: 'Send the marks of one assistant message to its thread as a user message, once.',
    input: replyInput,
    output: replyState,
  },
};

/** Hard stop so a corrupt cursor cannot loop forever. */
const MAX_TIMELINE_PAGES = 200;
type TimelineRow = {
  id?: unknown;
  kind?: unknown;
  role?: unknown;
  initiator?: unknown;
  childRows?: unknown;
  children?: unknown;
};
type TimelinePage = {
  rows: readonly unknown[];
  timelinePage?: { olderCursor: { anchorId: string; anchorSeq: number } | null };
};

/** The conversation rows of a timeline page, nested rows included, in document order. */
function conversationRows(rows: readonly unknown[]): TimelineRow[] {
  const found: TimelineRow[] = [];
  const visit = (row: TimelineRow) => {
    if (row.kind === 'conversation') found.push(row);
    const nested = Array.isArray(row.childRows) ? row.childRows : Array.isArray(row.children) ? row.children : [];
    for (const child of nested) if (typeof child === 'object' && child !== null) visit(child as TimelineRow);
  };
  for (const row of rows) if (typeof row === 'object' && row !== null) visit(row as TimelineRow);
  return found;
}

/** A message the person typed, the same rule the message navigator uses. */
const typedByPerson = (row: TimelineRow) => row.role === 'user' && row.initiator === 'user';

type Delivery = z.infer<typeof delivery>;
type Reply = z.infer<typeof replyInput>;
type ReplySelection = z.infer<typeof replySelection>;
export type ReplyState = z.infer<typeof replyState>;

export function createReplyHandlers(bb: Pick<BbPluginApi, 'sdk' | 'storage'>) {
  const inFlight = new Set<string>();
  const replyId = (input: ReplySelection) =>
    createHash('sha256')
      .update(JSON.stringify(['reply', input.threadId, input.messageId]))
      .digest('hex');
  const deliveryKey = (id: string) => `spoiler-reply:delivery:${id}`;
  const textKey = (id: string) => `spoiler-reply:text:${id}`;

  /** One send at a time per message in this process; the stored delivery covers every later call. */
  async function exclusive<T>(id: string, run: () => Promise<T>) {
    if (inFlight.has(id)) throw new Error('These marks are already being sent.');
    inFlight.add(id);
    try {
      return await run();
    } finally {
      inFlight.delete(id);
    }
  }

  /** A message with a stored delivery is never sent again, in this process or after a reload. */
  async function dispatchOnce(id: string, threadId: string, text: string): Promise<Delivery> {
    const previous = await bb.storage.kv.get<Delivery>(deliveryKey(id));
    if (previous) return previous;
    const thread = await bb.sdk.threads.get({ threadId });
    if (thread.archivedAt || thread.deletedAt) throw new Error('The thread is archived or deleted.');
    // Persist before dispatch: a lost response must never permit a duplicate.
    await bb.storage.kv.set(deliveryKey(id), 'attempted');
    const result = await bb.sdk.threads.send({
      threadId,
      mode: 'queue-if-active',
      input: [{ type: 'text', text, mentions: [] }],
    });
    await bb.storage.kv.set(deliveryKey(id), result.delivery);
    return result.delivery;
  }

  /**
   * True when the person typed a message in chat after the message. Only a
   * conversation row with `initiator: "user"` counts: a child thread's report
   * (`"agent"` or `"system"`) or an automation prompt is also a user-role row,
   * and it must not turn the marks off. A message the timeline does not hold
   * yet (it is still being written) counts as answered only when the newest
   * message is one the person typed.
   */
  async function answeredInChat(input: ReplySelection) {
    let cursor: { anchorId: string; anchorSeq: number } | null = null;
    let newest: TimelineRow | null = null;
    let typedAfter = false;
    for (let page = 0; page < MAX_TIMELINE_PAGES; page++) {
      const response = (await bb.sdk.threads.timeline({
        threadId: input.threadId,
        deferContent: 'true',
        ...(cursor ? { beforeAnchorId: cursor.anchorId, beforeAnchorSeq: String(cursor.anchorSeq) } : {}),
      })) as unknown as TimelinePage;
      // Pages come newest first, and rows in a page oldest first, so read each page backwards.
      for (const row of conversationRows(response.rows).reverse()) {
        newest ??= row;
        if (row.id === input.messageId) return typedAfter;
        if (typedByPerson(row)) typedAfter = true;
      }
      const next = response.timelinePage?.olderCursor ?? null;
      if (!next || (cursor && next.anchorSeq >= cursor.anchorSeq)) break;
      cursor = next;
    }
    return newest !== null && typedByPerson(newest);
  }

  return {
    threadReplyState: async (input: ReplySelection): Promise<ReplyState> => {
      const id = replyId(input);
      const delivered = await bb.storage.kv.get<Delivery>(deliveryKey(id));
      // The text counts as sent only from the moment a delivery is stored.
      const sent = delivered ? await bb.storage.kv.get<Reply>(textKey(id)) : null;
      if (delivered && sent) return { text: sent.text, delivery: delivered, answered: false };
      return { text: null, delivery: null, answered: await answeredInChat(input) };
    },
    /**
     * Send the reply to the thread that holds the message, once. A second call
     * returns what the first one sent, whatever text it carries. Nothing is
     * sent when the user already replied in chat.
     */
    sendThreadReply: async (input: Reply): Promise<ReplyState> => {
      const id = replyId(input);
      return exclusive(id, async () => {
        const delivered = await bb.storage.kv.get<Delivery>(deliveryKey(id));
        const sent = delivered ? await bb.storage.kv.get<Reply>(textKey(id)) : null;
        if (!sent) {
          if (await answeredInChat(input))
            throw new Error('This message already has a reply in chat. Nothing was sent.');
          // Stored before dispatch, so the window can show what was sent after a reload.
          await bb.storage.kv.set(textKey(id), input);
        }
        const text = sent?.text ?? input.text;
        return { text, delivery: await dispatchOnce(id, input.threadId, text), answered: false };
      });
    },
  };
}
