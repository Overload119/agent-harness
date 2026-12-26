import { cliCommand, defineCli, PluginCliError, type BbPluginApi, type PluginCliCommand } from '@get-bb/plugin-sdk';
import { formatGoals, sourcesSchema, STATUSES, type GoalList, type Snapshot } from './contract';
import type { GoalsService } from './service';

const nameOf = (snapshot: Snapshot, owner: string | null) =>
  owner === null ? 'Unowned' : (snapshot.pms.find((pm) => pm.id === owner)?.title ?? owner);
const describe = (snapshot: Snapshot, list: GoalList) =>
  [
    `${nameOf(snapshot, list.owner)}${list.owner ? ` (${list.owner})` : ''}, revision ${list.revision}`,
    ...(list.goals.length
      ? list.goals.map(
          (goal) =>
            `  ${goal.id}${goal.lower ? ' [lower]' : ''} ${goal.text}${goal.owner ? ` — ${goal.status}${goal.note ? `: ${goal.note}` : ''}` : ''}` +
            (goal.details
              ? `\n${goal.details
                  .split('\n')
                  .map((line) => `      ${line.replace(/^ {2}/, '')}`)
                  .join('\n')}`
              : ''),
        )
      : ['  (no goals)']),
  ].join('\n');
const ownerOptions = {
  owner: { type: 'string' as const, placeholder: 'thread', description: "The owning PM thread's ID" },
  unowned: { type: 'boolean' as const, description: 'The Unowned list: goals no PM owns' },
};
const json = { type: 'boolean' as const, description: 'Return JSON' };
const fail = (cause: unknown): never => {
  throw new PluginCliError(cause instanceof Error ? cause.message : String(cause), { code: 'invalid_value' });
};

/**
 * `bb agent-harness …`. BB allows one command per plugin, so other features add their subcommands through `extra`,
 * for example `spoiler check` and `decisions add`.
 */
