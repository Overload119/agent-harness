---
name: premortem
description: Write a premortem for a pull request, merge request, branch, production script, feature launch, or plan. Assume it shipped and failed, find the failures this change introduces, verify the top ones, and give each a detection signal that runs today, a recovery step, and a code-change decision. Give one consistent verdict. Use for "premortem", "pre-mortem", "what could go wrong if we ship this", or a request for a launch monitoring plan.
---

# Premortem

A premortem serves one decision: ship as is, ship with a named change, or hold.
Assume the change shipped and failed, then explain why. Use the failure assumption to look for specific causes, then test them.

Keep the review short, evidence-based, and focused on risks introduced or
worsened by this change. Avoid padding and unverified claims. Every failure must answer three questions: how we
know it is happening, how we recover, and whether to send more code.

## Scope

- Identify the subject and the decision it serves. For a pull or merge request, use the
  repository's available GitHub/GitLab integration to read its diff, description,
  discussions, CI results, and linked conversations. For a local branch, use
  local Git evidence. Missing remote access is a stated limit, not permission
  to invent review or CI results. For a script or plan, read the script or
  plan and the code it calls.
- The premortem is read-only. Do not change the merge request, push code,
  post comments, or mutate production. Reproductions run on a devbox, a local
  checkout, or with read-only production queries. A request for a premortem
  does not authorize fixes; recommend changes without applying them.
- Read the review history first. Mark a failure that review already fixed as
  fixed; do not raise it again as new.

## Find failures

1. Read the changed code and the code it calls. Trace the paths the change
   adds or alters: inputs, error handling, caches, jobs, external API calls,
   flags, migrations, permissions, and deploy order.
2. Write candidate failures as mechanisms, not categories. "The service might be
   slow" is a category. "Six expired cache entries make six concurrent requests
   from `app/services/catalog_client.rb:147`" is a mechanism. These names and
   numbers are illustrative; use verified values for the actual review.
   Each mechanism names verified `file:line` locations and trigger conditions.
   If only prose or pseudocode was supplied, quote that evidence and state that
   source locations are unavailable. A synthetic model cannot prove omitted
   implementation details. Never invent paths, measurements, or controls.
3. Keep only failures this change introduces or makes worse. A failure that
   existed before goes under "Checked and ruled out" with one line saying it
   is pre-existing, unless this change measurably raises its likelihood.
4. Look up real limits (API quotas, timeouts, queue settings, rate limits,
   request limits) in the code, config, or vendor documentation. Do not guess
   a limit that can be checked.

## Code that runs in a new app

Apply this section when the change makes existing code run in an app or
service where it did not run before: a job, schedule, worker, or mailer that
moves, or one that a second app starts to call.

The diff shows moved code as unchanged, but the app around it changes. Treat
every line that will run in the new app as new code, including the code it
calls. A comparison of the two apps' results can show no difference while calls
that the diff did not touch hang in the new app, because only the old app could
reach their target.

1. List what runs in the new app for the first time, with `file:line`: each
   job, schedule entry, mailer, and outbound call. For each outbound call, name
   the client, where the new app configures it, and its timeout.
2. Check each item against what differs between the two apps. Read the
   differences in the code and config; do not assume them. Check at least:
   - **Calls between the apps or to other services.** Which app configures the
     client, its authentication, its gateway or network route, and its timeout.
   - **Caches and stores.** Caches, rate-limit counters, and job locks that live
     in a per-app store start empty in the new app.
   - **Queues and schedules.** A job sent to a queue that the new app's workers
     do not read never runs. Check queue lists, routing rules, and cron
     schedules.
   - **Databases.** Which connections each app has, and which it lacks.
   - **Credentials and environment.** Secrets and environment variables are
     often per app.
   - **Mail and notifications.** Recipient rules, allow lists, and delivery
     settings may differ.
   - **Feature flags.** Check that the flag gates the path in the new app, under
     the name the new app registers.
   - **Shared files.** Symlinked or shared files change both apps at once.
