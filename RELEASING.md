# Releases

A push updates `main`; a release is an explicit version, changelog entry, immutable
Git tag and GitHub release. Do not publish a release for every small push.

Every candidate version gets its own branch, is installed locally and tried for a
while, and only then merges to `main`. `scripts/release.ts` holds the flow. Each
command refuses unsafe states and accepts `--dry-run`.

## Version policy

- Patch (`0.7.2`): fixes compatible with the current release line.
- Minor (`0.8.0`): new features. During `0.x` development, breaking changes also
  require a minor bump and explicit migration notes.
- After `1.0.0`, breaking changes require a major bump.

A branch is named `release/<version>`, never `v<version>`: a branch named `v0.7.2`
would block the tag `v0.7.2`. The tag is `v<version>`.

Keep the package name/plugin ID stable so updates retain settings and storage.
Changing stored formats requires a tested migration that preserves existing data.
Never move a published tag; publish a new version to fix a release.

Before choosing the number, read `git log --oneline <newest-tag>..main`. A visible
redesign of an existing surface is a patch unless it adds a top-level feature, and
new maintainer tooling alone is a patch.

## The flow

Substitute the version below. Run steps 1 and 2 from the main checkout; steps 4
to 6 run in the trial checkout.

1. Start the version branch. This creates `release/<version>` from `main` and
   leaves `main` checked out, so one checkout can own the branch.

   ```sh
   bun run release:start 0.7.2 --dry-run   # what it will do
   bun run release:start 0.7.2
   ```

   Add `--push` to publish the branch. Worktree creation reads `origin/<name>` for
   a plain `--base-branch` name, so either push the branch or pass
   `refs/heads/release/0.7.2`.

2. Add the permanent trial checkout beside the repository
   (`../agent-harness-0.7.2`) and install its dependencies:

   ```sh
   bun run release:worktree 0.7.2
   ```

   This is a manual `git worktree add`, not a BB environment. It is permanent:
   BB deletes its own environment worktrees, so a plugin installed from one would
   stop working when BB removes it. Every trial command refuses a
   `.bb/plugins/…/host-data/worktrees` path for that reason.

   Keep `main` checked out in the main checkout. The release fast-forwards it
   there; `release:start` leaves `main` checked out for that reason, and `--switch`
   is only for a checkout that is itself the trial checkout.

3. Spawn worktrees for the work that goes into the candidate from the version
   branch, not from `main`:

   ```sh
   bb thread spawn … --base-branch refs/heads/release/0.7.2
   ```

   `refs/heads/` forces the local branch; a plain name reads `origin/<name>` first.
   Do not check out `release/0.7.2` in a second worktree.

4. Port each finished worktree branch into the candidate in the trial checkout.
   Cherry-pick or merge; do not copy files:

   ```sh
   git cherry-pick <worktree-branch>
   ```

   While porting, update `AGENTS.md` in the version branch for any standing
   convention the candidate adds or changes. It ships with the plugin, so it is
   part of the candidate, not a follow-up. Do the same for the feature README the
   change affects.

5. Try it. Build the candidate and point BB's plugin source at the permanent
   checkout:

   ```sh
   bun run release:trial 0.7.2 --yes
   ```

   The command writes `.agent-harness/release-trial.json` in the main checkout
   with the source it is about to replace, then installs the checkout and verifies
   that BB reports `path:<checkout>` and runs it. If BB keeps the old source, the
   command says so and points at the restore command. Do not run
   `bb plugin remove agent-harness` to force the switch: removal deletes plugin
   settings, secrets and stored data. The plugin ID does not change, so BB keeps
   the settings across a source switch.

   Re-run the same command after each change. When the trial ends:

   ```sh
   bun run release:trial-restore --yes
   ```

   This installs the recorded source again (for example
   `git:https://github.com/Overload119/agent-harness.git@main`) and verifies it.
   The record stays in the file with a `restoredAt` time.

6. Release from the trial checkout, once the trial is approved. Inspect first,
   then confirm:

   ```sh
   bun run release --dry-run
   bun run release --yes
   ```

   In order, it:

   - refuses a dirty tree, a branch that is not `release/<version>`, `main` with
     commits the branch lacks, a version that is not newer than the newest tag, a
     tag that exists locally or on `origin`, an empty `## [Unreleased]` section,
     and a `main` checkout that is not clean;
   - bumps `package.json` and the lockfiles with
     `npm version <version> --no-git-tag-version --ignore-scripts`, and moves the
     `## [Unreleased]` notes under `## [<version>] — <date>` with a fresh empty
     Unreleased heading;
   - commits `Release Agent Harness v<version>`;
   - runs `bun run test:all --strict`, the unchanged release gate, on that commit;
   - merges the branch into `main` with `--ff-only` in the main checkout, so the
     tagged commit is the gated commit; a `main` that moved is refused with the
     merge command to run;
   - tags `v<version>` on that commit, pushes `main` and the tag atomically, and
     creates the GitHub release with `gh release create --verify-tag` and the
     changelog notes file;
   - runs `bb plugin publish --check .` and prints its result. A failed listing
     check does not fail a release that already reached GitHub.

   `--date YYYY-MM-DD` sets the changelog date. `--notes-file <path>` supplies the
   changelog body when `## [Unreleased]` is empty. The notes are also written to
   `.agent-harness/release-notes-v<version>.md` in the release checkout, ignored
   by Git, for the GitHub release.

   If a step after the commit fails, fix the cause and rerun: the bump and the
   changelog section are idempotent, an existing tag is refused, and the push is
   the last write before the release is created.

