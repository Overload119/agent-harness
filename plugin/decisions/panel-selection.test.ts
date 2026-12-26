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
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'window', original);
  else Reflect.deleteProperty(globalThis, 'window');
});

test('the view is one value for the window, and All is remembered for each thread that chose it', () => {
  const session = memoryStorage();
  setWindowStorage({ sessionStorage: session, localStorage: memoryStorage() });
  expect([rememberedView(), rememberedScope('thr_a')]).toEqual(['decisions', 'family']);
  rememberView('review');
  rememberScope('thr_a', 'all');
  rememberScope('thr_a', 'all');
  expect([rememberedView(), rememberedScope('thr_a'), rememberedScope('thr_b')]).toEqual(['review', 'all', 'family']);
  rememberScope('thr_a', 'family');
  expect(JSON.parse(session.values.get(KEY)!)).toEqual({ view: 'review', threadsShowingAll: [] });
});

test('only the 100 threads that chose All most recently are kept', () => {
  setWindowStorage({ sessionStorage: memoryStorage(), localStorage: memoryStorage() });
  for (let index = 0; index <= 100; index += 1) rememberScope(`thr_${index}`, 'all');
  expect([rememberedScope('thr_0'), rememberedScope('thr_1'), rememberedScope('thr_100')]).toEqual([
    'family',
    'all',
    'all',
  ]);
});

test("a stored value that is not a selection, and a browser that cannot store one, give Decisions and the thread's own family", () => {
  for (const stored of [
    'not json',
    JSON.stringify({ view: 'removed-view', threadsShowingAll: 'thr_a' }),
    JSON.stringify(['review']),
    'null',
  ]) {
    const session = memoryStorage();
    session.values.set(KEY, stored);
    setWindowStorage({ sessionStorage: session, localStorage: memoryStorage() });
    expect([rememberedView(), rememberedScope('thr_a')]).toEqual(['decisions', 'family']);
  }
  setWindowStorage({ sessionStorage: memoryStorage({ full: true }), localStorage: memoryStorage() });
  rememberView('org');
  rememberScope('thr_a', 'all');
  expect([rememberedView(), rememberedScope('thr_a')]).toEqual(['decisions', 'family']);
  setWindowStorage({});
  rememberView('org');
  expect(rememberedView()).toBe('decisions');
});
