/** Identity is a thread within a BB project, never a workspace, title, or directory. */
export type AgentThread = {
  id: string;
  projectId: string;
  title: string | null;
  parentThreadId: string | null;
  forked?: boolean;
  unavailable?: boolean;
};
export type AgentFamily = { owner: AgentThread; kind: 'pm' | 'chief'; access: 'owner' | 'arm' | 'worker' };

// Match a leading role (optionally after title icons), not a role mentioned in a task.
function role(title: string | null) {
  return title?.match(/^[^\p{L}\p{N}]*(PM(?: Lead)?|Chief of Staff|Coder|Analyst):/u)?.[1];
}

export function agentFamily(thread: AgentThread, lookup: (id: string) => AgentThread | undefined): AgentFamily | null {
  const seen = new Set<string>();
  let worker = false;
  for (let at: AgentThread | undefined = thread; at; at = at.parentThreadId ? lookup(at.parentThreadId) : undefined) {
    if (seen.has(at.id) || at.projectId !== thread.projectId || at.forked || at.unavailable) return null;
    seen.add(at.id);
    const label = role(at.title);
    if (label === 'Coder' || label === 'Analyst') worker = true;
    else if (label) {
      const kind = label === 'Chief of Staff' ? 'chief' : 'pm';
      const access = at.id === thread.id ? 'owner' : kind === 'chief' && !worker ? 'arm' : 'worker';
      return { owner: at, kind, access };
    }
  }
  return null;
}
