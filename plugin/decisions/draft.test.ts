import { afterEach, expect, test } from 'bun:test';
import { readStored, readStoredText, removeStored, storedKeys, writeStored } from '../browser-store';
import { clearDecisionDraft, pruneDecisionDrafts, readDecisionDraft, saveDecisionDraft } from './draft';

/** A browser storage held in memory. `full` makes every write fail the way a full or disabled storage does. */
function memoryStorage(options: { full?: boolean } = {}) {
  const values = new Map<string, string>();
  return {
    values,
    options,
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (options.full) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
}
const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
function setWindowStorage(value: unknown) {
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value });
}
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'window', original);
  else Reflect.deleteProperty(globalThis, 'window');
});
const KEY = 'agent-harness:decision-draft:';

test('a draft is stored per decision, read back whole, and removed when it is empty or cleared', () => {
  const local = memoryStorage();
  setWindowStorage({ localStorage: local, sessionStorage: memoryStorage() });
  expect(readDecisionDraft('dec_a')).toBeNull();
  const long = `START ${'x'.repeat(262_144)} END`;
  expect(saveDecisionDraft('dec_a', { text: long, option: 'A/B test first', images: 2, lostImages: 0 })).toBe(true);
  expect(saveDecisionDraft('dec_b', { text: '', option: 'Ship now', images: 0, lostImages: 0 })).toBe(true);
  expect(readDecisionDraft('dec_a')).toEqual({ text: long, option: 'A/B test first', images: 2, lostImages: 0 });
  expect(readDecisionDraft('dec_b')).toEqual({ text: '', option: 'Ship now', images: 0, lostImages: 0 });
  expect([...local.values.keys()].sort()).toEqual([`${KEY}dec_a`, `${KEY}dec_b`]);
  // Nothing typed, nothing picked, no images: the entry goes away, so emptied boxes leave nothing behind.
  expect(saveDecisionDraft('dec_b', { text: '', option: null, images: 0, lostImages: 0 })).toBe(true);
  clearDecisionDraft('dec_a');
  expect(local.values.size).toBe(0);
});

test('pruning removes the drafts of items that are not open any more and leaves every other stored value alone', () => {
  const local = memoryStorage();
  setWindowStorage({ localStorage: local, sessionStorage: memoryStorage() });
  for (const id of ['dec_open', 'dec_answered', 'dec_withdrawn'])
    saveDecisionDraft(id, { text: `text for ${id}`, option: null, images: 0, lostImages: 0 });
  local.setItem('agent-harness:threads-below-open', 'true');
  local.setItem('another-plugin:decision-draft:dec_answered', 'keep');
  pruneDecisionDrafts(new Set(['dec_open', 'dec_new']));
  expect([...local.values.keys()].sort()).toEqual([
    `${KEY}dec_open`,
    'agent-harness:threads-below-open',
    'another-plugin:decision-draft:dec_answered',
  ]);
  expect(readDecisionDraft('dec_open')?.text).toBe('text for dec_open');
});

test('a stored value that is not a draft is read as far as it is valid, and never throws', () => {
  const local = memoryStorage();
  setWindowStorage({ localStorage: local, sessionStorage: memoryStorage() });
  local.setItem(`${KEY}dec_text`, 'not json');
  local.setItem(`${KEY}dec_shape`, JSON.stringify({ text: 7, option: ['x'], images: -3, lostImages: 'many' }));
  local.setItem(`${KEY}dec_null`, 'null');
  expect(readDecisionDraft('dec_text')).toBeNull();
  expect(readDecisionDraft('dec_null')).toBeNull();
  expect(readDecisionDraft('dec_shape')).toEqual({ text: '', option: null, images: 0, lostImages: 0 });
});

test('a storage that is full, throws on access, or is absent reports a failed save and changes nothing else', () => {
  // Full: reads still work, writes report false.
  const full = memoryStorage({ full: true });
  setWindowStorage({ localStorage: full, sessionStorage: memoryStorage() });
  expect(saveDecisionDraft('dec_a', { text: 'typed', option: null, images: 0, lostImages: 0 })).toBe(false);
  expect(readDecisionDraft('dec_a')).toBeNull();
  // Switched off: the browser throws when the storage is touched at all.
  setWindowStorage({
    get localStorage(): Storage {
      throw new DOMException('Access is denied.', 'SecurityError');
    },
    get sessionStorage(): Storage {
      throw new DOMException('Access is denied.', 'SecurityError');
    },
  });
  expect(saveDecisionDraft('dec_a', { text: 'typed', option: null, images: 0, lostImages: 0 })).toBe(false);
  expect(readDecisionDraft('dec_a')).toBeNull();
  expect(() => {
    clearDecisionDraft('dec_a');
    pruneDecisionDrafts(new Set());
  }).not.toThrow();
  // No window at all, as on a server.
  Reflect.deleteProperty(globalThis, 'window');
  expect(writeStored('session', 'k', [1])).toBe(false);
  expect(readStored('session', 'k', 'fallback')).toBe('fallback');
  expect(readStoredText('local', 'k')).toBeNull();
  expect(storedKeys('local', '')).toEqual([]);
  expect(() => removeStored('local', 'k')).not.toThrow();
});

test('session and local values are kept apart', () => {
  const local = memoryStorage(),
    session = memoryStorage();
  setWindowStorage({ localStorage: local, sessionStorage: session });
  expect(writeStored('session', 'agent-harness:side-chat-drafts:thr_1', [{ key: 'side-draft-1' }])).toBe(true);
  expect(readStored('session', 'agent-harness:side-chat-drafts:thr_1', [])).toEqual([{ key: 'side-draft-1' }]);
  expect(readStored('local', 'agent-harness:side-chat-drafts:thr_1', [])).toEqual([]);
  expect(readStoredText('session', 'agent-harness:side-chat-drafts:thr_1')).toBe('[{"key":"side-draft-1"}]');
});
