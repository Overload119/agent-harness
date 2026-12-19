import type { BbPluginApi } from "@get-bb/plugin-sdk";

const ANCESTORS_NAMED = 3;
const TITLE_MAX = 120;

export type ThreadFacts = { title: string | null; parentThreadId: string | null };
type Lookup = (threadId: string) => ThreadFacts | undefined;

/** A thread as the instructions name it. A title is text anyone can set, so it is quoted and cut. */
const named = (threadId: string, facts: ThreadFacts | undefined) =>
  facts?.title ? `${JSON.stringify(facts.title.length > TITLE_MAX ? `${facts.title.slice(0, TITLE_MAX - 1)}…` : facts.title)} (${threadId})` : `thread ${threadId}`;

/**
 * What a child thread is told about the threads above it. A thread started from the New Child Thread dialog gets only
 * the words the user typed, so without this it cannot know whose area the request belongs to. A side chat is a fork
 * that already holds its source's conversation, and gets nothing.
 */
export function parentInstructions(thread: { parentThreadId: string | null; forked: boolean }, lookup: Lookup): string | null {
  if (!thread.parentThreadId || thread.forked) return null;
  const chain: string[] = [];
  const seen = new Set<string>();
  for (let id: string | null = thread.parentThreadId; id && !seen.has(id) && chain.length < ANCESTORS_NAMED; id = lookup(id)?.parentThreadId ?? null) {
    seen.add(id);
    chain.push(named(id, lookup(id)));
  }
  const [parent, ...above] = chain;
  return [
    `This thread is a child of ${parent}${above.length ? `, which is under ${above.join(", then ")}` : ""}.`,
    "- Read the first message as a request inside the parent's area. When the user attaches an example (a card, a screenshot, an error), it usually shows a problem in that area; it is not always the thing to investigate.",
    "- When the first message has no role brief and a word such as \"it\" or \"this\" could mean the example or the parent's area, say in one sentence which one you understood before you investigate.",
    `- To learn the parent's area: \`bb thread show ${thread.parentThreadId}\` prints its title, and \`bb thread output ${thread.parentThreadId}\` prints its latest report.`,
    "- `bb status` shows whether the parent receives your final reply (Parent notifications).",
  ].join("\n");
}

/**
 * Adds the parent's name to every child thread's instructions, however the thread was created. BB calls `configure`
 * synchronously, so thread titles are kept in memory: loaded once, then updated from thread events.
 *
 * `bb.agents.configure` also selects which of this plugin's skills a thread gets, so `skills` must name every skill the
 * plugin ships; a skill left out reaches no thread.
 */
export function registerParentContext(bb: BbPluginApi, skills: readonly string[]) {
  const known = new Map<string, ThreadFacts>();
  const remember = (thread: { id: string; title?: string | null; titleFallback?: string | null; parentThreadId?: string | null }) => {
    known.set(thread.id, { title: thread.title ?? thread.titleFallback ?? null, parentThreadId: thread.parentThreadId ?? null });
  };
  let disposed = false;
  bb.onDispose(() => { disposed = true; });
  void (async () => {
    for (let offset = 0; !disposed; offset += 200) {
      const page = await bb.sdk.threads.list({ archived: false, limit: 200, offset });
      page.forEach(remember);
      if (page.length < 200) break;
    }
  })().catch(cause => bb.log.warn(`Could not load thread titles for child thread instructions: ${cause instanceof Error ? cause.message : String(cause)}`));
  for (const event of ["thread.created", "thread.active", "thread.idle", "thread.unarchived"] as const) bb.events.on(event, ({ thread }) => remember(thread));
  bb.agents.configure(context => {
    const base = { tools: [], skills: [...skills] };
    // A failure here would drop this plugin's skills from the thread, so the parent line is left out instead.
    try {
      const parentId = context.thread.parentThreadId;
      if (parentId && !known.has(parentId)) void bb.sdk.threads.get({ threadId: parentId }).then(remember, () => {});
      const instructions = parentInstructions({ parentThreadId: parentId, forked: context.origin.kind === "fork" }, id => known.get(id));
      return instructions ? { ...base, instructions } : base;
    } catch { return base; }
  });
}
