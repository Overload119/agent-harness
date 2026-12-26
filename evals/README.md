# Skill evals

Each skill in `skills/ah-<name>/` tells an agent how to behave. A test can check the file; only a model turn
can check the behaviour. This folder holds the behaviour checks, one file per case, so a change to a skill
can be judged on what an agent actually does with it.

Two kinds of case, kept apart on purpose:

- **Deterministic** (`kind: deterministic`) — no model. The skill's own contract: every block kind and flag it
  names exists in the code, every reference it links exists, no personal path, the frontmatter name is the one
  the plugin exports. These run in `bun test` today (see `plugin/decisions/card-blocks.test.tsx` and
  `test/plugin/distribution.test.ts`); a case file here records *which* invariant it pins, so the two do not
  drift apart.
- **Model** (`kind: model`) — one prompt, run against a provider, judged against a rubric written before the
  run. Slow and costly, so they never run in `test:all`; they run when a skill changes or before a release.

## A case

```yaml
name: decisions-answer-reaches-asker      # file name, kebab, unique
skill: decisions                          # the folder under skills/, without the ah- prefix
kind: model | deterministic
prompt: |                                 # given to a fresh thread with the skill installed
  …
setup:                                    # optional: what must exist before the prompt
  - …
expect:                                   # what the answer must do, checked by reading it
  - a decision is recorded, not asked in chat
  - …
refuse:                                   # what the answer must not do
  - …
deterministic:                            # for kind: deterministic only
  test: plugin/decisions/card-blocks.test.tsx#the skill catalog names every block kind
```

`expect` and `refuse` are sentences a person reads, not assertions a script parses. That is deliberate: an eval
that grades itself with a regex grades the wording, not the behaviour. The runner prints the answer next to
each line and a person marks it passed or failed; the mark is the result.

## Running one

```sh
bun run eval:skills --case evals/cases/decisions-answer-reaches-asker.md --provider codex
bun run eval:skills --kind deterministic            # the cheap half, no provider
```

The runner (not built yet, see below) writes `evals/results/<stamp>/<case>.md` with the prompt, the answer, the
rubric marks and the model and provider that produced it, so a result can be compared with the last one.

## What is built, and what is not

- Built: the case format above, one model case and one deterministic case, and the deterministic half already
  lives in `bun test`.
- Not built: `scripts/eval-skills.ts`, and the results folder. It needs a decision first: which provider and
  model the results are comparable across, and whether a failed mark blocks a release or only informs it.

## Where an eval belongs

Write one when a skill's wording could change an agent's *behaviour* — when to record a decision instead of
asking in chat, when to attach a brief rather than a paragraph, when to stop and ask. Do not write one for a
skill's formatting, its file list, or anything a test already pins.
