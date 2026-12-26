import { expect, test } from 'bun:test';
import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { defineCli, defineRpcContract, type BbPluginApi } from '@get-bb/plugin-sdk';
import { createFakePluginHost, makeThreadResponse } from '@get-bb/plugin-sdk/testing';

import { DecisionBriefing } from '../../plugin/decisions/card-blocks';
import { decisionsContract, type Decision, type ListedDecision } from '../../plugin/decisions/contract';
import { decisionHandlers } from '../../plugin/decisions/decisions';
import { localDay, POINTS_PREFIX } from '../../plugin/decisions/points';
import { scopedThreads, showsItem } from '../../plugin/decisions/scope';

/**
 * The whole decision journey on a fresh, empty BB, as one end-to-end test.
 *
 * It builds a new fake BB (no daemon, no model, no user data), registers the plugin the way `server.ts`
 * does, and then drives the surfaces a user does, in order: the asking thread records a decision through
 * its CLI with the card's blocks, the Decisions tab lists it through the RPC it calls, the card is
 * rendered from that stored record, the user answers it through the RPC the button calls, and the answer
 * message reaches the asking thread. A second project then asks its own decision, and the run proves the
 * project scope with the plugin's own filter: each listed item names its project, and each scope holds only
 * what it says it holds. The run writes its transcript and the rendered card into
 * `.agent-harness/e2e/<stamp>/`, so a reviewer reads the result instead of re-running it.
 *
 * Limits, stated so a green run is not read as more than it is: this is the plugin against the SDK's own
 * test host, not a live BB. `bun run test:plugin:git` builds the plugin from a clean archive the way the
 * Git installer does; a real daemon, a real install and a real model turn are still manual.
 */

const root = path.resolve(import.meta.dir, '../..');
const outputRoot = path.join(root, '.agent-harness', 'e2e');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const dir = path.join(outputRoot, stamp);

// Two projects on one fake BB, so the project scope can be told apart from the PM tree and from All.
const SEARCH = 'project_search';
const FEED = 'project_feed';
const TREE: Record<string, { title: string; parentThreadId: string | null; projectId: string }> = {
  pm: { title: 'PM: Search', parentThreadId: null, projectId: SEARCH },
  worker: { title: 'Fix ranking', parentThreadId: 'pm', projectId: SEARCH },
  feedpm: { title: 'PM: Feed', parentThreadId: null, projectId: FEED },
  feedworker: { title: 'Fix the feed ranking', parentThreadId: 'feedpm', projectId: FEED },
};

function makeHost() {
  const sent: { threadId: string; text: string; mode: string }[] = [];
  const created = createFakePluginHost({
    pluginId: 'agent-harness',
    sdk: {
      files: {
        read: (async () => {
          throw Object.assign(new Error('HTTP 404: file not found'), { status: 404 });
        }) as never,
      },
      hosts: { get: (async ({ hostId }: { hostId: string }) => ({ id: hostId, name: 'simulator' })) as never },
      threads: {
        list: (async ({ offset = 0 }: { offset?: number }) =>
          offset
            ? []
            : Object.entries(TREE).map(([id, thread]) =>
                makeThreadResponse({ id, title: thread.title, parentThreadId: thread.parentThreadId }),
              )) as never,
        storageLocation: (async ({ threadId }: { threadId: string }) => ({
          storageRootPath: `/storage/${threadId}`,
          hostId: 'host_local',
        })) as never,
        get: (async ({ threadId, include }: { threadId: string; include?: string }) => {
          const thread = TREE[threadId];
          if (!thread) throw new Error('Thread not found');
          const response = makeThreadResponse({
            id: threadId,
            title: thread.title,
            parentThreadId: thread.parentThreadId,
            archivedAt: null,
            projectId: thread.projectId,
            environmentId: 'env',
          });
          return include === 'environment'
            ? ({ ...response, environment: { id: 'env', hostId: 'host_local' } } as never)
            : (response as never);
        }) as never,
        send: (async ({ threadId, input, mode }: { threadId: string; mode: string; input: { text: string }[] }) => {
          sent.push({ threadId, text: input[0]!.text, mode });
          return { delivery: 'started' };
        }) as never,
      },
    },
  });
  return { ...created, sent };
}

