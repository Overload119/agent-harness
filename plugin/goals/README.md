# Goals and brief sources

Agent Harness keeps the user's goals in one place, each owned by the PM thread that works on it. There are no weeks and no schedule: goals stay until the user edits or removes them, and a brief runs only when the user asks a thread for one (the `weekly-goals-brief` skill). No built-in automation reads goals.

## Owners and the title convention

A thread titled `PM: …` or `PM Lead: …` (optionally after an emoji, such as `🛠️ PM: …`) can own goals. A thread titled `Chief of Staff: …` leads the PMs below it but owns no goals. What no PM owns is Unowned. The same titles group decisions in the Decisions tab. `plugin/threads-model.ts` holds both title tests (`isGoalOwnerTitle`, `isPmTitle`).

Each goal is a record with a stable ID (`g1`, `g2`, …). A deleted goal's ID is never reused, because decisions name goals by ID. A goal has an owner, its text (the first line), its details (the indented lines under it, exactly as written), a lower-priority flag, and a status that the owning PM writes: `none`, `on-track`, `at-risk` or `done`, with an optional one-line note.

Only the user changes goal text and owners. A PM reports progress with `bb agent-harness goals status`; it never changes goal text. An agent runs `goals set` or `goals assign` only on the user's explicit request, such as the `--goal` request suffix. A PM Lead owns its own goals; its PMs' goals show nested under it but stay theirs.

Each owner's list has its own revision, so saving one PM's goals never conflicts with another PM's. A status report does not change the revision. Moving a goal to another owner resets its status and note and raises the revision of both lists.

A thread in a PM's family (the PM and every thread below it, not a side chat) gets that PM's goals in its instructions, with IDs and statuses and the commands to report progress (`plugin/parent-context.ts`).

## Goals page

Open **Goals** in BB's navigation rail. The rail lists **All goals**, **Unowned** (its count is highlighted when it is not empty), and the PM tree: the PMs that own goals and the leads above them. PMs with no goals sit behind **No goals (N)**. A dot marks a list with unsaved text. In a panel narrower than 640px the rail sits above the pane.

**All goals** groups goals by owner, each with the PM's status, the PM's note, and a **Move** control (**Assign** on an unowned goal). An owner's view is an editor that is always open. Each line at the left margin starts a goal; a leading `- `, `* ` or `• ` bullet is dropped. Indented lines are the goal's details. A line that says `Lower Priority` puts the goals after it in the lower-priority part. **Tab** and **Shift+Tab** indent and outdent by two spaces; **Esc** lets the next Tab leave the editor. An unchanged goal keeps its ID and status; so does a goal reworded where it stood. A goal both moved and reworded becomes a new goal.

**Save** (or **Cmd+Enter**) and **Discard** show only while the text differs from the saved list; Discard has an Undo. Unsaved text is a draft per owner, kept with the revision it started from in the browser's `sessionStorage` (`agent-harness:goals-drafts`; the open list is `agent-harness:goals-view`), so it survives another list, another thread, and a reload. The page asks before it unloads while a draft exists. When a list changes elsewhere, an editor with no draft shows the new text; an editor with a draft keeps it, says the goals changed, and its save is refused as stale until the user compares with **Reload saved goals** or chooses **Use saved version**. Every change publishes the realtime event `goals-changed`, which refreshes the page.

## Brief sources

Settings → Agent Harness → **Brief sources** (or `bb agent-harness setup` in a BB thread) chooses where a brief may look for evidence: BB projects, a code host (GitHub or GitLab, with its host and repositories), a Slack workspace and channels, and free-text guidance. Review shows a summary; nothing is saved until **Apply**, and the revision rejects a stale form. Setup reads no credentials; a brief checks access with the agent's own connected tools.

## CLI and RPC

```sh
bb agent-harness goals get --json                     # every list, Unowned first, and the PM threads
bb agent-harness goals get --owner <thread> --json    # one list, with its name and text; or --unowned
bb agent-harness goals set --owner <thread> --expected-revision 4 --text '<whole list>'   # the user's request only
bb agent-harness goals assign g12 --owner <thread>    # or --unowned; the user's request only
bb agent-harness goals status g12 at-risk --note 'Waiting on review'   # the owning PM
bb agent-harness status --json                        # brief sources and their revision
bb agent-harness setup --sources '<json>' --expected-revision <n> [--apply]
```

`goals get` is read-only; its JSON is `{ lists: [{ owner, revision, updatedAt, goals }], pms: [{ id, title, parentThreadId }] }`, and with `--owner` or `--unowned` one list plus `name` and `text`. `goals set` replaces one owner's whole list and requires that list's revision; pass multiline text as one argument through a process argument array or `--text "$(cat file)"`, never interpolated into shell code. `goals status` takes `none`, `on-track`, `at-risk` or `done`; `--note ''` clears the note, and leaving out `--note` keeps it. The RPCs are `goalsRead`, `goalsSave`, `goalsAssign`, `goalsSetStatus`, `setupRead`, `setupProjects`, `setupPreview` and `setupApply`.

## Storage and upgrade from 0.4

Goals are in the plugin's SQLite database: `goal_lists` (one row per owner: revision, update time; Unowned is owner `''`), `goal_items` (one row per goal) and `goal_meta` (the next goal number and a migration marker). Brief sources are in KV `brief-setup`. Do not delete plugin storage during recovery.

On its first start, this version moves the week-based goal text of 0.4 (KV `goals:<thread>`; the configured Goals thread's record, or else the newest) into Unowned goals, in order, at revision 1, and keeps the old setup's evidence sources and revision. It drops the rest of the old setup (Goals thread, timezone, schedule, agent settings) and deletes the old keys. If the old setup had created a brief schedule, the plugin pauses it once through the BB automation CLI (`plugin/goals/automation.ts`: no shell, no inherited thread or project, a 30-second limit), after `automation show` confirms it is the harness's own: the name `Agent Harness goals (<owner>)` or a prompt that starts with `Agent Harness workflow`. It never deletes it. If the show or the pause fails, or the automation does not look like the harness's own, the plugin leaves it unchanged and logs a warning that says why; it does not try again. Delete it in BB Automations, because its prompt no longer matches these commands. A failed migration keeps the old data and tries again on the next start.

## Verification

`bun test plugin/goals test/plugin/goals.test.ts test/plugin/parent-context.test.ts` covers the text format, ID rules, per-owner revisions, assignment, status, the migration from 0.4 storage, the CLI, brief sources, the page and the goal lines in thread instructions. Tests use fake services and an in-memory database.
