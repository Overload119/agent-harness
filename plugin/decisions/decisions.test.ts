import { expect, setSystemTime, test } from 'bun:test';
import { defineCli, defineRpcContract, type BbPluginApi } from '@get-bb/plugin-sdk';
import { createFakePluginHost, makeThreadResponse } from '@get-bb/plugin-sdk/testing';
import type { Decision, ListedDecision } from './contract';
import { decisionsContract, proofFileUrl } from './contract';
import { DECISION_RECORD_MAX_BYTES, decisionHandlers, planNumber, UNDO_MS, videoType } from './decisions';
import { localDay } from './points';

// Chief of Staff → PM: Search → worker; "loose" has no PM above it. Every thread is in one project.
const TREE: Record<string, { title: string; parentThreadId: string | null; archivedAt?: number; projectId?: string }> =
  {
    chief: { title: 'Chief of Staff: Operations', parentThreadId: null },
    pm: { title: 'PM: Search', parentThreadId: 'chief' },
    worker: { title: 'Fix ranking', parentThreadId: 'pm' },
    loose: { title: 'Scratch', parentThreadId: null },
    archived: { title: 'Old work', parentThreadId: 'pm', archivedAt: 5 },
  };

/** The three texts every new product review carries. */
const REASONS = [
  '--review-change',
  'Each search result now shows one sentence that says why the result matched the query.',
  '--review-why',
  'Users could not tell why a result ranked first, so they did not trust the order of the results.',
  '--review-ask',
  'Judge whether each reason names a real field of the result. Looks good closes the review; Needs changes sends your notes.',
];
type FakeGoal = { id: string; owner: string | null; text: string; lower: boolean; status: string };
/** The goals the decisions read. Null makes them unreadable. Set by `host`. */
let goalSource: () => FakeGoal[] | null = () => [];
/** The decision handlers and `bb agent-harness decisions …`, as the harness registers them, with fake goals. */
function plugin(bb: BbPluginApi) {
  const decisions = decisionHandlers(bb, () => {
    const goals = goalSource();
    if (!goals) throw new Error('goals unreadable');
    return goals;
  });
  bb.rpc.register(defineRpcContract(decisionsContract), decisions.handlers);
  bb.cli.register(defineCli({ name: 'agent-harness', summary: 'Agent Harness', commands: decisions.commands }));
}
function host(options: { failSend?: () => boolean; goals?: () => FakeGoal[] | null } = {}) {
  goalSource = options.goals ?? (() => []);
  const sent: { threadId: string; text: string; mode: string; images: { path: string }[] }[] = [];
  // Image files on a machine, by absolute path.
  const images = new Map<string, { bytes: Uint8Array; modifiedAtMs: number }>();
  // Side chats forked during a test; an archived one no longer counts as usable.
  const chats = new Map<string, { sourceThreadId: string; archivedAt: number | null; firstMessage: string | null }>();
  // Thread storage, as "<thread id>/<relative path>" → file text. The worker's thread is on a remote machine.
  const storage = new Map<string, string>();
  const reads: { path: string; hostId?: string }[] = [];
  const created = createFakePluginHost({
    pluginId: 'agent-harness',
    sdk: {
      files: {
        read: (async ({ path, hostId }: { path: string; hostId?: string }) => {
          reads.push({ path, hostId });
          const image = images.get(path);
          if (image)
            return {
              content: Buffer.from(image.bytes).toString('base64'),
              contentEncoding: 'base64',
              sizeBytes: image.bytes.byteLength,
              modifiedAtMs: image.modifiedAtMs,
            };
          const content = storage.get(path.replace('/storage/', ''));
          if (content === undefined) throw Object.assign(new Error('HTTP 404: file not found'), { status: 404 });
          return { content, contentEncoding: 'utf8', sizeBytes: content.length };
        }) as never,
      },
      hosts: {
        get: (async ({ hostId }: { hostId: string }) => ({
          id: hostId,
          name: hostId === 'host_remote' ? 'remote-box' : 'Laptop',
        })) as never,
      },
      threads: {
        list: (async ({ offset = 0 }: { offset?: number }) =>
          offset
            ? []
            : Object.entries(TREE)
                .filter(([, thread]) => !thread.archivedAt)
                .map(([id, thread]) =>
                  makeThreadResponse({ id, title: thread.title, parentThreadId: thread.parentThreadId }),
                )) as never,
        storageLocation: (async ({ threadId }: { threadId: string }) => ({
          storageRootPath: `/storage/${threadId}`,
          hostId: threadId === 'worker' ? 'host_remote' : 'host_local',
        })) as never,
        get: async ({ threadId, include }: { threadId: string; include?: string }) => {
          const chat = chats.get(threadId);
          if (chat)
            return makeThreadResponse({
              id: threadId,
              title: 'New chat',
              sourceThreadId: chat.sourceThreadId,
              visibility: 'hidden',
              archivedAt: chat.archivedAt,
            });
          const thread = TREE[threadId];
          if (!thread) throw new Error('Thread not found');
          const response = makeThreadResponse({
            id: threadId,
            title: thread.title,
            parentThreadId: thread.parentThreadId,
            archivedAt: thread.archivedAt ?? null,
            projectId: thread.projectId ?? 'project-1',
            environmentId: 'env',
          });
          // The worker runs on a remote machine; every other thread is on the local one.
          return include === 'environment'
            ? ({
                ...response,
                environment: { id: 'env', hostId: threadId === 'worker' ? 'host_remote' : 'host_local' },
              } as never)
            : response;
        },
        fork: (async ({ sourceThreadId, input }: { sourceThreadId: string; input?: { text: string }[] }) => {
          const id = `chat-${chats.size + 1}`;
          chats.set(id, { sourceThreadId, archivedAt: null, firstMessage: input?.[0]?.text ?? null });
          return makeThreadResponse({ id, title: 'New chat', sourceThreadId, visibility: 'hidden' });
        }) as never,
        send: (async ({
          threadId,
          input,
          mode,
        }: {
          threadId: string;
          mode: string;
          input: { type: string; text: string; path: string }[];
        }) => {
          if (options.failSend?.()) throw new Error('machine offline');
          sent.push({
            threadId,
            text: input[0]!.text,
            mode,
            images: input.filter((part) => part.type === 'localImage').map((part) => ({ path: part.path })),
          });
          return { delivery: 'started' };
        }) as never,
      },
    },
  });
  // The files in the plugin's proof store.
  const proofFiles = () =>
    created.bb.storage
      .database()
      .prepare('SELECT id, decision_id AS decisionId, name FROM proof_files ORDER BY created_at, name')
      .all() as { id: string; decisionId: string; name: string }[];
  return { ...created, sent, chats, storage, reads, images, proofFiles };
}

