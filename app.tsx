import { definePluginApp, useSettings, experimental_THREAD_ACTION_GROUPS } from '@get-bb/plugin-sdk/app';
import { QuestionsPanel, SideChatOpener, SideChatRequests } from './plugin/questions-view';
import { composerThreadId } from './plugin/composer-scope';
import { SIDE_CHATS_TAB } from './plugin/side-chat-focus';
import { Spoiler } from './plugin/spoiler/spoiler-view';
import { SpoilerMarks } from './plugin/spoiler/marks-view';
import './plugin/app.css';
import './plugin/hierarchy/hierarchy.css';
import { SetupSection, SetupInteraction } from './plugin/goals/setup-view';
import { GoalsPage } from './plugin/goals/goals-view';
import './plugin/goals/styles.css';
import { DecisionsPanel, DecisionsTabOpener } from './plugin/decisions/decisions-view';
import { DECISIONS_TAB } from './plugin/decisions/focus';
import { DecisionLinks } from './plugin/decisions/links-view';
import './plugin/decisions/decisions.css';
import { AgentOverlay, useAgentMenu, agentMenuItem } from './plugin/agents/view';
import './plugin/agents/styles.css';
import { requestNewChildThread } from './plugin/new-child-thread';
import { NewChildThreadHandler } from './plugin/new-child-thread-view';
import './plugin/new-child-thread.css';
import { MessageNavigator, requestMessageNavigator } from './plugin/message-navigator/navigator-view';
import './plugin/message-navigator/navigator.css';
import { locateThread } from './plugin/locate-thread';
import { requestThreadSearch, ThreadSearchOverlay } from './plugin/thread-search/search-view';
import './plugin/thread-search/search.css';

export default definePluginApp((app) => {
  app.slots.experimental_threadAction({
    id: 'agent-settings',
    title: 'Agent settings…',
    icon: 'Settings',
    group: experimental_THREAD_ACTION_GROUPS.open,
    useData: useAgentMenu,
    item: ({ thread, data }) => agentMenuItem(thread.id, data),
  });
  app.slots.experimental_appOverlay({ id: 'agent-settings', component: AgentOverlay });
  app.composer.experimental_registerCommand({
    id: 'new-child-thread',
    title: 'New Child Thread…',
    defaultShortcut: { key: 'Enter', mod: true, shift: true },
    run: ({ composer }) => {
      const threadId = composerThreadId(composer.scope);
      if (threadId !== null) requestNewChildThread(threadId);
    },
  });
  app.slots.experimental_threadAction({
    id: 'new-child-thread',
    title: 'New Child Thread…',
    icon: 'Plus',
    group: experimental_THREAD_ACTION_GROUPS.open,
    item: ({ thread }) => ({
      label: 'New Child Thread…',
      icon: 'Plus',
      disabled: thread.archivedAt !== null || !thread.environment,
      run: () => requestNewChildThread(thread.id),
    }),
  });
  app.slots.experimental_appOverlay({ id: 'new-child-thread', component: NewChildThreadHandler });
  app.commands.register({
    id: 'message-navigator',
    title: 'Jump to One of My Messages…',
    // Cmd+Shift+U ("user messages") has no default BB binding; users can rebind it in BB settings.
    defaultShortcut: { key: 'u', mod: true, shift: true },
    isAvailable: ({ threadId }) => threadId !== null,
    run: ({ threadId, projectId }) => {
      if (threadId) requestMessageNavigator({ threadId, projectId });
    },
  });
  app.slots.experimental_appOverlay({ id: 'message-navigator', component: MessageNavigator });
  app.commands.register({
    id: 'locate-thread',
    title: 'Locate Current Thread in Sidebar',
    defaultShortcut: { key: 'l', mod: true, shift: true },
    isAvailable: ({ threadId }) => threadId !== null,
    run: ({ threadId }) => {
      if (threadId) locateThread(document, threadId);
    },
  });
  app.commands.register({
    id: 'thread-search',
    title: 'Search Threads…',
    // Cmd+Shift+K ("find"); the message navigator above is Cmd+Shift+U. Both can be rebound in BB settings.
    defaultShortcut: { key: 'k', mod: true, shift: true },
    run: () => {
      requestThreadSearch();
    },
  });
  app.slots.experimental_appOverlay({ id: 'thread-search', component: ThreadSearchOverlay });
  app.slots.experimental_tab({
    ...SIDE_CHATS_TAB,
    title: 'Side chats',
    icon: 'SideChat',
    component: QuestionsPanel,
    layout: 'flush',
    useVisible: () => useSettings().values?.sideChats !== false,
  });
  // Another view can ask for one side chat: the overlay takes the request, and the opener in that thread's composer
  // opens the Side chats tab on it.
  app.slots.experimental_appOverlay({ id: 'side-chat-requests', component: SideChatRequests });
  app.composer.customize({
    id: 'side-chat-opener',
    scopes: ['thread'],
    banners: [{ id: 'side-chat-opener', chrome: 'bare', component: SideChatOpener }],
  });
  // Decisions and product reviews that wait on the user, in a fixed tab on every thread. A sidebar or chat link can
  // ask for the tab on another thread; the bare composer banner on that thread opens it.
  const useDecisionsVisible = () => useSettings().values?.decisions !== false;
  /** The overlay draws nothing while the Decisions tab is turned off. */
  const DecisionLinksOverlay = () => (useDecisionsVisible() ? <DecisionLinks /> : null);
  app.slots.experimental_tab({
    ...DECISIONS_TAB,
    title: 'Decisions',
    icon: 'CircleQuestion',
    tooltip: 'Decisions that wait on you',
    component: DecisionsPanel,
    layout: 'flush',
    useVisible: useDecisionsVisible,
  });
  app.composer.customize({
    id: 'decisions-tab-opener',
    scopes: ['thread'],
    banners: [{ id: 'opener', chrome: 'bare', component: DecisionsTabOpener }],
  });
  // Decision IDs written in chat become links to that decision.
  app.slots.experimental_appOverlay({
    id: 'decision-links',
    component: DecisionLinksOverlay,
  });
  // A ```spoiler fenced block in an assistant message shows as a "Show answer" button.
  app.slots.experimental_codeFenceRenderer({ id: 'spoiler', languages: ['spoiler'], component: Spoiler });
  // `::spoiler-marks{round="2"}` at the end of a message: "Got it" and "Missed" under each opened answer, and one Send.
  app.slots.messageDirective({ id: 'spoiler-marks', component: SpoilerMarks });
  app.slots.settingsSection({ id: 'setup', title: 'Brief sources', component: () => <SetupSection /> });
  app.slots.pendingInteraction({ id: 'setup', component: SetupInteraction });
  // Goals and their owners, in BB's navigation rail. Nothing reads goals on a schedule.
  app.slots.navPanel({ id: 'goals', title: 'Goals', icon: 'Target', path: 'goals', component: () => <GoalsPage /> });
});