7. Confirm what reached the remote:

   ```sh
   git ls-remote --tags origin 'refs/tags/v0.7.2*'
   gh release view v0.7.2
   bun run release:status
   ```

## The SDK pin

The pin is the SDK the plugin is typed and tested against, and BB shims its own
copies of the SDK and the UI packages at runtime. So the pin follows the bb the
plugin is run in, never npm's newest release: a newer pin than the local bb makes
`bun run test:all` fail `sdk` as "older than the pinned", and an older pin makes
it SKIPPED, which `--strict` counts as a failure. Bump the pin in the candidate,
before the release, never after it.

1. Look at what the local bb ships and at the drift:

   ```sh
   bb --version
   bb plugin types --check .
   ```

   The check names the pin, the host, and every shimmed package whose declared
   version is behind (`sonner`, `vaul`, the portal radix families, ...).

2. Re-pin to that bb, in the candidate checkout or a worktree based on
   `refs/heads/release/<version>`:

   ```sh
   bb plugin types .          # rewrites the pin and the shimmed devDependencies
   bun install                # bun.lock
   npm install --package-lock-only --ignore-scripts   # package-lock.json
   ```

   Commit `package.json` and both lockfiles together. The Mermaid bundle's stamp
   hashes `bun.lock`, so any dependency change rebuilds it:

   ```sh
   AH_REBUILD_SKILL_BUNDLES=1 bun run export:skills
   ```

   Commit the rebuilt `dist/plugin-skills/ah-mermaid/scripts/render-mermaid.ts`
   and its `.build.json` too, or the distribution test fails.

3. Fix what the new declarations report, then gate:

   ```sh
   bun run typecheck:plugin
   bun run test:all --strict
   bun run precommit
   ```

   Read the SDK's own `bundled-types/` for the renamed entry points. A package
   bb shims at runtime may need a test-DOM global it did not need before (the
   0.6.255 radix packages read `EventTarget` and `Document` from `globalThis`).

4. Raise `engines.bb` and `engines.bbPluginSdk` to the bb release that ships the
   new pin. A pin bump is a support change: `bb plugin outdated` then reports
   "requires newer bb" to anyone below it, and an older bb would silently ignore
   an entry point the plugin now calls.

5. Write it in `## [Unreleased]` under **Upgrade**, the way the notes for the
   previous release state the minimum bb and the pin.

A pin that is behind the local bb is the honest state only while the plugin is
not released: the `sdk` step says what to do and `--strict` stops the release.

## Marketplace listing

The repository is not listed yet. Listing is self-service and needs all of these:

- the `bb-plugin` GitHub topic:
  `gh repo edit Overload119/agent-harness --add-topic bb-plugin`;
- a `bbMarketplace` category in `package.json`, for example
  `"bbMarketplace": { "category": "thread-management" }` — the check prints the
  allowed ids;
- the pushed `vX.Y.Z` tag. The listing reads the tag, not the branch.

`bb plugin publish --check .` reports each missing item and never publishes. Pushing
`main` alone does not create a listing. Listing is a product decision (category and
screenshots) that the maintainer makes; the release flow reports the state and stops.

## Refusals and recovery

- `release:start` refuses a dirty tree, an existing branch or tag, a version at or
  below the newest tag, and a repository without `main`.
- `release:worktree` refuses an existing checkout, a BB-managed path, and a branch
  that does not exist.
- `release:trial` needs `--yes`, refuses a checkout on another branch, and refuses
  a path BB deletes.
- `release` needs `--yes`, and gates the release commit itself. If the gate
  fails, the release commit stays on the branch and nothing is merged, tagged or
  pushed; fix the cause and rerun.
- If the marketplace check fails after a successful push, the release stands. Add
  the topic or category and publish a new tag; do not move the tag.

## User updates

- `@main` tracks commits on the branch, including unreleased work.
- `@^0.7.0` tracks compatible tagged releases from `0.7.0` up to, but excluding,
  `0.8.0`. BB also checks the plugin's engine requirements.
- `@v0.7.2` or an exact commit is pinned.

For tracking installs, users run `bb plugin update agent-harness`. Updates retain
BB-managed settings/storage for the same plugin ID; uninstalling deletes saved
configuration. Do not recommend uninstall/reinstall to users who want to preserve
settings. Existing `@main` installations can continue using that source.
