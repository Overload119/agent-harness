#!/usr/bin/env bun

/**
 * Version branches, the permanent trial checkout, and the release.
 *
 * A candidate version lives on `release/<version>`, never on a branch named like the tag: a branch
 * `v0.7.2` would block the tag `v0.7.2`. Worktrees for the work that goes into a version branch use
 * `--base-branch` from that branch (or `refs/heads/release/<version>` before it is pushed). Those
 * worktrees are temporary, so the trial install never runs from one: `worktree` makes a permanent
 * checkout, and every trial command refuses a path under BB's managed worktree directory.
 *
 * `trial:install` switches BB's source for this plugin to that checkout and writes down the source it
 * replaced before it installs; `trial:restore` puts the recorded source back. Neither action is
 * implicit: a source switch changes the plugin the user's BB runs, so both need `--yes`.
 *
 * `release` refuses unsafe states: a dirty tree, a branch that is not `release/<version>`, a tag the
 * version would collide with, a `main` that has commits the branch lacks, an empty changelog section,
 * and a missing `--yes`. `--dry-run` prints every command and runs only reads. The gate is
 * `bun run test:all --strict`; the merge is `--ff-only` so `main` keeps a linear history. After the
 * push, `bb plugin publish --check` reports what the marketplace listing still needs; that check never
 * publishes, and its warnings do not fail a release that already reached GitHub.
 *
 * Every path is resolved from this file, so the same command works from the main checkout and from a
 * worktree. State lives in the main checkout's ignored `.agent-harness/` directory.
 */

import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';

export type ExecResult = { exitCode: number; stdout: string; stderr: string };
export type ExecOptions = { cwd?: string; inherit?: boolean };
export type Exec = (command: string[], options?: ExecOptions) => Promise<ExecResult>;
export type Context = { root: string; exec: Exec; out: (line: string) => void; dryRun: boolean };

export class ReleaseError extends Error {}

export function refuse(message: string): never {
  throw new ReleaseError(message);
}

const PLUGIN_ID = 'agent-harness';
const MAIN_BRANCH = 'main';
const RELEASE_BRANCH_PREFIX = 'release/';
const UNRELEASED = '## [Unreleased]';
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

// ── Versions and names ────────────────────────────────────────────────────────────────────────────

export function isValidVersion(value: string): boolean {
  return SEMVER.test(value);
}

export function parseVersion(value: string): [number, number, number] | null {
  const match = SEMVER.exec(value);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** Negative when `left` is older than `right`, zero when equal, positive when newer. */
export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left) ?? [0, 0, 0];
  const b = parseVersion(right) ?? [0, 0, 0];
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

/** The newest `vX.Y.Z` tag, ignoring anything else the repository tags. */
export function latestReleaseTag(tags: string[]): string | null {
  let newest: string | null = null;
  for (const raw of tags) {
    const tag = raw.trim();
    if (!tag.startsWith('v')) continue;
    const version = tag.slice(1);
    if (!isValidVersion(version)) continue;
    if (newest === null || compareVersions(version, newest.slice(1)) > 0) newest = tag;
  }
  return newest;
}

export function releaseBranch(version: string): string {
  return `${RELEASE_BRANCH_PREFIX}${version}`;
}

export function releaseTag(version: string): string {
  return `v${version}`;
}

/** The version a `release/<version>` branch carries, or null for any other branch name. */
export function versionFromBranch(branch: string): string | null {
  if (!branch.startsWith(RELEASE_BRANCH_PREFIX)) return null;
  const version = branch.slice(RELEASE_BRANCH_PREFIX.length);
  return isValidVersion(version) ? version : null;
}

/** The permanent trial checkout sits beside the repository, not inside it. */
export function defaultTrialDir(root: string, version: string): string {
  return path.join(path.dirname(root), `${path.basename(root)}-${version}`);
}

/**
 * True for a path BB created and will delete: its environment worktrees live under
 * `<bb data dir>/plugins/environment-git-worktree/host-data/worktrees/<env>-<n>/<repo>`.
 * A plugin installed from one is installed from a path that later disappears.
 */
export function isBbManagedWorktree(dir: string): boolean {
  const normalized = path.resolve(dir).split(path.sep).join('/');
  return (
    /\/\.bb\/plugins\/[^/]+\/host-data\/worktrees\//.test(normalized) || /\/host-data\/worktrees\//.test(normalized)
  );
}

// ── Git reads ─────────────────────────────────────────────────────────────────────────────────────

export type WorktreeEntry = { path: string; branch: string | null; detached: boolean; bare: boolean };

export function parseWorktrees(porcelain: string): WorktreeEntry[] {
  const entries: WorktreeEntry[] = [];
  let current: WorktreeEntry | null = null;
  for (const line of porcelain.split('\n')) {
    if (line.startsWith('worktree ')) {
      if (current) entries.push(current);
      current = { path: line.slice('worktree '.length), branch: null, detached: false, bare: false };
      continue;
    }
    if (!current) continue;
    if (line.startsWith('branch ')) current.branch = line.slice('branch '.length).trim();
    else if (line === 'detached') current.detached = true;
    else if (line === 'bare') current.bare = true;
  }
  if (current) entries.push(current);
  return entries;
}

export function findWorktreeForBranch(entries: WorktreeEntry[], branch: string): WorktreeEntry | undefined {
  const reference = branch.startsWith('refs/') ? branch : `refs/heads/${branch}`;
  return entries.find((entry) => entry.branch === reference);
}

