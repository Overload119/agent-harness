import { afterAll, expect, test } from 'bun:test';
import { createFakePluginHost, makeThreadResponse } from '@get-bb/plugin-sdk/testing';
import plugin from '../../server';

const NOW = Date.now();
const DAY = 86_400_000;

type Event = {
  threadId: string;
  seq: number;
  createdAt: number;
  type: 'client/turn/requested';
  data: { initiator: string; input: unknown[] };
};
const say = (
  threadId: string,
  seq: number,
  daysAgo: number,
  initiator: string,
  text: string,
  visibility?: string,
): Event => ({
  threadId,
  seq,
  createdAt: NOW - daysAgo * DAY,
  type: 'client/turn/requested',
  data: { initiator, input: [{ type: 'text', text, ...(visibility ? { visibility } : {}) }] },
});

const thread = (id: string, overrides: Parameters<typeof makeThreadResponse>[0] = {}) =>
  makeThreadResponse({ id, projectId: 'project', createdAt: NOW - 60 * DAY, updatedAt: 1, ...overrides });

function world() {
  const threads = [
    thread('login', { title: 'Fix login redirect loop' }),
    thread('deploy', { title: 'PM: Deploy checklist' }),
    // A side chat: its title is BB's placeholder, its first user question is the text.
    thread('side', {
      title: 'New chat',
      visibility: 'hidden',
      originKind: 'fork',
      originPluginId: 'agent-harness',
      sourceThreadId: 'deploy',
    }),
    thread('unasked', {
      title: 'New chat',
      visibility: 'hidden',
      originKind: 'fork',
      originPluginId: 'agent-harness',
      sourceThreadId: 'deploy',
    }),
    thread('worker', { title: 'Login worker', visibility: 'hidden' }),
    thread('scheduled', { title: 'Nightly login check', originPluginId: 'automations' }),
    thread('old', { title: 'Login audit from last quarter' }),
    thread('archived', { title: 'Login button color', archivedAt: NOW - DAY }),
    thread('child', { title: 'Coder: login cookie', parentThreadId: 'login' }),
  ];
  const events: Event[] = [
    say('login', 1, 3, 'user', 'Users get stuck after sign in, the redirect loops forever.'),
    say('login', 2, 2, 'agent', 'Found the loop.'),
    say('deploy', 1, 9, 'user', 'Write the release steps.'),
    say('deploy', 2, 1, 'system', 'Scheduled reminder.'),
    say('side', 1, 1, 'user', 'Replying to this earlier message', 'agent-only'),
    say('side', 2, 1, 'user', 'Why does the canary deploy need a manual approval?'),
    say('worker', 1, 1, 'user', 'login'),
    say('scheduled', 1, 1, 'system', 'login'),
    say('old', 1, 40, 'user', 'Review every login path.'),
    say('archived', 1, 1, 'user', 'Make it blue.'),
    say('child', 1, 1, 'agent', 'Set the login cookie to SameSite=Lax.'),
  ];
  const reads: string[] = [];
  const sdk = {
    threads: {
      list: async ({ archived, offset }: { archived?: boolean; offset?: number }) =>
        offset ? [] : threads.filter((t) => (t.archivedAt !== null) === (archived === true)),
      events: {
        list: async ({
          threadId,
          order,
          limit,
          afterSeq,
          beforeSeq,
        }: {
          threadId: string;
          order: string;
          limit: string;
          afterSeq?: string;
          beforeSeq?: string;
        }) => {
          reads.push(threadId);
          const mine = events.filter(
            (e) =>
              e.threadId === threadId &&
              e.seq > Number(afterSeq ?? 0) &&
              (beforeSeq === undefined || e.seq < Number(beforeSeq)),
          );
          return mine.sort((a, b) => (order === 'asc' ? a.seq - b.seq : b.seq - a.seq)).slice(0, Number(limit));
        },
      },
    },
    subscribe: () => () => undefined,
  };
  return { threads, events, reads, sdk };
}

