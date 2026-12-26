# Agent Harness

Agent settings, reusable skills, standing instructions, a child-thread composer, Side chats, a message navigator, thread search, spoiler blocks, goals owned
by PM threads, and a Decisions tab with product reviews and a Hierarchy view, shipped as one BB plugin. This is a distribution repository: maintaining it does not require
installing its skills or preferences into this checkout.

## Install

Install the published version from `main`:

```sh
bb plugin install git:https://github.com/Overload119/agent-harness.git@main
```

For a new installation that follows tagged patches in the 0.7 release line:

```sh
bb plugin install 'git:https://github.com/Overload119/agent-harness.git@^0.7.0'
```

This range accepts `0.7.x` releases starting at `0.7.0`. A `@^0.6.0` installation
stays on `0.6.x`. An exact `@v0.7.0` install stays pinned. `@main` follows the
latest commits, including unreleased work. Existing `@main` users
can keep their current source. See [CHANGELOG.md](CHANGELOG.md) for release and
upgrade notes, and [RELEASING.md](RELEASING.md) for the publication process.

A private repository works when the machine running BB has Git access. No public
marketplace listing is required. BB installs dependencies, builds the plugin,
and makes its skills available to agent sessions. Requires BB >=0.52 and Plugin
SDK >=0.6.255, the SDK that bb 0.52.0 ships.

For an existing permanent local checkout, run this from the repository root:

```sh
bun run install:plugin
```

The helper installs dependencies, refreshes exports, builds, invokes BB's plugin
installer, then verifies that `agent-harness` is running from that exact checkout.
It needs Bun, npm, and BB. BB registers the path in place, so keep the checkout on
disk. If dependencies and exports are already current, the direct equivalent is:

```sh
bb plugin install /path/to/agent-harness
```

Plugins are installed once per BB installation, not separately in each project.
Existing sessions may need a restart to discover new skills and instructions.
Source changes do not activate the plugin automatically. The Git command reads
the published branch; unpushed changes are available only through a local install.

### Trial a candidate version

A version is prepared on `release/<version>` and tried from a permanent checkout
before it reaches `main`. From the main checkout:

```sh
bun run release:start 0.7.2          # create release/0.7.2 from main
bun run release:worktree 0.7.2       # permanent checkout in ../agent-harness-0.7.2
bun run release:trial 0.7.2 --yes    # build it and switch BB's source to it
bun run release:trial-restore --yes  # put the previous source back
```

Use a permanent checkout, never a `.bb/plugins/…/host-data/worktrees` path: BB
deletes its own environment worktrees, and a plugin installed from one would stop
working. The trial switches the plugin source for the same plugin ID, so settings
and stored data stay. The release itself runs `bun run release` from that checkout;
it keeps `bun run test:all --strict` as the gate and reports what the marketplace
listing still needs. See [RELEASING.md](RELEASING.md) for the porting, refusal,
restore and listing rules.

## Upgrade a Git installation

If installed from the Git URL above with `@main`, run:

```sh
bb plugin outdated
bb plugin update agent-harness
```

Review and confirm the proposed update. BB follows the installed branch, builds
and reloads a compatible version. Use `bb plugin source agent-harness` to check
its resolved commit afterward. Git tags or exact commit installs are pinned;
the same update command also works within a Git release range such as `@^0.7.0`.

Updates keep the same plugin ID, settings and BB-managed data. Version 0.6 adds
agent settings to existing PM and Chief of Staff threads. It does not import
Markdown notes. Review those notes and add shared facts to BB Memory with
`bb memory add --scope project`. Reload existing agent sessions to pick up
the new instructions and tools.

Use update without uninstalling first. `bb plugin remove` deletes plugin settings,
secrets and schedules; reinstalling an already-installed managed source is refused.
There is no need to rerun `bb agent-harness setup` unless you want to change its
configuration. A failed activation restores the previous version and reports the
failure; inspect `bb plugin update-jobs` or `bb plugin logs agent-harness`.

## Configure after installation

Run this inside a BB thread to open the setup form:

```sh
bb agent-harness setup
```