test("decisions are structured items scoped to the asker's PM family, and an answer reaches the asking thread", async () => {
  let { bb, harness, sent } = host();
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    expect(await call('decisions', {})).toEqual([]);
    const first = (await call('addDecision', {
      threadId: 'worker',
      question: 'Ship the new ranking to everyone? ',
      options: [{ label: 'Ship now', detail: 'Skips the A/B test' }, { label: 'A/B test first' }],
      recommendation: 'A/B test first: one day of data',
      context: 'Offline eval is +4%.',
    })) as Decision;
    expect(first).toMatchObject({
      threadId: 'worker',
      question: 'Ship the new ranking to everyone?',
      status: 'open',
      blocking: false,
      options: [
        { label: 'Ship now', detail: 'Skips the A/B test' },
        { label: 'A/B test first', detail: null },
      ],
    });
    expect(first.id).toMatch(/^dec_[0-9a-f]{8}$/);
    // A retried add returns the same open item.
    expect(
      ((await call('addDecision', { threadId: 'worker', question: 'ship the new ranking to everyone?' })) as Decision)
        .id,
    ).toBe(first.id);
    const blocking = (await call('addDecision', {
      threadId: 'pm',
      question: 'Which index to keep?',
      blocking: true,
    })) as Decision;
    const loose = (await call('addDecision', { threadId: 'loose', question: 'Rename the repo?' })) as Decision;
    await expect(call('addDecision', { threadId: 'missing', question: 'Anything?' })).rejects.toThrow();

    // Blocking first, then oldest. The family comes from the live thread tree.
    const open = (await call('decisions', {})) as ListedDecision[];
    expect(open[0]!.id).toBe(blocking.id);
    expect(open.map((item) => item.id).sort()).toEqual([blocking.id, first.id, loose.id].sort());
    const listed = (id: string) => open.find((item) => item.id === id)!;
    expect(listed(first.id)).toMatchObject({
      threadTitle: 'Fix ranking',
      pmThreadIds: ['pm', 'chief'],
      pmTitle: 'PM: Search',
    });
    expect(listed(blocking.id)).toMatchObject({ pmThreadIds: ['pm', 'chief'] });
    expect(listed(loose.id)).toMatchObject({ pmThreadIds: [], pmTitle: null });
    // The Chief of Staff rolls up every PM family below it; a PM sees its own subtree.
    expect(((await call('decisions', { pmThreadId: 'chief' })) as ListedDecision[]).map((item) => item.id)).toEqual([
      blocking.id,
      first.id,
    ]);
    expect(((await call('decisions', { threadId: 'worker' })) as ListedDecision[]).map((item) => item.id)).toEqual([
      first.id,
    ]);

    ({ bb, harness } = await harness.lifecycle.reload(plugin));
    const again = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const decided = (await again('decideDecision', {
      id: first.id,
      answer: 'A/B test first',
      decidedBy: 'user',
    })) as Decision;
    expect(decided).toMatchObject({ status: 'decided', answer: 'A/B test first', decidedBy: 'user', delivered: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ threadId: 'worker', mode: 'queue-if-active' });
    expect(sent[0]!.text).toContain(`[Decision ${first.id} answered by the user]`);
    expect(sent[0]!.text).toContain('Question: Ship the new ranking to everyone?\nAnswer: A/B test first');
    // A retry with the same answer does not send twice; a different answer is refused.
    await again('decideDecision', { id: first.id, answer: 'A/B test first' });
    expect(sent).toHaveLength(1);
    await expect(again('decideDecision', { id: first.id, answer: 'Ship now' })).rejects.toThrow('already decided');
    // Recording without sending, for an asker that already has the answer.
    expect(await again('decideDecision', { id: blocking.id, answer: 'Keep v2', notify: false })).toMatchObject({
      status: 'decided',
      decidedBy: 'agent',
      delivered: null,
    });
    expect(sent).toHaveLength(1);

    expect(((await again('decisions', {})) as ListedDecision[]).map((item) => item.id)).toEqual([loose.id]);
    expect(
      ((await again('decisions', { status: 'decided' })) as ListedDecision[]).map((item) => item.id).sort(),
    ).toEqual([blocking.id, first.id].sort());
    await expect(again('withdrawDecision', { id: first.id })).rejects.toThrow('already decided');
    expect(await again('withdrawDecision', { id: loose.id })).toEqual({ withdrawn: true });
    expect(await again('decisions', {})).toEqual([]);
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('a failed send leaves the decision open, an archived asker is refused, and a deleted asker keeps its decisions', async () => {
  let fail = true;
  const { bb, harness, sent } = host({ failSend: () => fail });
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const decision = (await call('addDecision', { threadId: 'worker', question: 'Pick a name?' })) as Decision;
    await expect(call('decideDecision', { id: decision.id, answer: 'Atlas' })).rejects.toThrow(
      'Could not send the answer',
    );
    expect(((await call('decisions', {})) as ListedDecision[])[0]).toMatchObject({
      id: decision.id,
      status: 'open',
      answer: null,
    });
    fail = false;
    expect(await call('decideDecision', { id: decision.id, answer: 'Atlas' })).toMatchObject({
      status: 'decided',
      delivered: true,
    });
    expect(sent[0]!.text).toContain('decided; recorded by an agent');

    const stale = (await call('addDecision', { threadId: 'archived', question: 'Still needed?' })) as Decision;
    // Its asking thread is archived, so it is archived with it: not in the open list, still found by ID and in "all".
    expect(await call('decisions', {})).toEqual([]);
    expect(
      ((await call('decisions', { status: 'all' })) as ListedDecision[]).find((item) => item.id === stale.id),
    ).toMatchObject({ pmThreadIds: [], threadArchived: true, status: 'open' });
    await expect(call('decideDecision', { id: stale.id, answer: 'No' })).rejects.toThrow('archived');
    expect(await call('decideDecision', { id: stale.id, answer: 'No', notify: false })).toMatchObject({
      delivered: null,
    });

    const orphan = (await call('addDecision', { threadId: 'worker', question: 'Another one?' })) as Decision;
    await harness.behavior.emitThreadEvent('thread.deleted', { thread: makeThreadResponse({ id: 'worker' }) });
    // Deleting the thread deletes nothing here; its items are kept and read as archived with it.
    expect(((await call('decisions', { status: 'all' })) as ListedDecision[]).map((item) => item.id).sort()).toEqual(
      [decision.id, stale.id, orphan.id].sort(),
    );
    expect(orphan.status).toBe('open');
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('bb agent-harness decisions adds from the invoking thread, lists by PM, decides and withdraws', async () => {
  const { bb, harness, sent } = host();
  try {
    plugin(bb);
    const run = (argv: string[], threadId?: string) =>
      harness.behavior.runCli(['decisions', ...argv], threadId ? { threadId } : {});
    const missing = await run(['add', '--question', 'No thread?']);
    expect(missing.exitCode).not.toBe(0);
    expect(missing.stderr).toContain('--thread');
    const added = await run(
      [
        'add',
        '--question',
        'Ship now?',
        '--option',
        'Yes :: skips review',
        '--option',
        'No',
        '--recommend',
        'No',
        '--blocking',
        '--json',
      ],
      'worker',
    );
    expect(added.exitCode).toBe(0);
    const decision = JSON.parse(added.stdout) as Decision;
    expect(decision).toMatchObject({
      threadId: 'worker',
      blocking: true,
      recommendation: 'No',
      options: [
        { label: 'Yes', detail: 'skips review' },
        { label: 'No', detail: null },
      ],
    });
    const listed = await run(['list']);
    expect(listed.stdout).toContain('PM: Search (pm)');
    expect(listed.stdout).toContain(`${decision.id} [blocking] Ship now?`);
    expect(listed.stdout).toContain('option 1: Yes — skips review');
    expect(JSON.parse((await run(['list', '--pm', 'chief', '--json'])).stdout)).toHaveLength(1);
    expect(JSON.parse((await run(['list', '--pm', 'loose', '--json'])).stdout)).toHaveLength(0);
    const decided = await run(['decide', decision.id, '--answer', 'No']);
    expect(decided.stdout).toContain('Sent the answer to thread worker');
    expect(sent).toHaveLength(1);
    const second = JSON.parse(
      (await run(['add', '--question', 'Moot?', '--thread', 'pm', '--json'])).stdout,
    ) as Decision;
    expect((await run(['withdraw', second.id])).stdout).toBe(`Withdrew ${second.id}.`);
    expect((await run(['list'])).stdout).toBe('No decisions.');
    expect((await run(['list', '--status', 'decided'])).stdout).toContain('decided: No');
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('a brief, a request for more context and a side chat attach to the decision and keep it open', async () => {
  const { bb, harness, sent, chats } = host();
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    // A harder decision arrives with its brief.
    const hard = (await call('addDecision', {
      threadId: 'worker',
      question: 'Rewrite the ranker or patch it?',
      brief: '## Options\n\n| | Rewrite | Patch |\n|-|-|-|\n| Cost | 2 weeks | 2 days |',
    })) as Decision;
    expect(hard.brief).toContain('| Cost | 2 weeks | 2 days |');
    expect(hard.briefAt).toBeGreaterThan(0);
    const plain = (await call('addDecision', { threadId: 'worker', question: 'Which name?' })) as Decision;
    expect([plain.brief, plain.contextRequestedAt, plain.discussionThreadId]).toEqual([null, null, null]);

    // "More context" asks the asking thread for a brief and leaves the decision open.
    const asked = (await call('requestDecisionContext', { id: plain.id })) as Decision;
    expect(asked.status).toBe('open');
    expect(asked.contextRequestedAt).toBeGreaterThan(0);
    expect(sent.at(-1)).toMatchObject({ threadId: 'worker', mode: 'queue-if-active' });
    expect(sent.at(-1)!.text).toContain(`[Decision ${plain.id} needs more context]\nQuestion: Which name?`);
    expect(sent.at(-1)!.text).toContain(`bb agent-harness decisions brief ${plain.id} --markdown "$(cat brief.md)"`);
    expect(sent.at(-1)!.text).toContain('do not decide it yourself');
    // The brief ends the wait and can be replaced later.
    const briefed = (await call('setDecisionBrief', {
      id: plain.id,
      brief: ' Atlas is taken; Orion is free. ',
    })) as Decision;
    expect([briefed.brief, briefed.contextRequestedAt, briefed.status]).toEqual([
      'Atlas is taken; Orion is free.',
      null,
      'open',
    ]);
    await expect(call('setDecisionBrief', { id: plain.id, brief: 'x'.repeat(20_001) })).rejects.toThrow();
    await expect(call('setDecisionBrief', { id: 'dec_missing', brief: 'x' })).rejects.toThrow('not found');

    // The side chat forks the asking thread once and is reused. The decision is the fork's first turn, not a second
    // message, which would queue behind the fork's workspace setup.
    const before = sent.length;
    const chat = (await call('discussDecision', { id: plain.id })) as { threadId: string };
    expect(chats.get(chat.threadId)).toMatchObject({ sourceThreadId: 'worker' });
    expect(chats.get(chat.threadId)!.firstMessage).toContain(`Decision ${plain.id}: Which name?`);
    expect(chats.get(chat.threadId)!.firstMessage).toContain('do not change files');
    expect(sent).toHaveLength(before);
    expect(await call('discussDecision', { id: plain.id })).toEqual(chat);
    expect(chats.size).toBe(1);
    expect(
      ((await call('decisions', {})) as ListedDecision[]).find((item) => item.id === plain.id)!.discussionThreadId,
    ).toBe(chat.threadId);
    // An archived chat is replaced by a new one.
    chats.get(chat.threadId)!.archivedAt = 1;
    expect(((await call('discussDecision', { id: plain.id })) as { threadId: string }).threadId).not.toBe(
      chat.threadId,
    );

    // A closed asker cannot write a brief; a decided decision takes no more requests.
    const stale = (await call('addDecision', { threadId: 'archived', question: 'Still needed?' })) as Decision;
    await expect(call('requestDecisionContext', { id: stale.id })).rejects.toThrow('archived');
    await call('decideDecision', { id: plain.id, answer: 'Orion' });
    await expect(call('requestDecisionContext', { id: plain.id })).rejects.toThrow('already decided');
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('bb agent-harness decisions attaches a brief on add, replaces it with brief, and prints it with show', async () => {
  const { bb, harness } = host();
  try {
    plugin(bb);
    const run = (argv: string[], threadId?: string) =>
      harness.behavior.runCli(['decisions', ...argv], threadId ? { threadId } : {});
    const added = JSON.parse(
      (
        await run(
          ['add', '--question', 'Rewrite or patch?', '--brief', 'First brief\nwith two lines', '--json'],
          'worker',
        )
      ).stdout,
    ) as Decision;
    expect(added.brief).toBe('First brief\nwith two lines');
    expect((await run(['list'])).stdout).toContain(`brief: attached, 26 characters`);
    await harness.behavior.callRpc('requestDecisionContext', { id: added.id });
    expect((await run(['list'])).stdout).toContain(`the user asked for more context`);
    const briefed = await run(['brief', added.id, '--markdown', '## Second brief']);
    expect(briefed.stdout).toBe(
      `Attached the brief to ${added.id} (15 characters). The user reads it in the Decisions tab.`,
    );
    expect((await run(['list'])).stdout).not.toContain('the user asked for more context');
    const shown = (await run(['show', added.id])).stdout;
    expect(shown).toContain(`${added.id} Rewrite or patch?`);
    expect(shown).toContain('--- brief ---\n## Second brief');
    expect((await run(['show', 'dec_missing'])).exitCode).not.toBe(0);
    expect((await run(['brief', 'dec_missing', '--markdown', 'x'])).exitCode).not.toBe(0);
  } finally {
    await harness.lifecycle.dispose();
  }
});

test("a brief's explain-inline pages are copied from the author's thread storage and served from the decision", async () => {
  const { bb, harness, storage, reads } = host();
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const run = (argv: string[], threadId?: string) =>
      harness.behavior.runCli(['decisions', ...argv], threadId ? { threadId } : {});
    const flow = '::inline-vis{source="thread-storage" file="explain-inline/flow.html"}';
    const brief = `**Recommendation: patch.** It ships this week.\n\n${flow}\n\nThe flow above has three hops.`;
    // The page must exist before the brief is attached; nothing is recorded otherwise.
    await expect(call('addDecision', { threadId: 'worker', question: 'Rewrite or patch?', brief })).rejects.toThrow(
      'Could not read the brief page explain-inline/flow.html',
    );
    expect(await call('decisions', {})).toEqual([]);
    storage.set('worker/explain-inline/flow.html', '<!doctype html><title>flow</title><p>three hops</p>');
    const added = (await call('addDecision', { threadId: 'worker', question: 'Rewrite or patch?', brief })) as Decision;
    expect(added.brief).toBe(brief);
    expect(added.briefPages).toEqual([
      { file: 'explain-inline/flow.html', sha256: expect.stringMatching(/^[0-9a-f]{64}$/) },
    ]);
    // The read went to the machine that holds the asking thread's storage: the remote machine.
    expect(reads.at(-1)).toEqual({ path: '/storage/worker/explain-inline/flow.html', hostId: 'host_remote' });
    const page = (await call('decisionBriefPage', { id: added.id, file: 'explain-inline/flow.html' })) as {
      html: string;
      sha256: string;
    };
    expect(page).toEqual({
      html: '<!doctype html><title>flow</title><p>three hops</p>',
      sha256: added.briefPages[0]!.sha256,
    });
    // The copy does not follow later edits or the loss of the original.
    storage.delete('worker/explain-inline/flow.html');
    expect(
      ((await call('decisionBriefPage', { id: added.id, file: 'explain-inline/flow.html' })) as { html: string }).html,
    ).toContain('three hops');
    await expect(call('decisionBriefPage', { id: added.id, file: 'explain-inline/other.html' })).rejects.toThrow(
      'no copied page',
    );

    // Another thread (a PM) can write the brief from its own storage; the CLI defaults to the invoking thread.
    storage.set('pm/explain-inline/compare.html', '<p>compare</p>');
    storage.set('pm/explain-inline/after.html', '<p>after</p>');
    const second =
      'Text first.\n\n::inline-vis{source="thread-storage" file="explain-inline/compare.html"}\n\n::inline-vis{source="thread-storage" file="explain-inline/after.html"}';
    const replaced = await run(['brief', added.id, '--markdown', second], 'pm');
    expect(replaced.stdout).toBe(
      `Attached the brief to ${added.id} (${second.length} characters, 2 pages copied). The user reads it in the Decisions tab.`,
    );
    expect(reads.at(-1)!.hostId).toBe('host_local');
    // Replacing a brief drops the old copies.
    await expect(call('decisionBriefPage', { id: added.id, file: 'explain-inline/flow.html' })).rejects.toThrow(
      'no copied page',
    );
    expect(
      ((await call('decisionBriefPage', { id: added.id, file: 'explain-inline/after.html' })) as { html: string }).html,
    ).toBe('<p>after</p>');
    expect((await run(['list'])).stdout).toContain('2 pages');
    // The brief text is unchanged, so the command line still reads it whole.
    expect((await run(['show', added.id])).stdout).toContain(`--- brief ---\n${second}`);
    // --pages-thread names another thread's storage.
    expect((await run(['brief', added.id, '--markdown', second, '--pages-thread', 'pm'], 'worker')).exitCode).toBe(0);
    expect((await run(['brief', added.id, '--markdown', second], 'worker')).exitCode).not.toBe(0);

    // A page line that cannot be shown is refused with the reason, and the old brief stays.
    const refused = await run(['brief', added.id, '--markdown', '::inline-vis{file="demo.html"}'], 'pm');
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toContain('source="thread-storage"');
    storage.set('pm/big.html', 'x'.repeat(1_000_001));
    await expect(
      call('setDecisionBrief', {
        id: added.id,
        brief: '::inline-vis{source="thread-storage" file="big.html"}',
        pagesThreadId: 'pm',
      }),
    ).rejects.toThrow('Split it into smaller pages');
    expect(((await call('decisions', {})) as ListedDecision[])[0]!.briefPages).toHaveLength(2);
    // Withdrawing removes the copies with the decision.
    await call('withdrawDecision', { id: added.id });
    await expect(call('decisionBriefPage', { id: added.id, file: 'explain-inline/after.html' })).rejects.toThrow(
      'no copied page',
    );
    expect(await call('decisions', { status: 'all' })).toEqual([]);
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('a product review needs its link, where it lives and concrete steps together, and its result reaches the asking thread', async () => {
  const { bb, harness, sent, images, proofFiles, reads } = host();
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(64).fill(7)]);
  images.set('/tmp/related-panel.png', { bytes: PNG, modifiedAtMs: Date.now() - 5 * 60_000 });
  images.set('/tmp/old.png', { bytes: PNG, modifiedAtMs: Date.now() - 3 * 60 * 60_000 });
  images.set('/tmp/notes.png', {
    bytes: new TextEncoder().encode('not an image at all, only text bytes'),
    modifiedAtMs: Date.now(),
  });
  images.set('/tmp/huge.png', {
    bytes: new Uint8Array([...PNG, ...new Uint8Array(4_000_000)]),
    modifiedAtMs: Date.now(),
  });
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const run = (argv: string[], threadId?: string) =>
      harness.behavior.runCli(['decisions', ...argv], threadId ? { threadId } : {});
    const reasons = [
      '--review-change',
      'A customer profile now has a Related accounts panel that lists three similar accounts.',
      '--review-why',
      'Support asked for related accounts on the profile, so they do not open a second page to find them.',
      '--review-ask',
      'Judge whether the three accounts make sense for this customer. Looks good closes the review.',
    ];
    const base = ['add', '--question', 'Related accounts panel on the customer profile', ...reasons];
    const url = ['--review-url', 'https://staging.example.com/customers/123'];
    const where = ['--review-where', 'remote-box, signed in as the test admin'];
    const step = [
      '--review-step',
      '1. Open a customer profile and click Related accounts; the panel lists three accounts.',
      '--proof-screenshot',
      '/tmp/related-panel.png',
    ];
    // Half a review is refused, with what is missing. Nothing is recorded.
    for (const [argv, needs] of [
      [[...url, ...where], '--review-step'],
      [[...step, ...where], '--review-url'],
      [[...url, ...step], '--review-where'],
      [[...where], '--review-url'],
    ] as const) {
      const refused = await run([...base, ...argv], 'worker');
      expect(refused.exitCode).not.toBe(0);
      expect(refused.stderr).toContain(`\n  ${needs}: `);
    }
    // A step that only names the page is not something to do.
    const proof = ['--proof-screenshot', '/tmp/related-panel.png'];
    const vague = await run([...base, ...url, ...where, ...proof, '--review-step', 'Check the page'], 'worker');
    expect(vague.exitCode).not.toBe(0);
    expect(vague.stderr).toContain('where to click or what to type');
    expect((await run([...base, ...url, ...where, ...proof, '--review-step', '   '], 'worker')).exitCode).not.toBe(0);
    // No proof, no review: the agent must have walked the steps in its own browser and kept a screenshot of the result.
    const plainStep = [
      '--review-step',
      'Open a customer profile and click Related accounts; the panel lists three accounts.',
    ];
    const unproven = await run([...base, ...url, ...where, ...plainStep], 'worker');
    expect(unproven.exitCode).not.toBe(0);
    expect(unproven.stderr).toContain('--proof-screenshot or --proof-video: a screenshot or a screen recording');
    expect(unproven.stderr).toContain('A step that fails means the work is not finished');
    // The proof must be a real image, taken just now, of a sane size, and present on the agent's machine.
    for (const [path, reason] of [
      ['/tmp/notes.png', 'is not a PNG, JPEG or WebP image'],
      ['/tmp/old.png', 'Walk the steps again now'],
      ['/tmp/huge.png', 'the limit is 4000000'],
      ['/tmp/missing.png', 'Could not read the proof screenshot'],
      ['shot.png', 'must be absolute'],
    ] as const) {
      const refused = await run([...base, ...url, ...where, ...plainStep, '--proof-screenshot', path], 'worker');
      expect(refused.exitCode).not.toBe(0);
      expect(refused.stderr).toContain(reason);
    }
    expect(proofFiles()).toEqual([]);
    expect((await run([...base, '--review-url', 'javascript:alert(1)', ...where, ...step], 'worker')).stderr).toContain(
      'http:// or https://',
    );
    expect((await run([...base, ...url, ...where, ...step, '--option', 'Yes'], 'worker')).stderr).toContain(
      'remove --option',
    );
    expect(
      (await run([...base, ...url, ...where, ...Array.from({ length: 9 }, () => step).flat()], 'worker')).exitCode,
    ).not.toBe(0);
    expect(await call('decisions', {})).toEqual([]);

    const added = await run(
      [
        ...base,
        ...url,
        ...where,
        ...step,
        '--review-step',
        'Click Hide on the first account; the row disappears and the count drops to two.',
        '--proof-note',
        'Walked both steps as the test admin',
        '--json',
      ],
      'worker',
    );
    expect(added.exitCode).toBe(0);
    const review = JSON.parse(added.stdout) as Decision;
    // The card numbers the steps, so the typed number is dropped.
    expect(review.review).toMatchObject({
      url: 'https://staging.example.com/customers/123',
      where: 'remote-box, signed in as the test admin',
      steps: [
        'Open a customer profile and click Related accounts; the panel lists three accounts.',
        'Click Hide on the first account; the row disappears and the count drops to two.',
      ],
    });
    // The screenshot was read from the agent's remote machine and copied into the plugin's proof store, with who checked and when.
    expect(reads.at(-1)).toEqual({ path: '/tmp/related-panel.png', hostId: 'host_remote' });
    const [stored] = proofFiles();
    expect(proofFiles()).toEqual([{ id: stored!.id, decisionId: review.id, name: 'related-panel.png' }]);
    expect(review.review!.proof).toMatchObject({
      checkedBy: { threadId: 'worker', title: 'Fix ranking' },
      note: 'Walked both steps as the test admin',
      screenshots: [{ id: stored!.id, name: 'related-panel.png', mimeType: 'image/png', sizeBytes: PNG.byteLength }],
    });
    // The card loads the file from the plugin's route; a range request returns only the bytes it names.
    const file = (range?: string, id = stored!.id) =>
      harness.behavior.fetchHttp(
        'GET',
        proofFileUrl(id).replace('/api/v1/plugins/agent-harness/http', ''),
        range ? { headers: { range } } : undefined,
      );
    const whole = await file();
    expect([whole.status, whole.headers.get('content-type'), whole.headers.get('accept-ranges')]).toEqual([
      200,
      'image/png',
      'bytes',
    ]);
    expect([...new Uint8Array(await whole.arrayBuffer())]).toEqual([...PNG]);
    const part = await file('bytes=2-5');
    expect([part.status, part.headers.get('content-range'), [...new Uint8Array(await part.arrayBuffer())]]).toEqual([
      206,
      `bytes 2-5/${PNG.byteLength}`,
      [...PNG.slice(2, 6)],
    ]);
    expect([...new Uint8Array(await (await file('bytes=-3')).arrayBuffer())]).toEqual([...PNG.slice(-3)]);
    expect([(await file(`bytes=${PNG.byteLength}-`)).status, (await file(undefined, 'missing')).status]).toEqual([
      416, 404,
    ]);
    expect(Date.now() - review.review!.proof!.checkedAt).toBeGreaterThan(4 * 60_000);
    expect(review.options).toEqual([]);
    const plain = (await call('addDecision', { threadId: 'pm', question: 'Which index to keep?' })) as Decision;
    expect(plain.review).toBeNull();
    const rpcProof = { screenshots: ['/tmp/related-panel.png'] };
    const rpcReasons = { change: reasons[1], why: reasons[3], ask: reasons[5] };
    await expect(
      call('addDecision', {
        threadId: 'pm',
        question: 'RPC review',
        review: { url: 'https://x.example', where: 'staging', steps: [], proof: rpcProof, ...rpcReasons },
      }),
    ).rejects.toThrow();
    await expect(
      call('addDecision', {
        threadId: 'pm',
        question: 'RPC review',
        review: {
          url: 'https://x.example',
          where: 'staging',
          steps: ['A concrete step with enough words'],
          proof: rpcProof,
          ...rpcReasons,
        },
        options: [{ label: 'Yes' }],
      }),
    ).rejects.toThrow('fixed answers');
    // The gate is in the server, not only the command: an RPC caller cannot record a review without proof either.
    await expect(
      call('addDecision', {
        threadId: 'pm',
        question: 'RPC review',
        review: {
          url: 'https://x.example',
          where: 'staging',
          steps: ['A concrete step with enough words'],
          ...rpcReasons,
        },
      }),
    ).rejects.toThrow();
    await expect(
      call('addDecision', {
        threadId: 'pm',
        question: 'RPC review',
        review: {
          url: 'https://x.example',
          where: 'staging',
          steps: ['A concrete step with enough words'],
          proof: { screenshots: [] },
          ...rpcReasons,
        },
      }),
    ).rejects.toThrow();

    // A script can tell reviews from decisions, and which machine holds the open review.
    const reviews = JSON.parse((await run(['list', '--kind', 'review', '--json'])).stdout) as ListedDecision[];
    expect(reviews.map((item) => [item.id, item.threadId, item.hostId, item.hostName, item.review?.url])).toEqual([
      [review.id, 'worker', 'host_remote', 'remote-box', 'https://staging.example.com/customers/123'],
    ]);
    expect(
      (JSON.parse((await run(['list', '--kind', 'decision', '--json'])).stdout) as ListedDecision[]).map((item) => [
        item.id,
        item.hostName,
      ]),
    ).toEqual([[plain.id, 'Laptop']]);
    expect(await call('decisions', {})).toHaveLength(2);
    const text = (await run(['list'])).stdout;
    expect(text).toContain(`${review.id} [review] Related accounts panel on the customer profile`);
    expect(text).toContain('machine: remote-box');
    expect(text).toContain('link: https://staging.example.com/customers/123');
    expect(text).toContain('step 2: Click Hide on the first account; the row disappears and the count drops to two.');

    // The result goes to the asking thread, named as a product review.
    expect((await run(['list'])).stdout).toMatch(
      /checked: \dm ago by "Fix ranking", 1 screenshot \(Walked both steps as the test admin\)/,
    );
    // Images the user pasted go with the message, as BB sends an image attached in chat.
    await expect(
      call('decideDecision', {
        id: review.id,
        answer: 'Needs changes',
        notify: false,
        images: [{ path: 'attachments/shot.png' }],
      }),
    ).rejects.toThrow('Images can only be sent');
    const decided = (await call('decideDecision', {
      id: review.id,
      answer: 'Needs changes\n\nFeedback: The count does not update.',
      decidedBy: 'user',
      images: [{ path: 'attachments/shot-1.png', name: 'shot-1.png' }, { path: 'attachments/shot-2.png' }],
    })) as Decision;
    expect(decided).toMatchObject({ status: 'decided', delivered: true });
    expect(decided.answer).toBe('Needs changes\n\nFeedback: The count does not update.\n\n(2 images attached)');
    expect(sent.at(-1)!.images).toEqual([{ path: 'attachments/shot-1.png' }, { path: 'attachments/shot-2.png' }]);
    expect(sent.at(-1)!.threadId).toBe('worker');
    expect(sent.at(-1)!.text).toContain(
      `[Product review ${review.id} answered by the user]\nReviewed: Related accounts panel on the customer profile\nLink: https://staging.example.com/customers/123\nResult: Needs changes\n\nFeedback: The count does not update.`,
    );
    expect(sent.at(-1)!.text).toContain('record a new product review item');
    expect(JSON.parse((await run(['list', '--kind', 'review', '--json'])).stdout)).toEqual([]);
    // An answered review keeps its proof. A withdrawn one takes its proof with it.
    expect(proofFiles()).toHaveLength(1);
    const add = async (question: string) =>
      JSON.parse(
        (await run(['add', '--question', question, ...reasons, ...url, ...where, ...step, '--json'], 'worker')).stdout,
      ) as Decision;
    const dropped = await add('A second panel');
    expect(dropped.id).toMatch(/^dec_/);
    expect(proofFiles().map((row) => row.decisionId)).toEqual([review.id, dropped.id]);
    await run(['withdraw', dropped.id]);
    expect(proofFiles().map((row) => row.decisionId)).toEqual([review.id]);
    // The card's Dismiss holds the review for its Undo: it leaves every list, keeps its proof, and comes back as it was.
    const held = await add('A third panel');
    expect(await call('withdrawDecision', { id: held.id, undoable: true })).toEqual({ withdrawn: true });
    expect(((await call('decisions', { status: 'all' })) as ListedDecision[]).map((item) => item.id)).not.toContain(
      held.id,
    );
    expect((await run(['show', held.id])).exitCode).not.toBe(0);
    expect(proofFiles().map((row) => row.decisionId)).toEqual([review.id, held.id]);
    expect(await call('restoreDecision', { id: held.id })).toEqual(held);
    expect(((await call('decisions', {})) as ListedDecision[]).map((item) => item.id)).toContain(held.id);
    await expect(call('restoreDecision', { id: held.id })).rejects.toThrow('can no longer be put back');
    // After the time to undo it cannot come back, and the next dismissal deletes its proof.
    await call('withdrawDecision', { id: held.id, undoable: true });
    setSystemTime(new Date(Date.now() + UNDO_MS));
    await expect(call('restoreDecision', { id: held.id })).rejects.toThrow('A dismissed item is kept for 10 minutes.');
    const next = await add('A fourth panel');
    await call('withdrawDecision', { id: next.id, undoable: true });
    expect(proofFiles().map((row) => row.decisionId)).toEqual([review.id, next.id]);
  } finally {
    setSystemTime();
    await harness.lifecycle.dispose();
  }
});

test('a new product review says what changed, why and what the user is asked', async () => {
  const { bb, harness, images } = host();
  images.set('/tmp/rows.png', {
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]),
    modifiedAtMs: Date.now(),
  });
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const run = (argv: string[], threadId = 'worker') => harness.behavior.runCli(['decisions', ...argv], { threadId });
    const base = [
      'add',
      '--question',
      'Reasons on search results',
      '--review-url',
      'https://staging.example.com/search',
      '--review-where',
      'staging, signed in as the test admin',
      '--review-step',
      'Search for invoices; each result shows a reason that names a field.',
      '--proof-screenshot',
      '/tmp/rows.png',
    ];

    // The refusal is all a thread with old skill text sees, so it names each missing option, what belongs in it, and where the rules are.
    const refused = await run(base);
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toContain(
      'a product review is missing 3 required options:\n  --review-change: what the user will see that is different from before',
    );
    expect(refused.stderr).toContain('\n  --review-why: the problem this solves or the goal it serves');
    expect(refused.stderr).toContain('\n  --review-ask: what the user should judge, and what each answer does');
    expect(refused.stderr).toContain('section "Say what changed, why, and what you need"');
    expect(refused.stderr).toContain("Example: --review-change '");
    const one = await run([...base, ...REASONS.slice(0, 4)]);
    expect(one.stderr).toContain('missing 1 required option:\n  --review-ask: ');
    // A reason too short to be a sentence is refused under the option's own name.
    const short = await run([...base, ...REASONS.slice(0, 2), '--review-why', 'gap 3', ...REASONS.slice(4)]);
    expect(short.exitCode).not.toBe(0);
    expect(short.stderr).toContain('--review-why: must say the problem this solves or the goal it serves');
    expect(short.stderr).toContain('at least 40 characters');
    expect(await call('decisions', {})).toEqual([]);

    // A product review takes no ADR option here: the harness has no ADR store to check it against.
    expect((await run([...base, ...REASONS, '--review-adr', 'billing :: Decision Log'])).exitCode).not.toBe(0);
    expect(await call('decisions', {})).toEqual([]);

    const added = await run([...base, ...REASONS, '--json']);
    expect(added.exitCode).toBe(0);
    const review = JSON.parse(added.stdout) as Decision;
    expect(review.review).toMatchObject({ change: REASONS[1], why: REASONS[3], ask: REASONS[5] });
    const shown = (await run(['show', review.id])).stdout;
    expect(shown).toContain(`what changed: ${REASONS[1]}`);
    expect(shown).toContain(`needed from the user: ${REASONS[5]}`);

    // A number from the plan in the title or the reason gets a note, never a refusal: "Phase 2" can be a product's own name.
    const numbered = await run([
      ...base.slice(0, 2),
      'Show payment status on invoices (gap 3)',
      ...base.slice(3),
      ...REASONS,
    ]);
    expect(numbered.exitCode).toBe(0);
    expect(numbered.stderr).toContain(
      'Note: "gap 3" in the title or in --review-why reads like a number from your plan',
    );
    expect((await run([...base, ...REASONS])).stderr ?? '').toBe('');
    expect(['Closes gap 3', 'item #2 of the list', 'step 4 of the plan', 'Phase 2 rollout'].map(planNumber)).toEqual([
      'gap 3',
      'item #2',
      'step 4 of the plan',
      'Phase 2',
    ]);
    expect(['Step 2 shows the status line', 'the 3 gaps', 'Invoices v2'].map(planNumber)).toEqual([null, null, null]);

    // The owning thread adds the texts to a review that was recorded without them. Only what it passes changes.
    const old = (await call('addDecision', {
      threadId: 'worker',
      question: 'Older review',
      review: {
        url: 'https://x.example/old',
        where: 'staging',
        steps: ['Open the page and read the first row of reasons.'],
        proof: { screenshots: ['/tmp/rows.png'] },
        change: REASONS[1],
        why: REASONS[3],
        ask: REASONS[5],
      },
    })) as Decision;
    await bb.storage.kv.set(`decision:${old.id}`, {
      ...old,
      review: { ...old.review, change: undefined, why: undefined, ask: undefined },
    });
    expect((await run(['show', old.id])).stdout).toContain(
      `no reason given: add it with bb agent-harness decisions review ${old.id} --review-change`,
    );
    expect((await run(['review', old.id])).stderr).toContain('nothing to change: pass at least one of --review-change');
    const partly = await run(['review', old.id, '--review-change', REASONS[1]!]);
    expect(partly.stdout).toBe(`Updated product review ${old.id}. Still missing: --review-why, --review-ask.`);
    const full = await run(['review', old.id, '--review-why', REASONS[3]!, '--review-ask', REASONS[5]!, '--json']);
    expect((JSON.parse(full.stdout) as Decision).review).toMatchObject({
      change: REASONS[1],
      why: REASONS[3],
      ask: REASONS[5],
    });
    expect((await run(['review', old.id, '--review-why', 'too short'])).stderr).toContain('--review-why: must say');
    // A decision, and a review that is already answered, have no card to change.
    const plain = (await call('addDecision', { threadId: 'pm', question: 'Which index to keep?' })) as Decision;
    expect((await run(['review', plain.id, '--review-change', REASONS[1]!])).stderr).toContain(
      'is a decision, not a product review',
    );
    await call('decideDecision', { id: old.id, answer: 'Looks good', decidedBy: 'user' });
    expect((await run(['review', old.id, '--review-change', REASONS[1]!])).stderr).toContain('already answered');
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('proof can be a screen recording for each of two screens, with the second at which each step starts', async () => {
  const { bb, harness, images, proofFiles } = host();
  const MP4 = new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, ...new Array(40).fill(1)]);
  const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...new Array(40).fill(2)]);
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  expect([videoType(MP4), videoType(WEBM), videoType(PNG)]).toEqual(['video/mp4', 'video/webm', null]);
  const now = Date.now();
  images.set('/tmp/v1.mp4', { bytes: MP4, modifiedAtMs: now - 60_000 });
  images.set('/tmp/v2.webm', { bytes: WEBM, modifiedAtMs: now - 30_000 });
  images.set('/tmp/v3.mp4', { bytes: MP4, modifiedAtMs: now });
  images.set('/tmp/shot.png', { bytes: PNG, modifiedAtMs: now });
  images.set('/tmp/old.mp4', { bytes: MP4, modifiedAtMs: now - 3 * 60 * 60_000 });
  images.set('/tmp/big.mp4', { bytes: new Uint8Array([...MP4, ...new Uint8Array(10_000_000)]), modifiedAtMs: now });
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const run = (argv: string[], threadId = 'worker') => harness.behavior.runCli(['decisions', ...argv], { threadId });
    const base = [
      'add',
      '--question',
      'Payment line on the invoice page',
      '--review-url',
      'https://staging.example.com/today',
      '--review-where',
      'staging, signed in as the test admin',
      ...REASONS,
      '--review-step',
      'Open Today; the 10:00 AM row shows Room accepted under the location.',
      '--review-step',
      'Scroll to 11:30 AM; the row shows Room has not answered yet.',
    ];
    const v1 = ['--proof-video', 'V1 Today :: /tmp/v1.mp4'],
      v2 = ['--proof-video', 'V2 Today :: /tmp/v2.webm'];
    const refusals: [string[], string][] = [
      [[], '--proof-screenshot or --proof-video: '],
      [['--proof-link', 'Walkthrough :: https://example.com/walk'], '--proof-screenshot or --proof-video: '],
      [['--proof-video', '/tmp/v1.mp4'], "--proof-video is '<label> :: /tmp/walk/after.mp4'"],
      [['--proof-video', 'Shot :: /tmp/shot.png'], 'is not an MP4 or WebM file. Convert it: ffmpeg'],
      [['--proof-video', 'Old :: /tmp/old.mp4'], 'record them again'],
      [['--proof-video', 'Big :: /tmp/big.mp4'], 'the limit is 10000000. Record at 1024x640'],
      [['--proof-video', 'Gone :: /tmp/gone.mp4'], 'Could not read the proof video /tmp/gone.mp4'],
      [[...v1, '--proof-video', 'v1 today :: /tmp/v3.mp4'], 'Two proof videos have the same label'],
      [[...v1, ...v2, '--proof-video', 'Third :: /tmp/v3.mp4'], 'review.proof.videos'],
      [[...v1, ...v2, '--proof-step-at', 'V1 Today :: 1.5,6.9'], 'Give --proof-step-at for every video or for none'],
      [[...v1, '--proof-step-at', 'V1 Today :: 1.5'], 'have 1 number, but the review has 2 steps'],
      [[...v1, '--proof-step-at', 'V1 Today :: 6.9,1.5'], 'must rise'],
      [[...v1, '--proof-step-at', 'V1 Today :: 1.5,soon'], 'must be seconds separated by commas'],
      [
        [...v1, '--proof-step-at', 'V2 Today :: 1.5,6.9'],
        'names the video "V2 Today", but no --proof-video has that label',
      ],
      [[...v1, '--proof-link', 'Walkthrough :: ftp://example.com/walk'], 'review.proof.links.0.url'],
    ];
    for (const [argv, reason] of refusals) {
      const refused = await run([...base, ...argv]);
      expect([argv, refused.exitCode !== 0]).toEqual([argv, true]);
      expect(refused.stderr).toContain(reason);
    }
    expect(proofFiles()).toEqual([]);
    expect(await call('decisions', {})).toEqual([]);

    // Videos alone are proof. Each keeps its label and its step times; the files go to the proof store.
    const added = await run([
      ...base,
      ...v1,
      ...v2,
      '--proof-step-at',
      'V1 Today :: 1.5, 6.9',
      '--proof-step-at',
      'v2 today :: 2,8.25',
      '--proof-link',
      'Walkthrough :: https://example.com/walk',
      '--json',
    ]);
    expect(added.exitCode).toBe(0);
    const review = JSON.parse(added.stdout) as Decision;
    const files = proofFiles();
    expect(files.map((file) => [file.decisionId, file.name])).toEqual([
      [review.id, 'v1.mp4'],
      [review.id, 'v2.webm'],
    ]);
    expect(review.review!.proof).toMatchObject({
      screenshots: [],
      links: [{ label: 'Walkthrough', url: 'https://example.com/walk' }],
      checkedBy: { threadId: 'worker' },
      videos: [
        {
          id: files[0]!.id,
          label: 'V1 Today',
          name: 'v1.mp4',
          mimeType: 'video/mp4',
          sizeBytes: MP4.byteLength,
          stepAt: [1.5, 6.9],
        },
        {
          id: files[1]!.id,
          label: 'V2 Today',
          name: 'v2.webm',
          mimeType: 'video/webm',
          sizeBytes: WEBM.byteLength,
          stepAt: [2, 8.25],
        },
      ],
    });
    // The newest file dates the proof.
    expect(Math.abs(review.review!.proof!.checkedAt - (now - 30_000))).toBeLessThan(5);
    expect((await run(['list'])).stdout).toMatch(
      /checked: <1m ago by "Fix ranking", 2 videos\n {2}proof link: Walkthrough https:\/\/example\.com\/walk/,
    );
    // A seek in the player is a range request.
    const part = await harness.behavior.fetchHttp(
      'GET',
      proofFileUrl(files[0]!.id).replace('/api/v1/plugins/agent-harness/http', ''),
      { headers: { range: 'bytes=4-7' } },
    );
    expect([part.status, part.headers.get('content-type'), new TextDecoder().decode(await part.arrayBuffer())]).toEqual(
      [206, 'video/mp4', 'ftyp'],
    );

    // A new recording replaces the old ones, and their files go.
    const again = await run(['review', review.id, '--proof-video', 'V2 Today :: /tmp/v3.mp4', '--json']);
    expect(again.exitCode).toBe(0);
    expect((JSON.parse(again.stdout) as Decision).review!.proof).toMatchObject({
      videos: [{ label: 'V2 Today', name: 'v3.mp4', stepAt: [] }],
      links: [{ label: 'Walkthrough' }],
    });
    expect(proofFiles().map((file) => file.name)).toEqual(['v3.mp4']);
    expect((await run(['review', review.id, '--proof-video', 'V2 Today :: /tmp/shot.png'])).stderr).toContain(
      'is not an MP4 or WebM file',
    );
    expect(proofFiles().map((file) => file.name)).toEqual(['v3.mp4']);

    // A screenshot and a video together: the screenshot stays when the video is replaced.
    const both = JSON.parse(
      (
        await run([
          'add',
          '--question',
          'Room line, with a screenshot',
          ...base.slice(3),
          '--proof-screenshot',
          '/tmp/shot.png',
          ...v1,
          '--json',
        ])
      ).stdout,
    ) as Decision;
    expect(both.review!.proof).toMatchObject({
      screenshots: [{ name: 'shot.png' }],
      videos: [{ label: 'V1 Today', stepAt: [] }],
    });
    await run(['review', both.id, ...v2]);
    expect(
      proofFiles()
        .filter((file) => file.decisionId === both.id)
        .map((file) => file.name)
        .sort(),
    ).toEqual(['shot.png', 'v2.webm']);
    await run(['withdraw', both.id]);
    expect(proofFiles().map((file) => file.name)).toEqual(['v3.mp4']);
  } finally {
    await harness.lifecycle.dispose();
  }
});

test("a review's screenshots are replaced in place, with the swap on the card and the old files closed", async () => {
  const { bb, harness, images, proofFiles } = host();
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(32).fill(3)]);
  const now = Date.now();
  images.set('/tmp/stale-panel.png', { bytes: PNG, modifiedAtMs: now - 10 * 60_000 });
  for (const [name, age] of [
    ['/tmp/panel-fixed.png', 60_000],
    ['/tmp/panel-fixed-2.png', 30_000],
    ['/tmp/shot-1.png', 60_000],
    ['/tmp/shot-2.png', 60_000],
    ['/tmp/shot-3.png', 60_000],
    ['/tmp/shot-4.png', 60_000],
    ['/tmp/shot-5.png', 60_000],
  ] as const)
    images.set(name, { bytes: PNG, modifiedAtMs: now - age });
  images.set('/tmp/notes.png', { bytes: new TextEncoder().encode('text, not a picture'), modifiedAtMs: now });
  images.set('/tmp/old-panel.png', { bytes: PNG, modifiedAtMs: now - 3 * 60 * 60_000 });
  images.set('/tmp/huge-panel.png', {
    bytes: new Uint8Array([...PNG, ...new Uint8Array(4_000_000)]),
    modifiedAtMs: now,
  });
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const run = (argv: string[], threadId = 'worker') => harness.behavior.runCli(['decisions', ...argv], { threadId });
    const base = [
      'add',
      '--question',
      'Related accounts panel on the customer profile',
      '--review-url',
      'https://staging.example.com/customers/123',
      '--review-where',
      'staging, signed in as the test admin',
      ...REASONS,
      '--review-step',
      'Open a customer profile and click Related accounts; the panel lists three accounts.',
    ];
    const added = await run([...base, '--proof-screenshot', '/tmp/stale-panel.png', '--json']);
    expect(added.exitCode).toBe(0);
    const review = JSON.parse(added.stdout) as Decision;
    const before = proofFiles();
    expect(before.map((file) => file.name)).toEqual(['stale-panel.png']);
    expect(review.review!.proof!.replacements).toEqual([]);
    // A record stored before the audit field existed still reads: it has no replacements until its pictures move.
    const older = {
      ...review,
      review: { ...review.review, proof: { ...review.review!.proof!, replacements: undefined } },
    };
    await bb.storage.kv.set(`decision:${review.id}`, older);
    expect(((await call('decisions', { id: review.id })) as ListedDecision[])[0]!.review!.proof!.replacements).toEqual(
      [],
    );

    // Each refusal comes before anything is saved: the review keeps the picture it had, and its file.
    const refused = async (argv: string[], reason: string) => {
      const result = await run(argv);
      expect([argv, result.exitCode !== 0]).toEqual([argv, true]);
      expect(result.stderr).toContain(reason);
      expect(proofFiles()).toEqual(before);
    };
    await refused(['review', review.id, '--proof-screenshot', '/tmp/notes.png'], 'is not a PNG, JPEG or WebP image');
    await refused(['review', review.id, '--proof-screenshot', '/tmp/old-panel.png'], 'Walk the steps again now');
    await refused(['review', review.id, '--proof-screenshot', '/tmp/huge-panel.png'], 'the limit is 4000000');
    await refused(['review', review.id, '--proof-screenshot', 'shot.png'], 'must be absolute');
    await refused(
      [
        'review',
        review.id,
        ...['/tmp/shot-1.png', '/tmp/shot-2.png', '/tmp/shot-3.png', '/tmp/shot-4.png', '/tmp/shot-5.png'].flatMap(
          (path) => ['--proof-screenshot', path],
        ),
      ],
      '--proof-screenshot: ',
    );
    // The gate is in the server too: a fifth picture, a stale one and one that is not an image are refused there.
    for (const [screenshots, reason] of [
      [
        ['/tmp/shot-1.png', '/tmp/shot-2.png', '/tmp/shot-3.png', '/tmp/shot-4.png', '/tmp/shot-5.png'],
        'rpc input validation failed',
      ],
      [['/tmp/old-panel.png'], 'Walk the steps again now'],
      [['/tmp/notes.png'], 'is not a PNG, JPEG or WebP image'],
    ] as const)
      await expect(call('setReviewDetails', { id: review.id, screenshots: [...screenshots] })).rejects.toThrow(reason);
    expect(proofFiles()).toEqual(before);

    // Nothing to change is still a refusal, and a plain decision has no card to change.
    await refused(['review', review.id], 'nothing to change: pass at least one of');

    // The replacement is read on the review's thread machine, stored, and the old file is closed only after the save.
    const replaced = await run(['review', review.id, '--proof-screenshot', '/tmp/panel-fixed.png']);
    expect(replaced.exitCode).toBe(0);
    expect(replaced.stdout).toBe(
      `Updated product review ${review.id}. Replaced 1 picture; the card says so, and names the thread that did it.`,
    );
    const after = JSON.parse((await run(['show', review.id, '--json'])).stdout) as Decision;
    const [fixed] = proofFiles();
    expect(proofFiles()).toEqual([{ id: fixed!.id, decisionId: review.id, name: 'panel-fixed.png' }]);
    expect(after.review!.proof).toMatchObject({
      screenshots: [{ id: fixed!.id, name: 'panel-fixed.png', mimeType: 'image/png', sizeBytes: PNG.byteLength }],
      checkedBy: { threadId: 'worker' },
      replacements: [{ threadId: 'worker', screenshots: 1 }],
    });
    expect(after.review!.proof!.replacements).toHaveLength(1);
    expect(Date.now() - after.review!.proof!.replacements[0]!.at).toBeLessThan(5_000);
    // The new picture is served while the old one is gone, so the card is never blank.
    const fetchProof = (id: string) =>
      harness.behavior.fetchHttp('GET', proofFileUrl(id).replace('/api/v1/plugins/agent-harness/http', ''));
    expect((await fetchProof(fixed!.id)).status).toBe(200);
    expect((await fetchProof(before[0]!.id)).status).toBe(404);

    // An edit that names no picture leaves the picture, its file and its record of replacement alone.
    const textOnly = await run(['review', review.id, '--review-why', REASONS[3]!, '--json']);
    expect(textOnly.exitCode).toBe(0);
    const edited = JSON.parse(textOnly.stdout) as Decision;
    expect(edited.review!.proof).toEqual(after.review!.proof);
    expect(proofFiles().map((file) => file.name)).toEqual(['panel-fixed.png']);

    // Each replacement is recorded newest first, and the list stops at five.
    for (const [index, path] of [
      '/tmp/panel-fixed-2.png',
      '/tmp/shot-1.png',
      '/tmp/shot-2.png',
      '/tmp/shot-3.png',
      '/tmp/shot-4.png',
      '/tmp/shot-5.png',
    ].entries()) {
      const again = await run(['review', review.id, '--proof-screenshot', path, '--json']);
      expect([index, again.exitCode]).toEqual([index, 0]);
    }
    const capped = JSON.parse((await run(['show', review.id, '--json'])).stdout) as Decision;
    expect(capped.review!.proof!.replacements).toHaveLength(5);
    expect(capped.review!.proof!.replacements[0]!.at).toBeGreaterThanOrEqual(capped.review!.proof!.replacements[4]!.at);
    expect(capped.review!.proof!.screenshots.map((file) => file.name)).toEqual(['shot-5.png']);
    expect(proofFiles().map((file) => file.name)).toEqual(['shot-5.png']);

    // The same field through the RPC, then read back and answered: the round trip a script makes.
    const viaRpc = (await call('setReviewDetails', { id: review.id, screenshots: ['/tmp/shot-4.png'] })) as Decision;
    expect(viaRpc.review!.proof!.screenshots).toMatchObject([{ name: 'shot-4.png' }]);
    expect(viaRpc.review!.proof!.replacements[0]).toMatchObject({ threadId: 'worker', screenshots: 1 });
    expect(proofFiles().map((file) => file.name)).toEqual(['shot-4.png']);
    expect((await run(['show', review.id])).stdout).toContain('checked:');
    expect((await call('decideDecision', { id: review.id, answer: 'Looks good', decidedBy: 'user' })).status).toBe(
      'decided',
    );
    // An answered review keeps the pictures it ended with, and refuses a new one.
    const closed = await run(['review', review.id, '--proof-screenshot', '/tmp/shot-1.png']);
    expect(closed.exitCode).not.toBe(0);
    expect(closed.stderr).toContain('already answered');
    expect(proofFiles().map((file) => file.name)).toEqual(['shot-4.png']);

    // A review recorded before proof was required has nothing to replace: proof is recorded with the review.
    const old = (await call('addDecision', {
      threadId: 'worker',
      question: 'Recorded before proof was required',
      review: {
        url: 'https://staging.example.com/old',
        where: 'staging',
        steps: ['Open the page and read the first row.'],
        proof: { screenshots: ['/tmp/panel-fixed.png'] },
        change: REASONS[1],
        why: REASONS[3],
        ask: REASONS[5],
      },
    })) as Decision;
    await bb.storage.kv.set(`decision:${old.id}`, { ...old, review: { ...old.review, proof: null } });
    const unproven = await run(['review', old.id, '--proof-screenshot', '/tmp/shot-1.png']);
    expect(unproven.exitCode).not.toBe(0);
    expect(unproven.stderr).toContain('has no proof yet, so there is no screenshot to replace');
    expect(await call('withdrawDecision', { id: old.id })).toEqual({ withdrawn: true });
  } finally {
    await harness.lifecycle.dispose();
  }
});

