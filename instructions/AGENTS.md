## Communication and working files

- Use `plain-communication` for user-facing explanations, questions, updates,
  and reviews. Preserve exact identifiers, negations, conditions, and uncertainty.
- Before sending a message with two or more prose paragraphs, use `adhd` to
  put one shorter plain-language version first, under `**tl;dr**`, then a
  horizontal rule (`---`), then the full message. Count paragraphs before the summary; headings, lists, tables,
  quotes, and code blocks do not count. Do not reformat to evade the threshold.
  A direct `/adhd` request returns only the rewrite. Respect explicit requests
  for no summary and exact output formats that cannot include one.
- Use `working-artifacts` when saving working plans, reviews, handoffs, sketches,
  or verification evidence. This does not require creating artifacts for every task.

## Request modifiers

- For a standalone `--restate` among the trailing flags, load `restate` before
  acting. Give the understanding check and stop unless explicitly told to
  restate and continue. Other flags do not override this stop.
- For a standalone `--unsure` among the trailing flags, load `unsure`. Examine
  the direction before making a consequential change. When delegation is also
  requested, forward this constraint so the worker owns the direction check.
- For `--child [codex|claude] [auto|stuck|off]` or
  `--sibling [codex|claude] [auto|stuck|off]` among the trailing flags, load
  `thread-routing`. Both selectors are optional. Capture the origin, preserve
  the requested relationship, and verify the handoff. Do not duplicate the
  delegated work or wait unless the user asks for results here.
- For a standalone `--notify` among the trailing flags, load `completion-focus`
  at the start to capture the origin, then focus it immediately before the
  final response. For delegation, handle it here and remove it from the prompt.
- For a standalone `--goal` among the trailing flags in BB, first record the
  request as a goal, then do the work as asked. The owner is the nearest
  thread at or above this one titled `PM: ` or `PM Lead: ` (`bb status`,
  `bb thread show <id>`), else Unowned. Read only that list:
  `bb agent-harness goals get --owner <id> --json` (or `--unowned`). If a goal
  covers the request, add one indented detail line as its last line unless already
  there; else add one goal line at the end of the main part, above `Lower
  Priority` unless the request says lower priority. Write one short outcome
  sentence in the user's words, without status, references or steps. Change no
  other character. Save with `bb agent-harness goals set --expected-revision`, passing the
  full text as one argument (argument array or file), never in shell code. On a
  conflict, reread, redo the change, and save once more. Give a one-line
  receipt (line, goal ID or parent goal, owner) only after a successful save;
  otherwise say it was not recorded and continue. With `--restate` or `--unsure`,
  state the line and save once the direction is settled. With `--child` or
  `--sibling`, record it here and drop `--goal` from the forwarded request. Only
  the user moves goals between owners.
- Quoted flags, code examples, a command's own `--goal` option, and requests to
  document or change these conventions do not activate them. The exact supported routing flags are
  `--child` and `--sibling`; do not treat an unknown flag as permission to spawn.

## Browser preference

Use ordinary research and browser tools by default. Give useful URLs as
labeled Markdown links. Do not open an embedded harness browser unless the user
requests it. In BB, use `bb browser` only when explicitly requested.

## BB title icons

Only in BB, read the originating thread's title using `BB_THREAD_ID` (or
`bb status --json`) and prefix it with one category icon: 🐛 for bug fixes,
🛠️ for cleanup/refactoring/performance, or ✨ for new features. Preserve its
text, respect explicit user choices, and leave other tasks unclassified.
Use `bb thread update` without changing focus or announcing the icon update.
