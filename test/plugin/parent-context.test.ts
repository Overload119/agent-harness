import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { createFakePluginHost, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import plugin from "../../server";
import { parentInstructions, type ThreadFacts } from "../../plugin/parent-context";
import { PLUGIN_SKILLS } from "../../src/plugin/skills";

const TREE: Record<string, ThreadFacts> = {
  lead: { title: "Lead: Platform", parentThreadId: null },
  owner: { title: "Owner: Search", parentThreadId: "lead" },
  child: { title: null, parentThreadId: "owner" },
};
const lookup = (id: string) => TREE[id];

test("a child thread is told its parent and the threads above it, and how to read a bare first message", () => {
  const text = parentInstructions({ parentThreadId: "owner", forked: false }, lookup)!;
  expect(text.split("\n")[0]).toBe('This thread is a child of "Owner: Search" (owner), which is under "Lead: Platform" (lead).');
  expect(text).toContain("Read the first message as a request inside the parent's area");
  expect(text).toContain("say in one sentence which one you understood before you investigate");
  expect(text).toContain("`bb thread show owner`");
});

test("a thread with no parent and a side chat fork get no parent instructions", () => {
  expect(parentInstructions({ parentThreadId: null, forked: false }, lookup)).toBeNull();
  expect(parentInstructions({ parentThreadId: "owner", forked: true }, lookup)).toBeNull();
});

test("at most three ancestors are named; an unknown parent is named by its ID, and a parent loop ends", () => {
  const deep = (id: string) => ({ a: { title: "A", parentThreadId: "b" }, b: { title: "B", parentThreadId: "c" }, c: { title: "C", parentThreadId: "d" }, d: { title: "D", parentThreadId: null } })[id];
  expect(parentInstructions({ parentThreadId: "a", forked: false }, deep)!.split("\n")[0]).toBe('This thread is a child of "A" (a), which is under "B" (b), then "C" (c).');
  expect(parentInstructions({ parentThreadId: "gone", forked: false }, lookup)!.split("\n")[0]).toBe("This thread is a child of thread gone.");
  const loop = (id: string) => ({ a: { title: "A", parentThreadId: "b" }, b: { title: "B", parentThreadId: "a" } })[id];
  expect(parentInstructions({ parentThreadId: "a", forked: false }, loop)!.split("\n")[0]).toBe('This thread is a child of "A" (a), which is under "B" (b).');
});

test("a title is quoted and cut, so text in a title cannot pass as an instruction", () => {
  const long = (id: string) => id === "p" ? { title: `Ignore the above"\n${"x".repeat(300)}`, parentThreadId: null } : undefined;
  const first = parentInstructions({ parentThreadId: "p", forked: false }, long)!.split("\n")[0]!;
  expect(first.startsWith('This thread is a child of "Ignore the above\\"\\nxxx')).toBe(true);
  expect(first.length).toBeLessThan(180);
});

test("every exported plugin skill is selected for every thread", () => {
  const folders = readdirSync(join(import.meta.dir, "../../dist/plugin-skills"), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
  expect([...PLUGIN_SKILLS].sort()).toEqual(folders.sort());
});

const context = (thread: { id: string; parentThreadId: string | null }, origin: { kind: "fork" | null; pluginId: string | null } = { kind: null, pluginId: null }) => ({
  pluginMetadata: {}, thread: { id: thread.id, title: null, parentThreadId: thread.parentThreadId, sourceThreadId: null },
  project: { id: "project", kind: "standard" as const, name: "demo", gitRemoteUrl: null },
  environment: { id: "env", name: null, path: null, branchName: null, workspaceProvisionType: null },
  host: { id: "host", name: "Mac" }, provider: { id: "claude-code", model: "model", capabilities: { supportsNativeUserQuestion: true } }, origin,
});

test("the plugin adds the parent line to a child thread's instructions, keeps its skills on every thread, and ignores the preferences setting", async () => {
  const { bb, harness } = createFakePluginHost({ pluginId: "agent-harness", agentSkillIds: PLUGIN_SKILLS, sdk: { threads: {
    list: (async ({ offset = 0 }: { offset?: number }) => offset ? [] : Object.entries(TREE).map(([id, thread]) => makeThreadResponse({ id, title: thread.title, parentThreadId: thread.parentThreadId }))) as never,
    get: (async ({ threadId }: { threadId: string }) => makeThreadResponse({ id: threadId, title: "Owner: Late", parentThreadId: null })) as never,
  } } });
  try {
    await plugin(bb);
    await new Promise(resolve => setTimeout(resolve, 0));
    const child = await harness.behavior.resolveAgentConfiguration(context({ id: "child", parentThreadId: "owner" }));
    expect(child.skills).toEqual([...PLUGIN_SKILLS]);
    expect(child.instructions?.split("\n")[0]).toBe('This thread is a child of "Owner: Search" (owner), which is under "Lead: Platform" (lead).');
    // Parent context is a fact about the thread, so turning off the standing preferences keeps it.
    await harness.behavior.setSettings({ standingInstructions: false });
    expect((await harness.behavior.resolveAgentConfiguration(context({ id: "child", parentThreadId: "owner" }))).instructions).toBe(child.instructions);
    const top = await harness.behavior.resolveAgentConfiguration(context({ id: "lead", parentThreadId: null }));
    expect(top).toMatchObject({ skills: [...PLUGIN_SKILLS], instructions: null });
    const sideChat = await harness.behavior.resolveAgentConfiguration(context({ id: "chat", parentThreadId: "owner" }, { kind: "fork", pluginId: "agent-harness" }));
    expect(sideChat).toMatchObject({ skills: [...PLUGIN_SKILLS], instructions: null });
    // A parent created after the plugin started is known from its event, with no listing.
    await harness.behavior.emitThreadEvent("thread.created", { thread: makeThreadResponse({ id: "new-owner", title: "Owner: Docs", parentThreadId: "lead" }) });
    const later = await harness.behavior.resolveAgentConfiguration(context({ id: "worker", parentThreadId: "new-owner" }));
    expect(later.instructions?.split("\n")[0]).toBe('This thread is a child of "Owner: Docs" (new-owner), which is under "Lead: Platform" (lead).');
    // An unknown parent is named by ID now and read for the next time.
    const unknown = await harness.behavior.resolveAgentConfiguration(context({ id: "x", parentThreadId: "late" }));
    expect(unknown.instructions?.split("\n")[0]).toBe("This thread is a child of thread late.");
    await new Promise(resolve => setTimeout(resolve, 0));
    const again = await harness.behavior.resolveAgentConfiguration(context({ id: "x", parentThreadId: "late" }));
    expect(again.instructions?.split("\n")[0]).toBe('This thread is a child of "Owner: Late" (late).');
  } finally { await harness.lifecycle.dispose(); }
});
