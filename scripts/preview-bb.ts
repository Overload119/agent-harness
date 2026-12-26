#!/usr/bin/env bun

/**
 * `bun run preview:bb` — a real BB server, in a temp directory, on a spare port, with this checkout's plugin installed.
 *
 * Stage A of the "real environment" lane. It is BB itself (`bb-server` from the installed app), not a fake host: the app
 * shell, the plugin host, its services and its app bundle all run. It proves three things and prints them:
 *
 * 1. the app shell loads from `http://127.0.0.1:<spare port>/`;
 * 2. this checkout's plugin is installed and running in that instance;
 * 3. the plugin's own nav page (Goals) draws in the app, with a picture.
 *
 * What it cannot do without a decision from the person: there is no machine and no provider in the temp instance, so
 * the first screen is "Connect a coding agent", there is no thread, and no decision card can appear. Enrolling this
 * machine and signing a provider into the temp instance is a credential loop, and it is deliberately not automated
 * here. See the README for the steps a person takes if they choose to.
 *
 * Isolation: every server and every `bb` call is given `--data-dir <temp>` / `BB_DATA_DIR=<temp>` and a
 * `BB_SERVER_URL` on the spare port; no `BB_*` variable from this shell reaches them. It never addresses the running
 * instance on 127.0.0.1:38886, and the temp data directory is removed on exit, on Ctrl+C, and on a throw.
 *
 * Dev tool: not part of the plugin, and not in `bun run test:all`.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const checkout = path.resolve(import.meta.dir, '..');
/** The person's own instance. Nothing here addresses this port. */
const USER_PORT = 38886;
const READY_TIMEOUT_MS = 45_000;
const PLUGIN_ID = 'agent-harness';
/** Printed beside the URL, so nobody expects a decision card from stage A. */
export const MISSING_WITHOUT_ENROLLMENT =
  'Without a machine and a provider this instance shows "Connect a coding agent": no thread, no decision card.';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A port nothing is listening on, taken from the operating system and then checked again. */
async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
  const { port } = probe;
  probe.stop(true);
  return port;
}

/** Whether something already answers on this port. */
async function answers(port: number): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(800) });
    return true;
  } catch {
    return false;
  }
}

/** The environment for the server and for `bb`: none of this shell's `BB_*` values, and the temp data directory. */
function isolatedEnv(dataDir: string, port?: number): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || key.startsWith('BB_')) continue;
    env[key] = value;
  }
  env.BB_DATA_DIR = dataDir;
  if (port !== undefined) {
    env.BB_SERVER_URL = `http://127.0.0.1:${port}`;
    env.BB_HOST_DAEMON_PORT = String(port);
  }
  return env;
}

/** `bb-server`, beside the `bb` this shell runs: the installed app's own server entry. */
function serverEntry(): string {
  const cli = Bun.which('bb') ?? process.env.BB_CLI;
  if (!cli) throw new Error('the bb CLI is not on PATH, so the app bundle cannot be found.');
  const entry = path.resolve(path.dirname(cli), '..', '..', 'dist', 'bb-server.js');
  if (!Bun.file(entry).size) throw new Error(`bb-server was not found at ${entry} (from ${cli}).`);
  return entry;
}

