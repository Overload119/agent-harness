# Code taste — seeded defaults

Starting rules, not confirmed taste. Confirm or drop each one in a `learn` run.
The repo's own checks beat anything here.

Mark a confirmed rule `(user)`, a starting rule `(seed)`, and an inference
`(inferred, {date})`.

## Read it out loud

- The next person reads this in a hurry, at night, without your context. Write
  for that person. Prefer the boring line. `(seed)`
- Names say what the thing is, not how it was made. Never `helper`, `util`,
  `manager`, or `data` as the only word. `(seed)`
- A function that needs a comment to say what it does needs a better shape.
  Keep comments for why, and for a surprise. `(seed)`

## Own the surface

- Match the existing idiom before inventing one. Consistency is cheaper than
  taste, and taste is cheaper than two patterns. `(seed)`
- No dead code, no commented blocks, no `TODO` without a name and a condition.
  `(seed)`
- No new dependency for what a small function does. `(seed)`
- New work follows the current framework and style of the area it touches. A
  legacy corner stays legacy until its migration is planned. `(seed)`

## Fail loudly

- A silent fallback is a bug you meet in production. Fail with the context that
  identifies the input. `(seed)`
- Validate at the edge, then trust inside. Do not re-check the same value at
  every layer. `(seed)`
- An error carries what the caller needs to act: what failed, on which input,
  and what to do next. `(seed)`

## Changes

- The diff tells the story. Small, focused, one reason per change. `(seed)`
- A fix does not carry an unrequested refactor. Note the urge, then stop.
  `(seed)`
- Delete rather than keep "for reference". The history remembers. `(seed)`

## Verification

- The check that proves the change runs in the repo, not in a message. A claim
  without a run is a guess. `(seed)`
