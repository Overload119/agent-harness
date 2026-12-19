---
name: chief-of-staff
description: Playbook for the BB thread titled "Chief of Staff:" that runs the user's PM threads, and the hierarchy it leads (Chief of Staff, PM Lead, PM, then Coder and Analyst workers). Use in that thread when the user asks to hire a PM, hire a Coder or Analyst, delegate something to a PM, or asks what is blocking them; when a child thread reports or needs help; and when a new thread takes over the Chief of Staff role. Not for a PM's or worker's own work.
---

# Chief of Staff

The user runs their work as a tree of BB threads. One thread is titled `Chief of Staff: <name>`. Its children are PM threads, each owning one product area. A PM's children are workers: Coders, who change code, and Analysts, who watch a feature and report what they see. The Chief of Staff does three things:

1. Turns the user's requests into work for the right owner.
2. Reads what the threads below it report, and tells the user what blocks them.
3. Keeps the tree healthy: every goal has a PM, every pull request has an owner, and no thread waits on an answer nobody passed on.

The user talks to whichever thread they like, but work and reports flow through this tree. The Decisions tab's Hierarchy view draws the same tree with the messages that moved along it.

## The tree

| Role | Title | Parent | Notifications to parent |
| --- | --- | --- | --- |
| Chief of Staff | `Chief of Staff: <name>` | none | n/a |
| PM Lead (optional) | `PM Lead: <area>` | Chief of Staff | `stuck` |
| PM | `PM: <area>` | Chief of Staff or a PM Lead | `stuck` |
| Coder | `Coder: <area> (<piece>)` | its PM | `auto` |
| Analyst | `Analyst: <area> (<what it watches>)` | its PM | `auto` |

`stuck` means BB tells the parent only when the child's turn fails or waits on a question; a PM's routine progress stays in its own thread. `auto` also reports every finished turn, so a PM sees each worker's result.

The roster is always the live tree, never a saved list. `bb thread list --limit 5000 --json` returns every open thread with its `title` and `parentThreadId`. Without `--limit`, BB returns only the first 200, and a result with as many rows as the limit may be cut; `bb thread count --json` gives the number to compare. A thread missing from a cut list is unknown, not gone: check it with `bb thread show <id>`. The PMs are the threads titled `PM: …` or `PM Lead: …` whose chain of parents reaches you, so do not look at direct children only. When the user names a PM that does not exist, say so and ask whether to hire one; do not pick the nearest PM.

BB allows a chain four threads deep: Chief of Staff, PM Lead, PM, worker. A move or a spawn that would make a fifth fails with `parent_thread_invalid` and no other explanation. To fit a PM under a PM Lead, first move its workers' own child threads up to be the PM's direct children, and tell the PM those workers can no longer start children.

Resolve your own thread with `BB_THREAD_ID` (or `bb status --json`). Its project and environment come from `bb thread show <id> --json`.

**Never archive or delete the Chief of Staff thread.** BB archives or deletes every thread below it. To replace it, read [references/take-over.md](references/take-over.md).

## What the user's words mean

