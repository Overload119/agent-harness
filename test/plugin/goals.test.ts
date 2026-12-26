import { afterEach, expect, test } from 'bun:test';
import type { BbPluginApi } from '@get-bb/plugin-sdk';
import { createFakePluginHost, makeThreadResponse } from '@get-bb/plugin-sdk/testing';
import { registerAgentHarness } from '../../server';
import type { RunAutomation } from '../../plugin/goals/automation';
import {
  formatGoals,
  MAX_GOALS_LENGTH,
  parseGoals,
  type Goal,
  type GoalList,
  type SetupState,
  type Snapshot,
} from '../../plugin/goals/contract';

const THREADS: Record<string, { title: string; parentThreadId?: string }> = {
  chief: { title: 'Chief of Staff: Operations' },
  lead: { title: 'PM Lead: Search', parentThreadId: 'chief' },
  pm: { title: '🛠️ PM: Onboarding', parentThreadId: 'lead' },
  other: { title: 'PM: Harness', parentThreadId: 'chief' },
  coder: { title: 'Coder: search tabs', parentThreadId: 'pm' },
};
const disposals: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposals.splice(0)) await dispose();
});
/** No test may reach the real BB automation CLI; a test that needs it passes its own fake. */
const noAutomation: RunAutomation = async (args) => {
  throw new Error(`bb automation ${args[0]} is not available in tests`);
};
async function setup(before?: (bb: BbPluginApi) => Promise<void>, automation: RunAutomation = noAutomation) {
  const host = createFakePluginHost({
    pluginId: 'agent-harness',
    sdk: {
      threads: {
        list: (async ({ offset = 0 }: { offset?: number }) =>
          offset
            ? []
            : Object.entries(THREADS).map(([id, thread]) =>
                makeThreadResponse({ id, title: thread.title, parentThreadId: thread.parentThreadId ?? null }),
              )) as never,
        get: (async ({ threadId }: { threadId: string }) => {
          const thread = THREADS[threadId];
          if (!thread) throw new Error('Thread not found');
          return makeThreadResponse({
            id: threadId,
            title: thread.title,
            parentThreadId: thread.parentThreadId ?? null,
          });
        }) as never,
      },
      projects: {
        get: (async ({ projectId }: { projectId: string }) => {
          if (projectId !== 'proj_a') throw new Error('Project not found');
          return { id: projectId, name: 'Project A' };
        }) as never,
        list: (async () => [{ id: 'proj_a', name: 'Project A' }]) as never,
      },
    } as never,
  });
  await before?.(host.bb);
  await registerAgentHarness(host.bb, { automation });
  disposals.push(() => host.harness.lifecycle.dispose());
  return host;
}
type Host = Awaited<ReturnType<typeof setup>>;
const read = async ({ harness }: Host) => (await harness.behavior.callRpc('goalsRead', {})) as Snapshot;
const list = (snapshot: Snapshot, owner: string | null) => snapshot.lists.find((item) => item.owner === owner)!;
const save = async ({ harness }: Host, owner: string | null, text: string, expectedRevision: number) =>
  (await harness.behavior.callRpc('goalsSave', { owner, text, expectedRevision })) as Snapshot;
const setStatus = async ({ harness }: Host, input: Record<string, unknown>) =>
  (await harness.behavior.callRpc('goalsSetStatus', input)) as Snapshot;

test('the text format: one goal per line, indented details, a Lower Priority part', () => {
  const text =
    '- Search\n  - Move customer search\n    - deeper\n* Prompt library\n\nLower Priority\n- Guardrails review';
  const goals = parseGoals(text);
  expect(goals).toEqual([
    { text: 'Search', details: '  - Move customer search\n    - deeper', lower: false },
    { text: 'Prompt library', details: '', lower: false },
    { text: 'Guardrails review', details: '', lower: true },
  ]);
  expect(formatGoals(goals)).toBe(
    '- Search\n  - Move customer search\n    - deeper\n- Prompt library\n\nLower Priority\n- Guardrails review',
  );
  expect(parseGoals(formatGoals(goals))).toEqual(goals);
  expect(formatGoals([{ text: 'Only lower', details: '', lower: true }])).toBe('Lower Priority\n- Only lower');
});

