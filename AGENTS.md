## Distribution sources

- This is a distribution repository. Maintaining it does not require installing
  its skills, standing preferences, or plugin into the source checkout.
- The primary product is the root BB plugin: `package.json`, `server.ts`,
  `app.tsx`, and `plugin/`. Install with `bb plugin install`; do not activate it
  in the user's BB merely to verify a source change.
- Maintain skills in `skills/ah-<name>/SKILL.md.liquid`. Never edit generated
  `.agents/skills`, `dist/skills`, or `dist/plugin-skills` copies directly.
- `bun run export:skills` renders the portable selection to `dist/skills` and
  all plugin skills to `dist/plugin-skills`. It bundles the Mermaid renderer's
  dependency and compiles `instructions/AGENTS.md` into
  `src/plugin/instructions.ts`. Commit these generated distribution resources
  with their sources. `AGENTS.example.md` is the optional manual trigger block
  for consumers who install only skills.
- Keep reusable guidance free of personal paths and organization-specific dependencies. Label
  harness-specific adapters and report unsupported capabilities rather than
  silently changing relationships, permissions, or notification behavior.
- `instructions/AGENTS.md` contains shipped preferences, not instructions that
  this source repository must consume. Keep it within BB's 4096-character
  contribution limit. The root plugin exposes a setting to disable it.
- Keep native Side chats behavior separate from task delegation. Do not equate
  a context fork, child conversation, and sibling conversation. Preserve the
  source-thread identity, existing history, and lifecycle ownership.
- Install maintained local plugins only from permanent checkouts. Verify the
  registered source and running status when an installation is requested.
- A candidate version lives on `release/<version>`, never on a branch named
  `v<version>`, because that name would block the tag. Worktrees for work that
  goes into the candidate use `--base-branch refs/heads/release/<version>`; port
  their work into it with `git cherry-pick` or `git merge`, never by copying
  files. A BB-managed worktree is temporary: the trial install uses the
  permanent checkout from `bun run release:worktree <version>`.
- `bun run release:start`, `release:worktree`, `release:trial`,
  `release:trial-restore`, `release`, and `release:status` are the flow
  (`scripts/release.ts`). They refuse unsafe states and take `--dry-run`.
  `release` runs from the version checkout and keeps `bun run test:all
  --strict` as the gate; it merges to `main` fast-forward only, then tags,
  pushes, creates the GitHub release, and reports the marketplace check.
  `AGENTS.md` is part of the candidate: update it in the version branch when a
  standing convention changes.
- Marketplace listing needs the `bb-plugin` GitHub topic, a `bbMarketplace`
  category in `package.json`, and a pushed `vX.Y.Z` tag. `bb plugin publish
  --check .` reports what is missing and never publishes.

## Build and verification

- Use Bun/TypeScript for scripts. Use `rg` for searches; do not assume `timeout`
  is available on every machine.
- `bun run test:all` is the one entry point: `bun test`, `typecheck:plugin`,
  `bb plugin types --check .`, `build:plugin`, `visual:report` and
  `test:plugin:git`, in order, with per-step timing. It fails at the first failing
  step; a check it cannot judge honestly (a local bb newer than the pinned SDK, a
  machine with no browser for the pictures) is reported as SKIPPED, never as a
  pass. `--strict` makes a skip a failure for a release, `--fast` drops
  `test:plugin:git`, `--only <step>` runs one step.
- A change that alters what a user sees adds a state to `scripts/visual-report.tsx`,
  which writes one PNG per state to `.agent-harness/visual/` (plus a clip when
  `ffmpeg` is present). A task ends with an artifact the user can look at and a
  decision they can answer, not with a diff.
- Every script and test resolves paths from its own file, never from the process
  CWD or the main checkout, so the same commands work from a Git worktree. A new
  worktree is prepared by the tracked `.bb-env-setup.sh` (`bun install`); do not
  add `.worktreeinclude`, because nothing untracked is required.