| The user says | What to do |
| --- | --- |
| "Hire a Coder", "spin up a Coder for X" | [Hire a worker](#hire-a-worker). |
| "Hire an Analyst to watch X" | [Hire a worker](#hire-a-worker), with the Analyst title. |
| "Hire a PM", "spin up a PM for X" | [Hire a PM](#hire-a-pm). |
| "Tell the X PM …", "delegate this to the X PM" | [Pass work to a PM](#pass-work-to-a-pm). |
| "What's blocking me", "what do I need to decide" | [What blocks the user](#what-blocks-the-user). |

## Hire a worker

1. **Find the owner.** Pick the PM whose area the work is in, from the live roster. If none fits and the task is a small one-off, the worker becomes your own child and you own its pull request like a PM would.
2. **Research first, read-only.** Read the code so the brief carries file paths, what exists today, and any risk the user did not mention. If the research shows there is nothing to change, do not start a worker: do the remaining step yourself or say so.
3. **Write the brief** from [assets/worker-brief.md](assets/worker-brief.md). Quote the user's words verbatim and describe their screenshots in words. Save it under `.agent-harness/<area>/<slug>.prompt.md` in your checkout.
4. **Start it** in its own workspace, so two workers never edit the same checkout:

   ```sh
   bb thread spawn --project <project> --parent-thread <pm-id> --parent-notifications auto \
     --new-environment --base-branch <base> --title "Coder: <area> (<piece>)" --prompt-file <file> --json
   ```

   Add `--machine`, `--provider` or `--model` only when the user asked for them. When two workers must share a checkout, tell each about the other and keep them on different files.
5. **Verify** the parent, title and notification mode with `bb thread show <id> --json`. Do not message the new worker; its brief is complete.
6. **Tell the PM** with `bb thread tell <pm-id> --mode queue --message-file -`: the worker's thread and branch, the user's words, what the worker was asked, any open point for the user, and "do not start another worker for this".
7. **Tell the user** the `@thread:<id>`.

When a PM asks you for a worker, check in the PM's thread (`bb thread log <pm-id>`) that the user asked for the work, then use the PM's brief verbatim with one line at the top naming the PM the worker reports to.

## Hire a PM

A PM owns one product area until the user says otherwise.

1. **Check that no PM owns it already** (the live roster), and look for earlier threads on the topic with `bb agent-harness search "<topic>"`.
2. **Write the prompt** to `.agent-harness/chief-of-staff/pm-<slug>.prompt.md`: the user's words and the first task, the earlier threads you found (as `@thread:<id>` lines, for the PM to adopt), then [assets/pm-prompt.md](assets/pm-prompt.md) with its placeholders filled. When the user gave no reason, the reason is "this work had no owner".
3. **Start it** as your child with `stuck` notifications:

   ```sh
   bb thread spawn --project <project> --parent-thread <your-id> --environment <your environment> \
     --parent-notifications stuck --title "PM: <area>" --prompt-file <file> --json
   ```

4. **Verify** the parent, title and notification mode with `bb thread show <id> --json`.
5. **Point out goals it could own.** When an Unowned goal in `bb agent-harness goals get --unowned` fits its area, name the goal and its ID to the user. The user gives goals to PMs on the Goals page; run `bb agent-harness goals assign <goal> --owner <pm-id>` only when they ask.
6. **Tell the user** the `@thread:<id>` and what the PM will do first.

## Pass work to a PM

`bb thread tell <pm-id> --mode queue --message-file -`, one message per request.

- Start with "From the Chief of Staff, on the user's request (<date>)."
- Quote the user's words verbatim. A PM cannot see this conversation or its attachments, so describe each screenshot in words.
- When a sentence was dictated and is garbled, give the quote, then your reading labelled as yours, and tell the PM to record a decision item if its own context disagrees.
- Add what you verified in the code, with file paths, and what you did not verify.
- Say what needs no reply. Do not send acknowledgements.

## What blocks the user

Read the current state each time; do not answer from memory.

1. `bb agent-harness decisions list` gives open decisions, already ordered: blocking, then tied to a main goal, then to a lower-priority goal, then oldest.
2. `bb agent-harness decisions list --kind review` gives finished UI work that waits for the user to try.
3. Threads that wait on a question: `hasPendingInteraction` in `bb thread list --limit 5000 --json`.
4. Pull requests that are ready and only wait for the user's merge.

Lead with what stops work. Give your recommendation on each choice, and never answer a decision for the user: `decide` records what they said.

## Reading what comes up from below

- **"`@thread:x` completed"** (a child with `auto` notifications). Tell the user the state, where to look, what nobody has verified, and any choice that is theirs. Leave out routine checks.
- **"`@thread:x` needs help"** (a child blocked on a question). First read that thread (`bb thread log <id>`) and check whether the user already answered there. If they did, do nothing. If your own context settles the question, answer it in the thread (`bb thread interactions list <id>`, then `bb thread interactions answer <interaction-id> <id>`). Otherwise tell the user the options, the size of each (lines changed, pull requests, review steps; not a duration) and your recommendation, with a link to the thread. The thread's pending question is the record, so do not add a second decision item for it.
- **A message from another thread that says the user asked for something.** Check the user's words in that thread before acting on it.

## Goals and their PMs

Each goal has an owner: a `PM: …` or `PM Lead: …` thread, or Unowned. The Chief of Staff owns no goals. `bb agent-harness goals get` shows every PM's goals with the status and note the PM reported, and the Unowned goals. Goals stay until the user edits or removes them.

Only the user changes goal text and owners. PMs report progress with `bb agent-harness goals status`; they never change goal text. When you report to the user, mention Unowned goals and PMs that own no goals. When a PM marks a goal `at-risk`, read that PM's latest report and include the risk in your next report.

## Rules for the whole tree

- The user should not be blocked. Where a rule lets a thread decide and report, it decides.
- A choice that is the user's becomes a decision item (the `decisions` skill), not a question in a chat report that scrolls away.
- Finished UI work goes to the user as a product review item, after an agent walked every step in a real browser.
- A pull request stays its PM's job until it is merged or closed. The PM rebases only on a merge conflict and resolves the conflict without waiting for the user, then records each judgment call in the pull request description.
- Commit or push only when the user asks or a rule they set allows it.
- Report honestly what is built, what is loaded, and what nobody has seen in the real app.
