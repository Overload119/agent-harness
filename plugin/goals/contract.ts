import { z } from 'zod';

export const MAX_GOALS_LENGTH = 12_000;
export const NOTE_MAX = 300;
export const STATUSES = ['none', 'on-track', 'at-risk', 'done'] as const;
export type Status = (typeof STATUSES)[number];
export const goalIdSchema = z.string().regex(/^g\d+$/, 'a goal ID looks like g12');
/** The owner of a goal: a PM thread, or null for Unowned. */
const ownerSchema = z.string().min(1).max(200).nullable();

export const goalSchema = z.object({
  id: goalIdSchema,
  owner: ownerSchema,
  /** The goal's first line, without its bullet. */
  text: z.string(),
  /** The indented lines under the goal, exactly as written. */
  details: z.string(),
  /** From the "Lower Priority" part of its owner's list. */
  lower: z.boolean(),
  /** Written by the owning PM; never by the goal text editor. */
  status: z.enum(STATUSES),
  note: z.string().nullable(),
  statusAt: z.string().nullable(),
});
export type Goal = z.infer<typeof goalSchema>;
export const listSchema = z.object({
  owner: ownerSchema,
  revision: z.number().int().nonnegative(),
  updatedAt: z.string().nullable(),
  goals: z.array(goalSchema),
});
export type GoalList = z.infer<typeof listSchema>;
/** A thread that can own goals, as the panel lists it. `parentThreadId` nests a PM under its lead. */
export const pmSchema = z.object({ id: z.string(), title: z.string(), parentThreadId: z.string().nullable() });
export type Pm = z.infer<typeof pmSchema>;
/** Every list that has ever been saved, Unowned first, and the live PM threads. */
export const snapshotSchema = z.object({ lists: z.array(listSchema), pms: z.array(pmSchema) });
export type Snapshot = z.infer<typeof snapshotSchema>;

export const saveSchema = z
  .object({
    owner: ownerSchema,
    text: z.string().max(MAX_GOALS_LENGTH),
    expectedRevision: z.number().int().nonnegative(),
  })
  .strict();
export const assignSchema = z.object({ id: goalIdSchema, owner: ownerSchema }).strict();
export const statusSchema = z
  .object({ id: goalIdSchema, status: z.enum(STATUSES), note: z.string().trim().max(NOTE_MAX).nullable().optional() })
  .strict();

/**
 * Where an on-demand brief may look for evidence. Nothing reads goals on a schedule; the `weekly-goals-brief` skill
 * reads these when the user asks for a brief.
 */
export const CODE_HOST_KINDS = ['github', 'gitlab'] as const;
export type CodeHostKind = (typeof CODE_HOST_KINDS)[number];
export const CODE_HOST_LABELS: Record<CodeHostKind, string> = { github: 'GitHub', gitlab: 'GitLab' };
export const sourcesSchema = z
  .object({
    bbProjectIds: z.array(z.string().min(1).max(200)).max(100),
    codeHost: z
      .object({
        kind: z.enum(CODE_HOST_KINDS),
        host: z.string().max(200),
        repositories: z.array(z.string().min(1).max(200)).max(30),
      })
      .strict()
      .nullable(),
    slack: z
      .object({ workspace: z.string().min(1).max(200), channels: z.array(z.string().min(1).max(200)).max(30) })
      .strict()
      .nullable(),
    guidance: z.string().max(4000),
  })
  .strict();
export type Sources = z.infer<typeof sourcesSchema>;
export const defaultSources = (): Sources => ({ bbProjectIds: [], codeHost: null, slack: null, guidance: '' });

/** Agent Harness 0.4 saved its only code host as `gitlab: { host, repositories }`; it is now the `gitlab` kind of `codeHost`. */
export function upgradeSources(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || !('gitlab' in raw)) return raw;
  const { gitlab, ...rest } = raw as Record<string, unknown>;
  return { ...rest, codeHost: gitlab && typeof gitlab === 'object' ? { kind: 'gitlab', ...gitlab } : null };
}
export const setupStateSchema = z.object({ revision: z.number().int().nonnegative(), sources: sourcesSchema });
export type SetupState = z.infer<typeof setupStateSchema>;
export const setupInputSchema = z
  .object({ expectedRevision: z.number().int().nonnegative(), sources: sourcesSchema })
  .strict();
export type SetupInput = z.infer<typeof setupInputSchema>;
export const projectOptionSchema = z.object({ id: z.string(), label: z.string() });
export type ProjectOption = z.infer<typeof projectOptionSchema>;

export const methods = {
  goalsRead: { input: z.object({}).strict(), output: snapshotSchema },
  goalsSave: { input: saveSchema, output: snapshotSchema },
  goalsAssign: { input: assignSchema, output: snapshotSchema },
  goalsSetStatus: { input: statusSchema, output: snapshotSchema },
  setupRead: { input: z.object({}).strict(), output: setupStateSchema },
  setupProjects: { input: z.object({}).strict(), output: z.array(projectOptionSchema) },
  setupPreview: { input: setupInputSchema, output: z.object({ summary: z.array(z.string()), sources: sourcesSchema }) },
  setupApply: { input: setupInputSchema, output: setupStateSchema },
};

/** A goal as one owner's text writes it. */
export type ParsedGoal = { text: string; details: string; lower: boolean };
const LOWER_HEADING = /^lower priority:?$/i;

/**
 * One owner's goals as text. Each line at the left margin starts a goal; its bullet is dropped. Indented lines are
 * the goal's details and stay as written. A line that says "Lower Priority" puts the goals after it in that part.
 */
export function parseGoals(text: string): ParsedGoal[] {
  const goals: ParsedGoal[] = [];
  let lower = false;
  const details: string[][] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    if (LOWER_HEADING.test(line.trim())) {
      lower = true;
      continue;
    }
    if (/^\s/.test(line) && goals.length) {
      details[goals.length - 1]!.push(line.trimEnd());
      continue;
    }
    goals.push({ text: line.trim().replace(/^[-*•]\s+/, ''), details: '', lower });
    details.push([]);
  }
  return goals.map((goal, index) => ({ ...goal, details: details[index]!.join('\n') })).filter((goal) => goal.text);
}

export function formatGoals(goals: readonly ParsedGoal[]): string {
  const line = (goal: ParsedGoal) => `- ${goal.text}${goal.details ? `\n${goal.details}` : ''}`;
  const main = goals.filter((goal) => !goal.lower).map(line);
  const lower = goals.filter((goal) => goal.lower).map(line);
  return [...main, ...(lower.length ? [`${main.length ? '\n' : ''}Lower Priority`, ...lower] : [])].join('\n');
}