test('with nothing saved there is an empty Unowned list and the live PM threads, never the Chief of Staff', async () => {
  const host = await setup();
  const snapshot = await read(host);
  expect(snapshot.lists).toEqual([{ owner: null, revision: 0, updatedAt: null, goals: [] }]);
  expect(snapshot.pms.map((pm) => [pm.id, pm.parentThreadId])).toEqual([
    ['lead', 'chief'],
    ['pm', 'lead'],
    ['other', 'chief'],
  ]);
});

/** The storage of Agent Harness 0.4: one setup record and week-based goal text per configured thread. */
async function oldStorage(bb: BbPluginApi, { automationId = 'auto_old' as string | null } = {}) {
  await bb.storage.kv.set('goals-setup', {
    revision: 3,
    pending: false,
    error: null,
    owner: 'owner-1',
    threadCreationAttempted: false,
    scheduleCreationAttempted: false,
    automationId,
    automationProjectId: automationId ? 'proj_a' : null,
    configuration: {
      enabled: true,
      sideChats: true,
      standingInstructions: true,
      projectId: 'proj_a',
      environmentId: 'env_a',
      targetThreadId: 'thr_goals',
      timezone: 'Europe/London',
      schedule: { enabled: true, cron: '0 9,13 * * 1-5' },
      execution: { providerId: 'codex', model: 'model', reasoning: '', permissionMode: 'auto' },
      sources: {
        bbProjectIds: ['proj_a'],
        gitlab: { host: 'gitlab.example.com', repositories: ['group/app'] },
        slack: null,
        guidance: 'Read the dashboard',
      },
    },
  });
  await bb.storage.kv.set('goals:thr_goals', {
    threadId: 'thr_goals',
    text: '- Search\n  - Move customer search\n- Prompt library\n\nLower Priority\n- Guardrails review',
    weekOf: '2026-12-07',
    timezone: 'Europe/London',
    revision: 34,
    updatedAt: '2026-12-08T22:53:18.788Z',
  });
  // A newer record under a thread that is no longer the configured one loses to the configured thread's record.
  await bb.storage.kv.set('goals:thr_retired', {
    threadId: 'thr_retired',
    text: '- Old thread goal',
    weekOf: '2026-12-14',
    timezone: 'UTC',
    revision: 2,
    updatedAt: '2026-12-15T10:00:00.000Z',
  });
}

test('week-based goals of the old storage become Unowned goals, once; only the evidence sources of the old setup are kept', async () => {
  const host = await setup((bb) => oldStorage(bb));
  const unowned = list(await read(host), null);
  expect(unowned.revision).toBe(1);
  expect(unowned.updatedAt).toBe('2026-12-08T22:53:18.788Z');
  expect(unowned.goals.map((goal) => [goal.id, goal.text, goal.details, goal.lower, goal.status])).toEqual([
    ['g1', 'Search', '  - Move customer search', false, 'none'],
    ['g2', 'Prompt library', '', false, 'none'],
    ['g3', 'Guardrails review', '', true, 'none'],
  ]);
  // The old keys are gone, and the sources carry over with their revision; the old GitLab source becomes a GitLab code host.
  expect(await host.bb.storage.kv.list('goals')).toEqual([]);
  expect((await host.harness.behavior.callRpc('setupRead', {})) as SetupState).toEqual({
    revision: 3,
    sources: {
      bbProjectIds: ['proj_a'],
      codeHost: { kind: 'gitlab', host: 'gitlab.example.com', repositories: ['group/app'] },
      slack: null,
      guidance: 'Read the dashboard',
    },
  });
  // The schedule could not be read, so it is not touched, and the user is told why.
  expect(
    host.harness.inspection.logEntries.some(
      (entry) =>
        entry.level === 'warn' &&
        entry.message.includes('could not pause automation auto_old') &&
        entry.message.includes('not available in tests'),
    ),
  ).toBe(true);
  // A second start changes nothing, even if a stray old key appears.
  await host.bb.storage.kv.set('goals:thr_goals', {
    threadId: 'thr_goals',
    text: '- Again',
    weekOf: '2026-12-07',
    timezone: 'UTC',
    revision: 1,
    updatedAt: '2027-01-01T00:00:00Z',
  });
  const again = await host.harness.lifecycle.reload((bb) => registerAgentHarness(bb, { automation: noAutomation }));
  disposals.push(() => again.harness.lifecycle.dispose());
  expect(
    list((await again.harness.behavior.callRpc('goalsRead', {})) as Snapshot, null).goals.map((goal) => goal.id),
  ).toEqual(['g1', 'g2', 'g3']);
  expect(await again.bb.storage.kv.list('goals:')).toEqual([]);
});

