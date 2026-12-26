#!/usr/bin/env bun

/**
 * The one entry point for every check this repository has: `bun run test:all`.
 *
 * It runs the same steps the release notes list, in order, from the checkout it finds itself in, so it
 * works from the main checkout and from any Git worktree. Each step reports its own result and timing; the
 * first failure stops the run and its output is already on screen.
 *
 * A check that cannot be judged honestly here is reported as SKIPPED with the reason, never as a pass, and
 * it keeps the summary from claiming a clean run. `--strict` (used for a release) turns a skip into a
 * failure, and `--fast` drops the slow step that needs the network.
 *
 * Isolation: the harness writes nothing itself. The steps write inside this checkout's ignored `dist/`, and
 * inside temp directories they create and remove (`test/support` fixtures, `scripts/test-git-plugin-build`).
 * Nothing is installed into BB, and nothing outside this checkout or a temp directory is touched.
 */

import path from 'node:path';

const root = path.resolve(import.meta.dir, '..');

/** A ceiling for the pictures step, over the 20 s budget `visual:report` polices itself with. */
const VISUAL_TIMEOUT_MS = 30_000;

type Status = 'passed' | 'failed' | 'skipped';
type Result = { status: Status; detail?: string };
type ExecResult = { exitCode: number; output: string };

const passed = (): Result => ({ status: 'passed' });
const skipped = (detail: string): Result => ({ status: 'skipped', detail });

/**
 * Runs a command in this checkout and streams its output, so a failure is visible where it happens.
 * `timeoutMs` kills it, for a step that can finish its work and then wait on something it left behind
 * instead of exiting: without it, such a step hangs for as long as that thing lives.
 */
async function exec(
  command: string[],
  options: { capture?: boolean; timeoutMs?: number } = {},
): Promise<ExecResult & { timedOut: boolean }> {
  const child = Bun.spawn(command, {
    cwd: root,
    stdin: 'inherit',
    stdout: options.capture ? 'pipe' : 'inherit',
    stderr: options.capture ? 'pipe' : 'inherit',
  });
  const reading = options.capture
    ? (async () => (await new Response(child.stdout).text()) + (await new Response(child.stderr).text()))()
    : Promise.resolve('');
  let timedOut = false;
  const timer = options.timeoutMs
    ? setTimeout(() => {
        timedOut = true;
        child.kill();
      }, options.timeoutMs)
    : null;
  const exitCode = await child.exited;
  if (timer) clearTimeout(timer);
  return { exitCode, output: await reading, timedOut };
}