/** Run a command, and turn a spawn failure (a missing binary) into a refusal with the command named. */
async function runCommand(ctx: Context, command: string[], options: { cwd?: string; inherit?: boolean } = {}) {
  try {
    return await ctx.exec(command, options);
  } catch (error) {
    refuse(`\`${command[0]}\` could not run: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function git(
  ctx: Context,
  args: string[],
  options: { cwd?: string; allowFailure?: boolean } = {},
): Promise<string> {
  const cwd = options.cwd ?? ctx.root;
  const result = await runCommand(ctx, ['git', ...args], { cwd });
  if (result.exitCode !== 0 && !options.allowFailure) {
    refuse(`\`git ${args.join(' ')}\` failed in ${cwd}:\n${(result.stderr || result.stdout).trim()}`);
  }
  return result.stdout.trim();
}

async function gitSucceeds(ctx: Context, args: string[], cwd?: string): Promise<boolean> {
  const result = await runCommand(ctx, ['git', ...args], { cwd: cwd ?? ctx.root });
  return result.exitCode === 0;
}

/** The main checkout: the worktree that owns `.git`, found from any worktree of the repository. */
export async function primaryRoot(ctx: Context): Promise<string> {
  const common = await git(ctx, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { allowFailure: true });
  if (!common) return ctx.root;
  const resolved = path.isAbsolute(common) ? common : path.resolve(ctx.root, common);
  return path.dirname(resolved);
}

async function samePath(left: string, right: string): Promise<boolean> {
  const resolve = async (value: string) => {
    try {
      return await realpath(value);
    } catch {
      return path.resolve(value);
    }
  };
  return (await resolve(left)) === (await resolve(right));
}

async function manifestVersion(root: string): Promise<string> {
  const text = await readFile(path.join(root, 'package.json'), 'utf8');
  const manifest = JSON.parse(text) as { name?: string; version?: string };
  if (manifest.name !== 'bb-plugin-agent-harness') {
    refuse(`${root}/package.json is not the Agent Harness plugin (name ${String(manifest.name)}).`);
  }
  if (!manifest.version || !isValidVersion(manifest.version)) {
    refuse(`${root}/package.json has no plain x.y.z version.`);
  }
  return manifest.version;
}

// ── Changelog ─────────────────────────────────────────────────────────────────────────────────────

/** The body under `## [Unreleased]`, without the heading, or '' when it is still empty. */
export function unreleasedBody(changelog: string): string {
  const start = changelog.indexOf(UNRELEASED);
  if (start < 0) return '';
  const from = start + UNRELEASED.length;
  const next = changelog.indexOf('\n## ', from);
  return (next < 0 ? changelog.slice(from) : changelog.slice(from, next)).trim();
}

export function changelogSection(options: { version: string; date: string; url: string | null; body: string }): string {
  const link = options.url ? `[${options.version}](${options.url})` : `[${options.version}]`;
  return `## ${link} — ${options.date}\n\n${options.body.trim()}`;
}

/**
 * Put the version's section under a fresh empty `## [Unreleased]` heading. An empty Unreleased heading
 * stays, so the next version has a place to collect its notes.
 */
export function updateChangelog(
  changelog: string,
  options: { version: string; date: string; url: string | null; body: string },
): string {
  const start = changelog.indexOf(UNRELEASED);
  if (start < 0) refuse('CHANGELOG.md has no "## [Unreleased]" heading to put this version under.');
  const next = changelog.indexOf('\n## ', start + UNRELEASED.length);
  const section = changelogSection(options);
  // Running the release again after an interrupted attempt must not add the section twice, even on a
  // later date.
  if (changelogHasVersion(changelog, options.version)) return changelog;
  const before = changelog.slice(0, start);
  const after = next < 0 ? '' : changelog.slice(next);
  return `${before}${UNRELEASED}\n\n${section}\n${after || '\n'}`;
}

/** True when the changelog already has a heading for this version, at any date. */
export function changelogHasVersion(changelog: string, version: string): boolean {
  return new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\]`, 'm').test(changelog);
}

export function releaseUrl(remote: string, version: string): string | null {
  const match = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?$/.exec(remote.trim());
  if (!match) return null;
  return `https://github.com/${match[1]}/${match[2]}/releases/tag/v${version}`;
}

// ── Mutations ────────────────────────────────────────────────────────────────────────────────────

async function mutate(ctx: Context, command: string[], options: { cwd?: string; label: string }): Promise<void> {
  const cwd = options.cwd ?? ctx.root;
  ctx.out(`  $ ${command.join(' ')}  (${options.label})`);
  if (ctx.dryRun) return;
  const result = await runCommand(ctx, command, { cwd });
  if (result.exitCode !== 0) {
    refuse(`\`${command.join(' ')}\` failed in ${cwd}:\n${(result.stderr || result.stdout).trim()}`);
  }
}

