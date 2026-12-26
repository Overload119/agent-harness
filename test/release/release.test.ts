import { describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  changelogSection,
  compareVersions,
  defaultTrialDir,
  findWorktreeForBranch,
  isBbManagedWorktree,
  isValidVersion,
  latestReleaseTag,
  parseCli,
  parseWorktrees,
  release,
  changelogHasVersion,
  releaseTag,
  releaseUrl,
  ReleaseError,
  start,
  status,
  trialInstall,
  trialRestore,
  trialStatePath,
  unreleasedBody,
  updateChangelog,
  versionFromBranch,
  worktree,
  type Context,
  type Exec,
  type WorktreeEntry,
} from '../../scripts/release';

const CHANGELOG = `# Changelog

User-visible changes for tagged releases.

## [Unreleased]

## [0.7.1](https://github.com/Overload119/agent-harness/releases/tag/v0.7.1) — 2026-12-21

### Added

- Older note.
`;

const RELEASE_SHA = '1111111111111111111111111111111111111111';
const MAIN_SHA = '2222222222222222222222222222222222222222';
const TRIAL_BRANCH = 'release/0.7.2';

type Call = { argv: string[]; cwd: string };

type FakeState = {
  root: string;
  mainRoot: string;
  branch: string;
  heads: Record<string, string>;
  status: Record<string, string>;
  tags: string[];
  remoteTags: string[];
  mainIsAncestor: boolean;
  remoteTagCheckFails: boolean;
  branches: string[];
  hasMain: boolean;
  worktrees: WorktreeEntry[];
  plugin: { installed: boolean; requested: string; rootDir: string; status: string };
  gateExit: number;
  publishExit: number;
  publishOutput: string;
  installedSource: string | null;
  calls: Call[];
};

type Fixture = {
  ctx: Context;
  state: FakeState;
  lines: string[];
  root: string;
  mainRoot: string;
  cleanup: () => Promise<void>;
};

function porcelain(entries: WorktreeEntry[]): string {
  const blocks: string[] = [];
  for (const entry of entries) {
    const lines = [`worktree ${entry.path}`, 'HEAD 0000000000000000000000000000000000000000'];
    if (entry.branch) lines.push(`branch ${entry.branch}`);
    else if (entry.detached) lines.push('detached');
    if (entry.bare) lines.push('bare');
    blocks.push(lines.join('\n'));
  }
  return `${blocks.join('\n\n')}\n`;
}

