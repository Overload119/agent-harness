import { describe, expect, test } from 'bun:test';
import {
  B,
  bm25f,
  buildIndex,
  editDistance,
  expandWord,
  isRecent,
  K1,
  MATCH_WEIGHT,
  rank,
  recencyFactor,
  threadRole,
  tokenize,
  TITLE_WEIGHT,
  type SearchDoc,
} from './ranking';

const NOW = Date.UTC(2026, 0, 31);
const DAY = 86_400_000;
const doc = (id: string, title: string, text = '', daysAgo = 10): SearchDoc => ({
  id,
  title,
  text,
  lastActiveAt: NOW - daysAgo * DAY,
});
const ids = (docs: SearchDoc[], query: string, recency = false) =>
  rank(buildIndex(docs), query, { now: NOW, recency }).map((r) => r.id);

describe('tokenize', () => {
  test('lowercases, drops accents, stop words and single letters, and keeps numbers', () => {
    expect(tokenize('Fix the Café LOGIN-redirect for v2 in 404 a')).toEqual([
      'fix',
      'cafe',
      'login',
      'redirect',
      'v2',
      '404',
    ]);
  });
});

describe('editDistance', () => {
  test('counts substitutions, insertions, deletions and adjacent swaps', () => {
    expect(editDistance('redirect', 'redirect', 2)).toBe(0);
    expect(editDistance('redirct', 'redirect', 2)).toBe(1);
    expect(editDistance('depoly', 'deploy', 2)).toBe(1);
    expect(editDistance('kitten', 'sitting', 3)).toBe(3);
  });
  test('stops early once the distance passes the limit', () => {
    expect(editDistance('abc', 'abcdefgh', 1)).toBe(2);
    expect(editDistance('abcdef', 'uvwxyz', 1)).toBe(2);
  });
});

describe('expandWord (the fuzzy layer)', () => {
  const vocabulary = [
    'deploy',
    'deployment',
    'deployed',
    'redirect',
    'login',
    'logging',
    'migration',
    'migrations',
    'de',
  ];
  test('an exact word has weight 1, a prefix 0.8', () => {
    const found = expandWord('deploy', vocabulary);
    expect(found.get('deploy')).toBe(MATCH_WEIGHT.exact);
    expect(found.get('deployment')).toBe(MATCH_WEIGHT.prefix);
  });
  test('one typo has weight 0.6; long words allow two typos at 0.4', () => {
    expect(expandWord('redirct', vocabulary).get('redirect')).toBe(MATCH_WEIGHT.typo1);
    expect(expandWord('migartoins', vocabulary).get('migrations')).toBe(MATCH_WEIGHT.typo2);
  });
  test('a typo in a word still being typed matches longer words at 0.5', () => {
    expect(expandWord('depoly', vocabulary).get('deployment')).toBe(MATCH_WEIGHT.typoPrefix);
  });
  test('short words: no typos under 4 letters, prefixes from 3 letters, or 2 for the word being typed', () => {
    expect([...expandWord('lgo', vocabulary).keys()]).toEqual([]);
    expect(expandWord('lo', vocabulary).size).toBe(0);
    expect([...expandWord('lo', vocabulary, true).keys()].sort()).toEqual(['logging', 'login']);
    expect(expandWord('log', vocabulary).has('login')).toBe(true);
  });
  test('numbers match exactly or as a prefix, never with a typo', () => {
    expect([...expandWord('4041', ['4040', '40412']).keys()]).toEqual(['40412']);
  });
});

describe('BM25', () => {
  test('follows the BM25F formula: title words weighted, length normalized, saturated once', () => {
    const index = buildIndex([
      doc('a', 'login bug', 'login fails after login'),
      doc('b', 'other', 'unrelated words here'),
    ]);
    const d = index.docs.get('a')!;
    const tf =
      (TITLE_WEIGHT * 1) / (1 - B + (B * 2) / index.avgLength.title) + 2 / (1 - B + (B * 4) / index.avgLength.text);
    const idf = Math.log(1 + (2 - 1 + 0.5) / (1 + 0.5));
    expect(bm25f(index, 'login', d)).toBeCloseTo((idf * tf * (K1 + 1)) / (tf + K1), 10);
    expect(bm25f(index, 'absent', d)).toBe(0);
  });
  test('a title hit outranks the same word in a first prompt', () => {
    expect(
      ids(
        [doc('prompt', 'Weekly notes', 'the cache warmer crashed'), doc('title', 'Cache warmer crash', 'look at this')],
        'cache',
      ),
    ).toEqual(['title', 'prompt']);
  });
  test('a rare word counts more than a common one', () => {
    const docs = [
      doc('rare', 'billing webhook'),
      doc('x', 'billing report'),
      doc('y', 'billing export'),
      doc('z', 'billing alerts'),
    ];
    expect(rank(buildIndex(docs), 'billing webhook', { now: NOW, recency: false })[0]!.id).toBe('rare');
    const scores = rank(buildIndex(docs), 'webhook', { now: NOW, recency: false })[0]!.bm25;
    expect(scores).toBeGreaterThan(rank(buildIndex(docs), 'billing', { now: NOW, recency: false })[0]!.bm25);
  });
  test('a short title with the word outranks a long one with it once', () => {
    expect(
      ids(
        [doc('long', 'Search plan for the new dashboard filters and export menu'), doc('short', 'Search plan')],
        'dashboard plan',
      )[0],
    ).toBe('long');
    expect(
      ids(
        [doc('long', 'Search plan for the new dashboard filters and export menu'), doc('short', 'Search plan')],
        'plan',
      )[0],
    ).toBe('short');
  });
});

