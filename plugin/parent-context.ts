import type { BbPluginApi } from '@get-bb/plugin-sdk';
import type { Goal } from './goals/contract';
import { agentFamily, type AgentFamily, type AgentThread } from './agents/identity';
import { agentThread } from './agents/service';
import { isGoalOwnerTitle } from './threads-model';

const ANCESTORS_NAMED = 3;
const TITLE_MAX = 120;

export type ThreadFacts = { title: string | null; parentThreadId: string | null };
type Lookup = (threadId: string) => ThreadFacts | undefined;

/** A thread as the instructions name it. A title is text anyone can set, so it is quoted and cut. */
const named = (threadId: string, facts: ThreadFacts | undefined) =>
  facts?.title
    ? `${JSON.stringify(facts.title.length > TITLE_MAX ? `${facts.title.slice(0, TITLE_MAX - 1)}…` : facts.title)} (${threadId})`
    : `thread ${threadId}`;

/**
 * What a child thread is told about the threads above it. A thread started from the New Child Thread dialog gets only
 * the words the user typed, so without this it cannot know whose area the request belongs to. A side chat is a fork
 * that already holds its source's conversation, and gets nothing.
 */
export function parentInstructions(
  thread: { parentThreadId: string | null; forked: boolean },
  lookup: Lookup,
): string | null {
  if (!thread.parentThreadId || thread.forked) return null;
  const chain: string[] = [];
  const seen = new Set<string>();
  for (
    let id: string | null = thread.parentThreadId;
    id && !seen.has(id) && chain.length < ANCESTORS_NAMED;
    id = lookup(id)?.parentThreadId ?? null
  ) {
    seen.add(id);
    chain.push(named(id, lookup(id)));
  }
  const [parent, ...above] = chain;
  return [
    `This thread is a child of ${parent}${above.length ? `, which is under ${above.join(', then ')}` : ''}.`,
    "- Read the first message as a request inside the parent's area. When the user attaches an example (a card, a screenshot, an error), it usually shows a problem in that area; it is not always the thing to investigate.",
    '- When the first message has no role brief and a word such as "it" or "this" could mean the example or the parent\'s area, say in one sentence which one you understood before you investigate.',
    `- To learn the parent's area: \`bb thread show ${thread.parentThreadId}\` prints its title, and \`bb thread output ${thread.parentThreadId}\` prints its latest report.`,
    '- `bb status` shows whether the parent receives your final reply (Parent notifications).',
  ].join('\n');
}

const GOAL_TEXT_MAX = 300;

/**
 * What a PM thread and every thread under it are told about the goals the user gave that PM: each goal with its ID and
 * the PM's status, and how to report progress. Null outside a PM's family, or when the goals cannot be read.
 */
export function goalInstructions(
  thread: { id: string; title: string | null; parentThreadId: string | null },
  lookup: Lookup,
  goals: readonly Goal[] | null,
): string | null {
  if (!goals) return null;
  const seen = new Set<string>();
  let pm: { id: string; title: string } | null = null;
  for (
    let id: string | null = thread.id;
    id && !seen.has(id);
    id = (id === thread.id ? thread.parentThreadId : lookup(id)?.parentThreadId) ?? null
  ) {
    seen.add(id);
    const title = id === thread.id ? (thread.title ?? lookup(id)?.title ?? null) : (lookup(id)?.title ?? null);
    if (title && isGoalOwnerTitle(title)) {
      pm = { id, title };
      break;
    }
  }
  if (!pm) return null;
  const own = goals.filter((goal) => goal.owner === pm.id);
  const who = named(pm.id, { title: pm.title, parentThreadId: null });
  if (!own.length)
    return `${who} owns none of the user's goals right now. The user gives goals to PMs in the Goals page.`;
  const cut = (text: string) => (text.length > GOAL_TEXT_MAX ? `${text.slice(0, GOAL_TEXT_MAX - 1)}…` : text);
  return [
    `The user's goals for ${who}, with the PM's status (read them live: \`bb agent-harness goals get --owner ${pm.id}\`):`,
    ...own.map((goal) => `- ${goal.id}${goal.lower ? ' (lower priority)' : ''} [${goal.status}] ${cut(goal.text)}`),
    `- Only the user changes a goal's text or owner. The PM reports progress on its goals: \`bb agent-harness goals status <goal> <on-track|at-risk|done|none> --note '<one line>'\`.`,
    '- Tie a decision to one goal with `bb agent-harness decisions add --goal <goal>` when it serves one of several.',
  ].join('\n');
}

/**
 * Adds the parent's name to every child thread's instructions, however the thread was created. BB calls `configure`
 * synchronously, so thread titles are kept in memory: loaded once, then updated from thread events.
 *
 * A thread in a PM's family also gets that PM's goals. `goals` reads them synchronously from the plugin database.
 *
 * Read the current skill selection at each resolution, even for forks and threads without parent context.
 */
export function registerParentContext(
  bb: BbPluginApi,
  skills: () => readonly string[],
  goals: () => readonly Goal[] | null = () => null,
  agentContext?: (family: AgentFamily) => { instructions: string; tools: string[] },
) {
  const known = new Map<string, ThreadFacts & { agent: AgentThread }>();
  const remember = (thread: Parameters<typeof agentThread>[0]) => {
    known.set(thread.id, {
      title: thread.title ?? thread.titleFallback ?? null,
      parentThreadId: thread.parentThreadId ?? null,
      agent: agentThread(thread),
    });
  };
  let disposed = false;
  bb.onDispose(() => {
    disposed = true;
  });
  void (async () => {
    for (let offset = 0; !disposed; offset += 200) {
      const page = await bb.sdk.threads.list({ archived: false, limit: 200, offset });
      for (const item of page) if (!known.has(item.id)) remember(item);
      if (page.length < 200) break;
    }
  })().catch((cause) =>
    bb.log.warn(
      `Could not load thread titles for child thread instructions: ${cause instanceof Error ? cause.message : String(cause)}`,
    ),
  );
  for (const event of [
    'thread.created',
    'thread.active',
    'thread.idle',
    'thread.unarchived',
    'thread.archived',
    'thread.deleted',
    'experimental_thread.parentChanged',
    'experimental_thread.events',
  ] as const)
    bb.events.on(event, ({ thread }) => remember(thread));
  bb.agents.configure((context) => {
    const base = { tools: [], skills: [...skills()] };
    // A failure here would drop this plugin's skills from the thread, so the parent and goal lines are left out instead.
    try {
      const parentId = context.thread.parentThreadId;
      if (parentId && !known.has(parentId)) void bb.sdk.threads.get({ threadId: parentId }).then(remember, () => {});
      const forked = context.origin.kind === 'fork';
      const lookup = (id: string) => known.get(id);
      let owned: readonly Goal[] | null = null;
      if (!forked)
        try {
          owned = goals();
        } catch {
          owned = null;
        }
      const family =
        !forked && agentFamily({ ...context.thread, projectId: context.project.id }, (id) => known.get(id)?.agent);
      let agent;
      if (family && agentContext) {
        try {
          agent = agentContext(family);
        } catch {
          bb.log.warn('Could not load agent settings; keeping the default skills and goals.');
        }
      }
      const instructions = [
        parentInstructions({ parentThreadId: parentId, forked }, lookup),
        agent?.instructions,
        forked ? null : goalInstructions(context.thread, lookup, owned),
      ]
        .filter(Boolean)
        .join('\n\n');
      return instructions ? { ...base, tools: agent?.tools ?? [], instructions } : base;
    } catch {
      return base;
    }
  });
}
