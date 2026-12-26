import { expect, test } from 'bun:test';
import {
  createFakePluginHost,
  makePluginAgentConfigurationContext,
  makeThreadResponse,
} from '@get-bb/plugin-sdk/testing';
import plugin from '../../server';
import { PLUGIN_SKILLS } from '../../src/plugin/skills';
import { agentFamily } from '../../plugin/agents/identity';
import { MEMORY_TOOL, type Profile } from '../../plugin/agents/contract';

const projectId = 'project';
const target = (threadId: string) => ({ projectId, threadId });
async function setup() {
  const threads = new Map<string, ReturnType<typeof makeThreadResponse>>();
  const thread = (id: string, title: string, parentThreadId: string | null = null, project = projectId) =>
    threads.set(
      id,
      makeThreadResponse({ id, title, parentThreadId, projectId: project, environmentId: `workspace-${id}` }),
    );
  thread('chief', 'Chief of Staff: Company');
  thread('arm', 'Draft a brief', 'chief');
  thread('pm', '✨ PM: Growth', 'chief');
  thread('other', 'PM: Growth');
  thread('coder', 'Coder: Payments', 'pm');
  thread('task', 'Investigation', 'coder');
  thread('analyst', 'Analyst: PM: Growth', 'chief');
  thread('foreign', 'Review', 'pm', 'elsewhere');
  const { bb, harness } = createFakePluginHost({
    pluginId: 'agent-harness',
    agentSkillIds: PLUGIN_SKILLS,
    sdk: {
      threads: {
        list: (async () => [...threads.values()]) as never,
        get: async ({ threadId }) => threads.get(threadId)!,
      },
    },
  });
  await plugin(bb);
  const { callRpc, callAgentTool, resolveAgentConfiguration } = harness.behavior;
  const read = (id: string) => callRpc('agentRead', target(id)) as Promise<Profile>;
  const config = (id: string, fork = false) => {
    const t = threads.get(id)!;
    return resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        thread: { id, parentThreadId: t.parentThreadId, title: t.title, sourceThreadId: null },
        project: { id: t.projectId, name: 'Demo', gitRemoteUrl: null, kind: 'standard' },
        origin: { kind: fork ? 'fork' : null, pluginId: null },
      }),
    );
  };
  return {
    threads,
    harness,
    read,
    config,
    callRpc,
    tool: (id: string, input: unknown) => callAgentTool(MEMORY_TOOL, input, target(id)),
  };
}

const save = { operation: 'save', key: 'retention', text: 'Use the 30-day cohort.', revision: 0 };
const settings = { instructions: 'Always show the experiment baseline.', revision: 0 };

test('settings and goals follow one PM thread, not a title, checkout, fork or different project', async () => {
  const { harness, callRpc, read, config, tool } = await setup();
  try {
    expect((await read('pm')).goalCount).toBe(0);
    await callRpc('goalsSave', { owner: 'pm', text: '- Improve retention', expectedRevision: 0 });
    await callRpc('goalsSave', { owner: null, text: '- Other work', expectedRevision: 0 });
    expect((await read('pm')).goalCount).toBe(1);
    expect((await read('chief')).goalCount).toBe(0);
    await callRpc('agentSave', { ...target('pm'), settings });
    await expect(callRpc('agentSave', { ...target('pm'), settings })).rejects.toThrow(/changed/);
    expect((await read('pm')).settings).toEqual({ ...settings, revision: 1 });
    await expect(callRpc('agentRead', { ...target('pm'), projectId: 'elsewhere' })).rejects.toThrow();
    await tool('pm', save);
    for (const id of ['pm', 'coder', 'task']) {
      const result = await config(id);
      expect(result.instructions).toContain(settings.instructions);
      expect(result.instructions).toContain('Improve retention');
      expect(result.instructions).toContain(save.text);
      expect(result.skills).toEqual([...PLUGIN_SKILLS]);
      expect(result.tools.map((t) => t.name)).toEqual(id === 'pm' ? [MEMORY_TOOL] : []);
    }
    for (const id of ['other', 'chief', 'foreign']) {
      const result = await config(id);
      expect(result.instructions ?? '').not.toContain(settings.instructions);
      expect(result.instructions ?? '').not.toContain(save.text);
    }
    expect(await config('coder', true)).toMatchObject({ tools: [], instructions: null });
    await expect(read('coder')).rejects.toThrow();
    await expect(tool('coder', save)).rejects.toThrow();
  } finally {
    await harness.lifecycle.dispose();
  }
});