function makeExec(state: FakeState): Exec {
  const reply = (stdout = '', exitCode = 0, stderr = '') => ({ exitCode, stdout, stderr });

  const routeGit = (args: string[], cwd: string) => {
    const joined = args.join(' ');
    if (joined === 'rev-parse --abbrev-ref HEAD') {
      return reply(cwd === state.mainRoot ? 'main' : state.branch);
    }
    if (joined === 'rev-parse --path-format=absolute --git-common-dir') {
      return reply(path.join(state.mainRoot, '.git'));
    }
    if (args[0] === 'rev-parse' && args[1] === 'HEAD') return reply(state.heads[cwd] ?? RELEASE_SHA);
    if (joined.startsWith('rev-parse refs/tags/')) return reply(state.heads[cwd] ?? RELEASE_SHA);
    if (joined === 'rev-parse --verify --quiet refs/remotes/origin/main') return reply(MAIN_SHA);
    if (args[0] === 'rev-parse' && args[1] === '--verify' && args[2] === '--quiet') {
      const reference = args[3] ?? '';
      if (reference.startsWith('refs/heads/')) {
        return reply(
          state.branches.includes(reference.slice('refs/heads/'.length)) ? RELEASE_SHA : '',
          state.branches.includes(reference.slice('refs/heads/'.length)) ? 0 : 1,
        );
      }
      const name = reference.replace('^{commit}', '');
      if (name === 'main') return reply(state.hasMain ? MAIN_SHA : '', state.hasMain ? 0 : 1);
      if (name.startsWith('origin/')) return reply(MAIN_SHA);
      return reply(state.branches.includes(name) ? RELEASE_SHA : '', state.branches.includes(name) ? 0 : 1);
    }
    if (joined === 'status --porcelain') return reply(state.status[cwd] ?? '');
    if (joined === 'worktree list --porcelain') return reply(porcelain(state.worktrees));
    if (joined === 'tag --list v*') return reply(state.tags.join('\n'));
    if (args[0] === 'show-ref' && args[1] === '--verify' && args[2] === '--quiet') {
      const reference = args[3] ?? '';
      const exists =
        (reference === 'refs/heads/main' && state.hasMain) ||
        (reference.startsWith('refs/heads/') && state.branches.includes(reference.slice('refs/heads/'.length))) ||
        (reference.startsWith('refs/tags/') && state.tags.includes(reference.slice('refs/tags/'.length)));
      return reply('', exists ? 0 : 1);
    }
    if (args[0] === 'ls-remote') {
      if (state.remoteTagCheckFails) return reply('', 128, 'could not resolve host: github.com');
      const pattern = args[args.length - 1] ?? '';
      const wanted = pattern.replace('refs/tags/', '').replace('^{}', '');
      const found = state.remoteTags.filter((tag) => tag === wanted || tag === `v0.7.2`);
      return reply(found.length ? `${RELEASE_SHA}\trefs/tags/${found[0]}\n` : '');
    }
    if (joined.startsWith('merge-base --is-ancestor')) return reply('', state.mainIsAncestor ? 0 : 1);
    if (joined === 'remote get-url origin') return reply('https://github.com/Overload119/agent-harness.git');
    if (joined === 'diff --cached --name-only') return reply('CHANGELOG.md\n');
    if (joined.startsWith('log --oneline')) return reply('');
    return reply('');
  };

  const routeBb = (args: string[]) => {
    const joined = args.join(' ');
    if (joined === 'plugin source agent-harness --json') {
      if (!state.plugin.installed) return reply('', 1, 'plugin agent-harness is not installed');
      return reply(JSON.stringify({ requested: state.plugin.requested, resolved: state.plugin.requested }));
    }
    if (joined === 'plugin list --json') {
      return reply(
        JSON.stringify({
          plugins: state.plugin.installed
            ? [
                {
                  id: 'agent-harness',
                  status: state.plugin.status,
                  rootDir: state.plugin.rootDir,
                  source: state.plugin.requested,
                },
              ]
            : [],
        }),
      );
    }
    if (args[0] === 'plugin' && args[1] === 'install') {
      const source = args[2] ?? '';
      state.installedSource = source;
      state.plugin.installed = true;
      if (source.startsWith('path:')) {
        state.plugin.requested = source;
        state.plugin.rootDir = source.slice('path:'.length);
      } else if (source.startsWith('/')) {
        state.plugin.requested = `path:${source}`;
        state.plugin.rootDir = source;
      } else {
        state.plugin.requested = source;
        state.plugin.rootDir = '/tmp/bb-managed-copy';
      }
      state.plugin.status = 'running';
      return reply(JSON.stringify({ ok: true }));
    }
    if (args[0] === 'plugin' && args[1] === 'publish') {
      return reply(state.publishOutput, state.publishExit, '');
    }
    return reply('');
  };

  return async (argv, options = {}) => {
    const cwd = options.cwd ?? state.root;
    state.calls.push({ argv, cwd });
    if (argv[0] === 'git') {
      const result = routeGit(argv.slice(1), cwd);
      // Mutations the flow verifies afterwards need their effect.
      if (argv[1] === 'branch') state.branches.push(argv[2] ?? '');
      if (argv[1] === 'merge') state.heads[state.mainRoot] = state.heads[state.root] ?? RELEASE_SHA;
      if (argv[1] === 'tag') state.tags.push(argv[3] ?? '');
      if (argv[1] === 'push') state.remoteTags.push('v0.7.2');
      return result;
    }
    if (argv[0] === 'bb') return routeBb(argv.slice(1));
    if (argv[0] === 'bun' && argv[1] === 'run' && argv[2] === 'test:all') return reply('', state.gateExit);
    return reply('');
  };
}

async function createFixture(
  options: {
    branch?: string;
    packageVersion?: string;
    changelog?: string;
    setup?: (state: FakeState) => void;
  } = {},
): Promise<Fixture> {
  const base = await mkdtemp(path.join(os.tmpdir(), 'ah-release-'));
  const root = path.join(base, 'agent-harness-0.7.2');
  const mainRoot = path.join(base, 'agent-harness');
  await mkdir(root, { recursive: true });
  await mkdir(mainRoot, { recursive: true });
  const version = options.packageVersion ?? '0.7.1';
  await writeFile(
    path.join(root, 'package.json'),
    `${JSON.stringify({ name: 'bb-plugin-agent-harness', version }, null, 2)}\n`,
  );
  await writeFile(path.join(root, 'CHANGELOG.md'), options.changelog ?? CHANGELOG);

  const state: FakeState = {
    root,
    mainRoot,
    branch: options.branch ?? TRIAL_BRANCH,
    heads: { [root]: RELEASE_SHA, [mainRoot]: MAIN_SHA },
    status: {},
    tags: ['v0.7.1', 'v0.7.0', 'v0.6.0'],
    remoteTags: ['v0.7.1'],
    mainIsAncestor: true,
    remoteTagCheckFails: false,
    branches: ['main', ...((options.branch ?? TRIAL_BRANCH) !== 'main' ? [options.branch ?? TRIAL_BRANCH] : [])],
    hasMain: true,
    worktrees: [
      { path: mainRoot, branch: 'refs/heads/main', detached: false, bare: false },
      { path: root, branch: `refs/heads/${options.branch ?? TRIAL_BRANCH}`, detached: false, bare: false },
    ],
    plugin: {
      installed: true,
      requested: 'git:https://github.com/Overload119/agent-harness.git@main',
      rootDir: '/tmp/bb-git-cache/agent-harness',
      status: 'running',
    },
    gateExit: 0,
    publishExit: 0,
    publishOutput: 'Agent Harness (id agent-harness, version 0.7.2)\n  Category:    missing\nReady to publish.\n',
    installedSource: null,
    calls: [],
  };
  options.setup?.(state);

  const lines: string[] = [];
  const ctx: Context = {
    root,
    exec: makeExec(state),
    out: (line) => lines.push(line),
    dryRun: false,
  };
  return {
    ctx,
    state,
    lines,
    root,
    mainRoot,
    cleanup: () => rm(base, { recursive: true, force: true }),
  };
}