/** `git status` for tracked files only; empty when this checkout is not a Git repository. */
async function trackedChanges(): Promise<string | null> {
  const child = Bun.spawn(['git', 'status', '--porcelain', '--untracked-files=no'], {
    cwd: root,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const output = await new Response(child.stdout).text();
  return (await child.exited) === 0 ? output : null;
}

/** True when `left` is a newer `x.y.z` than `right`; a non-version reads as older. */
function isNewer(left: string, right: string): boolean {
  const split = (value: string) => value.split('.').map((part) => Number.parseInt(part, 10) || 0);
  const [a, b] = [split(left), split(right)];
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const [leftPart, rightPart] = [a[index] ?? 0, b[index] ?? 0];
    if (leftPart !== rightPart) return leftPart > rightPart;
  }
  return false;
}

type Step = {
  id: string;
  /** One line the user reads while the step runs. */
  title: string;
  /** Why `--fast` may leave it out; absent for a step that must always run. */
  optional?: string;
  run: () => Promise<Result>;
};

const steps: Step[] = [
  {
    id: 'tests',
    title: 'every test file: bun test --timeout 30000',
    run: async () =>
      (await exec(['bun', 'test', '--timeout', '30000'])).exitCode === 0
        ? passed()
        : { status: 'failed', detail: 'bun test reported a failing test above' },
  },
  {
    id: 'types',
    title: 'production entrypoints typecheck: tsc -p tsconfig.plugin.json',
    run: async () =>
      (await exec(['bun', 'run', 'typecheck:plugin'])).exitCode === 0
        ? passed()
        : { status: 'failed', detail: 'tsc reported errors above' },
  },
  {
    id: 'sdk',
    title: 'SDK and shimmed-package pins: bb plugin types --check .',
    run: async () => {
      const manifest = (await Bun.file(path.join(root, 'package.json')).json()) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const pin =
        (manifest.devDependencies ?? {})['@get-bb/plugin-sdk'] ?? (manifest.dependencies ?? {})['@get-bb/plugin-sdk'];
      const check = await exec(['bb', 'plugin', 'types', '--check', '.'], { capture: true });
      if (check.exitCode === 0) return passed();
      const host = /host is (\d+(?:\.\d+)*)/i.exec(check.output)?.[1];
      if (!pin || !host) {
        console.log(check.output);
        return { status: 'failed', detail: 'bb plugin types --check failed without naming the pin and the host' };
      }
      // RELEASING.md keeps the pin at the supported BB and checks it with a BB that matches. A newer local
      // BB reports every shimmed package as stale, which says nothing about this plugin's own surface.
      if (isNewer(host, pin))
        return skipped(
          `this bb ships SDK ${host}, newer than the pinned ${pin}; check the pin with a bb that matches it (RELEASING.md)`,
        );
      return {
        status: 'failed',
        detail: `this bb ships SDK ${host}, older than the pinned ${pin}; update bb to check the pin.\n${check.output}`,
      };
    },
  },
  {
    id: 'build',
    title: 'resources and plugin bundles: bun run build:plugin (must not edit a tracked file)',
    run: async () => {
      const before = await trackedChanges();
      const build = await exec(['bun', 'run', 'build:plugin']);
      if (build.exitCode !== 0) return { status: 'failed', detail: 'bb plugin build failed above' };
      const after = await trackedChanges();
      if (before === null || after === null)
        return skipped('not a Git checkout, so tracked-file drift cannot be checked');
      if (before === after) return passed();
      const known = new Set(before.split('\n'));
      const added = after.split('\n').filter((line) => line.length > 0 && !known.has(line));
      return {
        status: 'failed',
        detail:
          `the build changed tracked files, so the committed resources are stale:\n${added.join('\n')}\n` +
          'Run `bun run export:skills` and commit the result. (`AH_REBUILD_SKILL_BUNDLES=1` rebuilds the Mermaid bundle.)',
      };
    },
  },
  {
    id: 'visual',
    title: 'pictures of the changed screens: bun run visual:report',
    run: async () => {
      // The pictures are the point of this step, so a state that cannot be drawn is not a pass. A machine
      // with no browser skips it with that reason; `--strict` counts the skip as a failure. The run is also
      // held to a wall clock: this step once took 300 s because the script waited on a timer it had left live,
      // and a gate that takes five minutes is a gate people skip. `visual:report` polices its own work at
      // 20 s; this kills a run that finished its work and then failed to exit.
      const report = await exec(['bun', 'run', 'visual:report'], { capture: true, timeoutMs: VISUAL_TIMEOUT_MS });
      if (report.timedOut) {
        console.log(report.output);
        return {
          status: 'failed',
          detail: `killed after ${VISUAL_TIMEOUT_MS / 1000} s: the script waited instead of working or exiting`,
        };
      }
      if (report.exitCode === 0) {
        console.log(
          report.output
            .split('\n')
            .filter((line) => line.length > 0)
            .join('\n'),
        );
        return passed();
      }
      if (report.exitCode === 3)
        return skipped(report.output.split('\n')[0]?.replace(/^visual: /, '') ?? 'no browser for the pictures');
      console.log(report.output);
      return { status: 'failed', detail: 'the visual report failed above' };
    },
  },
  {
    id: 'git-install',
    title: 'a clean Git archive builds as BB installs it: bun run test:plugin:git',
    optional: "needs Git and npm's network, and is the release gate on the exact commit",
    run: async () => {
      if (!Bun.which('git') || !Bun.which('npm')) return skipped('git and npm are required for a Git-install build');
      return (await exec(['bun', 'run', 'test:plugin:git'])).exitCode === 0
        ? passed()
        : { status: 'failed', detail: 'the clean-archive build failed above' };
    },
  },
];

const argv = process.argv.slice(2);
const has = (flag: string) => argv.includes(flag);
const optionValue = (flag: string) => {
  const index = argv.indexOf(flag);
  return index >= 0 ? argv[index + 1] : undefined;
};
const strict = has('--strict');
const fast = has('--fast');
const only = optionValue('--only');

if (has('--list')) {
  for (const step of steps) console.log(`${step.id.padEnd(11)} ${step.title}`);
  process.exit(0);
}

const selected = only ? steps.filter((step) => step.id === only) : steps;
if (selected.length === 0) {
  console.error(`Unknown step: ${only}. Steps: ${steps.map((step) => step.id).join(', ')}`);
  process.exit(2);
}

const bunVersion = Bun.version;
const bbVersion = (await exec(['bb', '--version'], { capture: true })).output.trim() || 'not on PATH';
console.log(`Agent Harness checks in ${root}`);
console.log(`bun ${bunVersion} · bb ${bbVersion || 'unknown'}${fast ? ' · --fast' : ''}${strict ? ' · --strict' : ''}`);
console.log('');

const results: Array<{ id: string; result: Result; ms: number }> = [];
const startedAt = performance.now();

for (const [index, step] of selected.entries()) {
  const label = `[${index + 1}/${selected.length}] ${step.id}`;
  console.log(`── ${label} — ${step.title}`);
  const stepStart = performance.now();
  let result: Result;
  if (fast && step.optional) {
    result = skipped(`--fast: ${step.optional}`);
  } else {
    result = await step.run().catch((error: unknown) => ({
      status: 'failed' as const,
      detail: error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error),
    }));
  }
  const ms = performance.now() - stepStart;
  results.push({ id: step.id, result, ms });
  const timing = `${(ms / 1000).toFixed(1)}s`;
  if (result.status === 'passed') console.log(`── ${label} ✓ ${timing}\n`);
  else if (result.status === 'skipped') console.log(`── ${label} SKIPPED (not passed) ${timing} — ${result.detail}\n`);
  else {
    console.log(`── ${label} ✗ FAILED ${timing} — ${result.detail}\n`);
    break;
  }
}

