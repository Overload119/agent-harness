---
name: taste
description: Judge work the way the user judges it, on two axes — whether the code reads well and whether the product feels right. Use for /taste, "taste audit", "taste learn", "does this feel right", "review this like me", "check this against my taste", or "the design feels off". An audit runs the product as the user and reports P0, P1 and P2 findings with evidence. A learn run grooms the taste set itself, flags contradictions, interviews the user, and moves verifiable rules into the repo as checks.
---

# Taste

Taste is the judgment that fills the gap when a rule runs out. It has two axes:

- **Code** — whether the code reads well and belongs in this codebase.
- **Product** — whether the product feels right. That is mostly the interface:
  layout, density, wording, state, motion, and what the screen asks of a person.

Taste is not the design tokens, and it is not the process. `DESIGN.md` says which
colors exist. `AGENTS.md` says how work is done. Taste says which allowed choice
is the right one, and why.

## The repo holds the checks. This skill holds the judgment.

A rule a machine can test belongs in the repo, not here: a test, a lint rule, an
inspector rule, or a script. The skill then names that check and does not repeat
it as prose.

- When a check exists, run it and report its result. Do not soften a failing
  check into an opinion.
- When no check exists and the rule is stable, propose the check. Read
  [references/repo-checks.md](references/repo-checks.md).
- A rule that lives in both places will drift. Pick one owner.

## Where taste lives

Read in this order. A later source does not override a check, so an opinion
cannot cancel a test.

1. **The repo's checks** — a test, lint rule, inspector rule, or script. The
   check wins, because it runs.
2. **The repo's taste files** — `TASTE.md` at the repo root, or `.agents/taste/`
   when the project split its rules into category files. Project rules beat the
   defaults below, because they know the product.
3. **This skill's defaults** — [references/code.md](references/code.md) and
   [references/product.md](references/product.md).

Do not keep shared rules in `.agent-harness/`. That directory is gitignored
working space, so a rule there reaches no one and disappears.

## Two modes

Infer the mode and say which one you use. Do not ask when the answer is clear.

- **`/taste audit`** — the user hands you a page, a build, or a change, or says
  the product feels wrong. Use the product as the user would, then report
  findings with priorities and evidence. Read
  [references/audit.md](references/audit.md).
- **`/taste learn`** — the user states a decision, corrects you, sends
  screenshots, or asks to improve the taste set. Interview, then edit the right
  place. Read [references/learn.md](references/learn.md).

An audit reads. A learn run writes. Do not change a rule during an audit, and do
not review a page during a learn run unless the user asks for both.

## Priorities

Report every finding as `P0`, `P1`, or `P2`. Priority comes from the size of the
problem you measured, not from how important the rule sounds. One rule can carry
three priorities: 500 lines of text on a screen that should hold 40 is `P0`, and
200 lines is `P1`. Read [references/priorities.md](references/priorities.md).

State the measured amount with the priority: lines, words, pixels, count, or the
exact label. "Too much text" is not a finding. "412 words in one paragraph" is.

## Keep this file small

This file is the entry point, not the rulebook. When it passes about 120 lines,
or one topic passes about 40 lines inside it, move that topic to
`references/{category}.md`, leave a one-sentence summary and a link, and add the
category to the list above. Move the rule; do not keep a copy.

## Evidence

- Prefer the app itself. A screenshot of the real screen beats a reading of the
  source. If you cannot run the app, say why and mark findings as unverified.
- Keep only the part that shows the problem. Truncate a long capture and store
  it with the rule it supports. Read
  [references/learn.md](references/learn.md) for the `assets/` convention.
- Quote the user. Their words are the rule; your summary is a convenience.

## Never

- Never invent a rule the user did not state or show. When you infer one, label
  it inferred and confirm it on the next learn run.
- Never delete or weaken a rule the user wrote without their word.
- Never store secrets, customer records, or a screenshot that shows them.
- Never let a priority hide a finding. A `P2` is still a finding, and a repeated
  `P2` becomes a proposal for a check.
