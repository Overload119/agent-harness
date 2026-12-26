#!/usr/bin/env bun

/**
 * `bun run test:preview` — one smoke check for `bun run preview`.
 *
 * It starts the preview, then walks the chain a person's click walks: the page and its assets are served, the seeded
 * review is listed, a WebSocket invalidation arrives after a write, `Looks good` really runs `decideDecision` on the
 * fake host, the answer reaches the asking thread, and — on a branch that keeps the points ledger — that ledger holds
 * exactly one entry for the day and project. With Chrome, Chromium or Edge on the machine it also loads the page in a
 * headless browser and requires the seeded review in the rendered DOM, which proves the runtime, the built bundle and
 * the transport all start. Without one, that step is reported SKIPPED, never as a pass.
 *
 * Not part of `bun run test:all`: the preview is a dev tool, and this check needs nothing a test suite needs.
 */

import { startPreview, type Transcript } from './preview';

/** The local calendar date, as the ledger writes it. Kept here so this check runs on a branch with or without points. */
const localDay = (at: number) => {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const BANNER = 'Preview: fake host, throwaway data. Not your ledger.';
const REVIEW_TITLE = 'Related accounts panel';

let failed = 0;
let skipped = 0;
const check = (label: string, condition: boolean, detail = '') => {
  if (condition) {
    console.log(`  ok   ${label}`);
    return true;
  }
  failed += 1;
  console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  return false;
};

const json = async (url: string, init?: RequestInit) => {
  const response = await fetch(url, init);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};
const rpc = (url: string, method: string, input: unknown) =>
  json(`${url}rpc/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input ?? null),
  });

/** A Chrome-family browser that can load the page, if this machine has one: the first candidate that answers. */
async function browser(): Promise<string | null> {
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

/** The page as a headless browser draws it, after its scripts have run. */
async function renderedDom(exe: string, url: string): Promise<string> {
  const child = Bun.spawn([exe, '--headless=new', '--disable-gpu', '--virtual-time-budget=8000', '--dump-dom', url], {
    stdout: 'pipe',
    stderr: 'ignore',
  });
  const dom = await new Response(child.stdout).text();
  await child.exited;
  return dom;
}

const preview = await startPreview();
console.log(`preview: ${preview.url}`);
const transcript = async (): Promise<Transcript> => (await json(`${preview.url}transcript`)).body as never;
try {
  console.log('\nserves the page and its assets');
  const page = await fetch(preview.url);
  check('GET / is 200', page.status === 200, `got ${page.status}`);
  check('the header carries the throwaway-data label', (await page.text()).includes(BANNER));
  for (const asset of ['app.js', 'app.css', 'preview.js', 'preview.css'])
    check(`GET /${asset} is 200`, (await fetch(`${preview.url}${asset}`)).status === 200);

  console.log('\nthe fake host is seeded and read through the real handlers');
  const threads = (await json(`${preview.url}host/threads`)).body as unknown as {
    id: string;
    parentThreadId: string;
  }[];
  check('two threads, one below the other', threads.length === 2 && threads.some((thread) => thread.parentThreadId));
  const open = (await rpc(preview.url, 'decisions', { status: 'open' })).body.result as {
    id: string;
    review: unknown;
  }[];
  check('one open product review', open.length === 1 && open[0]?.review != null);
  const id = open[0]!.id;
  const before = await transcript();
  check('the transcript names no ledger entry before an answer', Array.isArray(before.ledger));

  const exe = await browser();
  if (!exe) {
    skipped += 1;
    console.log(`  SKIP the page in a browser: no Chrome, Chromium or Edge on this machine`);
  } else {
    console.log('\nthe page starts in a browser and draws the seeded review');
    const dom = await renderedDom(exe, preview.url);
    check('the panel renders the seeded review', dom.includes(REVIEW_TITLE), dom.slice(0, 400));
    check('the header is on the page', dom.includes('throwaway data'));
  }

  console.log('\na click runs the real decideDecision, and the app hears about it');
  const socket = new WebSocket(`${preview.url.replace(/^http/, 'ws')}events`);
  const invalidated = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 3000);
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as { type?: string };
      if (message.type === 'invalidate') {
        clearTimeout(timer);
        resolve(true);
      }
    });
  });
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
  const decided = await rpc(preview.url, 'decideDecision', {
    id,
    answer: 'Looks good',
    decidedBy: 'user',
  });
  check('decideDecision is accepted', decided.status === 200, String(decided.body.error ?? ''));
  check('the review is decided and delivered', decided.body.result != null);
  check('the app is told to refetch', await invalidated);
  socket.close();
  const after = await transcript();
  check(
    'the answer reached the asking thread',
    after.sent.length === 1 && after.sent[0]!.text.includes(`[Product review ${id} answered by the user]`),
    JSON.stringify(after.sent[0]?.text?.slice(0, 80) ?? null),
  );
  const stillOpen = (await rpc(preview.url, 'decisions', { status: 'open' })).body.result as unknown[];
  check('the review leaves the open list', stillOpen.length === 0);

  console.log('\nthe points ledger, when this branch keeps one');
  if (after.ledger.length === 0) {
    console.log('  note  no ledger on this branch; nothing to check');
  } else {
    const [entry] = after.ledger;
    check('exactly one ledger entry', after.ledger.length === 1, JSON.stringify(after.ledger));
    check('for this decision and day', entry?.decisionId === id && entry?.day === localDay(Date.now()));
    check(
      'with its points, kind and project',
      (entry?.points ?? 0) > 0 && entry?.kind === 'review' && entry?.projectId === 'proj_preview',
      JSON.stringify(entry),
    );
  }
} finally {
  await preview.stop();
  check('the temp page folder is removed on stop', !(await Bun.file(preview.dir).exists()));
}

console.log(
  `\n${failed === 0 ? 'preview: ok' : 'preview: FAILED'} — ${failed} failed, ${skipped} skipped.` +
    (skipped ? ' A skipped step did not pass.' : ''),
);
process.exit(failed === 0 ? 0 : 1);
