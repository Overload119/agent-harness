import { cliCommand, type BbPluginApi } from '@get-bb/plugin-sdk';
import { readStoragePage } from '../pages/storage';
import type { createReplyHandlers } from './reply';

const failure = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/**
 * `bb agent-harness spoiler check`. A skill runs it before it writes spoiler
 * blocks: without this plugin, BB draws a spoiler block as a plain code block
 * with the answer in view. It answers only while the plugin is loaded.
 */
export function spoilerCheckCommand(bb: Pick<BbPluginApi, 'sdk'>, replies: ReturnType<typeof createReplyHandlers>) {
  /** Read one page the way an opened block does. */
  async function checkPage(threadId: string, file: string, signal?: AbortSignal) {
    try {
      const page = await readStoragePage(bb.sdk, threadId, file, signal);
      return { ok: true, line: `page ok: ${file} (${Buffer.byteLength(page.html, 'utf8')} bytes)` };
    } catch (cause) {
      return { ok: false, line: `page failed: ${file}: ${failure(cause)}` };
    }
  }

  /** Read the reply state the way a `::spoiler-marks` line does. An answer means marks can be sent from this thread. */
  async function checkMarks(threadId: string | undefined) {
    if (!threadId) return 'marks: no (no thread is known; run this inside a BB thread, or pass --thread <thread-id>)';
    try {
      await replies.threadReplyState({ threadId, messageId: 'spoiler-check' });
      return 'marks: yes';
    } catch (cause) {
      return `marks: no (${failure(cause)})`;
    }
  }

  return cliCommand({
    summary:
      'Exit 0 when BB draws spoiler blocks as Show answer buttons. Prints "marks: yes" when a ::spoiler-marks line can send its reply. With page files, exits 0 only when an opened block can read each one from the thread\'s storage.',
    positionals: [
      {
        name: 'pages',
        description: "Page files relative to the thread's storage, for example explain-inline/flow.html",
        variadic: true,
      },
    ],
    options: {
      thread: { type: 'string', description: 'Thread whose storage holds the pages; defaults to the invoking thread' },
    },
    async run(input, context) {
      const threadId = input.options.thread || context.threadId;
      // "pages: yes" says that this version draws a page line inside an opened
      // block. "marks: yes" says that a `::spoiler-marks` line can send its reply.
      const lines = ['spoiler: running', 'pages: yes', await checkMarks(threadId)];
      const files = input.positionals.pages;
      if (files.length === 0) return { exitCode: 0, stdout: lines.join('\n') };
      if (!threadId) {
        return {
          exitCode: 1,
          stdout: [
            ...lines,
            'page failed: no thread is known. Run this inside a BB thread, or pass --thread <thread-id>.',
          ].join('\n'),
        };
      }
      const results = await Promise.all(files.map((file) => checkPage(threadId, file, context.signal)));
      return {
        exitCode: results.every((result) => result.ok) ? 0 : 1,
        stdout: [...lines, ...results.map((result) => result.line)].join('\n'),
      };
    },
  });
}