The same form is available in **Settings → Agent Harness → Brief sources**. From an
ordinary terminal, pass `--thread <id>` or use settings. Select the BB projects that a goals
brief can read. Under **Integrations**, choose GitHub or GitLab repositories and
Slack channels. Add optional guidance, then select **Review sources**. Check the
summary and select **Apply sources** to save. Installation creates no threads and
no automations.

Goals live on the **Goals** page in BB's navigation rail. Each goal has a stable
ID (`g1`, `g2`, …) and an owner: a thread titled `PM: …` or `PM Lead: …`, or
Unowned. There are no weeks and no schedule; a brief runs only when you ask for
one. A PM reports progress with `bb agent-harness goals status`, and the `--goal`
request suffix adds a request to the right list. External code-host and Slack access is
checked by a brief through existing agent tools; setup copies no credentials and
imports no personal goal data. See [Goals and brief sources](plugin/goals/README.md).

Right-click a `PM: …`, `PM Lead: …` or `Chief of Staff: …` thread and select
**Agent settings…**. The BB project and the owning thread identify the agent,
not its name or worktree. The plugin stores these settings in BB's database.
A running session gets the new guidance when BB reloads it.

- **Instructions** holds the standing guidance you write.
- **Memory** shows lessons the agent can save without approval. Review the source
  thread, edit a note, or forget it and its saved versions. The plugin keeps up
  to 32 notes and 50 previous versions per agent. Forgetting a note does not
  erase conversations. Use `bb memory` for facts shared across the project.
- **Goals** opens the same editor as the Goals page, limited to this PM's list.
  It appears only while that PM owns at least one goal.

A PM's workers receive its guidance, notes and goals but do not get their own
settings or the agent memory tool. Ordinary children of the Chief of Staff
share its settings and can update its memory. Coders and Analysts remain
workers, and a nested PM has its own settings. Forks do not inherit a profile.

The **Decisions** tab lists the choices and finished UI work that wait on you,
sorted by blocking and by goal. Agents record them with
`bb agent-harness decisions add`; your answer goes back to the asking thread. See
[Decisions, product reviews and the Hierarchy view](plugin/decisions/README.md).
Product reviews still have two answers by default. A verified candidate can
opt in to **Looks good, merge** for one exact local merge. **Looks good**
alone never authorizes a merge. The plugin does not run Git, push or deploy.

## What it includes

| Skill | Purpose |
| --- | --- |
| `user-scenarios` | Explain behavior through verified user steps, conditions, and before/after results. |
| `explain-inline` | Show interactive explanations with a one-file offline component library and embedded Pele Mermaid renderer. |
| `premortem` | Verify new failure scenarios before shipping, with detection, recovery, and a ship/hold decision. |
| `r-teach` | Teach through a visual overview in chat, rounds of about five questions with answers behind **Show answer** buttons, self-marked results, and a typed check. |
| `r-plan` | Keep researched scope, acceptance criteria, implementation units, progress, and verification in one `PLAN.md`. |
| `restate` | Check the intended task with `--restate` before doing work. |
| `adhd` | Rewrite an answer with `/adhd`, or append summaries when standing instructions enable them. |
| `unsure` | Examine whether a proposed solution addresses the right problem. |
| `handoff` | Preserve the goal, constraints, evidence, and next action for a fresh session. |
| `be-ambitious` | Improve a prompt's sources, methods, and verification without expanding its scope. |
| `plain-communication` | Write clear technical explanations without losing conditions, negations, or exact identifiers. |
| `working-artifacts` | Keep working plans and evidence in the active project. |
| `thread-routing` | Handle child/sibling relationships, execution settings, and notification modes. |
| `completion-focus` | Return focus to the captured origin for `--notify`. |
| `sync-harness` | Manually generalize personal harness improvements with install checks and resumable review checkpoints. |
| `weekly-goals-brief` | On request, assess goals per owning PM from scoped evidence, or make an explicit goal change. |
| `decisions` | Record, read and answer decisions and product reviews that wait on the user, with briefs and mocks. |
| `chief-of-staff` | Run a tree of threads: a Chief of Staff over PMs, and PMs over Coder and Analyst workers. Covers hiring, briefs, passing work down, reading reports, and what blocks the user. BB plugin only; not in the skills-only export. |
| `side-chats` | Use the panel for context-preserving questions and selected-answer handoffs. |
| `spoiler` | Hide an answer behind a **Show answer** button and collect "Got it" / "Missed" marks. BB plugin only; not in the skills-only export. |