async function writeInCheckout(ctx: Context, file: string, content: string, label: string): Promise<void> {
  if (ctx.dryRun) {
    ctx.out(`  would write ${file}  (${label})`);
    return;
  }
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

// ── start ───────────────────────────────────────────────────────────────────────────────────────

export type StartOptions = { version: string; from: string; push: boolean; switchBranch: boolean };

/**
 * Create `release/<version>` without checking it out, so one permanent checkout can own the branch.
 * Checking it out here would block `worktree` from using it.
 */
export async function start(ctx: Context, options: StartOptions): Promise<{ branch: string; from: string }> {
  const { version } = options;
  if (!isValidVersion(version)) refuse(`${version} is not a version like 0.7.2.`);
  const branch = releaseBranch(version);
  const tag = releaseTag(version);

  if (!(await gitSucceeds(ctx, ['show-ref', '--verify', '--quiet', `refs/heads/${MAIN_BRANCH}`]))) {
    refuse(`This repository has no ${MAIN_BRANCH} branch; the version-branch flow needs ${MAIN_BRANCH}, not master.`);
  }
  if (await gitSucceeds(ctx, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])) {
    refuse(`Branch ${branch} already exists. Continue it with \`bun run release:worktree ${version}\`.`);
  }
  if (await gitSucceeds(ctx, ['show-ref', '--verify', '--quiet', `refs/tags/${tag}`])) {
    refuse(`Tag ${tag} already exists. A published tag is never moved; pick a higher version.`);
  }

  const tags = (await git(ctx, ['tag', '--list', 'v*'])).split('\n');
  const latest = latestReleaseTag(tags);
  if (latest && compareVersions(version, latest.slice(1)) <= 0) {
    refuse(`${version} is not newer than ${latest}. A release version must be higher than the newest tag.`);
  }

  const dirty = await git(ctx, ['status', '--porcelain']);
  if (dirty)
    refuse(`The checkout is not clean:\n${dirty}\nCommit or stash these changes before starting a version branch.`);

  const from = options.from || MAIN_BRANCH;
  if (!(await gitSucceeds(ctx, ['rev-parse', '--verify', '--quiet', `${from}^{commit}`]))) {
    refuse(`\`${from}\` is not a commit in this repository.`);
  }

  const localMain = await git(ctx, ['rev-parse', '--verify', '--quiet', `refs/heads/${MAIN_BRANCH}`], {
    allowFailure: true,
  });
  const remoteMain = await git(ctx, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${MAIN_BRANCH}`], {
    allowFailure: true,
  });
  if (localMain && remoteMain && localMain !== remoteMain) {
    ctx.out(
      `note: local ${MAIN_BRANCH} and origin/${MAIN_BRANCH} differ. Fetch and pass --from origin/${MAIN_BRANCH} if the\n` +
        `      candidate must start at the published ${MAIN_BRANCH}.`,
    );
  }

  ctx.out(`Version branch ${branch} from ${from}`);
  await mutate(ctx, ['git', 'branch', branch, from], { label: 'create the version branch' });
  if (options.push) {
    if (!(await gitSucceeds(ctx, ['remote', 'get-url', 'origin']))) {
      refuse('There is no origin remote to push the version branch to.');
    }
    await mutate(ctx, ['git', 'push', '--set-upstream', 'origin', `refs/heads/${branch}`], {
      label: 'publish the version branch',
    });
  }
  if (options.switchBranch) {
    ctx.out(
      `note: checking out ${branch} here means this checkout owns it; \`release:worktree\` will refuse to check it out\n` +
        '      a second time. Use this when the checkout is itself the permanent trial checkout.',
    );
    await mutate(ctx, ['git', 'switch', branch], { label: 'check out the version branch' });
  }

  const tagArgs = latest ? [`${latest}..${from}`] : ['-20', from];
  const commits = await git(ctx, ['log', '--oneline', '--no-decorate', ...tagArgs], { allowFailure: true });
  if (commits) {
    ctx.out(`\nCommits in this candidate${latest ? ` since ${latest}` : ''}:`);
    for (const line of commits.split('\n')) ctx.out(`  ${line}`);
  }

  ctx.out(`
Next:
  1. Update AGENTS.md in this branch if the work adds or changes a standing convention. It ships with the
     plugin, so it is part of the candidate, not a note for later.
  2. bun run release:worktree ${version}      permanent trial checkout at ${defaultTrialDir(ctx.root, version)}
  3. Port the worktree branches into ${branch} in that checkout: git cherry-pick <branch>, or git merge <branch>.
     Do not copy files.
  4. Worktrees for new work branch from ${branch}:
     bb thread spawn … --base-branch refs/heads/${branch}   (--base-branch uses origin/<name> unless refs/heads/ is given)
${options.push ? '' : `     Push it to use the plain name: git push --set-upstream origin ${branch}\n`}  5. bun run release:trial ${version}          build and install it for the trial
  6. bun run release                           run in the trial checkout when the trial is approved`);

  return { branch, from };
}

// ── worktree ────────────────────────────────────────────────────────────────────────────────────

export type WorktreeOptions = { version: string; dir?: string };

