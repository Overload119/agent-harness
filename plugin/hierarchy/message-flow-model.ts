import { z } from 'zod';
import { isPmTitle } from '../threads-model';

/** The window the graph covers. Counts are kept per hour, so the window slides without reading events again. */
export const WINDOW_HOURS = 7 * 24;
const HOUR_MS = 3_600_000;
/** The user, as a sender. */
export const YOU = 'you';
/** Whoever started the receiving thread. BB does not record that, so it is resolved from the thread's parent when the graph is built. */
export const STARTER = '@starter';
/** The node for threads that have no PM, PM Lead or Chief of Staff above them. */
export const OTHER = 'other';

/**
 * Plugins that send a message because the user clicked or typed in them. This plugin sends decision answers, More
 * context requests, side chat messages and spoiler marks for the user. Any other plugin is a program.
 */
const USER_PLUGINS = new Set(['agent-harness']);
/**
 * BB records a message that a script or an automation sends as a user message
 * with no sender, so only its text tells it from one the user typed. These are
 * the markers such programs put first: an ALL_CAPS_TOKEN and a colon
 * (`NIGHTLY_REPORT:`), or a bracketed tag (`[bb automation due:…]`,
 * `[deploy watch]`). A Markdown link (`[text](url)`) and a pasted chat time
 * (`[10:42 AM]`) are not tags. A script that messages threads should start its
 * text with such a marker so it is not counted as the user's.
 */
const PROGRAM_TEXT = /^(?:[A-Z0-9]+(?:_[A-Z0-9]+)+:|\[(?!\d{1,2}:\d{2})[^\]\n]{3,80}\](?!\())/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const parts = (input: unknown) => (Array.isArray(input) ? input.filter(isRecord) : []);
const textOf = (part: Record<string, unknown>) =>
  part.type === 'text' && typeof part.text === 'string' ? part.text.trim() : '';
/** A message with no text and no attachment (a bare "continue" click) is not a message. */
const hasContent = (input: unknown) => parts(input).some((part) => part.type !== 'text' || textOf(part) !== '');
/** The first text the sender wrote. A side chat puts the quoted message first, marked for the agent only. */
const leadingText = (input: unknown) => {
  const texts = parts(input).filter((part) => textOf(part) !== '');
  return textOf(texts.find((part) => part.visibility !== 'agent-only') ?? texts[0] ?? {});
};

/**
 * Who sent one `client/turn/requested` event, or null when it is not a message
 * that a person or an agent chose to send. Returns `YOU`, a thread id, or
 * `STARTER` for the prompt that started the receiving thread.
 */
export function messageSender(data: unknown, thread: { sourceThreadId: string | null }): string | null {
  if (!isRecord(data) || !hasContent(data.input)) return null;
  // A retry sends the same message again; it is not a new one.
  if (typeof data.retryOfRequestId === 'string') return null;
  if (data.initiator === 'agent') {
    // No sending thread means a script or an automation sent it.
    if (typeof data.senderThreadId !== 'string' || data.senderThreadId === '') return null;
    // A side chat's first message is recorded as sent by the thread it forks, but the user wrote it.
    if (data.source === 'spawn' && data.senderThreadId === thread.sourceThreadId) return YOU;
    return data.senderThreadId;
  }
  // "system" is an automatic notice: a child finished, threads were reparented.
  if (data.initiator !== 'user') return null;
  if (typeof data.originPluginId === 'string' && data.originPluginId !== '')
    return USER_PLUGINS.has(data.originPluginId) ? YOU : null;
  if (PROGRAM_TEXT.test(leadingText(data.input))) return null;
  return data.source === 'spawn' ? STARTER : YOU;
}

/** Who `STARTER` is. The CLI starts a child thread for an agent; a thread with no parent, or one a plugin created, was started by the user. */
export const startedByAgent = (thread: { parent: string | null; origin: string | null }) =>
  !!thread.parent && !thread.origin;

