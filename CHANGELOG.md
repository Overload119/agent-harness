# Changelog

User-visible changes and upgrade notes for tagged releases. Commits on `main`
can include unreleased work; pushing a commit does not automatically make a release.

## [Unreleased]

## [0.7.2](https://github.com/Overload119/agent-harness/releases/tag/v0.7.2) — 2026-12-26

### Added

- **Decision points.** Every decision and product review carries a value from
  0 to 1000, set with `--points` or suggested from what the item already holds
  (a brief, mock tabs, options, linked decisions, blocking, a review). The card
  shows the value, answering awards it once to a per-day ledger, a `+N points`
  toast names today's total, and a **Points** view draws the year as a
  contribution grid with today, this week, day streak and all-time totals.
  The ledger starts when this version does; earlier answers are not backfilled.
- **Project scoping.** Decisions, Product Review and Hierarchy now open on the
  open thread's project, with the PM tree and All one click away, each with its
  own count. The choice is remembered per thread. Every listed item carries
  `projectId`, so `decisions list --json` can group by project.
- **Replace a review's pictures in place.** `decisions review <id>
  --proof-screenshot <path>` swaps an open review's screenshots, with the same
  freshness, size and count rules as recording. The card then says
  **Pictures replaced 4m ago**, names the thread in the tooltip, and a review
  with a merge offer rotates its revision, so an older approval cannot be used.
- **Preview lanes for contributors.** `bun run preview` serves the built panel
  against the fake host, where a click really runs `decideDecision`; `bun run
  preview:bb` starts an isolated `bb-server` in a temp directory, installs this
  checkout into it and proves a page draws. Both stay out of the gate.
- **One check entry point.** `bun run test:all` runs tests, types, the SDK pin,
  the build with a tracked-file drift check, the picture report and the clean
  archive install, each timed, and reports a check it cannot judge as SKIPPED
  rather than a pass. `bun run visual:report` renders the changed screens from
  the shipped components; `test/e2e` walks a whole answer journey on a fake BB.
- **Skill evals.** `bun run eval:skills` runs a case by hand against a pinned
  model and grades it with another model family; it is never scheduled and
  never part of the gate.

### Changed

- The `adhd` skill is folded into `plain-communication`: summaries, the one
  compact visual, and the rewrite rule now live in one skill, so a request no
  longer depends on the user naming ADHD. `plain-communication` also says to show
  the shape when an answer is about how things relate, rather than listing
  identifiers in a sentence.
- Decision and review cards draw four labelled blocks (summary, what changes,
  what passed, where and if you wait), one bordered row per fact, and no
  expandable section; technical facts live in `--context`, which `decisions
  show` prints in full.
- The repository is formatted with `bun fmt` and gated by `.githooks/pre-commit`
  (`bun run setup:hooks` once per checkout). `.prettierrc` now pins the settings,
  so a checkout outside your home formats identically.
- `.bb-env-setup.sh` prepares a fresh Git worktree with one command, and the
  Mermaid bundle carries a build stamp so a different Bun does not rewrite a
  tracked file.

### Upgrade

- **bb 0.52 or newer.** The plugin is typed and tested against SDK 0.6.255, the
  SDK that bb 0.52.0 ships: `engines.bb` says `>=0.52` and the pin says `0.6.255`.
  This plugin is maintained for one install on the newest stable bb; an older bb
  reports "requires newer bb" and keeps its installed version.
- No migration. The plugin ID and stored formats are unchanged. Points and the
  project scope appear on first load; both read old records without a rewrite.

## [0.7.1](https://github.com/Overload119/agent-harness/releases/tag/v0.7.1) — 2026-12-21

### Added

- **Locate Current Thread in Sidebar** (Cmd+Shift+L on macOS, Ctrl+Shift+L
  elsewhere) highlights the focused pane's thread in the open left sidebar.
  Only the sidebar scrolls, and only when needed. Keyboard focus, the composer
  caret and the open panes stay unchanged. The highlight respects reduced motion.
- The command needs an existing row. It does not open the sidebar, expand
  groups or change filters. Rebind or disable it in **Settings → Keyboard**.

### Upgrade

- No migration. The plugin ID, BB 0.49 minimum and SDK 0.6.132 pin are unchanged.
  For `@main` and `@^0.7.0`, run `bb plugin update agent-harness`. Exact tags
  stay pinned.

## [0.7.0](https://github.com/Overload119/agent-harness/releases/tag/v0.7.0) — 2026-12-21

### Added

- Product reviews can now offer **Looks good, merge** for one verified local
  candidate. The card shows the candidate SHA, target branch, target SHA and
  passing attempt ID. The asking thread receives a separate approval record.
- This is optional per review. **Looks good** still accepts the product only.
  **Needs changes** still sends feedback. Neither grants merge permission.
- The caller must recheck the exact candidate, target and passing attempt.
  Changes require fresh verification and approval. Agent Harness does not
  execute a merge or authorize a push or deploy.

### Upgrade

- No migration or project setting is needed. Existing reviews keep their
  current behavior. The plugin ID, BB 0.49 minimum and SDK 0.6.132 pin are
  unchanged. For `@main`, run `bb plugin update agent-harness`. The `@^0.6.0`
  range stays on 0.6.x and exact tags stay pinned. Reload sessions to get
  the updated decisions skill.
- See [Local merge reviews](https://github.com/Overload119/agent-harness/blob/v0.7.0/plugin/decisions/README.md#local-merge-reviews)
  for the opt-in flags, API and approval checks.

## [0.6.0](https://github.com/Overload119/agent-harness/releases/tag/v0.6.0) — 2026-12-20

### Added

- Choose which skills Agent Harness adds to BB sessions. Disable one skill or
  all bundled skills without losing individual choices. The plugin also omits
  the standing rules that load disabled skills.
- Right-click a PM, PM Lead or Chief of Staff thread to open **Agent settings**.
  Edit standing instructions and review, correct or forget notes. Agents can
  save notes without asking first. Each note links to its source thread.
  A PM or PM Lead that owns goals also has a
  **Goals** tab with the existing editor.
- Settings and notes follow the owning thread across worktrees in the same BB
  project. Workers receive guidance and notes without the memory tool. Working
  arms of the Chief of Staff can update its memory.

### Changed

- **Brief sources** now groups BB projects separately from integrations. The
  project grid adapts to the panel width and shows how many projects you selected.
- **Review sources** shows a summary before **Apply sources** becomes available.
  If you edit a source, review the updated selection before saving.

### Removed

- Retired the duplicate `memory` skill, Markdown notebook tooling, `ah-memory`
  CLI and internal `do-later` command. Use BB Memory for shared facts.

### Upgrade

- The plugin ID, existing BB data and minimum versions (BB 0.49 and SDK
  0.6.132) are unchanged. For `@main`, run `bb plugin update agent-harness`.
  The `@^0.5.0` range stays on 0.5.x. Exact tags stay pinned. For new installs,
  use `@^0.6.0` to track 0.6.x. Reload existing agent sessions to pick up the
  new tools and instructions.
- No Markdown notes are imported. Legacy setup keeps user notes and local
  edits. Review old notes and copy useful shared facts with
  `bb memory add --scope project`. Remove unused local CLI copies manually.

### Validation scope

- UI checks used sample data outside a live BB session. No live settings,
  memories or brief sources were changed to test this release.

## [0.5.1](https://github.com/Overload119/agent-harness/releases/tag/v0.5.1) — 2026-12-19

### Fixed

- Git installs and updates no longer fail while building the Decisions and
  Hierarchy frontend. Those views no longer import the server SDK, which BB
  does not install as a development dependency during Git updates.
- Releases now check the Git build from a clean copy with the same dependency
  flags BB uses.

Run `bb plugin update agent-harness` for branch or compatible release-range
installs. The plugin ID, settings, storage, and minimum BB and SDK versions
are unchanged.

## [0.5.0](https://github.com/Overload119/agent-harness/releases/tag/v0.5.0) — 2026-12-19

### Added

- `chief-of-staff` skill: how a `Chief of Staff:` thread runs PM threads and their
  Coder and Analyst workers. It covers the title and notification conventions,
  BB's four-level thread depth limit, hiring a PM or a worker with ready prompt
  templates, passing work down, reading reports, what blocks the user, and taking
  over the role without losing the tree.
- Goals page in BB's navigation rail. Each goal has a stable ID (`g1`, `g2`, …)
  and an owner: a thread titled `PM: …` or `PM Lead: …`, or Unowned. Each owner's
  list has its own revision; the owning PM writes a status (`on-track`, `at-risk`,
  `done`) and a note. New `bb agent-harness goals get|set|assign|status` and the
  `goals-changed` realtime event. Threads in a PM's family get its goals in their
  instructions. New `--goal` request suffix records a request as a goal.
- Decisions tab: decisions and product reviews that wait on the user, recorded
  with `bb agent-harness decisions add|list|show|decide|withdraw|brief|mock|review|goal|link`.
  Cards carry briefs with explain-inline pages, mock tabs, earlier answers, a goal
  pill and a side chat; open items sort blocking, main goal, lower goal, no goal,
  then oldest. Decision IDs in chat open their card; Cmd+Enter sends; drafts are
  kept per item; items archive with their asking thread. Product reviews need a
  link, where it lives, numbered steps, what changed/why/what is asked, and a
  screenshot or recording as proof; answers are **Looks good** and **Needs
  changes**, and **Dismiss** has an Undo. New `decisions` skill. A setting turns
  the tab and the chat links off.
- Hierarchy view in the Decisions tab: who reports to whom with direct, total and
  working counts, and a graph of the last 7 days of messages between You, threads
  and scripts. Side chats shows the child threads of the current thread.
- Thread search: press Cmd+Shift+K (Ctrl+Shift+K on Windows/Linux), or run
  **Search Threads…**, to find a thread by words from its title, first prompt, or a
  side chat question, in the last 30 days (archived threads on request). Ranking
  runs locally: BM25 with a fuzzy layer for typos and half-typed words. Before you
  type, the dialog lists the threads you last messaged. A side chat result opens in
  its parent's Side chats tab. Agents can use `bb agent-harness search`, `search
  status` and `search reindex`.
- Optional rerank of the top 10 search results by a local Ollama model, off by
  default. Settings: on/off, Ollama base URL (`http://localhost:11434`), and model
  (`d3:4b`). When Ollama does not answer within 3 seconds, the BM25 order stays and
  the dialog says why.
