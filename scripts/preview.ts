#!/usr/bin/env bun

/**
 * `bun run preview` — the plugin's own Decisions panel in a browser, against the fake BB host the tests use.
 *
 * What it is: the built `dist/app.js` and `dist/app.css` served to a page that installs the SDK's test runtime
 * (`installTestPluginRuntime`) and mounts the Decisions tab through `renderSlot`, exactly as the component tests do.
 * The panel's RPC is forwarded over HTTP to `createFakePluginHost`, whose registered handlers are the plugin's own
 * (`decisionHandlers`), so a click runs the real server code. Server invalidations reach the page over a WebSocket,
 * the way BB's realtime channel reaches the app, and the mounted slot then refetches what it tags.
 *
 * What it is not: BB. One tab, no window layout, no other plugin, no real thread. Its data is a temp directory that
 * the fake host creates and removes; this script never reads or writes the user's BB data directory.
 *
 * Dev tool only: it is not part of the plugin bundle, and `bun run test:all` does not run it.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { PluginSidebarThread } from '@get-bb/plugin-sdk/app';
import { defineRpcContract } from '@get-bb/plugin-sdk';
import { createFakePluginHost, makeThreadResponse } from '@get-bb/plugin-sdk/testing';
import { decisionsContract } from '../plugin/decisions/contract';
import { decisionHandlers } from '../plugin/decisions/decisions';

const checkout = path.resolve(import.meta.dir, '..');

/** The two threads the fake host knows, and the one thread the page is mounted for. */
export const PREVIEW_PROJECT = 'proj_preview';
export const PREVIEW_THREADS = {
  thr_preview_pm: { title: 'PM: Preview', parentThreadId: null },
  thr_preview_coder: { title: 'Coder: Preview', parentThreadId: 'thr_preview_pm' },
} as const;
export const PREVIEW_THREAD = 'thr_preview_coder';

/** A valid 1x1 PNG, so the seeded review's proof passes the real proof checks. */
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

export type RpcLogEntry = { method: string; at: number; ok: boolean; error?: string; ms: number };
export type LedgerEntry = {
  day: string;
  decisionId: string;
  projectId: string | null;
  points: number;
  kind: string;
  decidedAt: number;
};
export type Transcript = {
  rpc: RpcLogEntry[];
  ledger: LedgerEntry[];
  sent: { threadId: string; text: string; mode: string }[];
};

export type Preview = {
  url: string;
  /** Where the built page and the seed file live. Removed by `stop`. */
  dir: string;
  transcript(): Promise<Transcript>;
  stop(): Promise<void>;
};

/** The plugin's bundle, built by `bb plugin build`, as BB itself builds it. */
async function ensureBundles(): Promise<{ js: string; css: string }> {
  const js = path.join(checkout, 'dist', 'app.js');
  const css = path.join(checkout, 'dist', 'app.css');
  if (!(await Bun.file(js).exists()) || !(await Bun.file(css).exists())) {
    console.log('preview: dist/app.js is missing, so this builds the plugin first (bb plugin build).');
    const child = Bun.spawn(['bb', 'plugin', 'build', '.'], { cwd: checkout, stdout: 'inherit', stderr: 'inherit' });
    if ((await child.exited) !== 0) throw new Error('bb plugin build failed, so there is no bundle to preview.');
  }
  return { js: await readFile(js, 'utf8'), css: await readFile(css, 'utf8') };
}

/** The page module: the SDK's test runtime, the plugin's registration, and a thin RPC transport. */
async function buildPage(): Promise<{ dir: string; js: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'ah-preview-'));
  const result = await Bun.build({
    entrypoints: [path.join(checkout, 'scripts', 'preview-page.tsx')],
    outdir: dir,
    naming: 'preview.js',
    target: 'browser',
    format: 'esm',
    // The development build of React, because the SDK's test runtime mounts with React Testing Library, whose `act`
    // is absent from the production build. This is a dev page: readable errors matter more than a few KB.
    define: { 'process.env.NODE_ENV': '"development"' },
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    throw new Error('the preview page did not build.');
  }
  return { dir, js: await readFile(path.join(dir, 'preview.js'), 'utf8') };
}

