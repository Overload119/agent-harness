import { afterAll, afterEach, beforeAll, expect, jest, test } from 'bun:test';
import { Window } from 'happy-dom';
import type * as Rtl from '@testing-library/react';
import type * as Editor from './editor';
type GoalsApi = Editor.GoalsApi;
import { MAX_GOALS_LENGTH, type Goal, type Snapshot } from './contract';

// A DOM for these tests only: installed before Testing Library loads, and removed afterwards.
const window = new Window({ url: 'https://bb.test/' });
const DOM_GLOBALS = {
  window,
  document: window.document,
  navigator: window.navigator,
  HTMLElement: window.HTMLElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement,
  HTMLInputElement: window.HTMLInputElement,
  Element: window.Element,
  Node: window.Node,
  NodeFilter: window.NodeFilter,
  EventTarget: window.EventTarget,
  Document: window.Document,
  Text: window.Text,
  DocumentFragment: window.DocumentFragment,
  MutationObserver: window.MutationObserver,
  ResizeObserver: window.ResizeObserver,
  Event: window.Event,
  KeyboardEvent: window.KeyboardEvent,
  MouseEvent: window.MouseEvent,
  PointerEvent: window.PointerEvent,
  FocusEvent: window.FocusEvent,
  InputEvent: window.InputEvent,
  CustomEvent: window.CustomEvent,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  sessionStorage: window.sessionStorage,
  localStorage: window.localStorage,
  DOMRect: window.DOMRect,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const saved = Object.fromEntries(
  Object.keys(DOM_GLOBALS).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
);
let act!: typeof Rtl.act,
  cleanup!: typeof Rtl.cleanup,
  fireEvent!: typeof Rtl.fireEvent,
  render!: typeof Rtl.render,
  screen!: typeof Rtl.screen,
  waitFor!: typeof Rtl.waitFor,
  within!: typeof Rtl.within;
// Loaded after the DOM is installed: Radix picks its layout effect hook when its module loads.
let GoalsPanel!: typeof Editor.GoalsPanel, pmTree!: typeof Editor.pmTree;
beforeAll(async () => {
  for (const [key, value] of Object.entries(DOM_GLOBALS))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const previous = process.env.RTL_SKIP_AUTO_CLEANUP;
  process.env.RTL_SKIP_AUTO_CLEANUP = 'true';
  ({ act, cleanup, fireEvent, render, waitFor, within } = await import('@testing-library/react'));
  // Testing Library's own `screen` is bound to the document that existed when it first loaded, which can be another test file's.
  screen = within(window.document.body as unknown as HTMLElement) as unknown as typeof Rtl.screen;
  ({ GoalsPanel, pmTree } = await import('./editor'));
  if (previous === undefined) delete process.env.RTL_SKIP_AUTO_CLEANUP;
  else process.env.RTL_SKIP_AUTO_CLEANUP = previous;
});
afterAll(() => {
  for (const [key, descriptor] of Object.entries(saved)) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
  }
  window.close();
});
afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});
const goal = (id: string, owner: string | null, text: string, extra: Partial<Goal> = {}): Goal => ({
  id,
  owner,
  text,
  details: '',
  lower: false,
  status: 'none',
  note: null,
  statusAt: null,
  ...extra,
});
const PMS = [
  { id: 'lead', title: 'PM Lead: Search', parentThreadId: 'chief' },
  { id: 'pm', title: 'PM: Onboarding', parentThreadId: 'lead' },
  { id: 'harness', title: 'PM: Harness', parentThreadId: 'chief' },
  { id: 'demo', title: 'PM: Deploy', parentThreadId: 'chief' },
];
const initial: Snapshot = {
  pms: PMS,
  lists: [
    {
      owner: null,
      revision: 3,
      updatedAt: null,
      goals: [goal('g1', null, 'Follow up onboarding', { details: '  - Get feedback from a reviewer' })],
    },
    {
      owner: 'pm',
      revision: 1,
      updatedAt: null,
      goals: [
        goal('g2', 'pm', 'Impact statement', { status: 'at-risk', note: 'Waiting on review' }),
        goal('g3', 'pm', 'Guardrails review', { lower: true }),
      ],
    },
  ],
};
const UNOWNED_TEXT = '- Follow up onboarding\n  - Get feedback from a reviewer';
const PM_TEXT = '- Impact statement\n\nLower Priority\n- Guardrails review';
/** The Unowned list as another window or a thread's `--goal` save leaves it. */
const savedElsewhere: Snapshot = {
  ...initial,
  lists: [
    {
      ...initial.lists[0]!,
      revision: 4,
      goals: [goal('g1', null, 'Follow up onboarding'), goal('g9', null, 'Other window')],
    },
    initial.lists[1]!,
  ],
};