The full plugin also ships the retained commit, review, verification, shipping,
implementation-research, Mermaid, and oneshot skills. `r-plan` replaces
the old plan/PRD pair. The loop runner, run-state helper, visualizer, and memory
turn counter are removed.

For shared durable notes, use BB's built-in Memory plugin (`bb memory`). Project
memory follows the BB project across its local and remote worktrees on the
same server. It is not a file in the checkout or private to one agent. Agent
Harness does not provide a competing `memory` skill or import repository notes.

`handoff` and `be-ambitious` are useful additions to the original four: they
preserve context between sessions and improve a task's evidence and verification.
The skills do not require organization-specific services. The retained `ah-inspire`
workflow requires external `gh`, DeepWiki, and Exa capabilities; installing the
plugin does not install those commands or services. Mermaid rendering requires
Bun; its rendering dependency is bundled. Thread routing and focus require
a harness with the corresponding capabilities; the skills include BB instructions
and report unsupported capabilities instead of silently changing the request.

### Choose which skills BB adds

Open **Settings → Installed plugins → Agent Harness**. All bundled skills
are on by default. Turn off an individual **Skill:** switch to omit that skill.
Turn off **Enable bundled skills** to omit them all without losing individual
choices. For example, to omit `ah-review` from the CLI:

```sh
bb plugin config agent-harness set skill-ah-review false
```

Use `true` to restore it. BB applies the selection when it next builds the
agent configuration. A busy environment can keep its old list until it restarts.
Disabling a skill also removes the standing rule that loads it. This does not
change other copies of the skill, existing conversations, panels, parent
context, or independent preferences such as the browser and title rules.

### Standing instructions

The plugin contributes [instructions/AGENTS.md](instructions/AGENTS.md) to agent
sessions. It does not write to your project's or user's `AGENTS.md`. The block
activates the communication style, summaries, artifact conventions, request
modifiers, browser preference, and BB title icons. Detailed behavior stays in skills.

Turn this instruction contribution off in the plugin's settings using **Use
communication, request-modifier, and artifact preferences**. Skills and the panel
remain available. Changes apply when BB next constructs the provider session.

Examples:

```text
Investigate this bug without changing code. --child claude stuck
Review this diff in the same workspace. --sibling codex off
Check that you understand this task. --restate --child
Run these checks and return here afterward. --notify
```

A child belongs to the origin. A sibling shares the origin's parent, or remains
top-level when the origin has no parent. Siblings use the origin's execution
settings. `auto` reports all outcomes to the new thread's parent; `stuck` omits
successful completions; `off` suppresses all automatic parent reports. A top-level
sibling has no parent to notify. `--restate` prevents spawning unless the user
explicitly asks to continue. Quoted flags and requests to document them do not
activate routing.

### Child-thread composer

Choose **New Child Thread…** from a thread's actions menu, or press
**Cmd+Shift+Enter** (macOS) / **Ctrl+Shift+Enter** (Windows/Linux) while its
composer is focused. You can also add it as a row quick action through
**Customize actions**.

The dialog uses BB's native composer, including mentions, attachments, voice,
and execution controls. It starts a fresh child in the parent's project and
workspace. Choose parent notifications and whether to stay on the current page;
successful creation remembers those choices and the selected provider.

The UI ships with the BB plugin; importing only skills does not add it. If another
plugin provides the same action/shortcut, keep one shortcut binding enabled and
remove the duplicate action registration when migrating. This installation does
not modify another plugin. See [composer details](plugin/child-thread-composer.md)
for draft handling, agent access, and verification limits.

### Side chats panel

