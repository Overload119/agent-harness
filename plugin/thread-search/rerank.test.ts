import { afterAll, describe, expect, test } from 'bun:test';
import { createFakePluginHost } from '@get-bb/plugin-sdk/testing';
import {
  DEFAULT_OLLAMA_URL,
  DEFAULT_RERANK_MODEL,
  rerank,
  rerankOrder,
  rerankRequest,
  SEARCH_SETTINGS,
  type Candidate,
  type RerankSettings,
} from './rerank';

const candidates: Candidate[] = [
  { id: 't1', title: 'Fix login redirect', text: 'Users loop after sign in' },
  { id: 't2', title: 'Deploy checklist', text: 'Steps for the release' },
  { id: 't3', title: 'Login page copy', text: '' },
];
const on = (url: string): RerankSettings => ({ searchRerank: true, searchOllamaUrl: url, searchRerankModel: 'd3:4b' });

/** A stand-in for Ollama: answers `/v1/systemone` with the given probabilities, after `delayMs`, or with `status`. */
const bodies: unknown[] = [];
let behavior: { delayMs?: number; status?: number; body?: string; probabilities?: Record<string, number> } = {};
const fake = Bun.serve({
  port: 0,
  async fetch(request) {
    if (new URL(request.url).pathname !== '/v1/systemone') return new Response('not found', { status: 404 });
    bodies.push(await request.json());
    if (behavior.delayMs) await Bun.sleep(behavior.delayMs);
    if (behavior.status) return new Response('model "d3:4b" not found', { status: behavior.status });
    if (behavior.body !== undefined) return new Response(behavior.body);
    return Response.json({ answers: { pick: { probabilities: behavior.probabilities ?? {} } } });
  },
});
afterAll(() => fake.stop(true));
const fakeUrl = `http://localhost:${fake.port}`;

describe('settings', () => {
  test('rerank is off by default, with the local Ollama URL and d3:4b', async () => {
    const { bb, harness } = createFakePluginHost({ pluginId: 'agent-harness' });
    try {
      expect(await bb.settings.define(SEARCH_SETTINGS).get()).toEqual({
        searchRerank: false,
        searchOllamaUrl: 'http://localhost:11434',
        searchRerankModel: 'd3:4b',
      });
      expect([DEFAULT_OLLAMA_URL, DEFAULT_RERANK_MODEL]).toEqual(['http://localhost:11434', 'd3:4b']);
    } finally {
      await harness.lifecycle.dispose();
    }
  });
  test('the URL must be http or https', async () => {
    const { bb, harness } = createFakePluginHost({ pluginId: 'agent-harness' });
    try {
      const settings = bb.settings.define(SEARCH_SETTINGS);
      await expect(settings.experimental_set({ searchOllamaUrl: 'not a url' })).rejects.toThrow();
      await expect(settings.experimental_set({ searchOllamaUrl: 'file:///etc/hosts' })).rejects.toThrow();
      expect((await settings.experimental_set({ searchOllamaUrl: 'http://127.0.0.1:9999' })).searchOllamaUrl).toBe(
        'http://127.0.0.1:9999',
      );
    } finally {
      await harness.lifecycle.dispose();
    }
  });
});

test('the decision request labels each candidate and asks one choice', () => {
  const body = rerankRequest('d3:4b', 'login loop', candidates);
  expect(body.model).toBe('d3:4b');
  expect(body.state).toContain('Search query typed by the user: "login loop"');
  expect(body.state).toContain('A: Fix login redirect\nUsers loop after sign in');
  expect(body.state).toContain('C: Login page copy');
  expect(Object.keys(body.questions.pick.criteria)).toEqual(['A', 'B', 'C']);
  expect(() => rerankRequest('m', 'q', candidates.slice(0, 1))).toThrow();
});

test('the answer orders candidates by probability; equal ones keep the BM25 order', () => {
  expect(rerankOrder(['t1', 't2', 't3'], { answers: { pick: { probabilities: { A: 0.1, B: 0.1, C: 0.8 } } } })).toEqual(
    ['t3', 't1', 't2'],
  );
  expect(() => rerankOrder(['t1'], { answers: {} })).toThrow('no probabilities');
});

describe('rerank', () => {
  test('off: no request, BM25 order', async () => {
    bodies.length = 0;
    const result = await rerank({ ...on(fakeUrl), searchRerank: false }, 'login', candidates);
    expect(result).toMatchObject({ status: 'off', ids: ['t1', 't2', 't3'], reason: null });
    expect(bodies).toHaveLength(0);
  });
  test("on: the model's order, and results past the top 10 stay after it", async () => {
    behavior = { probabilities: { A: 0.2, B: 0.05, C: 0.75 } };
    const many = [
      ...candidates,
      ...Array.from({ length: 9 }, (_, i) => ({ id: `x${i}`, title: `Other ${i}`, text: '' })),
    ];
    const result = await rerank(on(`${fakeUrl}/`), 'login copy', many);
    expect(result.status).toBe('reranked');
    expect(result.ids.slice(0, 3)).toEqual(['t3', 't1', 't2']);
    expect(result.ids.slice(10)).toEqual(['x7', 'x8']);
    expect((bodies.at(-1) as { questions: { pick: { criteria: object } } }).questions.pick.criteria).toEqual(
      Object.fromEntries('ABCDEFGHIJ'.split('').map((label) => [label, null])),
    );
  });
  test('Ollama slower than the timeout: BM25 order and the reason', async () => {
    behavior = { delayMs: 400, probabilities: { C: 1 } };
    const result = await rerank(on(fakeUrl), 'login', candidates, { timeoutMs: 100 });
    expect(result).toMatchObject({
      status: 'unavailable',
      ids: ['t1', 't2', 't3'],
      reason: 'Ollama did not answer within 0.1 s',
    });
  });
  test('Ollama not running: BM25 order and the reason', async () => {
    const closed = Bun.serve({ port: 0, fetch: () => new Response('') });
    const url = `http://localhost:${closed.port}`;
    closed.stop(true);
    const result = await rerank(on(url), 'login', candidates);
    expect(result.status).toBe('unavailable');
    expect(result.ids).toEqual(['t1', 't2', 't3']);
    expect(result.status === 'unavailable' && result.reason).toStartWith(`Ollama is not reachable at ${url}`);
  });
  test('a missing model or a broken answer: BM25 order and the reason', async () => {
    behavior = { status: 404 };
    expect(await rerank(on(fakeUrl), 'login', candidates)).toMatchObject({
      status: 'unavailable',
      reason: 'Ollama answered HTTP 404: model "d3:4b" not found',
    });
    behavior = { body: '<html>' };
    expect(await rerank(on(fakeUrl), 'login', candidates)).toMatchObject({
      status: 'unavailable',
      reason: "Ollama's answer is not JSON",
    });
    behavior = { body: '{}' };
    expect(await rerank(on(fakeUrl), 'login', candidates)).toMatchObject({
      status: 'unavailable',
      reason: 'the answer has no probabilities',
    });
  });
  test('one result: nothing to rerank', async () => {
    expect(await rerank(on(fakeUrl), 'login', candidates.slice(0, 1))).toMatchObject({ status: 'off', ids: ['t1'] });
  });
});