function api(overrides: Partial<GoalsApi> = {}): GoalsApi {
  return {
    read: jest.fn(async () => initial),
    save: jest.fn(async () => initial),
    assign: jest.fn(async () => initial),
    ...overrides,
  };
}
async function mounted(goalsApi: GoalsApi, props: Partial<Parameters<typeof GoalsPanel>[0]> = {}) {
  const view = render(<GoalsPanel api={goalsApi} {...props} />);
  await screen.findByRole('navigation', { name: 'Goal lists' });
  return view;
}
const rail = () => within(screen.getByRole('navigation', { name: 'Goal lists' }));
const open = (name: RegExp) => fireEvent.click(rail().getByRole('button', { name }));
const editor = (owner: string) => screen.getByLabelText(`Goals of ${owner}`) as HTMLTextAreaElement;
const type = (field: HTMLTextAreaElement, value: string) => fireEvent.change(field, { target: { value } });
const button = (name: string) => screen.queryByRole('button', { name });
async function chooseOwner(control: RegExp, owner: string) {
  fireEvent.keyDown(screen.getByRole('button', { name: control }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitemradio', { name: owner }));
}

test('the PM tree nests a PM under its lead and sorts each level by title, so leads come first', () => {
  expect(pmTree(PMS).map((node) => [node.pm.id, node.depth])).toEqual([
    ['lead', 0],
    ['pm', 1],
    ['demo', 0],
    ['harness', 0],
  ]);
});

test("All goals groups by owner and shows the PM's status and note", async () => {
  await mounted(api());
  expect(screen.getByText('3 goals · 1 of 4 PMs have goals · 1 unowned')).toBeTruthy();
  expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual([
    'Unowned',
    'PM Lead: Search',
    'PM: Onboarding',
  ]);
  expect(screen.getByText('No goals of its own')).toBeTruthy();
  expect(screen.getByText('At risk')).toBeTruthy();
  expect(screen.getByText('Waiting on review')).toBeTruthy();
  expect(screen.getByText('- Get feedback from a reviewer')).toBeTruthy();
});

test('PMs with no goals sit behind a disclosure that opens and closes', async () => {
  await mounted(api());
  const toggle = rail().getByRole('button', { name: 'No goals (2)' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(rail().queryByText('PM: Harness')).toBeNull();
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(rail().getByText('PM: Harness')).toBeTruthy();
  fireEvent.click(toggle);
  expect(rail().queryByText('PM: Harness')).toBeNull();
});

test('a closed disclosure still shows the list that is open and a list with unsaved text', async () => {
  await mounted(api());
  const toggle = rail().getByRole('button', { name: 'No goals (2)' });
  fireEvent.click(toggle);
  open(/PM: Harness/);
  type(editor('PM: Harness'), '- A goal for the harness');
  open(/PM: Deploy/);
  fireEvent.click(toggle);
  expect(
    rail()
      .getByRole('button', { name: /PM: Deploy/ })
      .getAttribute('aria-current'),
  ).toBe('true');
  expect(
    within(rail().getByRole('button', { name: /PM: Harness/ })).getByRole('img', { name: 'unsaved changes' }),
  ).toBeTruthy();
  open(/All goals/);
  expect(rail().queryByText('PM: Deploy')).toBeNull();
  expect(rail().getByText('PM: Harness')).toBeTruthy();
});

test("a group heading in All goals opens that owner's editor", async () => {
  await mounted(api());
  fireEvent.click(screen.getByRole('button', { name: 'PM: Onboarding' }));
  expect(editor('PM: Onboarding').value).toBe(PM_TEXT);
  expect(
    rail()
      .getByRole('button', { name: /PM: Onboarding/ })
      .getAttribute('aria-current'),
  ).toBe('true');
});

test('the owner control moves a goal and confirms with a toast', async () => {
  const moved: Snapshot = {
    ...initial,
    lists: [
      { ...initial.lists[0]!, goals: [] },
      { ...initial.lists[1]!, goals: [...initial.lists[1]!.goals, goal('g1', 'harness', 'Follow up onboarding')] },
    ],
  };
  const goals = api({ assign: jest.fn(async () => moved) });
  await mounted(goals);
  await chooseOwner(/^Assign Follow up onboarding/, 'PM: Harness');
  await waitFor(() => expect(goals.assign).toHaveBeenCalledWith('g1', 'harness'));
  expect((await screen.findByRole('status')).textContent).toBe('Moved to PM: Harness.');
  await chooseOwner(/^Move Impact statement/, 'Unowned');
  await waitFor(() => expect(goals.assign).toHaveBeenCalledWith('g2', null));
});

test('choosing the owner a goal already has moves nothing', async () => {
  const goals = api();
  await mounted(goals);
  await chooseOwner(/^Move Impact statement/, 'PM: Onboarding');
  expect(goals.assign).not.toHaveBeenCalled();
});

test("an owner's list is an editor that is open at once, with no Edit, Add goals or Cancel button", async () => {
  await mounted(api());
  open(/PM: Onboarding/);
  expect(editor('PM: Onboarding').value).toBe(PM_TEXT);
  open(/No goals/);
  open(/PM: Harness/);
  expect(editor('PM: Harness').value).toBe('');
  expect(editor('PM: Harness').placeholder).toContain('One goal per line');
  for (const name of ['Edit', 'Add goals', 'Cancel']) expect(button(name)).toBeNull();
});

test('Save and Discard show only while the text differs from the saved list', async () => {
  await mounted(api());
  open(/Unowned/);
  const field = editor('Unowned');
  expect(button('Save')).toBeNull();
  expect(button('Discard')).toBeNull();
  type(field, `${UNOWNED_TEXT}\n- One more`);
  expect(button('Save')).toBeTruthy();
  expect(button('Discard')).toBeTruthy();
  type(field, UNOWNED_TEXT);
  expect(button('Save')).toBeNull();
  expect(rail().queryByRole('img', { name: 'unsaved changes' })).toBeNull();
});

test("an owner's view lists each saved goal with the PM's status and note and the control that moves it", async () => {
  await mounted(api());
  open(/PM: Onboarding/);
  const saved = within(screen.getByRole('heading', { name: 'Status and owner' }).parentElement!);
  expect(saved.getByText('At risk')).toBeTruthy();
  expect(saved.getByText('Waiting on review')).toBeTruthy();
  expect(saved.getByText('Lower')).toBeTruthy();
  expect(saved.getByRole('button', { name: /^Move Impact statement/ })).toBeTruthy();
  expect(saved.getByRole('button', { name: /^Move Guardrails review/ })).toBeTruthy();
  open(/No goals/);
  open(/PM: Harness/);
  expect(screen.queryByRole('heading', { name: 'Status and owner' })).toBeNull();
});

for (const { how, act: save } of [
  { how: 'the Save button', act: () => fireEvent.click(button('Save')!) },
  {
    how: 'Cmd+Enter',
    act: () => expect(fireEvent.keyDown(editor('PM: Onboarding'), { key: 'Enter', metaKey: true })).toBe(false),
  },
])
  test(`${how} saves one owner's text with its revision and leaves the editor open on the saved list`, async () => {
    const saved: Snapshot = {
      ...initial,
      lists: [
        initial.lists[0]!,
        { ...initial.lists[1]!, revision: 2, goals: [goal('g2', 'pm', 'Impact statement, rolled out')] },
      ],
    };
    const goals = api({ save: jest.fn(async () => saved) });
    await mounted(goals);
    open(/PM: Onboarding/);
    type(editor('PM: Onboarding'), '* Impact statement, rolled out');
    save();
    await waitFor(() => expect(goals.save).toHaveBeenCalledWith('pm', '* Impact statement, rolled out', 1));
    expect((await screen.findByRole('status')).textContent).toBe('Saved PM: Onboarding. No other list changed.');
    expect(editor('PM: Onboarding').value).toBe('- Impact statement, rolled out');
    expect(button('Save')).toBeNull();
  });

test('text typed while a save runs stays a draft on the list that was just saved', async () => {
  const saved: Snapshot = {
    ...initial,
    lists: [{ ...initial.lists[0]!, revision: 4, goals: [goal('g1', null, 'First')] }, initial.lists[1]!],
  };
  let finish!: (value: Snapshot) => void;
  const goals = api({
    save: jest.fn(
      () =>
        new Promise<Snapshot>((resolve) => {
          finish = resolve;
        }),
    ),
  });
  await mounted(goals);
  open(/Unowned/);
  type(editor('Unowned'), '- First');
  fireEvent.click(button('Save')!);
  type(editor('Unowned'), '- First\n- Second');
  await act(async () => {
    finish(saved);
  });
  expect(editor('Unowned').value).toBe('- First\n- Second');
  fireEvent.click(button('Save')!);
  await waitFor(() => expect(goals.save).toHaveBeenLastCalledWith(null, '- First\n- Second', 4));
});

for (const { text, start, end, shift, expected, selection } of [
  { text: 'One\nTwo', start: 5, end: 5, shift: false, expected: 'One\n  Two', selection: [7, 7] },
  { text: '  One\n Two\nThree', start: 1, end: 16, shift: true, expected: 'One\nTwo\nThree', selection: [0, 13] },
])
  test(`Tab indents and keeps the selection: ${JSON.stringify(text)} / ${shift}`, async () => {
    await mounted(api());
    open(/Unowned/);
    const field = editor('Unowned');
    type(field, text);
    field.setSelectionRange(start, end, 'backward');
    expect(fireEvent.keyDown(field, { key: 'Tab', shiftKey: shift })).toBe(false);
    expect(field.value).toBe(expected);
    expect([field.selectionStart, field.selectionEnd]).toEqual(selection);
    for (const modifiers of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }])
      expect(fireEvent.keyDown(field, { key: 'Tab', ...modifiers })).toBe(true);
    type(field, 'a'.repeat(MAX_GOALS_LENGTH));
    field.setSelectionRange(0, 0);
    fireEvent.keyDown(field, { key: 'Tab' });
    expect(field.value).toHaveLength(MAX_GOALS_LENGTH);
  });

test('Escape lets the next Tab or Shift+Tab leave the editor, and any other key makes Tab indent again', async () => {
  await mounted(api());
  open(/Unowned/);
  const field = editor('Unowned');
  fireEvent.focus(field);
  expect(screen.getByText('Tab indents. Esc, then Tab, leaves the editor.')).toBeTruthy();
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(screen.getByText('Tab now leaves the editor.')).toBeTruthy();
  expect(fireEvent.keyDown(field, { key: 'Tab' })).toBe(true);
  fireEvent.keyDown(field, { key: 'Shift' });
  expect(fireEvent.keyDown(field, { key: 'Tab', shiftKey: true })).toBe(true);
  expect(field.value).toBe(UNOWNED_TEXT);
  fireEvent.keyDown(field, { key: 'a' });
  field.setSelectionRange(0, 0);
  expect(fireEvent.keyDown(field, { key: 'Tab' })).toBe(false);
  expect(field.value).toBe('  - Follow up onboarding\n  - Get feedback from a reviewer');
});

test('a keyboard press on a rail item keeps the focus in the rail; a pointer click moves it into the editor', async () => {
  await mounted(api());
  const item = rail().getByRole('button', { name: /Unowned/ });
  item.focus();
  fireEvent.click(item, { detail: 0 });
  expect(document.activeElement).toBe(item);
  fireEvent.click(rail().getByRole('button', { name: /PM: Onboarding/ }), { detail: 1 });
  expect(document.activeElement).toBe(editor('PM: Onboarding'));
});

test('an unsaved draft survives a visit to another list, and the rail marks the list that has it', async () => {
  await mounted(api());
  open(/Unowned/);
  type(editor('Unowned'), '- My draft');
  open(/PM: Onboarding/);
  expect(editor('PM: Onboarding').value).toBe(PM_TEXT);
  expect(
    within(rail().getByRole('button', { name: /Unowned/ })).getByRole('img', { name: 'unsaved changes' }),
  ).toBeTruthy();
  expect(within(rail().getByRole('button', { name: /PM: Onboarding/ })).queryByRole('img')).toBeNull();
  open(/All goals/);
  expect(
    within(screen.getByRole('heading', { level: 3, name: /Unowned/ })).getByRole('img', { name: 'unsaved changes' }),
  ).toBeTruthy();
  open(/Unowned/);
  expect(editor('Unowned').value).toBe('- My draft');
  expect(button('Save')).toBeTruthy();
});

test('an unsaved draft and the open list survive the panel closing and opening again', async () => {
  const first = await mounted(api());
  open(/Unowned/);
  type(editor('Unowned'), '- My draft');
  first.unmount();
  await mounted(api());
  expect(editor('Unowned').value).toBe('- My draft');
  fireEvent.click(button('Save')!);
});

test('Discard returns to the saved list, and Undo brings the draft back', async () => {
  await mounted(api());
  open(/Unowned/);
  type(editor('Unowned'), '- My draft');
  fireEvent.click(button('Discard')!);
  expect(editor('Unowned').value).toBe(UNOWNED_TEXT);
  expect(button('Save')).toBeNull();
  fireEvent.click(within(screen.getByRole('status')).getByRole('button', { name: 'Undo' }));
  expect(editor('Unowned').value).toBe('- My draft');
});

test('unsaved text asks before the page unloads, and saved text does not', async () => {
  await mounted(api());
  open(/Unowned/);
  const leave = () => {
    const event = new window.Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(leave()).toBe(false);
  type(editor('Unowned'), '- My draft');
  expect(leave()).toBe(true);
  open(/PM: Onboarding/);
  expect(leave()).toBe(true);
});

test('a list that changes elsewhere shows its new text in an editor with no unsaved changes', async () => {
  let refresh!: () => void;
  const read = jest.fn().mockResolvedValueOnce(initial).mockResolvedValue(savedElsewhere);
  render(
    <GoalsPanel
      api={api({ read })}
      subscribe={(next) => {
        refresh = next;
        return () => {};
      }}
    />,
  );
  await screen.findByRole('navigation', { name: 'Goal lists' });
  open(/Unowned/);
  await act(async () => {
    refresh();
  });
  expect(editor('Unowned').value).toBe('- Follow up onboarding\n- Other window');
  expect(button('Save')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a list that changes elsewhere under a draft keeps the draft and offers the saved version before any save', async () => {
  let refresh!: () => void;
  const read = jest.fn().mockResolvedValueOnce(initial).mockResolvedValue(savedElsewhere);
  const goals = api({ read });
  render(
    <GoalsPanel
      api={goals}
      subscribe={(next) => {
        refresh = next;
        return () => {};
      }}
    />,
  );
  await screen.findByRole('navigation', { name: 'Goal lists' });
  open(/Unowned/);
  type(editor('Unowned'), '- My draft');
  await act(async () => {
    refresh();
  });
  expect(editor('Unowned').value).toBe('- My draft');
  expect(screen.getByRole('alert').textContent).toContain(
    'These goals changed somewhere else after you started typing. Your draft is kept.',
  );
  fireEvent.click(button('Save')!);
  await waitFor(() => expect(goals.save).toHaveBeenCalledWith(null, '- My draft', 3));
});

test('a save rejected by a newer saved list keeps the draft and offers the saved version', async () => {
  const read = jest.fn().mockResolvedValueOnce(initial).mockResolvedValue(savedElsewhere);
  const goals = api({ read, save: jest.fn().mockRejectedValue(new Error('These goals changed in another window.')) });
  await mounted(goals);
  open(/Unowned/);
  const field = editor('Unowned');
  type(field, '- My draft');
  fireEvent.click(button('Save')!);
  await screen.findByText('These goals changed in another window.');
  fireEvent.click(await screen.findByRole('button', { name: 'Reload saved goals' }));
  expect(field.value).toBe('- My draft');
  expect(screen.getByText(/- Other window/)).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(button('Save')!);
  await waitFor(() => expect(goals.save).toHaveBeenLastCalledWith(null, '- My draft', 4));
  fireEvent.click(button('Use saved version')!);
  expect(field.value).toBe('- Follow up onboarding\n- Other window');
  expect(button('Save')).toBeNull();
});

test("a PM's name above its list opens that PM's thread, in a split with Cmd; Unowned has no thread", async () => {
  const onOpenThread = jest.fn();
  await mounted(api(), { onOpenThread });
  open(/PM: Onboarding/);
  const link = within(screen.getByRole('heading', { level: 2 })).getByRole('button', { name: 'PM: Onboarding' });
  expect(link.title).toContain('Open the PM: Onboarding thread');
  fireEvent.click(link);
  expect(onOpenThread).toHaveBeenLastCalledWith('pm', false);
  fireEvent.click(link, { metaKey: true });
  expect(onOpenThread).toHaveBeenLastCalledWith('pm', true);
  open(/Unowned/);
  expect(within(screen.getByRole('heading', { level: 2 })).queryByRole('button')).toBeNull();
});

test('a remembered list whose PM thread is gone opens All goals', async () => {
  window.sessionStorage.setItem('agent-harness:goals-view', JSON.stringify('archived-pm'));
  await mounted(api());
  expect(screen.getByRole('heading', { level: 2, name: 'All goals' })).toBeTruthy();
});

test('a failed first read shows the error and retries', async () => {
  const read = jest.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(initial);
  render(<GoalsPanel api={api({ read })} />);
  await screen.findByText('Offline');
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  });
  await screen.findByRole('heading', { name: 'All goals' });
});

test('a change from elsewhere refreshes the panel', async () => {
  let refresh!: () => void;
  const renamed: Snapshot = {
    ...initial,
    lists: [{ ...initial.lists[0]!, goals: [goal('g1', null, 'Follow up onboarding, renamed')] }, initial.lists[1]!],
  };
  const read = jest.fn().mockResolvedValueOnce(initial).mockResolvedValue(renamed);
  render(
    <GoalsPanel
      api={api({ read })}
      subscribe={(next) => {
        refresh = next;
        return () => {};
      }}
    />,
  );
  await screen.findByText('Follow up onboarding');
  await act(async () => {
    refresh();
  });
  await screen.findByText('Follow up onboarding, renamed');
});