/** What the page hands `experimental_useSidebarThreads()`, built from the fake host's own threads. */
export function sidebarThreads(): PluginSidebarThread[] {
  return Object.entries(PREVIEW_THREADS).map(([id, thread]) => ({
    id,
    projectId: PREVIEW_PROJECT,
    displayTitle: thread.title,
    title: thread.title,
    titleFallback: thread.title,
    status: 'idle',
    runtimeStatus: 'idle',
    isUnread: false,
    isHidden: false,
    isArchived: false,
    hasPendingInteraction: false,
    queuedWork: 'none',
    latestAttentionAt: Date.now(),
    updatedAt: Date.now(),
    host: { name: 'Preview machine' },
    environment: { id: 'env_preview', path: path.dirname(checkout), branchName: 'preview' },
    archivedAt: null,
    pinnedAt: null,
    sectionId: null,
    parentThreadId: thread.parentThreadId,
    providerId: 'preview',
    href: `/threads/${id}`,
    indicator: 'none',
    activity: { workflows: 0, backgroundAgents: 0, backgroundCommands: 0, planMode: 0, goals: 0 },
  })) as unknown as PluginSidebarThread[];
}
const HTML = (title: string) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" href="data:," />
    <title>${title}</title>
    <link rel="stylesheet" href="/app.css" />
    <link rel="stylesheet" href="/preview.css" />
  </head>
  <body data-width="520">
    <header class="preview-banner" id="preview-banner">
      <strong>Preview: fake host, throwaway data. Not your ledger.</strong>
      <span class="preview-note"
        >The plugin's own panel code, mounted through the SDK test runtime against the fake host. One tab, no other
        plugin. Everything here is a temp database that is deleted when this process stops.</span
      >
      <span class="preview-widths" role="group" aria-label="Preview window width">
        <button type="button" data-width="420">420px</button>
        <button type="button" data-width="520" aria-pressed="true">520px</button>
        <button type="button" data-width="760">760px</button>
      </span>
    </header>
    <script type="module" src="/preview.js"></script>
    <script>
      // Page chrome only: the width buttons resize the frame the panel is mounted in.
      for (const button of document.querySelectorAll('.preview-widths button')) {
        button.addEventListener('click', () => {
          for (const other of document.querySelectorAll('.preview-widths button'))
            other.setAttribute('aria-pressed', String(other === button));
          document.body.dataset.width = button.dataset.width;
        });
      }
    </script>
  </body>
