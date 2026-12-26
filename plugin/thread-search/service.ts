// Thread search backend: an in-memory BM25 index of every thread's title, first
// prompt, and every side chat's first question, kept current from BB's thread
// list. What is costly to read again (the first prompt and the activity times)
// is kept in plugin KV storage, one row per thread, so a reload reads only
// threads that changed.
import { cliCommand, type BbPluginApi, type PluginCliCommand } from '@get-bb/plugin-sdk';
import { isSideChat, questionText } from '../questions';
import { readActivity, type Activity } from './activity';
import type { SearchResult } from './contract';
import { buildIndex, isRecent, MAX_AGE_DAYS, rank, type SearchIndex } from './ranking';
import { askOllama, rerank, rerankRequest, SEARCH_SETTINGS, WARM_TIMEOUT_MS, type RerankSettings } from './rerank';

const KEY_PREFIX = 'thread-search:thread:';
const SYNC_INTERVAL_MS = 2 * 60_000;
const SEARCH_LIMIT = 30;
const TEXT_CHARS = 1500;
const SNIPPET_CHARS = 160;
const TITLE_CHARS = 160;
const CLI_ROWS = 10;

type Sdk = BbPluginApi['sdk'];
type Thread = Awaited<ReturnType<Sdk['threads']['list']>>[number];
type Input = Parameters<Sdk['threads']['send']>[0]['input'];

/** One thread as the index keeps it. Stored as JSON under `thread-search:thread:<id>`. */
export type Entry = {
  threadId: string;
  /** Empty for a side chat: its question is in `text`. */
  title: string;
  /** The first prompt, or a side chat's first question; whitespace collapsed, at most 1500 characters. */
  text: string;
  projectId: string;
  archived: boolean;
  parentThreadId: string | null;
  sideChat: boolean;
  activity: Activity;
};

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
const cut = (text: string, chars: number) => (text.length > chars ? `${text.slice(0, chars - 1).trimEnd()}…` : text);
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** Scheduled runs repeat one title many times, so search leaves them out. `automations` is BB's own scheduler. */
const startedByAutomation = (thread: Pick<Thread, 'originPluginId'>) => thread.originPluginId === 'automations';

async function mapLimit<T>(items: readonly T[], limit: number, run: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await run(items[next++]!);
    }),
  );
}

