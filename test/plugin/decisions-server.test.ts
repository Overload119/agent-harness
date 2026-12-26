import { afterEach, expect, test } from 'bun:test';
import { createFakePluginHost, makeThreadResponse } from '@get-bb/plugin-sdk/testing';
import { registerAgentHarness } from '../../server';
import type { Decision, ListedDecision } from '../../plugin/decisions/contract';

// Operations → PM: Search → coder; "loose" has no PM above it.
const THREADS: Record<string, { title: string; parentThreadId?: string }> = {
  chief: { title: 'Chief of Staff: Operations' },
  pm: { title: 'PM: Search', parentThreadId: 'chief' },
  coder: { title: 'Coder: ranking', parentThreadId: 'pm' },
  loose: { title: 'Scratch' },
};
const disposals: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposals.splice(0)) await dispose();
});

async function setup() {
  const sent: { threadId: string; text: string }[] = [];
  const thread = (id: string) => {
    const known = THREADS[id];
    if (!known) throw new Error('Thread not found');
    return makeThreadResponse({
      id,
      title: known.title,
      parentThreadId: known.parentThreadId ?? null,
      environmentId: 'env',
    });
  };
  const host = createFakePluginHost({
    pluginId: 'agent-harness',
    sdk: {
      threads: {
        list: (async ({ offset = 0 }: { offset?: number }) =>
          offset ? [] : Object.keys(THREADS).map(thread)) as never,
        get: (async ({ threadId }: { threadId: string }) => thread(threadId)) as never,
        send: (async ({ threadId, input }: { threadId: string; input: { text?: string }[] }) => {
          sent.push({ threadId, text: input.map((part) => part.text ?? '').join('') });
          return { queued: false };
        }) as never,
      },
    } as never,
  });
  await registerAgentHarness(host.bb);
  disposals.push(() => host.harness.lifecycle.dispose());
  const call = host.harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
  const cli = (argv: string[], threadId?: string) => host.harness.behavior.runCli(argv, threadId ? { threadId } : {});
  return { ...host, sent, call, cli };
}

test('bb agent-harness decisions add, list, show, decide and withdraw run through the harness CLI', async () => {
  const { cli, sent } = await setup();
  const added = await cli(
    [
      'decisions',
      'add',
      '--question',
      'Ship the new ranking?',
      '--option',
      'Now',
      '--option',
      'After the A/B test',
      '--recommend',
      'After the A/B test',
      '--blocking',
      '--json',
    ],
    'coder',
  );
  expect(added.exitCode).toBe(0);
  const decision = JSON.parse(added.stdout) as Decision;
  expect(decision).toMatchObject({ threadId: 'coder', status: 'open', blocking: true });
  expect(decision.id).toMatch(/^dec_[0-9a-f]{8}$/);
  const loose = JSON.parse(
    (await cli(['decisions', 'add', '--question', 'Rename the repo?', '--json'], 'loose')).stdout,
  ) as Decision;

  // The list groups open items by the PM above the asking thread.
  const listed = await cli(['decisions', 'list'], 'coder');
  expect(listed.stdout).toStartWith(`PM: Search (pm)\n${decision.id} [blocking] Ship the new ranking?\n`);
  expect(listed.stdout).toContain(`No PM\n${loose.id} Rename the repo?`);
  expect((await cli(['decisions', 'show', decision.id])).stdout).toContain('Ship the new ranking?');

  const decided = await cli(['decisions', 'decide', decision.id, '--answer', 'After the A/B test'], 'pm');
  expect([decided.exitCode, decided.stderr]).toEqual([0, '']);
  expect(sent.at(-1)).toMatchObject({ threadId: 'coder' });
  expect(sent.at(-1)!.text).toContain(`[Decision ${decision.id}`);
  expect(sent.at(-1)!.text).toContain('Answer: After the A/B test');

  expect((await cli(['decisions', 'withdraw', loose.id])).exitCode).toBe(0);
  const all = await cli(['decisions', 'list', '--status', 'all']);
  expect(all.exitCode).toBe(0);
  expect(all.stdout).toContain(decision.id);
  expect(all.stdout).not.toContain(loose.id);
});

test('goals saved in the Goals page order the decisions and name the goal on each card', async () => {
  const { call, cli } = await setup();
  // The PM owns one main goal; a lower-priority goal is Unowned.
  await call('goalsSave', { owner: 'pm', text: '- Search redesign', expectedRevision: 0 });
  await call('goalsSave', { owner: null, text: 'Lower Priority\n- Guardrails review', expectedRevision: 0 });
  const add = async (question: string, extra: string[] = []) =>
    JSON.parse(
      (await cli(['decisions', 'add', '--question', question, ...extra, '--json'], 'coder')).stdout,
    ) as Decision;
  const plain = await add('Oldest, no goal');
  const lower = await add('Lower goal');
  const main = await add('Main goal');
  const blocking = await add('Blocking, no goal', ['--blocking']);
  // A decision in a PM's family takes that PM's goal unless it names one; this one names the lower goal, and the oldest names none.
  expect((await cli(['decisions', 'goal', lower.id, '--goal', 'g2'])).exitCode).toBe(0);
  expect((await cli(['decisions', 'goal', plain.id, '--none'])).exitCode).toBe(0);

  const listed = (await call('decisions', { threadId: 'coder' })) as ListedDecision[];
  // Blocking first; then the main goal, then the lower goal, then no goal.
  expect(listed.map((item) => item.id)).toEqual([blocking.id, main.id, lower.id, plain.id]);
  const byId = new Map(listed.map((item) => [item.id, item]));
  expect(byId.get(main.id)!.goal).toMatchObject({ label: 'Search redesign', lower: false, source: 'pm' });
  expect(byId.get(lower.id)!.goal).toMatchObject({ label: 'Guardrails review', lower: true, source: 'decision' });
  expect(byId.get(plain.id)!.goal).toBeNull();
});

test('a product review has no ship answer and no pull request field', async () => {
  const { call, cli } = await setup();
  const review = JSON.parse(
    (await cli(['decisions', 'add', '--question', 'Reasons on search results', '--json'], 'coder')).stdout,
  ) as Decision;
  await expect(
    call('decideDecision', { id: review.id, answer: 'Looks good', decidedBy: 'user', ship: true }),
  ).rejects.toThrow();
  expect((await cli(['decisions', 'decide', review.id, '--answer', 'Looks good', '--ship'])).exitCode).not.toBe(0);
  expect(
    (
      await cli(
        ['decisions', 'add', '--question', 'x', '--review-pr', 'https://git.example.com/org/app/pull/1'],
        'coder',
      )
    ).exitCode,
  ).not.toBe(0);
  const help = await cli(['decisions', 'decide', '--help']);
  expect(`${help.stdout}${help.stderr}`).not.toMatch(/--ship/);
});
