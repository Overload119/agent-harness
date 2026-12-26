import { afterEach, expect, test } from 'bun:test';
import { rememberScope, rememberView, rememberedScope, rememberedView } from './panel-selection';

const KEY = 'agent-harness:decisions-selection';
function memoryStorage(options: { full?: boolean } = {}) {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (options.full) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      values.set(key, value);
    },
  };
}
const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
function setWindowStorage(value: unknown) {
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value });
}
/** A window whose stored selection is already `stored`, as a build before this one would have left it. */
function windowStoredAs(stored: unknown) {
  const session = memoryStorage();
  session.values.set(KEY, JSON.stringify(stored));
  setWindowStorage({ sessionStorage: session, localStorage: memoryStorage() });
  return session;
}
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'window', original);
  else Reflect.deleteProperty(globalThis, 'window');
});

test('a thread with no stored scope opens on its own project, and each thread keeps the scope it chose', () => {
  const session = memoryStorage();
  setWindowStorage({ sessionStorage: session, localStorage: memoryStorage() });
  expect([rememberedView(), rememberedScope('thr_a')]).toEqual(['decisions', 'project']);
  rememberView('review');
  rememberScope('thr_a', 'all');
  rememberScope('thr_a', 'all');
  rememberScope('thr_b', 'family');
  expect([rememberedView(), rememberedScope('thr_a'), rememberedScope('thr_b'), rememberedScope('thr_c')]).toEqual([
    'review',
    'all',
    'family',
    'project',
  ]);
  // A scope chosen again replaces the old one, so a thread is kept once and stays at the end of the list.
  rememberScope('thr_a', 'project');
  rememberScope('thr_b', 'project');
  expect(JSON.parse(session.values.get(KEY)!)).toEqual({
    view: 'review',
    threadScopes: { thr_a: 'project', thr_b: 'project' },
    legacyFamilies: false,
  });
});

test('only the 100 threads that chose most recently are kept', () => {
  setWindowStorage({ sessionStorage: memoryStorage(), localStorage: memoryStorage() });
  for (let index = 0; index <= 100; index += 1) rememberScope(`thr_${index}`, 'all');
  expect([rememberedScope('thr_0'), rememberedScope('thr_1'), rememberedScope('thr_100')]).toEqual([
    'project',
    'all',
    'all',
  ]);
});

test('a selection stored by the build before this one still reads the same: All stays All, and the rest stay on the PM tree', () => {
  // That build wrote only the threads that chose All; every other thread opened on the PM tree.
  const session = windowStoredAs({ view: 'review', threadsShowingAll: ['thr_a'] });
  expect([rememberedView(), rememberedScope('thr_a'), rememberedScope('thr_b')]).toEqual(['review', 'all', 'family']);
  // Choosing another thread leaves those threads where they were, and the new choice holds from the next mount.
  rememberScope('thr_b', 'all');
  expect([rememberedView(), rememberedScope('thr_a'), rememberedScope('thr_b'), rememberedScope('thr_c')]).toEqual([
    'review',
    'all',
    'all',
    'family',
  ]);
  // A view change alone keeps the same reading.
  rememberView('decisions');
  expect([rememberedView(), rememberedScope('thr_a'), rememberedScope('thr_c')]).toEqual([
    'decisions',
    'all',
    'family',
  ]);
  expect(JSON.parse(session.values.get(KEY)!).legacyFamilies).toBe(true);
});

test("a stored value that is not a selection, and a browser that cannot store one, give Decisions and this thread's project", () => {
  for (const stored of [
    'not json',
    JSON.stringify({ view: 'removed-view', threadsShowingAll: 'thr_a' }),
    JSON.stringify(['review']),
    'null',
    // A scope this build does not have is dropped instead of read as one it does.
    JSON.stringify({ view: 'decisions', threadScopes: { thr_a: 'team' }, legacyFamilies: false }),
  ]) {
    const session = memoryStorage();
    session.values.set(KEY, stored);
    setWindowStorage({ sessionStorage: session, localStorage: memoryStorage() });
    expect([rememberedView(), rememberedScope('thr_a')]).toEqual(['decisions', 'project']);
  }
  setWindowStorage({ sessionStorage: memoryStorage({ full: true }), localStorage: memoryStorage() });
  rememberView('org');
  rememberScope('thr_a', 'all');
  expect([rememberedView(), rememberedScope('thr_a')]).toEqual(['decisions', 'project']);
  setWindowStorage({});
  rememberView('org');
  expect(rememberedView()).toBe('decisions');
});