const register = (bb: BbPluginApi) => {
  const decisions = decisionHandlers(bb, () => []);
  bb.rpc.register(defineRpcContract(decisionsContract), decisions.handlers);
  bb.cli.register(defineCli({ name: 'agent-harness', summary: 'Agent Harness', commands: decisions.commands }));
};

/** The browser that can draw the card, if this machine has one. */
function browser(): string | null {
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    Bun.which('chromium') ?? '',
    Bun.which('google-chrome') ?? '',
  ];
  return candidates.find((candidate) => candidate.length > 0 && Bun.file(candidate).size > 0) ?? null;
}

test('a fresh BB records a decision, a user answers it, and the answer reaches the asking thread', async () => {
  const log: string[] = [];
  const say = (text: string) => {
    log.push(text);
    console.log(text);
  };
  const { bb, harness, sent } = makeHost();
  try {
    register(bb);
    const call = harness.behavior.callRpc as (method: string, input: unknown) => Promise<unknown>;
    const cli = (argv: string[]) => harness.behavior.runCli(['decisions', ...argv], { threadId: 'worker' });

    say(
      `# Decision journey on a fresh BB\n\nRun at ${new Date().toISOString()}. Threads: pm (PM: Search), worker (Fix ranking). No daemon, no install, no user data.`,
    );

    // 1. The asking thread records a decision with the card's blocks, through its own CLI.
    const add = await cli([
      'add',
      '--question',
      'Merge the finished Editor work into your local RapPad?',
      '--summary',
      'One local merge of the exact build that passed every check. It moves the modernize-rappad checkout forward and leaves the source branch alone.',
      '--merges',
      'Editor agent streaming indicator',
      '--merges',
      'Product feedback panel',
      '--merges',
      'Three Editor regression test files',
      '--verified',
      '--check',
      'Dashboard reference matched',
      '--affects',
      'This Mac only. No push, no deploy.',
      '--if-nothing',
      'Nothing moves. The build and its reports stay on the branch.',
      '--context',
      'build 2fb6a993 → parent 26cc73be\ngate run-20261223-54954-boft6w · ship run-UAmY76Ii\n/Users/example/.worktrees/rappad/modernize-rappad',
      '--option',
      'Merge it locally',
      '--option',
      'Leave it on the branch',
      '--recommend',
      'Merge it locally: the suite passed on this exact build',
      '--json',
    ]);
    expect(add.exitCode).toBe(0);
    const decision = JSON.parse(add.stdout) as Decision;
    expect(decision.status).toBe('open');
    expect(decision.blocks).toHaveLength(4);
    say(
      `\n## 1. The asking thread records it\n\nbb agent-harness decisions add … → exit ${add.exitCode}, id ${decision.id}, ${decision.blocks.length} blocks: ${decision.blocks.map((block) => block.kind).join(', ')}`,
    );

    // 2. The Decisions tab lists it through the RPC the panel calls, and gets the card's data.
    const listed = (await call('decisions', { threadId: 'worker' })) as ListedDecision[];
    expect(listed).toHaveLength(1);
    const card = listed[0]!;
    expect(card.id).toBe(decision.id);
    expect(card.pmTitle).toBe('PM: Search');
    expect(card.blocks.map((block) => block.kind)).toEqual(['summary', 'list', 'checks', 'rows']);
    say(
      `\n## 2. The Decisions tab lists it\n\ndecisions RPC → 1 open card, blocks ${card.blocks.map((block) => block.kind).join(', ')}, pmTitle ${card.pmTitle}`,
    );

    // 3. The card, rendered from that stored record rather than from a fixture.
    await mkdir(dir, { recursive: true });
    const css = await Bun.file(path.join(root, 'plugin', 'decisions', 'decisions.css')).text();
    const shots: string[] = [];
    {
      const name = 'card-recorded';
      const body = renderToStaticMarkup(<DecisionBriefing decision={card} />);
      const file = path.join(dir, `${name}.html`);
      await Bun.write(
        file,
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${name}</title>
<style>:root{color-scheme:dark;--background:#0f1113;--foreground:#e6e8eb;--muted-foreground:#9aa3ad;--border:#2a2f35;--card:#15181b;--accent:#1f242a;--secondary:#1a1e22;--primary:#7db4f5;--primary-foreground:#0b0d0f;--destructive:#ef4444}
body{margin:0;background:#0b0d0f;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;width:760px}
main{padding:18px 22px}.decisions-panel{height:auto}.decisions-scroll{overflow:visible;padding:0}.decision-card{font-family:inherit}
${css}</style></head><body><main><div class="decisions-panel"><div class="decisions-scroll"><div class="decision-card">${body}</div></div></div></main></body></html>`,
      );
      const exe = browser();
      const png = path.join(dir, `${name}.png`);
      const child = exe
        ? Bun.spawn(
            [
              exe,
              '--headless=new',
              '--disable-gpu',
              '--hide-scrollbars',
              '--force-device-scale-factor=2',
              '--window-size=760,520',
              `--screenshot=${png}`,
              `file://${file}`,
            ],
            { stdout: 'ignore', stderr: 'ignore' },
          )
        : null;
      if (child) expect(await child.exited).toBe(0);
      if (child) {
        expect(await Bun.file(png).exists()).toBe(true);
        shots.push(png);
      }
    }
    say(
      `\n## 3. The card, from the record\n\n${shots.length ? shots.map((file) => path.relative(root, file)).join('\n') : 'no browser on this machine, so HTML only'}`,
    );

    // 4. The user answers it through the RPC the card's button calls.
    const decided = (await call('decideDecision', {
      id: decision.id,
      answer: 'Merge it locally',
      decidedBy: 'user',
    })) as Decision;
    expect(decided).toMatchObject({ status: 'decided', answer: 'Merge it locally', delivered: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.threadId).toBe('worker');
    expect(sent[0]!.text).toContain(`[Decision ${decision.id} answered by the user]`);
    say(
      `\n## 4. The user answers it\n\ndecideDecision → ${decided.status}, answer "${decided.answer}". The asking thread got, mode ${sent[0]!.mode}:\n\n${sent[0]!.text.split('\n').slice(0, 6).join('\n')}\n…`,
    );

    // 5. The answer added the item's points to the day it was answered, once, with the asking thread's project.
    const today = localDay(Date.now());
    const ledgerKeys = await bb.storage.kv.list(POINTS_PREFIX);
    expect(ledgerKeys).toEqual([`${POINTS_PREFIX}${today}:${decision.id}`]);
    const entry = await bb.storage.kv.get(ledgerKeys[0]!);
    expect(entry).toMatchObject({
      decisionId: decision.id,
      day: today,
      // The asking thread's own project, which this BB gives it: the ledger keeps days per project.
      projectId: SEARCH,
      points: decision.points,
      kind: 'decision',
    });
    const points = (await call('points', { from: today, to: today })) as {
      days: { day: string; points: number; decisions: { id: string }[] }[];
      totals: { points: number; decisions: number };
      oldestDay: string | null;
    };
    expect(points.days.map((day) => [day.day, day.points, day.decisions.length])).toEqual([
      [today, decision.points, 1],
    ]);
    expect(points.totals).toEqual({ points: decision.points, decisions: 1 });
    say(
      `\n## 5. The points it earned\n\nledger → one entry for ${decision.id}: ${decision.points} points on ${today}, project ${SEARCH}. The points RPC returns one day worth ${points.days[0]!.points}.`,
    );

    // 6. The CLI prints it back, decided, and it leaves the open list.
    const show = await cli(['show', decision.id]);
    expect(show.exitCode).toBe(0);
    expect(show.stdout).toContain('decided');
    expect(show.stdout).toContain('Merge it locally');
    expect(await call('decisions', { threadId: 'worker' })).toEqual([]);
    say(`\n## 6. Read back\n\ndecisions show → decided; the open list is empty again.`);

    // 6. A second project on the same BB: every listed item names its own project, and each scope shows only its own.
    const feedAdd = await harness.behavior.runCli(
      [
        'decisions',
        'add',
        '--question',
        'Ship the new feed ranking?',
        '--option',
        'Ship it',
        '--option',
        'Wait',
        '--json',
      ],
      { threadId: 'feedworker' },
    );
    expect(feedAdd.exitCode).toBe(0);
    const feed = JSON.parse(feedAdd.stdout) as Decision;
    const both = (await call('decisions', { status: 'all' })) as ListedDecision[];
    expect(both.map((item) => [item.id, item.projectId])).toEqual([
      [feed.id, FEED],
      [decision.id, SEARCH],
    ]);
    // The scopes the panel draws, applied to the same two items through the plugin's own filter.
    const sides = (projectId: string) => ({
      projectId,
      familyIds: new Set(
        Object.entries(TREE)
          .filter(([, thread]) => thread.projectId === projectId)
          .map(([id]) => id),
      ),
    });
    const inScope = (scope: 'project' | 'family' | 'all', projectId: string) =>
      both.filter((item) => showsItem(scope, sides(projectId), item.threadId, item.projectId)).map((item) => item.id);
    expect([inScope('project', SEARCH), inScope('project', FEED)]).toEqual([[decision.id], [feed.id]]);
    expect([inScope('family', SEARCH), inScope('family', FEED)]).toEqual([[decision.id], [feed.id]]);
    expect(inScope('all', SEARCH)).toHaveLength(2);
    // The hierarchy is drawn from the same scope: the open project alone, and both projects in All.
    const sidebar = Object.entries(TREE).map(([id, thread]) => ({
      id,
      projectId: thread.projectId,
      parentThreadId: thread.parentThreadId,
    }));
    const chart = (scope: 'project' | 'family' | 'all', projectId: string, currentThreadId: string) =>
      scopedThreads(scope, sides(projectId), sidebar, currentThreadId).map((thread) => thread.id);
    expect(chart('project', SEARCH, 'worker')).toEqual(['pm', 'worker']);
    expect(chart('project', FEED, 'feedworker')).toEqual(['feedpm', 'feedworker']);
    expect(chart('all', SEARCH, 'worker')).toHaveLength(4);
    // A reader on a thread no scope shows gets the whole chart instead of an empty one.
    expect(chart('project', SEARCH, 'feedworker')).toHaveLength(4);
    say(
      `\n## 7. Two projects\n\nThe list names the project of each item: ${both.map((item) => `${item.id} → ${item.projectId}`).join(', ')}.\n` +
        `The project scope of ${SEARCH} holds ${inScope('project', SEARCH).length} of ${both.length}; All holds ${inScope('all', SEARCH).length}.\n` +
        `The hierarchy draws ${chart('project', SEARCH, 'worker').join(', ')} for ${SEARCH}, ${chart('project', FEED, 'feedworker').join(', ')} for ${FEED}, and every thread for a reader outside both.`,
    );

    await Bun.write(path.join(dir, 'transcript.md'), `${log.join('\n')}\n`);
    await Bun.write(
      path.join(dir, 'decision.json'),
      JSON.stringify(
        {
          added: decision,
          listedAsCard: card,
          decided,
          ledger: entry,
          points,
          secondProject: feed,
          answerMessage: sent[0]!.text,
        },
        null,
        2,
      ) + '\n',
    );
    // One run at a time: the newest transcript, so the folder does not grow with every test run.
    for (const old of (await readdir(outputRoot)).filter((name) => name !== stamp))
      await rm(path.join(outputRoot, old), { recursive: true, force: true });
    say(`\nWrote ${path.relative(root, path.join(dir, 'transcript.md'))}.`);
  } finally {
    await harness.lifecycle.dispose();
  }
});
