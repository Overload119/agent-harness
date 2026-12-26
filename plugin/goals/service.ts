import type { BbPluginApi } from '@get-bb/plugin-sdk';
import { z } from 'zod';
import { isGoalOwnerTitle } from '../threads-model';
import { pluginDatabase } from '../database';
import { pauseOldAutomation, runAutomation, type RunAutomation } from './automation';
import {
  assignSchema,
  CODE_HOST_LABELS,
  defaultSources,
  parseGoals,
  saveSchema,
  setupInputSchema,
  sourcesSchema,
  statusSchema,
  upgradeSources,
  type Goal,
  type GoalList,
  type Pm,
  type SetupInput,
  type SetupState,
  type Snapshot,
  type Sources,
  type Status,
} from './contract';

/** Unowned is stored as an empty owner, so it can be a primary key. */
const key = (owner: string | null) => owner ?? '';
const ownerOf = (stored: string) => (stored === '' ? null : stored);

type Row = {
  id: string;
  owner: string;
  position: number;
  text: string;
  details: string;
  lower: number;
  status: Status;
  note: string | null;
  statusAt: string | null;
};

/** The KV keys of the week-based goals (Agent Harness 0.4 and earlier). Read once by the migration, then deleted. */
export const OLD_SETUP_KEY = 'goals-setup';
export const OLD_GOALS_PREFIX = 'goals:';
const oldGoalsSchema = z
  .object({ threadId: z.string(), text: z.string(), updatedAt: z.string().nullable() })
  .passthrough();
const oldSetupSchema = z
  .object({
    revision: z.number().int().nonnegative().catch(0),
    configuration: z
      .object({ targetThreadId: z.string().catch(''), sources: z.unknown() })
      .passthrough()
      .partial()
      .catch({}),
    automationId: z.string().nullable().catch(null),
    automationProjectId: z.string().nullable().catch(null),
    owner: z.string().nullable().catch(null),
  })
  .passthrough();
const SETUP_KEY = 'brief-setup';
const MIGRATED = 'migrated_week_goals';

/**
 * Goals with owners. Each goal is a row with a stable ID (`g1`, `g2`, …) and an owner: a `PM: …` or `PM Lead: …`
 * thread, or Unowned. Each owner's list has its own revision, so saving one PM's goals never conflicts with another's.
 * Nothing reads goals on a schedule; briefs run only on request.
 */