3. Require one real run of the moved code inside the new app before the switch:
   a canary (one workspace, account, or tenant), a staff sandbox, or one real
   job. A comparison of the two apps' results does not count, because it runs
   only the paths that the comparison computes. Say which items from step 1 the
   run reaches, and put the others under "Not checked".
4. Give the run a detection signal and a rollback step, like any failure: what
   shows that an item hung or failed, the limit that counts as failed (for
   example, a job that runs longer than its normal time), and the exact step
   that returns the work to the old app.

When no real run is possible before the switch, the verdict cannot be "ship as
is". Say what blocks the run and which change would allow it.

## Verify

- Reproduce the top two candidates where possible: on a devbox, in a local
  test, or with a read-only production query. Report what was measured, with
  numbers and units.
- Remove or correct any candidate that a measurement disproves. A claim that
  could not be tested stays only if it is labeled with what was not tested
  and why.
- Check every detection signal before listing it. Run a safe, authorized query or command
  and confirm that it works today. Do not contact production without existing
  authorization; mark unavailable signals as unverified. "Monitor error rates" is not a
  signal.
- Check every recovery lever in the code: whether the feature flag actually
  gates the new path, and what a revert leaves behind (database rows, cache
  keys, queued jobs, sent messages). If source or access is unavailable, label
  recovery steps as proposals and state what could not be verified.
- Keep the reproduction scripts, raw output, and notes under
  `.agent-harness/` in the active checkout. Remove temporary application test files before finishing, while retaining
  deliberate evidence under `.agent-harness/`.

## Each failure

Rank failures by likelihood times damage. Report at most 7, including zero when none survive. Do not pad the list;
say how many candidates were tested and how many survived.

Score each failure 1 to 5 for severity, likelihood, and difficulty of
detection. These scores go in the failure table (see Output), not in the
entry.

For each failure:

- **Mechanism:** verified lines (or the supplied prose) and trigger conditions.
- **Measured** or **Evidence:** what the verification showed. Say plainly when
  a part is traced in code but not reproduced.
- **How we know it is happening:** the exact query, log line, metric, or
  command that runs today. If no signal exists, say so. A missing signal is
  itself a finding, and usually a reason to send a small code change (a log
  line or counter).
- **Recovery:** the exact step: flag off, revert, re-run a job, a data fix, or
  "none needed." State what the step leaves behind.
- **Code change:** send now, follow up only if the signal fires, or none.
  Give the reason and a rough size: lines changed and merge or pull requests.
- **Limit:** anything not checked that could change the entry.

## Output

Lead with the verdict and its one-sentence reason. When at least one failure
survives, show the failure table before any explanation, so the reader can
assess every failure at a glance:

| # | Issue | Severity | Likelihood | Detection difficulty | Section |
| --- | --- | --- | --- | --- | --- |
| 1 | One plain-language line for the failure | 1-5 | 1-5 | 1-5 | Fix before merge |

- Put one row per surviving failure, ranked as above. Keep the Issue cell to
  one short line with no `file:line` detail.
- Severity, likelihood, and detection difficulty are separate columns. Never
  combine them into one cell or one score.
- The Section column names where the entry appears below: "Fix before merge"
  or "Accept and watch".

Below the table, number each entry with the same number as its table row, and
explain there how the failure happens (mechanism, evidence, signal, recovery,
code change, limit). Do not repeat the scores in the entry. Use these
sections, omitting empty ones:

1. **Fix before merge:** failures whose code change should ship now.
2. **Accept and watch:** failures to monitor, with the trigger that would
   start a follow-up.
3. **Expect at deploy:** harmless transitional effects, such as open pages
   showing old content until reload.
4. **Checked and ruled out:** one line each, including pre-existing failures
   and fixed review issues.
5. **Not checked:** open questions that could change the verdict.
6. **One command to watch it:** only when a deploy signal was verified, give
   its exact command with window and cost limits. Otherwise state that no
   production watch command was verified; never invent one.

Use one consistent verdict: ship as is, ship with a named change, or hold. Keep the
whole premortem short enough to read in a few minutes; detail belongs in the
`.agent-harness/` notes. When the user has not already declined fixes, offer to add the "fix before
merge" changes. Do not make them unless the user asks.