test("working arms share the Chief's automatic memory, retain provenance and cannot overwrite newer edits", async () => {
  const { harness, read, tool, config, threads, callRpc } = await setup();
  try {
    expect((await config('arm')).instructions).toContain('working arm');
    expect((await config('arm')).tools.map((t) => t.name)).toEqual([MEMORY_TOOL]);
    await tool('arm', save);
    const [note] = (await read('chief')).memory.notes;
    expect(note).toMatchObject({ sourceThreadId: 'arm', text: save.text, author: 'agent' });
    expect((await config('chief')).instructions).toContain(save.text);
    expect((await config('pm')).instructions).not.toContain(save.text);
    expect(await tool('chief', { operation: 'search', query: 'cohort' })).toContain(save.text);
    await expect(tool('arm', save)).rejects.toThrow(/changed/);
    await expect(tool('arm', { ...save, owner: 'pm' })).rejects.toThrow();
    await expect(tool('analyst', save)).rejects.toThrow();
    await callRpc('agentEditNote', { ...target('chief'), key: note.key, revision: note.revision, text: 'Updated' });
    const memory = (await read('chief')).memory;
    expect(memory.notes[0].author).toBe('user');
    expect(memory.history).toEqual([note]);
    await expect(tool('arm', { operation: 'forget', key: note.key, revision: note.revision })).rejects.toThrow();
    await tool('chief', { operation: 'forget', key: note.key, revision: memory.notes[0].revision });
    expect((await read('chief')).memory).toEqual({ notes: [], history: [] });
    // Live resolution rejects writes even if the tool was advertised to the old working arm.
    threads.get('arm')!.parentThreadId = 'pm';
    await expect(tool('arm', save)).rejects.toThrow();
    await harness.behavior.emitThreadEvent('experimental_thread.parentChanged', {
      thread: threads.get('arm')!,
      previousParentThreadId: 'chief',
    });
    expect((await config('arm')).tools).toEqual([]);
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('memory is bounded per agent and follows the owning thread through renames', async () => {
  const { harness, threads, read, config, tool } = await setup();
  try {
    for (let index = 0; index < 32; index++) await tool('pm', { ...save, key: `note-${index}` });
    await expect(tool('pm', save)).rejects.toThrow(/full/);
    await tool('other', save);
    let revision = (await read('pm')).memory.notes[0].revision;
    for (let index = 0; index < 52; index++) {
      const result = await tool('pm', { ...save, key: 'note-31', text: `Version ${index}`, revision });
      revision = JSON.parse(String(result)).revision;
    }
    threads.get('pm')!.title = 'PM: Acquisition';
    const { notes, history } = (await read('pm')).memory;
    expect(notes).toHaveLength(32);
    expect(notes[0].text).toBe('Version 51');
    expect(history).toHaveLength(50);
    expect(history[0].text).toBe('Version 50');
    expect((await read('other')).memory.history).toEqual([]);
    threads.get('pm')!.projectId = 'elsewhere';
    expect((await config('pm')).instructions).not.toContain('Version 51');
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('roles are leading labels, and unknown or circular ancestry never grants a profile', () => {
  const root = { id: 'lead', title: '🛠️ PM Lead: Ship', parentThreadId: null, projectId };
  expect(agentFamily(root, () => undefined)?.kind).toBe('pm');
  expect(agentFamily({ ...root, title: 'Talk to PM: Growth' }, () => undefined)).toBeNull();
  expect(agentFamily({ ...root, forked: true }, () => undefined)).toBeNull();
  expect(agentFamily({ ...root, unavailable: true }, () => undefined)).toBeNull();
  const cycle = { ...root, title: 'Research', parentThreadId: root.id };
  expect(agentFamily(cycle, () => cycle)).toBeNull();
});