- Spoiler blocks: a `spoiler` fenced block in an assistant message shows as a
  **Show answer** button, and its content enters the page only after the click.
  It can hold Markdown, code, and an `explain-inline` page from the thread's
  storage (up to 1,000,000 bytes). A `::spoiler-marks{round="N"}` line adds **Got
  it** / **Missed** under each opened answer and one **Send** that posts all marks
  as a single reply, once. New plugin-only `spoiler` skill and
  `bb agent-harness spoiler check [<pages...>] [--thread <id>]`.
- Child thread context: a thread with a parent (not a side chat) gets
  instructions naming its parent and up to two more ancestors by title, and how to
  read a bare first message in the parent's area. It stays on when the standing
  preferences setting is off.
- Side chats can be opened on one chat from another view through the
  `agent-harness:open-side-chat` window event.
- `newQuestion` accepts an optional `firstMessage`, which starts the fork's first
  turn.
- `explain-inline`: a **Get PNG** button on Mermaid diagrams, a fit check in the
  render recipe (exit code 4, page still written) and a fit report in each page,
  plus guidance on fitting figures to the chat column.

### Changed

- Goals setup is now **Brief sources** (BB projects, a code host, Slack, guidance),
  set with `bb agent-harness setup --sources`. The code host is GitHub or GitLab;
  a GitLab source saved by 0.4 carries over as a GitLab code host. The `weekly-goals-brief` skill runs
  only on request and writes one section per owning PM, then Unowned.
