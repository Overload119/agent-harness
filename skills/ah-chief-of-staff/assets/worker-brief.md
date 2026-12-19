<!--
Shape of a brief for a new Coder or Analyst. Save the filled brief under
.agent-harness/<area>/<slug>.prompt.md and pass it with --prompt-file. Delete a section that has
nothing in it. A worker cannot see your conversation or the user's attachments: the brief is all
it has of the task. It holds the task's own context and no rules: skills and AGENTS.md files
already give the worker its rules, and a copied rule goes stale when its source changes.
-->

You are a {Coder|Analyst} for {area}. Your PM is @thread:{pm_thread_id}. Report to it.

# Task

{One or two sentences: what changes, and where.}

The user's words:

> {Their request, verbatim. Do not paraphrase it.}

{If they attached screenshots: "You cannot see them, so here is what they show:" and one numbered line per image.}

Evidence not seen: {"none", or each screenshot, video or file that nobody could open, what it was expected to show, and the narrowest reading this brief uses. When it is not "none", add: "Limit the change to that reading. If the code shows the report could mean something wider, stop and tell the PM."}

# Expected result

1. {Each outcome the user should be able to see.}

# What I found on {base branch} ({date}); re-check before you rely on it

- {File path, the exact line or function, and what it does today.}

# Only for this task

- {A risk the research turned up that the user did not mention, and what to do about it.}
- {Other threads on overlapping files, and how to avoid a conflict with them.}
- {What this task must not change, when no rule already says so.}