function commands(state: FakeState): string[] {
  return state.calls.map((call) => call.argv.join(' '));
}

async function expectRefusal(promise: Promise<unknown>, pattern: RegExp): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (!(error instanceof ReleaseError)) throw error;
    expect(error.message).toMatch(pattern);
    return error.message;
  }
  throw new Error(`expected a refusal matching ${pattern}`);
}

// ── Names and versions ───────────────────────────────────────────────────────────────────────────

describe('version names', () => {
  test('accepts plain x.y.z only', () => {
    expect(isValidVersion('0.7.2')).toBe(true);
    expect(isValidVersion('v0.7.2')).toBe(false);
    expect(isValidVersion('0.7')).toBe(false);
    expect(isValidVersion('0.7.2-beta')).toBe(false);
  });

  test('compares numeric parts, not strings', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('0.7.1', '0.7.1')).toBe(0);
    expect(compareVersions('0.7.1', '0.7.2')).toBeLessThan(0);
  });

  test('finds the newest release tag and ignores other tags', () => {
    expect(latestReleaseTag(['v0.10.0', 'v0.9.9', 'nightly', 'v0.7.1'])).toBe('v0.10.0');
    expect(latestReleaseTag(['nightly', 'release-1'])).toBeNull();
    expect(latestReleaseTag([])).toBeNull();
  });

  test('a version branch is release/<version>, never v<version>', () => {
    expect(versionFromBranch('release/0.7.2')).toBe('0.7.2');
    expect(versionFromBranch('v0.7.2')).toBeNull();
    expect(versionFromBranch('main')).toBeNull();
    expect(versionFromBranch('release/latest')).toBeNull();
  });
});

describe('paths', () => {
  test('the trial checkout sits beside the repository', () => {
    expect(defaultTrialDir('/Users/someone/Projects/agent-harness', '0.7.2')).toBe(
      '/Users/someone/Projects/agent-harness-0.7.2',
    );
  });

  test('a BB-managed worktree is recognised, a permanent checkout is not', () => {
    expect(
      isBbManagedWorktree(
        '/Users/someone/.bb/plugins/environment-git-worktree/host-data/worktrees/thr_abc-1/agent-harness',
      ),
    ).toBe(true);
    expect(isBbManagedWorktree('/Users/someone/Projects/agent-harness-0.7.2')).toBe(false);
  });

  test('reads worktrees and finds the one that owns a branch', () => {
    const entries = parseWorktrees(
      'worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree /repo-0.7.2\nHEAD def\nbranch refs/heads/release/0.7.2\n',
    );
    expect(entries).toHaveLength(2);
    expect(findWorktreeForBranch(entries, 'main')?.path).toBe('/repo');
    expect(findWorktreeForBranch(entries, 'release/0.7.2')?.path).toBe('/repo-0.7.2');
    expect(findWorktreeForBranch(entries, 'release/0.7.3')).toBeUndefined();
  });
});