test('without a configured thread the newest saved week-based text is moved; an empty old store moves nothing', async () => {
  const host = await setup(async (bb) => {
    await bb.storage.kv.set('goals:a', {
      threadId: 'a',
      text: '- Older',
      weekOf: '2026-12-07',
      timezone: 'UTC',
      revision: 1,
      updatedAt: '2026-12-01T00:00:00Z',
    });
    await bb.storage.kv.set('goals:b', {
      threadId: 'b',
      text: '- Newer',
      weekOf: '2026-12-14',
      timezone: 'UTC',
      revision: 1,
      updatedAt: '2026-12-15T00:00:00Z',
    });
  });
  expect(list(await read(host), null).goals.map((goal) => goal.text)).toEqual(['Newer']);
  expect(await host.harness.behavior.callRpc('setupRead', {})).toEqual({
    revision: 0,
    sources: { bbProjectIds: [], codeHost: null, slack: null, guidance: '' },
  });
  const empty = await setup((bb) =>
    bb.storage.kv.set('goals:c', {
      threadId: 'c',
      text: '  ',
      weekOf: null,
      timezone: 'UTC',
      revision: 0,
      updatedAt: null,
    }),
  );
  expect(list(await read(empty), null)).toEqual({ owner: null, revision: 0, updatedAt: null, goals: [] });
  expect(empty.harness.inspection.logEntries.some((entry) => entry.level === 'warn')).toBe(false);
});

test("each owner's list has its own revision, so two PMs never conflict", async () => {
  const host = await setup();
  await save(host, 'lead', '- Customer search', 0);
  const saved = await save(host, 'pm', '- Impact statement', 0);
  expect([list(saved, 'lead').revision, list(saved, 'pm').revision]).toEqual([1, 1]);
  await expect(save(host, 'lead', '- Overwrite', 0)).rejects.toThrow('changed in another window');
  expect(list(await read(host), 'lead').goals.map((goal) => goal.text)).toEqual(['Customer search']);
  const racing = await Promise.allSettled([save(host, 'pm', '- one', 1), save(host, 'pm', '- two', 1)]);
  expect(racing.filter((result) => result.status === 'rejected')).toHaveLength(1);
});

test("saving keeps the ID and the PM's status of a goal that is unchanged, moved, or reworded in place, and never reuses an ID", async () => {
  const host = await setup();
  let snapshot = await save(host, 'lead', '- Customer search\n- Search redesign\n- Weekly report', 0);
  await setStatus(host, { id: 'g2', status: 'at-risk', note: 'Waiting on design' });
  await setStatus(host, { id: 'g3', status: 'on-track' });
  snapshot = await save(
    host,
    'lead',
    '- Search redesign\n- Customer search, moved off the profile page\n- Weekly usage report',
    1,
  );
  expect(list(snapshot, 'lead').goals.map((goal) => [goal.id, goal.text, goal.status, goal.note])).toEqual([
    ['g2', 'Search redesign', 'at-risk', 'Waiting on design'],
    ['g4', 'Customer search, moved off the profile page', 'none', null],
    ['g3', 'Weekly usage report', 'on-track', null],
  ]);
  snapshot = await save(host, 'lead', '- Search redesign', 2);
  snapshot = await save(host, 'lead', '- Search redesign\n- Something new', 3);
  expect(list(snapshot, 'lead').goals.map((goal) => goal.id)).toEqual(['g2', 'g5']);
});