- `restate` records its closing question with `bb agent-harness decisions add`.
- The **Side chats** heading has a caret that closes only the list; the open chat
  or draft keeps the space. The choice applies to every thread. The heading shows
  the number of chats once all are loaded, and the number of unsent drafts. **New
  chat** is now a **+** button on the heading.
- Side chat drafts are read and written through storage helpers that never throw,
  so a full or disabled browser storage no longer breaks the panel.
- `r-teach` keeps the overview in chat and asks rounds of about five questions,
  each answer in a spoiler block, reads the user's marks, and ends with a typed
  check of held-out questions. Without the plugin it falls back to typed rounds.
- `premortem` covers code that moves to a new app or service; `be-ambitious`
  researches first and asks in numbered rounds with a recommended answer;
  `r-plan` and `premortem` size work in lines changed and merge/pull requests, not
  durations; `restate` can record its closing question as a decision item where
  the harness offers one.
- The plugin now registers `bb.agents.configure` and selects all of its skills by
  name from the generated `src/plugin/skills.ts`.

### Removed

- Weeks, the dedicated Goals thread, the timezone, scheduled briefs and the Goals
  automation; the per-thread Goals tab; the old `goals set` flags; the
  `cron-parser` dependency.

### Upgrade

- Saved week-based goal text moves once into Unowned goals (IDs `g1`, …), and the
  old evidence sources become Brief sources. The old "Agent Harness goals"
  automation is paused once, after `bb automation show` confirms it is the
  harness's own (its 0.4 name or prompt). It is never deleted; delete it in BB's
  Automations when you no longer need it. If it cannot be read or paused, or it
  does not look like the harness's own, it is left unchanged and the plugin log
  says why. The pause is tried once.