test("decisions sort by blocking, then their PM's goals; one decision can name its own goal by ID", async () => {
  const goal = (id: string, owner: string | null, text: string, extra: Partial<FakeGoal> = {}): FakeGoal => ({
    id,
    owner,
    text,
    lower: false,
    status: 'none',
    ...extra,
  });
  let goals: FakeGoal[] | null = [goal('g1', null, 'Slack migration: finish moving channels')];
  const { bb, harness } = host({ goals: () => goals });
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const run = (argv: string[], threadId?: string) =>
      harness.behavior.runCli(['decisions', ...argv], threadId ? { threadId } : {});
    const add = async (threadId: string, question: string, extra: object = {}) =>
      ((await call('addDecision', { threadId, question, ...extra })) as Decision).id;
    // Oldest first: a loose decision, one under PM: Search, a blocking loose one, and one the Chief of Staff's own helper asked.
    const loose = await add('loose', 'Rename the repo?');
    await Bun.sleep(2);
    const search = await add('worker', 'Ship the new ranking?');
    await Bun.sleep(2);
    const blocking = await add('loose', 'Which name?', { blocking: true });
    await Bun.sleep(2);
    const chief = await add('chief', 'Close the idle machines?');
    const listed = async () => (await call('decisions', {})) as ListedDecision[];
    const order = async () =>
      (await listed()).map((item) => [item.id, item.goal?.label ?? null, item.goal?.lower ?? null]);
    // No PM owns a goal: blocking, then oldest. An Unowned goal gives no pill.
    expect(await order()).toEqual([
      [blocking, null, null],
      [loose, null, null],
      [search, null, null],
      [chief, null, null],
    ]);

    // PM: Search owns one goal: its decisions show it, in a few words, and sort after blocking.
    goals = [...goals, goal('g2', 'pm', 'Search redesign: make search start an agent chat in its own unit.')];
    expect(await order()).toEqual([
      [blocking, null, null],
      [search, 'Search redesign', false],
      [loose, null, null],
      [chief, null, null],
    ]);
    expect((await listed()).find((item) => item.id === search)!.goal).toEqual({
      label: 'Search redesign',
      lower: false,
      source: 'pm',
      detail: 'g2: Search redesign: make search start an agent chat in its own unit.',
    });
    // Several open goals: the pill counts them and the detail lists each. A goal marked done no longer counts.
    goals = [
      ...goals,
      goal('g3', 'pm', 'Report by Thursday on the before and after of search behavior changes'),
      goal('g4', 'pm', 'Old', { status: 'done' }),
    ];
    expect((await listed()).find((item) => item.id === search)!.goal).toMatchObject({
      label: '2 goals',
      detail:
        'g2: Search redesign: make search start an agent chat in its own unit.\ng3: Report by Thursday on the before and after of search behavior changes',
    });
    // A lower-priority goal sorts below a main goal and above no goal. The nearest PM with goals wins.
    goals = [...goals, goal('g5', 'chief', 'Guardrails review', { lower: true })];
    expect(await order()).toEqual([
      [blocking, null, null],
      [search, '2 goals', false],
      [chief, 'Guardrails review', true],
      [loose, null, null],
    ]);

    // One decision can name its own goal by ID, or say it serves none. The goal must exist.
    expect((await run(['goal', loose, '--goal', 'g1'])).stdout).toBe(`${loose}: tied to g1.`);
    expect((await run(['goal', search, '--none'])).stdout).toBe(`${search}: serves no goal.`);
    expect((await run(['goal', search, '--goal', 'g99'])).stderr).toContain('Goal g99 not found');
    expect((await run(['goal', search, '--goal', 'Search'])).stderr).toContain('must be a goal ID such as g12');
    expect((await run(['goal', search, '--goal', 'g1', '--none'])).exitCode).not.toBe(0);
    expect(await order()).toEqual([
      [blocking, null, null],
      [loose, 'Slack migration', false],
      [chief, 'Guardrails review', true],
      [search, null, null],
    ]);
    expect((await listed()).find((item) => item.id === loose)!.goal?.source).toBe('decision');
    expect((await run(['goal', search, '--inherit'])).stdout).toBe(`${search}: uses its PM's goals.`);
    expect((await run(['list'])).stdout).toContain(
      'goal: g1: Slack migration: finish moving channels (set on this decision)',
    );
    expect((await run(['list'])).stdout).toContain("goal: g5: Guardrails review (lower priority) (its PM's)");
    // A goal can be set when the decision is recorded.
    const tagged = JSON.parse(
      (await run(['add', '--question', 'Tagged at birth?', '--goal', 'g3', '--json'], 'worker')).stdout,
    ) as Decision;
    expect(tagged.goalOverride).toEqual({ goalId: 'g3' });
    expect(
      (
        JSON.parse(
          (await run(['add', '--question', 'Serves nothing?', '--no-goal', '--json'], 'worker')).stdout,
        ) as Decision
      ).goalOverride,
    ).toEqual({ goalId: null });
    expect((await run(['add', '--question', 'Bad goal?', '--goal', 'g42'], 'worker')).stderr).toContain(
      'Goal g42 not found',
    );
    await call('withdrawDecision', { id: tagged.id });

    // The user removes the goal a decision named: its PM's goals apply again.
    goals = goals.filter((item) => item.id !== 'g1');
    expect((await listed()).find((item) => item.id === loose)!.goal).toBeNull();
    // A tag stored before goals had IDs reads as no tag.
    const old = (await bb.storage.kv.get(`decision:${search}`)) as Decision;
    await bb.storage.kv.set(`decision:${search}`, {
      ...old,
      goalOverride: { label: 'Customer search', lower: false, weekOf: '2026-11-30' },
    });
    expect((await listed()).find((item) => item.id === search)!.goal?.label).toBe('2 goals');

    // With the goals unreadable, nothing is tagged and nothing breaks.
    goals = null;
    expect((await order()).filter((row) => row[1] !== null)).toEqual([]);
    expect((await run(['goal', search, '--goal', 'g2'])).stderr).toContain('cannot be read');
    expect(await call('decisions', {})).toHaveLength(5);
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('bb agent-harness decisions show reads one decision by its ID, open or decided, however old', async () => {
  const { bb, harness } = host();
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const run = (argv: string[]) => harness.behavior.runCli(['decisions', ...argv], {});
    const first = (await call('addDecision', { threadId: 'worker', question: 'The first question?' })) as Decision;
    await call('decideDecision', { id: first.id, answer: 'Yes, do it', decidedBy: 'user' });
    // The log orders by time, so the first answer must be measurably older than the rest.
    await Bun.sleep(5);
    // Fifty-five newer decided items push the first one out of the listed 50.
    for (let index = 0; index < 55; index++) {
      const later = (await call('addDecision', { threadId: 'pm', question: `Later question ${index}?` })) as Decision;
      await call('decideDecision', { id: later.id, answer: 'Fine', notify: false });
    }
    const open = (await call('addDecision', { threadId: 'worker', question: 'Still open?' })) as Decision;
    expect(
      ((await call('decisions', { status: 'decided' })) as ListedDecision[]).some((item) => item.id === first.id),
    ).toBe(false);
    const shown = await run(['show', first.id]);
    expect(shown.stdout).toContain(`${first.id} The first question?`);
    expect(shown.stdout).toContain('decided: Yes, do it');
    expect(shown.stdout).toContain('asked by "Fix ranking" (worker)');
    // An ID pasted with words or punctuation around it still resolves.
    expect((await run(['show', `(${open.id}),`])).stdout).toContain(`${open.id} Still open?`);
    expect((JSON.parse((await run(['show', open.id, '--json'])).stdout) as ListedDecision).pmThreadIds).toEqual([
      'pm',
      'chief',
    ]);
    const missing = await run(['show', 'dec_00000000']);
    expect(missing.exitCode).not.toBe(0);
    expect(missing.stderr).toContain('decision dec_00000000 not found');
    expect((await call('decisions', { id: open.id, status: 'decided' })) as ListedDecision[]).toEqual([]);
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('a decision is archived with its asking thread, and comes back when the thread is restored', async () => {
  const { bb, harness } = host();
  const worker = TREE.worker!;
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const run = (argv: string[]) => harness.behavior.runCli(['decisions', ...argv], {});
    const ids = async (input: object = {}) =>
      ((await call('decisions', input)) as ListedDecision[]).map((item) => item.id);
    const kept = (await call('addDecision', { threadId: 'pm', question: 'Which index to keep?' })) as Decision;
    const gone = (await call('addDecision', {
      threadId: 'worker',
      question: 'Keep or delete the two tests?',
      blocking: true,
    })) as Decision;
    const review = (await call('addDecision', {
      threadId: 'worker',
      question: 'New settings page',
      review: {
        url: 'https://x.example/p',
        where: 'staging',
        steps: ['Open the page and click Save; a toast says Saved.'],
        proof: { screenshots: ['/tmp/shot.png'] },
      },
    }).catch(() => null)) as Decision | null;
    expect(review).toBeNull();
    expect(await ids()).toEqual([gone.id, kept.id]);

    // The thread is archived. Nothing is written to the decision; the listing reads the thread's state.
    worker.archivedAt = 7;
    await harness.behavior.emitThreadEvent('thread.archived', { thread: makeThreadResponse({ id: 'worker' }) });
    // The default list, the PM's subtree, and the review list are what waits on the user: the archived item is not in them.
    expect(await ids()).toEqual([kept.id]);
    expect(await ids({ pmThreadId: 'chief' })).toEqual([kept.id]);
    expect(JSON.parse((await run(['list', '--json'])).stdout).map((item: ListedDecision) => item.id)).toEqual([
      kept.id,
    ]);
    expect((await run(['list'])).stdout).not.toContain(gone.id);
    // "all" still returns it, marked, after the items that are really open. It is not lost.
    const all = (await call('decisions', { status: 'all' })) as ListedDecision[];
    expect(all.map((item) => [item.id, item.status, item.threadArchived])).toEqual([
      [kept.id, 'open', false],
      [gone.id, 'open', true],
    ]);
    expect((await run(['list', '--status', 'all'])).stdout).toContain(
      `${gone.id} [blocking] [archived with its thread] Keep or delete the two tests?`,
    );
    // show prints it and says why it is not open.
    const shown = (await run(['show', gone.id])).stdout;
    expect(shown).toContain('[archived with its thread]');
    expect(shown).toContain(
      'archived with its thread: the asking thread is archived or deleted, so this no longer waits on the user. Restoring the thread makes it open again.',
    );
    expect((JSON.parse((await run(['show', gone.id, '--json'])).stdout) as ListedDecision).threadArchived).toBe(true);
    expect(((await call('decisions', { id: gone.id })) as ListedDecision[])[0]).toMatchObject({
      id: gone.id,
      status: 'open',
      threadArchived: true,
    });
    // The stored decision is unchanged: restoring the thread makes it open again, in its old place.
    delete worker.archivedAt;
    await harness.behavior.emitThreadEvent('thread.unarchived', { thread: makeThreadResponse({ id: 'worker' }) });
    expect(await ids()).toEqual([gone.id, kept.id]);
    expect((await run(['show', gone.id])).stdout).not.toContain('archived with its thread');
    // A deleted thread counts the same way: its decision is kept, and reads as archived with it.
    delete (TREE as Record<string, unknown>).worker;
    await harness.behavior.emitThreadEvent('thread.deleted', { thread: makeThreadResponse({ id: 'worker' }) });
    expect(await ids()).toEqual([kept.id]);
    expect(((await call('decisions', { id: gone.id })) as ListedDecision[])[0]).toMatchObject({
      threadArchived: true,
      threadTitle: null,
      status: 'open',
    });
  } finally {
    TREE.worker = worker;
    delete worker.archivedAt;
    await harness.lifecycle.dispose();
  }
});

test('every listed item names the project of its asking thread, and only a gone thread has none', async () => {
  const { bb, harness } = host();
  const added: Record<string, (typeof TREE)[string]> = {
    feed: { title: 'PM: Feed', parentThreadId: null, projectId: 'project-feed' },
    feedworker: { title: 'Fix the feed ranking', parentThreadId: 'feed', projectId: 'project-feed' },
    oldfeed: { title: 'Old feed work', parentThreadId: 'feed', archivedAt: 5, projectId: 'project-feed' },
  };
  try {
    plugin(bb);
    Object.assign(TREE, added);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const run = (argv: string[]) => harness.behavior.runCli(['decisions', ...argv], {});
    const here = (await call('addDecision', { threadId: 'worker', question: 'Ship to everyone?' })) as Decision;
    const there = (await call('addDecision', {
      threadId: 'feedworker',
      question: 'Ship the feed ranking?',
    })) as Decision;
    const archived = (await call('addDecision', {
      threadId: 'oldfeed',
      question: 'Keep the old feed?',
    })) as Decision;
    // Open, decided, and archived with the asking thread: each names that thread's project.
    await call('decideDecision', { id: there.id, answer: 'Not yet', decidedBy: 'user' });
    const listed = (await call('decisions', { status: 'all' })) as ListedDecision[];
    expect(listed.map((item) => [item.id, item.projectId, item.threadArchived])).toEqual([
      [here.id, 'project-1', false],
      [archived.id, 'project-feed', true],
      [there.id, 'project-feed', false],
    ]);
    // --json carries it, so a script can group the list by project without a sidebar.
    const json = JSON.parse((await run(['list', '--json', '--status', 'all'])).stdout) as ListedDecision[];
    expect(json.map((item) => [item.id, item.projectId])).toEqual([
      [here.id, 'project-1'],
      [archived.id, 'project-feed'],
      [there.id, 'project-feed'],
    ]);
    // A deleted thread is gone, so nothing can say which project it was in; its item is kept with no project.
    delete TREE.feedworker;
    expect(
      ((await call('decisions', { status: 'all' })) as ListedDecision[]).find((item) => item.id === there.id),
    ).toMatchObject({ projectId: null, threadTitle: null });
  } finally {
    for (const id of Object.keys(added)) delete TREE[id];
    await harness.lifecycle.dispose();
  }
});

test('a decision asked by a hidden side chat is archived with that chat too', async () => {
  const { bb, harness, chats } = host();
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    // A side chat is a hidden fork of another thread. It can ask a decision like any thread.
    chats.set('side-chat', { sourceThreadId: 'pm', archivedAt: null, firstMessage: null });
    const asked = (await call('addDecision', {
      threadId: 'side-chat',
      question: 'Verify now, or wait for the new method?',
    })) as Decision;
    expect(((await call('decisions', {})) as ListedDecision[]).map((item) => [item.id, item.threadArchived])).toEqual([
      [asked.id, false],
    ]);
    chats.get('side-chat')!.archivedAt = 9;
    expect(await call('decisions', {})).toEqual([]);
    expect(
      ((await call('decisions', { status: 'all' })) as ListedDecision[]).map((item) => [item.id, item.threadArchived]),
    ).toEqual([[asked.id, true]]);
  } finally {
    await harness.lifecycle.dispose();
  }
});

test("an answer has no length limit of ours: 50,000 characters are stored and sent whole, and one over BB's record size is refused whole", async () => {
  const { bb, harness, sent } = host();
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    // A long answer the user typed: its first and last characters differ from the middle, so a cut at either end shows.
    const long = `START ${'The ranking must not change for signed-out users. '.repeat(1000)}END`;
    expect(long.length).toBeGreaterThan(50_000);
    const first = (await call('addDecision', {
      threadId: 'worker',
      question: 'What should the rollout do?',
    })) as Decision;
    const decided = (await call('decideDecision', { id: first.id, answer: long, decidedBy: 'user' })) as Decision;
    expect(decided).toMatchObject({ status: 'decided', delivered: true });
    expect(decided.answer).toBe(long);
    // The asking thread gets every character, and so does a later read of the stored decision.
    expect(sent.at(-1)!.text).toContain(`Answer: ${long}\n\n`);
    expect(
      ((await call('decisions', { status: 'all' })) as ListedDecision[]).find((item) => item.id === first.id)?.answer,
    ).toBe(long);

    // `bb agent-harness decisions decide` takes the same length.
    const second = (await call('addDecision', { threadId: 'worker', question: 'And the fallback?' })) as Decision;
    const cli = await harness.behavior.runCli(['decisions', 'decide', second.id, '--answer', long], {
      threadId: 'worker',
    });
    expect(cli.exitCode).toBe(0);
    expect(sent.at(-1)!.text).toContain(long);

    // A list as text shortens the long answer and says how to read all of it. `show` and `--json` give every character.
    const listed = await harness.behavior.runCli(['decisions', 'list', '--status', 'decided'], { threadId: 'worker' });
    expect(listed.stdout).toContain(
      `  decided: ${long.slice(0, 1000)}… (${long.length.toLocaleString('en-US')} characters; bb agent-harness decisions show ${first.id} prints the whole answer)`,
    );
    expect(listed.stdout).not.toContain(long);
    expect((await harness.behavior.runCli(['decisions', 'show', first.id], { threadId: 'worker' })).stdout).toContain(
      `  decided: ${long}`,
    );
    expect(
      (
        JSON.parse(
          (
            await harness.behavior.runCli(['decisions', 'list', '--status', 'decided', '--json'], {
              threadId: 'worker',
            })
          ).stdout,
        ) as ListedDecision[]
      ).find((item) => item.id === first.id)?.answer,
    ).toBe(long);

    // BB stores one decision as one value of at most 256 KiB. A longer answer is refused before anything is saved or sent.
    const third = (await call('addDecision', { threadId: 'worker', question: 'And the migration?' })) as Decision;
    const tooLong = 'x'.repeat(DECISION_RECORD_MAX_BYTES);
    const sentBefore = sent.length;
    await expect(call('decideDecision', { id: third.id, answer: tooLong, decidedBy: 'user' })).rejects.toThrow(
      /The answer is too long to store: it is 262,144 characters, and BB keeps at most 262,144 bytes .* Nothing was sent\./,
    );
    expect(sent).toHaveLength(sentBefore);
    expect(((await call('decisions', {})) as ListedDecision[]).find((item) => item.id === third.id)).toMatchObject({
      status: 'open',
      answer: null,
    });
    // The largest answer that fits is still accepted, so the limit is BB's size and nothing smaller.
    const room =
      DECISION_RECORD_MAX_BYTES -
      Buffer.byteLength(
        JSON.stringify({
          ...third,
          status: 'decided',
          answer: '',
          decidedBy: 'user',
          delivered: false,
          decidedAt: 1_800_000_000_000,
        }),
        'utf8',
      );
    expect(await call('decideDecision', { id: third.id, answer: 'x'.repeat(room), decidedBy: 'user' })).toMatchObject({
      status: 'decided',
    });
    // An error that repeats a stored answer shows only its start.
    await expect(call('decideDecision', { id: first.id, answer: 'Something else' })).rejects.toThrow(
      /already decided: START The ranking.{150,200}… \(5\d,\d{3} characters\)$/,
    );
  } finally {
    await harness.lifecycle.dispose();
  }
});

const pins = {
  candidateSha: 'a'.repeat(40),
  targetSha: 'b'.repeat(40),
  targetBranch: 'release/main',
  attemptId: 'run-42',
};
const mergeArgs = [
  '--merge-candidate',
  pins.candidateSha,
  '--merge-target-branch',
  pins.targetBranch,
  '--merge-target-sha',
  pins.targetSha,
  '--merge-attempt',
  pins.attemptId,
];

function mergeHost(failSend = false) {
  const { bb, harness, sent, images } = host({ failSend: () => failSend });
  images.set('/tmp/check.png', { bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), modifiedAtMs: Date.now() });
  plugin(bb);
  const run = (args: string[]) => harness.behavior.runCli(['decisions', ...args, '--json'], { threadId: 'worker' });
  const add = (args: string[] = mergeArgs, question = 'Result details') =>
    run([
      'add',
      '--question',
      question,
      '--review-url',
      'https://example.test/result',
      '--review-where',
      'local',
      '--review-step',
      'Open a result and check its details.',
      ...REASONS,
      '--proof-screenshot',
      '/tmp/check.png',
      '--proof-link',
      'Artifact :: https://example.test/notes',
      ...args,
    ]);
  const click = (input: unknown, site = 'same-origin') =>
    harness.behavior.fetchHttp('POST', '/review-merge', {
      headers: { 'content-type': 'application/json', origin: 'http://localhost', 'sec-fetch-site': site },
      body: JSON.stringify(input),
    });
  const show = async (id: string) => JSON.parse((await run(['show', id])).stdout) as Decision;
  const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<Decision>;
  return { harness, sent, run, add, click, show, call };
}