test("assigning moves a goal to the end of the new owner's list, resets its status, and bumps both lists", async () => {
  const host = await setup();
  await save(host, null, '- Follow up onboarding\n- Prompt library', 0);
  await save(host, 'pm', '- Impact statement', 0);
  await setStatus(host, { id: 'g1', status: 'on-track' });
  const snapshot = (await host.harness.behavior.callRpc('goalsAssign', { id: 'g1', owner: 'pm' })) as Snapshot;
  expect(list(snapshot, null).goals.map((goal) => goal.id)).toEqual(['g2']);
  expect(list(snapshot, 'pm').goals.map((goal) => [goal.id, goal.owner, goal.status])).toEqual([
    ['g3', 'pm', 'none'],
    ['g1', 'pm', 'none'],
  ]);
  expect([list(snapshot, null).revision, list(snapshot, 'pm').revision]).toEqual([2, 2]);
  await expect(host.harness.behavior.callRpc('goalsAssign', { id: 'g1', owner: 'nobody' })).rejects.toThrow(
    'not found',
  );
  await expect(host.harness.behavior.callRpc('goalsAssign', { id: 'g99', owner: null })).rejects.toThrow(
    'Goal g99 not found',
  );
});

test('a status report keeps the goal text and the list revision, so an open draft still saves', async () => {
  const host = await setup();
  await save(host, 'pm', '- Impact statement', 0);
  let goal = list(await setStatus(host, { id: 'g1', status: 'at-risk', note: '  Blocked on review  ' }), 'pm')
    .goals[0]!;
  expect([goal.status, goal.note, goal.text]).toEqual(['at-risk', 'Blocked on review', 'Impact statement']);
  goal = list(await setStatus(host, { id: 'g1', status: 'on-track' }), 'pm').goals[0]!;
  expect(goal.note).toBe('Blocked on review');
  goal = list(await setStatus(host, { id: 'g1', status: 'done', note: '' }), 'pm').goals[0]!;
  expect([goal.status, goal.note]).toEqual(['done', null]);
  expect(list(await save(host, 'pm', '- Impact statement\n- More', 1), 'pm').goals[0]!.status).toBe('done');
  await expect(setStatus(host, { id: 'g1', status: 'blocked' })).rejects.toThrow();
  expect(
    host.harness.inspection.realtimeSignals.filter((event) => event.channel === 'goals-changed').length,
  ).toBeGreaterThanOrEqual(4);
});

test('an owner that is no longer a live PM thread is still named', async () => {
  const host = await setup();
  await save(host, 'coder', '- Odd owner', 0);
  expect((await read(host)).pms.find((pm) => pm.id === 'coder')?.title).toBe('Coder: search tabs');
});

test('validation rejects oversized text, bad revisions, unknown owners and extra fields', async () => {
  const host = await setup();
  for (const bad of [
    { owner: null, text: 'x'.repeat(MAX_GOALS_LENGTH + 1), expectedRevision: 0 },
    { owner: null, text: 'x', expectedRevision: -1 },
    { owner: 'nobody', text: 'x', expectedRevision: 0 },
    { owner: null, text: 'x', expectedRevision: 0, weekOf: '2026-12-14' },
  ]) {
    await expect(host.harness.behavior.callRpc('goalsSave', bad)).rejects.toThrow();
  }
  expect(list(await read(host), null).revision).toBe(0);
});