- Decisions, pages and proof are new storage (KV `decision:` keys and SQLite
  tables). While the Decisions tab is on, the message flow job reads message events every 5 minutes into KV
  `message-flow:state` and `message-flow:snapshot`; scripts whose messages start
  with an `ALL_CAPS:` or `[tag]` marker show as scripts.
- No new BB minimum: still BB >=0.49 and Plugin SDK >=0.6.132. Spoiler blocks
  use BB's experimental code-fence renderer, which a BB update can change.
- Run `bb plugin update agent-harness`. Settings and storage are unchanged; marks
  that were sent are stored under new `spoiler-reply:` keys.
- If the separate Spoiler plugin is installed, disable it: two plugins that claim
  the `spoiler` language make BB fall back to its plain code block.

## [0.4.0](https://github.com/Overload119/agent-harness/releases/tag/v0.4.0) — 2026-11-29

### Added

- Message navigator: press Cmd+Shift+U (Ctrl+Shift+U on Windows/Linux) in a
  thread, or run **Jump to One of My Messages…** from the command palette, to list
  the messages you sent there. Filter them and press Enter to scroll the transcript
  to one. Messages from automations and other agent threads are left out. The
  shortcut can be rebound or disabled in BB's keyboard settings.
- Side chats rows show BB's own status glyph (working spinner, unread dot) and a
  **More actions** menu with BB's native thread actions. Opening a chat while the
  panel is visible marks it read.
- `explain-inline` now plans explanations from the bottom up: smallest piece first,
  one idea at a time, the whole system last, and one real example throughout.
- `premortem` output starts with a failure table that scores severity, likelihood,
  and detection difficulty in separate columns, numbered to match the entries below.

### Changed

- **New chat** in Side chats opens an **Unsent question** draft. The hidden fork is
  created only when you send, in one request with the question, attachments and the
  composer's execution settings. A rejected send keeps the draft for retry. The
  `newQuestion` RPC still creates an idle fork for agents and other callers.
- `adhd` and the standing instructions put the tl;dr first, followed by a horizontal
  rule and the full message, instead of appending it at the end.
- Raise the Plugin SDK pin to 0.6.132 and align the type-only declarations of the
  packages BB provides at runtime.

### Upgrade

- Requires BB >=0.49 and Plugin SDK >=0.6.132 (previously BB >=0.47). Update BB first.
- Existing `@main` installs: run `bb plugin update agent-harness`. The plugin ID,
  settings and storage formats are unchanged. No setup rerun is required.
- `@^0.2.0` and `@^0.3.0` ranges do not include this minor release. To follow 0.4.x,
  switch the source to `@^0.4.0` or `@main`.
- If another plugin already binds Cmd+Shift+U or provides its own message navigator,
  rebind or disable one of them in BB's keyboard settings.

### Verification

