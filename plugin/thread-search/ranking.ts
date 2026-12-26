// Thread search ranking: BM25F over two fields, a fuzzy layer that expands each
// query word to the index words it nearly matches, and a small recency factor.
// Pure functions with no BB or network access, so tests cover them directly.
//
// How one score is made, for query words q1..qn and one thread d:
//
//   1. Fuzzy expansion. Each query word q becomes a set of index words, each
//      with a match weight: the same word 1.0, a word that q starts (prefix)
//      0.8, one edit away (typo) 0.6, two edits away 0.4 (words of 8+ letters),
//      a word whose start is one edit from q (typo while typing) 0.5.
//   2. BM25F. For each expanded word t, bm25f(t, d) weighs the title twice the
//      text, then applies the usual BM25 length normalization and saturation.
//   3. Per query word, the best match counts: s(q, d) = max over t of
//      weight(t) × bm25f(t, d). A typo never adds to an exact hit of the same word.
//   4. The sum of s(q, d) over the query words is multiplied by coverage, the
//      share of query words that matched at all, so a thread that matches every
//      word ranks above one that matches a single word strongly.
//   5. Recency: × (1 + 0.15 × 0.5^(days since last activity / 5)). It reorders
//      close scores; it does not lift a weak match over a clearly better one.

export const MAX_AGE_DAYS = 30;
const DAY_MS = 86_400_000;

/** BM25 term-frequency saturation and length normalization, the common defaults. */
export const K1 = 1.2;
export const B = 0.75;
/** A title word counts as much as this many words of the first prompt. */
export const TITLE_WEIGHT = 2;

export const MATCH_WEIGHT = { exact: 1, prefix: 0.8, typo1: 0.6, typo2: 0.4, typoPrefix: 0.5 } as const;
/** Index words one query word may stand for; a short prefix can match hundreds. */
const MAX_EXPANSIONS = 40;

export const RECENCY_BOOST = 0.15;
export const RECENCY_HALF_LIFE_DAYS = 5;

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'in',
  'is',
  'it',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
]);

/** Lowercase words of letters and digits, accents removed, stop words and single letters left out. */
export function tokenize(text: string): string[] {
  const words =
    text
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.filter((word) => (word.length > 1 || /\d/.test(word)) && !STOP_WORDS.has(word));
}

export type SearchDoc = { id: string; title: string; text: string; lastActiveAt: number };

type Field = { tf: Map<string, number>; length: number };
type IndexedDoc = { id: string; title: Field; text: Field; lastActiveAt: number };

export type SearchIndex = {
  docs: Map<string, IndexedDoc>;
  /** How many threads contain each word, in either field. */
  df: Map<string, number>;
  /** Threads that contain each word. */
  postings: Map<string, string[]>;
  avgLength: { title: number; text: number };
  vocabulary: string[];
};

const field = (text: string): Field => {
  const tf = new Map<string, number>();
  const words = tokenize(text);
  for (const word of words) tf.set(word, (tf.get(word) ?? 0) + 1);
  return { tf, length: words.length };
};

export function buildIndex(input: readonly SearchDoc[]): SearchIndex {
  const docs = new Map<string, IndexedDoc>();
  const postings = new Map<string, string[]>();
  let titleTotal = 0;
  let textTotal = 0;
  for (const doc of input) {
    const indexed = { id: doc.id, title: field(doc.title), text: field(doc.text), lastActiveAt: doc.lastActiveAt };
    docs.set(doc.id, indexed);
    titleTotal += indexed.title.length;
    textTotal += indexed.text.length;
    for (const word of new Set([...indexed.title.tf.keys(), ...indexed.text.tf.keys()])) {
      const list = postings.get(word);
      if (list) list.push(doc.id);
      else postings.set(word, [doc.id]);
    }
  }
  const count = Math.max(docs.size, 1);
  return {
    docs,
    postings,
    df: new Map([...postings].map(([word, ids]) => [word, ids.length])),
    avgLength: { title: titleTotal / count || 1, text: textTotal / count || 1 },
    vocabulary: [...postings.keys()],
  };
}

/** Optimal string alignment distance (Damerau–Levenshtein with adjacent swaps), or `max + 1` once it must exceed `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previous2: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        value = Math.min(value, previous2[j - 2]! + 1);
      current.push(value);
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > max) return max + 1;
    previous2 = previous;
    previous = current;
  }
  return previous[b.length]!;
}

/**
 * The index words one query word stands for, with their match weights.
 * `typing` marks the last query word while results update as the user types:
 * it may match as a prefix from 2 letters; other words need 3.
 */