test('CLI: goals get, set, assign and status are subcommands of bb agent-harness with the same rules', async () => {
  const host = await setup();
  const run = (args: string[]) => host.harness.behavior.runCli(['goals', ...args]);
  expect(
    (
      await run([
        'set',
        '--unowned',
        '--expected-revision',
        '0',
        '--text',
        '- Follow up onboarding\n  - Get feedback from a reviewer',
      ])
    ).exitCode,
  ).toBe(0);
  expect(
    (await run(['set', '--owner', 'lead', '--expected-revision', '0', '--text', '- Customer search'])).exitCode,
  ).toBe(0);
  expect((await run(['set', '--owner', 'lead', '--expected-revision', '0', '--text', '- stale'])).stderr).toContain(
    'changed in another window',
  );
  expect(
    (await run(['set', '--owner', 'lead', '--unowned', '--expected-revision', '1', '--text', 'x'])).exitCode,
  ).not.toBe(0);
  const one = JSON.parse((await run(['get', '--unowned', '--json'])).stdout!) as GoalList & {
    name: string;
    text: string;
  };
  expect([one.name, one.revision, one.text]).toEqual([
    'Unowned',
    1,
    '- Follow up onboarding\n  - Get feedback from a reviewer',
  ]);
  expect((await run(['assign', 'g1', '--owner', 'pm'])).stdout).toBe('g1 → 🛠️ PM: Onboarding.');
  expect((await run(['status', 'g1', 'at-risk', '--note', 'Reviewer is out'])).stdout).toBe(
    'g1: at-risk — Reviewer is out.',
  );
  expect((await run(['status', 'g1', 'stuck'])).exitCode).not.toBe(0);
  expect((await run(['get'])).stdout).toBe(
    [
      'Unowned, revision 2',
      '  (no goals)',
      '',
      'PM Lead: Search (lead), revision 1',
      '  g2 Customer search — none',
      '',
      '🛠️ PM: Onboarding (pm), revision 1',
      '  g1 Follow up onboarding — at-risk: Reviewer is out',
      '      - Get feedback from a reviewer',
    ].join('\n'),
  );
  const all = JSON.parse((await run(['get', '--json'])).stdout!) as Snapshot;
  expect(
    all.lists
      .flatMap((item) => item.goals)
      .map((goal: Goal) => goal.id)
      .sort(),
  ).toEqual(['g1', 'g2']);
  // The week-based options are gone.
  expect(
    (await run(['set', '--thread', 'lead', '--expected-revision', '1', '--expected-week', '2026-12-14', '--text', 'x']))
      .exitCode,
  ).not.toBe(0);
});

test('brief sources: preview and load change nothing; apply needs the current revision; the CLI shares the rules', async () => {
  const host = await setup();
  const sources = {
    bbProjectIds: ['proj_a'],
    codeHost: { kind: 'github' as const, host: 'github.example.com', repositories: ['org/app'] },
    slack: { workspace: 'Team', channels: [] },
    guidance: '',
  };
  const preview = (await host.harness.behavior.callRpc('setupPreview', { expectedRevision: 0, sources })) as {
    summary: string[];
  };
  expect(preview.summary[0]).toBe('BB projects: Project A.');
  expect(preview.summary[1]).toBe('Code host: GitHub at github.example.com (org/app).');
  expect(((await host.harness.behavior.callRpc('setupRead', {})) as SetupState).revision).toBe(0);
  await expect(
    host.harness.behavior.callRpc('setupApply', {
      expectedRevision: 0,
      sources: { ...sources, bbProjectIds: ['proj_missing'] },
    }),
  ).rejects.toThrow();
  await expect(
    host.harness.behavior.callRpc('setupApply', {
      expectedRevision: 0,
      sources: { ...sources, codeHost: { kind: 'gitlab', host: 'https://x', repositories: ['a/b'] } },
    }),
  ).rejects.toThrow('hostname');
  expect(await host.harness.behavior.callRpc('setupApply', { expectedRevision: 0, sources })).toEqual({
    revision: 1,
    sources,
  });
  await expect(host.harness.behavior.callRpc('setupApply', { expectedRevision: 0, sources })).rejects.toThrow(
    'another window',
  );
  const args = ['setup', '--sources', JSON.stringify({ ...sources, slack: null }), '--expected-revision', '1'];
  expect((await host.harness.behavior.runCli(args)).exitCode).toBe(0);
  expect(((await host.harness.behavior.callRpc('setupRead', {})) as SetupState).sources.slack).not.toBeNull();
  expect((await host.harness.behavior.runCli([...args, '--apply'])).exitCode).toBe(0);
  expect(JSON.parse((await host.harness.behavior.runCli(['status', '--json'])).stdout!)).toMatchObject({
    revision: 2,
    sources: { slack: null },
  });
  expect((await host.harness.behavior.runCli(['setup', '--apply'])).exitCode).not.toBe(0);
});

