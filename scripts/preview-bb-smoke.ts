#!/usr/bin/env bun

/**
 * `bun run test:preview:bb` — one smoke check for `bun run preview:bb`.
 *
 * It starts the isolated instance on a spare port in a temp data directory, and checks what stage A promises: the app
 * shell is served, this checkout's plugin is installed and running, and the plugin's Goals page draws in a browser,
 * with a picture. With no browser on the machine that last check is reported SKIPPED, never as a pass. Then it stops
 * the instance and requires the port to be closed and the temp directory gone. Finally it asks for a port that already
 * answers, and requires a refusal rather than a second server.
 *
 * It never enrolls a machine, never creates a thread, and never addresses the instance on 127.0.0.1:38886. Not part of
 * `bun run test:all`.
 */

import { startBbPreview, MISSING_WITHOUT_ENROLLMENT } from './preview-bb';

const USER_PORT = 38886;
const BANNER = 'bb-app-shell-root';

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

/** Whether something answers on a port now. */
const answers = async (port: number) =>
  fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(800) }).then(
    () => true,
    () => false,
  );

console.log(`starting the isolated instance (about a minute: it installs the plugin)…`);
const preview = await startBbPreview();
console.log(`preview:bb  ${preview.url}`);
try {
  console.log('\nthe app shell is served');
  check('on 127.0.0.1, not on your instance', preview.port !== USER_PORT, String(preview.port));
  const shell = await fetch(preview.url);
  const html = await shell.text();
  check('GET / is 200', shell.status === 200, String(shell.status));
  check('it is the BB app shell', html.includes(BANNER));

  console.log('\nthis checkout’s plugin is installed and running');
  check('a version is reported', preview.plugin.version !== 'unknown', preview.plugin.version);
  check('its status is running', preview.plugin.status === 'running', preview.plugin.status);

  console.log('\nits nav page draws in the app');
  if (!preview.navPage) {
    skipped += 1;
    console.log('  SKIP no Chrome, Chromium or Edge on this machine, so there is no page picture');
  } else {
    check('the rail held the plugin’s entry and it was clicked', preview.navPage.clicked);
    check('the Goals page drew', preview.navPage.drew, preview.navPage.seen);
    check('no uncaught error in the page', preview.navPage.errors.length === 0, preview.navPage.errors.join(' | '));
    const picture = preview.navPage.picture;
    check('a picture was written', Boolean(picture), String(picture));
    if (picture) {
      const bytes = new Uint8Array(await (await Bun.file(picture).arrayBuffer()).slice(0, 8));
      check('the picture is a PNG', bytes[0] === 0x89 && bytes[1] === 0x50, [...bytes].join(','));
      console.log(`       ${picture}`);
    }
  }

  console.log('\nwhat stage A does not reach');
  console.log(`  note ${MISSING_WITHOUT_ENROLLMENT}`);

  console.log('\nstopping removes the server and the data');
  const { port, dataDir } = preview;
  await preview.stop();
  check('the port is closed', !(await answers(port)));
  check('the temp data directory is gone', !(await Bun.file(dataDir).exists()), dataDir);

  console.log('\na port that already answers is refused');
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('taken') });
  try {
    let refused = '';
    try {
      await startBbPreview({ port: probe.port });
    } catch (cause) {
      refused = cause instanceof Error ? cause.message : String(cause);
    }
    check('startBbPreview() refuses it', refused.includes('already answers'), refused || 'it started instead');
  } finally {
    probe.stop(true);
  }
} finally {
  await preview.stop();
}

console.log(
  `\npreview:bb: ${failed === 0 ? 'ok' : 'FAILED'} — ${failed} failed, ${skipped} skipped.` +
    (skipped ? ' A skipped step did not pass.' : ''),
);
process.exit(failed === 0 ? 0 : 1);