const recordSchema = z.object({
  title: z.string(),
  parent: z.string().nullable(),
  source: z.string().nullable(),
  hidden: z.boolean(),
  archived: z.boolean(),
  /** The plugin that created the thread, or null when the BB app or the CLI did. */
  origin: z.string().nullable(),
  /** Events up to this sequence number are counted. */
  seq: z.number(),
  /** The thread's `updatedAt` when it was last read; an unchanged value means nothing new. */
  updatedAt: z.number(),
});
export type FlowThread = z.infer<typeof recordSchema>;
export const flowStateSchema = z.object({
  version: z.literal(1),
  /** Threads read in the window, with their cursor and the facts needed after a thread is archived or deleted. */
  threads: z.record(z.string(), recordSchema),
  /** `"<sender>><receiver thread>"` to messages per hour (hours since 1970). */
  counts: z.record(z.string(), z.record(z.string(), z.number())),
});
export type FlowState = z.infer<typeof flowStateSchema>;
export const emptyFlowState = (): FlowState => ({ version: 1, threads: {}, counts: {} });
/** A missing or damaged cache starts again from nothing; the next runs read the window again. */
export const parseFlowState = (value: unknown): FlowState => flowStateSchema.safeParse(value).data ?? emptyFlowState();

export interface FlowEvent {
  seq: number;
  createdAt: number;
  data: unknown;
}
export type FlowFacts = Omit<FlowThread, 'seq' | 'updatedAt'>;

/** Counts one thread's new events (above its cursor and inside the window) and moves the cursor. Returns how many were counted. */
export function countEvents(
  state: FlowState,
  threadId: string,
  facts: FlowFacts,
  updatedAt: number,
  events: readonly FlowEvent[],
  cutoff: number,
) {
  const cursor = state.threads[threadId]?.seq ?? 0;
  let seq = cursor;
  let counted = 0;
  for (const event of events) {
    seq = Math.max(seq, event.seq);
    if (event.seq <= cursor || event.createdAt < cutoff) continue;
    const sender = messageSender(event.data, { sourceThreadId: facts.source });
    if (!sender || sender === threadId) continue;
    const hours = (state.counts[`${sender}>${threadId}`] ??= {});
    const hour = String(Math.floor(event.createdAt / HOUR_MS));
    hours[hour] = (hours[hour] ?? 0) + 1;
    counted++;
  }
  state.threads[threadId] = { ...facts, seq, updatedAt };
  return counted;
}

const firstHour = (now: number) => Math.ceil((now - WINDOW_HOURS * HOUR_MS) / HOUR_MS);
const endpoints = (key: string) => {
  const at = key.indexOf('>');
  return [key.slice(0, at), key.slice(at + 1)] as const;
};

/** Drops hours that left the window, and threads that are neither read any more nor part of a count. */
export function pruneFlowState(state: FlowState, now: number) {
  const first = firstHour(now);
  const used = new Set<string>();
  for (const [key, hours] of Object.entries(state.counts)) {
    for (const hour of Object.keys(hours)) if (Number(hour) < first) delete hours[hour];
    if (Object.keys(hours).length === 0) delete state.counts[key];
    else endpoints(key).forEach((id) => used.add(id));
  }
  const cutoff = now - WINDOW_HOURS * HOUR_MS;
  for (const [id, thread] of Object.entries(state.threads))
    if (thread.updatedAt < cutoff && !used.has(id)) delete state.threads[id];
}

const nodeSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** The manager this thread is folded into: a manager's own id, another manager's id, or `OTHER`. */
  group: z.string(),
  archived: z.boolean(),
});
export const flowSnapshotSchema = z.object({
  version: z.literal(1),
  /** When the counts were last brought up to date. */
  asOf: z.number(),
  /** PMs, PM Leads and the Chief of Staff; `lead` is the nearest manager above, or null. */
  managers: z.array(z.object({ id: z.string(), title: z.string(), lead: z.string().nullable() })),
  /** Every thread that sent or received a counted message. */
  threads: z.array(nodeSchema),
  /** Messages per sender and receiver in the window. An end is `YOU` or a thread id. */
  links: z.array(z.object({ from: z.string(), to: z.string(), count: z.number() })),
});
export type FlowSnapshot = z.infer<typeof flowSnapshotSchema>;

export const MESSAGE_FLOW_TAG = 'message-flow';
export const messageFlowContract = {
  /** The last graph the job published, or null before the first one. */
  messageFlow: {
    input: z.object({}).strict(),
    output: z.object({ snapshot: flowSnapshotSchema.nullable() }),
    tags: () => [MESSAGE_FLOW_TAG],
  },
};