/** A fake BB automation CLI with one automation, recording each command. */
function automationCli(
  automation: { name: string; execution: { mode: string; prompt?: string } },
  { failPause = false } = {},
) {
  const commands: string[][] = [];
  let enabled = true;
  const run: RunAutomation = async (args) => {
    commands.push(args);
    if (args[1] !== 'auto_old' || args[3] !== 'proj_a') throw new Error('Unknown automation');
    if (args[0] === 'show') return { id: 'auto_old', projectId: 'proj_a', enabled, ...automation };
    if (args[0] === 'pause') {
      if (failPause) throw new Error('bb automation pause failed: timed out');
      enabled = false;
      return {};
    }
    throw new Error(`unexpected command ${args[0]}`);
  };
  return { run, commands, enabled: () => enabled };
}
const warned = (host: Host, text: string) =>
  host.harness.inspection.logEntries.some((entry) => entry.level === 'warn' && entry.message.includes(text));

test("the migration pauses the old goals automation when it is the harness's own, and never deletes it", async () => {
  const cli = automationCli({
    name: 'Agent Harness goals (owner-1)',
    execution: { mode: 'agent', prompt: 'Agent Harness workflow owner-1. Run weekly-goals-brief.' },
  });
  const host = await setup((bb) => oldStorage(bb), cli.run);
  expect(cli.commands).toEqual([
    ['show', 'auto_old', '--project', 'proj_a'],
    ['pause', 'auto_old', '--project', 'proj_a'],
  ]);
  expect(cli.enabled()).toBe(false);
  expect(
    host.harness.inspection.logEntries.some(
      (entry) => entry.level === 'info' && entry.message.includes('paused automation auto_old in project proj_a'),
    ),
  ).toBe(true);
  expect(warned(host, 'auto_old')).toBe(false);
  // The prompt prefix alone also proves ownership, for a schedule that was renamed.
  const renamed = automationCli({
    name: 'Morning goals',
    execution: { mode: 'agent', prompt: 'Agent Harness workflow owner-1. Run weekly-goals-brief.' },
  });
  await setup((bb) => oldStorage(bb), renamed.run);
  expect(renamed.enabled()).toBe(false);
});

test("an automation that is not the harness's own is left untouched, with a warning that says why", async () => {
  const cli = automationCli({ name: 'My own brief', execution: { mode: 'agent', prompt: 'Summarize my week.' } });
  const host = await setup((bb) => oldStorage(bb), cli.run);
  expect(cli.commands.map((command) => command[0])).toEqual(['show']);
  expect(cli.enabled()).toBe(true);
  expect(warned(host, 'could not pause automation auto_old in project proj_a: it is named "My own brief"')).toBe(true);
});

test('a failed pause is a warning, the migration still completes, and the next start does not try again', async () => {
  const cli = automationCli(
    { name: 'Agent Harness goals (owner-1)', execution: { mode: 'agent' } },
    { failPause: true },
  );
  const host = await setup((bb) => oldStorage(bb), cli.run);
  expect(
    warned(host, 'could not pause automation auto_old in project proj_a: bb automation pause failed: timed out'),
  ).toBe(true);
  expect(list(await read(host), null).goals.map((goal) => goal.id)).toEqual(['g1', 'g2', 'g3']);
  expect(await host.bb.storage.kv.get('goals-setup')).toBeUndefined();
  const count = cli.commands.length;
  const again = await host.harness.lifecycle.reload((bb) => registerAgentHarness(bb, { automation: cli.run }));
  disposals.push(() => again.harness.lifecycle.dispose());
  expect(cli.commands).toHaveLength(count);
});

test('a goal change refreshes the decisions list, whose pills and order depend on goals', async () => {
  const host = await setup();
  const invalidations = host.harness.inspection.experimental_rpcInvalidations;
  const before = invalidations.length;
  await save(host, 'pm', '- Search redesign', 0);
  expect(invalidations.slice(before)).toContainEqual(['decisions']);
  const afterSave = invalidations.length;
  await setStatus(host, { id: 'g1', status: 'at-risk' });
  expect(invalidations.slice(afterSave)).toContainEqual(['decisions']);
  const afterStatus = invalidations.length;
  await host.harness.behavior.callRpc('goalsAssign', { id: 'g1', owner: null });
  expect(invalidations.slice(afterStatus)).toContainEqual(['decisions']);
});