test('merge is opt-in, requires all four pins and cannot be approved by answer text or the generic RPC', async () => {
  const { harness, sent, add, run, call, click, show } = mergeHost();
  try {
    expect((await run(['add', '--question', 'Not a review', ...mergeArgs])).exitCode).not.toBe(0);
    for (const invalid of [
      mergeArgs.slice(0, -2),
      [...mergeArgs.slice(0, -1), 'bad\nattempt'],
      ['--merge-candidate', '1234567', ...mergeArgs.slice(2)],
      mergeArgs.map((x) => (x === pins.targetBranch ? '../main' : x)),
      mergeArgs.map((x) => (x === pins.targetSha ? pins.candidateSha : x)),
    ]) {
      expect((await add(invalid)).exitCode).not.toBe(0);
    }
    const plain = JSON.parse((await add([], 'Plain')).stdout);
    expect(plain.review).not.toHaveProperty('merge');
    const review = JSON.parse((await add()).stdout);
    const offer = review.review.merge;
    expect(offer.pins).toEqual(pins);
    expect(await show(review.id)).toMatchObject({ review: { merge: offer } });
    expect(JSON.parse((await add()).stdout).id).toBe(review.id);
    expect((await add(mergeArgs.map((x) => (x === pins.attemptId ? 'run-43' : x)))).exitCode).not.toBe(0);
    expect((await add([])).exitCode).not.toBe(0);
    expect((await click({ id: plain.id, offer })).status).toBe(409);
    expect((await click({ id: review.id, offer }, 'cross-site')).status).toBe(403);
    expect((await click({ id: review.id })).status).toBe(400);
    for (const id of [plain.id, review.id]) {
      expect((await run(['decide', id, '--answer', 'Looks good, merge'])).exitCode).not.toBe(0);
      await expect(call('decideDecision', { id, answer: 'Looks good, merge', decidedBy: 'user' })).rejects.toThrow();
      await expect(call('decideDecision', { id, answer: 'Looks good', mergeApproval: offer })).rejects.toThrow();
    }
    expect(sent).toHaveLength(0);
    for (const answer of ['Looks good', 'Needs changes\n\nFeedback: Looks good, merge']) {
      const {
        id,
        review: { merge },
      } = JSON.parse((await add(mergeArgs, answer)).stdout);
      const saved = await call('decideDecision', { id, answer, decidedBy: 'user' });
      expect(saved).not.toHaveProperty('mergeApproval');
      expect(sent.at(-1)!.text).not.toContain('Local merge approval:');
      expect((await click({ id, offer: merge })).status).toBe(409);
    }
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('only a current, exact click delivers once to the original thread, with immutable evidence', async () => {
  const { harness, sent, add, call, click, show } = mergeHost();
  try {
    const { id, review } = JSON.parse((await add()).stdout);
    await call('setDecisionBrief', { id, brief: '[Review artifact](https://example.test/notes)' });
    expect((await click({ id, offer: review.merge })).status).toBe(409);
    const before = await show(id);
    await call('withdrawDecision', { id, undoable: true });
    expect((await click({ id, offer: before.review!.merge })).status).toBe(409);
    const restored = await call('restoreDecision', { id });
    expect((await click({ id, offer: before.review!.merge })).status).toBe(409);
    const offer = restored.review!.merge!;
    for (const change of [
      { candidateSha: 'c'.repeat(40) },
      { targetBranch: 'other' },
      { targetSha: 'd'.repeat(40) },
      { attemptId: 'run-43' },
    ]) {
      expect((await click({ id, offer: { ...offer, pins: { ...pins, ...change } } })).status).toBe(409);
    }
    expect(sent).toHaveLength(0);
    const body = { id, offer, feedback: 'OK', images: [{ path: '/tmp/feedback.png' }] };
    const responses = await Promise.all([click(body), click(body)]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await click(body)).status).toBe(409);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      threadId: 'worker',
      mode: 'queue-if-active',
      images: [{ path: '/tmp/feedback.png' }],
    });
    expect(sent[0]!.text).toStartWith(
      `[Product review ${id} answered by the user]\nResult: Looks good, merge\nLocal merge approval: ${JSON.stringify(offer)}\n`,
    );
    expect(sent[0]!.text).toContain('No push or deploy');
    expect(sent[0]!.text).toContain('Feedback: OK');
    expect(await show(id)).toMatchObject({
      status: 'decided',
      decidedBy: 'user',
      delivered: true,
      mergeApproval: offer,
      review: { proof: { links: [{ label: 'Artifact', url: 'https://example.test/notes' }] } },
      brief: before.brief,
    });
    await expect(call('setDecisionBrief', { id, brief: 'Other' })).rejects.toThrow('closed');
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('replacing the pictures on a merge review moves its revision, so the offer that quoted the old evidence is refused', async () => {
  const { harness, sent, add, run, call, click, show } = mergeHost();
  try {
    const { id, review } = JSON.parse((await add()).stdout);
    const offer = review.merge;
    // The same path is read again, so the card gets a fresh picture of the same walk instead of a stale one.
    const replaced = await run(['review', id, '--proof-screenshot', '/tmp/check.png']);
    expect(replaced.exitCode).toBe(0);
    const current = await show(id);
    expect(current.review!.merge!.pins).toEqual(offer.pins);
    expect(current.review!.merge!.revision).not.toBe(offer.revision);
    expect(current.review!.proof!.replacements[0]).toMatchObject({ threadId: 'worker', screenshots: 1 });
    expect(current.review!.proof!.links).toHaveLength(1);
    // An approval that quoted the old revision is refused, and nothing is sent.
    expect((await click({ id, offer })).status).toBe(409);
    expect(sent).toHaveLength(0);
    // The current offer is the one that works, and only once.
    expect((await click({ id, offer: current.review!.merge })).status).toBe(200);
    expect(sent).toHaveLength(1);
    // A review holding a merge approval stays unwritable, through the command and the RPC.
    const closed = await run(['review', id, '--proof-screenshot', '/tmp/check.png']);
    expect(closed.exitCode).not.toBe(0);
    expect(closed.stderr).toContain('This merge review is already closed.');
    await expect(call('setReviewDetails', { id, screenshots: ['/tmp/check.png'] })).rejects.toThrow('already closed');
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('RPC opt-in cannot approve archived work or retry uncertain delivery', async () => {
  const { harness, sent, call, click, show } = mergeHost(true);
  try {
    const review = {
      url: 'https://example.test/review',
      where: 'local',
      steps: ['Open the page and check its results.'],
      change: REASONS[1],
      why: REASONS[3],
      ask: REASONS[5],
      proof: { screenshots: ['/tmp/check.png'] },
      merge: pins,
    };
    for (const threadId of ['archived', 'worker']) {
      const added = await call('addDecision', { threadId, question: 'Review', review });
      const body = { id: added.id, offer: added.review!.merge };
      expect((await click(body)).status).toBe(409);
      const record = await show(added.id);
      if (threadId === 'archived') expect(record).not.toHaveProperty('mergeApproval');
      else {
        expect(record).toMatchObject({ delivered: false, status: 'decided', mergeApproval: body.offer });
        expect((await click(body)).status).toBe(409);
      }
    }
    expect(sent).toHaveLength(0);
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('a product review has no ship answer: Looks good only closes it, and nothing takes a ship or pull request input', async () => {
  const { bb, harness, sent, images } = host();
  images.set('/tmp/rows.png', {
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]),
    modifiedAtMs: Date.now(),
  });
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const run = (argv: string[], threadId?: string) =>
      harness.behavior.runCli(['decisions', ...argv], threadId ? { threadId } : {});
    const steps = [
      '--review-url',
      'https://staging.example.com/search',
      '--review-where',
      'staging, signed in as the test admin',
      '--review-step',
      'Search for invoices; each result shows a reason that names a field.',
      '--proof-screenshot',
      '/tmp/rows.png',
      ...REASONS,
    ];

    // No pull request is recorded with a review.
    expect(
      (
        await run(
          [
            'add',
            '--question',
            'Reasons on search results',
            ...steps,
            '--review-pr',
            'https://git.example.com/org/app/pull/1',
          ],
          'worker',
        )
      ).exitCode,
    ).not.toBe(0);
    const review = JSON.parse(
      (await run(['add', '--question', 'Reasons on search results', ...steps, '--json'], 'worker')).stdout,
    ) as Decision;
    expect(review.review).not.toHaveProperty('pullRequest');

    // The answer input has no ship field, and the CLI has no --ship.
    await expect(
      call('decideDecision', { id: review.id, answer: 'Looks good', decidedBy: 'user', ship: true }),
    ).rejects.toThrow();
    expect((await run(['decide', review.id, '--answer', 'Looks good', '--ship'])).exitCode).not.toBe(0);
    expect(sent).toHaveLength(0);

    // Looks good is a plain answer: the thread learns the result and nothing else.
    const decided = (await call('decideDecision', {
      id: review.id,
      answer: 'Looks good\n\nFeedback: Nice copy.',
      decidedBy: 'user',
    })) as Decision;
    expect(decided).toMatchObject({ status: 'decided', delivered: true, answer: 'Looks good\n\nFeedback: Nice copy.' });
    expect(decided).not.toHaveProperty('shipMr');
    expect(sent.at(-1)!.text).toStartWith(
      `[Product review ${review.id} answered by the user]\nReviewed: Reasons on search results\nLink: https://staging.example.com/search\nResult: Looks good\n\nFeedback: Nice copy.`,
    );
    expect(sent.at(-1)!.text).not.toMatch(/ship|pull request/i);
    expect((await run(['show', review.id])).stdout).toContain('  decided: Looks good\n\nFeedback: Nice copy.');
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('mock tabs are copied from thread storage when recorded, survive a new brief, are replaced by bb agent-harness decisions mock, and go with the decision', async () => {
  const { bb, harness, storage, reads } = host();
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const run = (argv: string[], threadId?: string) =>
      harness.behavior.runCli(['decisions', ...argv], threadId ? { threadId } : {});
    const add = [
      'add',
      '--question',
      'Should the finished Pre-filter card say "30 kept"?',
      '--option',
      'Yes, "kept" on both',
      '--option',
      'Keep "screened"',
    ];
    const tabs = [
      '--mock',
      'Before :: mocks/prefilter-before.html',
      '--mock',
      'Yes, "kept" on both :: mocks/prefilter-kept.html',
    ];
    // A tab needs its label and its page; a missing or refused page records nothing.
    expect((await run([...add, '--mock', 'mocks/prefilter-before.html'], 'worker')).stderr).toContain(
      "'<tab label> :: <thread-storage html file>'",
    );
    expect((await run([...add, ...tabs], 'worker')).stderr).toContain(
      'Could not read the mock mocks/prefilter-before.html',
    );
    expect((await run([...add, '--mock', 'Before :: ../secret.html'], 'worker')).stderr).toContain('cannot be shown');
    expect(await call('decisions', {})).toEqual([]);

    storage.set('worker/mocks/prefilter-before.html', '<p>12,000 of 12,000 screened</p>');
    storage.set('worker/mocks/prefilter-kept.html', '<p>30 kept</p>');
    const added = JSON.parse((await run([...add, ...tabs, '--json'], 'worker')).stdout) as Decision;
    expect(added.mocks).toEqual([
      { label: 'Before', file: 'mocks/prefilter-before.html', sha256: expect.stringMatching(/^[0-9a-f]{64}$/) },
      {
        label: 'Yes, "kept" on both',
        file: 'mocks/prefilter-kept.html',
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    ]);
    // The pages were read on the asking thread's machine and copied: the card shows them after the file is gone.
    expect(reads.at(-1)!.hostId).toBe('host_remote');
    storage.delete('worker/mocks/prefilter-kept.html');
    expect(await call('decisionMock', { id: added.id, index: 1 })).toEqual({
      html: '<p>30 kept</p>',
      sha256: added.mocks[1]!.sha256,
    });
    await expect(call('decisionMock', { id: added.id, index: 2 })).rejects.toThrow('no copied mock 3');
    expect((await run(['show', added.id])).stdout).toContain(
      '  mock: 2 tabs on the card ("Before" mocks/prefilter-before.html, "Yes, \\"kept\\" on both" mocks/prefilter-kept.html)',
    );

    // A new brief replaces the brief's pages only.
    storage.set('worker/explain-inline/flow.html', '<p>flow</p>');
    await call('setDecisionBrief', {
      id: added.id,
      brief: '::inline-vis{source="thread-storage" file="explain-inline/flow.html"}',
    });
    expect(((await call('decisionMock', { id: added.id, index: 0 })) as { html: string }).html).toBe(
      '<p>12,000 of 12,000 screened</p>',
    );

    // bb agent-harness decisions mock replaces every tab, from the invoking thread's storage or --pages-thread.
    storage.set('pm/mocks/after.html', '<p>after</p>');
    expect((await run(['mock', added.id, '--mock', 'After :: mocks/after.html'], 'pm')).stdout).toBe(
      `Attached 1 mock tab to ${added.id}: After. The user sees them on the decision's card.`,
    );
    expect(((await call('decisionMock', { id: added.id, index: 0 })) as { html: string }).html).toBe('<p>after</p>');
    await expect(call('decisionMock', { id: added.id, index: 1 })).rejects.toThrow('no copied mock 2');
    expect(
      (await run(['mock', added.id, '--mock', 'After :: mocks/after.html', '--pages-thread', 'pm'], 'worker')).exitCode,
    ).toBe(0);
    expect((await run(['mock', added.id, '--mock', 'After :: mocks/after.html'], 'worker')).exitCode).not.toBe(0);
    expect(
      (
        await run(
          ['mock', added.id, ...Array.from({ length: 7 }, () => ['--mock', 'After :: mocks/after.html']).flat()],
          'pm',
        )
      ).exitCode,
    ).not.toBe(0);

    // A decided decision takes no mock, and a withdrawn one leaves no copy behind.
    const other = (await call('addDecision', {
      threadId: 'pm',
      question: 'Round the count?',
      mocks: [{ label: 'After', file: 'mocks/after.html' }],
    })) as Decision;
    await call('withdrawDecision', { id: other.id });
    await expect(call('decisionMock', { id: other.id, index: 0 })).rejects.toThrow('no copied mock');
    await call('decideDecision', { id: added.id, answer: 'Yes, "kept" on both', decidedBy: 'user' });
    await expect(
      call('setDecisionMocks', {
        id: added.id,
        mocks: [{ label: 'After', file: 'mocks/after.html' }],
        pagesThreadId: 'pm',
      }),
    ).rejects.toThrow('already decided');
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('a link to an earlier answer is recorded on an open item and never answers it', async () => {
  const { bb, harness, sent } = host();
  try {
    plugin(bb);
    const run = (argv: string[], threadId?: string) =>
      harness.behavior.runCli(['decisions', ...argv], threadId ? { threadId } : {});
    const add = async (argv: string[], threadId: string) =>
      JSON.parse((await run(['add', ...argv, '--json'], threadId)).stdout) as Decision;
    const first = await add(['--question', 'Build email strength with a re-sync?'], 'pm');
    await run(['decide', first.id, '--answer', 'Build it', '--no-notify']);
    // A new item names the earlier answer when it is recorded.
    const again = await add(['--question', 'Run the re-sync now?', '--earlier', first.id], 'worker');
    expect(again.earlier).toEqual([first.id]);
    const show = async (id: string) => JSON.parse((await run(['show', id, '--json'])).stdout) as ListedDecision;
    expect((await show(again.id)).earlierDecisions).toEqual([
      {
        id: first.id,
        question: 'Build email strength with a re-sync?',
        status: 'decided',
        answer: 'Build it',
        decidedAt: expect.any(Number),
      },
    ]);
    expect((await run(['show', again.id])).stdout).toContain(
      `answered earlier: ${first.id} "Build email strength with a re-sync?" → Build it`,
    );

    // Another thread links one later. A repeated link is kept once; an unknown ID and the item itself are refused.
    const other = await add(['--question', 'Add the new team to the flag?'], 'pm');
    expect((await run(['link', again.id, '--earlier', other.id, '--earlier', first.id])).stdout).toBe(
      `${again.id} now links to ${first.id}, ${other.id}.`,
    );
    expect((await show(again.id)).earlierDecisions.map((earlier) => [earlier.id, earlier.answer])).toEqual([
      [first.id, 'Build it'],
      [other.id, null],
    ]);
    expect((await run(['link', again.id, '--earlier', 'dec_00000000'])).stderr).toContain(
      'Decision dec_00000000 not found',
    );
    expect((await run(['link', again.id, '--earlier', again.id])).stderr).toContain('cannot link to itself');
    expect((await run(['add', '--question', 'Bad link?', '--earlier', 'nonsense'], 'pm')).stderr).toContain(
      'must be a decision ID',
    );
    // A link whose decision was withdrawn is left out of what the card shows.
    await run(['withdraw', other.id]);
    expect((await show(again.id)).earlierDecisions.map((earlier) => earlier.id)).toEqual([first.id]);

    // Linking never answers the item or tells its thread, and a decided item takes no link.
    expect((await show(again.id)).status).toBe('open');
    expect(sent).toHaveLength(0);
    expect((await run(['link', first.id, '--earlier', again.id])).stderr).toContain('already decided');
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('the guard refuses a run ID, a path and a hash with a digit in every field the card opens, and leaves a near miss alone', async () => {
  const { bb, harness, images } = host();
  images.set('/tmp/rows.png', {
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]),
    modifiedAtMs: Date.now(),
  });
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const run = (argv: string[], threadId = 'worker') => harness.behavior.runCli(['decisions', ...argv], { threadId });
    // The guard is one pure function, so a test reads its refusals without going through a command.
    const issue = (blocks: unknown[]) => {
      const parsed = decisionsContract.addDecision.input.safeParse({
        threadId: 'worker',
        question: 'Merge it?',
        blocks,
      });
      return parsed.success
        ? ({} as Record<string, string>)
        : Object.fromEntries(parsed.error.issues.map((item) => [item.path.join('.'), item.message]));
    };
    const issues = (input: Record<string, unknown>) => {
      const parsed = decisionsContract.addDecision.input.safeParse({
        threadId: 'worker',
        question: 'Merge it?',
        ...input,
      });
      return parsed.success
        ? []
        : parsed.error.issues.map((item) => [item.path.join('.'), item.message] as [string, string]);
    };

    // The card's first line: a hash, a run ID and a path are refused, and the message says where each one goes.
    const hashed = await run(['add', '--question', 'Merge build 2fb6a993 into the local checkout?']);
    expect(hashed.exitCode).not.toBe(0);
    expect(hashed.stderr).toContain('--question: "2fb6a993" is a commit hash');
    expect(hashed.stderr).toContain('--context, which the card does not draw: `decisions show` prints it in full');
    expect(issues({ question: 'Rerun run-UAmY76Ii?' })[0]![1]).toContain('"run-UAmY76Ii" is a run ID');
    expect(issues({ question: 'Merge into /tmp/checkout?' })[0]![1]).toContain(
      '"/tmp/checkout" is a path on a machine',
    );
    expect(issues({ question: 'Merge ~/worktrees/example/preview?' })[0]![1]).toContain('is a path on a machine');
    // A near miss is left alone: a hex run needs a digit and seven characters, and "2.5" is not a sentence end.
    expect(issues({ question: 'Defaced copy is fixed, phase 2 rolls out' })).toEqual([]);
    expect(
      issues({
        question: 'Ship version 2.5 of the filter?',
        blocks: [{ kind: 'summary', text: 'One small filter. No deploy to production.' }],
      }),
    ).toEqual([]);
    // Every block is guarded, and the refusal names the flag that set it.
    expect(issue([{ kind: 'summary', text: 'One merge of 2fb6a993.' }]).summary).toContain('is a commit hash');
    expect(issue([{ kind: 'list', items: ['Bump the gem to 26cc73be'] }]).list).toContain('--context');
    expect(issue([{ kind: 'checks', items: [{ label: 'Browser run-UAmY76Ii' }] }]).checks).toContain('is a run ID');
    expect(issue([{ kind: 'rows', where: 'Only /Users/example/checkout, on this Mac.' }]).rows).toContain(
      'is a path on a machine',
    );
    expect(issue([{ kind: 'rows', ifNothing: 'Nothing moves, as at 2fb6a993.' }]).rows).toContain('is a commit hash');
    expect(await call('decisions', {})).toEqual([]);

    // The summary is two sentences and 45 words at most, or it is a paragraph again; a line in the list is 12 words.
    expect(
      issue([{ kind: 'summary', text: 'One local merge. Nothing is published. Nothing is deployed.' }]).summary,
    ).toContain('says 3 sentences; 2 is what the card shows');
    const long = `One local merge of the exact build that passed every check ${' and its reports'.repeat(12)}.`;
    expect(issue([{ kind: 'summary', text: long }]).summary).toContain(
      'says 47 words; 45 is what the card shows in two sentences',
    );
    expect(
      issue([{ kind: 'list', items: ['one two three four five six seven eight nine ten eleven twelve thirteen'] }])
        .list,
    ).toContain('13 words; 12 is what the card shows on one line');
    // A URL is not a path, so a question that names a page is recorded as it is.
    const url = await run([
      'add',
      '--question',
      'Ship the page at https://staging.example.com/invoices?',
      '--summary',
      'One page, one flag.',
    ]);
    expect([url.exitCode, url.stderr ?? '']).toEqual([0, '']);

    // A question over one line, and a new decision with no summary at all, are noted: the card still records.
    const lengthy = await run([
      'add',
      '--question',
      'Do you want the new invoices page to show the payment status on each line item or only the total this month',
      '--summary',
      'One row per line item, with its status.',
    ]);
    expect(lengthy.exitCode).toBe(0);
    expect(lengthy.stderr).toContain('the question is 22 words; 14 is one line on the card');
    const plain = await run(['add', '--question', 'Ship the card filter?']);
    expect(plain.exitCode).toBe(0);
    expect(plain.stderr).toContain('recorded without --summary');
    expect(plain.stderr).toContain('decisions card <id>');
    expect(
      (
        await run([
          'add',
          '--question',
          'Ship the card filter setting?',
          '--summary',
          'One filter on the card. Nothing else changes.',
        ])
      ).stderr ?? '',
    ).toBe('');

    // A chip names a check and its result. Anything but passed or failed after the separator is refused.
    const added = await run([
      'add',
      '--question',
      'Merge the finished Editor work into your local RapPad?',
      '--summary',
      'One local merge of the exact build that passed every check.',
      '--merges',
      'Editor streams tokens as they arrive',
      '--merges',
      'Feedback shows on the card',
      '--verified',
      '--check',
      'Browser 146 · 25 flows :: failed',
      '--affects',
      'This Mac only. No push, no deploy.',
      '--if-nothing',
      'Nothing moves. The build and its reports stay on the branch.',
      '--context',
      'build 2fb6a993 → parent 26cc73be\ngate run-20261223-54954-boft6w · ship run-UAmY76Ii',
      '--option',
      'Merge it locally',
      '--option',
      'Leave it on the branch',
      '--recommend',
      'Merge it locally. Every check passed on this exact build.',
      '--json',
    ]);
    expect(added.exitCode).toBe(0);
    const decision = JSON.parse(added.stdout) as Decision;
    expect(decision.blocks).toEqual([
      { kind: 'summary', text: 'One local merge of the exact build that passed every check.' },
      { kind: 'list', items: ['Editor streams tokens as they arrive', 'Feedback shows on the card'] },
      { kind: 'checks', verified: true, items: [{ label: 'Browser 146 · 25 flows', ok: false }] },
      {
        kind: 'rows',
        where: 'This Mac only. No push, no deploy.',
        ifNothing: 'Nothing moves. The build and its reports stay on the branch.',
      },
    ]);
    // The command line prints the same blocks the card draws, in the same order.
    const shown = (await run(['show', decision.id])).stdout;
    expect(shown).toContain('  summary: One local merge of the exact build that passed every check.');
    expect(shown).toContain('  change 1: Editor streams tokens as they arrive');
    expect(shown).toContain('  change 2: Feedback shows on the card');
    expect(shown).toContain(
      '  verification checks passed: as recorded by the asking thread for this exact build, not rechecked by BB',
    );
    expect(shown).toContain('  checks beyond that suite (0 of 1 passed): Browser 146 · 25 flows ✗');
    expect(shown).toContain('  where: This Mac only. No push, no deploy.');
    expect(shown).toContain('  if you wait: Nothing moves. The build and its reports stay on the branch.');
    expect(
      (await run(['add', '--question', 'Ship it?', '--summary', 'One thing.', '--check', 'Ruby 885 :: maybe'])).stderr,
    ).toContain("the part after ' :: ' in --check names the result: 'passed' or 'failed'");
    expect(
      (await run(['add', '--question', 'Ship it now?', '--summary', 'One thing.', '--check', ' :: failed'])).stderr,
    ).toContain('a check needs a label');
    // A block needs its line: --merges alone has nothing to sit under.
    expect((await run(['add', '--question', 'Ship it today?', '--merges', 'Bump the gem'])).stderr).toContain(
      'a card needs --summary',
    );

    // A product review's question is the name of what was built, and a name may carry a build number.
    const review = await run([
      'add',
      '--question',
      'Invoices page 2fb6a99: payment status',
      '--review-url',
      'https://staging.example.com/invoices',
      '--review-where',
      'staging, signed in as the test admin',
      '--review-step',
      'Open any invoice; each line item says whether it is paid.',
      '--proof-screenshot',
      '/tmp/rows.png',
      ...REASONS,
      '--json',
    ]);
    expect(review.exitCode).toBe(0);
    expect((JSON.parse(review.stdout) as Decision).question).toBe('Invoices page 2fb6a99: payment status');
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('decisions card fills the blocks in on an item recorded before they existed, and leaves it open', async () => {
  const { bb, harness, sent } = host();
  try {
    plugin(bb);
    const run = (argv: string[]) => harness.behavior.runCli(['decisions', ...argv], { threadId: 'worker' });
    // An item recorded before the block existed: its stored record has no summary.
    const added = JSON.parse(
      (
        await run([
          'add',
          '--question',
          'Approve the verified local merge?',
          '--context',
          'build 2fb6a993 → parent 26cc73be',
          '--json',
        ])
      ).stdout,
    ) as Decision;
    expect(added.blocks).toEqual([]);
    expect((await run(['show', added.id])).stdout).toContain('  context: build 2fb6a993 → parent 26cc73be');
    // A block on its own is allowed, and noted: the card then has no summary to open with.
    const partial = await run(['card', added.id, '--merges', 'Bump the editor', '--json']);
    expect(partial.exitCode).toBe(0);
    expect(partial.stderr).toContain('recorded without --summary');
    expect(JSON.parse(partial.stdout).blocks).toEqual([{ kind: 'list', items: ['Bump the editor'] }]);
    // The blocks are filled in place, and the item stays open.
    const filled = await run([
      'card',
      added.id,
      '--summary',
      'One local merge of the exact build that passed every check.',
      '--merges',
      'Editor streams tokens as they arrive',
      '--verified',
      '--check',
      'Browser 146 · 25 flows',
      '--affects',
      'This Mac only. No push, no deploy.',
      '--if-nothing',
      'Nothing moves.',
      '--json',
    ]);
    expect(filled.exitCode).toBe(0);
    const card = JSON.parse(filled.stdout) as Decision;
    expect(card.status).toBe('open');
    expect(card.blocks).toEqual([
      { kind: 'summary', text: 'One local merge of the exact build that passed every check.' },
      { kind: 'list', items: ['Editor streams tokens as they arrive'] },
      { kind: 'checks', verified: true, items: [{ label: 'Browser 146 · 25 flows', ok: true }] },
      { kind: 'rows', where: 'This Mac only. No push, no deploy.', ifNothing: 'Nothing moves.' },
    ]);
    expect(sent).toHaveLength(0);
    // Only the parts passed change: a second call replaces the change list and keeps everything else.
    const again = JSON.parse(
      (
        await run([
          'card',
          added.id,
          '--merges',
          'Editor streams tokens as they arrive',
          '--merges',
          'Feedback shows on the card',
          '--json',
        ])
      ).stdout,
    ) as Decision;
    const changed = again.blocks.find((block) => block.kind === 'list')!;
    expect(changed.kind === 'list' && changed.items).toHaveLength(2);
    expect([
      again.blocks.find((block) => block.kind === 'checks'),
      again.blocks.find((block) => block.kind === 'rows'),
    ]).toEqual([
      { kind: 'checks', verified: true, items: [{ label: 'Browser 146 · 25 flows', ok: true }] },
      { kind: 'rows', where: 'This Mac only. No push, no deploy.', ifNothing: 'Nothing moves.' },
    ]);
    expect((await run(['show', added.id])).stdout).toContain(
      '  checks beyond that suite (1 of 1 passed): Browser 146 · 25 flows ✓',
    );
    // The guard runs on what is stored, so a filled-in card cannot carry a hash either.
    expect((await run(['card', added.id, '--summary', 'Merge 2fb6a993.'])).stderr).toContain(
      '"2fb6a993" is a commit hash',
    );
    expect((await run(['card', added.id])).stderr).toContain('nothing to change');
    expect((await run(['card', 'dec_00000000', '--summary', 'Later.'])).stderr).toContain(
      'Decision dec_00000000 not found',
    );
    // A decided item's card is a log entry and cannot change.
    await run(['decide', added.id, '--answer', 'Merge it']);
    expect((await run(['card', added.id, '--summary', 'Later.'])).stderr).toContain('already decided');
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('an item carries the points it is worth, and answering it adds them to its own day exactly once', async () => {
  const { bb, harness, images } = host();
  const today = localDay(Date.now());
  const ledgerKeys = () => bb.storage.kv.list('decision-points:');
  try {
    plugin(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const run = (argv: string[]) => harness.behavior.runCli(['decisions', ...argv], { threadId: 'worker' });
    // A plain decision is worth 50; an agent that knows the size sets the value, and the list prints it.
    const plain = JSON.parse((await run(['add', '--question', 'Rename the repo?', '--json'])).stdout) as Decision;
    expect(plain.points).toBe(50);
    const sized = JSON.parse(
      (await run(['add', '--question', 'Ship the ranking to everyone?', '--points', '120', '--json'])).stdout,
    ) as Decision;
    expect(sized.points).toBe(120);
    expect((await run(['list'])).stdout).toContain('worth 120 points');
    // The scale is 0 to 1000, in the command and in the contract behind it.
    expect((await run(['add', '--question', 'Too big?', '--points', '1001'])).exitCode).not.toBe(0);
    await expect(call('addDecision', { threadId: 'worker', question: 'Too big?', points: -1 })).rejects.toThrow();

    // The suggestion reads what the record already holds: 50 + 50 brief + 25 for three options + 100 blocking.
    const heavy = (await call('addDecision', {
      threadId: 'pm',
      question: 'Which index do we keep?',
      brief: '## The two indexes',
      options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }],
      blocking: true,
    })) as Decision;
    expect(heavy.points).toBe(225);

    // A product review starts at 250 instead of 50, and takes no options.
    images.set('/tmp/points-proof.png', {
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(64).fill(7)]),
      modifiedAtMs: Date.now() - 60_000,
    });
    const review = (await call('addDecision', {
      threadId: 'worker',
      question: 'Related accounts panel',
      review: {
        url: 'https://staging.example.com/customers/123',
        where: 'staging, signed in as the test admin',
        steps: ['Open a customer profile and click Related accounts; the panel lists three accounts.'],
        change: 'Each customer profile now shows a related accounts panel beside the accounts list.',
        why: 'Support could not see which other accounts belong to the same customer, so they opened each one.',
        ask: 'Judge whether the panel names the right accounts. Looks good closes the review; Needs changes sends notes.',
        proof: { screenshots: ['/tmp/points-proof.png'], threadId: 'worker' },
      },
    })) as Decision;
    expect(review.points).toBe(250);

    // Answering adds the value to the day, with the asking thread's project. Nothing is in the ledger before that.
    expect(await ledgerKeys()).toEqual([]);
    const decided = (await call('decideDecision', {
      id: plain.id,
      answer: 'Not now',
      decidedBy: 'user',
    })) as Decision;
    expect(decided).toMatchObject({ status: 'decided', delivered: true });
    const keys = await ledgerKeys();
    expect(keys).toEqual([`decision-points:${today}:${plain.id}`]);
    expect(await bb.storage.kv.get(keys[0]!)).toMatchObject({
      decisionId: plain.id,
      day: today,
      projectId: 'project-1',
      points: 50,
      kind: 'decision',
    });
    // A retry with the same answer is not a second award.
    await call('decideDecision', { id: plain.id, answer: 'Not now', decidedBy: 'user' });
    expect(await ledgerKeys()).toHaveLength(1);
    // An answer recorded without sending counts the same, and a review keeps its own kind.
    await call('decideDecision', { id: review.id, answer: 'Looks good', decidedBy: 'user', notify: false });
    expect((await ledgerKeys()).sort()).toEqual(
      [`decision-points:${today}:${plain.id}`, `decision-points:${today}:${review.id}`].sort(),
    );
    const points = (await call('points', { from: today, to: today })) as {
      days: { day: string; points: number; projects: string[]; decisions: { id: string; kind: string }[] }[];
      totals: { points: number; decisions: number };
      oldestDay: string | null;
    };
    expect(points.days).toHaveLength(1);
    expect(points.days[0]).toMatchObject({ day: today, points: 300, projects: ['project-1'] });
    expect(points.days[0]!.decisions.map((item) => `${item.id} ${item.kind}`).sort()).toEqual(
      [`${plain.id} decision`, `${review.id} review`].sort(),
    );
    expect(points.totals).toEqual({ points: 300, decisions: 2 });
    expect(points.oldestDay).toBe(today);
    // One project's days are its own; the open items above have not been answered, so they earn nothing yet.
    expect((await call('points', { from: today, to: today, projectId: 'other' })).totals).toEqual({
      points: 0,
      decisions: 0,
    });

    // A record saved before points existed reads as the value its own record suggests, never as 0.
    const legacy = structuredClone(sized) as unknown as Record<string, unknown>;
    delete legacy.points;
    const legacyId = 'dec_0abcdef0';
    await bb.storage.kv.set(`decision:${legacyId}`, { ...legacy, id: legacyId, blocking: true });
    expect(((await call('decisions', { id: legacyId })) as Decision[])[0]!.points).toBe(150);
  } finally {
    await harness.lifecycle.dispose();
  }
});