const servers: { stop: (force: boolean) => void }[] = [];
afterAll(() => servers.forEach((server) => server.stop(true)));

/** The whole plugin on a fake host, with the search reached through its RPC methods and CLI, as BB reaches it. */
async function load(w: ReturnType<typeof world>) {
  const { bb, harness } = createFakePluginHost({ pluginId: 'agent-harness', sdk: w.sdk as never });
  await plugin(bb);
  const cli = (...argv: string[]) => harness.behavior.runCli(argv);
  const reindex = async () =>
    JSON.parse((await cli('search', 'reindex', '--json')).stdout!) as {
      indexed: number;
      changed: number;
      removed: number;
    };
  type Found = { results: { threadId: string }[]; rerank: boolean; ready: boolean; error: string | null };
  const search = (query: string, includeArchived = false) =>
    harness.behavior.callRpc('threadSearch', { query, includeArchived }) as Promise<Found>;
  const ids = async (query: string, includeArchived = false) =>
    (await search(query, includeArchived)).results.map((r) => r.threadId);
  const rpc = (method: string, input: unknown) => harness.behavior.callRpc(method, input);
  return { bb, harness, cli, reindex, search, ids, rpc };
}

test('indexes titles, first prompts and side chat questions, and ranks with BM25 and typo matching', async () => {
  const w = world();
  const t = await load(w);
  try {
    expect(await t.reindex()).toEqual({ indexed: 6, changed: 7, removed: 0 });
    // Workers, automation runs, a side chat with no question, and threads idle for 30+ days are left out.
    // "Coder: login cookie" has "login" in its title and its prompt, so it ranks first.
    expect(await t.ids('login')).toEqual(['child', 'login']);
    expect(await t.ids('login', true)).toEqual(['child', 'archived', 'login']);
    expect(await t.ids('redirct loop')).toEqual(['login']);
    expect(await t.ids('canary aproval')).toEqual(['side']);
    const found = await t.search('canary');
    expect(found).toMatchObject({ rerank: false, ready: true, error: null });
    expect(found.results[0]).toMatchObject({
      threadId: 'side',
      sideChat: true,
      title: 'Why does the canary deploy need a manual approval?',
      snippet: '',
      parent: { threadId: 'deploy', title: 'PM: Deploy checklist' },
    });
    expect((await t.search('cookie')).results[0]).toMatchObject({
      parent: { threadId: 'login', title: 'Fix login redirect loop' },
      snippet: 'Set the login cookie to SameSite=Lax.',
    });
    // Only messages the user typed count for the list before typing: deploy's latest request was a system one,
    // and the child's only request came from its parent agent.
    const times = (await t.rpc('threadSearchUserMessageTimes', null)) as Record<string, number>;
    expect(times).toMatchObject({ login: NOW - 3 * DAY, deploy: NOW - 9 * DAY, side: NOW - DAY });
    expect(Object.keys(times)).not.toContain('child');
  } finally {
    await t.harness.lifecycle.dispose();
  }
});

test('a sync reads only threads that changed, removes deleted ones, and a reload starts from storage', async () => {
  const w = world();
  const t = await load(w);
  try {
    await t.reindex();
    w.reads.length = 0;
    expect(await t.reindex()).toMatchObject({ changed: 0, removed: 0 });
    expect(w.reads).toEqual([]);
    // A new message: only that thread's new requests are read; its first prompt is not read again.
    w.events.push(say('deploy', 3, 0, 'user', 'Add a rollback step.'));
    w.threads[1] = { ...w.threads[1]!, updatedAt: 2 };
    // The side chat that had no question gets one.
    w.events.push(say('unasked', 1, 0, 'user', 'What does the rollback step undo?'));
    w.threads[3] = { ...w.threads[3]!, updatedAt: 2 };
    // A deleted thread leaves the index.
    w.threads.splice(
      w.threads.findIndex((thread) => thread.id === 'archived'),
      1,
    );
    expect(await t.reindex()).toMatchObject({ changed: 2, removed: 1 });
    expect(w.reads.sort()).toEqual(['deploy', 'unasked', 'unasked']);
    expect(await t.ids('rollback', true)).toEqual(['unasked']);
    expect(((await t.rpc('threadSearchUserMessageTimes', null)) as Record<string, number>).deploy).toBe(NOW);

    w.reads.length = 0;
    const next = await t.harness.lifecycle.reload(plugin);
    expect(
      (
        (await next.harness.behavior.callRpc('threadSearch', { query: 'redirect' })) as {
          results: { threadId: string }[];
        }
      ).results.map((r) => r.threadId),
    ).toEqual(['login']);
    expect(w.reads).toEqual([]);
  } finally {
    await t.harness.lifecycle.dispose();
  }
});

