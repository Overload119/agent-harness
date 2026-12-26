#!/usr/bin/env bash
# Run by bb in a new managed worktree of this repository, before the thread starts.
# bb runs `env bash .bb-env-setup.sh` with the worktree as the working directory, and it removes the
# worktree again if this script fails. So it does only what a fresh checkout needs to be usable, and
# nothing that touches the user's BB installation, home directory, or another checkout.
#
# A Git worktree checks out tracked files only: `node_modules` is never there, and the `dist/` bundles
# are gitignored. The four checks in `bun run test:all` need the dependencies; `bb plugin build` and
# `bb plugin dev` build the bundles themselves. Tracked generated resources (dist/skills,
# dist/plugin-skills, src/plugin/skills.ts, src/plugin/instructions.ts) are already in the checkout, and
# the test suite fails if they are stale. Nothing here writes outside this worktree.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

if [ ! -f package.json ] || [ ! -f bun.lock ]; then
  echo "agent-harness: package.json and bun.lock are missing here; is this a checkout of the repository?" >&2
  exit 1
fi

if ! command -v bun >/dev/null 2>&1; then
  echo "agent-harness: bun is required to build and test this repository; install it from https://bun.sh" >&2
  exit 1
fi

echo "agent-harness: bun $(bun --version) in $(pwd)"

# The lockfile is the normal case. A branch that changed package.json without updating bun.lock still
# gets a usable worktree, with a warning, because bb would otherwise remove the environment.
if ! bun install --frozen-lockfile; then
  echo "agent-harness: bun.lock does not match package.json; installed anyway. Commit the updated lockfile." >&2
  bun install
fi

# A newer bb than the pinned SDK reports every shimmed package as stale; say so here rather than let it
# look like a defect in this repository. This check is advisory and never fails provisioning.
if command -v bb >/dev/null 2>&1; then
  if ! bb plugin types --check . >/dev/null 2>&1; then
    echo "agent-harness: note — \`bb plugin types --check .\` does not pass with this bb ($(bb --version)). See RELEASING.md: check the SDK pin with a bb that matches it."
  fi
fi

echo "agent-harness: ready. \`bun run test:all\` runs every check; \`bun run build:plugin\` builds dist/."
