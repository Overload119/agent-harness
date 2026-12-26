/**
 * The page `scripts/preview.ts` serves. It is not part of the plugin: the server compiles it for the browser at start.
 *
 * It does what the component tests do, but with a real transport:
 * 1. install the SDK's test runtime (`installTestPluginRuntime`), then fill the runtime slots BB would fill
 *    (`jsxRuntime`, `sonner`, the three Radix packages), from the same packages the checkout depends on;
 * 2. load the built `dist/app.js` as BB loads it, and take its Decisions tab registration with `loadPluginApp`;
 * 3. mount that tab with `renderSlot`, its rpc map forwarding every method over HTTP to the fake host;
 * 4. take server invalidations from the WebSocket and hand them to the mounted slot, which is what a tagged refetch
 *    in BB does.
 *
 * Nothing here mocks the plugin: the handlers, the contract and the components are the plugin's own.
 */
import { createRoot } from 'react-dom/client';
import * as jsxRuntime from 'react/jsx-runtime';
import { Toaster, toast, useSonner } from 'sonner';
import * as radixDialog from '@radix-ui/react-dialog';
import * as radixDropdownMenu from '@radix-ui/react-dropdown-menu';
import * as radixTooltip from '@radix-ui/react-tooltip';
import { installTestPluginRuntime, loadPluginApp, renderSlot } from '@get-bb/plugin-sdk/testing/app';
import { createElement } from 'react';
import { decisionsContract } from '../plugin/decisions/contract';

/** The thread the panel is mounted for, in the fake host the server seeds. */
const THREAD_ID = 'thr_preview_coder';

type Runtime = Record<string, unknown>;
type Slot = ReturnType<typeof renderSlot>;

/** Import a served URL at run time; the built plugin bundle is not part of this bundle. */
const loadBundle = (url: string): Promise<{ default: unknown }> =>
  (new Function('url', 'return import(url)') as (url: string) => Promise<{ default: unknown }>)(url);

async function rpc(method: string, input: unknown): Promise<unknown> {
  const response = await fetch(`/rpc/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input ?? null),
  });
  const body = (await response.json()) as { result?: unknown; error?: string };
  if (!response.ok) throw new Error(body.error ?? `rpc ${method} failed`);
  return body.result;
}

async function main() {
  installTestPluginRuntime();
  const runtime = (globalThis as Runtime).__bbPluginRuntime as Runtime;
  // What BB supplies to every plugin bundle. The tests never need these because they import the source directly.
  runtime.jsxRuntime = jsxRuntime;
  runtime.sonner = { Toaster, toast, useSonner };
  runtime.radixTooltip = radixTooltip;
  runtime.radixDialog = radixDialog;
  runtime.radixDropdownMenu = radixDropdownMenu;

  const app = await loadPluginApp(() => loadBundle('/app.js'));
  const tab = app.tabs.find((registration) => registration.id === 'decisions');
  if (!tab) throw new Error('the built app has no Decisions tab');

  const threads = (await (await fetch('/host/threads')).json()) as never;
  const seed = (await (await fetch('/host/seed')).json()) as { threadId: string; decisionId: string };
  const rpcHandlers = Object.fromEntries(
    Object.keys(decisionsContract).map((method) => [method, (input: unknown) => rpc(method, input)]),
  ) as never;

  const slot: Slot = renderSlot(tab, { threadId: THREAD_ID, environment: null } as never, {
    experimental_rpcContract: decisionsContract,
    rpc: rpcHandlers,
    sidebarThreads: { status: 'ready', threads },
    pluginId: 'agent-harness',
    context: { threadId: THREAD_ID, projectId: 'proj_preview' },
    // Open on the seeded review, as a sidebar click would, so the first screen is the thing to try.
    experimental_fixedTabTarget: { tabId: 'decisions', target: { decisionId: seed.decisionId } },
  });

  // The toast surface BB mounts; the plugin's own toasts arrive through the runtime's sonner.
  const toastRoot = document.createElement('div');
  toastRoot.id = 'preview-toasts';
  document.body.append(toastRoot);
  createRoot(toastRoot).render(createElement(Toaster, { position: 'bottom-right', theme: 'dark' }));

  // Server invalidations, as BB pushes them. The slot refetches the queries whose tags match.
  const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/events`);
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data)) as { type?: string; tags?: string[] | null };
    if (message.type !== 'invalidate') return;
    void slot.behavior.experimental_invalidateRpc(message.tags ?? null);
  });
}

main().catch((cause) => {
  console.error(cause);
  const failure = document.createElement('pre');
  failure.style.cssText = 'padding:20px;color:#ef4444;white-space:pre-wrap;font:12px/1.5 ui-monospace,monospace';
  failure.textContent = `The preview page did not start.\n\n${cause instanceof Error ? (cause.stack ?? cause.message) : String(cause)}`;
  document.body.append(failure);
});
