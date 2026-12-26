import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { defaultSources, type SetupInput, type SetupState } from './contract';

test('Goals is a navigation page with no per-thread tab; brief sources are reviewed before they are applied', async () => {
  const window = new Window();
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    MutationObserver: window.MutationObserver,
    Event: window.Event,
    getComputedStyle: window.getComputedStyle.bind(window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const before = Object.fromEntries(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const previous = process.env.RTL_SKIP_AUTO_CLEANUP;
  process.env.RTL_SKIP_AUTO_CLEANUP = 'true';
  const { act, render, fireEvent, cleanup } = await import('@testing-library/react');
  const { SetupForm } = await import('./setup-view');
  const { loadPluginApp } = await import('@get-bb/plugin-sdk/testing/app');
  if (previous === undefined) delete process.env.RTL_SKIP_AUTO_CLEANUP;
  else process.env.RTL_SKIP_AUTO_CLEANUP = previous;
  try {
    const registrations = await loadPluginApp(() => import('../../app'));
    expect(registrations.navPanels.map((panel) => [panel.id, panel.title, panel.path])).toEqual([
      ['goals', 'Goals', 'goals'],
    ]);
    expect(registrations.tabs.some((tab) => tab.id === 'goals')).toBe(false);
    expect(registrations.settingsSections.find((item) => item.id === 'setup')?.title).toBe('Brief sources');

    let state: SetupState = { revision: 2, sources: defaultSources() };
    const applied: SetupInput[] = [];
    let finishApply: (() => void) | undefined;
    const api = {
      read: async () => state,
      projects: async () => [{ id: 'proj_a', label: 'Project A' }],
      preview: async (input: SetupInput) => ({ summary: ['BB projects: Project A.'], sources: input.sources }),
      apply: (input: SetupInput) =>
        new Promise<SetupState>((resolve) => {
          finishApply = () => {
            applied.push(input);
            state = { revision: 3, sources: input.sources };
            resolve(state);
          };
        }),
    };
    const view = render(<SetupForm api={api} />);
    await act(async () => {});
    expect(view.container.textContent).toContain('Briefs run only on request');
    expect(view.getByRole('group', { name: 'BB projects' })).toBeTruthy();
    expect(view.getByRole('group', { name: 'Integrations' })).toBeTruthy();
    expect(view.getByText('0 of 1 selected')).toBeTruthy();
    expect(view.container.textContent).not.toMatch(/timezone|cron|Goals thread/i);
    fireEvent.click(view.getByLabelText('Project A'));
    expect(view.getByText('1 of 1 selected')).toBeTruthy();
    const codeHost = view.getByRole('checkbox', { name: 'Code host' });
    const slack = view.getByRole('checkbox', { name: 'Slack' });
    fireEvent.click(codeHost);
    fireEvent.click(slack);
    fireEvent.change(view.getByRole('combobox', { name: 'Provider' }), { target: { value: 'gitlab' } });
    expect((view.getByLabelText('Host') as HTMLInputElement).value).toBe('gitlab.com');
    fireEvent.change(view.getByLabelText(/Repositories/), { target: { value: 'team/app' } });
    fireEvent.change(view.getByLabelText('Slack workspace name or ID'), { target: { value: 'Example' } });
    await act(async () => {
      fireEvent.click(view.getByText('Review sources'));
    });
    expect(view.getByRole('button', { name: 'Apply sources' })).toBeTruthy();
    fireEvent.change(view.getByLabelText(/Channels/), { target: { value: 'updates' } });
    expect(view.queryByText('Apply sources')).toBeNull();
    fireEvent.click(codeHost);
    fireEvent.click(slack);
    expect(view.queryByLabelText(/Repositories/)).toBeNull();
    expect(view.queryByLabelText(/Channels/)).toBeNull();
    await act(async () => {
      fireEvent.click(view.getByText('Review sources'));
    });
    expect(view.getByText('BB projects: Project A.')).toBeTruthy();
    expect(applied).toEqual([]);
    // A second click while the first apply runs is ignored.
    await act(async () => {
      fireEvent.click(view.getByText('Apply sources'));
      fireEvent.click(view.getByText('Apply sources'));
    });
    await act(async () => {
      finishApply!();
    });
    expect(applied).toEqual([{ expectedRevision: 2, sources: { ...defaultSources(), bbProjectIds: ['proj_a'] } }]);
    expect(view.getByRole('status').textContent).toBe('Brief sources saved.');
    cleanup();
  } finally {
    for (const [key, descriptor] of Object.entries(before)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
    window.close();
  }
});