Open **Side chats** in a thread's panel and choose **+** (New chat) on the
**Side chats** heading. It opens an **Unsent question** draft; nothing is created
until you send it. Unsent drafts survive a reload of the same window. Each chat inherits
the source conversation and keeps its first local user question as its list label.
Rows show BB's working spinner or unread dot, and **More actions** opens BB's native
thread actions for that chat. Reopen a question to continue it;
use **Send to main thread** on an assistant answer to queue only that answer back.
Archive with **×** and use **Undo** within ten seconds. The caret on the heading
closes the list only: the open chat or draft stays and takes the freed space, and
the choice applies to every thread. The heading shows how many chats there are
once the whole list is loaded.

Native BB chat owns drafts and execution controls. Failed refreshes keep the open
chat and previous rows. New chats are lifecycle-owned by their source, so source
archival/deletion applies to them. Existing built-in and Brain Shortcut side-chat
history remains recognizable through its persisted source metadata.

If Brain Shortcut already supplies this custom panel, enabling Agent Harness adds
another panel until that existing registration is removed. This distribution does
not disable or edit Brain Shortcut. See [plugin/README.md](plugin/README.md) for
RPCs, ownership, and verification boundaries.

### Locate current thread in sidebar

Press **Cmd+Shift+L** on macOS (**Ctrl+Shift+L** elsewhere) to briefly highlight
the focused pane's thread in the open left sidebar. Only the sidebar scrolls,
and only if the row is out of view. The composer keeps its focus and caret.
Nothing happens if the sidebar is closed or the list has not rendered the row,
for example because its group is collapsed or a filter excludes it.

In **Settings → Keyboard**, rebind or disable **Locate Current Thread in Sidebar**.
The command uses BB's thread shortcut attributes and the sidebar content scroller.
It does not change the list provider, preferences, or open threads.

### Message navigator

Press **Cmd+Shift+U** (macOS) / **Ctrl+Shift+U** (Windows/Linux) in a thread, or run
**Jump to One of My Messages…** from BB's command palette. A dialog lists the messages
you sent in that thread, oldest first, with a **You're here** badge on the one you are
reading. Messages from automations and other agent threads are left out. Type to
filter, then press **Enter** to scroll the transcript to that message.

Rebind or disable the shortcut in BB's keyboard settings. On Linux desktops where
Ctrl+Shift+U starts Unicode input, choose another binding there.

To open it with Cmd+T instead, first free Cmd+T from BB's default "new side-panel tab"
command. While another command holds a key, BB leaves the plugin's binding unset.

```sh
bb settings keyboard set panel.newTab disabled --platform mac
bb settings keyboard set plugin:agent-harness/message-navigator mod+t --platform mac
```

Jumping relies on BB's `#msg=<seq>` thread route and its `data-timeline-row-id`
transcript rows. Neither is a public plugin API yet, so a BB update can break the
jump while the list keeps working. Both are isolated in
`plugin/message-navigator/transcript-dom.ts`.

### Thread search

Press **Cmd+Shift+K** (macOS) / **Ctrl+Shift+K** (Windows/Linux) anywhere in BB, or run
**Search Threads…** from the command palette. Before you type, the dialog lists the
threads you last sent a message to, newest message first, then threads you never
messaged. "You sent" uses the message navigator's rule: messages from automations and
other agent threads do not count. Type to search thread titles, first prompts, and side
chat questions from the last 30 days; **Include archived** adds archived threads.

Results are ranked locally with BM25 (a standard word-relevance score that favors rare
words and short titles) plus a fuzzy layer, so a typo (`redirct`) or a half-typed word
(`depl`) still matches. A title whose role prefix is "Chief of Staff:", "PM:",
"PM Lead:", "Coder:" or "Analyst:" shows a role icon. **↑↓** select, **Enter** opens,
**Cmd+Enter** or Cmd-click opens in a split. A side chat opens in its parent's **Side
chats** tab; Cmd+Enter opens the side chat itself. Agents can run the same search with
`bb agent-harness search <words>`.