/**
 * The graph the view reads, built from the counts. `live` holds the facts of
 * the threads BB lists now; a thread that is gone uses the facts saved when it
 * was last read. A side chat is folded into the thread it forks, and a thread
 * belongs to the nearest PM, PM Lead or Chief of Staff above it.
 */
export function buildSnapshot(state: FlowState, live: ReadonlyMap<string, FlowFacts>, now: number): FlowSnapshot {
  const facts = (id: string): FlowFacts | undefined => live.get(id) ?? state.threads[id];
  /** Follows `next` from a thread until it ends or repeats, and returns the last thread reached. */
  const walk = (start: string, next: (id: string) => string | null | undefined) => {
    const seen = new Set([start]);
    let id = start;
    for (let step = next(id); step && !seen.has(step); step = next(id)) {
      seen.add(step);
      id = step;
    }
    return id;
  };
  /** The visible thread a hidden thread (a side chat) belongs to. */
  const home = (id: string) =>
    walk(id, (at) => {
      const thread = facts(at);
      return thread?.hidden ? (thread.source ?? thread.parent) : null;
    });
  const isManager = (id: string) => {
    const thread = facts(id);
    return !!thread && !thread.hidden && !thread.archived && isPmTitle(thread.title);
  };
  const managerAbove = (id: string) => {
    const top = walk(id, (at) => (isManager(at) ? null : facts(at)?.parent));
    return isManager(top) ? top : null;
  };
  const first = firstHour(now);
  const totals = new Map<string, number>();
  for (const [key, hours] of Object.entries(state.counts)) {
    const count = Object.entries(hours).reduce((sum, [hour, n]) => (Number(hour) >= first ? sum + n : sum), 0);
    if (count === 0) continue;
    const [sender, receiver] = endpoints(key);
    const started = facts(receiver);
    const from = sender === STARTER ? (started && startedByAgent(started) ? started.parent! : YOU) : sender;
    const [a, b] = [from === YOU ? YOU : home(from), home(receiver)];
    if (a !== b) totals.set(`${a}>${b}`, (totals.get(`${a}>${b}`) ?? 0) + count);
  }
  const links = [...totals]
    .map(([key, count]) => {
      const [from, to] = endpoints(key);
      return { from, to, count };
    })
    .sort((a, b) => b.count - a.count || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const ids = [...new Set(links.flatMap((link) => [link.from, link.to]))].filter((id) => id !== YOU).sort();
  const managerIds = [...new Set([...live.keys(), ...ids])].filter(isManager).sort();
  const leadOf = (id: string) => {
    const parent = facts(id)?.parent;
    return parent ? managerAbove(parent) : null;
  };
  return {
    version: 1,
    asOf: now,
    managers: managerIds.map((id) => ({ id, title: facts(id)!.title, lead: leadOf(id) })),
    threads: ids.map((id) => ({
      id,
      title: facts(id)?.title || 'Removed thread',
      group: managerAbove(id) ?? OTHER,
      archived: facts(id)?.archived ?? true,
    })),
    links,
  };
}

export type FlowNodeKind = 'you' | 'manager' | 'other' | 'thread' | 'rest';
export interface FlowNode {
  id: string;
  label: string;
  kind: FlowNodeKind;
  /** The manager node this node belongs to; a manager, the user ("You") and "Other threads" are their own group. */
  group: string;
  /** Threads folded into this node, the node's own thread included. */
  threads: number;
  /** Messages between the folded threads, which the graph does not draw. */
  inside: number;
  /** For a thread node: the thread to open. */
  threadId?: string;
  /** A manager with no manager above it: the Chief of Staff. */
  root?: boolean;
}
export interface FlowLane {
  from: string;
  to: string;
  count: number;
}

/** Threads drawn on their own when a node is open; the rest share one node. */
export const OPEN_CAP = 8;

/**
 * Nodes and lanes to draw. A closed manager stands for itself and every thread
 * below it. An open one shows its busiest threads as nodes of their own.
 */
export function flowGraph(snapshot: FlowSnapshot, open: ReadonlySet<string>) {
  // The Chief of Staff (no manager above it) comes first, then the others by name, so a node keeps its place between refreshes.
  const name = (title: string) => title.replace(/^[^\p{L}\p{N}]+/u, '');
  const managers = [...snapshot.managers].sort(
    (a, b) =>
      Number(a.lead !== null) - Number(b.lead !== null) ||
      name(a.title).localeCompare(name(b.title)) ||
      a.id.localeCompare(b.id),
  );
  const groups = [...managers.map((manager) => manager.id), OTHER];
  const traffic = new Map<string, number>();
  for (const link of snapshot.links)
    for (const id of [link.from, link.to]) traffic.set(id, (traffic.get(id) ?? 0) + link.count);
  // The node that stands for each thread: itself in an open group (when among the busiest), else the group.
  const nodeOf = new Map<string, string>([[YOU, YOU]]);
  const nodes: FlowNode[] = [{ id: YOU, label: 'You', kind: 'you', group: YOU, threads: 0, inside: 0 }];
  for (const group of groups) {
    const members = snapshot.threads
      .filter((thread) => thread.group === group && thread.id !== group)
      .sort((a, b) => (traffic.get(b.id) ?? 0) - (traffic.get(a.id) ?? 0) || a.id.localeCompare(b.id));
    if (group === OTHER && members.length === 0) continue;
    const label = group === OTHER ? 'Other threads' : managers.find((manager) => manager.id === group)!.title;
    const base = {
      id: group,
      label,
      kind: group === OTHER ? ('other' as const) : ('manager' as const),
      group,
      inside: 0,
      ...(managers.find((manager) => manager.id === group)?.lead === null ? { root: true } : {}),
    };
    nodeOf.set(group, group);
    if (!open.has(group)) {
      nodes.push({ ...base, threads: members.length + Number(group !== OTHER) });
      members.forEach((thread) => nodeOf.set(thread.id, group));
      continue;
    }
    // Hiding a single thread behind "1 more" saves nothing, so the cap applies only when two or more would be hidden.
    const shown = members.length <= OPEN_CAP + 1 ? members : members.slice(0, OPEN_CAP);
    const rest = members.slice(shown.length);
    nodes.push({ ...base, threads: group === OTHER ? 0 : 1 });
    for (const thread of shown) {
      nodes.push({
        id: thread.id,
        label: thread.title,
        kind: 'thread',
        group,
        threads: 1,
        inside: 0,
        threadId: thread.id,
      });
      nodeOf.set(thread.id, thread.id);
    }
    if (rest.length > 0) {
      const id = `${group}:rest`;
      nodes.push({ id, label: `${rest.length} more threads`, kind: 'rest', group, threads: rest.length, inside: 0 });
      rest.forEach((thread) => nodeOf.set(thread.id, id));
    }
  }
  const node = new Map(nodes.map((item) => [item.id, item]));
  const totals = new Map<string, number>();
  for (const link of snapshot.links) {
    const [from, to] = [nodeOf.get(link.from), nodeOf.get(link.to)];
    if (!from || !to) continue;
    if (from === to) node.get(from)!.inside += link.count;
    else totals.set(`${from}>${to}`, (totals.get(`${from}>${to}`) ?? 0) + link.count);
  }
  const lanes: FlowLane[] = [...totals]
    .map(([key, count]) => {
      const [from, to] = endpoints(key);
      return { from, to, count };
    })
    .sort((a, b) => b.count - a.count || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  return { nodes, lanes };
}

/** Bubbles the busiest lane shows at once. */
export const MAX_BUBBLES = 12;
/** Seconds a bubble takes to cross a lane. */
export const TRAVEL_SECONDS = 5;
/** The longest wait between two bubbles, so a quiet lane still moves. */
export const MAX_PERIOD_SECONDS = 40;

/**
 * How one lane moves: `bubbles` circles, each crossing in `TRAVEL_SECONDS` and
 * starting again every `period` seconds. Bubbles per second is in proportion to
 * the lane's messages: twice the messages, twice the bubbles passing. The one
 * exception is a lane below `floor` messages, which is held at one bubble every
 * `MAX_PERIOD_SECONDS` so that it does not look dead.
 */
export function laneMotion(count: number, busiest: number) {
  const average = (Math.max(count, 0) / Math.max(busiest, 1)) * MAX_BUBBLES;
  if (average <= 0) return { bubbles: 0, period: 0 };
  const bubbles = Math.ceil(average);
  return { bubbles, period: Math.min((bubbles * TRAVEL_SECONDS) / average, MAX_PERIOD_SECONDS) };
}
