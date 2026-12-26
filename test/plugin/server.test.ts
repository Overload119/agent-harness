import { expect, test } from 'bun:test';
import {
  createFakePluginHost,
  makePluginAgentConfigurationContext,
  makeThreadResponse,
} from '@get-bb/plugin-sdk/testing';
import plugin from '../../server';
import { STANDING_INSTRUCTIONS } from '../../src/plugin/instructions';
import { PLUGIN_SKILLS } from '../../src/plugin/skills';

test('BB omits disabled skills and their instructions without resetting individual choices', async () => {
  const { bb, harness } = createFakePluginHost({
    pluginId: 'agent-harness',
    agentSkillIds: [...PLUGIN_SKILLS],
    sdk: { threads: { list: async () => [], get: async () => makeThreadResponse({ id: 'owner' }) } },
  });
  const context = makePluginAgentConfigurationContext();
  const skills = async () => (await harness.behavior.resolveAgentConfiguration(context)).skills;
  const instructions = () => harness.registrations.instructionProvider!({ threadId: 'origin', projectId: 'project' });
  try {
    await plugin(bb);
    expect(await skills()).toEqual([...PLUGIN_SKILLS]);
    await harness.behavior.setSettings({
      'skill-plain-communication': false,
      'skill-thread-routing': false,
      'skill-ah-review': false,
    });
    const remaining = PLUGIN_SKILLS.filter(
      (name) => !['plain-communication', 'thread-routing', 'ah-review'].includes(name),
    );
    expect(await skills()).toEqual(remaining);
    const child = await harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({ thread: { parentThreadId: 'owner' } }),
    );
    expect(child.skills).toEqual(remaining);
    expect(child.instructions).toContain('child of');
    const fork = await harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({ origin: { kind: 'fork', pluginId: 'agent-harness' } }),
    );
    expect(fork.skills).toEqual(remaining);
    expect(instructions()).not.toContain('plain-communication');
    expect(instructions()).not.toContain('--child');
    expect(instructions()).toContain('--notify');

    await harness.behavior.setSettings({ skills: false });
    expect(await skills()).toEqual([]);
    await harness.lifecycle.reload(plugin);
    expect(await skills()).toEqual([]);
    expect(instructions()).not.toContain('## Communication');
    expect(instructions()).toContain('`--goal`');
    expect(instructions()).toContain('## Browser preference');

    await harness.behavior.setSettings({ skills: true, standingInstructions: false });
    expect(await skills()).toEqual(remaining);
    expect(instructions()).toBeNull();
    await harness.behavior.setSettings({ 'skill-plain-communication': true, standingInstructions: true });
    expect(await skills()).toContain('plain-communication');
    expect(instructions()).toContain('plain-communication');
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('plugin supplies standing instructions without editing files or starting work', async () => {
  const { bb, harness } = createFakePluginHost({ pluginId: 'agent-harness' });
  try {
    await plugin(bb);
    const instructions = harness.registrations.instructionProvider!({ threadId: 'origin', projectId: 'project' });
    expect(instructions).toContain(STANDING_INSTRUCTIONS);
    expect(STANDING_INSTRUCTIONS.length).toBeLessThanOrEqual(4096);
    for (const skill of ['restate', 'unsure', 'plain-communication', 'thread-routing', 'completion-focus']) {
      expect(instructions).toContain(skill);
    }
    // Loading reads thread titles for child thread instructions and changes nothing.
    expect(harness.inspection.sdk.calls.map((call) => call.path)).toEqual(['threads.list']);
    await harness.behavior.setSettings({ standingInstructions: false });
    expect(harness.registrations.instructionProvider!({ threadId: 'origin', projectId: 'project' })).toBeNull();
    await harness.behavior.setSettings({ standingInstructions: true });
    expect(harness.registrations.instructionProvider!({ threadId: 'origin', projectId: 'project' })).toBe(instructions);
  } finally {
    await harness.lifecycle.dispose();
  }
});

test('the all-in-one plugin can create, list, archive and restore its own side chats', async () => {
  const source = makeThreadResponse({ id: 'main', environmentId: 'workspace' });
  let child = makeThreadResponse({
    id: 'question',
    sourceThreadId: 'main',
    lifecycleOwnerThreadId: 'main',
    originKind: 'fork',
    originPluginId: 'agent-harness',
    visibility: 'hidden',
  });
  const { bb, harness } = createFakePluginHost({
    pluginId: 'agent-harness',
    sdk: {
      threads: {
        get: async ({ threadId }) => (threadId === 'main' ? source : child),
        fork: async () => child,
        list: async () => [child],
        events: { list: async () => [] },
        queuedMessages: { list: async () => [] },
        archive: async () => {
          child = { ...child, archivedAt: 1 };
          return { ok: true };
        },
        unarchive: async () => {
          child = { ...child, archivedAt: null };
          return { ok: true };
        },
      },
    },
  });
  try {
    await plugin(bb);
    expect(await harness.behavior.callRpc('newQuestion', { sourceThreadId: 'main' })).toMatchObject({
      threadId: 'question',
    });
    expect(harness.inspection.sdk.callsTo('threads.fork')[0]).toEqual([
      {
        sourceThreadId: 'main',
        lifecycleOwnerThreadId: 'main',
        visibility: 'hidden',
        title: 'New chat',
        origin: 'plugin',
        originPluginId: 'agent-harness',
      },
    ]);
    expect(await harness.behavior.callRpc('questions', { sourceThreadId: 'main' })).toMatchObject({
      items: [{ threadId: 'question' }],
    });
    await harness.behavior.callRpc('archiveQuestion', { sourceThreadId: 'main', threadId: 'question' });
    expect(child.archivedAt).toBe(1);
    await harness.behavior.callRpc('restoreQuestion', { sourceThreadId: 'main', threadId: 'question' });
    expect(child.archivedAt).toBeNull();
  } finally {
    await harness.lifecycle.dispose();
  }
});
