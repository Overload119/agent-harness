import { defineRpcContract, type BbPluginApi } from '@get-bb/plugin-sdk';
import { questionsMethods, listQuestions, newQuestion, setQuestionArchived } from './plugin/questions';
import { selectSkills, skillSettings } from './plugin/skills';

import { methods as goalsMethods } from './plugin/goals/contract';
import { createGoalsService } from './plugin/goals/service';
import type { RunAutomation } from './plugin/goals/automation';
import { registerHarnessCli } from './plugin/goals/cli';
import { childThreadMethods, childThreadOptionsSchema } from './plugin/new-child-thread';
import { agentMethods } from './plugin/agents/contract';
import { registerAgents } from './plugin/agents/service';
import { registerParentContext } from './plugin/parent-context';
import { createReplyHandlers, spoilerMethods } from './plugin/spoiler/reply';
import { spoilerCheckCommand } from './plugin/spoiler/check';
import { readStoragePage } from './plugin/pages/storage';
import { messageFlowHandlers } from './plugin/hierarchy/message-flow';
import { messageFlowContract } from './plugin/hierarchy/message-flow-model';
import { DECISIONS_TAG, decisionsContract } from './plugin/decisions/contract';
import { decisionHandlers } from './plugin/decisions/decisions';
import { searchMethods } from './plugin/thread-search/contract';
import { createThreadSearch } from './plugin/thread-search/service';

export const agentContract = defineRpcContract(agentMethods);
export const rpcContract = defineRpcContract({
  ...questionsMethods,
  ...goalsMethods,
  ...childThreadMethods,
  ...spoilerMethods,
  ...messageFlowContract,
  ...decisionsContract,
  ...searchMethods,
});

export async function registerAgentHarness(bb: BbPluginApi, { automation }: { automation?: RunAutomation } = {}) {
  const settings = bb.settings.define({
    sideChats: { type: 'boolean', label: 'Show Side chats', default: true },
    decisions: { type: 'boolean', label: 'Show the Decisions tab and link decision IDs in chat', default: true },
    standingInstructions: {
      type: 'boolean',
      label: 'Use communication, request-modifier, and artifact preferences',
      default: true,
    },
    ...skillSettings,
  });
  const initial = await settings.get();
  let selection = selectSkills(initial);
  // The Hierarchy view and its message graph live in the Decisions tab, so the message flow job waits while it is off.
  const messageFlow = messageFlowHandlers(bb, initial.decisions !== false);
  settings.onChange((next) => {
    selection = selectSkills(next);
    messageFlow.setEnabled(next.decisions !== false);
  });

  // A goal edit changes the goal pills and the order of the decisions list, so it refreshes that list too.
  const goals = createGoalsService(bb, { automation, onChange: () => bb.rpc.experimental_invalidate([DECISIONS_TAG]) });
  // A failed migration keeps the old data, so the next start tries again; it does not stop the plugin.
  await goals
    .migrate()
    .catch((cause) =>
      bb.log.warn(
        `Could not move the week-based goals into Unowned: ${cause instanceof Error ? cause.message : String(cause)}`,
      ),
    );
  const replies = createReplyHandlers(bb);
  // Decisions read goals in-process for their priority; a decision takes the open goals of its nearest PM.
  const decisions = decisionHandlers(bb, () => goals.goals());
  const threadSearch = createThreadSearch(bb);
  registerHarnessCli(bb, goals, {
    'spoiler check': spoilerCheckCommand(bb, replies),
    ...decisions.commands,
    ...threadSearch.cli,
  });
  // Parent context names a thread's place in the tree. It is a fact about the thread, not a preference, so the
  // standingInstructions setting does not turn it off. It uses configure because only that context has the fork origin.
  const agents = registerAgents(bb, (id) => goals.goals().filter((goal) => goal.owner === id).length);
  bb.rpc.register(agentContract, agents.handlers);
  registerParentContext(bb, () => selection.skills, goals.goals, agents.context);
  bb.agents.contributeInstructions(() => selection.instructions || null);
  bb.rpc.register(
    rpcContract,
    {
      childThreadPreferences: async () => {
        const saved = await bb.storage.kv.get('child-thread-preferences');
        return saved === undefined ? null : childThreadOptionsSchema.parse(saved);
      },
      saveChildThreadPreferences: async (options) => {
        await bb.storage.kv.set('child-thread-preferences', options);
        return { saved: true as const };
      },
      setupRead: () => goals.readSetup(),
      setupProjects: () => goals.projects(),
      setupPreview: (input) => goals.preview(input),
      setupApply: (input) => goals.apply(input),
      goalsRead: () => goals.read(),
      goalsSave: (input) => goals.save(input),
      goalsAssign: (input) => goals.assign(input),
      goalsSetStatus: (input) => goals.setStatus(input),
      questions: ({ sourceThreadId, offset }) => listQuestions(bb.sdk, sourceThreadId, offset),
      newQuestion: ({ sourceThreadId, firstMessage }) => newQuestion(bb.sdk, sourceThreadId, firstMessage),
      archiveQuestion: ({ sourceThreadId, threadId }) => setQuestionArchived(bb.sdk, sourceThreadId, threadId, true),
      restoreQuestion: ({ sourceThreadId, threadId }) => setQuestionArchived(bb.sdk, sourceThreadId, threadId, false),
      threadStoragePage: ({ threadId, file }) => readStoragePage(bb.sdk, threadId, file),
      ...replies,
      ...messageFlow.handlers,
      ...decisions.handlers,
      ...threadSearch.handlers,
    },
    {
      experimental_discoverable: true,
      experimental_description:
        'Agent Harness side chats, goals, thread search, and the decisions and product reviews that wait on the user (decisions, addDecision, setDecisionBrief, decideDecision, withdrawDecision).',
    },
  );
  threadSearch.start();
}

export default async function agentHarness(bb: BbPluginApi) {
  await registerAgentHarness(bb);
}
