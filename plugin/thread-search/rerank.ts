// Optional rerank of the top search results by a local Ollama model, through
// Ollama's `/v1/systemone` decision endpoint: one multiple-choice question
// ("which candidate is the user looking for?") answered with a probability per
// candidate. Off by default. Any failure keeps the BM25 order.
import { z } from 'zod';

export const RERANK_MAX = 10;
/** Short on purpose: the BM25 order is already on screen, and a slow rerank would reorder rows under the user's cursor. */
export const RERANK_TIMEOUT_MS = 3_000;
/** Loading a model from disk takes longer than a rerank; the dialog warms it once when it opens. */
export const WARM_TIMEOUT_MS = 30_000;
const SNIPPET_CHARS = 400;
const LABELS = 'ABCDEFGHIJ';

export const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
export const DEFAULT_RERANK_MODEL = 'd3:4b';

/** Plugin settings for the rerank. The keys share the `search` prefix so they sort together. */
export const SEARCH_SETTINGS = {
  searchRerank: {
    type: 'boolean',
    default: false,
    label: 'Rerank thread search with a local Ollama model',
    description:
      'Asks the model below to reorder the top 10 results. When Ollama does not answer within 3 seconds, the search keeps its own order and says so.',
  },
  searchOllamaUrl: {
    type: 'string',
    default: DEFAULT_OLLAMA_URL,
    label: 'Ollama base URL for the rerank',
    experimental_schema: z.url({ protocol: /^https?$/ }),
  },
  searchRerankModel: {
    type: 'string',
    default: DEFAULT_RERANK_MODEL,
    label: 'Ollama model for the rerank',
    description: "A model that supports Ollama's decision endpoint (/v1/systemone).",
    experimental_schema: z.string().trim().min(1),
  },
} as const;

export type RerankSettings = { searchRerank: boolean; searchOllamaUrl: string; searchRerankModel: string };
export type Candidate = { id: string; title: string; text: string };

/** The decision endpoint's body: one choice over up to 10 labelled candidates. */
export function rerankRequest(model: string, query: string, candidates: readonly Candidate[]) {
  if (candidates.length < 2 || candidates.length > RERANK_MAX)
    throw new Error(`rerank needs 2–${RERANK_MAX} candidates`);
  const text = (c: Candidate) => [c.title, c.text.slice(0, SNIPPET_CHARS)].filter(Boolean).join('\n');
  return {
    model,
    state:
      `Search query typed by the user: "${query}"\n\nCandidate threads:\n` +
      candidates.map((c, i) => `${LABELS[i]}: ${text(c)}`).join('\n\n'),
    keep_alive: '15m',
    questions: {
      pick: {
        type: 'choice',
        instructions:
          'The user half-remembers one of their agent chat threads and typed the search query. ' +
          'The query may use synonyms, abbreviations, or typos. Which candidate thread are they looking for?',
        criteria: Object.fromEntries(candidates.map((_, i) => [LABELS[i]!, null])),
      },
    },
  };
}

/** Candidate IDs by the model's probability, highest first. Equal probabilities keep the BM25 order. */
export function rerankOrder(ids: readonly string[], response: unknown): string[] {
  const probabilities = (response as { answers?: { pick?: { probabilities?: Record<string, unknown> } } } | null)
    ?.answers?.pick?.probabilities;
  if (!probabilities || typeof probabilities !== 'object') throw new Error('the answer has no probabilities');
  return ids
    .map((id, i) => {
      const p = probabilities[LABELS[i]!];
      return { id, i, p: typeof p === 'number' && Number.isFinite(p) ? p : 0 };
    })
    .sort((a, b) => b.p - a.p || a.i - b.i)
    .map(({ id }) => id);
}

export type RerankResult =
  | { status: 'reranked'; ids: string[]; ms: number; model: string }
  | { status: 'off' | 'unavailable'; ids: string[]; ms: number; model: string; reason: string | null };

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

const seconds = (ms: number) => `${Math.round(ms / 100) / 10} s`;

/** POSTs one decision request. Throws a short, readable reason on any failure. */
export async function askOllama(
  settings: Pick<RerankSettings, 'searchOllamaUrl'>,
  body: unknown,
  timeoutMs: number,
  signal?: AbortSignal,
  fetcher: Fetch = fetch,
) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const url = `${settings.searchOllamaUrl.replace(/\/+$/, '')}/v1/systemone`;
  let response: Response;
  try {
    response = await fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    if (timeout.aborted) throw new Error(`Ollama did not answer within ${seconds(timeoutMs)}`);
    throw new Error(
      `Ollama is not reachable at ${settings.searchOllamaUrl}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const text = await response.text().catch(() => '');
  if (!response.ok) throw new Error(`Ollama answered HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ''}`);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("Ollama's answer is not JSON");
  }
}

/**
 * Reranks `candidates` (in BM25 order) when the setting is on. Never throws:
 * when the rerank is off, has fewer than 2 candidates, or Ollama fails or is
 * slower than `timeoutMs`, the BM25 order comes back with the reason.
 */
export async function rerank(
  settings: RerankSettings,
  query: string,
  candidates: readonly Candidate[],
  {
    timeoutMs = RERANK_TIMEOUT_MS,
    signal,
    fetcher = fetch,
  }: { timeoutMs?: number; signal?: AbortSignal; fetcher?: Fetch } = {},
): Promise<RerankResult> {
  const ids = candidates.map((c) => c.id);
  const model = settings.searchRerankModel;
  if (!settings.searchRerank) return { status: 'off', ids, ms: 0, model, reason: null };
  const top = candidates.slice(0, RERANK_MAX);
  if (top.length < 2) return { status: 'off', ids, ms: 0, model, reason: 'fewer than 2 results' };
  const started = performance.now();
  try {
    const order = rerankOrder(
      top.map((c) => c.id),
      await askOllama(settings, rerankRequest(model, query, top), timeoutMs, signal, fetcher),
    );
    return {
      status: 'reranked',
      ids: [...order, ...ids.slice(top.length)],
      ms: Math.round(performance.now() - started),
      model,
    };
  } catch (error) {
    return {
      status: 'unavailable',
      ids,
      ms: Math.round(performance.now() - started),
      model,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