/** Create the permanent checkout that owns the version branch and prepares it with `bun install`. */
export async function worktree(ctx: Context, options: WorktreeOptions): Promise<{ dir: string }> {
  const { version } = options;
  if (!isValidVersion(version)) refuse(`${version} is not a version like 0.7.2.`);
  const branch = releaseBranch(version);
  const dir = options.dir ? path.resolve(ctx.root, options.dir) : defaultTrialDir(ctx.root, version);

  if (isBbManagedWorktree(dir)) {
    refuse(
      `Refusing ${dir}: BB deletes its own worktrees, so a plugin installed from there would stop working.\n` +
        'Choose a permanent path with --dir, outside .bb/plugins/…/host-data/worktrees/.',
    );
  }
  if (await Bun.file(path.join(dir, 'package.json')).exists()) {
    refuse(`${dir} already holds a checkout. Use it, or choose another directory with --dir.`);
  }

  if (!(await gitSucceeds(ctx, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]))) {
    refuse(`Branch ${branch} does not exist. Create it first: bun run release:start ${version}`);
  }

  const entries = parseWorktrees(await git(ctx, ['worktree', 'list', '--porcelain']));
  const owner = findWorktreeForBranch(entries, branch);
  if (owner && !(await samePath(owner.path, ctx.root))) {
    ctx.out(`note: ${branch} is already checked out at ${owner.path}. That checkout is the trial checkout.`);
    return { dir: owner.path };
  }
  if (owner) {
    ctx.out(`note: this checkout already owns ${branch}; no second worktree is needed.`);
    return { dir: ctx.root };
  }

  ctx.out(`Permanent trial checkout ${dir} on ${branch}`);
  await mutate(ctx, ['git', 'worktree', 'add', dir, branch], { label: 'add the permanent checkout' });
  await mutate(ctx, ['bun', 'install'], { cwd: dir, label: 'install dependencies in the trial checkout' });
  ctx.out(
    `\n${dir} is permanent. BB never deletes it, so it is the only place to install this plugin from for a trial.\n` +
      'Do not install from a .bb/plugins/…/host-data/worktrees path.',
  );
  return { dir };
}

// ── trial install and restore ──────────────────────────────────────────────────────────────────

export type PluginSource = { requested: string; resolved?: string };
export type TrialState = {
  version: string;
  trialDir: string;
  previousRequested: string | null;
  installedAt: string;
};

export function trialStatePath(root: string): string {
  return path.join(root, '.agent-harness', 'release-trial.json');
}

export async function readTrialState(root: string): Promise<TrialState | null> {
  const file = Bun.file(trialStatePath(root));
  if (!(await file.exists())) return null;
  try {
    return (await file.json()) as TrialState;
  } catch {
    refuse(`${trialStatePath(root)} is not readable JSON, so the previous source is unknown.`);
  }
}

async function pluginSource(ctx: Context): Promise<PluginSource | null> {
  const result = await runCommand(ctx, ['bb', 'plugin', 'source', PLUGIN_ID, '--json']);
  if (result.exitCode !== 0) {
    const text = `${result.stderr}${result.stdout}`.toLowerCase();
    if (text.includes('not installed') || text.includes('no plugin')) return null;
    refuse(`\`bb plugin source ${PLUGIN_ID} --json\` failed:\n${(result.stderr || result.stdout).trim()}`);
  }
  const parsed = JSON.parse(result.stdout) as { requested?: string };
  if (!parsed.requested) refuse(`bb did not report a source for ${PLUGIN_ID}; inspect \`bb plugin list\`.`);
  return { requested: parsed.requested, resolved: (parsed as { resolved?: string }).resolved };
}

async function installedFrom(ctx: Context, dir: string): Promise<{ ok: boolean; detail: string }> {
  const source = await pluginSource(ctx);
  if (!source) return { ok: false, detail: `${PLUGIN_ID} is not installed` };
  const expected = `path:${dir}`;
  const requested = source.requested.startsWith('path:') ? source.requested.slice('path:'.length) : null;
  if (!requested || !(await samePath(requested, dir))) {
    return { ok: false, detail: `bb reports ${source.requested}, not ${expected}` };
  }
  const list = await runCommand(ctx, ['bb', 'plugin', 'list', '--json']);
  if (list.exitCode !== 0) return { ok: false, detail: 'bb plugin list --json failed' };
  const inventory = JSON.parse(list.stdout) as {
    plugins?: Array<{ id: string; status: string; rootDir: string }>;
  };
  const installed = (inventory.plugins ?? []).find((plugin) => plugin.id === PLUGIN_ID);
  if (!installed) return { ok: false, detail: `${PLUGIN_ID} is not in bb plugin list` };
  if (installed.status !== 'running') return { ok: false, detail: `${PLUGIN_ID} is ${installed.status}, not running` };
  if (!(await samePath(installed.rootDir, dir))) {
    return { ok: false, detail: `bb runs it from ${installed.rootDir}, not ${dir}` };
  }
  return { ok: true, detail: `running from ${dir}` };
}

export type TrialInstallOptions = { version: string; dir?: string; yes: boolean };

/**
 * Build the candidate in its permanent checkout and point BB at it. The previous source is saved before
 * the install, so `trial:restore` can always put it back.
 */