An optional rerank asks a local [Ollama](https://ollama.com) model to reorder the top
10 results. It is off by default. Turn it on in **Settings → Agent Harness**, where you
can also set the Ollama base URL (default `http://localhost:11434`) and model (default
`d3:4b`; it must support Ollama's `/v1/systemone` decision endpoint). When Ollama does
not answer within 3 seconds, the results keep their BM25 order and the status line says
why.

The two dialog shortcuts do not overlap: Cmd+Shift+U is the message navigator inside one
thread, Cmd+Shift+K searches every thread. Rebind either in BB's keyboard settings.

### Spoiler blocks

An agent can write a `spoiler` fenced block in a reply. BB then shows a **Show
answer** button, and the content appears only when you click it, with no second
turn. A closed block puts none of its text on the page. The content can hold
Markdown, code, and an `explain-inline` page from the thread's storage. When the
message ends with a `::spoiler-marks{round="N"}` line, each opened answer gets
**Got it** and **Missed** buttons, and one **Send** posts all marks as a single
reply, once. `r-teach` uses this for its question rounds.

Agents run `bb agent-harness spoiler check` first: it exits 0 only while the
plugin is running, and says whether pages and marks work. Without the plugin, BB
shows a spoiler block as an ordinary code block with the answer in view, so the
`spoiler` skill ships only with the plugin. The renderer uses BB's experimental
code-fence slot, which a BB update can change.

### Child thread context

A thread that has a parent, and is not a side chat, gets one extra instruction
block that names its parent and up to two threads above it by title, and says how
to read a bare first message in the parent's area. Threads started from **New
Child Thread…** receive only the words you typed, so this tells them whose area the
request belongs to. Side chats get nothing, because they already hold the source's
conversation. This block is on even when the standing preferences setting is off,
because it states facts about the thread rather than preferences.

## Optional skills-only import

For other agents, or when you only want the portable skill files, run this inside
the destination project:

```sh
npx skills add https://github.com/Overload119/agent-harness/tree/main/dist/skills
```

The [skills CLI](https://github.com/vercel-labs/skills) lets you choose skills and
agents. For example:

```sh
npx skills add https://github.com/Overload119/agent-harness/tree/main/dist/skills \
  --skill user-scenarios restate adhd unsure --agent claude-code codex --yes
```

Use `--list` to preview, `--global` for user-level installation, or repeat the
command to import updates. To try unpushed changes from another project:

```sh
npx skills add /path/to/agent-harness/dist/skills
```

This installs skill files only. It does not install the panel, activate standing
rules, run setup, or edit `AGENTS.md`. Copy the desired sections from
[AGENTS.example.md](AGENTS.example.md) into the destination's always-loaded
instructions if you want automatic summaries and reliable suffix routing.

## Verification lanes

Each lane proves one kind of claim. Name the claim, the lane and the evidence;
if a lane cannot answer the claim, say so and name the one that can, rather
than improvising something that looks like proof.

| Lane | Claim it proves | Command or file | Evidence |
| --- | --- | --- | --- |
| Unit check | One pure function | `bun test <file>.test.ts` | the assertion |
| Host check | The real handlers, CLI, KV and SQLite | `plugin/**/*.test.ts`, `test/plugin/` | assertions on the fake host |
| Slot check | One app registration, mounted | `renderSlot` in `plugin/**/*.view.test.tsx` | the rendered DOM |
| Journey | Add, list, decide and deliver, end to end | `test/e2e/<name>.test.tsx` | its transcript and pictures |
| Page preview | A person clicks the shipped bundle | `bun run preview` | a recording |
| Instance preview | A real `bb-server` loads the plugin | `bun run preview:bb` | a picture of one page |
| Trial install | The candidate in your own BB | `bun run release:trial <version>` | `bb plugin list` |
| Visual state | A changed screen, from the shipped components | `bun run visual:report` | one PNG per state |

A fake host proves behaviour, not live layout; a page preview proves a click,
not BB's own window; an instance preview without a machine and a provider has
no thread, so it cannot show a decision card.

## Maintain and verify

Edit `skills/ah-<name>/SKILL.md.liquid`, not generated copies. The export script
renders the portable selection to `dist/skills/` and all plugin skills to
`dist/plugin-skills/`. It also compiles the standing instructions into
`src/plugin/instructions.ts` and bundles the Mermaid renderer's dependency so
that helper can run outside this checkout. Bun is required to run the renderer.

```sh
bun install
bun run test:all
```

`bun run test:all` is the one entry point. It runs every check this repository
has, one after another, and prints each step's result and time:

| Step | What it proves |
| --- | --- |
| `tests` | `bun test --timeout 30000` passes |
| `types` | `tsc -p tsconfig.plugin.json` accepts the production entrypoints |
| `sdk` | `bb plugin types --check .` accepts the SDK and shimmed-package pins |
| `build` | `bun run build:plugin` succeeds **and changes no tracked file** |
| `visual` | `bun run visual:report` writes a PNG per changed state, plus a short clip |
| `git-install` | a clean `git archive` builds as BB installs it (`test:plugin:git`) |

A step that cannot be judged honestly is reported as `SKIPPED` with its reason and
the summary says it did not pass. The common case is `sdk`: a local bb newer than
the pinned SDK reports every shimmed package as stale, which says nothing about
this plugin, so the pin is checked with a bb that matches it (see
[RELEASING.md](RELEASING.md)). `--strict` turns a skip into a failure for a
release; `--fast` drops `git-install`, which needs Git and npm's network;
`--only <step>` runs one step.

The harness writes nothing itself. The steps write inside this checkout's ignored
`dist/` and `.agent-harness/visual/`, and inside temp directories that they create
and remove. Nothing is installed into BB.

### See the change, don't read it

`bun run visual:report` draws what this plugin renders and saves it as pictures:
one PNG per state, an `index.html` that shows them, and — when `ffmpeg` is installed
— a short `states.mp4` that steps through them. It renders from the same component
code and the same `decisions.css` the plugin ships, so a state cannot drift from
what a user sees. The output lands in `.agent-harness/visual/<timestamp>/`, which
keeps only the newest run, with a `manifest.json` that names every file.

The states live in `scripts/visual-report.tsx`. Add one there when a change alters
what a user sees; a change with no picture in that list has no visual proof. It
needs Chrome, Chromium or a Playwright Chromium: without one it exits 3 and the
`visual` step of `test:all` reports SKIPPED, never a pass.

A finished task ends with an artifact the user can look at and a **decision** they
can answer, not with a diff. Put the pictures on the artifact (`ffmpeg` writes the
clip; `open-artifacts` or the review page shows them) and attach it to a decision
with `--review-url` / `--proof-screenshot` / `--proof-video`, or link it from the
brief with `--proof-link`.

### Press it, don't read it

`bun run preview` serves the built `dist/app.js` and `dist/app.css` to a page that mounts the Decisions tab through
the SDK's test runtime (`installTestPluginRuntime` and `renderSlot`, the same calls the component tests make), with the
plugin's own handlers registered on `createFakePluginHost`. The panel's RPC crosses over HTTP to those handlers, and a
server invalidation reaches the page over a WebSocket, the way BB's realtime channel reaches the app, so a click runs
the real `decideDecision` and the list refreshes on its own. It seeds two threads and one open review in a temp database
that is deleted when the process stops; it never reads or writes your BB data directory. The page says what it is in its
own header. `bun run test:preview` is its smoke check, which also loads the page in a headless browser when one is
installed and reports that step SKIPPED when none is.

It is a dev tool, not a test step: it is not in `test:all`, it installs nothing, and it is not part of the plugin
bundle. It shows one tab of the plugin and no window layout; for how BB itself draws, arbitrates between plugins, or
hands the app host-only services, use `bun run preview:bb` below.

`bun run preview:bb` starts a real `bb-server` on a spare port, in a temp data directory, and installs this checkout's
plugin into that instance. It proves that the app shell is served, that the plugin is installed and running, and that
the plugin's own Goals page draws in the app, and it keeps a picture. Every server and `bb` call gets
`--data-dir <temp>` and a `BB_SERVER_URL` on that port, so it never reads or writes `~/.bb` and never addresses the
instance on 38886; the temp directory is removed on exit, on Ctrl+C, and when the command throws. Without a machine
and a provider this instance shows "Connect a coding agent": no thread, no decision card. `bun run test:preview:bb` is
its smoke check.

An isolated instance can be given this machine and a provider, and then it is a fully live review: a real window, a
real thread, the Decisions tab. That is a credential loop — `bb machine create --provider manual` prints an enrollment
bundle for the temp instance, and `bb machine enroll` on this Mac uses it, connecting this machine to that instance
until `bb machine remove` — so it is deliberately not automated here. Ask the person before doing it.


Commit the templates, rendered skill directories, generated instruction module,
and lockfiles together. BB rebuilds the app/server bundles during Git installation;
those bundles are not maintained source. After rebuilding an installed local copy,
use `bb plugin reload agent-harness`.

### Before a commit

```sh
bun run precommit        # format check, lint, typecheck
bun run format           # rewrite the code in the repo's style
bun run lint --fix       # fix the mechanical lint findings
bun run setup:hooks      # once per checkout: run precommit before every commit
```

The formatter and the linter are Bun's own (`bun fmt`, `bun lint`), with one setting chosen here: a 120
character line. They cover `src/`, `plugin/`, `scripts/`, `test/`, `app.tsx` and `server.ts`. Generated
files stay out (`.prettierignore`: `dist/`, `bin/`, `src/plugin/skills.ts`, `src/plugin/instructions.ts`),
because the build rewrites them and a formatted copy would only show up as drift. Lint warnings are
reported and do not block; an error does.

### The Mermaid helper is a build product

`dist/plugin-skills/ah-mermaid/scripts/render-mermaid.ts` is the one committed
resource that is compiler output rather than a rendered template. Bun's bundler
lays out and names its own code, so two Bun releases write two different, equally
correct files for the same input. Rebuilding it on every machine would put a
1.5 MB diff in every contributor's tree and fail the distribution test.

So the bundle carries a stamp, `render-mermaid.ts.build.json`, that records a hash
of everything that changes it (the renderer script and `bun.lock`) and the Bun
that wrote it. The export reuses the committed bundle while that hash matches,
whatever Bun runs it, and rebuilds only when the inputs change. After changing
the renderer or a dependency it bundles, run `bun run export:skills` and commit
both files; `AH_REBUILD_SKILL_BUNDLES=1 bun run export:skills` forces a rebuild.
The distribution test compares the stamp, never the bundle's bytes, and runs the
bundle to prove it works.

### Work in a Git worktree

The checks read every path from the checkout they run in, so they work from the
main checkout and from any Git worktree. A new worktree has no `node_modules` and
no `dist/` bundles; `.bb-env-setup.sh` installs the dependencies, and bb runs it
automatically for a worktree it creates. By hand, in any worktree:

```sh
bash .bb-env-setup.sh
bun run test:all
```

`bb plugin build` and `bb plugin dev` build the `dist/` bundles when they need
them. The tracked generated resources are already in the checkout, and the `build`
step fails if a source change needs a new export. This repository needs no
`.worktreeinclude`: nothing untracked is required, and machine-local files such as
`.agent-harness/` are created inside the worktree that uses them.

Tests cover instruction delivery, source isolation, native fork attribution,
question labels, pagination, archive/undo, repeated clicks, failed refreshes,
stale responses, selected-answer queuing, and skill/resource distribution. A
fake-host test does not prove live layout or multi-plugin tab behavior. Build and
test the distribution without installing or activating it in this source checkout.

### Sync improvements from a personal harness

Invoke **“Sync my harness improvements into agent-harness”** (or `$sync-harness`)
with the source and distribution repositories available. This manual workflow is
included in the BB plugin, skills-only export, and legacy project bootstrap. It
requires Git and Bun; it does not create a schedule or copy changes automatically.

Keep machine paths and review state in an ignored local directory, normally
`.agent-harness/sync-harness/`. Configure the source scopes, destination mappings,
and intentional exclusions using the skill's
[configuration and recovery reference](skills/ah-sync-harness/references/workflow.md).
The initial scan lists current files as unreviewed. Subsequent scans compare exact
reviewed content, including dirty work, and retain unresolved items. The agent
classifies and adapts useful changes, updates their installation paths, and tests
fresh installation and upgrade in disposable destinations before checkpointing.
Failed checks leave checkpoints unchanged; omitted files remain unreviewed.
Maintaining this distribution never requires applying its preferences to itself.

### Legacy project bootstrap

`install.sh`, `bin/setup`, and `src/setup/` remain available for the older project
bootstrap flow. They are separate from the primary BB installation and are not
run by `bb plugin install` or `npx skills add`. They render skills into a destination
project and copy user-facing OpenCode commands. They no longer install a memory
CLI or the internal `do-later` command. Upgrades remove the unmodified legacy
memory instructions and managed skill, but leave existing notes and local edits
alone. Review old notes before saving useful facts with
`bb memory add --scope project`. Remove old untracked CLI copies manually if
no longer needed.

Use `bun run build:legacy` after editing that installer. Verify it from an isolated
destination with the source checkout's `bin/setup --yes --overwrite`; do not run
setup here just to maintain distribution sources. Locally edited managed skills
are preserved when retired sources are removed. Existing `.agents/` copies in
this checkout are installation artifacts, not distribution source.

Keep `.agents/agent-harness-install.json` locally between legacy setup runs, but
do not commit it. It records absolute source/destination paths and installed file
hashes so upgrades can identify managed skills and preserve local edits. Setup
adds an ignore rule for this file; it does not untrack files already committed
by a destination project. For a previously tracked manifest, run
`git rm --cached -- .agents/agent-harness-install.json` to keep the local file
while removing it from Git. Deleting it loses the ownership record: existing
skill directories then remain unmanaged, even with `--overwrite`.

This source repository also ignores installed `.agents/skills/` copies. Consumer
projects can choose to track their installed skills; setup does not ignore those
directories. The maintained sources are `skills/`, and the distributable exports
are `dist/skills/` and `dist/plugin-skills/`.

### Visual explanations and teaching

`explain-inline` is a reusable component library for explanations shown inside
BB chat. Its single `SKILL.md` (roughly 430 KB) holds the guidance, the complete
HTML/CSS/JavaScript runtime, and a pinned, compressed Pele 1.13.0 bundle, so
copying just the skill is sufficient. An agent writes inert JSON; the skill's Bun
recipe turns it into a standalone page that needs no package installation or
network. Pele's MIT and bundled icon ISC notices are included in the skill.

| Component | Use it when the reader asks |
| --- | --- |
| Lifecycle | What happens to one request, in what order? Boxes, directed arrows, and a step player whose marker travels each active arrow; async hand-offs are dashed and failure steps turn red. |
| CodeMap | Which code parts connect, and what did a change rewire? A clickable diagram with Before, After, and All views and a detail panel for the selected part. |
| CodeTour + TourStop | Which exact lines decide this? Numbered stops with exact excerpts and their consequence. |
| Mermaid | What is the shape of this logic, conversation, state, or data? The skill says when to choose `flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram`, or `classDiagram`. |
| Chart | How do measured values compare (bar) or change (line)? |
| Grid + Stat | What are the few numbers to remember? |
| Steps + Step | What must I do, in order? |
| Callout | What must I not miss? |

There is no Diff component: BB's own Diff tab and ordinary `diff` code fences
already render changes. Pages follow BB's `inline-vis` layout rules: a
transparent background, a fluid chat-column width, padded inner panels, fixed
chart heights, and BB's live theme variables, so they match the reader's theme
in light and dark mode. Motion stops under the system's reduced-motion setting.

BB's separate `inline-vis` capability displays the HTML inside chat; without it,
open the generated HTML in a modern browser supporting `DecompressionStream`.
Other harnesses can use their own local artifact viewer. The skill reports
render errors rather than silently substituting another Mermaid renderer.

Each Mermaid diagram has a **Get PNG** button. The render recipe runs a fit check
and exits with code 4, still writing the page, when a code line or a left-to-right
flowchart is too wide for the chat column; the page also reports its own fit in
`<html data-fit>`.

`r-teach` uses these components for its overview and, through spoiler blocks,
for answers. It keeps questions in chat, verifies answer keys against the source, and shows the
deciding code after missed answers. Scheduling a re-test is opt-in. Neither
skill publishes pages or changes live schedules by default. `premortem` can
review local branches or use the repository's code-hosting tools (for example `gh`).
