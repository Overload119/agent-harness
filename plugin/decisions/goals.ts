/**
 * Priority by the user's goals. Each goal on the Goals page has an owner: a PM thread, or Unowned. A decision
 * takes the open goals of the nearest PM above it that owns any; one decision can name its own goal by ID instead.
 * A goal the owning PM marked done no longer gives a pill.
 */
/** A pill names the goal in a few words. */
export const GOAL_LABEL_MAX = 40;

/** The part of a goal a decision reads. */
export type OwnedGoal = { id: string; owner: string | null; text: string; lower: boolean; status: string };
/** The goal a decision set for itself, by ID. `goalId: null` means "no goal", so the PM's goals do not apply either. */
export type GoalOverride = { goalId: string | null };
/** What a card shows. `detail` is every goal the pill stands for, in full. */
export type GoalPill = { label: string; lower: boolean; source: 'pm' | 'decision'; detail: string };
export type GoalContext = { byId: Map<string, OwnedGoal>; open: Map<string, OwnedGoal[]> } | null;

/** The goal in a few words: the part before its first colon when that is short, else the whole goal cut at a word. */
export function shortLabel(text: string) {
  const head = text.split(':')[0]!.trim();
  if (head && head.length <= GOAL_LABEL_MAX && head !== text.trim()) return head;
  if (text.length <= GOAL_LABEL_MAX) return text.trim();
  const cut = text.slice(0, GOAL_LABEL_MAX - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 10 ? cut.lastIndexOf(' ') : cut.length).replace(/[\s,;.]+$/, '')}…`;
}

/** Reads goals from this plugin's own goals store. `read` gives every goal; a failed read gives no pills, never a failed listing. */
export function goalStore(read: () => Promise<readonly OwnedGoal[]> | readonly OwnedGoal[]) {
  /** Every goal, or null when the goals cannot be read. */
  const goals = async (): Promise<OwnedGoal[] | null> => {
    try {
      return [...(await read())];
    } catch {
      return null;
    }
  };
  return {
    goals,
    /** Everything one listing needs, read once. */
    async context(): Promise<GoalContext> {
      const all = await goals();
      if (!all) return null;
      const open = new Map<string, OwnedGoal[]>();
      for (const goal of all)
        if (goal.owner && goal.status !== 'done') open.set(goal.owner, [...(open.get(goal.owner) ?? []), goal]);
      return { byId: new Map(all.map((goal) => [goal.id, goal])), open };
    },
  };
}

const pill = (goals: readonly OwnedGoal[], source: GoalPill['source']): GoalPill => ({
  label: goals.length === 1 ? shortLabel(goals[0]!.text) : `${goals.length} goals`,
  lower: goals.every((goal) => goal.lower),
  source,
  detail: goals.map((goal) => `${goal.id}: ${goal.text}${goal.lower ? ' (lower priority)' : ''}`).join('\n'),
});

/** The goal that applies to one decision right now, or null. `pmThreadIds` lists the PMs above the asker, nearest first. */
export function effectiveGoal(
  context: GoalContext,
  override: GoalOverride | null,
  pmThreadIds: readonly string[],
): GoalPill | null {
  if (!context) return null;
  if (override) {
    if (override.goalId === null) return null;
    const own = context.byId.get(override.goalId);
    // A goal the user removed no longer names this decision; its PM's goals apply again.
    if (own) return pill([own], 'decision');
  }
  for (const pmThreadId of pmThreadIds) {
    const open = context.open.get(pmThreadId);
    if (open?.length) return pill(open, 'pm');
  }
  return null;
}

/** 0 for a main goal, 1 for a lower-priority goal, 2 for no goal. Smaller sorts first. */
export const goalRank = (goal: { lower: boolean } | null | undefined) => (goal ? (goal.lower ? 1 : 0) : 2);