export function createThreadSearch(
  bb: Pick<BbPluginApi, 'sdk' | 'storage' | 'settings' | 'log' | 'background' | 'onDispose'>,
) {
  const settings = bb.settings.define(SEARCH_SETTINGS);
  const entries = new Map<string, Entry>();
  /** Titles of automation runs, which are not indexed, so a child of one can still name its parent. */
  const otherTitles = new Map<string, string>();
  let index: SearchIndex | null = null;
  let ready = false;
  let loaded: Promise<void> | null = null;
  let syncing: Promise<{ indexed: number; changed: number; removed: number }> | null = null;
  let syncAgain = false;
  let lastSyncAt: number | null = null;
  let lastError: string | null = null;
  const lifetime = new AbortController();
  bb.onDispose(() => lifetime.abort());

  /** Reads the stored entries once. A row that does not parse is read again from BB at the next sync. */
  const load = () =>
    (loaded ??= (async () => {
      for (const key of await bb.storage.kv.list(KEY_PREFIX)) {
        const entry = await bb.storage.kv.get<Entry>(key);
        if (entry && typeof entry.threadId === 'string' && entry.activity) entries.set(entry.threadId, entry);
      }
      index = null;
      if (entries.size > 0) ready = true;
    })());

  async function listAllThreads(signal: AbortSignal) {
    const all: Thread[] = [];
    for (const archived of [false, true]) {
      for (let offset = 0; ; offset += 200) {
        // Hidden threads are listed for the side chats among them.
        const page = await bb.sdk.threads.list({ archived, includeHidden: true, limit: 200, offset, signal });
        all.push(...page);
        if (page.length < 200) break;
      }
    }
    return all;
  }

  /** A thread's first prompt from anyone, or a side chat's first question that the user typed. */
  async function readText(thread: Thread, sideChat: boolean, signal: AbortSignal) {
    const events = await bb.sdk.threads.events.list({
      threadId: thread.id,
      types: ['client/turn/requested'],
      order: 'asc',
      limit: sideChat ? '100' : '1',
      signal,
    });
    for (const event of events) {
      if (event.type !== 'client/turn/requested' || (event.threadId !== undefined && event.threadId !== thread.id))
        continue;
      if (sideChat && event.data.initiator !== 'user') continue;
      const text = questionText(event.data.input as Input);
      if (text && text !== 'Question with attachment') return cut(flat(text), TEXT_CHARS);
    }
    return '';
  }

  async function syncOnce(signal: AbortSignal) {
    await load();
    const listed = await listAllThreads(signal);
    const seen = new Set<string>();
    const work: { thread: Thread; sideChat: boolean; title: string }[] = [];
    for (const thread of listed) {
      const sideChat = isSideChat(thread, thread.sourceThreadId ?? '');
      // A hidden thread that is not a side chat is a plugin's worker.
      if (thread.visibility === 'hidden' && !sideChat) continue;
      const title = sideChat ? '' : (thread.title ?? thread.titleFallback ?? '');
      if (startedByAutomation(thread)) {
        otherTitles.set(thread.id, title);
        continue;
      }
      seen.add(thread.id);
      const known = entries.get(thread.id);
      const parentThreadId = (sideChat ? thread.sourceThreadId : thread.parentThreadId) ?? null;
      if (
        known &&
        known.activity.updatedAt === thread.updatedAt &&
        known.title === title &&
        known.archived === (thread.archivedAt !== null) &&
        known.projectId === thread.projectId &&
        known.parentThreadId === parentThreadId
      )
        continue;
      work.push({ thread, sideChat, title });
    }
    let changed = 0;
    await mapLimit(work, 8, async ({ thread, sideChat, title }) => {
      const known = entries.get(thread.id);
      try {
        // The first prompt never changes once it exists. A thread without one (a side chat with no question yet)
        // is read again only after a new turn request.
        const text =
          known && (known.text || known.activity.updatedAt === thread.updatedAt)
            ? known.text
            : await readText(thread, sideChat, signal);
        const activity =
          known?.activity.updatedAt === thread.updatedAt
            ? known.activity
            : await readActivity(
                async ({ afterSeq, beforeSeq, limit }) =>
                  (
                    await bb.sdk.threads.events.list({
                      threadId: thread.id,
                      types: ['client/turn/requested'],
                      order: 'desc',
                      afterSeq: String(afterSeq),
                      limit: String(limit),
                      signal,
                      ...(beforeSeq === undefined ? {} : { beforeSeq: String(beforeSeq) }),
                    })
                  ).map((event) => ({
                    seq: event.seq,
                    createdAt: event.createdAt,
                    data: 'data' in event ? event.data : undefined,
                  })),
                known?.activity,
                thread.updatedAt,
                thread.createdAt,
              );
        const entry: Entry = {
          threadId: thread.id,
          title,
          text,
          projectId: thread.projectId,
          archived: thread.archivedAt !== null,
          parentThreadId: (sideChat ? thread.sourceThreadId : thread.parentThreadId) ?? null,
          sideChat,
          activity,
        };
        await bb.storage.kv.set(KEY_PREFIX + thread.id, entry);
        entries.set(thread.id, entry);
        changed++;
      } catch (error) {
        // One unreadable thread is read again by the next sync.
        if (!signal.aborted) bb.log.warn(`thread search could not read ${thread.id}: ${message(error)}`);
      }
    });
    let removed = 0;
    for (const id of [...entries.keys()]) {
      if (seen.has(id)) continue;
      await bb.storage.kv.delete(KEY_PREFIX + id);
      entries.delete(id);
      removed++;
    }
    if (changed || removed) index = null;
    ready = true;
    return { indexed: searchable().length, changed, removed };
  }

  function sync(signal: AbortSignal = lifetime.signal) {
    syncing ??= syncOnce(signal)
      .then((result) => {
        lastError = null;
        lastSyncAt = Date.now();
        return result;
      })
      .catch((error: unknown) => {
        lastError = message(error);
        throw error;
      })
      .finally(() => {
        syncing = null;
        if (syncAgain && !signal.aborted) {
          syncAgain = false;
          void sync(signal).catch(() => undefined);
        }
      });
    return syncing;
  }

  /** Threads with text to match. A side chat with no question yet has none. */
  const searchable = () => [...entries.values()].filter((entry) => entry.title || entry.text);

  function currentIndex() {
    index ??= buildIndex(
      searchable().map((entry) => ({
        id: entry.threadId,
        // A side chat's question is its title in the results, so it is matched as a title.
        title: entry.sideChat ? entry.text : entry.title,
        text: entry.sideChat ? '' : entry.text,
        lastActiveAt: entry.activity.lastActiveAt,
      })),
    );
    return index;
  }

  const toResult = (entry: Entry, score: number): SearchResult => {
    const parent = entry.parentThreadId;
    return {
      threadId: entry.threadId,
      score,
      title: entry.sideChat ? cut(entry.text, TITLE_CHARS) : entry.title || '(untitled)',
      snippet: entry.sideChat ? '' : cut(entry.text, SNIPPET_CHARS),
      projectId: entry.projectId,
      archived: entry.archived,
      lastActiveAt: entry.activity.lastActiveAt,
      sideChat: entry.sideChat,
      parent: parent
        ? { threadId: parent, title: entries.get(parent)?.title || otherTitles.get(parent) || null }
        : null,
    };
  };

  async function search(query: string, includeArchived: boolean, now = Date.now()) {
    await load();
    const include = (id: string) => {
      const entry = entries.get(id)!;
      return isRecent(entry.activity.lastActiveAt, now) && (includeArchived || !entry.archived);
    };
    const results = rank(currentIndex(), query, { now, include, limit: SEARCH_LIMIT }).map((r) =>
      toResult(entries.get(r.id)!, r.score),
    );
    return {
      results,
      rerank: (await settings.get()).searchRerank,
      indexed: searchable().length,
      ready,
      error: lastError,
    };
  }

  async function rerankIds(query: string, threadIds: string[]) {
    const candidates = threadIds.flatMap((id) => {
      const entry = entries.get(id);
      return entry
        ? [{ id, title: entry.sideChat ? entry.text : entry.title, text: entry.sideChat ? '' : entry.text }]
        : [];
    });
    const result = await rerank((await settings.get()) as RerankSettings, query, candidates, {
      signal: lifetime.signal,
    });
    return {
      threadIds: result.ids,
      status: result.status,
      ms: result.ms,
      model: result.model,
      reason: result.status === 'reranked' ? null : result.reason,
    };
  }

  async function warm() {
    const values = (await settings.get()) as RerankSettings;
    if (!values.searchRerank) return { status: 'off' as const, reason: null };
    try {
      await askOllama(
        values,
        rerankRequest(values.searchRerankModel, 'warm', [
          { id: 'a', title: 'a', text: '' },
          { id: 'b', title: 'b', text: '' },
        ]),
        WARM_TIMEOUT_MS,
        lifetime.signal,
      );
      return { status: 'reranked' as const, reason: null };
    } catch (error) {
      return { status: 'unavailable' as const, reason: message(error) };
    }
  }

  const userMessageTimes = () =>
    Object.fromEntries(
      [...entries.values()].flatMap((entry) =>
        entry.activity.userAt === null ? [] : [[entry.threadId, entry.activity.userAt]],
      ),
    );

  const handlers = {
    threadSearch: ({ query, includeArchived }: { query: string; includeArchived: boolean }) =>
      search(query, includeArchived),
    threadSearchRerank: ({ query, threadIds }: { query: string; threadIds: string[] }) => rerankIds(query, threadIds),
    threadSearchWarm: () => warm(),
    threadSearchUserMessageTimes: async () => {
      await load();
      return userMessageTimes();
    },
  };

  const days = (at: number) => `${Math.floor((Date.now() - at) / 86_400_000)}d`;
  const cli: Record<string, PluginCliCommand> = {
    search: cliCommand({
      summary: `Search threads active in the last ${MAX_AGE_DAYS} days by title, first prompt and side chat question (BM25 with typo and prefix matching)`,
      positionals: [{ name: 'query', description: 'Words to look for', variadic: true }],
      options: {
        archived: { type: 'boolean', description: 'Also search archived threads' },
        'no-rerank': { type: 'boolean', description: 'Skip the Ollama rerank even when the setting is on' },
        json: { type: 'boolean', description: 'Return JSON' },
      },
      async run(input) {
        const query = input.positionals.query.join(' ').trim().slice(0, 500);
        if (!query)
          return {
            exitCode: 1,
            stderr: 'Pass words to search for, for example: bb agent-harness search login redirect',
          };
        if (!ready) await sync().catch(() => undefined);
        const started = performance.now();
        const found = await search(query, input.options.archived === true);
        let results = found.results.slice(0, CLI_ROWS);
        let reranked: Awaited<ReturnType<typeof rerankIds>> | null = null;
        if (found.rerank && !input.options['no-rerank'] && results.length >= 2) {
          reranked = await rerankIds(
            query,
            results.map((r) => r.threadId),
          );
          const byId = new Map(results.map((r) => [r.threadId, r]));
          results = reranked.threadIds.flatMap((id) => byId.get(id) ?? []);
        }
        const order =
          reranked?.status === 'reranked'
            ? `reranked by ${reranked.model} in ${reranked.ms} ms`
            : reranked
              ? `BM25 order (rerank unavailable: ${reranked.reason})`
              : 'BM25 order';
        const footer = `last ${MAX_AGE_DAYS} days, ${input.options.archived ? 'including archived' : 'active only'}, ${order}, ${Math.round(performance.now() - started)} ms`;
        if (input.options.json)
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              ...found,
              results,
              rerankStatus: reranked?.status ?? 'off',
              rerankReason: reranked?.reason ?? null,
            }),
          };
        const lines = results.map(
          (r, i) =>
            `${String(i + 1).padStart(2)}. ${r.threadId}  ${r.parent ? '↳ ' : ''}${r.title}  [${days(r.lastActiveAt)}${r.archived ? ' · archived' : ''}${r.parent ? ` · ${r.sideChat ? 'side chat' : 'child'} of ${r.parent.title ?? r.parent.threadId}` : ''}]`,
        );
        return {
          exitCode: 0,
          stdout: [
            ...(lines.length ? lines : ['No thread matches.']),
            footer,
            ...(found.error ? [`Last sync failed: ${found.error}`] : []),
          ].join('\n'),
        };
      },
    }),
    'search status': cliCommand({
      summary: 'Show the size of the thread search index, its last sync, and the rerank settings',
      options: { json: { type: 'boolean', description: 'Return JSON' } },
      async run(input) {
        await load();
        const values = (await settings.get()) as RerankSettings;
        const status = {
          indexed: searchable().length,
          ready,
          syncing: syncing !== null,
          lastSyncAt,
          lastError,
          rerank: values.searchRerank,
          ollamaUrl: values.searchOllamaUrl,
          model: values.searchRerankModel,
        };
        if (input.options.json) return { exitCode: 0, stdout: JSON.stringify(status) };
        return {
          exitCode: 0,
          stdout: [
            `${status.indexed} threads indexed${status.syncing ? ' (sync running)' : ''}${lastSyncAt ? `, last sync ${new Date(lastSyncAt).toISOString()}` : ', not synced since load'}`,
            ...(lastError ? [`Last sync failed: ${lastError}`] : []),
            values.searchRerank ? `Rerank on: ${values.searchRerankModel} at ${values.searchOllamaUrl}` : 'Rerank off',
          ].join('\n'),
        };
      },
    }),
    'search reindex': cliCommand({
      summary: 'Sync the thread search index with BB now',
      options: { json: { type: 'boolean', description: 'Return JSON' } },
      async run(input) {
        try {
          const result = await sync();
          return {
            exitCode: 0,
            stdout: input.options.json
              ? JSON.stringify(result)
              : `${result.indexed} threads indexed; ${result.changed} read again, ${result.removed} removed`,
          };
        } catch (error) {
          return { exitCode: 1, stderr: `Thread search sync failed: ${message(error)}` };
        }
      },
    }),
  };

  /** Starts the index: a sync at start and every 2 minutes, and one more when a message or a new title arrives. */
  function start() {
    bb.background.service('thread-search-index', {
      async start(signal) {
        while (!signal.aborted) {
          await sync(signal).catch((error: unknown) => bb.log.warn(`thread search sync failed: ${message(error)}`));
          if (signal.aborted) break;
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, SYNC_INTERVAL_MS);
            signal.addEventListener(
              'abort',
              () => {
                clearTimeout(timer);
                resolve();
              },
              { once: true },
            );
          });
        }
      },
    });
    bb.background.service('thread-search-changes', {
      start: (signal) =>
        new Promise<void>((resolve) => {
          const stop = bb.sdk.subscribe({
            event: 'thread:changed',
            callback: (event) => {
              const types = event.metadata?.eventTypes ?? [];
              if (!types.includes('client/turn/requested') && !types.includes('thread/name/updated')) return;
              // A sync that is running may have listed the threads before this change.
              if (syncing) syncAgain = true;
              else void sync(signal).catch(() => undefined);
            },
          });
          signal.addEventListener(
            'abort',
            () => {
              stop();
              resolve();
            },
            { once: true },
          );
        }),
    });
  }

  return { handlers, cli, start, sync, search };
}