</html>`;

const CSS = `:root{color-scheme:dark;
--background:#0f1113;--foreground:#e6e8eb;--muted-foreground:#9aa3ad;--border:#2a2f35;--card:#15181b;
--accent:#1f242a;--secondary:#1a1e22;--primary:#7db4f5;--primary-foreground:#0b0d0f;--destructive:#ef4444;
--success:#16a34a;--warning:#f59e0b;--ring:#7db4f5}
body{margin:0;min-height:100vh;background:#0b0d0f;color:#e6e8eb;
font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif}
.preview-banner{position:sticky;top:0;z-index:20;display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;
padding:10px 16px;border-bottom:1px solid var(--border);background:#15181b;font-size:12px;line-height:1.5}
.preview-banner strong{color:#f59e0b}
.preview-note{flex:1 1 380px;color:var(--muted-foreground)}
.preview-widths{display:inline-flex;gap:4px;padding:3px;border:1px solid var(--border);border-radius:7px}
.preview-widths button{padding:3px 9px;border:0;border-radius:4px;background:none;color:inherit;
font:inherit;font-size:11px;cursor:pointer}
.preview-widths button[aria-pressed='true']{background:var(--accent);color:var(--foreground)}
/* The testing library mounts the panel into a div it appends to the body; that div is the frame. The toast root is
   a div too, so it is kept out of the frame rule and out of the flow. */
#preview-toasts{position:fixed;right:0;bottom:0;z-index:50}
body > div:not(#preview-toasts){width:520px;max-width:calc(100vw - 32px);height:min(760px,calc(100vh - 96px));
margin:16px auto 24px;overflow:hidden;
border:1px solid var(--border);border-radius:10px;background:var(--background)}
body[data-width='420'] > div{width:420px}
body[data-width='520'] > div{width:520px}
body[data-width='760'] > div{width:760px}
body > div > .decisions-panel{height:100%}
`;

/**
 * Start the preview: build the page, register the plugin's real handlers on the fake host, seed it, and serve.
 * `stop()` removes everything this run wrote.
 */
export async function startPreview({ port = 0 }: { port?: number } = {}): Promise<Preview> {
  const bundles = await ensureBundles();
  const page = await buildPage();
  const proofPath = path.join(page.dir, 'proof.png');
  await Bun.write(proofPath, TINY_PNG);

  const sent: { threadId: string; text: string; mode: string }[] = [];
  const rpcLog: RpcLogEntry[] = [];
  const { bb, harness } = createFakePluginHost({
    pluginId: 'agent-harness',
    sdk: {
      hosts: { get: (async ({ hostId }: { hostId: string }) => ({ id: hostId, name: 'Preview machine' })) as never },
      files: {
        read: (async ({ path: file }: { path: string }) => {
          if (file !== proofPath) throw Object.assign(new Error(`HTTP 404: no file ${file}`), { status: 404 });
          return {
            content: TINY_PNG.toString('base64'),
            contentEncoding: 'base64',
            sizeBytes: TINY_PNG.byteLength,
            modifiedAtMs: Date.now(),
          };
        }) as never,
      },
      threads: {
        list: (async ({ offset = 0 }: { offset?: number }) =>
          offset
            ? []
            : Object.entries(PREVIEW_THREADS).map(([id, thread]) =>
                makeThreadResponse({
                  id,
                  title: thread.title,
                  parentThreadId: thread.parentThreadId,
                  projectId: PREVIEW_PROJECT,
                }),
              )) as never,
        storageLocation: (async ({ threadId }: { threadId: string }) => ({
          storageRootPath: `/preview/${threadId}`,
          hostId: 'host_preview',
        })) as never,
        get: (async ({ threadId, include }: { threadId: string; include?: string }) => {
          const thread = PREVIEW_THREADS[threadId as keyof typeof PREVIEW_THREADS];
          if (!thread) throw new Error(`Thread ${threadId} not found`);
          const response = makeThreadResponse({
            id: threadId,
            title: thread.title,
            parentThreadId: thread.parentThreadId,
            projectId: PREVIEW_PROJECT,
            environmentId: 'env_preview',
          });
          return include === 'environment'
            ? ({ ...response, environment: { id: 'env_preview', hostId: 'host_preview' } } as never)
            : (response as never);
        }) as never,
        send: (async ({ threadId, input, mode }: { threadId: string; mode: string; input: { text: string }[] }) => {
          sent.push({ threadId, text: input[0]!.text, mode });
          return { delivery: 'started' };
        }) as never,
      },
    },
  });

  // The plugin's own registration, exactly as server.ts does it. No second RPC layer, no second mock.
  const decisions = decisionHandlers(bb, () => []);
  bb.rpc.register(defineRpcContract(decisionsContract), decisions.handlers);

  const sockets = new Set<import('bun').ServerWebSocket<unknown>>();
  const broadcast = (message: unknown) => {
    for (const socket of sockets) socket.send(JSON.stringify(message));
  };
  // BB pushes invalidations to the app over its realtime channel; this is the same signal, over a WebSocket.
  harness.behavior.experimental_onRpcInvalidation(() => broadcast({ type: 'invalidate', tags: null }));

  const ledger = async (): Promise<LedgerEntry[]> => {
    const keys = await bb.storage.kv.list('decision-points:');
    const values = await Promise.all(keys.map((key) => bb.storage.kv.get(key)));
    return values.flatMap((value) => {
      const entry = value as LedgerEntry | undefined;
      return entry && typeof entry.points === 'number' ? [entry] : [];
    });
  };

  // Set once the seed below runs; the first request cannot arrive before that, because the port is printed after it.
  let seededId = () => '';
  const server = Bun.serve({
    port,
    hostname: '127.0.0.1',
    async fetch(request, self) {
      const url = new URL(request.url);
      if (url.pathname === '/events')
        return self.upgrade(request) ? undefined : new Response('upgrade failed', { status: 500 });
      if (url.pathname === '/')
        return new Response(HTML('Agent Harness preview: fake host'), {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      if (url.pathname === '/app.js')
        return new Response(bundles.js, { headers: { 'content-type': 'text/javascript; charset=utf-8' } });
      if (url.pathname === '/app.css')
        return new Response(bundles.css, { headers: { 'content-type': 'text/css; charset=utf-8' } });
      if (url.pathname === '/preview.js')
        return new Response(page.js, { headers: { 'content-type': 'text/javascript; charset=utf-8' } });
      if (url.pathname === '/preview.css')
        return new Response(CSS, { headers: { 'content-type': 'text/css; charset=utf-8' } });
      if (url.pathname === '/host/threads') return Response.json(sidebarThreads());
      // What the page opens on: the seeded review, so the first screen is the thing to try.
      if (url.pathname === '/host/seed') return Response.json({ threadId: PREVIEW_THREAD, decisionId: seededId() });
      if (url.pathname === '/transcript') return Response.json({ rpc: rpcLog, ledger: await ledger(), sent });
      if (url.pathname === '/mock-page')
        return new Response(
          '<!doctype html><meta charset="utf-8"><title>Mock page</title><body style="font:14px system-ui;padding:24px">' +
            'A page the seeded review points at. The preview does not need it; it keeps the card link working.</body>',
          { headers: { 'content-type': 'text/html; charset=utf-8' } },
        );
      if (url.pathname.startsWith('/rpc/')) {
        const method = url.pathname.slice('/rpc/'.length);
        const input = await request.json().catch(() => null);
        const started = performance.now();
        try {
          const result = await harness.behavior.callRpc(method, input);
          rpcLog.push({ method, at: Date.now(), ok: true, ms: Math.round(performance.now() - started) });
          if (method === 'decideDecision')
            console.log(`preview: decideDecision → ${(await ledger()).length} ledger entry(ies)`);
          return Response.json({ result });
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : String(cause);
          rpcLog.push({
            method,
            at: Date.now(),
            ok: false,
            error: message,
            ms: Math.round(performance.now() - started),
          });
          return Response.json({ error: message }, { status: 400 });
        }
      }
      return new Response('not found', { status: 404 });
    },
    websocket: {
      open(socket) {
        sockets.add(socket);
        socket.send(JSON.stringify({ type: 'hello' }));
      },
      close(socket) {
        sockets.delete(socket);
      },
      message() {},
    },
  });

  const url = `http://127.0.0.1:${server.port}/`;

  // Seed one open product review, through the same RPC a client would call, so the card draws from stored data.
  const seeded = (await harness.behavior.callRpc('addDecision', {
    threadId: PREVIEW_THREAD,
    question: 'Related accounts panel',
    blocks: [
      { kind: 'summary', text: 'Each customer profile shows a related accounts panel beside the accounts list.' },
      { kind: 'rows', where: 'This preview only. No push, no deploy.', ifNothing: 'Nothing changes.' },
    ],
    review: {
      url: `${url}mock-page`,
      where: 'The preview page on this machine; no account is needed.',
      steps: ['Open a customer profile and click Related accounts; the panel lists three accounts.'],
      change:
        'Each customer profile now shows a related accounts panel beside the list, with the three accounts on the same customer.',
      why: 'Support could not see which other accounts belong to the same customer, so they opened each account in turn.',
      ask: 'Judge whether the panel names the right accounts. Looks good closes the review; Needs changes sends your notes.',
      proof: { screenshots: [proofPath], threadId: PREVIEW_THREAD },
    },
  })) as { id: string };

  seededId = () => seeded.id;
  const stop = async () => {
    server.stop(true);
    await harness.lifecycle.dispose();
    await rm(page.dir, { recursive: true, force: true });
  };

  return { url, dir: page.dir, transcript: async () => ({ rpc: rpcLog, ledger: await ledger(), sent }), stop };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--port');
  const port = at >= 0 ? Number(args[at + 1]) : 0;
  const preview = await startPreview({ port });
  const decisions = await fetch(`${preview.url}rpc/decisions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'open' }),
  }).then((response) => response.json() as Promise<{ result: { id: string; question: string }[] }>);
  console.log(`preview: ${preview.url}`);
  console.log(`preview: one open review is seeded: ${decisions.result.map((item) => item.id).join(', ')}`);
  console.log('preview: the data is a temp database; Ctrl+C removes it.');
  const bye = async () => {
    await preview.stop();
    console.log('preview: stopped, temp data removed.');
    process.exit(0);
  };
  process.on('SIGINT', () => void bye());
  process.on('SIGTERM', () => void bye());
  await new Promise(() => {});
}