export function createGoalsService(
  bb: BbPluginApi,
  {
    automation = runAutomation,
    onChange,
  }: {
    /** The BB automation CLI, used once by the migration to pause the 0.4 brief schedule. */
    automation?: RunAutomation;
    /** Called after every change to goals, after the `goals-changed` event. */
    onChange?: () => void;
  } = {},
) {
  const db = pluginDatabase(bb);

  const listRows = db.prepare(`SELECT owner, revision, updated_at AS updatedAt FROM goal_lists`);
  const listRow = db.prepare(`SELECT revision FROM goal_lists WHERE owner = ?`);
  const putList =
    db.prepare(`INSERT INTO goal_lists (owner, revision, updated_at) VALUES (@owner, @revision, @updatedAt)
    ON CONFLICT(owner) DO UPDATE SET revision = excluded.revision, updated_at = excluded.updated_at`);
  const goalRows = db.prepare(`SELECT id, owner, position, text, details, lower, status, note, status_at AS statusAt
    FROM goal_items ORDER BY owner, position`);
  const goalRow = db.prepare(
    `SELECT id, owner, position, text, details, lower, status, note, status_at AS statusAt FROM goal_items WHERE id = ?`,
  );
  const ownerGoals = db.prepare(`SELECT id, owner, position, text, details, lower, status, note, status_at AS statusAt
    FROM goal_items WHERE owner = ? ORDER BY position`);
  const putGoal =
    db.prepare(`INSERT INTO goal_items (id, owner, position, text, details, lower, status, note, status_at)
    VALUES (@id, @owner, @position, @text, @details, @lower, @status, @note, @statusAt)
    ON CONFLICT(id) DO UPDATE SET owner = excluded.owner, position = excluded.position, text = excluded.text,
      details = excluded.details, lower = excluded.lower, status = excluded.status, note = excluded.note, status_at = excluded.status_at`);
  const removeGoal = db.prepare(`DELETE FROM goal_items WHERE id = ?`);
  const lastPosition = db.prepare(`SELECT COALESCE(MAX(position), -1) AS last FROM goal_items WHERE owner = ?`);
  const meta = db.prepare(`SELECT value FROM goal_meta WHERE key = ?`);
  const putMeta = db.prepare(
    `INSERT INTO goal_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  );

  const nextId = () => {
    const value = (meta.get('next_goal') as { value: number } | undefined)?.value ?? 1;
    putMeta.run('next_goal', value + 1);
    return `g${value}`;
  };
  const bump = (owner: string | null, now: string) => {
    const current = (listRow.get(key(owner)) as { revision: number } | undefined)?.revision ?? 0;
    putList.run({ owner: key(owner), revision: current + 1, updatedAt: now });
  };
  const toGoal = (row: Row): Goal => ({
    id: row.id,
    owner: ownerOf(row.owner),
    text: row.text,
    details: row.details,
    lower: !!row.lower,
    status: row.status,
    note: row.note,
    statusAt: row.statusAt,
  });

  /**
   * The week-based goals of Agent Harness 0.4 become Unowned goals, in their order, once. The text comes from the
   * configured Goals thread's record, or else the newest saved record. Only the evidence sources of the old setup
   * still apply; the target thread, schedule, timezone and execution settings are dropped.
   */
  async function migrate() {
    const oldKeys = (await bb.storage.kv.list(OLD_GOALS_PREFIX)).filter((stored) =>
      stored.startsWith(OLD_GOALS_PREFIX),
    );
    const oldSetup = oldSetupSchema.safeParse(await bb.storage.kv.get(OLD_SETUP_KEY));
    if (!(meta.get(MIGRATED) as { value: number } | undefined)) {
      const records = (
        await Promise.all(oldKeys.map(async (stored) => oldGoalsSchema.safeParse(await bb.storage.kv.get(stored))))
      ).flatMap((result) => (result.success && result.data.text.trim() ? [result.data] : []));
      const target = oldSetup.success ? oldSetup.data.configuration.targetThreadId : undefined;
      const chosen =
        records.find((record) => target && record.threadId === target) ??
        records.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))[0];
      db.transaction(() => {
        if (chosen) {
          const parsed = parseGoals(chosen.text);
          const start = (lastPosition.get('') as { last: number }).last + 1;
          parsed.forEach((goal, index) =>
            putGoal.run({
              id: nextId(),
              owner: '',
              position: start + index,
              ...goal,
              lower: goal.lower ? 1 : 0,
              status: 'none',
              note: null,
              statusAt: null,
            }),
          );
          if (parsed.length) bump(null, chosen.updatedAt ?? new Date().toISOString());
        }
        putMeta.run(MIGRATED, 1);
      })();
      if (chosen) bb.log.info(`Moved the week-based goals of thread ${chosen.threadId} into Unowned goals.`);
    }
    if (oldSetup.success) {
      if ((await bb.storage.kv.get(SETUP_KEY)) === undefined) {
        const sources = sourcesSchema.safeParse(upgradeSources(oldSetup.data.configuration.sources));
        await bb.storage.kv.set(SETUP_KEY, {
          revision: sources.success ? oldSetup.data.revision : 0,
          sources: sources.success ? sources.data : defaultSources(),
        });
      }
      // One attempt: the old setup is deleted below, so a failed pause is reported once and never retried.
      if (oldSetup.data.automationId) {
        const result = await pauseOldAutomation(
          automation,
          oldSetup.data.automationId,
          oldSetup.data.automationProjectId,
          oldSetup.data.owner,
        );
        if (result.paused) bb.log.info(result.message);
        else bb.log.warn(result.message);
      }
    }
    // Deleted last, so a failure above leaves the old data for the next start.
    for (const stored of oldKeys) await bb.storage.kv.delete(stored);
    if (oldSetup.success) await bb.storage.kv.delete(OLD_SETUP_KEY);
  }

  /** Live PM threads, for the panel's tree and to name owners. A failed listing leaves the tree empty, not the goals. */
  async function pms(): Promise<Pm[]> {
    const found: Pm[] = [];
    try {
      for (let offset = 0; offset < 2000; offset += 200) {
        const page = await bb.sdk.threads.list({ archived: false, limit: 200, offset });
        for (const thread of page) {
          const title = thread.title ?? thread.titleFallback ?? '';
          if (isGoalOwnerTitle(title) && thread.visibility !== 'hidden')
            found.push({ id: thread.id, title, parentThreadId: thread.parentThreadId ?? null });
        }
        if (page.length < 200) break;
      }
    } catch (cause) {
      bb.log.warn(`Could not list PM threads: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
    return found;
  }

  function lists(): GoalList[] {
    const byOwner = new Map<string, GoalList>([['', { owner: null, revision: 0, updatedAt: null, goals: [] }]]);
    for (const row of listRows.all() as { owner: string; revision: number; updatedAt: string | null }[]) {
      byOwner.set(row.owner, {
        owner: ownerOf(row.owner),
        revision: row.revision,
        updatedAt: row.updatedAt,
        goals: [],
      });
    }
    for (const row of goalRows.all() as Row[]) {
      if (!byOwner.has(row.owner))
        byOwner.set(row.owner, { owner: ownerOf(row.owner), revision: 0, updatedAt: null, goals: [] });
      byOwner.get(row.owner)!.goals.push(toGoal(row));
    }
    return [...byOwner.values()];
  }
  async function read(): Promise<Snapshot> {
    const live = await pms();
    // An owner that is not a live PM thread (renamed, archived) is still named, so its goals are not lost from view.
    const missing = lists().flatMap((list) =>
      list.owner && list.goals.length && !live.some((pm) => pm.id === list.owner) ? [list.owner] : [],
    );
    const others = await Promise.all(
      missing.map((id) =>
        bb.sdk.threads.get({ threadId: id }).then(
          (thread) => ({
            id,
            title: thread.title ?? thread.titleFallback ?? id,
            parentThreadId: thread.parentThreadId ?? null,
          }),
          () => ({ id, title: `Thread ${id} (not found)`, parentThreadId: null }),
        ),
      ),
    );
    return { lists: lists(), pms: [...live, ...others] };
  }
  const changed = () => {
    bb.realtime.publish('goals-changed', {});
    onChange?.();
  };
  async function requireOwner(owner: string | null) {
    if (owner)
      await bb.sdk.threads.get({ threadId: owner }).catch(() => {
        throw new Error(`Thread ${owner} not found. A goal's owner is a PM thread ID, or Unowned.`);
      });
  }

  async function save(raw: unknown): Promise<Snapshot> {
    const input = saveSchema.parse(raw);
    await requireOwner(input.owner);
    db.transaction(() => {
      const revision = (listRow.get(key(input.owner)) as { revision: number } | undefined)?.revision ?? 0;
      if (input.expectedRevision !== revision) {
        throw new Error(
          'These goals changed in another window. Reload the saved goals before saving again; your draft is still here.',
        );
      }
      const existing = ownerGoals.all(key(input.owner)) as Row[];
      const parsed = parseGoals(input.text);
      // A goal keeps its ID and its PM's status when its text is unchanged, or, failing that, when it was reworded in place.
      const kept: (Row | undefined)[] = parsed.map(() => undefined);
      const used = new Set<string>();
      parsed.forEach((goal, index) => {
        const same = existing.find((row) => !used.has(row.id) && row.text === goal.text);
        if (same) {
          kept[index] = same;
          used.add(same.id);
        }
      });
      parsed.forEach((_, index) => {
        const inPlace = existing[index];
        if (!kept[index] && inPlace && !used.has(inPlace.id) && !parsed.some((goal) => goal.text === inPlace.text)) {
          kept[index] = inPlace;
          used.add(inPlace.id);
        }
      });
      for (const row of existing) if (!used.has(row.id)) removeGoal.run(row.id);
      parsed.forEach((goal, position) => {
        const row = kept[position];
        putGoal.run({
          id: row?.id ?? nextId(),
          owner: key(input.owner),
          position,
          text: goal.text,
          details: goal.details,
          lower: goal.lower ? 1 : 0,
          status: row?.status ?? 'none',
          note: row?.note ?? null,
          statusAt: row?.statusAt ?? null,
        });
      });
      putList.run({ owner: key(input.owner), revision: revision + 1, updatedAt: new Date().toISOString() });
    })();
    changed();
    return read();
  }
  async function assign(raw: unknown): Promise<Snapshot> {
    const input = assignSchema.parse(raw);
    await requireOwner(input.owner);
    db.transaction(() => {
      const row = goalRow.get(input.id) as Row | undefined;
      if (!row) throw new Error(`Goal ${input.id} not found.`);
      if (row.owner === key(input.owner)) return;
      const now = new Date().toISOString();
      // The new owner has not reported on it yet, so the old owner's status does not travel with the goal.
      putGoal.run({
        ...row,
        owner: key(input.owner),
        position: (lastPosition.get(key(input.owner)) as { last: number }).last + 1,
        status: 'none',
        note: null,
        statusAt: null,
      });
      // Both lists changed, so an open draft of either must reload before it saves.
      bump(ownerOf(row.owner), now);
      bump(input.owner, now);
    })();
    changed();
    return read();
  }
  async function setStatus(raw: unknown): Promise<Snapshot> {
    const input = statusSchema.parse(raw);
    const row = goalRow.get(input.id) as Row | undefined;
    if (!row) throw new Error(`Goal ${input.id} not found.`);
    // A status is not part of the goal text, so it does not change the list's revision or break an open draft.
    putGoal.run({
      ...row,
      status: input.status,
      note: input.note === undefined ? row.note : input.note || null,
      statusAt: new Date().toISOString(),
    });
    changed();
    return read();
  }

  // Brief sources: where an on-demand brief may look for evidence. Saved only by an explicit apply with the current revision.
  let tail: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work);
    tail = next.catch(() => undefined);
    return next;
  };
  async function readSetup(): Promise<SetupState> {
    const stored = await bb.storage.kv.get<SetupState>(SETUP_KEY);
    return stored ?? { revision: 0, sources: defaultSources() };
  }
  async function validate(raw: SetupInput): Promise<Sources> {
    const { expectedRevision, sources } = setupInputSchema.parse(raw);
    if (expectedRevision !== (await readSetup()).revision)
      throw new Error('Brief sources changed in another window. Reload them before applying.');
    for (const projectId of sources.bbProjectIds) await bb.sdk.projects.get({ projectId });
    if (sources.codeHost) {
      if (!/^[a-zA-Z0-9.-]+(?::\d+)?$/.test(sources.codeHost.host))
        throw new Error('Code host must be a hostname without a URL or credentials.');
      if (
        !sources.codeHost.repositories.length ||
        sources.codeHost.repositories.some((repo) => !/^[\w.-]+(?:\/[\w.-]+)+$/.test(repo))
      )
        throw new Error('Enter repositories as owner/name paths.');
    }
    return sources;
  }
  async function preview(input: SetupInput) {
    const sources = await validate(input);
    const projects = await Promise.all(
      sources.bbProjectIds.map(async (projectId) => (await bb.sdk.projects.get({ projectId })).name),
    );
    return {
      sources,
      summary: [
        `BB projects: ${projects.join(', ') || 'none'}.`,
        `Code host: ${sources.codeHost ? `${CODE_HOST_LABELS[sources.codeHost.kind]} at ${sources.codeHost.host} (${sources.codeHost.repositories.join(', ')})` : 'off'}.`,
        `Slack: ${sources.slack ? `${sources.slack.workspace} (${sources.slack.channels.join(', ') || 'all accessible channels'})` : 'off'}.`,
        ...(sources.guidance ? [`Additional evidence guidance: ${sources.guidance}`] : []),
        "A brief runs only when you ask for one. It checks access with the agent's own connected tools; setup reads no credentials.",
      ],
    };
  }
  const apply = (input: SetupInput) =>
    serial(async () => {
      const sources = await validate(input);
      const next = { revision: (await readSetup()).revision + 1, sources };
      await bb.storage.kv.set(SETUP_KEY, next);
      return next;
    });
  const projects = async () =>
    (await bb.sdk.projects.list({ includePersonal: true })).map((project) => ({ id: project.id, label: project.name }));

  return {
    /** Moves the week-based goals of an older version into Unowned. Call once before serving requests. */
    migrate,
    read,
    save,
    assign,
    setStatus,
    /** Every goal, read straight from the database with no thread lookups. */
    goals: (): Goal[] => (goalRows.all() as Row[]).map(toGoal),
    readSetup,
    preview,
    apply,
    projects,
  };
}
export type GoalsService = ReturnType<typeof createGoalsService>;
