import { expect, test } from 'bun:test';
import { outsideScope, scopedThreads, showsItem, type ScopeTarget } from './scope';

const threads = [
  { id: 'chief', projectId: 'project_a' },
  { id: 'search', projectId: 'project_a' },
  { id: 'coder', projectId: 'project_a' },
  { id: 'feed', projectId: 'project_b' },
  { id: 'writer', projectId: 'project_b' },
];
const target: ScopeTarget = { projectId: 'project_a', familyIds: new Set(['search', 'coder']) };

test('each scope shows its own items, and the PM tree is the set it always was', () => {
  const shown = (scope: Parameters<typeof showsItem>[0]) => (id: string, projectId: string | null) =>
    showsItem(scope, target, id, projectId);
  // The open thread's project: every thread of it, in its PM family or not.
  expect(['chief', 'search', 'coder'].filter((id) => shown('project')(id, 'project_a'))).toEqual([
    'chief',
    'search',
    'coder',
  ]);
  expect(shown('project')('feed', 'project_b')).toBe(false);
  // The PM tree: what it showed before this change.
  expect(['chief', 'search', 'coder'].filter((id) => shown('family')(id, 'project_a'))).toEqual(['search', 'coder']);
  expect(['feed', 'writer'].filter((id) => shown('family')(id, 'project_b'))).toEqual([]);
  // All: every thread, whichever project it is in.
  expect(threads.filter((thread) => shown('all')(thread.id, thread.projectId))).toHaveLength(threads.length);
  // An item whose project cannot be read is in the PM tree when its thread is, and in no project.
  expect([shown('project')('coder', null), shown('family')('coder', null), shown('all')('coder', null)]).toEqual([
    false,
    true,
    true,
  ]);
  // With no project to measure against, the project scope shows nothing: the panel falls back before this point.
  expect(showsItem('project', { ...target, projectId: null }, 'coder', 'project_a')).toBe(false);
});

test('the hierarchy draws the scope it is given, and every thread instead of a chart without the open thread', () => {
  expect(scopedThreads('project', target, threads, 'coder').map((thread) => thread.id)).toEqual([
    'chief',
    'search',
    'coder',
  ]);
  expect(scopedThreads('family', target, threads, 'coder').map((thread) => thread.id)).toEqual(['search', 'coder']);
  expect(scopedThreads('all', target, threads, 'feed')).toHaveLength(threads.length);
  // The reader is on a thread this scope leaves out, so the chart shows where the reader is instead of nothing.
  expect(scopedThreads('project', { ...target, projectId: 'project_c' }, threads, 'coder')).toHaveLength(
    threads.length,
  );
  expect(scopedThreads('family', target, threads, 'feed')).toHaveLength(threads.length);
});

test('the chart knows when it fell back, so it can say so in one line', () => {
  // Inside the scope: nothing to explain.
  expect([outsideScope('project', target, threads, 'coder'), outsideScope('family', target, threads, 'coder')]).toEqual(
    [false, false],
  );
  // The reader is in another project, in another family, or on a thread no list holds.
  expect([
    outsideScope('project', { ...target, projectId: 'project_c' }, threads, 'coder'),
    outsideScope('family', target, threads, 'feed'),
    outsideScope('family', target, threads, 'gone'),
  ]).toEqual([true, true, true]);
  // All holds every thread, so it never falls back and never needs the line.
  expect(outsideScope('all', { ...target, projectId: null }, threads, 'gone')).toBe(false);
  // A project the panel could not read is not the project of any thread, so the fallback is the PM tree's, not a lie.
  expect(outsideScope('project', { ...target, projectId: null }, threads, 'coder')).toBe(true);
});