All 83 tests, plugin typechecking, `bb plugin types --check .` (now current with host
0.6.132), the plugin build and an isolated production-only build passed. The message
navigator test covers listing, filtering and closing on Enter, and checks the jump
helper separately, because the test DOM does not run Radix's focus-return callback
that triggers the jump. No live plugin activation was performed.

## [0.3.0](https://github.com/Overload119/agent-harness/releases/tag/v0.3.0) — 2026-11-15

### Added

- Self-contained `explain-inline` skill: a reusable explanation component
  library (Lifecycle, CodeMap, CodeTour, Mermaid, Chart, Grid/Stat, Steps,
  Callout) with guidance on when to use each, and an embedded offline Pele
  1.13.0 Mermaid renderer. Lifecycle and CodeMap draw directed arrows between
  parts; Lifecycle animates a marker along each active step. Pages follow BB's
  live theme. Changed lines use BB's Diff tab or a `diff` code fence; the library
  has no Diff component.
- Portable `premortem` and `r-teach` skills, including source-verified questions,
  visual answer reveals, and optional reminders requiring an explicit request.

### Fixed

- Remove development history and assumed tools from reusable skill instructions.
- Correct memory lookup commands, default-branch handling, and GitHub CLI guidance.
  Preserve unrelated changes when committing, use available browser tools for
  verification, and keep teaching answers hidden until the reveal step.

### Upgrade

- Existing `@main` installs: run `bb plugin update agent-harness`. The plugin ID,
  settings and storage formats are unchanged. No setup rerun is required.
- BB >=0.47 and Plugin SDK >=0.6.75 remain required. The explanation extraction
  recipe uses Bun; generated pages work offline in a modern browser with
  `DecompressionStream`. Mermaid rendering is embedded in the skill.
- Exact tags remain pinned; `@^0.2.0` does not include this minor release.

### Verification

All 75 tests (892 assertions), plugin typechecking, the plugin build and an
isolated production-only build passed. Offline browser checks covered playback,
responsive layouts and reduced motion. `bb plugin types --check .` still reports
the existing SDK pin drift (repository 0.6.75; validating host 0.6.132); SDK and
host-shim dependency pins were not changed in this release. No live plugin
activation or live schedule changes were performed.

## [0.2.0](https://github.com/Overload119/agent-harness/releases/tag/v0.2.0) — 2026-11-07

First tagged release of the combined Agent Harness BB plugin.

### Added

- One BB plugin with reusable skills, optional standing instructions, Side chats,
  and configurable weekly Goals with scheduled briefs.
- Native child-thread composer in thread actions and through Cmd/Ctrl+Shift+Enter,
  with rich input, execution controls, parent notifications and stay-on-page preferences.
- Reviewed Goals setup, timezone-aware weeks, protected goal saves, scoped evidence
  sources, and recovery after interrupted setup.
- Portable skills-only exports and a sync-harness workflow for reviewing reusable
  improvements from other projects.

### Changed

- Use `bb plugin install` as the primary installation path. The legacy bootstrap
  remains available separately.
- Replace the old plan/PRD pair with `r-plan` and one executable plan.
- Generalize examples and remove personal service dependencies from shipped guidance.
- Keep destination install manifests and source-checkout skill copies out of Git.

### Removed

- Retired loop runner, run-state helper, visualizer and memory turn counter.

### Upgrade

- Requires BB >=0.47 and Plugin SDK >=0.6.75.
- Existing `@main` installs: run `bb plugin update agent-harness`. The plugin ID and
  storage keys are unchanged; existing setup, saved goals and preferences remain.
  No setup rerun or automation replacement is required. New composer preferences
  begin with defaults; settings from a different plugin are not imported.
- Do not uninstall first: removal deletes saved plugin configuration. If another
  plugin provides the same child-thread action, keep only one shortcut binding enabled.
- New users can track patches in this release line with `@^0.2.0`, or use `@main`
  for the latest commits. An exact `@v0.2.0` install is pinned and does not track updates.
- Legacy bootstrap users and separate Goals/Side chats plugins are not automatically
  migrated. Existing personal goal databases are not imported.

### Verification

The code passed 67 tests, typechecking, SDK compatibility checks, plugin builds,
and an isolated production-dependency build. No live plugin activation or live
schedule changes were performed as part of release verification.