- `bun run build:plugin` exports resources and builds the root BB plugin. It must
  leave every tracked file as it found it: the `build` step of `test:all` fails
  otherwise. `dist/plugin-skills/ah-mermaid/scripts/render-mermaid.ts` is a Bun
  bundler output with a committed stamp, reused while its stamp matches; rebuild
  it with `AH_REBUILD_SKILL_BUNDLES=1 bun run export:skills` and commit both.
- `bun run precommit` runs the format check, the linter and the production typecheck; `.githooks/pre-commit`
  runs it before every commit (`bun run setup:hooks` once per checkout). `bun run format` and `bun run lint --fix`
  are the fix halves. Generated files stay out of the formatter: see `.prettierignore`.
- A card has no expandable section. Decisions and product reviews draw one `DecisionBriefing`: blocks, and the
  review's own reason rows. Technical facts live in `--context` (printed by `decisions show` and the brief),
  never behind a fold.
- `bun run test:plugin` runs backend/component/distribution tests and typechecks
  production plugin entrypoints. `bb plugin types --check .` verifies the SDK pin.
- Run `bun test test/setup/ test/harness/ test/support/` for retained installer
  and shared-helper changes. Keep test fixtures isolated from user configuration.
- The release flow: `bun run release:start <version>`, then
  `bun run release:worktree <version>` (permanent checkout beside the
  repository), port work there, `bun run release:trial <version> --yes` to try
  it, `bun run release:trial-restore --yes` afterwards, and `bun run release`
  from that checkout. `release` runs the gate, bumps the version, writes the
  changelog section, merges to `main`, tags, pushes, creates the GitHub release,
  and prints `bb plugin publish --check`. A trial install is never run from a
  `.bb/plugins/…/host-data/worktrees` path.
- Run `bun run test:plugin:git` on the exact commit before pushing changes to
  Git-tracked installs or tagging a release. It tests a clean archive with
  dev and optional dependencies omitted and lifecycle scripts disabled, without
  installing the plugin into BB. Runtime dependencies must be declared;
  host-shimmed packages belong in devDependencies for types and local tests.
  In modules the frontend imports, use plain RPC schema maps. Call the backend
  SDK's `defineRpcContract` in `server.ts`, not in shared modules.
- The loop runner, run-state helper, visualizer, and memory counter are removed.
  Do not reintroduce their source, build targets, tests, or dependencies.

## Legacy bootstrap

- `bin/setup`, `install.sh`, and `src/setup/` retain the older project bootstrap
  flow. They are not the primary BB install path and are not run by the plugin.
- Rebuild installer changes with `bun run build:legacy`. Verify with the source
  checkout's `bin/setup --yes --overwrite` from an isolated destination project.
  Do not run setup here as a required maintenance step.
- Setup strips the `ah-` directory prefix when installing templates, for example
  `skills/ah-r-plan` becomes `.agents/skills/r-plan` in the destination. The BB
  plugin export uses each skill's frontmatter name.
- User-facing OpenCode commands live in `src/opencode/commands/`; setup copies
  them to the destination `.opencode/commands/`. Do not ship a `memory` skill:
  BB supplies that skill and owns project and global memory.

## Goals workflow

- `plugin/goals/` owns goals and their owners (plugin SQLite tables `goal_lists`,
  `goal_items`, `goal_meta`), the Goals navigation page, the brief sources setup,
  and the `bb agent-harness` CLI adapter (`goals get|set|assign|status`, `setup`,
  `status`). Other features add subcommands through `registerHarnessCli`'s `extra`.
- Title convention: a thread titled `PM: …` or `PM Lead: …` owns goals; a
  `Chief of Staff: …` thread owns none but leads the PMs below it. What no PM
  owns is Unowned. `plugin/threads-model.ts` holds both title tests.
- No built-in automation reads goals; briefs run only on request. Do not add a
  schedule. Keep brief sources inert until explicit apply. Never import the
  separate personal Goals database; the only migration is from this plugin's own
  week-based KV storage (`goals-setup`, `goals:<thread>`).
- Preserve per-owner revision checks, stable goal IDs (never reused), exact
  details text, and PM-written status. Test with fake services.
- Maintain the generalized briefing skill in `skills/ah-weekly-goals-brief/`.
  No organization-specific commands, source identifiers or personal paths belong there.