describe('the combination', () => {
  const docs = [
    doc('exact', 'Fix login redirect loop', 'Users get stuck after sign in'),
    doc('typo', 'Logn page copy', 'Change the button label'),
    doc('one-word', 'Redirect rules for the docs site', 'Old links should keep working'),
    doc('none', 'Quarterly planning', 'Goals for next quarter'),
  ];
  test('a typo still finds the thread', () => {
    expect(ids(docs, 'redirct')).toEqual(['exact', 'one-word']);
  });
  test('a prefix finds the thread while the user types', () => {
    expect(ids(docs, 'quart')).toEqual(['none']);
  });
  test('an exact hit ranks above a typo hit of the same word', () => {
    expect(ids(docs, 'login')).toEqual(['exact', 'typo']);
  });
  test('a thread that matches every query word ranks above one that matches only one', () => {
    const ranked = rank(buildIndex(docs), 'login redirect', { now: NOW, recency: false });
    expect(ranked[0]).toMatchObject({ id: 'exact', matched: 2 });
    expect(ranked.find((r) => r.id === 'one-word')!.matched).toBe(1);
  });
  test('a typo does not add to an exact hit of the same word', () => {
    const index = buildIndex([doc('a', 'deploy deployed')]);
    const one = rank(index, 'deploy', { now: NOW, recency: false })[0]!.bm25;
    expect(one).toBeCloseTo(bm25f(index, 'deploy', index.docs.get('a')!), 10);
  });
  test('recency reorders close scores but not a clearly better match', () => {
    const close = [doc('old', 'Cache warmer', '', 25), doc('new', 'Cache warmer', '', 0)];
    expect(ids(close, 'cache warmer', true)).toEqual(['new', 'old']);
    expect(ids(close, 'cache warmer', false)).toEqual(['new', 'old']); // a tie keeps the more recent first
    const apart = [doc('old', 'Cache warmer crash', 'cache warmer cache', 25), doc('new', 'Notes', 'the cache', 0)];
    expect(ids(apart, 'cache warmer', true)).toEqual(['old', 'new']);
    expect(recencyFactor(NOW, NOW)).toBeCloseTo(1.15, 10);
    expect(recencyFactor(NOW - 5 * DAY, NOW)).toBeCloseTo(1.075, 10);
  });
  test('a filter leaves threads out without changing word statistics', () => {
    const index = buildIndex(docs);
    const all = rank(index, 'redirect', { now: NOW, recency: false });
    const filtered = rank(index, 'redirect', { now: NOW, recency: false, include: (id) => id !== 'exact' });
    expect(filtered.map((r) => r.id)).toEqual(['one-word']);
    expect(filtered[0]!.score).toBe(all.find((r) => r.id === 'one-word')!.score);
  });
  test('a query of only stop words finds nothing', () => {
    expect(ids(docs, 'the of a')).toEqual([]);
  });
});

test('isRecent keeps 30 days', () => {
  expect(isRecent(NOW - 30 * DAY, NOW)).toBe(true);
  expect(isRecent(NOW - 31 * DAY, NOW)).toBe(false);
});

describe('threadRole', () => {
  test('reads the role a title starts with, after optional symbols', () => {
    expect(threadRole('Chief of Staff: Operations')).toBe('chief-of-staff');
    expect(threadRole('PM: Search')).toBe('pm');
    expect(threadRole('PM Lead: Search')).toBe('pm');
    expect(threadRole('🛠️ Coder: Search ranking')).toBe('coder');
    expect(threadRole('Analyst: Weekly signups')).toBe('analyst');
  });
  test('a role named later, or without the colon, does not count', () => {
    expect(threadRole('Hire an agent called "PM: Search"')).toBeNull();
    expect(threadRole('PM Search')).toBeNull();
    expect(threadRole('RPM: engine speed')).toBeNull();
    expect(threadRole('pm: lowercase')).toBeNull();
  });
});