export function expandWord(word: string, vocabulary: readonly string[], typing = false): Map<string, number> {
  const found = new Map<string, number>();
  const offer = (term: string, weight: number) => {
    if (weight > (found.get(term) ?? 0)) found.set(term, weight);
  };
  const prefixFrom = typing ? 2 : 3;
  const typos = word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0;
  for (const term of vocabulary) {
    if (term === word) {
      offer(term, MATCH_WEIGHT.exact);
      continue;
    }
    if (word.length >= prefixFrom && term.startsWith(word)) {
      offer(term, MATCH_WEIGHT.prefix);
      continue;
    }
    if (typos === 0 || /^\d+$/.test(word)) continue;
    const distance = editDistance(word, term, typos);
    if (distance === 1) offer(term, MATCH_WEIGHT.typo1);
    else if (distance === 2 && typos >= 2) offer(term, MATCH_WEIGHT.typo2);
    else if (term.length > word.length && editDistance(word, term.slice(0, word.length), 1) === 1)
      offer(term, MATCH_WEIGHT.typoPrefix);
  }
  return new Map([...found].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).slice(0, MAX_EXPANSIONS));
}

const idf = (index: SearchIndex, word: string) => {
  const df = index.df.get(word) ?? 0;
  return Math.log(1 + (index.docs.size - df + 0.5) / (df + 0.5));
};

/** BM25F of one index word in one thread: field frequencies weighted and length-normalized, then saturated once. */
export function bm25f(index: SearchIndex, word: string, doc: IndexedDoc): number {
  const part = (f: Field, average: number, weight: number) =>
    (weight * (f.tf.get(word) ?? 0)) / (1 - B + (B * f.length) / average);
  const tf = part(doc.title, index.avgLength.title, TITLE_WEIGHT) + part(doc.text, index.avgLength.text, 1);
  return tf === 0 ? 0 : (idf(index, word) * tf * (K1 + 1)) / (tf + K1);
}

export const recencyFactor = (lastActiveAt: number, now: number) =>
  1 + RECENCY_BOOST * Math.pow(0.5, Math.max(0, now - lastActiveAt) / DAY_MS / RECENCY_HALF_LIFE_DAYS);

export type Ranked = { id: string; score: number; bm25: number; matched: number };

export type RankOptions = {
  now?: number;
  /** Only these threads are ranked. Word statistics still come from the whole index, so a filter does not change idf. */
  include?: (id: string) => boolean;
  limit?: number;
  /** False ranks by BM25 and fuzzy matches only. */
  recency?: boolean;
};

/** Threads that match the query, best first. Ties keep the more recent thread first. */
export function rank(
  index: SearchIndex,
  query: string,
  { now = Date.now(), include, limit = 30, recency = true }: RankOptions = {},
): Ranked[] {
  const words = [...new Set(tokenize(query))];
  if (words.length === 0) return [];
  const typingLast = !/\s$/.test(query);
  const best = new Map<string, Map<string, number>>();
  words.forEach((word, i) => {
    const expansions = expandWord(word, index.vocabulary, typingLast && i === words.length - 1);
    for (const [term, weight] of expansions) {
      for (const id of index.postings.get(term) ?? []) {
        if (include && !include(id)) continue;
        const score = weight * bm25f(index, term, index.docs.get(id)!);
        let perWord = best.get(id);
        if (!perWord) best.set(id, (perWord = new Map()));
        if (score > (perWord.get(word) ?? 0)) perWord.set(word, score);
      }
    }
  });
  const ranked: Ranked[] = [];
  for (const [id, perWord] of best) {
    const sum = [...perWord.values()].reduce((total, value) => total + value, 0);
    const bm25 = (sum * perWord.size) / words.length;
    const doc = index.docs.get(id)!;
    ranked.push({
      id,
      bm25,
      matched: perWord.size,
      score: recency ? bm25 * recencyFactor(doc.lastActiveAt, now) : bm25,
    });
  }
  return ranked
    .sort(
      (a, b) =>
        b.score - a.score ||
        index.docs.get(b.id)!.lastActiveAt - index.docs.get(a.id)!.lastActiveAt ||
        a.id.localeCompare(b.id),
    )
    .slice(0, limit);
}

export const isRecent = (lastActiveAt: number, now: number) => now - lastActiveAt <= MAX_AGE_DAYS * DAY_MS;

/** How long ago: minutes under an hour, hours under a day, then days and months. */
export function ageLabel(at: number, now: number) {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return '<1 min ago';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  const days = Math.floor(minutes / (24 * 60));
  return days < 30 ? `${days}d ago` : `${Math.floor(days / 30)}mo ago`;
}

/** The thread roles the harness's delegation skills put at the start of a title, for example "PM: Search". */
export type ThreadRole = 'chief-of-staff' | 'pm' | 'coder' | 'analyst';
const ROLE_PREFIX = /^[^\p{L}\p{N}]*(Chief of Staff|PM Lead|PM|Coder|Analyst):/u;
const ROLES: Record<string, ThreadRole> = {
  'Chief of Staff': 'chief-of-staff',
  'PM Lead': 'pm',
  PM: 'pm',
  Coder: 'coder',
  Analyst: 'analyst',
};

/** The role a title starts with, or null. An emoji or other symbols may come first; a role named later in the title does not count. */
export const threadRole = (title: string): ThreadRole | null => ROLES[title.match(ROLE_PREFIX)?.[1] ?? ''] ?? null;
