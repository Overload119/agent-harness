import { z } from 'zod';
import { RERANK_MAX } from './rerank';

const query = z.string().trim().min(1).max(500);

export const searchResultSchema = z
  .object({
    threadId: z.string(),
    /** A side chat has no title of its own: this is its first question. */
    title: z.string(),
    /** The start of the first prompt; empty for a side chat, whose question is the title. */
    snippet: z.string(),
    projectId: z.string(),
    archived: z.boolean(),
    lastActiveAt: z.number(),
    sideChat: z.boolean(),
    /** The parent thread, or for a side chat the thread it was started from. Title is null when that thread is not indexed. */
    parent: z.object({ threadId: z.string(), title: z.string().nullable() }).nullable(),
    score: z.number(),
  })
  .strict();
export type SearchResult = z.infer<typeof searchResultSchema>;

const rerankStatus = z.enum(['reranked', 'off', 'unavailable']);

export const searchMethods = {
  threadSearch: {
    experimental_description:
      'Rank threads active in the last 30 days by BM25 and fuzzy matching over titles, first prompts and side chat questions.',
    input: z.object({ query, includeArchived: z.boolean().default(false) }).strict(),
    output: z
      .object({
        results: z.array(searchResultSchema),
        /** Whether the rerank setting is on, so the dialog asks `threadSearchRerank` next. */
        rerank: z.boolean(),
        indexed: z.number(),
        /** False until the first index load or sync has finished. */
        ready: z.boolean(),
        error: z.string().nullable(),
      })
      .strict(),
  },
  threadSearchRerank: {
    experimental_description:
      'Reorder up to 10 result IDs with the configured Ollama model. Never fails: when the rerank is off or Ollama does not answer, the given order comes back with the reason.',
    input: z.object({ query, threadIds: z.array(z.string().min(1)).min(1).max(RERANK_MAX) }).strict(),
    output: z
      .object({
        threadIds: z.array(z.string()),
        status: rerankStatus,
        ms: z.number(),
        model: z.string(),
        reason: z.string().nullable(),
      })
      .strict(),
  },
  threadSearchWarm: {
    experimental_description:
      'Load the rerank model in Ollama when the rerank is on, so the first rerank is not slowed by loading it.',
    input: z.null(),
    output: z.object({ status: rerankStatus, reason: z.string().nullable() }).strict(),
  },
  threadSearchUserMessageTimes: {
    experimental_description:
      'When the user last sent each thread a message, by thread ID. Threads the user never messaged are left out.',
    input: z.null(),
    output: z.record(z.string(), z.number()),
  },
};
