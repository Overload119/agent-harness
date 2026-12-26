import type { BbPluginApi } from '@get-bb/plugin-sdk';
import type { NewThreadRequest } from '@get-bb/plugin-sdk/app';
import { menuThread, questionText } from './questions';

type Threads = BbPluginApi['sdk']['threads'];

export interface QuestionDraft {
  key: string;
  sourceThreadId: string;
  projectId: string;
  environmentId: string;
  providerId: string;
  sourceSeqEnd: number;
  defaults: Awaited<ReturnType<Threads['defaultExecutionOptions']>>;
}

// BB anchors a fork to the root turn that started at this sequence. A nested
// agent's completion is not a checkpoint for the main conversation.
async function readForkPoint(threads: Threads, threadId: string) {
  const completed = new Set<string>();
  let firstStart: number | undefined;
  let beforeSeq: string | undefined;
  for (;;) {
    const events = await threads.events.list({
      threadId,
      types: ['turn/started', 'turn/completed'],
      order: 'desc',
      limit: '40',
      beforeSeq,
    });
    for (const event of events) {
      if (event.scope.kind !== 'turn') continue;
      if (event.type === 'turn/completed') completed.add(event.scope.turnId);
      if (event.type === 'turn/started' && !event.data.parentToolCallId) {
        firstStart ??= event.seq;
        if (completed.has(event.scope.turnId)) return event.seq;
      }
    }
    if (events.length < 40) break;
    beforeSeq = String(events[events.length - 1]!.seq);
  }
  if (firstStart !== undefined) return firstStart;
  throw new Error('Start a conversation in the main thread before opening a side chat.');
}

export async function prepareQuestionDraft(threads: Threads, sourceThreadId: string): Promise<QuestionDraft> {
  const [source, sourceSeqEnd, defaults] = await Promise.all([
    threads.get({ threadId: sourceThreadId }),
    readForkPoint(threads, sourceThreadId),
    threads.defaultExecutionOptions({ threadId: sourceThreadId }),
  ]);
  if (!source.environmentId || source.archivedAt !== null || source.deletedAt !== null) {
    throw new Error('Restore this thread and its workspace before starting a question.');
  }
  return {
    key: 'side-draft-' + crypto.randomUUID(),
    sourceThreadId,
    sourceSeqEnd,
    defaults,
    projectId: source.projectId,
    environmentId: source.environmentId,
    providerId: source.providerId,
  };
}

export async function sendQuestionDraft(threads: Threads, draft: QuestionDraft, request: NewThreadRequest) {
  const question = questionText(request.input);
  if (!question) throw new Error('Enter a question or attach a file.');
  if (
    request.providerId !== draft.providerId ||
    request.projectId !== draft.projectId ||
    request.environment.type !== 'reuse' ||
    request.environment.environmentId !== draft.environmentId
  ) {
    throw new Error('Select the main thread’s project, workspace, and provider to send this side chat.');
  }
  const source = await threads.get({ threadId: draft.sourceThreadId });
  if (
    source.archivedAt !== null ||
    source.deletedAt !== null ||
    source.environmentId !== draft.environmentId ||
    source.projectId !== draft.projectId ||
    source.providerId !== draft.providerId
  ) {
    throw new Error('The main thread or its workspace changed. Restore it or open a new question.');
  }
  // The general create API supports forks and carries the native composer's
  // execution settings, attachments and scheduled send in the same request.
  const thread = await threads.spawn({
    ...request,
    originKind: 'fork',
    sourceThreadId: draft.sourceThreadId,
    sourceSeqEnd: draft.sourceSeqEnd,
    lifecycleOwnerThreadId: draft.sourceThreadId,
    visibility: 'hidden',
    executionInputSources: { ...request.executionInputSources, providerId: 'explicit' },
  });
  return {
    threadId: thread.id,
    menu: menuThread(thread),
    question,
    createdAt: thread.createdAt,
    status: thread.runtime.displayStatus,
    error: null,
  };
}
