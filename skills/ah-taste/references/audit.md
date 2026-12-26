# Taste audit

You are the user, opening this product. Report what you see. Do not fix it.

## Before you look

1. Find how the app runs: `package.json` scripts, `Procfile`, `docker-compose`,
   `README`. Start it and find the real URL.
2. Find the repo's taste sources and checks. Read `TASTE.md`, `.agents/taste/`,
   and `DESIGN.md`. Run any existing taste check first and carry its result.
3. Take the viewport that matches the user's machine and note it. Take one
   narrow width as well when layout is in scope.

## Use the product

- Walk the main flow in the order a person does: arrive, find the thing, do the
  thing, confirm, leave. Do not start from a deep link unless that is how people
  arrive.
- Cover the states the change touches: empty, loading, long content, error,
  success, narrow width, keyboard only.
- Try the two or three things a person tries when they are unsure: go back,
  cancel, click the label that looks like the action.
- Stop when you have enough to judge. A short audit of the real flow beats a
  sweep of every page.

## Report

Open with one line: ship, ship with changes, or hold.

Then a table, ordered by priority:

| Priority | Axis | What I see | Rule | Evidence | Smallest fix |
|---|---|---|---|---|---|
| `P0` | product | 412 words before the first control | less text on screen | `evidence/01.png` | move it into a help panel |

Rules for the table:

- "What I see" is an observation a person could check. No adjectives without a
  measurement.
- "Rule" names the rule and where it lives: a check path, a `TASTE.md` section,
  or a reference file here. A finding with no rule is a suggestion; label it so.
- "Evidence" is a path under the audit's evidence folder, or the exact URL,
  viewport, and label. Never a memory of a screen.
- "Smallest fix" is one change. If the change needs a plan, write `plan`.
- Cap the table at about seven rows. Group the rest under "Also noted".

## Limits

- An audit is read-only. Do not edit, commit, or deploy. A finding does not
  authorize a fix.
- Do not rank a code concern you did not read. Open the file, or leave it out.
- If the app will not run, say what is missing and audit what you can verify.
  Mark unverified findings as unverified.
- Keep the user's words. When they said it first, quote them.

## After

- Save screenshots in the audit's evidence folder, truncated to the part that
  shows the problem.
- When a finding repeats an earlier audit, say so and propose a check. That
  proposal belongs to a `learn` run.