export function registerHarnessCli(bb: BbPluginApi, goals: GoalsService, extra: Record<string, PluginCliCommand> = {}) {
  bb.cli.register(
    defineCli({
      name: 'agent-harness',
      summary: 'Goals, decisions, thread search, spoiler checks and brief sources',
      commands: {
        ...extra,
        setup: cliCommand({
          summary: 'Open the brief sources form in a BB thread, or preview/apply explicit sources JSON',
          options: {
            thread: { type: 'string', description: 'Thread where the form opens; defaults to the invoking thread' },
            sources: { type: 'string', description: 'Sources JSON; preview unless --apply is passed' },
            'expected-revision': { type: 'string', description: 'Revision from status, required with --sources' },
            apply: { type: 'boolean', description: 'Apply the supplied sources after reviewing their preview' },
            json,
          },
          async run(input, context) {
            const options = input.options;
            if (options.sources !== undefined) {
              if (!/^\d+$/.test(options['expected-revision'] ?? ''))
                throw new Error('Pass --expected-revision from bb agent-harness status --json.');
              const request = {
                sources: sourcesSchema.parse(JSON.parse(options.sources)),
                expectedRevision: Number(options['expected-revision']),
              };
              return {
                exitCode: 0,
                stdout: JSON.stringify(options.apply ? await goals.apply(request) : await goals.preview(request)),
              };
            }
            if (options.apply || options['expected-revision'] !== undefined)
              throw new Error('--apply and --expected-revision require --sources.');
            const threadId = options.thread || context.threadId;
            if (!threadId)
              throw new Error(
                'Open Settings → Agent Harness → Brief sources, or run this command in a BB thread (or pass --thread). For unattended setup, use --sources and --expected-revision.',
              );
            await bb.sdk.threads.get({ threadId });
            const result = await bb.ui.requestInput(
              {
                threadId,
                rendererId: 'setup',
                title: 'Agent Harness brief sources',
                payload: { originThreadId: threadId },
              },
              { signal: context.signal },
            );
            return {
              exitCode: 0,
              stdout: result.outcome === 'cancelled' ? 'Setup cancelled.' : JSON.stringify(await goals.readSetup()),
            };
          },
        }),
        status: cliCommand({
          summary: 'Read the saved brief sources and their revision',
          options: { json },
          async run() {
            return { exitCode: 0, stdout: JSON.stringify(await goals.readSetup()) };
          },
        }),
        'goals get': cliCommand({
          summary: "Read goals (no writes): every list, or one owner's list with its revision",
          options: { ...ownerOptions, json },
          constraints: [{ kind: 'at-most-one', options: ['owner', 'unowned'] }],
          async run(input) {
            const snapshot = await goals.read();
            const owner = input.options.owner ?? null;
            if (input.options.owner !== undefined || input.options.unowned) {
              const list = snapshot.lists.find((item) => item.owner === owner) ?? {
                owner,
                revision: 0,
                updatedAt: null,
                goals: [],
              };
              return {
                exitCode: 0,
                stdout: input.options.json
                  ? JSON.stringify({ ...list, name: nameOf(snapshot, owner), text: formatGoals(list.goals) })
                  : describe(snapshot, list),
              };
            }
            const shown = snapshot.lists.filter((list) => list.goals.length || list.owner === null);
            return {
              exitCode: 0,
              stdout: input.options.json
                ? JSON.stringify(snapshot)
                : shown.map((list) => describe(snapshot, list)).join('\n\n'),
            };
          },
        }),
        'goals set': cliCommand({
          summary: "Replace one owner's goals with the user's text; rejects a stale revision",
          description:
            'One goal per line at the left margin; indented lines are its details; a "Lower Priority" line starts that part. Unchanged goals keep their IDs and status. Read the list\'s text and revision with goals get --owner/--unowned --json first. Use only on the user\'s request.',
          options: {
            ...ownerOptions,
            text: { type: 'string', required: true, description: 'The whole list as the user wants it' },
            'expected-revision': { type: 'string', required: true, description: "The list's revision from goals get" },
            json,
          },
          constraints: [{ kind: 'exactly-one', options: ['owner', 'unowned'] }],
          async run(input) {
            const revision = input.options['expected-revision'];
            if (!/^\d+$/.test(revision))
              throw new PluginCliError('expected-revision must be a nonnegative integer', { code: 'invalid_value' });
            const owner = input.options.owner ?? null;
            const snapshot = await goals
              .save({ owner, text: input.options.text, expectedRevision: Number(revision) })
              .catch(fail);
            const list = snapshot.lists.find((item) => item.owner === owner)!;
            return {
              exitCode: 0,
              stdout: input.options.json ? JSON.stringify(list) : `Saved.\n${describe(snapshot, list)}`,
            };
          },
        }),
        'goals assign': cliCommand({
          summary: 'Give one goal to a PM, or make it Unowned; its status starts over',
          description: "Use only on the user's request.",
          positionals: [{ name: 'goal', description: 'Goal ID, such as g12', required: true }],
          options: { ...ownerOptions, json },
          constraints: [{ kind: 'exactly-one', options: ['owner', 'unowned'] }],
          async run(input) {
            const owner = input.options.owner ?? null;
            const snapshot = await goals.assign({ id: input.positionals.goal, owner }).catch(fail);
            return {
              exitCode: 0,
              stdout: input.options.json
                ? JSON.stringify(snapshot)
                : `${input.positionals.goal} → ${nameOf(snapshot, owner)}.`,
            };
          },
        }),
        'goals status': cliCommand({
          summary:
            'Report progress on a goal your PM owns: none, on-track, at-risk or done, with an optional one-line note',
          description:
            "The goal text stays as the user wrote it. Without --note the last note stays; --note '' clears it.",
          positionals: [
            { name: 'goal', description: 'Goal ID, such as g12', required: true },
            { name: 'status', description: STATUSES.join(', '), required: true },
          ],
          options: { note: { type: 'string', placeholder: 'text', description: 'One line on where it stands' }, json },
          async run(input) {
            const snapshot = await goals
              .setStatus({ id: input.positionals.goal, status: input.positionals.status, note: input.options.note })
              .catch(fail);
            const goal = snapshot.lists
              .flatMap((list) => list.goals)
              .find((item) => item.id === input.positionals.goal)!;
            return {
              exitCode: 0,
              stdout: input.options.json
                ? JSON.stringify(goal)
                : `${goal.id}: ${goal.status}${goal.note ? ` — ${goal.note}` : ''}.`,
            };
          },
        }),
      },
    }),
  );
}
