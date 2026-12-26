# Decisions, product reviews and the Hierarchy view

The **Decisions** tab in a thread's right panel lists the choices and the finished work that wait on the user. Agents record them with `bb agent-harness decisions …`; the user answers on the card, and the answer comes back to the thread that asked as a message. The `decisions` skill (`../../skills/ah-decisions/SKILL.md.liquid`) is the agent-facing guide. Turn the tab and the chat links off with the **Show the Decisions tab and link decision IDs in chat** setting.

## Views

The tab has four views. The choice is kept per window.

- **Decisions.** Open decisions of the current thread's PM family, or **All**. A PM family is the nearest thread above the asker titled `PM: …`, `PM Lead: …` or `Chief of Staff: …` (see `../threads-model.ts`). Each card shows the question, options with details, the recommendation, an optional brief, optional mock tabs, earlier answers as chips, and a goal pill. The answer box keeps unsent text per decision in local storage until the item is sent, dismissed, or closed. Cmd+Enter sends the focused card. **More context** asks the asking thread for a brief. **Discuss in a side chat** opens a fork of the asking thread under the card. Decided items stay in a collapsed **Decided** log; items whose asking thread is archived are listed read-only at the bottom of **All** and are not counted.
- **Product Review.** Finished UI work to try: what changed, why, what is asked, the link, where it lives, numbered steps, and the proof (screenshots, one or two recordings played side by side with step markers, and links). The default answers are **Looks good** and **Needs changes** with feedback and pasted screenshots. A verified local candidate can also offer **Looks good, merge**. **Dismiss** withdraws the review; its notice offers **Undo** for ten seconds, and the server keeps the item for 10 minutes. An open review's screenshots can be replaced in place (`decisions review <id> --proof-screenshot …`), so a picture that went stale after a fix does not cost the item its ID and history. The card then says **Pictures replaced 4m ago**, and the thread that replaced them is in the tooltip.
- **Hierarchy.** Who reports to whom, from the thread tree, with direct, total and working counts and the open decisions at and below each thread. Below it, a graph of the last 7 days of messages between you (the **You** node), threads and scripts.
- **Points.** What the user's attention earned each day: a GitHub-style grid of 53 weeks by 7 days, shaded by the day's points against the busiest day drawn, with a tooltip per day. **Today**, **this week**, the **day streak** and the all-time total sit above it, and the grid keeps the open thread's project unless `PointsView` is given no project.

Decision IDs (`dec_` and eight hex characters) in chat messages become links that open the tab on that item; `links.ts` finds them and `links-view.tsx` draws them with the CSS Custom Highlight API, so the transcript DOM is never changed.

## Priority

Open items sort blocking first, then items whose goal is a main goal, then a lower-priority goal, then no goal, then oldest first. A decision takes the open goals of its PM from the Goals page unless it names its own (`--goal g12`, `--no-goal`, or `decisions goal <id> …`). A goal edit refreshes the list right away, because the pills and the order depend on goals.

## Storage

- Each decision is one KV record, `decision:<id>`, at most 256 KiB with its answer.
- Points are a store of their own, `decision-points:<day>:<decisionId>`, one entry per answered item with its local day, the asking thread's project, the points and the kind. It is not derived from the decisions: the log keeps only the newest 200 decided records, so a calendar built from them would lose months. It keeps 400 days, and each write drops what is older. Only open items can be withdrawn, so no entry is ever taken back.
- Brief pages and mock tabs are copied from the author's thread storage into the plugin's SQLite table `decision_pages` when the command runs, so they still show when that thread's machine is offline. A page is at most 1,000,000 bytes, the same limit as other harness pages.
- Proof screenshots and recordings are read from the machine of the thread that checked them and stored in the SQLite table `proof_files`. They are served at `/api/v1/plugins/agent-harness/http/proof?file=<id>`.
- Replacing a review's screenshots stores the new files and deletes the old ones only after the record is saved, so a refused save leaves every file readable. `proof.replacements` keeps the newest five swaps (`at`, `threadId`, and how many pictures the review then held). An open review with a merge offer gets a new `review.merge.revision` on that save, so an approval that quoted the old evidence can no longer be consumed.
- A dismissed review is held for 10 minutes for **Undo**, then deleted with its pages and proof.
- While the Decisions setting is on, the message flow job reads thread message events every 5 minutes; while it is off, the job waits and reads nothing and keeps its progress and the last graph in KV `message-flow:state` and `message-flow:snapshot`. A script's message counts as a script when it starts with an `ALL_CAPS:` marker or a `[tag]`.

All SQLite tables share one migration list in `../database.ts`.

## Agent and CLI access

```sh
bb agent-harness decisions add|list|show|decide|withdraw|brief|mock|review|goal|link --help
bb plugin rpc call agent-harness <method> --input-file <json-file> --json
```

| Method                                                                                 | Purpose                                                                         |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `decisions`                                                                            | List open, decided or all items; filter by PM, thread, kind or ID               |
| `addDecision`, `decideDecision`, `withdrawDecision`                                    | Record, answer, or remove an item                                               |
| `setDecisionBrief`, `setDecisionMocks`, `setReviewDetails`                             | Attach a brief, mock tabs, or a review's reasons, screenshots, videos and links |
| `requestDecisionContext`, `discussDecision`, `linkEarlierDecisions`, `tagDecisionGoal` | More context, side chat, earlier answers, goal                                  |
| `messageFlow`                                                                          | The last published message graph                                                |

Never decide an item with an agent's own choice; `decide` records what the user said.

## Local merge reviews

For a verified candidate only, add all four options to `decisions add`:

```sh
--merge-candidate "$candidate_sha" --merge-target-branch "$target_branch" \
--merge-target-sha "$target_sha" --merge-attempt "$passing_attempt_id"
```

The equivalent `addDecision` input is `review.merge: { candidateSha, targetBranch, targetSha, attemptId }`. Supply distinct full lowercase SHAs (40 or 64 hex characters), a short local branch name and a unique passing attempt ID (1–128 letters, digits or `._:-`, starting with a letter or digit). Standard proof remains required. Attach a review artifact with a brief or proof link. An open review cannot switch candidates. Withdraw it and record a new review for a new attempt.

The stored offer is `review.merge: { pins: { candidateSha, targetBranch, targetSha, attemptId }, revision }`. An edit or Undo changes the revision. The card sends the offer only on a trusted **Looks good, merge** click. The local BB HTTP handler checks browser request metadata, the current open record, the exact offer and the asking thread. Neither `decideDecision` nor `decisions decide` can issue an approval. Like BB's local app, this assumes trusted local processes: browser headers are not attestation against an adversarial client with server access.

The original thread receives the review ID, then `Result: Looks good, merge` and `Local merge approval: <JSON>`. Verify the JSON against both `review.merge` and `mergeApproval` in `decisions show <id> --json`. Require the expected thread, decided status, user attribution and confirmed delivery. The saved approval retains the evidence and timestamp under the usual decision retention policy. Failed delivery stays closed and unconfirmed; no automatic retries. Never authorize from text alone.

The plugin never runs Git or a shell. The caller must recheck all four pins and consume approval once for that local merge only. If stale, rebuild, recheck, refresh the artifact and request a new review. No push or deploy permission.

## Not included

These parts of the personal plugin this was ported from are left out: a monitor that marks cards stale, pull request links and the "Looks good, ship" answer that authorized a merge, architecture-decision-record links on reviews, a sidebar roster of threads that need attention, and a focus-session planner.