export async function trialInstall(
  ctx: Context,
  options: TrialInstallOptions,
): Promise<{ dir: string; previous: string | null }> {
  const { version } = options;
  if (!isValidVersion(version)) refuse(`${version} is not a version like 0.7.2.`);
  const dir = options.dir ? path.resolve(ctx.root, options.dir) : defaultTrialDir(ctx.root, version);

  if (isBbManagedWorktree(dir)) {
    refuse(
      `Refusing ${dir}: it is a BB-managed worktree, and BB deletes it. Install from a permanent checkout\n` +
        `(bun run release:worktree ${version}).`,
    );
  }
  if (!(await Bun.file(path.join(dir, 'package.json')).exists())) {
    refuse(`${dir} is not a checkout. Create it with \`bun run release:worktree ${version}\`.`);
  }
  const checkoutBranch = await git(ctx, ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir });
  if (checkoutBranch !== releaseBranch(version)) {
    refuse(`${dir} is on ${checkoutBranch}, not ${releaseBranch(version)}.`);
  }
  if (!options.yes && !ctx.dryRun) {
    refuse(
      'This switches the plugin source in your running BB to the candidate build. Nothing changes without\n' +
        '`--yes`, and `bun run release:trial-restore` puts the previous source back.\n' +
        `Add --yes to install ${dir}.`,
    );
  }

  const previous = await pluginSource(ctx);
  const root = await primaryRoot(ctx);
  const state: TrialState = {
    version,
    trialDir: dir,
    previousRequested: previous?.requested ?? null,
    installedAt: new Date().toISOString(),
  };

  ctx.out(`Trial install from ${dir}`);
  ctx.out(`  previous source: ${state.previousRequested ?? '(not installed)'}`);
  if (!ctx.dryRun) {
    await mkdir(path.dirname(trialStatePath(root)), { recursive: true });
    await writeFile(trialStatePath(root), `${JSON.stringify(state, null, 2)}\n`);
  }
  ctx.out(`  ${ctx.dryRun ? 'would save' : 'saved'} ${trialStatePath(root)}`);

  await mutate(ctx, ['bun', 'install', '--frozen-lockfile'], {
    cwd: dir,
    label: 'install from the committed lockfile',
  });
  await mutate(ctx, ['bun', 'run', 'build:plugin'], { cwd: dir, label: 'build the plugin' });
  await mutate(ctx, ['bb', 'plugin', 'install', dir, '--yes', '--json'], { label: 'switch BB to this checkout' });

  if (!ctx.dryRun) {
    const check = await installedFrom(ctx, dir);
    if (!check.ok) {
      refuse(
        `BB did not switch to ${dir}: ${check.detail}.\n` +
          `Run \`bun run release:trial-restore\` to put ${state.previousRequested ?? 'the previous source'} back.\n` +
          'If bb refuses a path source over a git: source, do not run `bb plugin remove`: that deletes the\n' +
          'plugin settings and storage. Decide the source switch first.',
      );
    }
    ctx.out(`  ${check.detail}`);
  }

  ctx.out(`
Trial running. Work in ${dir}; rebuild and reinstall with the same command after each change.
When you are done, put the previous source back:
  bun run release:trial-restore`);
  return { dir, previous: state.previousRequested };
}

export type TrialRestoreOptions = { yes: boolean };

/** Put back the source recorded by the last trial install, and drop the record. */
export async function trialRestore(ctx: Context, options: TrialRestoreOptions): Promise<{ restored: string | null }> {
  const root = await primaryRoot(ctx);
  const state = await readTrialState(root);
  if (!state) refuse(`No trial is recorded in ${trialStatePath(root)}; nothing to restore.`);
  if (!options.yes && !ctx.dryRun) {
    refuse('Restoring changes the plugin source in your running BB. Add --yes once the trial is over.');
  }
  if (!state.previousRequested) {
    refuse(
      `${PLUGIN_ID} was not installed before the trial, so there is no previous source to restore.\n` +
        `Leave it installed from ${state.trialDir}, or remove it yourself; removal deletes its settings.`,
    );
  }

  ctx.out(`Restoring ${state.previousRequested}`);
  await mutate(ctx, ['bb', 'plugin', 'install', state.previousRequested, '--yes', '--json'], {
    label: 'switch BB back to the recorded source',
  });
  if (!ctx.dryRun) {
    const source = await pluginSource(ctx);
    if (!source || source.requested !== state.previousRequested) {
      refuse(
        `bb reports ${source?.requested ?? 'no source'}, not ${state.previousRequested}. The record is kept;\n` +
          `inspect \`bb plugin source ${PLUGIN_ID}\` before retrying.`,
      );
    }
    const file = trialStatePath(root);
    await writeFile(file, `${JSON.stringify({ ...state, restoredAt: new Date().toISOString() }, null, 2)}\n`);
    ctx.out(`  restored ${source.requested}; the record stays at ${file} for reference`);
  }
  return { restored: state.previousRequested };
}

// ── release ────────────────────────────────────────────────────────────────────────────────────

export type ReleaseOptions = { yes: boolean; notesFile?: string; date: string };

export type ReleaseOutcome = {
  version: string;
  tag: string;
  commit: string;
  notesPath: string;
  marketplace: { passed: boolean; output: string } | null;
};