describe('changelog', () => {
  test('finds the unreleased body and stops at the next version', () => {
    expect(unreleasedBody(CHANGELOG)).toBe('');
    expect(unreleasedBody(CHANGELOG.replace('## [Unreleased]\n', '## [Unreleased]\n\n### Added\n\n- A thing.\n'))).toBe(
      '### Added\n\n- A thing.',
    );
  });

  test('puts the version under a fresh empty Unreleased heading', () => {
    const updated = updateChangelog(CHANGELOG, {
      version: '0.7.2',
      date: '2026-01-02',
      url: releaseUrl('https://github.com/Overload119/agent-harness.git', '0.7.2'),
      body: '### Added\n\n- A thing.',
    });
    expect(updated).toContain(
      '## [Unreleased]\n\n## [0.7.2](https://github.com/Overload119/agent-harness/releases/tag/v0.7.2) — 2026-01-02',
    );
    expect(updated).toContain('### Added\n\n- A thing.\n\n## [0.7.1]');
    expect(updated.indexOf('[0.7.2]')).toBeLessThan(updated.indexOf('[0.7.1]'));
    expect(unreleasedBody(updated)).toBe('');
  });

  test('keeps the old section and refuses a changelog without the heading', () => {
    const updated = updateChangelog(CHANGELOG, { version: '0.7.2', date: '2026-01-02', url: null, body: 'Notes.' });
    expect(updated).toContain('- Older note.');
    expect(updated).toContain('## [0.7.2] — 2026-01-02');
    expect(() =>
      updateChangelog('# Changelog\n', { version: '0.7.2', date: '2026-01-02', url: null, body: 'x' }),
    ).toThrow(ReleaseError);
  });

  test('leaves the changelog alone when the section is already there', () => {
    const once = updateChangelog(CHANGELOG, { version: '0.7.2', date: '2026-01-02', url: null, body: 'Notes.' });
    const twice = updateChangelog(once, { version: '0.7.2', date: '2026-01-02', url: null, body: 'Notes.' });
    expect(twice).toBe(once);
    expect(once.match(/## \[0\.7\.2\]/g)).toHaveLength(1);
  });

  test('recognises a version heading at any date, so a rerun never duplicates it', () => {
    const once = updateChangelog(CHANGELOG, { version: '0.7.2', date: '2026-01-02', url: null, body: 'Notes.' });
    expect(changelogHasVersion(once, '0.7.2')).toBe(true);
    expect(changelogHasVersion(once, '0.7.3')).toBe(false);
    const later = updateChangelog(once, { version: '0.7.2', date: '2026-02-03', url: null, body: 'Notes.' });
    expect(later).toBe(once);
  });

  test('builds a release URL only for a GitHub remote', () => {
    expect(releaseUrl('https://github.com/Overload119/agent-harness.git', '0.7.2')).toBe(
      'https://github.com/Overload119/agent-harness/releases/tag/v0.7.2',
    );
    expect(releaseUrl('git@github.com:Owner/repo.git', '1.0.0')).toBe(
      'https://github.com/Owner/repo/releases/tag/v1.0.0',
    );
    expect(releaseUrl('/srv/git/agent-harness.git', '1.0.0')).toBeNull();
  });

  test('the section heading links the tag', () => {
    expect(changelogSection({ version: '0.7.2', date: '2026-01-02', url: null, body: 'Notes.' })).toBe(
      '## [0.7.2] — 2026-01-02\n\nNotes.',
    );
  });
});

// ── start ───────────────────────────────────────────────────────────────────────────────────────

describe('start', () => {
  test('creates release/<version> from main without checking it out', async () => {
    const fixture = await createFixture({ branch: 'main' });
    try {
      await start(fixture.ctx, { version: '0.7.2', from: 'main', push: false, switchBranch: false });
      expect(commands(fixture.state)).toContain('git branch release/0.7.2 main');
      expect(commands(fixture.state)).not.toContain('git switch release/0.7.2');
      expect(fixture.lines.join('\n')).toContain('AGENTS.md');
      expect(fixture.lines.join('\n')).toContain('release/0.7.2');
    } finally {
      await fixture.cleanup();
    }
  });

  test('refuses a version whose tag already exists', async () => {
    const fixture = await createFixture({ branch: 'main' });
    try {
      await expectRefusal(
        start(fixture.ctx, { version: '0.7.1', from: 'main', push: false, switchBranch: false }),
        /Tag v0.7.1 already exists/,
      );
    } finally {
      await fixture.cleanup();
    }
  });

  test('refuses a version that is not newer than the newest tag', async () => {
    const fixture = await createFixture({ branch: 'main' });
    fixture.state.tags = ['v0.7.1'];
    try {
      await expectRefusal(
        start(fixture.ctx, { version: '0.7.0', from: 'main', push: false, switchBranch: false }),
        /not newer than v0.7.1/,
      );
    } finally {
      await fixture.cleanup();
    }
  });

  test('refuses an existing branch, an existing tag and a dirty tree', async () => {
    const branchFixture = await createFixture({ branch: 'main' });
    branchFixture.state.branches.push(TRIAL_BRANCH);
    try {
      await expectRefusal(
        start(branchFixture.ctx, { version: '0.7.2', from: 'main', push: false, switchBranch: false }),
        /already exists/,
      );
    } finally {
      await branchFixture.cleanup();
    }

    const tagFixture = await createFixture({ branch: 'main', packageVersion: '0.8.0' });
    tagFixture.state.tags.push('v0.7.5');
    try {
      await expectRefusal(
        start(tagFixture.ctx, { version: '0.7.5', from: 'main', push: false, switchBranch: false }),
        /Tag v0.7.5 already exists/,
      );
    } finally {
      await tagFixture.cleanup();
    }

    const dirtyFixture = await createFixture({ branch: 'main' });
    dirtyFixture.state.status[dirtyFixture.root] = 'M package.json\n';
    try {
      await expectRefusal(
        start(dirtyFixture.ctx, { version: '0.7.2', from: 'main', push: false, switchBranch: false }),
        /not clean/,
      );
      expect(commands(dirtyFixture.state)).not.toContain('git branch release/0.7.2 main');
    } finally {
      await dirtyFixture.cleanup();
    }
  });

  test('refuses a repository without main', async () => {
    const fixture = await createFixture({ branch: 'master' });
    fixture.state.branches = ['master'];
    fixture.state.hasMain = false;
    try {
      await expectRefusal(
        start(fixture.ctx, { version: '0.7.2', from: 'main', push: false, switchBranch: false }),
        /no main branch/,
      );
    } finally {
      await fixture.cleanup();
    }
  });
});

// ── worktree ───────────────────────────────────────────────────────────────────────────────────

describe('worktree', () => {
  test('refuses a BB-managed path', async () => {
    const fixture = await createFixture();
    try {
      await expectRefusal(
        worktree(fixture.ctx, {
          version: '0.7.2',
          dir: '/Users/someone/.bb/plugins/environment-git-worktree/host-data/worktrees/thr_abc-1/agent-harness',
        }),
        /BB deletes its own worktrees/,
      );
      expect(commands(fixture.state).some((command) => command.startsWith('git worktree add'))).toBe(false);
    } finally {
      await fixture.cleanup();
    }
  });

  test('refuses a directory that already holds a checkout', async () => {
    const fixture = await createFixture();
    try {
      await expectRefusal(worktree(fixture.ctx, { version: '0.7.2', dir: fixture.root }), /already holds a checkout/);
    } finally {
      await fixture.cleanup();
    }
  });

  test('refuses when the version branch does not exist', async () => {
    const fixture = await createFixture({ branch: 'main' });
    try {
      await expectRefusal(worktree(fixture.ctx, { version: '0.7.2' }), /does not exist/);
    } finally {
      await fixture.cleanup();
    }
  });

  test('adds the permanent checkout and installs dependencies', async () => {
    const fixture = await createFixture();
    const dir = path.join(path.dirname(fixture.root), 'agent-harness-0.7.2-trial');
    try {
      fixture.state.worktrees = [{ path: fixture.mainRoot, branch: 'refs/heads/main', detached: false, bare: false }];
      await worktree(fixture.ctx, { version: '0.7.2', dir });
      expect(commands(fixture.state)).toContain(`git worktree add ${dir} release/0.7.2`);
      const install = fixture.state.calls.find((call) => call.argv.join(' ') === 'bun install');
      expect(install?.cwd).toBe(dir);
    } finally {
      await fixture.cleanup();
    }
  });

  test('reuses the checkout that already owns the branch', async () => {
    const fixture = await createFixture({ branch: 'main' });
    try {
      fixture.state.worktrees = [
        { path: fixture.mainRoot, branch: 'refs/heads/main', detached: false, bare: false },
        { path: fixture.root, branch: `refs/heads/${TRIAL_BRANCH}`, detached: false, bare: false },
      ];
      fixture.state.branch = TRIAL_BRANCH;
      fixture.state.branches.push(TRIAL_BRANCH);
      const result = await worktree(fixture.ctx, { version: '0.7.2' });
      expect(result.dir).toBe(fixture.root);
      expect(commands(fixture.state).some((command) => command.startsWith('git worktree add'))).toBe(false);
    } finally {
      await fixture.cleanup();
    }
  });
});

// ── trial install and restore ─────────────────────────────────────────────────────────────────

describe('trial', () => {
  test('records the previous source before switching, and verifies the switch', async () => {
    const fixture = await createFixture();
    fixture.ctx.dryRun = false;
    try {
      const result = await trialInstall(fixture.ctx, { version: '0.7.2', dir: fixture.root, yes: true });
      expect(result.previous).toBe('git:https://github.com/Overload119/agent-harness.git@main');
      expect(commands(fixture.state)).toContain(`bb plugin install ${fixture.root} --yes --json`);
      expect(commands(fixture.state)).toContain('bun run build:plugin');

      const record = JSON.parse(await readFile(trialStatePath(fixture.mainRoot), 'utf8'));
      expect(record.version).toBe('0.7.2');
      expect(record.trialDir).toBe(fixture.root);
      expect(record.previousRequested).toBe(result.previous);
      expect(fixture.lines.join('\n')).toContain('previous source: git:');
    } finally {
      await fixture.cleanup();
    }
  });

  test('refuses without --yes and installs nothing', async () => {
    const fixture = await createFixture();
    try {
      await expectRefusal(
        trialInstall(fixture.ctx, { version: '0.7.2', dir: fixture.root, yes: false }),
        /Nothing changes without/,
      );
      expect(commands(fixture.state).some((command) => command.includes('plugin install'))).toBe(false);
    } finally {
      await fixture.cleanup();
    }
  });

  test('refuses a BB-managed checkout', async () => {
    const fixture = await createFixture();
    try {
      const managed = path.join(
        path.dirname(fixture.root),
        '.bb/plugins/environment-git-worktree/host-data/worktrees/thr_abc-1/agent-harness',
      );
      await mkdir(managed, { recursive: true });
      await expectRefusal(
        trialInstall(fixture.ctx, { version: '0.7.2', dir: managed, yes: true }),
        /BB-managed worktree/,
      );
    } finally {
      await fixture.cleanup();
    }
  });

  test('refuses a checkout on another branch', async () => {
    const fixture = await createFixture({ branch: 'main' });
    try {
      await expectRefusal(
        trialInstall(fixture.ctx, { version: '0.7.2', dir: fixture.root, yes: true }),
        /not release\/0.7.2/,
      );
    } finally {
      await fixture.cleanup();
    }
  });

  test('reports a switch BB did not make, and points at restore', async () => {
    const fixture = await createFixture();
    const exec = makeExec(fixture.state);
    fixture.ctx.exec = async (argv, options) => {
      if (argv[0] === 'bb' && argv[1] === 'plugin' && argv[2] === 'install') {
        fixture.state.calls.push({ argv, cwd: options?.cwd ?? fixture.root });
        // BB accepted the job but kept running the git copy.
        return { exitCode: 0, stdout: '{}', stderr: '' };
      }
      return exec(argv, options);
    };
    try {
      const message = await expectRefusal(
        trialInstall(fixture.ctx, { version: '0.7.2', dir: fixture.root, yes: true }),
        /did not switch/,
      );
      expect(message).toContain('release:trial-restore');
    } finally {
      await fixture.cleanup();
    }
  });

  test('restores the recorded source', async () => {
    const fixture = await createFixture();
    await mkdir(path.dirname(trialStatePath(fixture.mainRoot)), { recursive: true });
    await writeFile(
      trialStatePath(fixture.mainRoot),
      `${JSON.stringify(
        {
          version: '0.7.2',
          trialDir: fixture.root,
          previousRequested: 'git:https://github.com/Overload119/agent-harness.git@main',
          installedAt: '2026-01-02T00:00:00.000Z',
        },
        null,
        2,
      )}\n`,
    );
    try {
      const result = await trialRestore(fixture.ctx, { yes: true });
      expect(result.restored).toBe('git:https://github.com/Overload119/agent-harness.git@main');
      expect(commands(fixture.state)).toContain(
        'bb plugin install git:https://github.com/Overload119/agent-harness.git@main --yes --json',
      );
      const record = JSON.parse(await readFile(trialStatePath(fixture.mainRoot), 'utf8'));
      expect(record.restoredAt).toBeTruthy();
    } finally {
      await fixture.cleanup();
    }
  });

  test('refuses to restore without a record or without --yes', async () => {
    const fixture = await createFixture();
    try {
      await expectRefusal(trialRestore(fixture.ctx, { yes: true }), /No trial is recorded/);
    } finally {
      await fixture.cleanup();
    }

    const recorded = await createFixture();
    await mkdir(path.dirname(trialStatePath(recorded.mainRoot)), { recursive: true });
    await writeFile(
      trialStatePath(recorded.mainRoot),
      `${JSON.stringify({
        version: '0.7.2',
        trialDir: recorded.root,
        previousRequested: 'git:https://github.com/Overload119/agent-harness.git@main',
        installedAt: '2026-01-02T00:00:00.000Z',
      })}\n`,
    );
    try {
      await expectRefusal(trialRestore(recorded.ctx, { yes: false }), /Add --yes/);
    } finally {
      await recorded.cleanup();
    }
  });
});

// ── release ────────────────────────────────────────────────────────────────────────────────────

describe('release', () => {
  test('refuses to run anywhere but release/<version>', async () => {
    const fixture = await createFixture({ branch: 'main' });
    try {
      await expectRefusal(release(fixture.ctx, { yes: true, date: '2026-01-02' }), /runs from release\//);
    } finally {
      await fixture.cleanup();
    }
  });

  test('refuses without --yes and runs no gate', async () => {
    const fixture = await createFixture();
    try {
      await expectRefusal(release(fixture.ctx, { yes: false, date: '2026-01-02' }), /add --yes|Add --yes/);
      expect(commands(fixture.state)).not.toContain('bun run test:all --strict');
    } finally {
      await fixture.cleanup();
    }
  });

  test('refuses a dirty tree, a taken tag, and main ahead of the branch', async () => {
    const dirty = await createFixture();
    dirty.state.status[dirty.root] = 'M CHANGELOG.md\n';
    try {
      await expectRefusal(release(dirty.ctx, { yes: true, date: '2026-01-02' }), /not clean/);
      expect(commands(dirty.state)).not.toContain('bun run test:all --strict');
    } finally {
      await dirty.cleanup();
    }

    const taken = await createFixture({ packageVersion: '0.7.2' });
    taken.state.tags.push('v0.7.2');
    try {
      await expectRefusal(release(taken.ctx, { yes: true, date: '2026-01-02' }), /not newer than v0.7.2/);
    } finally {
      await taken.cleanup();
    }

    const remote = await createFixture({ packageVersion: '0.7.2' });
    remote.state.remoteTags.push('v0.7.2');
    try {
      await expectRefusal(release(remote.ctx, { yes: true, date: '2026-01-02' }), /already exists on origin/);
    } finally {
      await remote.cleanup();
    }

    const behind = await createFixture();
    behind.state.mainIsAncestor = false;
    try {
      await expectRefusal(release(behind.ctx, { yes: true, date: '2026-01-02' }), /main has commits/);
    } finally {
      await behind.cleanup();
    }
  });

  test('a failing gate stops the release before the merge, tag and push', async () => {
    const fixture = await createFixture({
      changelog: CHANGELOG.replace('## [Unreleased]\n', '## [Unreleased]\n\n- A thing.\n'),
    });
    fixture.state.gateExit = 1;
    try {
      await expectRefusal(release(fixture.ctx, { yes: true, date: '2026-01-02' }), /release gate failed/);
      const calls = commands(fixture.state);
      expect(calls.some((command) => command.startsWith('git merge --ff-only'))).toBe(false);
      expect(calls.some((command) => command.startsWith('git tag -a'))).toBe(false);
      expect(calls.some((command) => command.startsWith('git push'))).toBe(false);
      expect(calls.some((command) => command.startsWith('gh release'))).toBe(false);
    } finally {
      await fixture.cleanup();
    }
  });

  test('refuses an empty changelog and an unreachable origin', async () => {
    const empty = await createFixture();
    try {
      await expectRefusal(release(empty.ctx, { yes: true, date: '2026-01-02' }), /no notes under/);
    } finally {
      await empty.cleanup();
    }

    const offline = await createFixture({
      changelog: CHANGELOG.replace('## [Unreleased]\n', '## [Unreleased]\n\n- Fixed a thing.\n'),
    });
    offline.state.remoteTagCheckFails = true;
    try {
      await expectRefusal(release(offline.ctx, { yes: true, date: '2026-01-02' }), /Could not check origin/);
    } finally {
      await offline.cleanup();
    }
  });

  test('a dry run prints the plan, runs the gate not at all and pushes nothing', async () => {
    const fixture = await createFixture({
      changelog: CHANGELOG.replace('## [Unreleased]\n', '## [Unreleased]\n\n### Added\n\n- A thing.\n'),
    });
    fixture.ctx.dryRun = true;
    try {
      const outcome = await release(fixture.ctx, { yes: false, date: '2026-01-02' });
      expect(outcome.tag).toBe('v0.7.2');
      expect(commands(fixture.state)).not.toContain('bun run test:all --strict');
      expect(commands(fixture.state).some((command) => command.startsWith('git push'))).toBe(false);
      expect(commands(fixture.state).some((command) => command.startsWith('gh release'))).toBe(false);
      expect(commands(fixture.state)).not.toContain('git merge --ff-only release/0.7.2');
      const output = fixture.lines.join('\n');
      expect(output).toContain('skipped in a dry run');
      expect(output).toContain('npm version 0.7.2');
      expect(output).toContain(
        `git push --atomic origin refs/heads/main:refs/heads/main refs/tags/v0.7.2:refs/tags/v0.7.2`,
      );
    } finally {
      await fixture.cleanup();
    }
  });

  test('gates, bumps, changelogs, merges, tags, pushes, releases and checks the listing', async () => {
    const fixture = await createFixture({
      changelog: CHANGELOG.replace('## [Unreleased]\n', '## [Unreleased]\n\n### Added\n\n- A thing.\n'),
    });
    try {
      const outcome = await release(fixture.ctx, { yes: true, date: '2026-01-02' });
      const calls = commands(fixture.state);
      const index = (command: string) => calls.indexOf(command);

      expect(index('npm version 0.7.2 --no-git-tag-version --ignore-scripts')).toBeGreaterThanOrEqual(0);
      expect(index('git commit -m Release Agent Harness v0.7.2')).toBeGreaterThan(
        index('npm version 0.7.2 --no-git-tag-version --ignore-scripts'),
      );
      // The gate runs on the release commit, after the version and changelog changes.
      expect(index('bun run test:all --strict')).toBeGreaterThan(index('git commit -m Release Agent Harness v0.7.2'));
      expect(index('git merge --ff-only release/0.7.2')).toBeGreaterThan(index('bun run test:all --strict'));
      expect(index('git tag -a v0.7.2 -m Release v0.7.2 1111111111111111111111111111111111111111')).toBeGreaterThan(
        index('git merge --ff-only release/0.7.2'),
      );
      expect(
        index('git push --atomic origin refs/heads/main:refs/heads/main refs/tags/v0.7.2:refs/tags/v0.7.2'),
      ).toBeGreaterThan(index('git tag -a v0.7.2 -m Release v0.7.2 1111111111111111111111111111111111111111'));
      expect(
        index('gh release create v0.7.2 --verify-tag --title Agent Harness v0.7.2 --notes-file ' + outcome.notesPath),
      ).toBeGreaterThan(
        index('git push --atomic origin refs/heads/main:refs/heads/main refs/tags/v0.7.2:refs/tags/v0.7.2'),
      );
      expect(calls.some((command) => command.startsWith('bb plugin publish --check'))).toBe(true);

      const mergeCall = fixture.state.calls.find((call) => call.argv.join(' ') === 'git merge --ff-only release/0.7.2');
      expect(mergeCall?.cwd).toBe(fixture.mainRoot);

      const changelog = await readFile(path.join(fixture.root, 'CHANGELOG.md'), 'utf8');
      expect(changelog).toContain(
        '## [0.7.2](https://github.com/Overload119/agent-harness/releases/tag/v0.7.2) — 2026-01-02',
      );
      expect(changelog).toContain('### Added\n\n- A thing.\n');
      expect(unreleasedBody(changelog)).toBe('');
      expect(await readFile(outcome.notesPath, 'utf8')).toBe('### Added\n\n- A thing.\n');
      expect(outcome.marketplace?.passed).toBe(true);
    } finally {
      await fixture.cleanup();
    }
  });

  test('takes the changelog from --notes-file when Unreleased is empty', async () => {
    const notesBody = '### Fixed\n\n- A fix from the notes file.';
    const section = `## [0.7.2](https://github.com/Overload119/agent-harness/releases/tag/v0.7.2) — 2026-01-02\n\n${notesBody}`;
    const changelog = CHANGELOG.replace('## [Unreleased]\n', `## [Unreleased]\n\n${section}\n`);
    const fixture = await createFixture({ packageVersion: '0.7.2', changelog });
    await writeFile(path.join(fixture.root, 'notes.md'), `${notesBody}\n`);
    try {
      const outcome = await release(fixture.ctx, { yes: true, notesFile: 'notes.md', date: '2026-01-02' });
      expect(await readFile(outcome.notesPath, 'utf8')).toBe(`${notesBody}\n`);
      // The changelog already held this section, so the release left it byte for byte.
      expect(await readFile(path.join(fixture.root, 'CHANGELOG.md'), 'utf8')).toBe(changelog);
      expect(commands(fixture.state)).not.toContain('npm version 0.7.2 --no-git-tag-version --ignore-scripts');
    } finally {
      await fixture.cleanup();
    }
  });

  test('reports a failed listing check without failing the release', async () => {
    const fixture = await createFixture({
      changelog: CHANGELOG.replace('## [Unreleased]\n', '## [Unreleased]\n\n- A thing.\n'),
    });
    fixture.state.publishExit = 1;
    fixture.state.publishOutput = 'error [missing-topic] add the topic bb-plugin\n';
    try {
      const outcome = await release(fixture.ctx, { yes: true, date: '2026-01-02' });
      expect(outcome.marketplace?.passed).toBe(false);
      expect(fixture.lines.join('\n')).toContain('the listing check did not pass');
    } finally {
      await fixture.cleanup();
    }
  });
});

// ── status ────────────────────────────────────────────────────────────────────────────────────

describe('status', () => {
  test('shows the branch, version, newest tag and BB source', async () => {
    const fixture = await createFixture({ branch: 'main' });
    try {
      await status(fixture.ctx);
      const output = fixture.lines.join('\n');
      expect(output).toContain('branch:          main');
      expect(output).toContain('package version: 0.7.1');
      expect(output).toContain('newest tag:      v0.7.1');
      expect(output).toContain('BB source:       git:https://github.com/Overload119/agent-harness.git@main');
    } finally {
      await fixture.cleanup();
    }
  });
});

// ── guards shared by the flows ────────────────────────────────────────────────────────────────

describe('release guards', () => {
  test('a release tag string is the version with v', () => {
    expect(releaseTag('0.7.2')).toBe('v0.7.2');
  });

  test('the command line maps to the flow, and refuses what it cannot do', () => {
    const startOptions = parseCli(['start', '0.7.2', '--push', '--from', 'origin/main']);
    expect(startOptions.command).toBe('start');
    expect(startOptions.version).toBe('0.7.2');
    expect(startOptions.push).toBe(true);
    expect(startOptions.from).toBe('origin/main');

    expect(parseCli(['trial:restore', '--yes']).command).toBe('trial:restore');
    expect(parseCli(['trial-install', '0.7.2']).command).toBe('trial:install');
    expect(parseCli(['release', '--dry-run']).dryRun).toBe(true);
    expect(parseCli([]).command).toBe('help');

    expect(() => parseCli(['start'])).toThrow(/needs a version/);
    expect(() => parseCli(['release', '0.7.2'])).toThrow(/takes no version/);
    expect(() => parseCli(['bogus'])).toThrow(/Unknown command/);
    expect(() => parseCli(['status', '--nope'])).toThrow(/Unknown option/);
    expect(() => parseCli(['start', '0.7.2', '--dir'])).toThrow(/needs a value/);
  });

  test('a missing git reports the command instead of a stack trace', async () => {
    const fixture = await createFixture({ branch: 'main' });
    fixture.ctx.exec = async () => {
      throw new Error('ENOENT: git not found');
    };
    try {
      await expectRefusal(
        start(fixture.ctx, { version: '0.7.2', from: 'main', push: false, switchBranch: false }),
        /could not run: ENOENT: git not found/,
      );
    } finally {
      await fixture.cleanup();
    }
  });
});
