import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { questionsMethods, listQuestions, newQuestion, setQuestionArchived } from "./plugin/questions";
import { STANDING_INSTRUCTIONS } from "./src/plugin/instructions";

import { methods as goalsMethods } from "./plugin/goals/contract";
import { createGoalsService } from "./plugin/goals/service";
import { runAutomation, type RunAutomation } from "./plugin/goals/automation";
import { registerHarnessCli } from "./plugin/goals/cli";
import { childThreadMethods, childThreadOptionsSchema } from "./plugin/new-child-thread";
import { registerParentContext } from "./plugin/parent-context";
import { PLUGIN_SKILLS } from "./src/plugin/skills";
import { createReplyHandlers, spoilerMethods } from "./plugin/spoiler/reply";
import { spoilerCheckCommand } from "./plugin/spoiler/check";
import { readStoragePage } from "./plugin/pages/storage";
import { searchMethods } from "./plugin/thread-search/contract";
import { createThreadSearch } from "./plugin/thread-search/service";

export const rpcContract = defineRpcContract({ ...questionsMethods, ...goalsMethods, ...childThreadMethods, ...spoilerMethods, ...searchMethods });

export async function registerAgentHarness(bb: BbPluginApi, automation: RunAutomation = runAutomation) {
  const settings = bb.settings.define({
    sideChats: { type: "boolean", label: "Show Side chats", default: true },
    standingInstructions: {
      type: "boolean",
      label: "Use communication, request-modifier, and artifact preferences",
      default: true,
    },
  });
  let enabled = (await settings.get()).standingInstructions;
  settings.onChange(next => { enabled = next.standingInstructions; });

  const goals = createGoalsService(bb, automation, { get: () => settings.get(), set: value => settings.experimental_set(value) });
  await goals.initialize();
  const replies = createReplyHandlers(bb);
  const threadSearch = createThreadSearch(bb);
  registerHarnessCli(bb, goals, { "spoiler check": spoilerCheckCommand(bb, replies), ...threadSearch.cli });
  // Parent context names a thread's place in the tree. It is a fact about the thread, not a preference, so the
  // standingInstructions setting does not turn it off. It uses configure because only that context has the fork origin.
  registerParentContext(bb, PLUGIN_SKILLS);
  bb.agents.contributeInstructions(({ threadId }) => {
    const goalInstructions = threadId === goals.target() ? "This is the configured Goals thread. For a brief or explicit goal update, use weekly-goals-brief and read bb agent-harness goals get --json. Other sources remain read-only." : "";
    return [enabled ? STANDING_INSTRUCTIONS : "", goalInstructions].filter(Boolean).join("\n\n") || null;
  });
  bb.rpc.register(rpcContract, {
    childThreadPreferences: async () => {
      const saved = await bb.storage.kv.get("child-thread-preferences");
      return saved === undefined ? null : childThreadOptionsSchema.parse(saved);
    },
    saveChildThreadPreferences: async options => {
      await bb.storage.kv.set("child-thread-preferences", options);
      return { saved: true as const };
    },
    setupRead: () => goals.readSetup(),
    setupOptions: ({ projectId }) => goals.options(projectId),
    setupPreview: input => goals.preview(input),
    setupApply: input => goals.apply(input),
    goalsRead: ({ threadId }) => goals.readGoals(threadId),
    goalsSave: input => goals.saveGoals(input),
    questions: ({ sourceThreadId, offset }) => listQuestions(bb.sdk, sourceThreadId, offset),
    newQuestion: ({ sourceThreadId, firstMessage }) => newQuestion(bb.sdk, sourceThreadId, firstMessage),
    archiveQuestion: ({ sourceThreadId, threadId }) => setQuestionArchived(bb.sdk, sourceThreadId, threadId, true),
    restoreQuestion: ({ sourceThreadId, threadId }) => setQuestionArchived(bb.sdk, sourceThreadId, threadId, false),
    threadStoragePage: ({ threadId, file }) => readStoragePage(bb.sdk, threadId, file),
    ...replies,
    ...threadSearch.handlers,
  });
  threadSearch.start();
}

export default async function agentHarness(bb: BbPluginApi) { await registerAgentHarness(bb); }
