import { expect, test } from 'bun:test';
import { createFakeSdk, makeThreadResponse } from '@get-bb/plugin-sdk/testing';
import type { NewThreadRequest } from '@get-bb/plugin-sdk/app';
import { sendQuestionDraft, type QuestionDraft } from './question-draft';

test('a rejected first send keeps the same inputs for retry; attachments can start a queued side chat', async () => {
  const source = makeThreadResponse({ id: 'main', projectId: 'project', environmentId: 'env', providerId: 'codex' });
  const draft: QuestionDraft = {
    key: 'draft',
    sourceThreadId: source.id,
    projectId: source.projectId,
    environmentId: 'env',
    providerId: source.providerId,
    sourceSeqEnd: 12,
    defaults: null,
  };
  const request: NewThreadRequest = {
    projectId: 'project',
    providerId: 'codex',
    environment: { type: 'reuse', environmentId: 'env' },
    input: [{ type: 'localFile', path: '/notes.txt', name: 'notes.txt' }],
    model: 'selected-model',
    permissionMode: 'accept-edits',
    reasoningLevel: 'high',
    serviceTier: 'priority',
    sessionOptions: { mode: 'plan' },
    executionInputSources: { model: 'explicit' },
  };
  let blocked = true;
  const { sdk, harness } = createFakeSdk({
    pluginId: 'agent-harness',
    overrides: {
      threads: {
        get: async () => source,
        spawn: async () => {
          if (blocked) throw new Error('Workspace startup failed');
          return makeThreadResponse({ id: 'side', runtime: { displayStatus: 'pending' } });
        },
      },
    },
  });
  await expect(sendQuestionDraft(sdk.threads, draft, { ...request, input: [] })).rejects.toThrow('Enter a question');
  await expect(
    sendQuestionDraft(sdk.threads, draft, {
      ...request,
      input: [{ type: 'text', text: '  ', mentions: [] }],
    }),
  ).rejects.toThrow('Enter a question');
  expect(harness.callsTo('threads.spawn')).toHaveLength(0);
  await expect(sendQuestionDraft(sdk.threads, draft, request)).rejects.toThrow('Workspace startup failed');
  blocked = false;
  expect(await sendQuestionDraft(sdk.threads, draft, request)).toMatchObject({
    threadId: 'side',
    status: 'pending',
    question: 'Question with attachment',
  });
  const attempts = harness.callsTo('threads.spawn');
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toEqual(attempts[1]);
  expect(attempts[1]).toMatchObject([
    {
      ...request,
      executionInputSources: { providerId: 'explicit', model: 'explicit' },
      sourceThreadId: 'main',
      sourceSeqEnd: 12,
      lifecycleOwnerThreadId: 'main',
      visibility: 'hidden',
      originKind: 'fork',
      origin: 'plugin',
      originPluginId: 'agent-harness',
    },
  ]);
  expect(harness.callsTo('threads.send')).toHaveLength(0);
});