async function bb(args: string[], dataDir: string, port: number): Promise<{ code: number; out: string; err: string }> {
  const cli = Bun.which('bb');
  if (!cli) throw new Error('the bb CLI is not on PATH.');
  const child = Bun.spawn([cli, ...args], {
    env: isolatedEnv(dataDir, port),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { code: await child.exited, out, err };
}

type ChromeSession = {
  clicked: boolean;
  drew: boolean;
  errors: string[];
  picture: string | null;
  /** What the page showed, for a failure message: the rail's labels and the start of the body text. */
  seen: string;
};

/**
 * Open the shell in headless Chrome, click the plugin's Goals entry, and keep a picture. The Chrome DevTools
 * Protocol is used directly, so this needs no dependency beyond the browser.
 */
async function proveNavPage(url: string, outDir: string): Promise<ChromeSession | null> {
  const exe = await chrome();
  if (!exe) return null;
  const profile = await mkdtemp(path.join(tmpdir(), 'bb-preview-chrome-'));
  const debugPort = await freePort();
  const child = Bun.spawn(
    [
      exe,
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      // The icon rail is hidden below this width, and the plugin's entry lives there.
      '--window-size=1280,820',
      '--hide-scrollbars',
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${debugPort}`,
      'about:blank',
    ],
    { stdout: 'ignore', stderr: 'ignore' },
  );
  const stop = async () => {
    child.kill('SIGKILL');
    await child.exited;
    await rm(profile, { recursive: true, force: true });
  };
  try {
    // The browser socket speaks browser domains only; the page commands below need a page target.
    let socketUrl: string | null = null;
    for (const deadline = Date.now() + 15_000; Date.now() < deadline;) {
      try {
        const targets = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()) as {
          type?: string;
          webSocketDebuggerUrl?: string;
        }[];
        const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
        if (page?.webSocketDebuggerUrl) {
          socketUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch {
        /* the browser is still starting */
      }
      await sleep(200);
    }
    if (!socketUrl) throw new Error('Chrome did not open a page target.');

    const socket = new WebSocket(socketUrl);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', () => reject(new Error('the DevTools socket failed')), { once: true });
    });
    let nextId = 1;
    const waiting = new Map<number, (message: { result?: unknown; error?: { message: string } }) => void>();
    const errors: string[] = [];
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number;
        method?: string;
        params?: { exceptionDetails?: { text?: string } };
        result?: unknown;
        error?: { message: string };
      };
      if (message.id && waiting.has(message.id)) {
        waiting.get(message.id)!(message);
        waiting.delete(message.id);
        return;
      }
      // An uncaught error in the page is the one thing this proof must not ignore.
      if (message.method === 'Runtime.exceptionThrown')
        errors.push(message.params?.exceptionDetails?.text ?? 'exception');
    });
    const send = (method: string, params: Record<string, unknown> = {}) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const id = nextId++;
        waiting.set(id, (message) =>
          message.error
            ? reject(new Error(`${method}: ${message.error.message}`))
            : resolve((message.result ?? {}) as never),
        );
        socket.send(JSON.stringify({ id, method, params }));
      });
    const evaluate = async (expression: string): Promise<unknown> => {
      const result = (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })) as {
        result?: { value?: unknown };
      };
      return result.result?.value;
    };
    const waitFor = async (expression: string, timeoutMs: number): Promise<boolean> => {
      for (const deadline = Date.now() + timeoutMs; Date.now() < deadline;) {
        if (await evaluate(expression)) return true;
        await sleep(250);
      }
      return false;
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.navigate', { url });
    // The shell is ready when the rail is drawn. It is the last thing the app paints on a slow first load.
    await waitFor(`Boolean(document.querySelector('nav[aria-label="Sidebar navigation"] button'))`, 40_000);
    // The rail button carries the plugin's nav label; clicking it is what a person does. It is retried, because the
    // rail can appear a moment after the shell itself.
    const clicked = await waitFor(
      `(() => {
        const target = [...document.querySelectorAll('nav[aria-label="Sidebar navigation"] button')].find((node) => {
          const label = (node.getAttribute('aria-label') || node.textContent || '').trim();
          return label === 'Goals';
        });
        if (!target) return false;
        target.click();
        return true;
      })()`,
      20_000,
    );
    const drew = await waitFor(`document.body.innerText.includes('No goals yet')`, 25_000);
    const seen = String(
      await evaluate(`JSON.stringify({
        labels: [...document.querySelectorAll('nav[aria-label="Sidebar navigation"] button')].map((node) => (node.getAttribute('aria-label') || node.textContent || '').trim()).slice(0, 12),
        text: (document.body.innerText || '').slice(0, 300),
      })`),
    ).slice(0, 700);
    const shot = (await send('Page.captureScreenshot', { format: 'png' })) as { data?: string };
    let picture: string | null = null;
    if (shot.data) {
      await writeFile(path.join(outDir, drew ? 'goals.png' : 'goals-not-drawn.png'), Buffer.from(shot.data, 'base64'));
      picture = path.join(outDir, drew ? 'goals.png' : 'goals-not-drawn.png');
    }
    socket.close();
    return { clicked, drew, errors, picture, seen };
  } finally {
    await stop();
  }
}

/** A Chrome-family browser, if this machine has one: the first candidate that answers with its version. */
async function chrome(): Promise<string | null> {
  const candidates = [
    Bun.which('chromium'),
    Bun.which('chromium-browser'),
    Bun.which('google-chrome'),
    Bun.which('chrome'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ].filter(Boolean) as string[];
  for (const candidate of candidates) {
    // A shim on the PATH that is not a browser answers nothing; the version is what tells them apart.
    const child = Bun.spawn([candidate, '--version'], { stdout: 'pipe', stderr: 'ignore' });
    const version = (await new Response(child.stdout).text()).trim();
    if ((await child.exited) === 0 && /chrom|chrome|edge/i.test(version)) return candidate;
  }
  return null;
}

export type BbPreview = {
  url: string;
  port: number;
  dataDir: string;
  /** The plugin's version and status, as `bb plugin list --json` reported them. */
  plugin: { version: string; status: string };
  /** The nav page proof: null when this machine has no Chrome-family browser. */
  navPage: ChromeSession | null;
  stop(): Promise<void>;
};

/**
 * Start the isolated instance, install this checkout's plugin, prove the app and the plugin's nav page. The caller
 * stops it; `stop` is also safe to call twice.
 */
export async function startBbPreview(options: { port?: number; outDir?: string } = {}): Promise<BbPreview> {
  const port = options.port ?? (await freePort());
  if (port === USER_PORT) throw new Error(`${port} is the port of your own bb instance; choose another.`);
  if (await answers(port)) throw new Error(`127.0.0.1:${port} already answers; refusing to use it.`);

  const dataDir = await mkdtemp(path.join(tmpdir(), 'bb-preview-'));
  const outDir = options.outDir ?? path.join(checkout, '.agent-harness', 'preview-bb', stamp());
  const logPath = path.join(dataDir, 'server.log');
  let server: ReturnType<typeof Bun.spawn> | null = null;
  let log = '';
  /** Signal the server and everything it started: a worker can hold the listening socket after the parent goes. */
  const signalGroup = (pid: number, signal: NodeJS.Signals) => {
    try {
      process.kill(-pid, signal);
    } catch {
      try {
        process.kill(pid, signal);
      } catch {
        /* already gone */
      }
    }
  };
  const finish = async () => {
    if (server) {
      const pid = server.pid;
      signalGroup(pid, 'SIGTERM');
      const stopped = await Promise.race([server.exited, sleep(4_000).then(() => 'timeout')]);
      if (stopped === 'timeout') signalGroup(pid, 'SIGKILL');
      await server.exited.catch(() => {});
      server = null;
      // The port is free only once the whole group is gone, so the removal below waits for it.
      for (const deadline = Date.now() + 5_000; Date.now() < deadline;) {
        if (!(await answers(port))) break;
        await sleep(200);
      }
      if (await answers(port)) {
        console.error(
          `preview:bb  127.0.0.1:${port} still answers after the stop; keeping ${dataDir} so nothing is deleted under a live server.`,
        );
        return;
      }
    }
    await rm(dataDir, { recursive: true, force: true });
  };

  try {
    server = Bun.spawn(
      [
        Bun.which('node') ?? 'node',
        serverEntry(),
        '--data-dir',
        dataDir,
        '--server-port',
        String(port),
        '--server-bind-host',
        '127.0.0.1',
      ],
      // Its own process group, so the stop signal reaches the workers too.
      { env: isolatedEnv(dataDir), stdout: 'pipe', stderr: 'pipe', detached: true },
    );
    // Keep the tail of the server's own output for a failure message, and write it into the temp directory.
    const keep = (async () => {
      for (const stream of [server.stdout, server.stderr] as ReadableStream<Uint8Array>[]) {
        for await (const chunk of stream) {
          log = (log + new TextDecoder().decode(chunk)).slice(-8_000);
        }
      }
    })().catch(() => {});
    void keep;

    const url = `http://127.0.0.1:${port}/`;
    let up = false;
    for (const deadline = Date.now() + READY_TIMEOUT_MS; Date.now() < deadline;) {
      if (server.exitCode !== null) break;
      if (await answers(port)) {
        up = true;
        break;
      }
      await sleep(250);
    }
    if (!up) throw new Error(`the isolated server did not answer on ${url}.\n${log.slice(-1_500)}`);

    const install = await bb(['plugin', 'install', checkout, '--yes'], dataDir, port);
    if (install.code !== 0)
      throw new Error(`bb plugin install failed (${install.code}):\n${(install.err || install.out).slice(-1_500)}`);
    const listed = await bb(['plugin', 'list', '--json'], dataDir, port);
    if (listed.code !== 0) throw new Error(`bb plugin list failed: ${listed.err.slice(-500)}`);
    const plugins = (JSON.parse(listed.out) as { plugins?: { id: string; version?: string; status?: string }[] })
      .plugins;
    const found = plugins?.find((plugin) => plugin.id === PLUGIN_ID);
    if (!found) throw new Error(`the plugin is not in the instance's plugin list: ${listed.out.slice(0, 400)}`);
    if (found.status !== 'running') throw new Error(`${PLUGIN_ID} is installed but ${found.status}.`);
    const plugin = { version: found.version ?? 'unknown', status: found.status };

    // The first-run wizard is drawn until this is set; it is a flag in this temp instance, not an enrollment.
    const onboarding = await bb(
      ['settings', 'general', 'onboardingCompletedAt', new Date().toISOString()],
      dataDir,
      port,
    );
    if (onboarding.code !== 0)
      throw new Error(`could not skip the first-run wizard: ${(onboarding.err || onboarding.out).slice(-500)}`);

    await mkdir(outDir, { recursive: true });
    const navPage = await proveNavPage(url, outDir);
    // A page that is there but did not draw the plugin's entry is a failure, not a skip.
    if (navPage && !navPage.drew)
      throw new Error(
        `the plugin's Goals page did not draw in the app (clicked=${navPage.clicked}). errors: ${
          navPage.errors.join(' | ') || 'none'
        }\nseen: ${navPage.seen}\npicture: ${navPage.picture ?? 'none'}`,
      );
    await writeFile(logPath, log);
    return { url, port, dataDir, plugin, navPage, stop: finish };
  } catch (cause) {
    await finish();
    throw cause;
  }
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--port');
  const requested = at >= 0 ? Number(args[at + 1]) : undefined;
  let stopped = false;
  let preview: BbPreview | null = null;
  const stop = async (code = 0) => {
    if (stopped) return;
    stopped = true;
    if (preview) await preview.stop();
    console.log('preview:bb  stopped; the temp data directory is removed.');
    process.exit(code);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
  try {
    preview = await startBbPreview({ port: Number.isFinite(requested) ? requested : undefined });
    console.log(`preview:bb  ${preview.url}`);
    console.log(`preview:bb  data directory ${preview.dataDir} (removed on exit)`);
    console.log(`preview:bb  ${PLUGIN_ID}@${preview.plugin.version} ${preview.plugin.status}`);
    if (!preview.navPage) {
      console.log('preview:bb  SKIPPED the page picture: no Chrome, Chromium or Edge on this machine.');
    } else if (preview.navPage.drew) {
      console.log(`preview:bb  the plugin's Goals page drew in the app: ${preview.navPage.picture}`);
    } else {
      console.log(
        `preview:bb  the plugin's Goals page did not draw: clicked=${preview.navPage.clicked} drew=${preview.navPage.drew}`,
      );
      console.log(`preview:bb  errors: ${preview.navPage.errors.join(' | ') || 'none'}`);
      console.log(`preview:bb  seen: ${preview.navPage.seen}`);
      console.log(`preview:bb  picture: ${preview.navPage.picture ?? 'none'}`);
    }
    console.log(`preview:bb  ${MISSING_WITHOUT_ENROLLMENT}`);
    console.log('preview:bb  Ctrl+C stops the server and removes the data directory.');
    await new Promise(() => {});
  } catch (cause) {
    console.error(`preview:bb  ${cause instanceof Error ? cause.message : String(cause)}`);
    await stop(1);
  }
}