export async function release(ctx: Context, options: ReleaseOptions): Promise<ReleaseOutcome> {
  const branch = await git(ctx, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const version = versionFromBranch(branch);
  if (!version) {
    refuse(
      `This checkout is on ${branch}. A release runs from release/<version>; check the candidate out with\n` +
        '`bun run release:worktree <version>` and run the release there.',
    );
  }
  if (!options.yes && !ctx.dryRun) {
    refuse(
      'A release merges to main, tags, pushes and creates a GitHub release. Inspect it with --dry-run first,\n' +
        'then add --yes.',
    );
  }

  const dirty = await git(ctx, ['status', '--porcelain']);
  if (dirty) refuse(`The release checkout is not clean:\n${dirty}`);

  const tag = releaseTag(version);
  const entries = parseWorktrees(await git(ctx, ['worktree', 'list', '--porcelain']));
  const mainWorktree = findWorktreeForBranch(entries, MAIN_BRANCH);
  if (!mainWorktree) {
    refuse(
      `No worktree has ${MAIN_BRANCH} checked out, so there is nowhere to fast-forward the merge.\n` +
        `Keep ${MAIN_BRANCH} checked out in the main checkout (\`git -C <main checkout> switch ${MAIN_BRANCH}\`) and\n` +
        'run the release from the version branch checkout.',
    );
  }
  if (await samePath(mainWorktree.path, ctx.root)) {
    refuse(`This checkout owns ${MAIN_BRANCH}. Run the release from the release/<version> checkout.`);
  }
  const mainDirty = await git(ctx, ['status', '--porcelain'], { cwd: mainWorktree.path });
  if (mainDirty) refuse(`${mainWorktree.path} (${MAIN_BRANCH}) is not clean:\n${mainDirty}`);

  if (!(await gitSucceeds(ctx, ['merge-base', '--is-ancestor', `refs/heads/${MAIN_BRANCH}`, 'HEAD']))) {
    refuse(
      `${MAIN_BRANCH} has commits that ${branch} does not have. Bring them in first, in this checkout:\n` +
        `  git merge refs/heads/${MAIN_BRANCH}\n` +
        'Resolve any conflict, run the gate again, and then release.',
    );
  }

  const tags = (await git(ctx, ['tag', '--list', 'v*'])).split('\n');
  const latest = latestReleaseTag(tags);
  if (latest && compareVersions(version, latest.slice(1)) <= 0) {
    refuse(`${version} is not newer than ${latest}; a release version must be higher than the newest tag.`);
  }
  if (tags.map((entry) => entry.trim()).includes(tag)) {
    refuse(`Tag ${tag} already exists locally. A published tag is never moved; release a higher version.`);
  }
  const remoteTag = await runCommand(ctx, ['git', 'ls-remote', '--tags', '--refs', 'origin', `refs/tags/${tag}`], {
    cwd: ctx.root,
  });
  if (remoteTag.exitCode !== 0) {
    refuse(`Could not check origin for ${tag}:\n${(remoteTag.stderr || remoteTag.stdout).trim()}`);
  }
  if (remoteTag.stdout.trim()) refuse(`Tag ${tag} already exists on origin. Never move a published tag.`);

  const changelogPath = path.join(ctx.root, 'CHANGELOG.md');
  const changelog = await readFile(changelogPath, 'utf8');
  const body = options.notesFile
    ? (await readFile(path.resolve(ctx.root, options.notesFile), 'utf8')).trim()
    : unreleasedBody(changelog);
  if (!body) {
    refuse(
      'CHANGELOG.md has no notes under "## [Unreleased]" and no --notes-file was given.\n' +
        'Write the user-visible changes, removals, compatibility and upgrade steps first.',
    );
  }

  const remote = await git(ctx, ['remote', 'get-url', 'origin'], { allowFailure: true });
  const url = remote ? releaseUrl(remote, version) : null;
  const updatedChangelog = updateChangelog(changelog, { version, date: options.date, url, body });
  const notesPath = path.join(ctx.root, '.agent-harness', `release-notes-${tag}.md`);

  const packageVersion = await manifestVersion(ctx.root);
  if (compareVersions(packageVersion, version) > 0) {
    refuse(`package.json is ${packageVersion}, newer than ${branch}. Check the branch and the version policy.`);
  }
  const needsVersionBump = compareVersions(packageVersion, version) < 0;
  const needsChangelog = updatedChangelog !== changelog;
  const needsCommit = needsVersionBump || needsChangelog;

  ctx.out(
    `Release ${version} from ${branch}\n` +
      `  main checkout: ${mainWorktree.path}\n` +
      `  newest tag:    ${latest ?? '(none)'}\n` +
      `  package.json:  ${packageVersion}${needsVersionBump ? ` → ${version}` : ''}\n` +
      `  changelog:     ${needsChangelog ? `a ${version} section under [Unreleased]` : 'already has this section'}`,
  );

  if (needsVersionBump) {
    await mutate(ctx, ['npm', 'version', version, '--no-git-tag-version', '--ignore-scripts'], {
      cwd: ctx.root,
      label: 'bump package.json and package-lock.json',
    });
  }
  if (needsChangelog) await writeInCheckout(ctx, changelogPath, updatedChangelog, `changelog section ${version}`);
  await writeInCheckout(ctx, notesPath, `${body}\n`, 'release notes for gh release create');

  if (needsCommit) {
    await mutate(ctx, ['git', 'add', '--', 'package.json', 'package-lock.json', 'bun.lock', 'CHANGELOG.md'], {
      label: 'stage the release metadata',
    });
    if (ctx.dryRun) {
      ctx.out(`  $ git commit -m "Release Agent Harness v${version}"  (release metadata, if anything changed)`);
    } else {
      const staged = await git(ctx, ['diff', '--cached', '--name-only']);
      if (staged) {
        await mutate(ctx, ['git', 'commit', '-m', `Release Agent Harness v${version}`], {
          label: 'commit the release metadata',
        });
      } else {
        ctx.out('  nothing staged; the release commit already exists');
      }
    }
  }

  // The gate runs on the commit that will be tagged, so version metadata cannot slip in unverified.
  ctx.out('\nRelease gate on the release commit: bun run test:all --strict');
  if (ctx.dryRun) {
    ctx.out('  skipped in a dry run; the real run executes it and stops on the first failure');
  } else {
    const gate = await runCommand(ctx, ['bun', 'run', 'test:all', '--strict'], { cwd: ctx.root, inherit: true });
    if (gate.exitCode !== 0) refuse('The release gate failed above. Fix it and rerun the release.');
    const afterGate = await git(ctx, ['status', '--porcelain']);
    if (afterGate)
      refuse(`The gate left changes in the release checkout:\n${afterGate}\nCommit or revert them before tagging.`);
  }

  const releaseRevision = await git(ctx, ['rev-parse', 'HEAD']);

  ctx.out(`\nMerge ${branch} into ${MAIN_BRANCH} (fast-forward only)`);
  await mutate(ctx, ['git', 'merge', '--ff-only', branch], {
    cwd: mainWorktree.path,
    label: `update ${MAIN_BRANCH} to the gated commit`,
  });
  if (!ctx.dryRun) {
    const mainHead = await git(ctx, ['rev-parse', 'HEAD'], { cwd: mainWorktree.path });
    const checkoutHead = await git(ctx, ['rev-parse', 'HEAD']);
    if (mainHead !== checkoutHead) {
      refuse(
        `${MAIN_BRANCH} is at ${mainHead}, not ${checkoutHead}. A release must be a fast-forward so the tagged\n` +
          'commit is the gated commit. Inspect both checkouts before retrying.',
      );
    }
    ctx.out(`  ${MAIN_BRANCH} is at ${mainHead}`);
  }

  ctx.out(`\nTag ${tag} and publish`);
  const tagTarget = ctx.dryRun ? '<the release commit>' : releaseRevision;
  await mutate(ctx, ['git', 'tag', '-a', tag, '-m', `Release v${version}`, tagTarget], {
    cwd: ctx.root,
    label: 'annotated tag on the gated commit',
  });
  if (!ctx.dryRun) {
    const tagTarget = await git(ctx, ['rev-parse', `refs/tags/${tag}^{commit}`]);
    if (tagTarget !== releaseRevision) refuse(`${tag} points at ${tagTarget}, not ${releaseRevision}.`);
  }
  await mutate(
    ctx,
    [
      'git',
      'push',
      '--atomic',
      'origin',
      `refs/heads/${MAIN_BRANCH}:refs/heads/${MAIN_BRANCH}`,
      `refs/tags/${tag}:refs/tags/${tag}`,
    ],
    { cwd: mainWorktree.path, label: 'push main and the tag together' },
  );
  if (!ctx.dryRun) {
    const published = await git(ctx, ['ls-remote', '--tags', 'origin', `refs/tags/${tag}^{}`], { allowFailure: true });
    if (!published.includes(releaseRevision)) {
      ctx.out(
        `  warning: origin did not report ${tag} at ${releaseRevision} yet; confirm with git ls-remote before retrying`,
      );
    }
  }
  await mutate(
    ctx,
    ['gh', 'release', 'create', tag, '--verify-tag', '--title', `Agent Harness v${version}`, '--notes-file', notesPath],
    { cwd: mainWorktree.path, label: 'GitHub release from the changelog notes' },
  );

  ctx.out('\nMarketplace listing check: bb plugin publish --check .');
  let marketplace: { passed: boolean; output: string } | null = null;
  if (ctx.dryRun) {
    ctx.out('  skipped in a dry run; the listing appears only after the repository has the bb-plugin topic');
  } else {
    const check = await runCommand(ctx, ['bb', 'plugin', 'publish', '--check', '.'], { cwd: mainWorktree.path });
    marketplace = { passed: check.exitCode === 0, output: `${check.stdout}${check.stderr}` };
    for (const line of marketplace.output.trim().split('\n')) {
      if (line.trim()) ctx.out(`  ${line}`);
    }
    if (!marketplace.passed) {
      ctx.out('  the listing check did not pass; it never publishes, and the release above already reached GitHub');
    }
  }

  ctx.out(`
Released ${tag} at ${releaseRevision}.
  release:     ${url ?? `https://github.com/<owner>/<repo>/releases/tag/${tag}`}
  trial:       bun run release:trial-restore   (put BB's previous source back)
  marketplace: the listing reads the tag; the repository needs the bb-plugin topic once
`);
  return { version, tag, commit: releaseRevision, notesPath, marketplace };
}

// ── status ─────────────────────────────────────────────────────────────────────────────────────

export async function status(ctx: Context): Promise<void> {
  const root = await primaryRoot(ctx);
  const branch = await git(ctx, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFailure: true });
  const packageVersion = await manifestVersion(ctx.root);
  const tags = (await git(ctx, ['tag', '--list', 'v*'], { allowFailure: true })).split('\n');
  const latest = latestReleaseTag(tags);
  const entries = parseWorktrees(await git(ctx, ['worktree', 'list', '--porcelain'], { allowFailure: true }));
  const state = await readTrialState(root);
  const source = await pluginSource(ctx).catch(() => null);

  ctx.out(`Agent Harness in ${ctx.root}`);
  ctx.out(`  branch:          ${branch || '(detached)'}`);
  ctx.out(`  package version: ${packageVersion}`);
  ctx.out(`  newest tag:      ${latest ?? '(none)'}`);
  const candidates = entries.filter((entry) => entry.branch?.startsWith('refs/heads/release/'));
  ctx.out(`  version branches:${candidates.length ? '' : ' none'}`);
  for (const entry of candidates) ctx.out(`    ${entry.branch?.slice('refs/heads/'.length)} at ${entry.path}`);
  ctx.out(`  trial record:    ${state ? `${state.version} at ${state.trialDir} (${state.installedAt})` : 'none'}`);
  ctx.out(`  BB source:       ${source ? source.requested : '(plugin not installed)'}`);
  if (state && isBbManagedWorktree(state.trialDir)) {
    ctx.out('  warning: the recorded trial path is a BB-managed worktree; reinstall from a permanent checkout');
  }
}

// ── CLI ────────────────────────────────────────────────────────────────────────────────────────

export type Command = 'start' | 'worktree' | 'trial:install' | 'trial:restore' | 'release' | 'status' | 'help';

export type CliOptions = {
  command: Command;
  version?: string;
  dir?: string;
  from: string;
  push: boolean;
  switchBranch: boolean;
  yes: boolean;
  dryRun: boolean;
  notesFile?: string;
  date?: string;
};

const COMMANDS: Record<string, Command> = {
  start: 'start',
  worktree: 'worktree',
  'trial:install': 'trial:install',
  'trial-install': 'trial:install',
  'trial:restore': 'trial:restore',
  'trial-restore': 'trial:restore',
  release: 'release',
  status: 'status',
  help: 'help',
};

const USAGE = `Version branches, the permanent trial checkout, and the release.

  bun run release:start <version> [--from <ref>] [--push] [--switch]
      Create release/<version> from main (default) without checking it out.

  bun run release:worktree <version> [--dir <path>]
      Add the permanent trial checkout (beside the repository by default) and run bun install.

  bun run release:trial <version> [--dir <path>] --yes
      Build the checkout and point BB's ${PLUGIN_ID} source at it. Records the previous source.

  bun run release:trial-restore --yes
      Install the source recorded by the last trial.

  bun run release <--dry-run | --yes>
      From the release/<version> checkout: gate, bump, changelog, merge to main, tag, push, GitHub release,
      marketplace list check. Refuses a dirty tree, a wrong branch, a taken tag, and a main ahead of the branch.

  bun run release:status
      Show the branch, version, newest tag, version branches, the trial record and BB's plugin source.

Options:
  --dry-run           Print every command; run reads only.
  --yes               Required for trial:install, trial:restore and release.
  --date <YYYY-MM-DD> Changelog date (default: today).
  --notes-file <path> Changelog body, when "## [Unreleased]" is empty.
`;

export function parseCli(argv: string[]): CliOptions {
  const positional: string[] = [];
  const options: CliOptions = {
    command: 'help',
    from: MAIN_BRANCH,
    push: false,
    switchBranch: false,
    yes: false,
    dryRun: false,
  };

  const value = (flag: string, index: number): string => {
    const next = argv[index];
    if (!next || next.startsWith('-')) refuse(`${flag} needs a value.`);
    return next;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--yes' || arg === '-y') options.yes = true;
    else if (arg === '--push') options.push = true;
    else if (arg === '--switch') options.switchBranch = true;
    else if (arg === '--from') options.from = value(arg, (index += 1));
    else if (arg === '--dir') options.dir = value(arg, (index += 1));
    else if (arg === '--notes-file') options.notesFile = value(arg, (index += 1));
    else if (arg === '--date') options.date = value(arg, (index += 1));
    else if (arg === '--help' || arg === '-h') options.command = 'help';
    else if (arg.startsWith('-')) refuse(`Unknown option ${arg}. Run \`bun run release --help\`.`);
    else positional.push(arg);
  }

  if (positional.length > 0) {
    const command = COMMANDS[positional[0]];
    if (!command) refuse(`Unknown command ${positional[0]}. Run \`bun run release --help\`.`);
    options.command = command;
    const rest = positional.slice(1);
    if (rest.length > 0) options.version = rest[0];
    if (rest.length > 1) refuse(`Unexpected argument ${rest[1]}.`);
  }

  const needsVersion: Command[] = ['start', 'worktree', 'trial:install'];
  if (needsVersion.includes(options.command) && !options.version) {
    refuse(`${options.command} needs a version, like 0.7.2.`);
  }
  if (!needsVersion.includes(options.command) && options.version) {
    refuse(`${options.command} takes no version argument.`);
  }
  return options;
}

const defaultExec: Exec = async (command, options = {}) => {
  const child = Bun.spawn(command, {
    cwd: options.cwd,
    stdin: 'inherit',
    stdout: options.inherit ? 'inherit' : 'pipe',
    stderr: options.inherit ? 'inherit' : 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    options.inherit ? Promise.resolve('') : new Response(child.stdout).text(),
    options.inherit ? Promise.resolve('') : new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stdout, stderr };
};

export async function runCli(argv: string[], context: Context): Promise<void> {
  const options = parseCli(argv);
  const command = options.command;
  if (command === 'help') {
    context.out(USAGE);
    return;
  }
  if (command === 'start') {
    await start(context, {
      version: options.version as string,
      from: options.from,
      push: options.push,
      switchBranch: options.switchBranch,
    });
  } else if (command === 'worktree') {
    await worktree(context, { version: options.version as string, dir: options.dir });
  } else if (command === 'trial:install') {
    await trialInstall(context, { version: options.version as string, dir: options.dir, yes: options.yes });
  } else if (command === 'trial:restore') {
    await trialRestore(context, { yes: options.yes });
  } else if (command === 'release') {
    await release(context, {
      yes: options.yes,
      notesFile: options.notesFile,
      date: options.date ?? new Date().toISOString().slice(0, 10),
    });
  } else {
    await status(context);
  }
}

if (import.meta.main) {
  const root = path.resolve(import.meta.dir, '..');
  const context: Context = {
    root,
    exec: defaultExec,
    out: (line) => console.log(line),
    dryRun: process.argv.slice(2).includes('--dry-run'),
  };
  try {
    await runCli(process.argv.slice(2), context);
  } catch (error) {
    if (error instanceof ReleaseError) {
      console.error(`release: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
}