const totalMs = performance.now() - startedAt;
const failed = results.filter((entry) => entry.result.status === 'failed');
const notPassed = results.filter((entry) => entry.result.status === 'skipped');
const notRun = selected.slice(results.length).map((step) => step.id);

console.log(`Ran ${results.length} of ${selected.length} steps in ${(totalMs / 1000).toFixed(1)}s, one after another:`);
for (const { id, result, ms } of results) {
  console.log(
    `  ${result.status === 'passed' ? 'pass' : result.status === 'skipped' ? 'skip' : 'FAIL'}  ${id.padEnd(11)} ${(ms / 1000).toFixed(1)}s` +
      (result.status === 'skipped' ? `  — ${result.detail}` : ''),
  );
}

if (failed.length > 0) {
  console.log(
    `\nFAILED: ${failed.map((entry) => entry.id).join(', ')}.${notRun.length ? ` Not run: ${notRun.join(', ')}.` : ''}`,
  );
  process.exit(1);
}
if (notPassed.length > 0) {
  const reason = `\nNOT PASSED: ${notPassed.map((entry) => entry.id).join(', ')}. ${strict ? 'This is a failure under --strict.' : 'Fix or judge each one before a release; --strict makes it a failure.'}`;
  console.log(reason);
  if (strict) process.exit(1);
}
console.log(notPassed.length > 0 ? '\nAll other steps passed.' : '\nAll steps passed.');
