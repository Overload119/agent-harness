# Priorities

Three levels. Priority is the measured size of the problem, not the topic of the
rule.

## Definitions

- **P0 — stop.** The user would not ship it. Visible to many people, costs
  trust, hides information, or blocks a task.
- **P1 — fix in this change.** The user would notice and would rather not wait.
  Cheap to fix: wording, spacing, a missing state.
- **P2 — fix when nearby.** Real but small. Record it; do not block on it.

## The same rule, three priorities

The rule is "a screen holds only the text the task needs".

| Measured on screen | Priority | Why |
|---|---|---|
| 500 lines where 40 belong | `P0` | Nobody reads it; the task is lost |
| 200 lines where 50 would do | `P1` | The page works, but slowly and grudgingly |
| 60 lines where 40 would do | `P2` | Small noise; fix on the next pass |

The rule did not change. The amount did.

## Measure before you rank

State the number that decided the priority: lines, words, elements, pixels,
milliseconds, or taps. If you cannot measure it, say what you saw and mark the
priority provisional.

## Adjust

- Raise one level when the problem blocks a task, hides an error, or repeats on
  every page.
- Lower one level when the screen is temporary, internal, or behind a flag.
- A repeated `P2` from three audits is a proposal for a check, not a fourth
  `P2`.

## Never

- Never rank a rule the user never stated as `P0`.
- Never rank by how much you enjoyed finding it. A clever finding with no user
  effect is `P2` at most.
- Never drop a finding because its priority is low. Report it in one line.