test("rerank: off by default; when on, Ollama's order, or the BM25 order with the reason when Ollama does not answer", async () => {
  const w = world();
  const t = await load(w);
  const ollama = Bun.serve({
    port: 0,
    fetch: () => Response.json({ answers: { pick: { probabilities: { A: 0.1, B: 0.9 } } } }),
  });
  servers.push(ollama);
  try {
    await t.reindex();
    const ids = ['login', 'child'];
    expect(await t.rpc('threadSearchRerank', { query: 'login', threadIds: ids })).toMatchObject({
      status: 'off',
      threadIds: ids,
    });
    expect(await t.rpc('threadSearchWarm', null)).toEqual({ status: 'off', reason: null });

    await t.harness.behavior.setSettings({ searchRerank: true, searchOllamaUrl: `http://localhost:${ollama.port}` });
    expect((await t.search('login')).rerank).toBe(true);
    expect(await t.rpc('threadSearchRerank', { query: 'login', threadIds: ids })).toMatchObject({
      status: 'reranked',
      threadIds: ['child', 'login'],
      model: 'd3:4b',
      reason: null,
    });
    expect(await t.rpc('threadSearchWarm', null)).toEqual({ status: 'reranked', reason: null });
    expect((await t.cli('search', 'login')).stdout).toContain('reranked by d3:4b in');

    ollama.stop(true);
    const down = (await t.rpc('threadSearchRerank', { query: 'login', threadIds: ids })) as {
      status: string;
      threadIds: string[];
      reason: string;
    };
    expect(down.status).toBe('unavailable');
    expect(down.threadIds).toEqual(ids);
    expect(down.reason).toContain('Ollama is not reachable');
    expect((await t.cli('search', 'login')).stdout).toContain(
      'BM25 order (rerank unavailable: Ollama is not reachable',
    );
    expect((await t.cli('search', 'login', '--no-rerank')).stdout).toContain('active only, BM25 order,');
  } finally {
    await t.harness.lifecycle.dispose();
  }
});

test('bb agent-harness search prints ranked threads and says which order it used', async () => {
  const w = world();
  const t = await load(w);
  try {
    // The first search builds the index when no sync has run yet.
    const out = await t.cli('search', 'redirct');
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain(' 1. login  Fix login redirect loop  [2d]');
    expect(out.stdout).toContain('last 30 days, active only, BM25 order');
    expect((await t.cli('search', 'cookie')).stdout).toContain('child of Fix login redirect loop');
    const json = JSON.parse((await t.cli('search', 'login', '--archived', '--json')).stdout!);
    expect(json.results.map((r: { threadId: string }) => r.threadId)).toEqual(['child', 'archived', 'login']);
    expect(json.rerankStatus).toBe('off');
    expect((await t.cli('search', 'nothing-like-this')).stdout).toStartWith('No thread matches.');
    const status = (await t.cli('search', 'status')).stdout!;
    expect(status).toContain('6 threads indexed');
    expect(status).toContain('Rerank off');
    expect((await t.cli('search', 'reindex')).stdout).toBe('6 threads indexed; 0 read again, 0 removed');
  } finally {
    await t.harness.lifecycle.dispose();
  }
});
